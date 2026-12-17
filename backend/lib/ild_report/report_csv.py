"""The report as a CSV: the PDF's sections in the same order, each one a
titled table (blank row between sections), with every number the PDF leaves
out (all density measures, the 12 regions, lobe x depth, all fissure
measures, each trachea cross-section). Written from compute_report's data
dict, so it always matches the PDF.

UTF-8 with a byte-order mark, so spreadsheet programs show °, κ, ² and − as is.
"""
import csv
from datetime import datetime

# Units go in the column headers; cells hold bare numbers.
DENSITY_COLS = [
    ("volume_ml", "Volume (mL)", 1), ("mass_g", "Mass (g)", 1),
    ("mean_hu", "Mean (HU)", 1), ("sd_hu", "SD (HU)", 1), ("median_hu", "Median (HU)", 1),
    ("perc15_hu", "15th percentile (HU)", 1),
    ("laa950_pct", "LAA < -950 HU (%)", 2), ("laa910_pct", "LAA < -910 HU (%)", 2),
    ("laa856_pct", "LAA < -856 HU (%)", 2), ("haa_pct", "HAA -600 to -250 HU (%)", 2),
    ("skewness", "Skewness", 2), ("kurtosis", "Kurtosis", 2),
]
FISSURE_COLS = [
    ("completeness_pct", "Completeness (%)", 1),
    ("area_cm2", "Visible fissure area (cm2)", 1),
    ("plane_area_cm2", "Fissure plane area (cm2)", 1),
    ("rough_rms_mm", "Roughness RMS (mm)", 2),
    ("rough_p95_mm", "Roughness 95th percentile (mm)", 2),
    ("rough2d_rms_mm", "Roughness 2D RMS (mm)", 2),
    ("ang_irreg_deg", "Angular irregularity (deg)", 1),
    ("area_excess_pct", "Area excess over smooth surface (%)", 2),
    ("meanH_abs", "Mean |H| (1/mm)", 4),
    ("kappa_mean", "Mean |kappa| (1/mm)", 4),
    ("kappa_sd", "SD |kappa| (1/mm)", 4),
    ("tort_endpoints", "Tortuosity (endpoints)", 3),
    ("rejected_frac", "Rejected fraction", 3),
    ("n_windows", "Roughness windows", 0),
    ("n_patches", "Fissure patches", 0),
    ("n_segments", "Sagittal segments", 0),
    ("noise_hu", "Image noise (HU)", 1),
]
AIRWAY_ROWS = [
    ("trachea_volume_ml", "Trachea volume", "mL", 1),
    ("bronchi_volume_ml", "Bronchi volume", "mL", 1),
    ("trachea_length_mm", "Trachea length (along centreline)", "mm", 1),
    ("trachea_straight_mm", "Trachea length (straight, end to end)", "mm", 1),
    ("tortuosity", "Tortuosity", "", 2),
    ("mean_area_mm2", "Mean cross-section area", "mm2", 1),
    ("min_area_mm2", "Smallest cross-section area", "mm2", 1),
    ("area_2cm_above_carina_mm2", "Cross-section area 2 cm above carina", "mm2", 1),
    ("mean_tracheal_index", "Mean tracheal index (width / depth)", "", 2),
    ("tracheal_index_2cm_above_carina", "Tracheal index 2 cm above carina", "", 2),
    ("saber_sheath", "Saber-sheath trachea (index <= 0.67 at any level)", "", None),
    ("cross_sections", "Cross-sections measured", "", 0),
    ("trachea_voxels", "Trachea voxels", "", 0),
    ("bronchi_voxels", "Bronchi voxels", "", 0),
]
THRESHOLD_LABEL = {
    "zone_ila_pct": ("ILA: any ILD pattern in a zone above", "% of the zone"),
    "fibrotic_zone_pct": ("Fibrotic: reticulation + honeycombing in a zone above", "% of the zone"),
    "honeycomb_lung_pct": ("Honeycombing from", "% of the lung"),
    "haa_healthy_median": ("HAA, healthy median", "% of the lung"),
    "haa_borderline": ("HAA borderline from", "% of the lung"),
    "haa_raised": ("HAA raised from", "% of the lung"),
    "min_ild_coverage": ("ILD segmentation should cover at least", "% of the lung"),
    "dependent_share": ("Dependent (posterior) share flagged above", "% of abnormal voxels"),
}
LEVEL_NAME = {"lung": "Whole lung", "side": "Lung", "lobe": "Lobe"}
CHECK_LEVEL = {"error": "Error (results unreliable)", "warning": "Warning (results likely biased)",
               "note": "Note (interpret with care)"}
IMPRESSION_STATUS = {"high": "Fibrotic features", "mid": "Possible ILA", "low": "No evidence of ILD"}


def num(v, digits=2):
    """A number rounded for the sheet; '' for missing; yes / no for booleans."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (int, float)):
        if digits == 0:
            return int(round(v))
        return round(float(v), digits)
    return v


def date8(v):
    return f"{v[:4]}-{v[4:6]}-{v[6:8]}" if isinstance(v, str) and len(v) == 8 and v.isdigit() else (v or "")


def cap(s):
    return s[:1].upper() + s[1:] if s else s


def write_csv(data: dict, path: str) -> None:
    hd = data["header"]
    st = data["settings"]
    sc = data["screen"]
    classes = data["classes"]
    pretty = data.get("pretty", {})
    name = lambda c: pretty.get(c, c)
    lc = data.get("lobe_checks") or {}
    n = [0]

    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        row = w.writerow

        def section(title, note=None):
            if n[0]:
                row([])
                row([])
            n[0] += 1
            row([f"{n[0]}. {title}"])
            if note:
                row([note])

        def kv(label, value, unit=""):
            row([label, value, unit] if unit else [label, value])

        # ---- title
        row(["Quantitative Lung CT Report - interstitial lung disease"])
        row(["Research use only. Not for clinical decisions."])
        row(["Generated by", st.get("software", ""), datetime.now().strftime("%Y-%m-%d %H:%M")])

        # ---- patient and scan
        section("Patient and scan")
        row(["Item", "Value", "Unit"])
        kv("Patient ID", hd.get("patient_id", ""))
        kv("Study date", date8(hd.get("study_date")))
        kv("Report date", hd.get("report_date", ""))
        kv("Study instance UID", hd.get("study_uid", ""))
        kv("Series instance UID", hd.get("series_uid", ""))
        kv("Series description", hd.get("series_description") or "")
        kv("Manufacturer", hd.get("manufacturer") or "")
        kv("Source", "NIfTI upload (scan settings entered by the user)" if hd.get("nifti") else "DICOM")
        kv("Reconstruction kernel", hd.get("kernel") or "unknown")
        kv("Slice thickness", num(_float(hd.get("slice_thickness_mm"))) if hd.get("slice_thickness_mm") else "unknown", "mm")
        if hd.get("spacing_mm"):
            kv("Voxel spacing", " x ".join(str(num(v, 3)) for v in hd["spacing_mm"]), "mm")
        if hd.get("dims"):
            kv("Image size", " x ".join(str(v) for v in hd["dims"]), "voxels")
        kv("Contrast", hd.get("contrast") or "unknown")
        pos = hd.get("position") or "unknown"
        kv("Patient position", f"{pos} ({hd['position_tag']})" if hd.get("position_tag") else pos)
        kv("Lung volume", num(hd.get("lung_volume_l"), 3), "L")

        # ---- settings
        section("Analysis settings")
        row(["Setting", "Value", "Unit"])
        kv("Peripheral depth (distance from the lung surface)", num(st.get("peripheral_mm"), 1), "mm")
        kv("Pattern flagged from", num(st.get("red_pct"), 1), "% of a lobe")
        kv("Density flagged above (HAA, LAA)", 7.5, "% of a region")
        kv("Left / right split by", st.get("side_split") or "")
        kv("Lung covered by the lobes", num(st.get("lobe_coverage_pct"), 1), "%")
        if lc.get("fibrosis_classes"):
            kv("Fibrosis classes", " + ".join(name(c) for c in lc["fibrosis_classes"]))
        if lc.get("voxel_ml"):
            kv("Voxel volume", num(lc["voxel_ml"] * 1000, 4), "uL")

        # ---- checks
        ws = sorted(data.get("warnings") or [], key=lambda w: {"error": 0, "warning": 1, "note": 2}.get(w[0], 3))
        section("Scan and data checks")
        if ws:
            row(["Level", "Check", "Detail"])
            for lvl, title, detail in ws:
                row([CHECK_LEVEL.get(lvl, lvl), title, detail])
        else:
            row(["No scan or data issues found (modality, slice integrity, kernel, slice thickness, acquisition and save pairing checked)."])

        # ---- impression
        section("Impression", "Rule-based screen; a research aid, not a diagnosis.")
        row(["Item", "Value"])
        kv("Result", sc.get("label", ""))
        kv("Status", IMPRESSION_STATUS.get(sc.get("level"), sc.get("level", "")))
        kv("Confidence", sc.get("confidence", ""))
        kv("Summary", sc.get("summary", ""))
        if sc.get("ild_coverage_pct") is not None:
            kv("ILD segmentation coverage of the lung (%)", num(sc["ild_coverage_pct"], 1))
        if sc.get("dependent_share_pct") is not None:
            kv("Abnormal voxels in the posterior third (%)", num(sc["dependent_share_pct"], 1))
        if sc.get("criteria"):
            row([])
            row(["Criterion", "Measured", "Reference", "Finding"])
            for c in sc["criteria"]:
                row([c.get("criterion", ""), c.get("measured", ""), c.get("reference", ""), c.get("finding", "")])
        if sc.get("tiles"):
            row([])
            row(["Key measure", "Value", "Location", "Threshold / reference", "Met"])
            for t in sc["tiles"]:
                row([t.get("label", ""), t.get("value", ""), t.get("sub", ""), t.get("ref", ""),
                     "yes" if t.get("status") == "met" else "no"])
        if sc.get("limitations"):
            row([])
            row(["Limitations"])
            for lim in sc["limitations"]:
                row([lim])
        if sc.get("thresholds"):
            row([])
            row(["Threshold", "Value", "Unit"])
            for k, v in sc["thresholds"].items():
                label, unit = THRESHOLD_LABEL.get(k, (k.replace("_", " "), ""))
                row([label, num(v), unit])

        # ---- distribution
        section("Distribution", f"Peripheral = within {num(st.get('peripheral_mm'), 1)} mm of the lung surface.")
        row(["Pattern", "Extent (% of lung)", "Distribution"])
        for p in sorted(data.get("distribution") or [], key=lambda p: -(p.get("pct") or 0)):
            row([p.get("label", ""), num(p.get("pct")), p.get("how") or "too little to describe"])
        if data.get("verdict"):
            row([])
            row(["Verdict"])
            for v in data["verdict"]:
                row([v])

        # ---- patterns per lung and lobe
        table = data.get("table") or []
        section("Lung and ILD patterns by lung and lobe",
                "Pattern % of each region's volume. Unclassified = lung voxels without an ILD class.")
        row(["Region", "Level", "Volume (mL)", "% of lung", "% of its side"]
            + [f"{name(c)} (%)" for c in classes] + [f"{name(c)} (mL)" for c in classes]
            + ["Fibrosis (%)", "Fibrosis share of abnormal (%)"])
        for r in table:
            row([r["name"], LEVEL_NAME.get(r["level"], r["level"]), num(r.get("volume_ml"), 1),
                 num(r.get("pct_of_lung"), 1), num(r.get("pct_of_side"), 1)]
                + [num(r["pattern_pct"].get(c)) for c in classes]
                + [num(r["pattern_ml"].get(c), 1) for c in classes]
                + [num(r.get("fibrosis_pct")), num(r.get("fibrosis_share_pct"), 1)])
        row([])
        row(["Consistency check", "Value", "Unit"])
        kv("Lung mask volume", num(lc.get("lung_mask_ml"), 1), "mL")
        kv("Lobe sum vs. lung mask", num(lc.get("lobe_sum_vs_lung_mask_pct"), 1), "%")
        kv("ILD voxels outside the lobes", num(lc.get("ild_voxels_outside_lobes_pct"), 2), "%")
        kv("Missing lobes", ", ".join(lc.get("missing_lobes") or []) or "none")

        # ---- patterns per lobe and depth
        if data.get("lobe_depth"):
            section("ILD patterns by lobe and depth",
                    f"Peripheral = within {num(st.get('peripheral_mm'), 1)} mm of the lung surface; central = deeper.")
            row(["Lobe", "Side", "Depth", "Volume (mL)"] + [f"{name(c)} (%)" for c in classes])
            for d in data["lobe_depth"]:
                row([d["lobe"], cap(_side(d["lobe"])), cap(d["depth"]), num(d.get("volume_ml"), 1)]
                    + [num(d["pattern_pct"].get(c)) for c in classes])

        # ---- 6 zones (the impression's)
        if sc.get("zones"):
            section("ILD extent by lung zone (6 zones)", "Upper, middle and lower thirds of each lung, as used by the impression.")
            row(["Side", "Zone", "Volume (mL)", "ILD patterns (%)", "Fibrotic patterns (%)"])
            zo = {"right": 0, "left": 1, "upper": 0, "middle": 1, "lower": 2}
            for z in sorted(sc["zones"], key=lambda z: (zo.get(z["side"], 9), zo.get(z["zone"], 9))):
                row([cap(z["side"]), cap(z["zone"]), num(z.get("volume_ml"), 1),
                     num(z.get("abnormal_pct")), num(z.get("fibrotic_pct"))])

        # ---- 12 regions
        reg = data.get("regional") or {}
        if reg.get("regions"):
            rc = reg.get("classes") or classes
            section("ILD patterns by region (12 regions)",
                    f"Each lung in thirds (upper / middle / lower) and peripheral (within {num(reg.get('peripheral_distance_mm'), 1)} mm) "
                    "or central; the same regions as the Regional Stats panel.")
            row(["Side", "Zone", "Depth", "Lung volume (mL)"] + [f"{name(c)} (%)" for c in rc])
            order = {"right": 0, "left": 1, "upper": 0, "middle": 1, "lower": 2, "peripheral": 0, "central": 1}
            for g in sorted(reg["regions"], key=lambda g: (order.get(g["side"], 9), order.get(g["zone"], 9), order.get(g["depth"], 9))):
                row([cap(g["side"]), cap(g["zone"]), cap(g["depth"]), num(g.get("lung_volume_ml"), 1)]
                    + [num(g["class_percent"].get(c)) for c in rc])

        # ---- density
        section("Lung density by region",
                "LAA: low attenuation (air); HAA: high attenuation (-600 to -250 HU, dense lung). Flagged above 7.5 %.")
        row(["Region", "Level"] + [label for _, label, _ in DENSITY_COLS])
        for r in table:
            dn = r.get("density") or {}
            if dn.get("too_small"):
                row([r["name"], LEVEL_NAME.get(r["level"], r["level"]), "too small to measure"])
                continue
            row([r["name"], LEVEL_NAME.get(r["level"], r["level"])] + [num(dn.get(k), dg) for k, _, dg in DENSITY_COLS])

        # ---- fissures
        fz = data.get("fissures")
        section("Fissures", None if fz else "Not in this report: run Fissure analysis (Report section) to add it.")
        if fz:
            row(["Fissure", "Complete (>= 90 %)"] + [label for _, label, _ in FISSURE_COLS] + ["Note"])
            for r in fz.get("rows") or []:
                det = {**(r.get("details") or {}), **{k: r[k] for k, _, _ in FISSURE_COLS if r.get(k) is not None}}
                comp = det.get("completeness_pct")
                row([r.get("name", "")] + ["" if comp is None else ("yes" if comp >= 90 else "no")]
                    + [num(det.get(k), dg) for k, _, dg in FISSURE_COLS]
                    + [r.get("missing") if comp is None else ""])
            row([])
            row(["Item", "Value", "Unit"])
            kv("Image noise", num(fz.get("noise_hu"), 1), "HU")
            kv("Noise limit (roughness overestimated above)", num(fz.get("noise_limit_hu"), 1), "HU")
            kv("High image noise", num(bool(fz.get("noise_high"))))
            if fz.get("save"):
                kv("From save", fz["save"])
            row([])
            row(["Completeness = share of the fissure plane with a visible fissure within 3 mm. Roughness = deviation of the "
                 "visible fissure from a smooth surface (20 mm windows). |kappa| = bending on sagittal slices."])

        # ---- airways
        aw = data.get("airways")
        section("Airways", None if aw else "Not in this report: run Airway split (Report section) to add it.")
        if aw:
            m = aw.get("measures") or {}
            row(["Measure", "Value", "Unit"])
            for k, label, unit, dg in AIRWAY_ROWS:
                if k in m:
                    kv(label, num(m[k], dg) if dg is not None else num(m[k]), unit)
            if aw.get("save"):
                kv("From save", aw["save"])
            xs = m.get("cross_section_rows") or []
            if xs:
                row([])
                row(["Trachea cross-sections, from the top"])
                row(["Distance from top (mm)", "Area (mm2)", "Width, transverse (mm)", "Depth, AP (mm)", "Tracheal index (width / depth)"])
                for x in xs:
                    d_, area, tr, ap = (list(x) + [None] * 4)[:4]
                    idx = tr / ap if tr is not None and ap else None
                    row([num(d_, 1), num(area, 1), num(tr, 1), num(ap, 1), num(idx, 2)])

        # ---- saves used
        section("Segmentations used", "The newest saved segmentation of each kind; unsaved edits are not in the report.")
        row(["Mask", "Model", "Save", "Saved at", "Edited by hand", "Editor"])
        for sv in data.get("saves") or []:
            if not sv.get("model"):
                row([sv["mask"], "not saved"])
                continue
            row([sv["mask"], sv.get("model") or "", sv.get("save") or "", sv.get("saved_at") or "",
                 num(sv.get("edited_by_hand")) if isinstance(sv.get("edited_by_hand"), bool) else (sv.get("edited_by_hand") or ""),
                 sv.get("editor") or ""])


def _float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return v


def _side(lobe):
    return "right" if lobe.startswith("R") else "left"
