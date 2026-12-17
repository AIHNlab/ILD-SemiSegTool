"""ILD report: a PDF for doctors and a detailed CSV, for one scan.

build_report(datastore, image, peripheral_mm, fmt, user, red_pct) -> (bytes, file name, media type)

compute.py works out every number and figure from the user's newest saves
(about 45 s for a 512 x 512 x 230 scan); template.typ lays them out, rendered
with the `typst` Python package and the bundled IBM Plex Sans (fonts/, SIL OFL).

Results are cached per user, scan, peripheral depth, red threshold and the exact saves used,
so asking for the CSV after the PDF (or downloading again) is instant, and any
new save makes the next request recompute.
"""

import hashlib
import json
import logging
import os
import shutil
import tempfile
import threading
from typing import Tuple

logger = logging.getLogger(__name__)

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(HERE, "template.typ")
FONT_DIR = os.path.join(HERE, "fonts")
CACHE_ROOT = os.path.join(tempfile.gettempdir(), "ild_report_cache")
CACHE_KEEP = 20  # report folders kept per user

_locks: dict = {}
_locks_guard = threading.Lock()
_pending: dict = {}  # (user, image) -> threading.Timer of a background pre-build
_last_settings: dict = {}  # user -> (peripheral_mm, red_pct) of their last report request
PREBUILD_DELAY_S = 6.0  # wait for a burst of saves to settle before pre-building


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def _cache_key(datastore, image: str, peripheral_mm: float, red_pct: float = 5.0) -> str:
    """Changes whenever a save of this scan is added, replaced or deleted."""
    saves = []
    for tag in sorted(datastore.get_labels_by_image_id(image)):
        uri = datastore.get_label_uri(image, tag) or ""
        mtime = os.path.getmtime(uri) if uri and os.path.isfile(uri) else 0
        saves.append((tag, int(mtime)))
    raw = json.dumps([image, round(float(peripheral_mm), 1), round(float(red_pct), 1), saves, _code_version()])
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


def _code_version() -> int:
    """Edits to the report code also invalidate the cache."""
    return int(max(os.path.getmtime(os.path.join(HERE, f)) for f in ("compute.py", "report_csv.py", "template.typ")))


def _prune(user_dir: str) -> None:
    try:
        dirs = sorted((os.path.join(user_dir, d) for d in os.listdir(user_dir)), key=os.path.getmtime)
        for d in dirs[:-CACHE_KEEP]:
            shutil.rmtree(d, ignore_errors=True)
    except OSError:
        pass


def _render_pdf(work: str) -> bytes:
    import typst

    shutil.copy(TEMPLATE, os.path.join(work, "report.typ"))
    return typst.compile(os.path.join(work, "report.typ"), root=work, font_paths=[FONT_DIR])


def build_report(datastore, image: str, peripheral_mm: float = 20.0, fmt: str = "pdf", user: str = "",
                 red_pct: float = 5.0) -> Tuple[bytes, str, str]:
    from lib.ild_report.compute import compute_report

    if fmt not in ("pdf", "csv"):
        raise ValueError("format must be pdf or csv")
    if not 1 <= float(peripheral_mm) <= 50:
        raise ValueError("peripheral depth must be between 1 and 50 mm")
    if not 0.5 <= float(red_pct) <= 50:
        raise ValueError("red threshold must be between 0.5 and 50 %")

    _last_settings[user] = (float(peripheral_mm), float(red_pct))
    user_dir = os.path.join(CACHE_ROOT, hashlib.sha1((user or "-").encode()).hexdigest()[:12])
    work = os.path.join(user_dir, _cache_key(datastore, image, peripheral_mm, red_pct))
    out = os.path.join(work, "out")
    with _lock_for(work):
        if not os.path.isfile(os.path.join(out, "data.json")):
            shutil.rmtree(work, ignore_errors=True)
            os.makedirs(out)
            try:
                compute_report(datastore, image, out, float(peripheral_mm), float(red_pct), user)
            except Exception:
                shutil.rmtree(work, ignore_errors=True)
                raise
            _prune(user_dir)
        pdf_path = os.path.join(work, "report.pdf")
        if fmt == "pdf" and not (os.path.isfile(pdf_path) and os.path.getsize(pdf_path) > 0):
            pdf = _render_pdf(work)  # render first: a failed render must not leave an empty report.pdf
            with open(pdf_path + ".tmp", "wb") as f:
                f.write(pdf)
            os.replace(pdf_path + ".tmp", pdf_path)
        os.utime(work)

    with open(os.path.join(out, "data.json")) as f:
        pid = (json.load(f).get("header") or {}).get("patient_id") or "scan"
    safe = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in str(pid))[:60]
    if fmt == "pdf":
        with open(pdf_path, "rb") as f:
            return f.read(), f"ILD_report_{safe}.pdf", "application/pdf"
    with open(os.path.join(out, "report.csv"), "rb") as f:
        return f.read(), f"ILD_report_{safe}.csv", "text/csv"


def summary(datastore, image: str, peripheral_mm: float = 20.0, user: str = "", red_pct: float = 5.0) -> dict:
    """The impression and key numbers of an already built report (for the panel)."""
    user_dir = os.path.join(CACHE_ROOT, hashlib.sha1((user or "-").encode()).hexdigest()[:12])
    path = os.path.join(user_dir, _cache_key(datastore, image, peripheral_mm, red_pct), "out", "data.json")
    if not os.path.isfile(path):
        return {}
    with open(path) as f:
        d = json.load(f)
    sc = d.get("screen") or {}
    return {"label": sc.get("label"), "level": sc.get("level"), "confidence": sc.get("confidence"),
            "lung_volume_l": (d.get("header") or {}).get("lung_volume_l"),
            "limitations": sc.get("short_limitations") or []}


def prebuild_later(datastore, image: str, user: str = "") -> None:
    """Builds the PDF in the background a few seconds after a save (with the user's
    last report settings), so opening the report is usually instant. Quietly does
    nothing when a required save is still missing; a newer save restarts the wait."""
    key = (user, image)

    def run():
        _pending.pop(key, None)
        mm, red = _last_settings.get(user, (20.0, 5.0))
        try:
            build_report(datastore, image, mm, "pdf", user, red)
            logger.info(f"ILD report pre-built for {image}")
        except ValueError:
            pass  # lung / ILD / lobe save not there yet
        except Exception:
            logger.exception(f"ILD report pre-build failed for {image}")

    old = _pending.pop(key, None)
    if old:
        old.cancel()
    t = threading.Timer(PREBUILD_DELAY_S, run)
    t.daemon = True
    _pending[key] = t
    t.start()
