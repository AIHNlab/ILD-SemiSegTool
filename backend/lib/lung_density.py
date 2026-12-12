"""Lung density numbers ("Lung Density" tab) - the standard quantitative-CT
density measures, computed from the CT under the viewer's current lung mask.

What it reports, per region (whole lung, right, left, and each lobe when the
lobes are available):

- volume (ml) and tissue mass (g, from HU: density = (HU + 1000) / 1000 g/ml)
- mean, SD, median and 15th percentile (Perc15) of HU
- LAA%: share of voxels below -950 HU (emphysema, inspiratory scan), below
  -910 HU and below -856 HU (air trapping - only meaningful on an
  expiratory scan)
- HAA%: share of voxels between -600 and -250 HU (MESA definition; denser
  lung - ground glass / reticulation)
- skewness and excess kurtosis of the HU histogram between -1024 and -200 HU
  (the classic IPF histogram markers: fibrosis -> higher mean, lower
  skewness and kurtosis)

Plus the whole-lung histogram (10 HU bins, -1000..0 HU) and two scan checks:
image noise in the lung (same estimate as Fissure Analysis) and the HU of
air in the trachea (should be close to -1000 HU; if it isn't, every
threshold above is shifted).

These match the measures of the reference tools (Chest Imaging Platform's
parenchyma phenotypes, Imbio Lung Density Analysis, Thirona LungQ), so the
numbers can be compared with theirs on the same scan and mask.

Input: the viewer's labelmap remapped to 1 = lung (any lung / ILD class),
2..6 = lobes (LUL, LLL, RUL, RML, RLL, same order as Fissure Analysis),
7 = trachea, 8 = airway not split into trachea/bronchi (both for the air check
only; never counted as lung), run-length
encoded (lib/label_upload.py), and the volume's geometry. The CT comes from
the user's datastore, resampled onto the viewer's grid (identity when the
grids already match, which is the normal case).

Why the lung is "every lung class" and not just "lung": the viewer has one
shared labelmap, so running the ILD model over a lung mask replaces lung
voxels with ggo / reticulation / ... - all of them are still lung.
"""

import logging
import time
from typing import Any, Dict, Optional

import numpy as np
import SimpleITK as sitk

from lib.label_upload import decode_rle

logger = logging.getLogger(__name__)

LOBES = {2: "LUL", 3: "LLL", 4: "RUL", 5: "RML", 6: "RLL"}
LEFT_LOBES, RIGHT_LOBES = (2, 3), (4, 5, 6)
TRACHEA, AIRWAY = 7, 8
# Air in the trachea should read close to -1000 HU; real scanners give about
# -970..-1000. Further off than this and the fixed thresholds are shifted.
AIR_EXPECTED_HU, AIR_TOLERANCE_HU = -1000, 50

LAA_THRESHOLDS = (-950, -910, -856)
HAA_RANGE = (-600, -250)
HIST_MOMENTS_RANGE = (-1024, -200)
HIST_RANGE, HIST_STEP = (-1000, 0), 10

# Lobes are used for per-lobe numbers (and the left/right split) only if they
# cover nearly all of the lung - otherwise an ILD run painted over them and
# per-lobe numbers would silently leave out the diseased voxels.
MIN_LOBE_COVERAGE = 0.95
MIN_REGION_VOXELS = 1000


def _r(v, digits=1) -> Optional[float]:
    v = float(v)
    return round(v, digits) if np.isfinite(v) else None


def region_stats(hu: np.ndarray, voxel_ml: float) -> Dict[str, Any]:
    """Density measures of one region's HU values (1D array)."""
    n = hu.size
    if n < MIN_REGION_VOXELS:
        return {"voxels": int(n), "too_small": True}
    hu = hu.astype(np.float64, copy=False)
    mean, sd = hu.mean(), hu.std()
    mass_g = np.clip(hu + 1000.0, 0.0, None).sum() / 1000.0 * voxel_ml
    out = {
        "voxels": int(n),
        "volume_ml": _r(n * voxel_ml),
        "mass_g": _r(mass_g),
        "mean_hu": _r(mean),
        "sd_hu": _r(sd),
        "median_hu": _r(np.median(hu)),
        "perc15_hu": _r(np.percentile(hu, 15)),
        "haa_pct": _r(100.0 * np.count_nonzero((hu >= HAA_RANGE[0]) & (hu <= HAA_RANGE[1])) / n, 2),
    }
    for t in LAA_THRESHOLDS:
        out[f"laa{-t}_pct"] = _r(100.0 * np.count_nonzero(hu < t) / n, 2)

    w = hu[(hu >= HIST_MOMENTS_RANGE[0]) & (hu <= HIST_MOMENTS_RANGE[1])]
    if w.size >= MIN_REGION_VOXELS:
        d = w - w.mean()
        m2 = np.mean(d**2)
        out["skewness"] = _r(np.mean(d**3) / m2**1.5, 2) if m2 > 0 else None
        out["kurtosis"] = _r(np.mean(d**4) / m2**2 - 3.0, 2) if m2 > 0 else None
    return out


def _viewer_image(arr_zyx: np.ndarray, geometry: Dict[str, Any]) -> sitk.Image:
    img = sitk.GetImageFromArray(arr_zyx)
    img.SetSpacing([float(s) for s in geometry["spacing"]])
    img.SetOrigin([float(o) for o in geometry["origin"]])
    rows = np.asarray(geometry["direction"], dtype=np.float64).reshape(3, 3)  # row a: direction of axis a
    img.SetDirection(rows.T.ravel().tolist())
    return img


def _air_hu(ct: np.ndarray, labels: np.ndarray) -> Optional[float]:
    """Median HU inside the trachea lumen (mask eroded 2 voxels, so the wall
    isn't sampled). With only an unsplit airway mask, its upper half stands in
    for the trachea (expects LPS: high z = superior)."""
    from scipy import ndimage as ndi

    airway = labels == TRACHEA
    if airway.sum() < 2000:
        airway = labels == AIRWAY
        if airway.sum() < 2000:
            return None
        zs = np.nonzero(airway.any((1, 2)))[0]
        airway[: (zs.min() + zs.max()) // 2] = False
    vals = ct[ndi.binary_erosion(airway, iterations=2)]
    return _r(np.median(vals)) if vals.size >= 200 else None


def analyse_density(raw: bytes, geometry: Dict[str, Any], ct_path: str) -> Dict[str, Any]:
    start = time.time()
    sizes = [int(s) for s in geometry["sizes"]]
    if len(sizes) != 3 or len(geometry.get("spacing", [])) != 3 or len(geometry.get("direction", [])) != 9 \
            or len(geometry.get("origin", [])) != 3:
        raise ValueError("bad geometry")
    labels = decode_rle(raw, int(np.prod(sizes))).reshape(sizes[::-1])
    if not ((labels >= 1) & (labels <= 6)).any():
        raise ValueError("there is no lung segmentation - run nnunet_lung (or the ILD / lobe model) first")

    viewer = _viewer_image(labels, geometry)
    ct = sitk.Resample(sitk.ReadImage(ct_path, sitk.sitkFloat32), viewer, sitk.Transform(), sitk.sitkLinear,
                       -1024.0, sitk.sitkFloat32)
    # LPS orientation: x index up = more Left, z index up = more Superior.
    orient = sitk.DICOMOrientImageFilter()
    orient.SetDesiredCoordinateOrientation("LPS")
    labels = sitk.GetArrayFromImage(orient.Execute(viewer))
    ct_arr = sitk.GetArrayFromImage(orient.Execute(ct))
    sp = viewer.GetSpacing()
    voxel_ml = sp[0] * sp[1] * sp[2] / 1000.0

    lung = (labels >= 1) & (labels <= 6)
    lung_n = int(lung.sum())
    lobe_n = int(((labels >= 2) & (labels <= 6)).sum())
    lobe_coverage = lobe_n / lung_n
    use_lobes = lobe_coverage >= MIN_LOBE_COVERAGE

    regions = [("whole", "Whole lung", lung)]
    if use_lobes:
        regions += [("right", "Right lung", np.isin(labels, RIGHT_LOBES)),
                    ("left", "Left lung", np.isin(labels, LEFT_LOBES))]
        regions += [(name.lower(), name, labels == k) for k, name in LOBES.items()]
        side_split = "lobes"
    else:
        # Same split as Regional Stats: the lung's own bounding-box x-midpoint.
        xs = np.nonzero(lung.any(axis=(0, 1)))[0]
        is_left = (np.arange(lung.shape[2]) > (xs.min() + xs.max()) / 2.0)[None, None, :]
        regions += [("right", "Right lung", lung & ~is_left), ("left", "Left lung", lung & is_left)]
        side_split = "midline"

    out_regions = []
    for key, name, mask in regions:
        stats = region_stats(ct_arr[mask], voxel_ml)
        out_regions.append({"key": key, "name": name, **stats})

    whole = ct_arr[lung]
    edges = np.arange(HIST_RANGE[0], HIST_RANGE[1] + HIST_STEP, HIST_STEP)
    counts, _ = np.histogram(np.clip(whole, HIST_RANGE[0], HIST_RANGE[1] - 1e-3), bins=edges)

    try:
        from lib.fissure_analysis import _noise_hu

        noise = _r(_noise_hu(ct_arr, lung))
    except Exception as e:  # too small a lung, ...
        logger.warning(f"Lung density: noise estimate failed: {e}")
        noise = None
    air = _air_hu(ct_arr, labels)

    logger.info(f"Lung density: {lung_n} lung voxels, lobes {lobe_coverage:.0%}, {time.time() - start:.1f}s")
    return {
        "regions": out_regions,
        "side_split": side_split,
        "lobe_coverage_pct": _r(100 * lobe_coverage),
        "histogram": {"start": HIST_RANGE[0], "step": HIST_STEP, "counts": counts.tolist()},
        "noise_hu": noise,
        "air_hu": air,
        "air_off": air is not None and abs(air - AIR_EXPECTED_HU) > AIR_TOLERANCE_HU,
        "spacing_mm": [_r(s, 3) for s in sp],
        "definitions": {
            "laa": list(LAA_THRESHOLDS),
            "haa": list(HAA_RANGE),
            "moments_range": list(HIST_MOMENTS_RANGE),
        },
    }
