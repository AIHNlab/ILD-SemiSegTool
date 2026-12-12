"""First-come-first-served queue for AI runs, with status the viewer can poll.

One GPU, many users: runs take turns instead of competing for GPU memory
(two at once would each take twice as long anyway, and the loaded models are
shared, not safe to run twice in parallel). MyApp.infer (main.py) wraps every
run in `turn(run_id)`; the viewer sends a random run_id with each request and
polls GET /run-status/<run_id> (served by lib/user_context.py) to show
"Queued (N ahead)" or "Running 45%".

Progress comes from the models' own tqdm bars (nnU-Net's sliding-window tiles,
SAM2's slice propagation): tqdm is patched once so any bar updated on a run's
thread reports to that run.

Stopping: POST /run-cancel/<run_id> (lib/user_context.py) calls cancel(),
which only lets a run's own user stop it. A queued run leaves the queue at
once; a running one stops at its next progress-bar step (an nnU-Net tile or a
SAM2 slice, so within a second or two) with RunCancelled, which MyApp.infer
turns into a 409 answer. Work without a progress bar (loading the scan,
resampling) finishes its step first.
"""

import threading
import time
import uuid
from contextlib import contextmanager
from queue import Empty

_cond = threading.Condition()
_queue = []  # run ids in arrival order; _queue[0] is the one running
_progress = {}  # run id -> {"done": n, "total": m} of its latest progress bar
_owner = {}  # run id -> user who started it
_info = {}  # run id -> {"model": ..., "started": epoch seconds}, for runs_of()
_cancelled = {}  # run id -> (user who stopped it, when); may precede the run's own arrival
_local = threading.local()  # .run_id of the run executing on this thread, .queues its nnU-Net tile queues

CANCEL_KEEP_S = 600  # a stop for a run that never arrives is forgotten after this


class RunCancelled(Exception):
    """The run's user stopped it."""


def _is_cancelled(run_id):
    c = _cancelled.get(run_id)
    return bool(c) and c[0] == _owner.get(run_id)


def _release_producers():
    """nnU-Net feeds its tiles from a helper thread through a 2-slot queue; a
    run stopped mid-way would leave that thread blocked forever, holding the
    scan in GPU memory. Drain its queues so it runs out and exits."""
    for q in getattr(_local, "queues", None) or []:

        def drain(q=q):
            while True:
                try:
                    item = q.get(timeout=60)
                except Empty:
                    return
                if isinstance(item, str) and item == "end":
                    return

        threading.Thread(target=drain, daemon=True, name="ild-cancel-drain").start()


def checkpoint():
    """Raises RunCancelled if the run on this thread was stopped."""
    run_id = getattr(_local, "run_id", None)
    if run_id and _is_cancelled(run_id):
        _release_producers()
        raise RunCancelled(run_id)


def _track_nnunet_queues():
    try:
        from nnunetv2.inference import predict_from_raw_data as m
    except Exception:
        return
    if getattr(m.Queue, "_ild_tracked", False):
        return
    base = m.Queue

    class TrackedQueue(base):
        _ild_tracked = True

        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            queues = getattr(_local, "queues", None)
            if queues is not None:
                queues.append(self)

    m.Queue = TrackedQueue


def _install_tqdm_hook():
    from tqdm import std

    if getattr(std.tqdm, "_ild_hooked", False):
        return

    def record(bar):
        run_id = getattr(_local, "run_id", None)
        # total > 1 skips one-step bars like nnU-Net's "Collecting results 1/1".
        if run_id and bar.total and bar.total > 1:
            _progress[run_id] = {"done": int(min(bar.n, bar.total)), "total": int(bar.total)}

    orig_update, orig_close = std.tqdm.update, std.tqdm.close

    def update(self, n=1):
        r = orig_update(self, n)
        record(self)
        checkpoint()  # a stopped run ends here, at its next step
        return r

    def close(self):
        # Iterating a bar (for x in tqdm(...)) reports its last steps only here.
        record(self)
        return orig_close(self)

    std.tqdm.update, std.tqdm.close = update, close
    std.tqdm._ild_hooked = True


_install_tqdm_hook()


@contextmanager
def turn(run_id=None, user=None, model=None):
    _track_nnunet_queues()
    run_id = str(run_id or uuid.uuid4())
    with _cond:
        _queue.append(run_id)
        _owner[run_id] = user
        _info[run_id] = {"model": model, "started": time.time()}
        while _queue[0] != run_id and not _is_cancelled(run_id):
            _cond.wait()
        if _is_cancelled(run_id):  # stopped while waiting (or before it arrived)
            _forget(run_id)
            raise RunCancelled(run_id)
    _local.run_id = run_id
    _local.queues = []
    try:
        yield
        checkpoint()  # stopped during the last, bar-less step: drop the result
    finally:
        _local.run_id = None
        _local.queues = None
        with _cond:
            _forget(run_id)


def _forget(run_id):
    """With _cond held."""
    if run_id in _queue:
        _queue.remove(run_id)
    _progress.pop(run_id, None)
    _owner.pop(run_id, None)
    _info.pop(run_id, None)
    _cancelled.pop(run_id, None)
    _cond.notify_all()


def cancel(run_id, user):
    """Stops run_id if it belongs to user: {"state": "stopped" | "stopping" | "pending" | "forbidden"}.

    "pending": not arrived yet (or already over) - it is stopped if it arrives
    within CANCEL_KEEP_S.
    """
    with _cond:
        now = time.monotonic()
        for k, (_, t) in list(_cancelled.items()):
            if now - t > CANCEL_KEEP_S and k not in _owner:
                del _cancelled[k]
        if run_id in _owner and _owner[run_id] != user:
            return {"state": "forbidden"}
        _cancelled[run_id] = (user, now)
        if run_id not in _queue:
            return {"state": "pending"}
        running = _queue[0] == run_id
        _cond.notify_all()  # wakes a queued run so it leaves the queue
        return {"state": "stopping" if running else "stopped"}


def runs_of(user):
    """The user's queued and running runs, oldest first - so a reloaded viewer
    can show (and stop) runs its previous page started. Each is status()'s
    answer plus run_id, model, started (epoch seconds) and stopping."""
    with _cond:
        ids = [r for r in _queue if _owner.get(r) == user]
    out = []
    for r in ids:
        s = status(r)
        if s["state"] == "unknown":  # finished meanwhile
            continue
        info = _info.get(r) or {}
        out.append({**s, "run_id": r, "model": info.get("model"), "started": info.get("started"), "stopping": r in _cancelled})
    return out


def status(run_id):
    """{"state": "queued", "ahead": N} | {"state": "running", "progress": {...}?} | {"state": "unknown"}.

    "unknown" = not started yet (request still arriving) or already finished.
    "progress" is absent while the run prepares (no progress bar yet).
    """
    with _cond:
        if run_id not in _queue:
            return {"state": "unknown"}
        i = _queue.index(run_id)
        if i:
            return {"state": "queued", "ahead": i}
        p = _progress.get(run_id)
        return {"state": "running", "progress": dict(p)} if p else {"state": "running"}
