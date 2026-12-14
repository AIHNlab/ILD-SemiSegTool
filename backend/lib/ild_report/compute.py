"""Numbers and figures of the ILD report (lib/ild_report/__init__.py renders them).

Reads the user's newest saved segmentations of one scan - lung (nnunet_lung),
ILD patterns (nnunet_ild / sam2_ild), lobes (nnunet_lobes; required) and,
if present, airways (nnunet_airways) - plus the cached CT and its DICOM tags,
and writes into `out_dir`:
  data.json      every number the PDF shows
  report.csv     all details, long format (one row per region x measure)
  render3d.png, distribution.png, coronal.png, histogram.png, and when those
  tabs' results were saved: fissures.png (Fissure Analysis), airways.png (Airway Split)
Read-only: nothing in the datastore is changed.

Per-lobe numbers come from lib/lobe_stats.py (classes matched by name from
each save's NRRD header); the 12 regions use the same rules as
lib/regional_stats.py, so they match the Regional Stats panel. The "impression" is a transparent rule-based
screen (thresholds in SCREEN below), a research aid, not a diagnosis.
"""
import csv
import glob
import json
import logging
import os
import re
import time
from datetime import datetime

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pydicom
import SimpleITK as sitk
from matplotlib import font_manager
from scipy import ndimage

from lib import lobe_stats as LS
from lib.lung_density import region_stats
from lib.regional_stats import ILD_MODELS, LUNG_MODELS, inside_distance_mm

logger = logging.getLogger(__name__)

FONT_DIR = os.path.join(os.path.dirname(__file__), "fonts")
for _f in glob.glob(os.path.join(FONT_DIR, "*.ttf")):
    font_manager.fontManager.addfont(_f)
plt.rcParams["font.family"] = "IBM Plex Sans"
plt.rcParams.update({"text.color": "#555555", "axes.labelcolor": "#555555", "xtick.color": "#555555", "ytick.color": "#555555", "axes.edgecolor": "#9a9a9a"})

RED_PCT = 5.0
SOFTWARE = "ILD-SemiSegTool report 1.2"
NOISE_HIGH_HU = 30.0  # fissure roughness: image noise above this is flagged (provisional)
# Fissure Analysis classes (viewer names) -> fissure_analysis.FISSURES numbering
FISSURE_NAMES = {"Left oblique fissure": 1, "Right oblique fissure": 2, "Right horizontal fissure": 3}
FISSURE_KEYS = {1: "left_oblique", 2: "right_oblique", 3: "right_horizontal"}
FISSURE_LABEL = {"right_oblique": "Right oblique", "right_horizontal": "Right horizontal", "left_oblique": "Left oblique"}
COLORS = {
    "healthy": (76, 175, 80), "ggo": (255, 235, 59), "reticulation": (233, 30, 99),
    "consolidation": (160, 0, 0), "honeycombing": (255, 152, 0), "reticulation_ggo": (0, 188, 212),
    "bronchiectasis": (33, 150, 243), "emphysema": (156, 39, 176), "unclassified": (158, 158, 158),
}
PRETTY = {"ggo": "GGO", "healthy": "Healthy", "reticulation": "Reticulation", "honeycombing": "Honeycombing",
          "emphysema": "Emphysema", "consolidation": "Consolidation", "reticulation_ggo": "Reticulation+GGO",
          "bronchiectasis": "Bronchiectasis", "unclassified": "Unclassified"}
FIBROSIS = {"reticulation", "honeycombing", "reticulation_ggo"}
LOBE_ORDER = ["RUL", "RML", "RLL", "LUL", "LLL"]
LOBE_SIDE = {"RUL": "right", "RML": "right", "RLL": "right", "LUL": "left", "LLL": "left"}
LOBE_UPPER = {"RUL", "LUL"}
LOBE_LOWER = {"RLL", "LLL"}
ZONES12 = ("lower", "middle", "upper")


def read_lps(path, pixel=None):
    img = sitk.ReadImage(path, pixel) if pixel else sitk.ReadImage(path)
    o = sitk.DICOMOrientImageFilter()
    o.SetDesiredCoordinateOrientation("LPS")
    return o.Execute(img)


def fh_raw_classes(path):
    """The raw "classes:=" JSON of a saved .nrrd header (names, indices and viewer colours)."""
    with open(path, "rb") as f:
        for raw in f:
            line = raw.decode("utf-8", "replace").rstrip("\r\n")
            if not line or f.tell() > 65536:
                break
            if line.startswith("classes:="):
                return line.split(":=", 1)[1]
    return None


def fissure_planes(L):
    """Same result as lib.fissure_analysis._planes (voxels of lobe group A 6-adjacent to
    group B, and B to A; 1 = left oblique, 2 = right oblique, 3 = right horizontal, the
    later number winning), from one pass of neighbour comparisons instead of dilations.
    L: LUL 1, LLL 2, RUL 3, RML 4, RLL 5."""
    pair = np.zeros((6, 6), np.uint8)
    for a, b, k in ((1, 2, 1), (3, 5, 2), (4, 5, 2), (3, 4, 3)):
        pair[a, b] = pair[b, a] = k
    L = L.astype(np.uint8)
    out = np.zeros(L.shape, np.uint8)
    for ax in range(3):
        lo = [slice(None)] * 3; hi = [slice(None)] * 3
        lo[ax] = slice(None, -1); hi[ax] = slice(1, None)
        lo, hi = tuple(lo), tuple(hi)
        k = pair[L[lo], L[hi]]
        np.maximum(out[lo], k, out=out[lo])
        np.maximum(out[hi], k, out=out[hi])
    return out


def regional_12(lung_m, ild, ild_classes, spacing_zyx, voxel_ml, mm):
    """The 12 regions (side x zone x depth) with the same rules as
    lib/regional_stats.compute_regional_stats - midline split at the lung's
    bounding-box centre, equal thirds per side, peripheral = within `mm` of
    the lung surface - from arrays already in memory, in one counting pass."""
    xs = np.nonzero(lung_m.any(axis=(0, 1)))[0]
    is_left = np.arange(lung_m.shape[2]) > (xs.min() + xs.max()) / 2.0
    periph = inside_distance_mm(lung_m, spacing_zyx) <= mm
    code = np.full(lung_m.shape, -1, np.int16)
    sides = ("left", "right")
    for si, side in enumerate(sides):
        side_m = lung_m & (is_left if side == "left" else ~is_left)[None, None, :]
        zi = np.nonzero(side_m.any(axis=(1, 2)))[0]
        if len(zi) == 0:
            continue
        b = np.linspace(zi.min(), zi.max() + 1, 4)
        zone_of_z = np.searchsorted(b[1:3], np.arange(lung_m.shape[0]), side="right")  # 0 lower, 1 middle, 2 upper
        code[side_m] = (si * 6 + zone_of_z[:, None, None] * 2 + (~periph).astype(np.int16))[side_m]
    sel = code >= 0
    counts = np.bincount(code[sel].astype(np.int64) * 256 + ild[sel].astype(np.int64), minlength=12 * 256).reshape(12, 256)
    regions = []
    for si, side in enumerate(sides):
        for zi_, zone in enumerate(ZONES12):
            for di, depth in enumerate(("peripheral", "central")):
                c = counts[si * 6 + zi_ * 2 + di]
                n = int(c.sum())
                cp = {name: (100.0 * c[idx] / n if n else None) for idx, name in ild_classes.items()}
                cp["unclassified"] = 100.0 * c[0] / n if n else None
                regions.append({"side": side, "zone": zone, "depth": depth, "lung_volume_ml": n * voxel_ml, "class_percent": cp})
    return {"peripheral_distance_mm": mm, "classes": list(ild_classes.values()), "regions": regions}


def compute_report(datastore, IMAGE: str, OUT: str, PERIPH_MM: float = 20.0, RED: float = RED_PCT, USER: str = "") -> dict:
    """See the module docstring. Raises ValueError when a required save is missing."""
    os.makedirs(OUT, exist_ok=True)
    ct_path = datastore.get_image_uri(IMAGE)
    if not ct_path or not os.path.isfile(ct_path):
        raise ValueError("this scan's CT is not available on the server. Open it once with an AI model first")
    image_info = datastore.get_image_info(IMAGE) or {}

    def latest(models):
        found = []
        for tag in datastore.get_labels_by_image_id(IMAGE):
            info = datastore.get_label_info(IMAGE, tag) or {}
            if info.get("model") in models:
                found.append((info.get("ts", 0), tag, info))
        return sorted(found, key=lambda x: x[0])[-1] if found else None

    if not latest(LUNG_MODELS):
        raise ValueError("no saved lung segmentation for this scan. Run and save nnunet_lung first")
    if not latest(ILD_MODELS):
        raise ValueError("no saved ILD segmentation for this scan. Run and save nnunet_ild first")

    t0 = time.time()
    timings, _last = {}, [t0]

    def lap(name):  # stage timings (logged; data["timings"])
        now = time.time()
        timings[name] = round(now - _last[0], 2)
        _last[0] = now

    lung_ts, lung_tag, lung_info = latest(LUNG_MODELS)
    ild_ts, ild_tag, ild_info = latest(ILD_MODELS)
    lobe_rec = latest({"nnunet_lobes"})

    ct_img = read_lps(ct_path, sitk.sitkFloat32)
    lung_img = read_lps(datastore.get_label_uri(IMAGE, lung_tag))
    ild_img = read_lps(datastore.get_label_uri(IMAGE, ild_tag))
    ct = sitk.GetArrayFromImage(ct_img)
    lung_raw = sitk.GetArrayFromImage(lung_img)
    ild = sitk.GetArrayFromImage(ild_img).astype(np.int32)
    lung_hdr = LS.read_header(datastore.get_label_uri(IMAGE, lung_tag))
    ild_hdr = LS.read_header(datastore.get_label_uri(IMAGE, ild_tag))
    lung = lung_raw == LS.lung_index(lung_hdr)
    ild_idx = LS.ild_indices(ild_hdr)  # name -> voxel value, from the save header
    ild_classes = {v: k for k, v in sorted(ild_idx.items(), key=lambda kv: kv[1])}  # index -> name
    sx, sy, sz = lung_img.GetSpacing()
    spacing_zyx = (sz, sy, sx)
    voxel_ml = sx * sy * sz / 1000.0
    lap("---- 12 regions on the lung mask (same r")
    # ---- 12 regions on the lung mask (same rules as the Regional Stats panel)
    regional = regional_12(lung, ild, ild_classes, spacing_zyx, voxel_ml, PERIPH_MM)

    lap("---- lobes: header indices, lobe voxels ")
    # ---- lobes: header indices, lobe voxels only (lobe_stats.py convention)
    lobe_arr = None
    lobe_coverage = None
    lobe_res = None
    if lobe_rec:
        lobe_hdr = LS.read_header(datastore.get_label_uri(IMAGE, lobe_rec[1]))
        lobe_raw = sitk.GetArrayFromImage(read_lps(datastore.get_label_uri(IMAGE, lobe_rec[1]))).astype(np.int32)
        l_idx = LS.lobe_indices(lobe_hdr)
        code = np.zeros(256, np.int8)
        for k, ab in enumerate(LOBE_ORDER, start=1):
            if ab in l_idx:
                code[l_idx[ab]] = k
        lobe_arr = code[lobe_raw.astype(np.uint8)]
        lobe_coverage = float(np.count_nonzero(lobe_arr[lung]) / lung.sum())
        lobe_res = LS.compute_lobe_stats(lobe_raw, l_idx, ild, ild_idx, (sx, sy, sz), list(LS.DEFAULT_FIBROSIS),
                                         lung_raw, LS.lung_index(lung_hdr), None)



    def pattern_pct(mask):
        n = int(mask.sum())
        out = {}
        for idx, name in ild_classes.items():
            out[name] = 100.0 * np.count_nonzero((ild == idx) & mask) / n if n else None
        out["unclassified"] = 100.0 * np.count_nonzero((ild == 0) & mask) / n if n else None
        return n, out


    class_names = [ild_classes[i] for i in sorted(ild_classes)] + ["unclassified"]
    table = []
    side_split = "lobes"
    if lobe_res is not None:
        LEVEL = {"total": "lung", "left": "side", "right": "side"}
        NAME = {"total": "Total lung", "left": "Left lung", "right": "Right lung"}
        # density per row: CT values of lobe voxels only (much smaller than the volume),
        # region_stats for the rows in parallel threads (numpy releases the GIL)
        from concurrent.futures import ThreadPoolExecutor
        sel_l = lobe_arr > 0
        lobe_codes, lobe_hu = lobe_arr[sel_l], ct[sel_l]
        row_lobes = [[k + 1 for k, ab in enumerate(LOBE_ORDER) if ab in dict((x[0], x[2]) for x in LS.ROWS)[r["region"]]]
                     for r in lobe_res["rows"]]
        with ThreadPoolExecutor(max_workers=4) as ex:
            dens = list(ex.map(lambda li: region_stats(lobe_hu[np.isin(lobe_codes, li)], voxel_ml), row_lobes))
        for r, density in zip(lobe_res["rows"], dens):
            key = r["region"]
            pct = {c: r.get(f"{c}_pct") for c in class_names if c != "unclassified"}
            pct["unclassified"] = r["unlabelled_pct"]
            table.append({
                "level": LEVEL.get(key, "lobe"), "name": NAME.get(key, key), "volume_ml": r["volume_ml"],
                "pct_of_lung": r["pct_of_lung"], "pct_of_side": r["pct_of_side"],
                "fibrosis_pct": r["fibrosis_pct"], "fibrosis_share_pct": r["fibrosis_share_pct"],
                "pattern_pct": pct, "pattern_ml": {c: (pct[c] or 0) / 100 * r["volume_ml"] for c in pct},
                "density": density,
            })
    else:
        raise ValueError("no saved lobe segmentation for this scan. Run and save nnunet_lobes first")
    total_n = int(np.count_nonzero(lobe_arr))
    lung = lobe_arr > 0  # all further numbers on the lobe sum, so they agree with the table
    dist = inside_distance_mm(lung, spacing_zyx)
    periph = lung & (dist <= PERIPH_MM)

    # lobe x depth
    lobe_depth = []
    if lobe_arr is not None:
        sel = lobe_arr > 0
        key = (lobe_arr[sel].astype(np.int64) * 2 + (~periph[sel]).astype(np.int64)) * 256 + ild[sel].astype(np.int64)
        counts = np.bincount(key, minlength=12 * 256).reshape(12, 256)
        for k, ab in enumerate(LOBE_ORDER, start=1):
            for di, depth in enumerate(("peripheral", "central")):
                c = counts[k * 2 + di]
                n = int(c.sum())
                pct = {name: (100.0 * c[idx] / n if n else None) for idx, name in ild_classes.items()}
                pct["unclassified"] = 100.0 * c[0] / n if n else None
                lobe_depth.append({"lobe": ab, "depth": depth, "volume_ml": n * voxel_ml, "pattern_pct": pct})

    lap("---- verdict")
    # ---- verdict
    def fib(p):
        return sum((p.get(c) or 0) for c in FIBROSIS)


    verdict = []
    dist_parts = []  # per pattern: label, % of lung, predominance (None if too little)
    present_patterns = [c for c in class_names if c not in ("healthy", "unclassified")]
    whole_pct = table[0]["pattern_pct"]
    if lobe_arr is not None:
        by = {r["name"]: r for r in table if r["level"] == "lobe"}

        def group(names, key):
            v = sum(by[n]["volume_ml"] for n in names)
            return sum(key(by[n]["pattern_pct"]) * by[n]["volume_ml"] for n in names) / v if v else 0

        def describe(label, key):
            tot = key(whole_pct)
            if tot < 1.0:
                dist_parts.append({"label": label, "pct": tot, "how": None})
                return f"{label}: {tot:.1f} % of the lung, too little to describe a distribution."
            up, lo = group(LOBE_UPPER, key), group(LOBE_LOWER, key)
            pp = [d for d in lobe_depth]
            pv = sum(key(d["pattern_pct"]) * d["volume_ml"] for d in pp if d["depth"] == "peripheral")
            pvol = sum(d["volume_ml"] for d in pp if d["depth"] == "peripheral")
            cv = sum(key(d["pattern_pct"]) * d["volume_ml"] for d in pp if d["depth"] == "central")
            cvol = sum(d["volume_ml"] for d in pp if d["depth"] == "central")
            per, cen = pv / pvol, cv / cvol
            parts = []
            if lo >= 1.5 * up: parts.append("lower-lobe")
            elif up >= 1.5 * lo: parts.append("upper-lobe")
            if per >= 1.5 * cen: parts.append("peripheral")
            elif cen >= 1.5 * per: parts.append("central")
            how = " and ".join(parts) + " predominant" if parts else "diffuse, no clear predominance"
            dist_parts.append({"label": label, "pct": tot, "how": how})
            return f"{label} ({tot:.1f} % of lung): {how}."

        verdict.append(describe("Fibrosis (reticulation + honeycombing)", fib))
        for c in present_patterns:
            if c not in FIBROSIS:
                verdict.append(describe(PRETTY.get(c, c), lambda p, c=c: p.get(c) or 0))

    lap("---- scan details (DICOM tags of the fir")
    # ---- scan details (DICOM tags of the first slice; NIfTI imports have none)
    dcm_dir = os.path.join(os.path.dirname(ct_path), IMAGE)
    files = sorted(glob.glob(os.path.join(dcm_dir, "*.dcm")))
    ds0 = pydicom.dcmread(files[0], stop_before_pixels=True) if files else None


    def tag(name):
        v = ds0.get(name) if ds0 is not None else None
        if v is None or v == "": return None
        if isinstance(v, pydicom.multival.MultiValue): return "\\".join(str(x) for x in v)
        return str(v)


    manufacturer = tag("Manufacturer") or ""
    nifti = "NIfTI import" in manufacturer
    positions, orients = [], set()
    for f in files:
        d = pydicom.dcmread(f, stop_before_pixels=True)
        if "ImagePositionPatient" in d:
            positions.append([float(x) for x in d.ImagePositionPatient])
        if "ImageOrientationPatient" in d:
            orients.add(tuple(round(float(x), 3) for x in d.ImageOrientationPatient))
    integrity = []
    if len(orients) > 1:
        integrity.append("Slices have inconsistent orientation. Results are unreliable.")
    if min(ct.shape) < 10:
        integrity.append(f"Series is not a 3D volume ({ct.shape[0]} slices). Volumes cannot be measured.")
    if positions:
        p = np.array(positions)
        zs = np.sort(p[:, 2])
        gaps = np.diff(zs)
        if gaps.size:
            med = np.median(gaps)
            if np.any(np.abs(gaps - med) > 0.1 * med):
                integrity.append(f"Irregular slice spacing ({gaps.min():.2f}–{gaps.max():.2f} mm).")
            if np.any(gaps > 1.5 * med):
                integrity.append("Series has missing slices. Volumes will be underestimated.")
    modality = tag("Modality")
    kernel = tag("ConvolutionKernel")
    thickness = tag("SliceThickness")
    position = tag("PatientPosition")
    contrast = tag("ContrastBolusAgent")
    desc = tag("SeriesDescription") or ""
    lung_l = total_n * voxel_ml / 1000

    LUNG_KERNEL_HINTS = ("B6", "B7", "BR6", "BR7", "I7", "LUNG", "BONE", "FC5", "FC8", "YA", "YB", "YC", "L")
    warnings = []
    if modality and modality != "CT":
        warnings.append(("error", "Not a CT", f"This series is {modality}. ILD analysis requires CT."))
    for msg in integrity:
        warnings.append(("error", "Series integrity", msg))
    if kernel and not kernel.upper().replace(" ", "").startswith(LUNG_KERNEL_HINTS):
        warnings.append(("warning", "Soft kernel", f"Kernel {kernel} is a soft kernel. Fine ILD patterns may be under-detected; use the lung-kernel series if available."))
    if thickness and float(thickness) > 1.5:
        warnings.append(("warning", "Thick slices", f"Slices are {float(thickness):g} mm thick. ILD percentages are less reliable above 1.5 mm."))
    if re.search(r"\bEXP\b|exspiration|expiration", desc, re.I):
        warnings.append(("warning", "Expiratory scan", "Series name suggests an expiratory scan. Density and GGO will be overestimated."))
    if abs(lung_ts - ild_ts) > 6 * 3600:
        warnings.append(("warning", "Lung and ILD saves don't belong together",
                         f"Lung save from {datetime.fromtimestamp(lung_ts):%Y-%m-%d}, ILD save from {datetime.fromtimestamp(ild_ts):%Y-%m-%d}. Check that the lung mask is the intended one."))
    if contrast:
        warnings.append(("note", "Contrast-enhanced scan", "Contrast-enhanced scan. Density values are raised; compare only with contrast scans."))
    if position and position.upper() in ("HFP", "FFP"):
        warnings.append(("note", "Prone position", "Prone series. Results are not comparable with supine scans."))
    if lung_l < 3.0:
        warnings.append(("note", "Small lung volume", f"Lung volume {lung_l:.1f} L is low. Possible incomplete inspiration, or volume loss from fibrosis."))
    if nifti:
        warnings.append(("note", "NIfTI upload", "Scan settings were entered by the user (no DICOM information)."))
    uncl = table[0]["pattern_pct"]["unclassified"]
    if uncl > 5:
        warnings.insert(0, ("warning", "ILD save does not cover the lung",
                            f"{uncl:.1f} % of the lobe volume has no ILD class in the ILD save. Pattern percentages are likely underestimated; re-run the ILD model over the full lung."))
    lc = lobe_res["checks"]
    if lc.get("lobe_sum_vs_lung_mask_pct") is not None and abs(lc["lobe_sum_vs_lung_mask_pct"]) > 5:
        warnings.append(("warning", "Lobe and lung masks disagree", f"The lobes add up to {lc['lobe_sum_vs_lung_mask_pct']:+.1f} % of the lung mask volume; check both masks."))
    if lc.get("missing_lobes"):
        warnings.append(("warning", "Lobes missing", "No voxels for " + ", ".join(lc["missing_lobes"]) + "."))
    if lobe_coverage is not None and lobe_coverage < 0.95:
        warnings.append(("note", "Lobes incomplete", f"The lobe save covers {100*lobe_coverage:.0f} % of the lung mask; lung outside the lobes is not counted."))

    header = {
        "patient_id": tag("PatientID") or image_info.get("PatientID"),
        "study_uid": tag("StudyInstanceUID"), "series_uid": IMAGE,
        "study_date": tag("StudyDate"), "report_date": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "kernel": kernel, "slice_thickness_mm": float(thickness) if thickness else None,
        "contrast": "yes" if contrast else ("unknown" if nifti else "no"),
        "position": ("prone" if position.upper() in ("HFP", "FFP") else "supine") if position else "unknown",
        "position_tag": position, "lung_volume_l": lung_l, "manufacturer": manufacturer,
        "series_description": desc, "nifti": nifti,
        "spacing_mm": [round(sx, 3), round(sy, 3), round(sz, 3)], "dims": list(ct.shape[::-1]),
    }

    lap("---- figures")
    # ---- figures
    def rgb(c): return np.array(COLORS.get(c, (200, 200, 200))) / 255.0


    # (a) 3D surface rendering, anterior view: shaded front surfaces of each mask (2.5D ray cast along +y)
    from matplotlib.patches import Patch

    LIGHT = np.array([-0.45, 0.55, -0.70]); LIGHT /= np.linalg.norm(LIGHT)  # (x, z-up, depth); from viewer's upper left


    def surface(mask, sigma=1.2, ray=1, rev=False, spc=None, light=None):
        """Front surface of a mask seen along axis `ray` (1 = from anterior, 2 = from the
        patient's right; rev = from the other side): hit (z, other axis), depth mm, diffuse,
        specular. Smoothed on the mask's bounding box only (same result, much faster)."""
        sy_, sx_ = (sy, sx) if ray == 1 else (sx, sy)  # depth spacing, image column spacing
        sz_ = sz
        if spc is not None:  # an isotropic, rotated volume (see view_volume)
            sz_, sy_, sx_ = spc
        if ray != 1:
            mask = np.moveaxis(mask, ray, 1)
        if rev:
            mask = mask[:, ::-1, :]
        sigma = (sigma,) * 3 if spc is not None else (sigma * 0.8, sigma * 1.4, sigma * 1.4)  # voxels (z, depth, column): z is coarser
        Zs, Ys, Xs = mask.shape
        hit = np.zeros((Zs, Xs), bool)
        depth = np.zeros((Zs, Xs), np.float32)
        nz = [np.nonzero(mask.any(axis=tuple(j for j in range(3) if j != i)))[0] for i in range(3)]
        if any(len(a) == 0 for a in nz):
            return hit, depth, np.zeros_like(depth), np.zeros_like(depth)
        pad = [int(4 * sg) + 2 for sg in sigma]
        box = tuple(slice(max(a.min() - p_, 0), a.max() + p_ + 1) for a, p_ in zip(nz, pad))
        f = ndimage.gaussian_filter(mask[box].astype(np.float32), sigma) > 0.5
        hit[box[0], box[2]] = f.any(axis=1)
        depth[box[0], box[2]] = (np.argmax(f, axis=1) + box[1].start).astype(np.float32) * sy_
        if not hit.any():
            return hit, depth, np.zeros_like(depth), np.zeros_like(depth)
        _, ind = ndimage.distance_transform_edt(~hit, return_indices=True)
        dfill = ndimage.gaussian_filter(depth[tuple(ind)], (3.5, 2.0))
        gz = np.gradient(dfill, sz_, axis=0)
        gx = np.gradient(dfill, sx_, axis=1)
        n = np.stack([gx, -gz, -np.ones_like(gx)], -1)  # z index grows superior; image row 0 = inferior here
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        lt = LIGHT if light is None else light
        diff = np.clip(n @ lt, 0, 1)
        h = lt + np.array([0, 0, -1.0]); h /= np.linalg.norm(h)
        spec = np.clip(n @ h, 0, 1) ** 24
        return hit, depth, diff, spec


    Z, Y, X = lung.shape
    img = np.ones((Z, X, 3))
    zbuf = np.full((Z, X), np.inf)

    # airways (trachea / bronchi), grey
    air_rec = latest({"nnunet_airways"})
    air = None
    if air_rec:
        ah = LS.read_header(datastore.get_label_uri(IMAGE, air_rec[1]))
        ar = sitk.GetArrayFromImage(read_lps(datastore.get_label_uri(IMAGE, air_rec[1])))
        vals = [v for k, v in ah["classes"].items() if k.lower() in ("trachea", "bronchi", "airway")]
        if vals and ar.shape == lung.shape:
            air = np.isin(ar, vals)

    layers = []
    for c in class_names:
        if c in ("healthy", "unclassified"):
            continue
        m = (ild == ild_idx[c]) & lung
        if m.sum() > 50:
            layers.append((rgb(c), surface(m, 1.0), 0.85))
    if air is not None and air.any():
        layers.append((np.array([0.62, 0.62, 0.64]), surface(air, 1.0), 1.0))
    for col, (hit, depth, diff, spec), a in layers:
        sel = hit & (depth < zbuf)
        shade = col * (0.38 + 0.62 * diff[..., None]) + 0.28 * spec[..., None]
        img[sel] = (1 - a) * img[sel] + a * np.clip(shade[sel], 0, 1)
        zbuf[sel] = depth[sel]

    # lung: glass shell, more opaque at the rim
    hit, depth, diff, spec = surface(lung, 1.5)
    rim = 1 - np.clip(ndimage.distance_transform_edt(hit) * sx / 10.0, 0, 1)
    alpha = np.where(hit, 0.07 + 0.45 * rim ** 2, 0)
    glass = np.array([0.80, 0.83, 0.88]) * (0.80 + 0.20 * diff[..., None]) + 0.25 * spec[..., None]
    img = (1 - alpha[..., None]) * img + alpha[..., None] * np.clip(glass, 0, 1)

    img = img[::-1]  # superior at top
    occupied = (hit | (zbuf < np.inf))[::-1]
    zz, xx = np.nonzero(occupied)
    img = img[max(zz.min() - 6, 0):zz.max() + 6, max(xx.min() - 6, 0):xx.max() + 6]
    h_mm, w_mm = img.shape[0] * sz, img.shape[1] * sx
    FH = 4.0 * h_mm / w_mm + 0.7
    fig = plt.figure(figsize=(4.0, FH), dpi=220)
    ax = fig.add_axes([0, 0.7 / FH, 1, 1 - 0.7 / FH])
    ax.imshow(img, aspect=sz / sx, interpolation="bilinear"); ax.axis("off")
    # orientation marker (radiological: patient right on image left)
    oa = fig.add_axes([0.01, 0.01, 0.17, 0.17]); oa.axis("off"); oa.set_xlim(-1.7, 1.7); oa.set_ylim(-1.7, 1.7)
    for dx, dy, t in ((-1, 0, "R"), (1, 0, "L"), (0, 1, "S"), (0, -1, "I")):
        oa.annotate("", xy=(dx, dy), xytext=(0, 0), arrowprops=dict(arrowstyle="-|>", lw=0.6, color="#444", mutation_scale=5))
        oa.text(dx * 1.3, dy * 1.3, t, ha="center", va="center", fontsize=8, color="#444")
    shown = [c for c in class_names if c not in ("healthy", "unclassified") and ((ild == ild_idx[c]) & lung).sum() > 50]
    handles = [Patch(color=rgb(c), label=PRETTY.get(c, c)) for c in shown]
    if air is not None and air.any():
        handles.append(Patch(color=(0.62, 0.62, 0.64), label="Airways"))
    fig.legend(handles=handles, loc="lower right", ncol=2, fontsize=7.5, frameon=False,
               bbox_to_anchor=(0.99, 0.0), handlelength=1.0, columnspacing=1.0)
    fig.savefig(os.path.join(OUT, "render3d.png"))
    plt.close(fig)

    lap("(b) abnormal-pattern extent per lobe, pe")
    # (b) abnormal-pattern extent per lobe, peripheral vs central (healthy / unlabelled = remainder, not drawn)
    plt.rcParams.update({"font.size": 7, "axes.linewidth": 0.5,
                         "xtick.major.width": 0.5, "ytick.major.width": 0.5})
    if lobe_depth:
        show = [c for c in class_names if c not in ("healthy", "unclassified")]
        get = lambda lb, dp, c: next(d for d in lobe_depth if d["lobe"] == lb and d["depth"] == dp)["pattern_pct"].get(c) or 0
        tot = max(sum(get(lb, dp, c) for c in show) for lb in LOBE_ORDER for dp in ("peripheral", "central"))
        xmax = max(5, 5 * np.ceil(tot * 1.1 / 5))
        fig, axes = plt.subplots(1, 2, figsize=(4.4, 2.5), dpi=220, sharey=True)
        for ax, dp, title in ((axes[0], "peripheral", f"Peripheral (≤ {PERIPH_MM:g} mm)"), (axes[1], "central", "Central")):
            left_ = np.zeros(len(LOBE_ORDER))
            for c in show:
                vals = np.array([get(lb, dp, c) for lb in LOBE_ORDER])
                ax.barh(LOBE_ORDER, vals, left=left_, color=rgb(c), height=0.62, label=PRETTY.get(c, c), edgecolor=rgb(c) * 0.75, linewidth=[0.3 if v > 0 else 0 for v in vals])
                left_ += vals
            ax.set_xlim(0, xmax); ax.set_title(title, fontsize=7.5, loc="left", pad=3, color="#333333")
            ax.grid(axis="x", color="#e3e3e3", lw=0.5); ax.set_axisbelow(True)
            for sp in ("top", "right", "left"): ax.spines[sp].set_visible(False)
            ax.tick_params(axis="y", length=0)
            ax.set_xlabel("% of lobe region", fontsize=6.5, labelpad=2)
        axes[0].invert_yaxis()
        h, l = axes[0].get_legend_handles_labels()
        fig.legend(h, l, loc="lower center", ncol=len(show), fontsize=6.5, frameon=False, handlelength=1.0, bbox_to_anchor=(0.5, -0.01))
        fig.tight_layout(rect=(0, 0.07, 1, 1))
        fig.savefig(os.path.join(OUT, "distribution.png"))
        plt.close(fig)

    lap("(c) coronal slice through the middle of ")
    # (c) coronal slice through the middle of the lung, lung voxels coloured by HU
    from matplotlib.colors import Normalize
    yl = np.nonzero(lung.any(axis=(0, 2)))[0]
    zl = np.nonzero(lung.any(axis=(1, 2)))[0]; xl = np.nonzero(lung.any(axis=(0, 1)))[0]
    yc = int(round(np.nonzero(lung)[1].mean()))
    sl = ct[:, yc, :]
    lm = lung[:, yc, :]
    crop = (slice(max(zl.min() - 6, 0), zl.max() + 7), slice(max(xl.min() - 6, 0), xl.max() + 7))
    gray = np.clip((sl[crop] + 1350) / 1500, 0, 1)[::-1]  # lung window; superior at top
    norm = Normalize(-1000, -400)
    cmap = plt.get_cmap("RdYlBu_r")
    col = cmap(norm(np.clip(sl[crop], -1000, -400)))[::-1, :, :3]
    m = lm[crop][::-1]
    rgbimg = np.stack([gray] * 3, -1)
    rgbimg[m] = col[m]
    fig, ax = plt.subplots(figsize=(3.3, 2.5), dpi=220)
    ax.imshow(rgbimg, aspect=sz / sx, interpolation="bilinear"); ax.axis("off")
    sm = plt.cm.ScalarMappable(norm=norm, cmap=cmap)
    cb = fig.colorbar(sm, ax=ax, fraction=0.045, pad=0.02)
    cb.set_ticks([-1000, -900, -800, -700, -600, -500, -400]); cb.ax.tick_params(labelsize=6, length=2)
    cb.set_label("HU", fontsize=6.5); cb.outline.set_linewidth(0.4)
    ax.text(0.01, 0.99, "R", transform=ax.transAxes, fontsize=7, va="top", color="#555555")
    ax.text(0.99, 0.99, "L", transform=ax.transAxes, fontsize=7, va="top", ha="right", color="#555555")
    fig.tight_layout(pad=0.2); fig.savefig(os.path.join(OUT, "coronal.png")); plt.close(fig)

    lap("(d) HU histogram, % of lung voxels per 1")
    # (d) HU histogram, % of lung voxels per 10 HU
    fig, ax = plt.subplots(figsize=(3.4, 2.1), dpi=220)
    hu = ct[lung]
    hu = hu[(hu >= -1024) & (hu <= 0)]
    ax.hist(hu, bins=np.arange(-1020, 1, 10), color="#4a6f91", weights=np.full(hu.size, 100.0 / max(int(lung.sum()), 1)))
    for x0, x1 in ((-1000, -950), (-600, -250)):
        ax.axvspan(x0, x1, color="#8a8a8a", alpha=0.12, lw=0)
    ax.set_xlabel("HU", fontsize=7); ax.set_ylabel("% of lung", fontsize=7); ax.tick_params(labelsize=6.5)
    top = ax.get_ylim()[1]
    ax.text(-975, top * 0.92, "LAA", fontsize=6, color="#555555", ha="center"); ax.text(-425, top * 0.92, "HAA", fontsize=6, color="#555555", ha="center")
    [s_.set_visible(False) for s_ in (ax.spines["top"], ax.spines["right"])]
    fig.tight_layout(); fig.savefig(os.path.join(OUT, "histogram.png")); plt.close(fig)

    lap("---- ILD screen: transparent, rule-based")
    # ---- ILD screen: transparent, rule-based, research only. Thresholds are provisional.
    SCREEN = {"zone_ila_pct": 5.0, "fibrotic_zone_pct": 5.0, "honeycomb_lung_pct": 1.0,
              "haa_healthy_median": 4.3, "haa_borderline": 6.0, "haa_raised": 10.0, "min_ild_coverage": 90.0,
              "dependent_share": 60.0}
    ABNORMAL = [c for c in class_names if c not in ("healthy", "unclassified", "emphysema")]
    FIB = [c for c in class_names if c in FIBROSIS]
    # Fleischner-style zones: side x upper/middle/lower (both depths combined)
    zones = {}
    for g in regional["regions"]:
        k = (g["side"], g["zone"])
        z = zones.setdefault(k, {"ml": 0.0, "abn": 0.0, "fib": 0.0})
        v = g["lung_volume_ml"]; z["ml"] += v
        z["abn"] += v * sum((g["class_percent"].get(c) or 0) for c in ABNORMAL) / 100
        z["fib"] += v * sum((g["class_percent"].get(c) or 0) for c in FIB) / 100
    zone_rows = [{"side": s_, "zone": zn, "volume_ml": z["ml"], "abnormal_pct": 100 * z["abn"] / z["ml"] if z["ml"] else 0,
                  "fibrotic_pct": 100 * z["fib"] / z["ml"] if z["ml"] else 0} for (s_, zn), z in zones.items()]
    max_abn = max(zone_rows, key=lambda r: r["abnormal_pct"])
    max_fib = max(zone_rows, key=lambda r: r["fibrotic_pct"])
    honey = whole_pct.get("honeycombing") or 0
    # share of abnormal voxels in the posterior (dependent, if supine) third of the lung
    yl_ = np.nonzero(lung.any(axis=(0, 2)))[0]
    y_cut = yl_.min() + 2 * (yl_.max() - yl_.min()) / 3
    abn_idx = [i for i, n in ild_classes.items() if n in ABNORMAL]
    abn_mask = np.isin(ild, abn_idx) & lung
    dep_share = 100 * abn_mask[:, int(y_cut):, :].sum() / max(abn_mask.sum(), 1)
    whole_d = table[0]["density"]
    haa = whole_d.get("haa_pct")
    coverage = 100 - (whole_pct.get("unclassified") or 0)

    zone_name = lambda r: f"{r['side']} {r['zone']} zone"
    mlv, skw, kur = whole_d.get("mean_hu"), whole_d.get("skewness"), whole_d.get("kurtosis")
    fib_met = max_fib["fibrotic_pct"] > SCREEN["fibrotic_zone_pct"]
    hc_met = honey >= SCREEN["honeycomb_lung_pct"]
    ila_met = max_abn["abnormal_pct"] > SCREEN["zone_ila_pct"]
    haa_above = haa is not None and haa > 17.8
    criteria = [  # criterion, measured, reference, finding, status (met / not / info)
        {"criterion": "Fibrotic extent (reticulation + honeycombing)", "measured": f"{max_fib['fibrotic_pct']:.1f} % ({zone_name(max_fib)})",
         "reference": "> 5 % of any zone", "finding": "Met" if fib_met else "Not met", "status": "met" if fib_met else "not"},
        {"criterion": "Honeycombing", "measured": f"{honey:.1f} % of lung",
         "reference": "≥ 1 % of lung", "finding": "Met" if hc_met else "Not met", "status": "met" if hc_met else "not"},
        {"criterion": "Any ILD pattern (ILA extent)", "measured": f"{max_abn['abnormal_pct']:.1f} % ({zone_name(max_abn)})",
         "reference": "> 5 % of any zone", "finding": "Met" if ila_met else "Not met", "status": "met" if ila_met else "not"},
        {"criterion": "High-attenuation area (−600 to −250 HU)", "measured": f"{haa:.1f} %" if haa is not None else "n/a",
         "reference": "healthy: median 4.3 %, range 2.7–17.8 %",
         "finding": "Above healthy range" if haa_above else "Within healthy range", "status": "met" if haa_above else "not"},
        {"criterion": "Histogram (mean, skewness, kurtosis)", "measured": f"{mlv:.0f} HU, {skw:.2f}, {kur:.2f}",
         "reference": "fibrosis: ↑ mean, ↓ skewness, ↓ kurtosis; no validated cut-off", "finding": "Descriptive only", "status": "info"},
    ]

    limitations = []
    if coverage < SCREEN["min_ild_coverage"]:
        limitations.append(f"Incomplete ILD segmentation ({coverage:.0f} % of the lung); pattern extents are underestimated.")
    if abn_mask.sum() and dep_share >= SCREEN["dependent_share"]:
        limitations.append(f"{dep_share:.0f} % of abnormal voxels lie in the posterior third of the lung; dependent atelectasis, which is excluded from ILA, cannot be ruled out.")
    if header["contrast"] == "yes":
        limitations.append("Contrast-enhanced scan; attenuation values, including HAA, are raised.")
    elif header["contrast"] == "unknown":
        limitations.append("Contrast status unknown; contrast enhancement raises HAA.")
    if any("Expiratory" in w[1] for w in warnings):
        limitations.append("Probable expiratory acquisition; HAA and GGO are overestimated.")
    limitations.append("HAA is not adjusted for age, sex, height and weight.")

    if fib_met or hc_met:
        level, label = "high", "Fibrotic ILD features present"
    elif ila_met or haa_above:
        level, label = "mid", "Possible interstitial lung abnormality, non-fibrotic"
    else:
        level, label = "low", "No quantitative evidence of ILD"
    confidence = "low" if coverage < SCREEN["min_ild_coverage"] else ("moderate" if len(limitations) > 1 else "high")
    summary = {
        "high": "Fibrotic patterns reach the quantitative threshold.",
        "mid": "The ILA extent criterion is met without fibrotic features." if ila_met else "HAA is above the healthy reference range without a fibrotic pattern.",
        "low": "No criterion is met.",
    }[level]
    short_lim = []
    if coverage < SCREEN["min_ild_coverage"]: short_lim.append(f"ILD segmentation covers {coverage:.0f} % of lung")
    if abn_mask.sum() and dep_share >= SCREEN["dependent_share"]: short_lim.append("possible dependent atelectasis")
    if header["contrast"] != "no": short_lim.append("contrast " + ("enhanced" if header["contrast"] == "yes" else "unknown"))
    if any("Expiratory" in w[1] for w in warnings): short_lim.append("expiratory scan")
    zs_ = lambda r: f"{r['side']} {r['zone']} zone"
    tiles = [
        {"label": "Fibrotic extent (max. zone)", "value": f"{max_fib['fibrotic_pct']:.1f} %", "sub": zs_(max_fib), "ref": "> 5 % of a zone", "status": "met" if fib_met else "not"},
        {"label": "ILD pattern extent (max. zone)", "value": f"{max_abn['abnormal_pct']:.1f} %", "sub": zs_(max_abn), "ref": "> 5 % of a zone (ILA)", "status": "met" if ila_met else "not"},
        {"label": "Honeycombing", "value": f"{honey:.1f} %", "sub": "whole lung", "ref": "≥ 1 % of lung", "status": "met" if hc_met else "not"},
        {"label": "High-attenuation area", "value": f"{haa:.1f} %", "sub": "whole lung", "ref": "healthy 2.7–17.8 %", "status": "met" if haa_above else "not"},
        {"label": "Mean lung density", "value": f"{mlv:.1f} HU".replace("-", "\u2212"), "sub": "whole lung", "ref": f"skewness {skw:.2f}, kurtosis {kur:.2f} (descriptive)", "status": "info"},
    ]
    screen = {"tiles": tiles, "short_limitations": short_lim, "level": level, "label": label, "confidence": confidence, "summary": summary, "criteria": criteria,
              "limitations": limitations, "zones": zone_rows, "thresholds": SCREEN,
              "dependent_share_pct": dep_share, "ild_coverage_pct": coverage}

    lap("---- saves of this scan with the tabs' r")
    # ---- saves of this scan with the tabs' results (Fissure Analysis, Airway Split)
    all_saves = []
    for tag_ in datastore.get_labels_by_image_id(IMAGE):
        inf = datastore.get_label_info(IMAGE, tag_) or {}
        all_saves.append((inf.get("ts", 0), tag_, inf))
    all_saves.sort(key=lambda x: x[0])

    def newest_with(result_key, class_names_any=()):
        """(save with that tab's result and, if possible, its classes; result)."""
        hits = [r for r in all_saves if isinstance((r[2].get("results") or {}).get(result_key), dict)]
        if not hits:
            return None, None
        for r in reversed(hits):
            names = set(LS.read_header(datastore.get_label_uri(IMAGE, r[1]))["classes"])
            if not class_names_any or names & set(class_names_any):
                return r, r[2]["results"][result_key]
        return None, hits[-1][2]["results"][result_key]

    def legend_patches(ax_or_fig, items, **kw):
        h = [Patch(color=c, label=l) for c, l in items]
        ax_or_fig.legend(handles=h, frameon=False, handlelength=1.0, columnspacing=1.0, **kw)

    def composite(shape, layers, glass_layers, px=None, over_opaque=1.0):
        """Opaque layers by depth, then glass shells (tint, surface) on top."""
        img_ = np.ones(shape + (3,))
        zb = np.full(shape, np.inf)
        for colr, (hit_, dep_, dif_, spe_), a_ in layers:
            sel_ = hit_ & (dep_ < zb)
            sh_ = colr * (0.38 + 0.62 * dif_[..., None]) + 0.28 * spe_[..., None]
            img_[sel_] = (1 - a_) * img_[sel_] + a_ * np.clip(sh_[sel_], 0, 1)
            zb[sel_] = dep_[sel_]
        for tint, (hit_, dep_, dif_, spe_), base in glass_layers:
            rim_ = 1 - np.clip(ndimage.distance_transform_edt(hit_) * (px or sx) / 10.0, 0, 1)
            al_ = np.where(hit_ & (dep_ < zb + 1.0), base + 0.40 * rim_ ** 2, 0)  # only shells in front tint what is behind
            al_ = np.where(np.isfinite(zb), al_ * over_opaque, al_)  # fainter over opaque layers (keeps them readable)
            gl_ = tint * (0.80 + 0.20 * dif_[..., None]) + 0.25 * spe_[..., None]
            img_ = (1 - al_[..., None]) * img_ + al_[..., None] * np.clip(gl_, 0, 1)
        return img_

    def missing_reason(r):  # as the Fissure Analysis tab (backend fissure_roughness_v2 thresholds)
        if r.get("rejected_frac") is None:
            return "too little visible fissure (< 100 voxels)"
        if not r.get("n_windows"):
            return "visible fissure too small or patchy: needs 10 cm²"
        return "could not be computed"

    lap("(e) fissures")
    # (e) fissures
    fissures = None
    fis_save, fis_res = newest_with("fissures", FISSURE_NAMES)
    if fis_res and isinstance(fis_res.get("fissures"), dict):
        per = fis_res["fissures"]
        rows_f = []
        noise = next((v.get("noise_hu") for v in per.values() if v.get("noise_hu") is not None), None)
        for key in ("right_oblique", "right_horizontal", "left_oblique"):
            r = per.get(key)
            if r is None:
                rows_f.append({"key": key, "name": FISSURE_LABEL[key], "missing": "not evaluable (lobe missing)"})
                continue
            rows_f.append({"key": key, "name": FISSURE_LABEL[key], "completeness_pct": r.get("completeness_pct"),
                           "rough_rms_mm": r.get("rough_rms_mm"), "kappa_mean": r.get("kappa_mean"),
                           "area_cm2": r.get("area_cm2"), "plane_area_cm2": r.get("plane_area_cm2"),
                           "missing": missing_reason(r), "details": r})
        fissures = {"rows": rows_f, "noise_hu": noise, "noise_high": noise is not None and noise > NOISE_HIGH_HU,
                    "noise_limit_hu": NOISE_HIGH_HU, "figure": False,
                    "save": fis_save[1] if fis_save else None}
        if fis_save:
            uri = datastore.get_label_uri(IMAGE, fis_save[1])
            fh = LS.read_header(uri)
            arr = sitk.GetArrayFromImage(read_lps(uri)).astype(np.int32)
            if arr.shape == lung.shape:
                # lobes as fissure_analysis numbers them: LUL 1, LLL 2, RUL 3, RML 4, RLL 5
                fl_idx = LS.lobe_indices(fh)
                lut_l, lut_v = np.zeros(256, np.uint8), np.zeros(256, np.uint8)  # one pass each, by lookup
                for k, ab in enumerate(("LUL", "LLL", "RUL", "RML", "RLL"), 1):
                    if ab in fl_idx:
                        lut_l[fl_idx[ab] & 255] = k
                for nm, k in FISSURE_NAMES.items():
                    if nm in fh["classes"]:
                        lut_v[fh["classes"][nm] & 255] = k
                a8 = arr.astype(np.uint8)
                L, vis = lut_l[a8], lut_v[a8]
                nzb = np.nonzero(L | vis)
                bb = tuple(slice(max(a.min() - 3, 0), a.max() + 4) for a in nzb)
                Lc, vc = L[bb], vis[bb]
                # the detected fissures were painted over the lobes: give those voxels back to a lobe
                Lc = Lc.copy()
                for _ in range(3):
                    hole = (vc > 0) & (Lc == 0)
                    if not hole.any():
                        break
                    nh = np.nonzero(hole)
                    hb = tuple(slice(max(a.min() - 1, 0), a.max() + 2) for a in nh)
                    Lc[hb] = np.where(hole[hb], ndimage.grey_dilation(Lc[hb], size=3), Lc[hb])
                planes = fissure_planes(Lc)
                # everything about the planes below works on their bounding box only
                npb = np.nonzero(planes)
                pb = tuple(slice(max(a.min() - 4, 0), a.max() + 5) for a in npb)
                covered = np.zeros(Lc.shape, bool)
                for k in (1, 2, 3):
                    pk, vk = planes == k, vc == k
                    if not pk.any() or not vk.any():
                        continue
                    nb = np.nonzero(pk | vk)
                    b2 = tuple(slice(max(a.min() - 6, 0), a.max() + 7) for a in nb)
                    d_ = ndimage.distance_transform_edt(~vk[b2], sampling=spacing_zyx)
                    covered[b2] |= pk[b2] & (d_ <= 3.0)
                # 3D side view of each lung on its own (the other lung is not drawn): that
                # lung's lobes as glass, its fissure planes green where a visible fissure lies
                # within 3 mm, red where it is missing.
                st = ndimage.generate_binary_structure(3, 1)
                clean = np.zeros(planes.shape, bool)
                for k in (1, 2, 3):  # drop stray bits (small lobe fragments make closed little surfaces)
                    pk = planes[pb] == k
                    if not pk.any():
                        continue
                    lab_, n_ = ndimage.label(pk, ndimage.generate_binary_structure(3, 3))
                    if n_ > 1:
                        sizes = np.bincount(lab_.ravel())[1:]
                        pk = np.isin(lab_, 1 + np.nonzero(sizes >= 0.2 * sizes.max())[0])
                    clean[pb] |= pk
                # smooth the visible / missing split into patches (majority over ~2 mm on the plane)
                pf = clean[pb].astype(np.float32)
                frac = ndimage.gaussian_filter(covered[pb].astype(np.float32) * pf, 1.5) / np.maximum(ndimage.gaussian_filter(pf, 1.5), 1e-6)
                vis_p, miss_p = np.zeros(planes.shape, bool), np.zeros(planes.shape, bool)
                vis_p[pb], miss_p[pb] = clean[pb] & (frac >= 0.5), clean[pb] & (frac < 0.5)

                def dilate_pb(m):  # binary dilation on the planes' box, pasted back full size
                    out_ = np.zeros(m.shape, bool)
                    out_[pb] = ndimage.binary_dilation(m[pb], st)
                    return out_
                # colours as in the viewer: the save's class colours (fallbacks if a save has none)
                col_by_idx = {}
                try:
                    for c_ in json.loads(fh_raw_classes(uri) or "[]"):
                        if "index" in c_ and isinstance(c_.get("color"), list) and len(c_["color"]) >= 3:
                            col_by_idx[int(c_["index"])] = np.array(c_["color"][:3], float) / 255.0
                except (ValueError, TypeError):
                    pass
                LOBE_AB = {1: "LUL", 2: "LLL", 3: "RUL", 4: "RML", 5: "RLL"}
                LOBE_NAME = {"LUL": "Left upper lobe", "LLL": "Left lower lobe", "RUL": "Right upper lobe", "RML": "Right middle lobe", "RLL": "Right lower lobe"}
                LOBE_FB = {1: (0.63, 0.63, 0.0), 2: (0.47, 0.31, 0.0), 3: (0.0, 0.47, 0.47), 4: (0.0, 0.47, 0.0), 5: (0.47, 0.16, 0.31)}
                FIS_FB = {1: (0.0, 0.31, 0.78), 2: (0.94, 0.63, 0.63), 3: (0.94, 0.31, 0.16)}
                lobe_c = {k: col_by_idx.get(fl_idx.get(ab, -1), np.array(LOBE_FB[k])) for k, ab in LOBE_AB.items()}
                fis_name = {v: n for n, v in FISSURE_NAMES.items()}
                fis_c = {k: col_by_idx.get(fh["classes"].get(fis_name[k], -1), np.array(FIS_FB[k])) for k in (1, 2, 3)}
                MISS_C = np.array([0.70, 0.70, 0.70])
                SPC = np.array([sz, sy, sx])
                ISO = 1.0  # mm per voxel of the rotated views

                def view_volume(vol, A):
                    """vol (cropped, labels) resampled so axis 0 = up, 1 = view depth, 2 = screen right."""
                    ext = np.array(vol.shape) * SPC
                    corners = np.array([[i, j, k] for i in (0, 1) for j in (0, 1) for k in (0, 1)]) * ext
                    q = corners @ A
                    lo, hi = q.min(0), q.max(0)
                    shape_ = tuple(int(v) for v in np.ceil((hi - lo) / ISO) + 1)
                    return ndimage.affine_transform(vol, (A * ISO) / SPC[:, None], offset=(A @ lo) / SPC,
                                                    output_shape=shape_, order=0)

                ANT, SUP = np.array([0.0, -1.0, 0.0]), np.array([1.0, 0.0, 0.0])  # (z, y, x) of LPS arrays
                panels = []
                for side, lobes_k, fis_k, lat in (("Right", (3, 4, 5), (2, 3), np.array([0.0, 0.0, -1.0])),
                                                  ("Left", (1, 2), (1,), np.array([0.0, 0.0, 1.0]))):
                    side_lobes = np.isin(Lc, lobes_k)
                    if not side_lobes.any():
                        continue
                    # look at the fissures face-on: mean of their plane normals (pointing to the
                    # front / top), turned towards the lung's outer side so the lung still reads
                    nsum = np.zeros(3)
                    nrm_dbg = {}
                    for k in fis_k:
                        pts = np.argwhere(planes == k)
                        if len(pts) < 50:
                            continue
                        pts = pts[:: max(1, len(pts) // 20000)] * SPC
                        n_ = np.linalg.svd(pts - pts.mean(0), full_matrices=False)[2][2]
                        if n_ @ (ANT + SUP) < 0:
                            n_ = -n_
                        nsum += n_ * len(pts)
                        nrm_dbg[k] = n_
                    e = (nsum / np.linalg.norm(nsum) if nsum.any() else np.zeros(3)) + 0.6 * lat
                    e /= np.linalg.norm(e)
                    if e[0] > 0.5:  # not too much from above
                        e[0] = 0.5
                        e[1:] *= np.sqrt(0.75) / max(np.linalg.norm(e[1:]), 1e-6)
                    logger.debug(f"fissure view {side}: e={np.round(e, 2)}, " + ", ".join(f"{k}: n={np.round(v, 2)} angle={np.degrees(np.arccos(abs(v @ e))):.0f}deg" for k, v in nrm_dbg.items()))
                    w = -e  # looking into the lung
                    up = SUP - (SUP @ w) * w
                    up /= np.linalg.norm(up)
                    A = np.stack([up, w, np.cross(up, w)], 1)  # output axes in (z, y, x) mm
                    nb = np.nonzero(side_lobes)
                    sb = tuple(slice(max(c.min() - 3, 0), c.max() + 4) for c in nb)
                    Lv = view_volume(np.where(side_lobes, Lc, 0)[sb].astype(np.uint8), A)
                    fv = np.zeros(Lc.shape, np.uint8)
                    m_ = miss_p & np.isin(planes, fis_k)  # where the lobes meet but no fissure was seen
                    if m_.any():
                        fv[dilate_pb(m_)] = 9
                    for k in fis_k:  # the detected fissure itself, as painted in the save
                        fv[ndimage.binary_dilation(vc == k)] = k
                    Fv = view_volume(fv[sb], A)
                    spc_ = (ISO, ISO, ISO)
                    head = np.array([-0.2, 0.3, -1.0]); head /= np.linalg.norm(head)  # light from behind the viewer
                    lay = [(fis_c[k], surface(Fv == k, 0.6, spc=spc_, light=head), 1.0) for k in fis_k if (Fv == k).any()]
                    if (Fv == 9).any():
                        lay.append((MISS_C, surface(Fv == 9, 0.7, spc=spc_, light=head), 1.0))
                    gls = [(lobe_c[k], surface(Lv == k, 1.0, spc=spc_, light=head), 0.16) for k in lobes_k if (Lv == k).any()]
                    im_ = composite((Lv.shape[0], Lv.shape[2]), lay, gls, px=ISO, over_opaque=0.3)[::-1]  # superior at top
                    occ = (Lv > 0).any(axis=1)[::-1]
                    zz_, cc_ = np.nonzero(occ)
                    im_ = im_[max(zz_.min() - 3, 0):zz_.max() + 4, max(cc_.min() - 3, 0):cc_.max() + 4]
                    words = [side.lower()] + (["front"] if e @ ANT > 0.25 else ["back"] if e @ ANT < -0.25 else []) \
                        + (["above"] if e[0] > 0.25 else [])
                    view = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]
                    leg = [(lobe_c[k], LOBE_NAME[LOBE_AB[k]]) for k in lobes_k] + [(fis_c[k], fis_name[k].capitalize()) for k in fis_k]
                    panels.append((f"{side} lung, seen from the {view}", im_, None, leg))
                if panels:
                    fig, axes = plt.subplots(1, len(panels), figsize=(7.0, 3.2), dpi=200)
                    axes = np.atleast_1d(axes)
                    for ax, (title, im_, ends, leg) in zip(axes, panels):
                        ax.imshow(im_, interpolation="bilinear"); ax.axis("off")
                        ax.set_title(title, fontsize=7, color="#333333")
                        legend_patches(ax, leg, loc="upper center", ncol=3, fontsize=6, bbox_to_anchor=(0.5, -0.02))
                    legend_patches(fig, [(MISS_C, "Missing fissure (lobes meet, no fissure seen)")],
                                   loc="lower center", ncol=1, fontsize=6.5, bbox_to_anchor=(0.5, 0.0))
                    fig.tight_layout(rect=(0, 0.05, 1, 1))
                    fig.savefig(os.path.join(OUT, "fissures.png")); plt.close(fig)
                    fissures["figure"] = True

    lap("(f) airways (Airway Split)")
    # (f) airways (Airway Split)
    airways = None
    aw_save, aw_res = newest_with("airwaysplit", ("trachea", "bronchi"))
    if aw_res:
        airways = {"measures": aw_res, "figure": False, "save": aw_save[1] if aw_save else None}
        if aw_save:
            uri = datastore.get_label_uri(IMAGE, aw_save[1])
            ah_ = LS.read_header(uri)["classes"]
            arr = sitk.GetArrayFromImage(read_lps(uri))
            if arr.shape == lung.shape and "trachea" in ah_ and "bronchi" in ah_:
                tr_m, br_m = arr == ah_["trachea"], arr == ah_["bronchi"]
                TR_C, BR_C = np.array([0.78, 0.36, 0.84]), np.array([0.0, 0.64, 0.56])
                im_ = composite(tr_m.shape[:1] + tr_m.shape[2:], [(TR_C, surface(tr_m, 0.8), 1.0), (BR_C, surface(br_m, 0.8), 1.0)], [])[::-1]
                occ = (tr_m | br_m).any(axis=1)[::-1]
                zz_, xx_ = np.nonzero(occ)
                im_ = im_[max(zz_.min() - 6, 0):zz_.max() + 7, max(xx_.min() - 6, 0):xx_.max() + 7]
                fig = plt.figure(figsize=(3.2, 3.2 * min(1.4, im_.shape[0] * sz / (im_.shape[1] * sx)) + 0.35), dpi=220)
                ax = fig.add_axes([0, 0.1, 1, 0.9])
                ax.imshow(im_, aspect=sz / sx, interpolation="bilinear"); ax.axis("off")
                ax.text(0.0, 0.98, "R", transform=ax.transAxes, fontsize=7, color="#555555", va="top")
                ax.text(1.0, 0.98, "L", transform=ax.transAxes, fontsize=7, color="#555555", va="top", ha="right")
                legend_patches(fig, [(TR_C, "Trachea"), (BR_C, "Bronchi")], loc="lower center", ncol=2, fontsize=7, bbox_to_anchor=(0.5, 0.0))
                fig.savefig(os.path.join(OUT, "airways.png")); plt.close(fig)
                airways["figure"] = True

    lap("(g) the saves the report used")
    # (g) the saves the report used
    def when(info):
        v = info.get("saved_at")
        try:
            return datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M") if v else None
        except ValueError:
            return v
    air_save = latest({"nnunet_airways"})
    saves_used = []
    for mask_name, rec in (("Lung", (lung_ts, lung_tag, lung_info)), ("Lobes", lobe_rec), ("Airways", air_save), ("ILD", (ild_ts, ild_tag, ild_info))):
        if not rec:
            saves_used.append({"mask": mask_name, "model": None})
            continue
        inf = rec[2]
        saves_used.append({"mask": mask_name, "model": inf.get("model"), "save": rec[1], "saved_at": when(inf),
                           "edited_by_hand": inf.get("edited_by_hand"), "editor": inf.get("editor") or USER or None})

    lap("---- data out")
    # ---- data out
    data = {
        "header": header, "warnings": warnings, "table": table, "lobe_depth": lobe_depth,
        "fissures": fissures, "airways": airways, "saves": saves_used, "distribution": dist_parts,
        "regional": regional, "verdict": verdict, "screen": screen, "lobe_checks": lobe_res["checks"], "classes": class_names,
        "pretty": {c: PRETTY.get(c, c) for c in class_names},
        "colors": {c: "#%02x%02x%02x" % COLORS.get(c, (200, 200, 200)) for c in class_names},
        "settings": {"peripheral_mm": PERIPH_MM, "red_pct": RED, "software": SOFTWARE, "side_split": side_split,
                     "lobe_coverage_pct": None if lobe_coverage is None else 100 * lobe_coverage},
        "provenance": {
            "lung": {"tag": lung_tag, "model": lung_info.get("model"), "saved_at": lung_info.get("saved_at")},
            "ild": {"tag": ild_tag, "model": ild_info.get("model"), "saved_at": ild_info.get("saved_at")},
            "lobes": None if not lobe_rec else {"tag": lobe_rec[1], "model": "nnunet_lobes", "saved_at": lobe_rec[2].get("saved_at")},
        },
    }
    json.dump(data, open(os.path.join(OUT, "data.json"), "w"), indent=1, default=float)

    lap("---- CSV (long format: one row per regio")
    # ---- CSV (long format: one row per region x measure)
    with open(os.path.join(OUT, "report.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["patient_id", "series_uid", "level", "region", "side", "zone", "depth", "measure", "unit", "value"])
        pid = header["patient_id"]

        def put(level, region, side, zone, depth, measure, unit, value):
            if value is None: value = ""
            elif isinstance(value, float): value = round(value, 4)
            w.writerow([pid, IMAGE, level, region, side, zone, depth, measure, unit, value])

        for r in table:
            side = "right" if "Right" in r["name"] or LOBE_SIDE.get(r["name"]) == "right" else ("left" if "Left" in r["name"] or LOBE_SIDE.get(r["name"]) == "left" else "")
            put(r["level"], r["name"], side, "", "", "volume", "mL", r["volume_ml"])
            put(r["level"], r["name"], side, "", "", "pct_of_lung", "%", r["pct_of_lung"])
            for c in class_names:
                put(r["level"], r["name"], side, "", "", f"{c}_pct", "%", r["pattern_pct"][c])
                put(r["level"], r["name"], side, "", "", f"{c}_volume", "mL", r["pattern_ml"][c])
            for k, v in r["density"].items():
                if k in ("voxels", "too_small", "volume_ml"): continue
                unit = "%" if k.endswith("_pct") else ("HU" if k.endswith("_hu") else ("g" if k == "mass_g" else ""))
                put(r["level"], r["name"], side, "", "", k, unit, v)
        for d in lobe_depth:
            reg = f"{d['lobe']} {d['depth']}"
            put("lobe_depth", reg, LOBE_SIDE[d["lobe"]], "", d["depth"], "volume", "mL", d["volume_ml"])
            for c in class_names:
                put("lobe_depth", reg, LOBE_SIDE[d["lobe"]], "", d["depth"], f"{c}_pct", "%", d["pattern_pct"][c])
        for z in screen["zones"]:
            reg = f"{z['side']} {z['zone']}"
            put("zone6", reg, z["side"], z["zone"], "", "ild_patterns_pct", "%", z["abnormal_pct"])
            put("zone6", reg, z["side"], z["zone"], "", "fibrotic_pct", "%", z["fibrotic_pct"])
        put("screen", "whole lung", "", "", "", "screen_result", "", screen["label"])
        for g in regional["regions"]:
            reg = f"{g['side']} {g['zone']} {g['depth']}"
            put("region12", reg, g["side"], g["zone"], g["depth"], "volume", "mL", g["lung_volume_ml"])
            for c, v in g["class_percent"].items():
                put("region12", reg, g["side"], g["zone"], g["depth"], f"{c}_pct", "%", v)
        if fissures:
            for r in fissures["rows"]:
                side = "left" if r["key"].startswith("left") else "right"
                for k, v in (r.get("details") or {}).items():
                    unit = "%" if k.endswith("_pct") else ("mm" if k.endswith("_mm") else ("cm2" if k.endswith("_cm2") else
                            ("HU" if k.endswith("_hu") else ("1/mm" if k in ("meanH_abs", "kappa_mean", "kappa_sd") else ("deg" if k.endswith("_deg") else "")))))
                    put("fissure", r["name"], side, "", "", k, unit, v)
        if airways:
            m_ = airways["measures"]
            for k, v in m_.items():
                if k in ("cross_section_rows", "seconds"):
                    continue
                unit = "mL" if k.endswith("_ml") else ("mm2" if k.endswith("_mm2") else ("mm" if k.endswith("_mm") else ""))
                put("airway", "trachea" if "trache" in k else ("bronchi" if "bronchi" in k else "airways"), "", "", "", k,
                    unit, (("yes" if v else "no") if isinstance(v, bool) else v))
            for row in m_.get("cross_section_rows") or []:
                reg = f"{row[0]} mm from top"
                for k, unit, v in zip(("area", "transverse", "ap"), ("mm2", "mm", "mm"), row[1:]):
                    put("trachea_cross_section", reg, "", "", "", k, unit, v)
        for sv in saves_used:
            for k in ("model", "save", "saved_at", "edited_by_hand", "editor"):
                put("save", sv["mask"], "", "", "", k, "", sv.get(k))

    lap("end")
    logger.info(f"ILD report for {IMAGE}: computed in {time.time() - t0:.1f}s; stages {timings}")
    return data
