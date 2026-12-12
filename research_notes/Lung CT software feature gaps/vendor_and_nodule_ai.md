# Lung CT analysis features in vendor workstations and chest-CT AI products (as of Dec 2026)

Method note: about 23 searches and fetches. Mostly vendor pages, IFUs, FDA 510(k) summaries and trade press. Many vendor pages carry no date; dates are given where known. Two PDFs (Coreline K243689 and the Siemens AI-RC Chest CT VA40A whitepaper) were read as full text. The Coreline Lung Texture brochure could not be fetched (redirect loop), so claims about it rest on the search snippet only.

## Q1. Per-product feature lists, and which features are table stakes vs differentiators

### Takeaway
Nearly every product has lung segmentation, nodule detection or semi-automatic nodule segmentation with diameter and volume, and some form of prior comparison. Workstation suites (Siemens, Philips, GE, Canon, Fujifilm, Coreline) also have lobe segmentation, LAA% emphysema and airway tools. Pure nodule-AI products (Veye/DeepHealth, Riverain, Infervision) handle nodules only, plus sometimes coronary calcium. The features that set products apart are:
- fissure completeness
- airway wall thickness
- air trapping or inspiratory-expiratory analysis
- Lung-RADS auto-categorization
- vessel suppression
- DICOM SR with accept/reject adjudication
- deep-learning ILD texture classification. Only Coreline offers this, and it is labeled investigational.

### Cited Findings

**Siemens syngo.via CT Pulmo 3D (workstation)**
- The FDA 510(k) K123540 says airway segmentation and lung lobe calculation tools are provided, and lists airway measurements among the evaluation tools — [510k.innolitics K123540](https://510k.innolitics.com/device/K123540)
- The lung can be subdivided by Left/Right, Thirds, Core/Peel or Lobes. Default layouts are specific to parenchyma evaluation or to airway evaluation — [Siemens Academy step-by-step](https://academy.siemens-healthineers.com/_/en-us/syngo-via-ct-pulmo-3d-step-by-step)
- I found no public Siemens document confirming that Pi10 is computed. See Gaps.

**Siemens AI-Rad Companion Chest CT (VA40A; whitepaper metadata dated June 2024)**
- Pulmonary features:
  - Detects and segments solid, part-solid and ground-glass nodules and localizes them to lung lobes
  - Correlates each nodule with the most recent prior (more than 10 days earlier) and expresses size change as a percentage
  - Analyzes parenchyma per lobe: lobe volumes, LAV at −950 HU with LAV% per lobe and graded I–IV (<12.5%, 12.5–25%, 25–37.5%, ≥37.5%), and DenseUNet opacity detection reporting percentage of opacity (PO, per lobe and per lung) and percentage of high opacity (PHO, −200 HU threshold on opaque regions). The opacity detection was trained on cases with ILDs, pneumonia and COVID-19.
  - [Siemens AI-RC Chest CT VA40A Features/Data/Algorithms whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF)
- Non-lung modules: coronary calcium volume (not Agatston), aorta segmentation with diameters at nine guideline landmarks, thoracic vertebra labeling, vertebra heights and vertebral density in HU — [same whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF)
- Outputs: DICOM SR, DICOM secondary capture and DICOM 6000 overlays (nodules and aorta). The user can edit individual AI annotations — [same whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF); [datasheet VA40/VA22](https://marketing.webassets.siemens-healthineers.com/cce69f49112d9109/fb0bd9b2f6fb/D-A-AI-Rad-Companion-Chest-CT-VA40-VA22-Datasheet-int-wo-US.PDF)
- Workflow: declined findings are deleted and not sent to PACS. Accepted results go to PACS when the user clicks "Send to PACS" — [Siemens Academy lung workflow](https://academy.siemens-healthineers.com/_/en-us/ai-rad-companion-lung-workflow)
- FDA-cleared as AI-Rad Companion (Pulmonary), K183271. It segments lesions and assigns them to lobes — [innolitics K183271](https://fda.innolitics.com/device/K183271)
- Validation: an MGH study found emphysema and bronchial-abnormality quantification comparable to radiologists' subjective severity scores (AUC 0.80–0.87) — [PMC8980862](https://pmc.ncbi.nlm.nih.gov/articles/PMC8980862). A Portuguese study of 348 scans found it misread some low-density areas as emphysema — [Acta Radiológica Portuguesa](https://revistas.rcaap.pt/actaradiologica/article/download/29177/24775)

**Philips IntelliSpace Portal (ISP v12.1.2 IFU, about 2021), now Advanced Visualization Workspace (AVW 15)**
- CT COPD:
  - Volumes of total lung, right lung, left lung and each lobe, with low-attenuation volumes
  - Guided airway analysis covering airway lumen measurement and air trapping assessment
  - Loads up to 4 studies of the same patient, plus saved LNA and MMTT results
  - [ISP 12.1.2 CT COPD IFU](https://www.knowledgescape.philips.com/CBTSite_AVW15/Media/IFU/CT/english/300006718571_A_ISP%20V12.1.2_CT%20COPD%20IFU_en-US.pdf)
- CT Lung Nodule Assessment (LNA): single-click segmentation, volume, optional CAD, Lung-RADS v1.0/1.1 based reporting. Supine scans only — [ISP 12.1.2 CT LNA IFU](https://www.knowledgescape.philips.com/CBTSite_AVW15/Media/IFU/CT/english/300006718571_A_ISP%20V12.1.2_CT%20LNA%20IFU_en-US.pdf)
- AVW 15 CT Lung Nodule Analysis (Jan 2025 2-pager):
  - Automatic lung and lobe segmentation
  - One-click 2D/3D nodule segmentation
  - Automatic nodule matching across timepoints
  - CAD that pushes results to PACS automatically, powered by Riverain ClearRead CT (deep-learning detection of solid, part-solid and GGN nodules)
  - Prediction Risk Calculator sold as a separate add-on
  - [Philips AVW15 CT LNA 2-pager 2025](https://www.philips.com.au/c-dam/corporate/en_AU/news/avw15-ct-lung-nodule-analysis-2pager-2025.pdf); [Philips NICA555 product page](https://www.usa.philips.com/healthcare/product/NICA555/ct-lung-nodule-analysisclearreadcad)

**GE HealthCare Thoracic VCAR / Lung VCAR**
- Thoracic VCAR:
  - Automated lung and airway segmentation, with individual lobe segmentation
  - One-touch 3D airway tracking with automated wall-thickness measurement
  - Parenchyma analysis with customizable HU presets
  - Low- and high-attenuation characterization, for example GGO
  - GSI (spectral) pulmonary analysis and an iodine-based relative perfusion map
  - A report for referrers
  - [GE Thoracic VCAR (UK)](https://www.gehealthcare.com/en-gb/products/advanced-visualization/all-applications/thoracic-vcar)
- The brochure also lists a compare mode that loads two exams to track disease progression — [GE Thoracic VCAR brochure](https://manualmachine.com/gehealthcare/thoracicvcar/1542529-brochure)
- Lung VCAR: automatic segmentation of all nodule types with volume and diameter. Auto-registration synchronizes longitudinal exams and reports doubling time and percent growth. CAD scope is 2–12 mm lesions — [GE Lung VCAR PDS](https://gehealthcare.com/-/jssmedia/gehc/us/files/products/lung-v-car/lung_vcar_pds.pdf?rev=-1)

**Canon (Vitrea) lung tools**
- CT Lung Analysis:
  - Segments lungs and airways
  - Segments solid and GGO nodules
  - Tracks growth and doubling time across comparison studies
  - Pushes nodule findings into PowerScribe 360
  - Lung CAD (4–30 mm) is a separate license and is not available in the US
  - [Canon CT Lung Analysis & Lung CAD (CA)](https://ca.medical.canon/products/healthcare_it/clinical_application/ct_lung_analysis)
- CT Lung Density Analysis gives HU-based volume and density measures for diagnosis and follow-up. Its lobe-level module is not for sale in the US — [Canon CT Lung Density Analysis](https://global.medical.canon/products/healthcare_it/clinical_application/ct_lung_density_analysis)
- Visia CT Lung CAD (MeVis) detects nodules 4–30 mm and has an emphysema visualization preset — [Canon Visia CT Lung CAD](https://ca.medical.canon/products/healthcare_it/clinical_application/visia-ct-lung-cad)

**Fujifilm Synapse 3D / SYNAPSE VINCENT lung analysis**
- 3D segmentation of lungs, lobes and bronchi. Measures:
  - lung volume
  - LAA%
  - Goddard score
  - bronchial wall thickness
  - nodules
  - ground-glass opacity
  - cluster analysis
- Volume analysis can run automatically or semi-automatically. The page uses a COVID-19 GGO example.
- [Fujifilm VINCENT lung page](https://www.fujifilm.com/ie/en/healthcare/healthcare-it/it-3d/vincent/infection)

**DeepHealth (formerly Aidence) Veye Lung Nodules, now within DeepHealth "Chest Suite"/Saige Lung naming**
- Detects and characterizes nodules with diameter and volume. Retrieves the most recent prior and computes growth % and VDT automatically. Reports list diameter, volume, type and VDT per nodule. Vendor claims about 40% less reading time — [DeepHealth Veye page](https://deephealth.com/?p=1206); [Incepto Veye Lung Nodules](https://incepto-medical.com/product/vey-lung-nodules)
- Chest Suite components: Veye Lung Nodules, Veye Reporting, DeepHealth Lung AI, DeepHealth Viewer and HealthCCSng (coronary calcium, by Nanox AI). Cloud-based and vendor-neutral.
- Regulatory: Veye Lung Nodules and Veye Reporting are not FDA cleared. DeepHealth Lung AI is "510(k) pending".
- [DeepHealth Lung page (2026 branding)](https://deephealth.com/population-health/deephealth-lung)
- CE Class IIb in the EU, per a search-result summary of DeepHealth/Incepto pages — [Incepto](https://incepto-medical.com/product/vey-lung-nodules) (not independently verified)

**Riverain ClearRead CT**
- K161201 (Sep 2016) cleared ClearRead CT Vessel Suppress and ClearRead CT Detect. Adjunctive use in an asymptomatic population. Both lungs must be in the field of view, and the original series is required — [FDA K161201](https://www.accessdata.fda.gov/cdrh_docs/pdf16/K161201.pdf)
- K221612 (Dec 2022) cleared ClearRead CT Compare, which tracks nodules across priors with vessel suppression, detection and volume. Vessel suppression works up to 5 mm slices — [innolitics K221612](https://fda.innolitics.com/device/K221612)
- K242188 (Dec 2024) cleared ClearRead CT CAC (coronary calcium) — [FDA K242188](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242188.pdf)
- In a vendor-reported MRMC study: 29% fewer missed actionable nodules and 26% less reading time — [AuntMinnie](https://www.auntminnie.com/clinical-news/ct/article/15615760/fda-oks-riverains-clearread-ct-software)
- OEM'd into Philips AVW — [Philips NICA555](https://www.usa.philips.com/healthcare/product/NICA555/ct-lung-nodule-analysisclearreadcad)

**Infervision InferRead CT Lung**
- K240554 (May 16, 2025) covers nodules ≥4 mm: detection, segmentation, measurement and localization, plus lung lobe segmentation. Indicated for asymptomatic patients aged 55 or older. Adjunctive, and the original series is required — [FDA K240554](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K240554.pdf); [innolitics K240554](https://fda.innolitics.com/device/K240554)
- Original CADe clearance was K192880 (2020) — [innolitics K192880](https://fda.innolitics.com/device/K192880)

**Oxipit**
- ChestEye is a chest X-ray product (75 findings, preliminary reports), so it is not relevant to CT — [Radiology Business](https://radiologybusiness.com/topics/artificial-intelligence/ai-medical-imaging-suite-oxipit-ce-certification)
- CT Eye (CE-certified, launched Feb 2026) starts with three critical chest-CT findings, with more indications in development — [Oxipit news](https://oxipit.ai/news/oxipit-expands-radiology-ai-portfolio-beyond-cxr-with-ct-eye-and-msk-eye/)
- An earlier CT PE quality-assurance tool was used for research at LUMC — [AuntMinnie](https://cdn.auntminnie.com/imaging-informatics/artificial-intelligence/article/15636856/oxipit-ai-ct-application-deployed-at-lumc)
- I found no Oxipit CT capability for lung parenchyma, nodules or ILD.

**Coreline Soft AVIEW (incl. AVIEW LCS)**
- AVIEW v2.0 (K243689, Feb/Mar 2025):
  - Segments lung, lobe, airway and fissure completeness, and cardiac structures
  - Evaluates density, with sharp-to-soft kernel conversion for LAA quantification
  - Has an airway wall page
  - Semi-automatic nodule management: major/minor axis, effective diameter, volume, mean/min/max HU, mass, solid-part measures, VDT
  - Brock malignancy model
  - Follow-up with automated nodule matching
  - Automatic Lung-RADS categorization
  - Integrates the FDA-cleared AVIEW Lung Nodule CAD (K221592)
  - Agatston, volume and mass calcium scores
  - DICOM 3.0 store/transfer
  - [FDA K243689 summary](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K243689.pdf)
- AVIEW LCS (K201710) covers review, analysis and reporting of thoracic CT to characterize nodules — [innolitics K201710](https://fda.innolitics.com/device/K201710)
- AVIEW Lung Texture brochure (snippet only):
  - Deep-learning classification of ILD findings into six patterns, with distribution by lung and lobe
  - ILA analysis following Fleischner guidance
  - Pneumonia CT scoring
  - Labeled "investigational use only"
  - [Coreline AVIEW Lung Texture brochure](https://www.corelinesoft.com/public/brochure/AVIEW%20Lung%20Texture_en.pdf)
- A Nov 2026 news item puts Coreline's total at 13 FDA 510(k)s, the latest being AVIEW Aorta Metrics — [DAIC](https://www.dicardiology.com/node/85592)

### Inferences
- **Table stakes:**
  - lung mask
  - nodule detection or one-click segmentation
  - diameter, volume and VDT/% growth against a prior
  - lobe segmentation in workstation suites
  - LAA%/LAV at −950 HU in COPD modules
  - adjunctive "second reader" CAD labeling
  - PACS push (secondary capture at minimum)
- **Differentiators:**
  - fissure completeness (Coreline)
  - airway wall thickness (GE, Fujifilm, Coreline). Lumen measures and air trapping (Philips).
  - vessel suppression (Riverain/Philips)
  - auto-Lung-RADS (Coreline; Philips via reporting)
  - Brock/risk calculators (Coreline; Philips add-on)
  - multi-organ opportunistic findings (Siemens: aorta, CAC, spine; DeepHealth and Riverain: CAC)
  - spectral/GSI perfusion maps (GE)
  - DICOM SR with per-finding accept/reject (Siemens)
- Pure AI nodule products (Riverain, Infervision, Veye) have no emphysema, airway or ILD quantification.
- Editing tools in most products are limited to accepting or rejecting findings and adjusting nodule segmentation. None of the sources described voxel-level editing of lobe, airway or ILD masks. That is a likely gap a semi-segmentation tool could fill (inference).

### Gaps
- No public source confirmed Pi10 or bronchial-tree generation labeling for any listed product. Siemens CT Pulmo 3D and GE Thoracic VCAR documentation mention airway measurements and wall thickness but not Pi10.
- Few products' sources stated whether they export DICOM SEG. Siemens documents SR, SC and overlays only.
- Vessel segmentation (artery/vein separation) as a product feature was not found in the sources reviewed.
- Current (2026) feature lists for GE Edison-hosted lung apps and Canon Vitrea US versions could not be verified.

## Q2. Which products quantify ILD or interstitial abnormality at all?

### Takeaway
Only Coreline (AVIEW Lung Texture) explicitly offers ILD pattern classification and ILA analysis, and it is investigational. Siemens AI-RC Chest CT gives a non-specific opacity percentage per lobe (its training data included ILD). GE, Fujifilm and Canon offer only HU-threshold high- or low-attenuation density analysis. No FDA clearance specific to ILD was found for any of these products.

### Cited Findings
- Coreline AVIEW Lung Texture classifies ILD findings into six patterns, gives lobe distribution, and does ILA analysis per Fleischner. Investigational use only — [brochure](https://www.corelinesoft.com/public/brochure/AVIEW%20Lung%20Texture_en.pdf) (from the search snippet; the fetch failed)
- No ILD claim appears in Coreline's FDA AVIEW/LCS clearances (K201710, K243689) — [innolitics K201710](https://fda.innolitics.com/device/K201710); [FDA K243689](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K243689.pdf)
- Siemens AI-RC opacity quantification (PO and PHO per lobe) was trained on cases including ILD, pneumonia and COVID-19. It does not classify ILD patterns — [Siemens VA40A whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF)
- GE Thoracic VCAR characterizes low- and high-attenuation areas, for example GGO, using HU presets — [GE](https://www.gehealthcare.com/en-gb/products/advanced-visualization/all-applications/thoracic-vcar)
- Fujifilm measures GGO and runs cluster analysis — [Fujifilm](https://www.fujifilm.com/ie/en/healthcare/healthcare-it/it-3d/vincent/infection)
- Dedicated ILD texture tools outside this product list include Imbio (LTA) and Mayo's CALIPER — [PMC review via search](https://pmc.ncbi.nlm.nih.gov/articles/PMC7931412); [Quantitative Imaging for ILD, 2025](https://pubmed.ncbi.nlm.nih.gov/41342677/)

### Inferences
- Regulated, editable ILD pattern quantification at the lobe level is largely missing from mainstream workstations. Researchers rely on Imbio, CALIPER or in-house tools. This is the clearest gap relevant to an ILD semi-segmentation tool.

### Gaps
- I could not verify whether Imbio, Thirona (LungQ) or others hold ILD-specific FDA clearances; they were out of scope here.
- Whether Philips or Canon have any ILD texture feature in 2026 was not found.

## Q3. How do the products handle follow-up comparison and reporting?

### Takeaway
Follow-up is almost always nodule-centric: auto-retrieve or register the prior, match nodules, and report % volume change and VDT. Parenchymal follow-up is mostly side-by-side loading of multiple studies (Philips up to 4, GE compare mode), not voxel-wise change maps. Reporting ranges from secondary-capture images to DICOM SR (Siemens), Lung-RADS-structured reports (Philips, Coreline) and dictation integration (Canon to PowerScribe).

### Cited Findings
- Siemens AI-RC matches each nodule to the most recent prior (more than 10 days earlier) using landmarks, a lobe mesh and 3D distance thresholds, then reports % size change. Output is DICOM SR, SC and overlays, with send-to-PACS after accept/reject — [whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF); [Academy](https://academy.siemens-healthineers.com/_/en-us/ai-rad-companion-lung-workflow)
- Philips:
  - CT COPD loads up to 4 studies plus LNA/MMTT results — [COPD IFU](https://www.knowledgescape.philips.com/CBTSite_AVW15/Media/IFU/CT/english/300006718571_A_ISP%20V12.1.2_CT%20COPD%20IFU_en-US.pdf)
  - LNA reports per Lung-RADS 1.0/1.1 — [LNA IFU](https://www.knowledgescape.philips.com/CBTSite_AVW15/Media/IFU/CT/english/300006718571_A_ISP%20V12.1.2_CT%20LNA%20IFU_en-US.pdf)
  - AVW 15 auto-matches nodules across timepoints and auto-sends CAD to PACS — [AVW15 2-pager](https://www.philips.com.au/c-dam/corporate/en_AU/news/avw15-ct-lung-nodule-analysis-2pager-2025.pdf)
- GE Lung VCAR auto-registers longitudinal exams and reports doubling time and % growth — [Lung VCAR PDS](https://gehealthcare.com/-/jssmedia/gehc/us/files/products/lung-v-car/lung_vcar_pds.pdf?rev=-1)
- Thoracic VCAR's compare mode loads two exams — [brochure](https://manualmachine.com/gehealthcare/thoracicvcar/1542529-brochure)
- Canon tracks growth and doubling time and pushes findings to PowerScribe 360 — [Canon](https://ca.medical.canon/products/healthcare_it/clinical_application/ct_lung_analysis)
- Veye auto-retrieves the prior and computes growth % and VDT. Veye Reporting produces a standardized report — [DeepHealth](https://deephealth.com/?p=1206); [DeepHealth Lung](https://deephealth.com/population-health/deephealth-lung)
- Riverain ClearRead CT Compare tracks nodules across priors — [K221612](https://fda.innolitics.com/device/K221612)
- Coreline AVIEW does automated nodule matching, VDT and automatic Lung-RADS categorization — [K243689](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K243689.pdf)

### Inferences
- Longitudinal comparison of emphysema, airways or ILD extent (lobe-wise change, registration-based change maps) is weakly supported in commercial tools compared with nodule follow-up.
- DICOM SR is documented clearly only for Siemens. DICOM SEG export, which an editable segmentation tool would need, was not documented by any vendor in these sources.

### Gaps
- PDF report export details were not found for most products; GE only says "report".
- Infervision's Lung-RADS and follow-up features are not stated in its FDA summary; this was not verified from vendor pages.
- Many vendor pages are undated. The Philips IFU is from about 2021, the Philips AVW15 sheet from Jan 2025, the Siemens whitepaper from Jun 2024, Coreline K243689 from Feb 2025 and Infervision K240554 from May 2025.
