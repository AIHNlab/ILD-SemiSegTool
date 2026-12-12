# Lung CT software feature gaps

**Question:** Which features are **useful**, **already offered by other lung-CT tools**, and **missing from ILD-SemiSegTool**?

**Short answer:** Our segmentation is already ahead: no commercial ILD product lets users edit the pattern labels and recalculate. What we lack is what turns a segmentation into a result someone can use:
- comparison with a prior scan
- per-lobe tables
- density metrics
- a report
- scan-quality checks
- standard DICOM export
- a few editing conveniences

Most of these are small or medium jobs on our current stack.

**Contents**
1. [Top 10 missing features](#1-top-10-missing-features)
2. [ILD analysis gaps](#2-ild-analysis-gaps)
3. [Workflow and export gaps](#3-workflow-and-export-gaps)
4. [Annotation and editing gaps](#4-annotation-and-editing-gaps)
5. [What we already have (no work needed)](#5-what-we-already-have-no-work-needed)
6. [Skipped: low value or nobody has it](#6-skipped-low-value-or-nobody-has-it)
7. [Who offers what (quick table)](#7-who-offers-what-quick-table)
8. [Sources](#8-sources)

Effort: **S** = days, **M** = 1–3 weeks, **L** = a month or more, or needs new training data.

---

## 1. Top 10 missing features

| # | Feature | Already in | Why it's useful | Effort |
|---|---|---|---|---|
| 1 | **Prior-scan comparison:** change per pattern and per region against an earlier scan, side by side, with trend graphs | Fujifilm FS-AI694, Brainomix e-Lung, GE and Philips multi-study loading | Guidelines define progressive fibrosis as change between scans. In one study, patients flagged as progressing on quantitative CT had about 4× the risk of death or transplant [1][2] | M |
| 2 | **Per-lobe pattern table:** % of GGO, reticulation and honeycombing per lobe, plus lobe volumes | Fujifilm, Coreline AVIEW, Imbio LTA, Siemens | Every texture product reports by lobe, and lobar volume loss is a guideline criterion [2][3] | S |
| 3 | **PDF/CSV report:** tables, key images, model version, scan details | Every commercial ILD tool (Imbio, e-Lung, Thirona, VIDA) | This is the standard deliverable for clinicians and trials [4][5] | S |
| 4 | **Scan-quality check:** warn when kernel or slice thickness is outside what the model was trained on, or differs between two compared scans | Imbio IQ-UIP, e-Lung, VIDA | Kernel and slice thickness shift ILD numbers noticeably, and our model expects 1 mm sharp-kernel CT [6][7] | S |
| 5 | **Density metrics:** emphysema % at −950 HU (%LAA-950), 15th-percentile density (Perc15), mean lung density, high-attenuation area (HAA) with a healthy reference | Siemens, Philips, GE, Fujifilm, AVIEW, YACTA | Fibrosis plus emphysema is common, and we have no emphysema measure. HAA is the only ILD-related measure with published healthy reference values [8] | S |
| 6 | **DICOM SEG + SR export** (masks + numbers) | TotalSegmentator, Kaapana (SEG); Siemens (SR) | This is how results get into a hospital's image archive (PACS) and other viewers. Our saves are NRRD files only | M |
| 7 | **Vessel segmentation / vessel-related structures** | CALIPER, e-Lung, Thirona LungQ; open: TotalSegmentator `lung_vessels` | Vessel-related structures are a mortality predictor in IPF. Separating vessels also stops them being counted as reticulation [9] | M |
| 8 | **Slice interpolation** (fill between drawn slices) | 3D Slicer, OHIF 3.10 | Draw a few slices and the tool fills the gaps. This is the biggest speed-up for manual correction | S |
| 9 | **Subpleural depth set in the UI** (5–25 mm) | e-Lung (user-defined depth), VIDA Subpleura View | "Subpleural predominance" is the guideline wording. Our backend already accepts the depth; the panel only shows it | S |
| 10 | **Reader comparison:** Dice/agreement between two users' saves, plus a blinded mode | Commercial labelling platforms (V7, Encord, Supervisely) | Readers agree only moderately on ILD patterns (κ ≈ 0.5), so studies need this [10] | M |

---

## 2. ILD analysis gaps

| Feature | Already in | Notes for us | Effort |
|---|---|---|---|
| Prior-scan comparison (summary numbers) | Fujifilm, e-Lung | Compare two saved results for the same patient. Flag a ≥3% change in fibrosis extent, the proposed smallest meaningful change [2] | M |
| Prior-scan voxel change map (registered) | none clearly documented | Build it after the summary comparison | L |
| Per-lobe pattern % + lobe volumes | Fujifilm, AVIEW, Imbio, Siemens | Overlap the lobe and ILD masks we already produce | S |
| Density metrics (LAA-950, Perc15, mean lung density, HAA) | Siemens, Philips, GE, Fujifilm, AVIEW | HU histogram inside the lung, lobe and region masks | S |
| Vessels / vessel-related structures (% of lung) | CALIPER, e-Lung, LungQ, TotalSegmentator | Add as a MONAI Label model; check how it performs in fibrotic lungs | M |
| Zones from anatomical landmarks (Fleischner interstitial lung abnormality rule: >5% of a zone) | AVIEW Lung Texture (research use only) | We split the lung into equal top/middle/bottom thirds, and "peripheral" also includes the mediastinal side. Neither matches the guideline zones | S–M |
| Subpleural depth control | e-Lung, VIDA | Backend parameter exists | S |
| Airway wall metrics (Pi10, wall %) | AVIEW COPD, GE, YACTA | Mostly a COPD measure; lower value for ILD | L |

## 3. Workflow and export gaps

| Feature | Already in | Notes for us | Effort |
|---|---|---|---|
| PDF/CSV report | All commercial ILD tools | Generate from the regional-stats JSON we already have | S |
| Scan-quality check (kernel, slice thickness, contrast) | IQ-UIP (scan details in the report header and an "input check failure" report), e-Lung, VIDA | Read the DICOM tags from Orthanc. NIfTI imports have no tags, so ask the user | S |
| DICOM SEG export | TotalSegmentator, Kaapana | MONAI Label writes SEG only for the `final` tag, and we save with `save-<timestamp>` tags, so nothing is exported today. Add an "Export DICOM SEG" action using highdicom | M |
| DICOM SR (measurements, TID 1500) | Siemens | Volumes per class and region, via highdicom or dcmqi | M |
| Send results to the hospital PACS | Siemens, Imbio, e-Lung | Upload to an external archive (STOW-RS) once SEG/SR exist | M |
| Audit trail / model provenance | Trial imaging core labs | Saves already record model, classes and time. Add user, model-weights hash and an edit log | M |
| Reader study (agreement scores, blinding) | V7, Encord, Supervisely | Per-user versioned saves already exist; add the comparison | M |

## 4. Annotation and editing gaps

All of these are in 3D Slicer's Segment Editor and/or OHIF 3.10. None is in our panel today.

| Feature | Already in | Effort |
|---|---|---|
| Interpolate between slices | Slicer, OHIF 3.10 | S (Cornerstone3D has a labelmap interpolation tool) |
| Brush limited to an HU range (e.g. only paint −900…−200 HU) | Slicer (masking), XNAT "Smart CT" brush | S (Cornerstone3D has threshold brushes) |
| Remove small islands / keep largest region, grow or shrink, fill holes | Slicer | S–M |
| Live statistics panel while editing (volume and % per class) | OHIF 3.10, Slicer | S |
| Accept/reject an AI result before it is merged | OHIF 3.10 | S–M |
| Lock a class or saved layer against editing | Slicer, XNAT | S |

---

## 5. What we already have (no work needed)

- **Editable ILD pattern labels, recalculated after editing.** No commercial product offers this: LungQ states that users "cannot manually edit segmentation", e-Lung only lets you edit the lung boundary, and IQ-UIP takes no user input [4][11].
- **An open ILD-pattern model.** It is the only open nnU-Net ILD model found; CALIPER and e-Lung are closed.
- **Fissure completeness alongside ILD patterns.** Only COPD tools (LungQ, AVIEW) have fissure completeness, and no ILD product reports it.
- **SAM2 point, box, freehand and brush prompts with exclude shapes**, plus a multi-user web setup with per-user data stores.
- **12-region statistics** (side × zone × depth), which come close to the guideline language of "subpleural, basal-predominant".
- **Trachea/bronchi split with trachea length**, **undo/redo**, and **saved, versioned, mergeable segmentations**.

## 6. Skipped: low value or nobody has it

- **Traction bronchiectasis measurement:** no product offers it. It is a research opportunity, not a gap.
- **UIP probability score** (Imbio IQ-UIP): pattern labels add little once extent is measured, and readers agree poorly on them [10].
- **Consolidation class** (Fujifilm, VIDA): needs new labelled data and retraining.
- **Nodule detection and Lung-RADS** (DeepHealth Veye, Riverain, Infervision): a different clinical use.
- **Kernel harmonisation** (AVIEW): useful but large. A scan-quality warning (#4) covers most of the risk.
- **Active learning:** removed on purpose.

## 7. Who offers what (quick table)

✔ = documented, — = not found.

| Tool | ILD patterns | Per lobe | Prior scan | Vessels | Density | Report | Edit masks |
|---|---|---|---|---|---|---|---|
| Imbio LTA | ✔ 5 classes | ✔ | ~ | — | ✔ | PDF, HL7 | — |
| Brainomix e-Lung | ✔ fibrosis score | — | ✔ | ✔ | ✔ | PDF, CSV | boundary only |
| Fujifilm FS-AI694 (Japan) | ✔ 6 classes | ✔ | ✔ | — | ✔ | tables, graphs | — |
| Coreline AVIEW | ✔ 6 (research use) | ✔ | nodules | — | ✔ | structured | ~ |
| VIDA | ✔ | ✔ | — | — | ✔ | PDF, CSV | ✔ contours |
| Thirona LungQ | — | ✔ | — | ✔ | ✔ | PDF, JSON | ✘ |
| Siemens AI-Rad Companion | opacity % only | ✔ | nodules | — | ✔ | DICOM SR | accept/reject |
| TotalSegmentator (open) | — | lobes | — | ✔ | — | DICOM SEG | — |
| 3D Slicer / OHIF 3.10 (open) | — | — | — | — | — | — | ✔ full toolkit |
| **ILD-SemiSegTool (ours)** | ✔ 5 classes | ✘ | ✘ | ✘ | ✘ | ✘ | ✔ voxel-level + SAM2 |

`~` means partial or unclear in the sources.

## 8. Sources

1. ATS/ERS/JRS/ALAT 2022 progressive pulmonary fibrosis criteria: https://pmc.ncbi.nlm.nih.gov/articles/PMC9851481/table/tbl4
2. Wang et al. 2025, quantitative-CT progression score (HR 4.28; 3% smallest meaningful change): https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/
3. Fujifilm FS-AI694 release: https://www.fujifilm.com/jp/ja/news/list/12525 · Coreline AVIEW Lung Texture: http://hckonnect.com/Ai-Portfolio/coreline/aview-lung-texture
4. FDA 510(k) summaries: e-Lung K233875 https://www.accessdata.fda.gov/cdrh_docs/pdf23/K233875.pdf · K242411 https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242411.pdf · Thirona LungQ K232412 https://www.accessdata.fda.gov/cdrh_docs/pdf23/K232412.pdf
5. Imbio LTA (Health AI Register): https://healthairegister.com/radiology/products/imbio-lung-texture-analysis
6. Imbio IQ-UIP manual (scan details in report, input check): https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf
7. Slice thickness and kernel effects on ILD quantification: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12367816/
8. MESA healthy reference values for high-attenuation area: https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977
9. Vessel-related structures in IPF (Jacob et al., ERJ 2019): https://publications.ersnet.org/content/erj/54/3/1802341
10. Reader agreement on UIP: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8993175/
11. Open tools: TotalSegmentator https://github.com/wasserth/TotalSegmentator · 3D Slicer Segment Editor https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html · OHIF 3.10 https://ohif.org/release-notes/3p10/

Detailed notes with all sources: `research_notes/Lung CT software feature gaps/`.
