"""Per-lobe ILD statistics (feature 1 of the feature-gap list).

For each lobe (LUL, LLL, RUL, RML, RLL), each lung and the whole lung:
volume, % of lung, % of its own side, % of each ILD pattern, fibrosis %, the
region's share of all fibrosis and, if the CT is given, density numbers
(mean lung density, emphysema % below -950 HU, 15th percentile, dense lung %
from -600 to -250 HU).

Inputs are the tool's own saved segmentations (.nrrd written by
lib/label_upload.py). Their header lists each class as {name, index, color},
where index is the voxel value in that file - it changes from session to
session, so classes are always matched by NAME, never by a fixed number:
  - lobes: names ending in "(LUL)", "(LLL)", "(RUL)", "(RML)", "(RLL)"
  - ILD:   the nnunet_ild class names (healthy, ggo, reticulation, ...)
  - lung:  "lung" (optional, only for the lobe-sum vs. lung-mask check)

Percentages in a lobe use the lobe's own voxels as denominator; "% of lung"
and "% of side" use the sum of the lobes, so they add up to 100.

Usage (inside the monailabel container, where SimpleITK is installed):

  # list the images of a datastore that have saves, and what each save holds
  python /app/backend/lib/lobe_stats.py --datastore /data/users/<user>/<hash>

  # newest lobe / ILD / lung saves of one image (+ its cached CT for density)
  python /app/backend/lib/lobe_stats.py --datastore /data/users/<user>/<hash> \
      --image <series uid> --csv /data/lobe_stats.csv

  # or explicit files
  python /app/backend/lib/lobe_stats.py --lobes lobes.nrrd --ild ild.nrrd \
      [--lung lung.nrrd] [--ct ct.nii.gz] [--csv out.csv] [--json out.json]
"""

import argparse
import csv
import glob
import json
import os
import re
import sys
from typing import Dict, List, Optional

import numpy as np

# Order of the pattern columns (nnunet_ild's classes, lib/configs/nnunet_ild.py).
ILD_CLASSES = [
    "healthy", "ggo", "reticulation", "reticulation_ggo", "consolidation",
    "honeycombing", "bronchiectasis", "emphysema",
]
DEFAULT_FIBROSIS = ["reticulation", "honeycombing"]

LOBES = ["LUL", "LLL", "RUL", "RML", "RLL"]
LOBE_NAMES = {
    "LUL": "Left upper lobe", "LLL": "Left lower lobe", "RUL": "Right upper lobe",
    "RML": "Right middle lobe", "RLL": "Right lower lobe",
}
SIDE_LOBES = {"left": ["LUL", "LLL"], "right": ["RUL", "RML", "RLL"]}
LOBE_RE = re.compile(r"\((LUL|LLL|RUL|RML|RLL)\)\s*$", re.IGNORECASE)

# Rows of the table, top to bottom: (key, label, lobes in it, side or None)
ROWS = [
    ("total", "Total lung (lobe sum)", LOBES, None),
    ("left", "Left lung", SIDE_LOBES["left"], None),
    ("LUL", "  Left upper lobe (LUL)", ["LUL"], "left"),
    ("LLL", "  Left lower lobe (LLL)", ["LLL"], "left"),
    ("right", "Right lung", SIDE_LOBES["right"], None),
    ("RUL", "  Right upper lobe (RUL)", ["RUL"], "right"),
    ("RML", "  Right middle lobe (RML)", ["RML"], "right"),
    ("RLL", "  Right lower lobe (RLL)", ["RLL"], "right"),
]

# Density ranges (HU)
LAA_HU = -950
HAA_RANGE = (-600, -250)


# ---------------------------------------------------------------- reading

def read_header(path: str) -> Dict:
    """The tool's "key:=value" header lines of a saved .nrrd, classes parsed."""
    keys: Dict[str, str] = {}
    with open(path, "rb") as f:
        for raw in f:
            line = raw.decode("utf-8", "replace").rstrip("\r\n")
            if not line:  # blank line = end of header
                break
            if ":=" in line:
                k, v = line.split(":=", 1)
                keys[k.strip()] = v
            if f.tell() > 65536:
                break
    try:
        classes = json.loads(keys.get("classes") or "[]")
    except ValueError:
        classes = []
    return {
        "path": path,
        "tag": os.path.basename(os.path.dirname(path)),
        "model": keys.get("model", ""),
        "saved_at": keys.get("saved_at", ""),
        "classes": {c["name"]: int(c["index"]) for c in classes if "name" in c and "index" in c},
    }


def read_lps(path: str):
    """(array z,y,x, spacing x,y,z) of an image, reoriented to LPS like regional_stats."""
    import SimpleITK as sitk

    img = sitk.ReadImage(path)
    orienter = sitk.DICOMOrientImageFilter()
    orienter.SetDesiredCoordinateOrientation("LPS")
    img = orienter.Execute(img)
    return sitk.GetArrayFromImage(img), tuple(img.GetSpacing())


def lobe_indices(save: Dict) -> Dict[str, int]:
    out = {}
    for name, index in save["classes"].items():
        m = LOBE_RE.search(name)
        if m:
            out[m.group(1).upper()] = index
    return out


def ild_indices(save: Dict) -> Dict[str, int]:
    by_lower = {name.lower(): index for name, index in save["classes"].items()}
    return {c: by_lower[c] for c in ILD_CLASSES if c in by_lower}


def lung_index(save: Dict) -> Optional[int]:
    for name, index in save["classes"].items():
        if name.lower() == "lung":
            return index
    return None


# ---------------------------------------------------------------- finding saves

def saves_for_image(datastore: str, image: str) -> List[Dict]:
    paths = glob.glob(os.path.join(datastore, "labels", "*", image + ".nrrd"))
    saves = [read_header(p) for p in paths]
    return sorted(saves, key=lambda s: s["saved_at"])  # ISO times sort correctly


def newest(saves: List[Dict], test) -> Optional[Dict]:
    hits = [s for s in saves if test(s)]
    return hits[-1] if hits else None


def list_datastore(datastore: str) -> None:
    paths = glob.glob(os.path.join(datastore, "labels", "*", "*.nrrd"))
    images: Dict[str, List[Dict]] = {}
    for p in paths:
        images.setdefault(os.path.basename(p)[: -len(".nrrd")], []).append(read_header(p))
    if not images:
        print(f"No saves found under {datastore}/labels")
        return
    for image, saves in sorted(images.items()):
        ct = os.path.isfile(os.path.join(datastore, image + ".nii.gz"))
        print(f"\n{image}   (cached CT: {'yes' if ct else 'no'})")
        for s in sorted(saves, key=lambda s: s["saved_at"]):
            roles = [r for r, ok in (("lobes", lobe_indices(s)), ("ILD", ild_indices(s)),
                                     ("lung", lung_index(s) is not None)) if ok]
            print(f"  {s['saved_at'][:16]}  {s['tag']:<20} {s['model']:<15} {', '.join(roles) or '-'}")


# ---------------------------------------------------------------- computing

def compute_lobe_stats(
    lobe_arr: np.ndarray,
    lobe_idx: Dict[str, int],
    ild_arr: np.ndarray,
    ild_idx: Dict[str, int],
    spacing_xyz,
    fibrosis: List[str] = DEFAULT_FIBROSIS,
    lung_arr: Optional[np.ndarray] = None,
    lung_idx: Optional[int] = None,
    ct_arr: Optional[np.ndarray] = None,
) -> Dict:
    """All arrays (z, y, x) on the same grid. Returns {"rows": [...], "checks": {...}}."""
    voxel_ml = float(np.prod(spacing_xyz)) / 1000.0

    # Lobe voxel -> 0..4 (position in LOBES), everything else -> -1
    lut = np.full(256, -1, dtype=np.int16)
    for i, code in enumerate(LOBES):
        if code in lobe_idx:
            lut[lobe_idx[code]] = i
    lobe_pos = lut[lobe_arr.astype(np.uint8)]
    in_lobe = lobe_pos >= 0
    lob = lobe_pos[in_lobe].astype(np.int64)
    ild = ild_arr[in_lobe].astype(np.int64)

    # counts[lobe, ild voxel value] in one pass
    counts = np.bincount(lob * 256 + ild, minlength=len(LOBES) * 256).reshape(len(LOBES), 256)

    hu = ct_arr[in_lobe].astype(np.float32) if ct_arr is not None else None

    total_vox = int(counts.sum())
    side_vox = {side: int(counts[[LOBES.index(c) for c in lobes]].sum()) for side, lobes in SIDE_LOBES.items()}
    fib_values = [ild_idx[c] for c in fibrosis if c in ild_idx]
    labelled_values = list(ild_idx.values())
    total_fib = int(counts[:, fib_values].sum()) if fib_values else 0

    rows = []
    for key, label, lobes, side in ROWS:
        sel = [LOBES.index(c) for c in lobes]
        c = counts[sel].sum(axis=0)
        n = int(c.sum())
        row = {
            "region": key,
            "label": label.strip(),
            "volume_ml": round(n * voxel_ml, 1),
            "pct_of_lung": round(100.0 * n / total_vox, 1) if total_vox else None,
            "pct_of_side": None,
        }
        if key in SIDE_LOBES:
            row["pct_of_side"] = 100.0 if n else None
        elif side:
            row["pct_of_side"] = round(100.0 * n / side_vox[side], 1) if side_vox[side] else None

        for name, value in ild_idx.items():
            row[f"{name}_pct"] = round(100.0 * c[value] / n, 2) if n else None
        unlabelled = n - int(c[labelled_values].sum())
        row["unlabelled_pct"] = round(100.0 * unlabelled / n, 2) if n else None

        fib = int(c[fib_values].sum()) if fib_values else 0
        row["fibrosis_pct"] = round(100.0 * fib / n, 2) if n else None
        row["fibrosis_share_pct"] = round(100.0 * fib / total_fib, 1) if total_fib else None

        if hu is not None:
            h = hu[np.isin(lob, sel)]
            if h.size:
                row["mean_hu"] = round(float(h.mean()), 1)
                row["laa950_pct"] = round(100.0 * float((h < LAA_HU).mean()), 2)
                row["perc15_hu"] = round(float(np.percentile(h, 15)), 1)
                row["haa_pct"] = round(100.0 * float(((h >= HAA_RANGE[0]) & (h <= HAA_RANGE[1])).mean()), 2)
        rows.append(row)

    # Sanity checks
    ild_any = np.isin(ild_arr, labelled_values)
    ild_total = int(ild_any.sum())
    ild_outside = int((ild_any & ~in_lobe).sum())
    checks = {
        "missing_lobes": [c for c in LOBES if c not in lobe_idx or counts[LOBES.index(c)].sum() == 0],
        "ild_voxels_outside_lobes_pct": round(100.0 * ild_outside / ild_total, 2) if ild_total else None,
        "fibrosis_classes": [c for c in fibrosis if c in ild_idx],
        "voxel_ml": voxel_ml,
    }
    if lung_arr is not None and lung_idx is not None:
        lung_ml = int((lung_arr == lung_idx).sum()) * voxel_ml
        lobe_ml = total_vox * voxel_ml
        checks["lung_mask_ml"] = round(lung_ml, 1)
        checks["lobe_sum_vs_lung_mask_pct"] = round(100.0 * (lobe_ml - lung_ml) / lung_ml, 1) if lung_ml else None
    return {"rows": rows, "checks": checks}


# ---------------------------------------------------------------- output

def print_table(result: Dict, ild_names: List[str], threshold: float) -> None:
    rows = result["rows"]
    has_density = any("mean_hu" in r for r in rows)
    cols = [("Volume mL", "volume_ml"), ("% lung", "pct_of_lung"), ("% side", "pct_of_side")]
    cols += [(n, f"{n}_pct") for n in ild_names if n != "healthy"]
    cols += [("fibrosis", "fibrosis_pct"), ("fib share", "fibrosis_share_pct")]
    if has_density:
        cols += [("MLD HU", "mean_hu"), ("<-950 %", "laa950_pct"), ("P15 HU", "perc15_hu"), ("dense %", "haa_pct")]
    flagged = {f"{n}_pct" for n in ild_names if n != "healthy"} | {"fibrosis_pct"}

    def cell(row, key):
        v = row.get(key)
        if v is None:
            return "-"
        s = f"{v:.1f}" if isinstance(v, float) else str(v)
        return s + ("*" if key in flagged and v >= threshold else " ")

    widths = [max(len(h), 8) for h, _ in cols]
    label_w = max(len(label) for _, label, _, _ in ROWS) + 2
    print("".ljust(label_w) + "  ".join(h.rjust(w) for (h, _), w in zip(cols, widths)))
    for row, (_, label, _, _) in zip(rows, ROWS):
        print(label.ljust(label_w) + "  ".join(cell(row, k).rjust(w) for (_, k), w in zip(cols, widths)))
    print(f"\n* = pattern >= {threshold:g} % of the region. Pattern % = share of that lobe/lung; "
          "fib share = % of all fibrosis that lies in the region.")

    ch = result["checks"]
    print(f"Fibrosis = {' + '.join(ch['fibrosis_classes']) or '(no fibrosis classes in this save)'}")
    if ch["missing_lobes"]:
        print(f"WARNING: lobes missing or empty: {', '.join(ch['missing_lobes'])}")
    if ch.get("ild_voxels_outside_lobes_pct") is not None:
        print(f"ILD voxels outside the lobe mask: {ch['ild_voxels_outside_lobes_pct']} % (not counted)")
    if "lung_mask_ml" in ch:
        print(f"Lung mask: {ch['lung_mask_ml']} mL; lobe sum differs by {ch['lobe_sum_vs_lung_mask_pct']} %")
        if ch["lobe_sum_vs_lung_mask_pct"] is not None and abs(ch["lobe_sum_vs_lung_mask_pct"]) > 5:
            print("WARNING: lobe sum and lung mask differ by more than 5 % - check both masks")


def write_csv(path: str, result: Dict, meta: Dict) -> None:
    keys: List[str] = []
    for r in result["rows"]:
        keys += [k for k in r if k not in keys]
    meta_keys = list(meta)
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=meta_keys + keys)
        w.writeheader()
        for r in result["rows"]:
            w.writerow({**meta, **{k: ("" if r.get(k) is None else r.get(k)) for k in keys}})


# ---------------------------------------------------------------- main

STALE_PAIRING_HOURS = 6  # same as regional_stats.STALE_PAIRING_SECONDS


def _hours_apart(a: str, b: str) -> Optional[float]:
    from datetime import datetime

    try:
        ta, tb = (datetime.fromisoformat(t.replace("Z", "+00:00")) for t in (a, b))
    except (ValueError, AttributeError):
        return None
    return abs((ta - tb).total_seconds()) / 3600.0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Per-lobe ILD statistics from the tool's saved segmentations.")
    p.add_argument("--datastore", help="user datastore folder (contains labels/ and the cached <image>.nii.gz)")
    p.add_argument("--image", help="image id (series UID); newest lobe/ILD/lung saves are used")
    p.add_argument("--lobes", help="lobe save (.nrrd); overrides the automatic choice")
    p.add_argument("--ild", help="ILD save (.nrrd); overrides the automatic choice")
    p.add_argument("--lung", help="lung save (.nrrd), optional")
    p.add_argument("--ct", help="CT image (.nii.gz) for density numbers; 'none' to skip")
    p.add_argument("--fibrosis", default=",".join(DEFAULT_FIBROSIS),
                   help="classes counted as fibrosis, comma-separated (default: %(default)s)")
    p.add_argument("--threshold", type=float, default=5.0, help="mark patterns >= this %% (default 5)")
    p.add_argument("--csv", help="write the table as CSV (one row per region)")
    p.add_argument("--json", help="write the full result as JSON")
    a = p.parse_args(argv)

    if a.datastore and not a.image and not a.lobes:
        list_datastore(a.datastore)
        return 0

    saves = saves_for_image(a.datastore, a.image) if a.datastore and a.image else []
    lobe_save = read_header(a.lobes) if a.lobes else newest(saves, lambda s: bool(lobe_indices(s)))
    ild_save = read_header(a.ild) if a.ild else newest(saves, lambda s: bool(ild_indices(s)))
    lung_save = read_header(a.lung) if a.lung else newest(saves, lambda s: lung_index(s) is not None)
    if not lobe_save:
        p.error("no lobe save found (run and save nnunet_lobes first, or pass --lobes)")
    if not ild_save:
        p.error("no ILD save found (run and save nnunet_ild / sam2_ild first, or pass --ild)")

    ct_path = a.ct
    if ct_path is None and a.datastore and a.image:
        guess = os.path.join(a.datastore, a.image + ".nii.gz")
        ct_path = guess if os.path.isfile(guess) else None
    if ct_path and ct_path.lower() == "none":
        ct_path = None

    if lobe_save["path"] == ild_save["path"]:
        print("WARNING: lobes and ILD come from the same save. One labelmap can't hold both on the "
              "same voxel, so lobe volumes are wrong where ILD was drawn.", file=sys.stderr)

    lobe_arr, spacing = read_lps(lobe_save["path"])
    ild_arr, ild_spacing = read_lps(ild_save["path"])
    if ild_arr.shape != lobe_arr.shape or not np.allclose(ild_spacing, spacing, atol=1e-4):
        p.error(f"lobe and ILD saves have different geometry ({lobe_arr.shape} vs {ild_arr.shape}) "
                "- they must come from the same image")
    lung_arr = None
    if lung_save:
        lung_arr, _ = read_lps(lung_save["path"])
        if lung_arr.shape != lobe_arr.shape:
            print("WARNING: lung save has a different geometry - lung-mask check skipped", file=sys.stderr)
            lung_arr = None
    ct_arr = None
    if ct_path:
        ct_arr, _ = read_lps(ct_path)
        if ct_arr.shape != lobe_arr.shape:
            print(f"WARNING: CT {ct_arr.shape} doesn't match the saves {lobe_arr.shape} - density skipped",
                  file=sys.stderr)
            ct_arr = None

    ild_idx = ild_indices(ild_save)
    fibrosis = [c.strip() for c in a.fibrosis.split(",") if c.strip()]
    result = compute_lobe_stats(
        lobe_arr, lobe_indices(lobe_save), ild_arr, ild_idx, spacing, fibrosis,
        lung_arr, lung_index(lung_save) if lung_save else None, ct_arr,
    )

    meta = {
        "image": a.image or "",
        "lobe_save": lobe_save["tag"], "lobe_saved_at": lobe_save["saved_at"],
        "ild_save": ild_save["tag"], "ild_model": ild_save["model"], "ild_saved_at": ild_save["saved_at"],
        "lung_save": lung_save["tag"] if lung_save else "",
        "ct": os.path.basename(ct_path) if ct_arr is not None else "",
        "fibrosis_classes": "+".join(result["checks"]["fibrosis_classes"]),
    }
    print(f"Lobes: {meta['lobe_save']} ({meta['lobe_saved_at'][:16]})   "
          f"ILD: {meta['ild_save']} {meta['ild_model']} ({meta['ild_saved_at'][:16]})   "
          f"Lung: {meta['lung_save'] or '-'}   CT: {meta['ct'] or '-'}\n")
    print_table(result, [n for n in ILD_CLASSES if n in ild_idx], a.threshold)
    gap_h = _hours_apart(lobe_save["saved_at"], ild_save["saved_at"])
    if gap_h is not None and gap_h > STALE_PAIRING_HOURS:
        print(f"WARNING: lobe and ILD saves are {gap_h:.0f} h apart - check they are the intended pair "
              "(same rule as Regional Stats)")

    if a.csv:
        write_csv(a.csv, result, meta)
        print(f"\nCSV written to {a.csv}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump({"meta": meta, **result}, f, indent=2)
        print(f"JSON written to {a.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
