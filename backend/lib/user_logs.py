"""Per-user, per-day log files: logs/<user>/<YYYY-MM-DD>.log.

Every log line of the backend also goes into the file of the user it belongs
to - the logged-in user of the request being handled (user_context's
current_user), or the "user=<name>" a line names (request summaries, browser
reports) - and of its day. Lines that belong to no user (startup, model
loading, ...) go to logs/_system/. MONAI Label's own logs/app.log (shown by the
panel's "Logs" link) is unchanged.

Files older than ILD_LOG_DAYS days (default 90; 0 = keep forever) are deleted
once a day. Days are the server's local days (the container's time zone).
"""

import logging
import os
import re
import threading
import time

LOG_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "logs")
SYSTEM = "_system"
KEEP_DAYS = int(os.environ.get("ILD_LOG_DAYS", "90") or 0)

_USER_IN_MESSAGE = re.compile(r"\buser=([a-z0-9][a-z0-9_-]{0,31})\b")
_DAY_FILE = re.compile(r"^\d{4}-\d{2}-\d{2}\.log$")


class PerUserDailyHandler(logging.Handler):
    def __init__(self, user_of_context):
        super().__init__()
        self.user_of_context = user_of_context  # () -> username or None
        self.setFormatter(
            logging.Formatter(
                "[%(asctime)s] [%(threadName)s] [%(levelname)s] (%(name)s:%(lineno)d) - %(message)s"
            )
        )
        self._files = {}  # user -> (day, open file)
        self._cleaned_day = None

    def _user(self, record):
        user = None
        try:
            user = self.user_of_context()
        except Exception:
            user = None
        if not user:
            match = _USER_IN_MESSAGE.search(record.getMessage())
            user = match.group(1) if match else None
        return user or SYSTEM

    def _file(self, user, day):
        current = self._files.get(user)
        if current and current[0] == day:
            return current[1]
        if current:
            current[1].close()
        folder = os.path.join(LOG_DIR, user)
        os.makedirs(folder, exist_ok=True)
        f = open(os.path.join(folder, f"{day}.log"), "a", encoding="utf-8")
        self._files[user] = (day, f)
        return f

    def emit(self, record):  # runs under the handler's lock
        try:
            day = time.strftime("%Y-%m-%d", time.localtime(record.created))
            f = self._file(self._user(record), day)
            f.write(self.format(record) + "\n")
            f.flush()
            if self._cleaned_day != day:
                self._cleaned_day = day
                threading.Thread(target=_delete_old_files, daemon=True).start()
        except Exception:
            self.handleError(record)

    def close(self):
        self.acquire()
        try:
            for _, f in self._files.values():
                f.close()
            self._files.clear()
        finally:
            self.release()
        super().close()


def _delete_old_files():
    if KEEP_DAYS <= 0:
        return
    cutoff = time.strftime("%Y-%m-%d", time.localtime(time.time() - KEEP_DAYS * 86400))
    try:
        for user in os.listdir(LOG_DIR):
            folder = os.path.join(LOG_DIR, user)
            if not os.path.isdir(folder):
                continue
            for name in os.listdir(folder):
                if _DAY_FILE.match(name) and name[:10] < cutoff:
                    os.remove(os.path.join(folder, name))
    except OSError:
        pass  # a log folder we can't tidy is no reason to fail


_handler = None


def install(user_of_context):
    """Adds the handler to the root logger - again if a later logging setup
    (MONAI Label / uvicorn apply theirs at startup) replaced the root's
    handlers. Cheap; called on every request."""
    global _handler
    if _handler is None:
        _handler = PerUserDailyHandler(user_of_context)
    root = logging.getLogger()
    if _handler not in root.handlers:
        root.addHandler(_handler)
