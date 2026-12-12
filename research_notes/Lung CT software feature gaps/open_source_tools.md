# Open-source and research tools for lung CT segmentation, quantification and annotation (as of Dec 2026)

Scope note: these notes come from about 16 search and fetch calls. Several primary documentation pages could not be retrieved: docs.monai.io returned DNS failure, and the docs.ohif.org segmentation-tools page returned 404. Claims that rest only on search-result snippets are marked "(snippet)". Anything not verified from a source is listed under Gaps.

## Q1. Per-tool feature inventory, and which annotation/QC features a SAM2 + nnU-Net OHIF/MONAI Label web app may be missing

### Takeaway
Open tools split into two groups:
- **Desktop research quantification suites:** CIP, Lung CT Analyzer, PTK, YACTA, and MEVIS tools. They segment lungs, lobes, airways and vessels and produce density or airway metrics.
- **Annotation platforms:** 3D Slicer Segment Editor, OHIF v3.10+, XNAT-OHIF, ITK-SNAP + nnInteractive, MONAI Label, and Kaapana. Their editing toolkits are richer than a basic brush plus AI-prompt UI. Fill-between-slices interpolation, morphological effects, undo history, live segment statistics, locked imports and preview accept/reject are common.

None of the sources I found documents a built-in, multi-reader approval-state workflow or inter-reader Dice in the open web viewers. That appears to be a gap across the ecosystem, not only in a SAM2+nnU-Net app.

### Cited Findings

**Lungmask (Hofmanninger)**
- Models:
  - **R231** (default): left and right lungs. Includes effusions, tumors, severe fibrosis and air pockets, and excludes the trachea.
  - **LTRCLobes:** 5 lobes.
  - **LTRCLobes_R231 fusion:** fills lobe gaps from R231 and removes false positives. Can take several minutes per volume.
  - **R231CovidWeb:** adds COVID-19 training data. — [GitHub JoHof/lungmask](https://github.com/JoHof/lungmask)
- Lobe model performance is limited with dense pathology or when fissures are not visible on every slice. — [GitHub JoHof/lungmask](https://github.com/JoHof/lungmask)
- I/O: the CLI takes a DICOM directory or file and writes any ITK format. The Python API takes SimpleITK images or numpy arrays.
  - 2-label models: 1 = right lung, 2 = left lung.
  - 5-label models: 1 = LUL, 2 = LLL, 3 = RUL, 4 = RML, 5 = RLL.
  - License: Apache-2.0. — [GitHub JoHof/lungmask](https://github.com/JoHof/lungmask)
- The underlying paper is "Automatic lung segmentation in routine imaging is primarily a data diversity problem". The README makes no ILD-specific robustness claims. — [GitHub JoHof/lungmask](https://github.com/JoHof/lungmask)

**TotalSegmentator (Wasserthal)**
- Lung-related tasks:
  - **`total` (CT):** 5 lung lobes plus trachea.
  - **`lung_vessels` (open, Apache-2.0):** lung_arteries, lung_veins, lung_airways, lung_airways_wall.
  - **`lung_vessels_LEGACY`:** lung_vessels, lung_trachea_bronchia.
  - **`lung_nodules`:** lung, lung_nodules. Trained on 1,353 subjects, partly from LIDC-IDRI.
  - **`pleural_pericard_effusion`:** trained on a smaller dataset.
  - **`total_mr`:** left and right lungs only. — [GitHub wasserth/TotalSegmentator](https://github.com/wasserth/TotalSegmentator)
- No emphysema or ILD-pattern task is listed. — [GitHub wasserth/TotalSegmentator](https://github.com/wasserth/TotalSegmentator)
- Quantification:
  - `--statistics` writes statistics.json with volume (mm³) and mean HU per class.
  - `--statistics_extra` adds voxel count, std, min, max, centroid and bounding box.
  - `--radiomics` uses pyradiomics. — [GitHub wasserth/TotalSegmentator](https://github.com/wasserth/TotalSegmentator)
- Formats: `--output_type dicom_seg` (via highdicom) and `dicom_rtstruct` (via rt_utils), in addition to NIfTI. — [GitHub wasserth/TotalSegmentator](https://github.com/wasserth/TotalSegmentator)
- Licensing: many tasks are Apache-2.0. Some tasks need a license, which is free for non-commercial use and commercial by contacting the author. — [GitHub wasserth/TotalSegmentator](https://github.com/wasserth/TotalSegmentator)
- TotalSegmentator "struggles with severely altered images", per a 2026 Radiologia Medica paper (snippet). — [Arrigoni, Radiologia Medica 2026](https://re.public.polimi.it/retrieve/c915d266-6f9f-4faf-a372-2332329565ce/Arrigoni-RadiologiaMedica-2026.pdf)

**3D Slicer: Lung CT Segmenter and Lung CT Analyzer (Bumm)**
- Segmentation:
  - **Lungs:** seeded with a few markups, or done with deep learning. Deep-learning lung and lobe segmentation uses lungmask U-Nets; TotalSegmentator is also referenced.
  - **Airways:** "sensitive and manually assisted growcut airway segmentation".
  - **Vessels:** a "Lung Vessel" region, subtracted from lung volumes. — [GitHub rbumm/SlicerLungCTAnalyzer](https://github.com/rbumm/SlicerLungCTAnalyzer)
- Quantification: thresholding plus seeded region growing classify the lung into five regions (bulla/emphysema, inflated, infiltrated, collapsed, vessel).
  - Segment statistics give volumes per region.
  - Results show as color-coded 2D overlays and a 3D reconstruction.
  - Outputs are total, right and left volumes, functional (inflated) volume and affected (infiltrated + collapsed) volume as percentages. COVID-19 result tables are produced. — [GitHub rbumm/SlicerLungCTAnalyzer](https://github.com/rbumm/SlicerLungCTAnalyzer)
- License Apache-2.0; built for Slicer 5. — [GitHub rbumm/SlicerLungCTAnalyzer](https://github.com/rbumm/SlicerLungCTAnalyzer)

**3D Slicer Segment Editor (core annotation toolkit)**
- Effects:
  - Threshold, Paint (with sphere mode), Draw, Erase, Level Tracing.
  - Grow from seeds (GrowCut variant).
  - **Fill between slices** (interpolation).
  - Margin, Hollow, Smoothing (median, opening, closing, Gaussian, joint), Scissors.
  - Islands (keep largest, remove small, split).
  - Logical operators (Boolean), Mask volume. — [Slicer docs: Segment Editor](https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html)
- **Undo/redo:** the state is saved before each effect, with 10 states by default (`z`/`y` shortcuts). — [Slicer docs: Segment Editor](https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html)
- **Masking:**
  - Editable area, such as restricting edits to inside another segment.
  - Editable intensity range, such as an HU window.
  - Overwrite policy: overwrite all, overwrite visible, or allow overlap. — [Slicer docs: Segment Editor](https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html)
- **Segment Statistics** module: volume, surface and mean intensity per segment. — [Slicer docs: Segment Editor](https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html)

**Chest Imaging Platform (CIP, Brigham and Women's Applied Chest Imaging Laboratory)**
- Free, open-source and research-only; not FDA- or CE-cleared (snippet). — [cip.bwh.harvard.edu](https://cip.bwh.harvard.edu/about)
- **Python library:**
  - Lung and lobe segmentation, airway detection and labeling.
  - Emphysema and chronic bronchitis phenotypes.
  - Scale-space particle extraction of vasculature, airways and fissures (snippet). — [cip.bwh.harvard.edu](https://cip.bwh.harvard.edu); [CIP Intro PDF](https://mt4sd.ulpgc.es/slicer-int/images/b/b9/CIP_Intro.pdf)
- **SlicerCIP modules:** Parenchyma Analysis, Airway Inspector, AV (artery/vein) Ratio, PAA Ratio, MIP Viewer, Trachea Stent Planning, Calibration, and Parenchyma Subtype Training. Subtype Training is fiducial-based labeling of emphysema subtype and region, only in Slicer 4.10.2 (snippet). — [SlicerCIP workstation](https://cip.bwh.harvard.edu/slicercip-workstation)
- A Docker image computes parenchyma phenotypes to CSV from a CT plus a lung label map (snippet). — [Docker Hub acilbwh/chestimagingplatform](https://hub.docker.com/r/acilbwh/chestimagingplatform)

**Pulmonary Toolkit (PTK, Doel)**
- MATLAB GUI for lung CT and MRI. Requires MATLAB, the Image Processing Toolbox and a C++ compiler.
- Features: automated lobe segmentation, emphysema detection, plugins for regional lung disease, and scripted batch analysis such as airway measurements. A "Lobar analysis" tutorial exists.
- License GPL-3. Self-described as "alpha" and "experimental research software". — [GitHub tomdoel/pulmonarytoolkit](https://github.com/tomdoel/pulmonarytoolkit)
- Its region growing and morphological methods "perform poorly in complex cases" (snippet, from a third-party paper). — [PMC 6841863](https://pmc.ncbi.nlm.nih.gov/articles/6841863)

**YACTA (Heidelberg, non-commercial in-house research software)**
- Fully automated segmentation of the airway tree and lobes.
- Per-generation airway metrics (trachea to subsegmental): wall thickness, total diameter, lumen area and wall percentage. — [Frontiers in Medicine 2023](https://www.frontiersin.org/journals/medicine/articles/10.3389/fmed.2023.1184784/full)
- Emphysema outputs: lung and emphysema volume, emphysema index, mean lung density (MLD) and 15th percentile.
- Proposed normal values (thin-section, non-enhanced, B40 kernel): EI < 20%, MLD > -850 HU, 15th percentile < -950 HU. — [PubMed 19458953](https://pubmed.ncbi.nlm.nih.gov/19458953/)
- These metrics depend strongly on scanner, contrast, slice thickness, kernel and software. — [PubMed 19458953](https://pubmed.ncbi.nlm.nih.gov/19458953/)

**Fraunhofer MEVIS lung tools (not open-source)**
- COPD offering: emphysema quantification, lobar fissure analysis and 3D emphysema visualization. Placed first in the LOLA11 lung/lobe segmentation challenge. — [MEVIS COPD page](https://www.mevis.fraunhofer.de/en/solutionpages/quantitative-lung-CT-analysis-for-COPD.html)
- MeVisPulmo3D does lobe-specific parenchyma and emphysema quantification. SegmentResectionAnalyzer does segmentectomy risk analysis. — [MEVIS lung surgery](https://mevis.fraunhofer.de/en/solutionpages/lung-surgery.html)
- Reported speeds: lung segmentation in under 1 minute, lobes in about 3 minutes. — [MEVIS lung image analysis](https://mevis.fraunhofer.de/en/solutionpages/lung-image-analysis.html)
- Published work:
  - Automatic fissure-completeness quantification in severe emphysema. — [PMC3249027](https://pmc.ncbi.nlm.nih.gov/articles/PMC3249027)
  - Fissure-, vessel- and bronchi-based lobe segmentation. — [Fraunhofer Publica](https://publica.fraunhofer.de/entities/publication/a00fa7b8-4831-40d1-9172-2f3527cd67ea)

**Mayo CALIPER (research origin, Biomedical Imaging Resource)**
- Voxel-wise texture classification of lung parenchyma into normal, ground-glass, reticulation, honeycombing and low attenuation (emphysema), using 15×15×15 voxel units. — [PMC8233999](https://pmc.ncbi.nlm.nih.gov/articles/PMC8233999)
- Segments vessel-related structures (VRS) and excludes them from the parenchymal categories. Pulmonary vessel volume is a strong prognostic variable in IPF and the strongest CT predictor of functional decline in one analysis. — [PMC7700631](https://pmc.ncbi.nlm.nih.gov/articles/PMC7700631); [Jacob, European Radiology (UCL)](https://discovery.ucl.ac.uk/id/eprint/10054270/1/Jacob_European%20Radiology.pdf)
- Validated against radiologist scoring in 119 ILD patients, per a NICE summary. — [NICE MIB272](https://www.nice.org.uk/advice/mib272/chapter/Clinical-and-technical-evidence)
- The e-Lung ILD severity biomarker is published, but no open code was found (snippet). — [PMC11351794](https://pmc.ncbi.nlm.nih.gov/articles/11351794)

**Open ILD-pattern models**
- The only open nnU-Net ILD release surfaced was **ILD-SemiSegTool** (AIHNLab, Hugging Face):
  - nnU-Net weights for lung and ILD segmentation, served through a MONAI Label radiology app with OHIF and Orthanc.
  - Trained on 306 thoracic CTs (1 mm, hard kernel) of fibrotic and obstructive disease from LTRC and Christe et al. 2019.
  - Linked to a paper on prompt-guided interactive ILD segmentation. — [HF AIHNLab/ILD-SemiSegTool](https://huggingface.co/AIHNLab/ILD-SemiSegTool)
- No other general-purpose open nnU-Net ILD fibrosis model was found on GitHub in this search. — [search summary; nnU-Net MIC-DKFZ referenced via Arrigoni 2026](https://re.public.polimi.it/retrieve/c915d266-6f9f-4faf-a372-2332329565ce/Arrigoni-RadiologiaMedica-2026.pdf)

**MONAI Label**
- Radiology app models: DeepEdit, Deepgrow, Segmentation, Spleen, Multi-stage Vertebra, and SAM2 (2D/3D).
- Viewers: OHIF, 3D Slicer, MITK, CVAT, QuPath and Digital Slide Archive.
- Datastores: local files and DICOMweb.
- License Apache-2.0. — [GitHub Project-MONAI/MONAILabel](https://github.com/Project-MONAI/MONAILabel)
- **Security notice:** "not intended to be run as an internet-facing application"; deploy it only on a closed, trusted LAN. Multi-user support is not described in the README. — [GitHub Project-MONAI/MONAILabel](https://github.com/Project-MONAI/MONAILabel)
- **Active learning:**
  - Random and in-sequence ("first") sampling.
  - TTA (aleatoric) and Epistemic uncertainty strategies. Epistemic v1 is deprecated in favor of Epistemic v2.
  - Epistemic falls back to random when no scores exist. — [MONAI Label paper arXiv 2203.12362](https://arxiv.org/pdf/2203.12362); [epistemic source](https://monai.readthedocs.io/projects/label/en/latest/_modules/monailabel/tasks/scoring/epistemic.html)
- A user report says Slicer exposes only "random" or "first" (forum; not official). — [Slicer Discourse](https://discourse.slicer.org/t/active-learning-strategies-in-monai/33400)

**OHIF v3.10 segmentation (April 2025)**
- **Labelmap Assist:** SAM propagates a segment to the next or previous slice.
- **Prompt-based segmentation:** include and exclude markers.
- **One-click 3D GrowCut:** WebGPU, runs in the browser.
- **Brush preview:** accept, edit or reject before committing, plus segment border hover highlighting.
- **Global undo/redo** across segmentation, measurements and overlays.
- **Live segment statistics** in web workers: volume, min/max, centroid, and SUVpeak for PET.
- **Segment bidirectional** measurement.
- **Automatic labelmap slice interpolation** using morphological priors. — [OHIF 3.10 release notes](https://ohif.org/release-notes/3p10/)
- The 3.10 docs site is no longer maintained; latest docs were at 3.11 beta at the time of the search (snippet). — [v3-docs.ohif.org 3.10](https://v3-docs.ohif.org/3.10/release-notes)
- Cornerstone3D offers "Extended" and "Overlapping" labelmap interpolation. — [Cornerstone live example](https://cornerstonejs.org/live-examples/labelmapinterpolation)

**XNAT OHIF viewer plugin**
- Contour tools:
  - Draw (polygon or freehand) with sculpt tool.
  - **Contour interpolation**, shown as dotted lines.
  - Contour statistics on hover.
  - ROI Collections import/export.
- Masks:
  - Brushes: manual, **Smart CT** (HU-gated), and Auto, with hole filling and stray-pixel removal.
  - Circle, rectangle, freehand scissors and spherical brush.
  - Overlapping segments allowed.
- **Imported collections are locked** (view-only).
- Experimental NVIDIA AIAA: DEXTR3D, Deepgrow and auto-segmentation. — [XNAT wiki: Using the XNAT OHIF Viewer](https://wiki.xnat.org/xnat-ohif-viewer/using-the-xnat-ohif-viewer)

**Kaapana (DKFZ)**
- Platform features:
  - Data curation.
  - Review and annotation in OHIF, MITK, 3D Slicer and the SLIM viewer.
  - nnU-Net automated segmentation workflows that output **DICOM SEG**.
  - nnU-Net training and fine-tuning on local data.
  - **Federated** nnU-Net training (used in the RACOON network).
  - Keycloak / OAuth2 Proxy authentication with LDAP. — [Kaapana arXiv 2512.09644](https://arxiv.org/html/2512.09644v1); [Kaapana use cases](https://kaapana.readthedocs.io/en/latest/use_cases.html)
- The preprint is not peer-reviewed. — [arXiv 2512.09644](https://arxiv.org/pdf/2512.09644)

**ITK-SNAP + DLS (nnInteractive)**
- An "AI paintbrush" turns scribbles into 3D segmentations via nnInteractive, and an AI polygon mode acts as a lasso prompt.
- Runs locally or as a remote HTTP service, and needs an NVIDIA GPU.
- Interaction state resets when the active label changes. — [ITK-SNAP DLS docs](https://itksnap-dls.readthedocs.io/en/stable/quick_start.html)
- The extension was released in 07/2025; a user forum references ITK-SNAP 4.4.0 with nnInteractive (snippet). — [GitHub MIC-DKFZ/nnInteractive](https://github.com/MIC-DKFZ/nnInteractive); [itksnap-users group](https://groups.google.com/g/itksnap-users/c/zCQP8gsxzlg)

**CVAT / Label Studio**
- No documentation was found confirming native 3D DICOM or NIfTI volume annotation or a multi-stage review workflow.
- Label Studio's medical guide uses a paginated multi-slice image tag, so a custom setup is needed. — [Label Studio learning center](https://labelstud.io/learning-center/how-to-build-a-labeling-tool-for-medical-image-multi-modality-review-ct-mri-x-ray/); [CVAT blog](https://www.cvat.ai/resources/blog/medical-data-annotation)
- Commercial tools document review and consensus stages for DICOM and NIfTI. Supervisely's Slicer extension lets reviewers accept or reject volumes. — [V7 docs](https://docs.v7labs.com/docs/annotate-dicom-nifti-files); [Encord](https://encord.com/blog/best-practice-for-annotating-dicom-and-nifti-files); [Supervisely](https://supervisely.com/labeling-toolbox/dicom-medical-imaging/)

### Inferences
- **Candidate gaps** for a SAM2+nnU-Net OHIF/MONAI Label app, to verify against the codebase. Each feature below exists in at least one surveyed tool.
  1. Fill-between-slices / labelmap interpolation (Slicer; OHIF 3.10).
  2. A multi-level undo/redo history (Slicer, 10 states; OHIF 3.10, global).
  3. Morphological post-processing: islands/keep-largest, margin grow/shrink, smoothing, hole fill, Boolean ops (Slicer).
  4. Masking: an HU-gated editable intensity range, such as restricting a brush to -1000..-200 HU (Slicer; XNAT Smart CT brush), and editing only inside the lung mask.
  5. A live segment statistics panel: volume, mean/min/max HU, % of lung (OHIF 3.10; Slicer).
  6. Preview accept/reject of AI proposals (OHIF 3.10).
  7. Locked or read-only imported annotations (XNAT).
  8. DICOM SEG export (TotalSegmentator, Kaapana).
  9. Uncertainty-driven next-case selection (MONAI Label TTA/Epistemic).
- **Review and multi-reader workflows** — approval states, consensus, inter-reader Dice — are documented mainly in commercial platforms (V7, Encord, Supervisely). Among the open tools, the platform layers (Kaapana, XNAT) cover them only partly. Adding them would be a differentiator rather than a catch-up item.
- **Lung-specific structure coverage is commoditized:** lungs and lobes (lungmask, TotalSegmentator) and airways, arteries and veins (TotalSegmentator `lung_vessels`) are available under Apache-2.0. ILD-pattern segmentation is the scarce piece; CALIPER and e-Lung are not open.
- **MONAI Label is unsuitable for internet-facing multi-user deployment** without a gateway or auth layer in front, per its own security notice.

### Gaps
- **OHIF DICOM SEG export:** the docs.ohif.org segmentation-tools page returned 404. Neither the 3.11/3.12 features nor DICOM SEG export behaviour in segmentation mode could be confirmed from primary docs.
- **Slicer Segment Comparison and QuantitativeReporting:** a Dice/Hausdorff Segment Comparison module and DICOM SEG export via QuantitativeReporting / dcmqi are widely known but were not verified in this session.
- **MONAI Label docs:** docs.monai.io was unreachable (DNS). Current release version/date, VISTA3D availability, and multi-user handling were not confirmed.
- **CIP Parenchyma Analysis outputs:** exact output fields (e.g. LAA-910/-950, Perc15 by lobe) are not documented in what was retrieved, and CIP maintenance status in 2026 is unknown.
- **CVAT / Label Studio:** official docs on 3D medical volumes were not found.
- **Other projects:** the Heussel-authored YACTA primary paper was not located. ILD texture classifiers beyond CALIPER/e-Lung (e.g. open Kaggle/OSIC or LTRC-trained models) were not found.
- **PTK:** last-update date unknown.

## Q2. Standard quantitative lung CT metrics in research

### Takeaway
Core research metrics:
- **Emphysema:** %LAA-950 on inspiratory CT and Perc15.
- **Airways:** Pi10 and generation-wise wall thickness, wall percentage and lumen area; total airway count is an emerging metric.
- **Vessels:** BV5 (small-vessel volume) and artery/vein ratio.
- **Volumes:** lobe volumes and mean lung density.
- **ILD (CALIPER-style):** texture fractions (GGO, reticulation, honeycombing) and vessel-related structure volume.

All are sensitive to kernel, slice thickness, contrast and scanner.

### Cited Findings
- **%LAA-950:** percent of lung voxels ≤ -950 HU on inspiratory CT. It correlates with airflow obstruction and quality of life (COPDGene review). — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977)
  - Lynch and Al-Qaisi prefer "%LAA-950" to "% emphysema". — [PMC5880521](https://pmc.ncbi.nlm.nih.gov/articles/PMC5880521)
- **Perc15:** the 15th percentile of the lung attenuation histogram. It converts directly to density and can be adjusted for inspired volume. — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977)
- **Pi10:** square root of wall area of a hypothetical airway with a 10 mm internal perimeter.
  - Higher in smokers; predicts development of airflow obstruction. — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977); [PMC5559143](https://pmc.ncbi.nlm.nih.gov/articles/PMC5559143)
  - Greatest in the bronchial-disease group of COPDGene CT subtypes. — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977)
- **BV5:** blood volume in small vessels < 5 mm² cross-section, a marker of pulmonary vascular disease. — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977)
- **Total airway count (TAC):** reduced in mild COPD vs never-smokers, and correlates with terminal bronchiole counts on micro-CT (Kirby et al.). — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977); [PMC4161463](https://pmc.ncbi.nlm.nih.gov/articles/PMC4161463)
- **COPDGene CT subtypes:** ten consensus subtypes, including paraseptal emphysema, bronchial disease, small airway disease, mild emphysema, and upper- vs lower-lobe-predominant centrilobular emphysema. — [PMC6363977](https://pmc.ncbi.nlm.nih.gov/articles/PMC6363977)
- **Airway metrics by generation (YACTA):** WT, total diameter, LA and WP%. — [Frontiers Med 2023](https://www.frontiersin.org/journals/medicine/articles/10.3389/fmed.2023.1184784/full)
- **Emphysema metrics (YACTA):** EI, MLD and 15th percentile with proposed normal ranges. — [PubMed 19458953](https://pubmed.ncbi.nlm.nih.gov/19458953/)
- **ILD (CALIPER):** volume and percent of ground-glass, reticulation, honeycombing and low attenuation, plus pulmonary vessel volume (VRS). VRS is the strongest CT predictor of functional decline in IPF in one analysis. — [PMC8233999](https://pmc.ncbi.nlm.nih.gov/articles/PMC8233999); [PMC7700631](https://pmc.ncbi.nlm.nih.gov/articles/PMC7700631)
- **COVID / infiltrate-style regional outputs (Lung CT Analyzer):** emphysema, inflated, infiltrated, collapsed and vessel volume fractions, per right and left lung. — [GitHub SlicerLungCTAnalyzer](https://github.com/rbumm/SlicerLungCTAnalyzer)
- **CIP phenotypes:** emphysema and chronic bronchitis phenotypes, AV ratio and PA:A ratio. — [cip.bwh.harvard.edu](https://cip.bwh.harvard.edu); [SlicerCIP](https://cip.bwh.harvard.edu/slicercip-workstation)
- **Technical confounders:** scanner type, contrast, slice thickness, kernel and post-processing software. — [PubMed 19458953](https://pubmed.ncbi.nlm.nih.gov/19458953/)

### Inferences
- For an ILD annotation tool, the cheapest high-value quantitative panel would be:
  1. Lung and lobe volumes (via lungmask or TotalSegmentator).
  2. Per-lobe %ILD-pattern volume, which mirrors CALIPER texture fractions.
  3. %LAA-950 and Perc15, since many ILD patients have combined emphysema.
  4. MLD.
  5. Optional vessel volume from TotalSegmentator `lung_vessels`, as a VRS proxy.
- Pi10 and TAC need airway lumen and wall segmentation. TotalSegmentator `lung_vessels` now provides `lung_airways_wall`, which could make Pi10-like measurements feasible. This is unvalidated.

### Gaps
- **QIBA:** the QIBA Lung Density profile (standardized protocol and Perc15 / LAA-950 conformance) was not retrieved in this session.
- **Thresholds and definitions:** exact BV5 definition details and the expiratory air-trapping metrics (LAA-856 expiratory, PRM fSAD) were not sourced here, though PRM is standard in COPDGene.
- **Lobar reporting:** no source confirmed which open tool outputs LAA-950 and Perc15 per lobe out of the box.
