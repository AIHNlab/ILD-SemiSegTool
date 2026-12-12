# Commercial quantitative lung CT software for ILD and lung/lobe/airway/fissure quantification (as of Dec 2026)

Research date: 2026-12-09. Source dates are given where known. Several vendor pages could not be fully read (VIDA's blog returned an SSL error; vidalung.ai now redirects to vidaintelligence.ai with new product names). FDA 510(k) summaries were downloaded and read directly from accessdata.fda.gov.

## Q1. What features does each product have, and which are ILD-specific (pattern classification, fibrosis extent, progression tracking, UIP probability)?

### Takeaway
ILD-specific texture classification (normal / GGO / reticular / honeycomb / hyperlucent, sometimes consolidation) is offered by Imbio LTA (CALIPER-derived), Fujifilm's FS-AI694, Coreline AVIEW Lung Texture and VIDA texture analysis. Brainomix e-Lung adds a fibrosis biomarker (WRVS) and serial-CT tracking. Imbio IQ-UIP and Imvaria ScreenDx/Fibresolve are classifiers or triage tools that output a UIP/ILD flag or score, not volumes. Thirona LungQ, Siemens AI-Rad Companion, Coreline AVIEW COPD, Qure.ai qCT and Median eyonis are COPD, structure or nodule tools with no ILD pattern classification. In the FDA documents I read, the U.S. clearances for the quantification products cover generic "segmentation, volumetric measurements, density evaluations, reporting." ILD texture classes are not named as a cleared claim. LTA is "investigational use only" in the U.S.

### Cited Findings

**Imbio (now a wholly owned subsidiary of 4DMedical). Products: LTA, LDA (inspiration and functional), IQ-UIP, PHA, CAC, Airway Analysis**
- Imbio is the legal manufacturer of CAC, IQ-UIP, LDAf, LDAi, LTA and PHA, and is a fully owned subsidiary of 4DMedical — [Imbio regulatory info](https://www.imbio.com/support-documentation/)
- **Lung Texture Analysis (LTA)** classifies lung parenchyma into 5 textures: normal, ground glass, reticular, honeycomb, hyperlucent. It produces a colour-coded texture overlay, a "physician summary report" and quantification of textures by lung region. Processing is "inspiration-only." Listed use cases include therapy response assessment — [Imbio LTA page](https://www.imbio.com/products/lung-texture-analysis/)
- LTA status: "CE Mark Certified, Health Canada Approved, Investigational Use Only in the U.S." — [Imbio LTA page](https://www.imbio.com/products/lung-texture-analysis/)
- Health AI Register lists LTA outputs as a texture overlay on the DICOM series, a physician summary report, % of lung affected and volume, and a lobe segmentation overlay. Output formats are DICOM, HL7 and PDF. CE is listed as MDD Class IIa. Processing takes 1–10 min — [Health AI Register: Imbio LTA](https://healthairegister.com/radiology/products/imbio-lung-texture-analysis)
- Origin: LTA is based on Mayo Clinic's CALIPER, which classifies each voxel by morphology, texture and density. In CALIPER-based IPF studies, a pulmonary vessel-related structures score (PVRS) >5% defined worse prognosis, and the CT variables beat the GAP score for predicting mortality — [NICE MIB272 clinical evidence](https://www.nice.org.uk/advice/mib272/chapter/Clinical-and-technical-evidence); [Automated CT analysis in IPF (PubMed 32028067)](https://pubmed.ncbi.nlm.nih.gov/32028067/)
- **IQ-UIP** (FDA 510(k) K242467, decision 19 Dec 2024, predicate Fibresolve): an AI image classifier that flags whether a non-contrast inspiratory chest CT contains findings "suspicious for radiological UIP pattern" — [FDA K242467](https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfpmn/pmn.cfm?ID=K242467); [IQ-UIP user manual v2.1.0 (UM-154)](https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf)
- IQ-UIP outputs an integer "IQ-UIP score" from 1 to 10. The manual says it "is not a probability of UIP." The report shows a histogram of scores from the 804-case validation set (24% UIP prevalence) and an excerpt of the 2022 ATS/ERS/JRS/ALAT UIP categories. Reported performance: AUC 96.6%, sensitivity 90.2%, specificity 91.5%, PPV 77.0%, NPV 96.7%, with ground truth from a 5-radiologist majority (UIP+ = UIP or probable UIP) — [IQ-UIP manual](https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf)
- IQ-UIP does no lung segmentation display, no volumetry, no viewing and no annotation. It "does not require user input, provides no image viewing capabilities, does not route images, and does not annotate images." It runs in a parallel "lung health program" worklist, not the primary radiology workflow — [IQ-UIP manual](https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf)
- 4DMedical describes IQ-UIP as FDA 510(k) cleared and investigational use only outside the U.S. — [4DMedical IQ-UIP](https://4dmedical.com/products/software/iq-uip/)
- NICE MIB272 lists Imbio LTA pricing as £40 per analysis, or £20,000 per site per year for unlimited use (ex VAT) — [NICE MIB272](https://www.nice.org.uk/advice/mib272/chapter/Clinical-and-technical-evidence)

**Brainomix 360 e-Lung (Oxford, UK)**
- FDA 510(k) K233875 (letter dated 7 Dec 2023; predicate VIDA|vision K200990) and K242411 (decision 19 Feb 2025). The indications for use are generic: "3D segmentation, volumetric measurements, density evaluations, and reporting tools are combined with a dedicated workflow." They do not name ILD patterns or WRVS — [FDA K233875 summary](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K233875.pdf); [FDA K242411 summary](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242411.pdf)
- K233875 features:
  - A non-AI lung segmentation. Validation on 100 CTs reached DSC acceptance >0.95, including GGO, linear-opacity and airway-abnormality subgroups.
  - A user-defined **peripheral sub-compartment** at 5–25 mm depth in 5 mm steps.
  - **Admin-defined density histogram evaluation and "structural density filtering."**
  - Reports in CSV, Excel and PDF. No interactive 3D visualisation and no 2D measurement tools.
  - Runs on an Ubuntu server or VM. Scan protocol compatibility is checked.
  - [FDA K233875](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K233875.pdf)
- K242411 (2025) added:
  - An AI/ML lung segmentation.
  - A **longitudinal assessment feature**: "automated grouping of scans that have had the same workflow applied and calculation of differences in density evaluations between CTs."
  - Outputs to PACS and cloud.
  - Adjustable slab-thickness MPR with crosshair.
  - Users "can edit the periphery of the lungs for that case and view updated quantifications."
  - Multiple scans of one patient can be viewed at the same time.
  - [FDA K242411](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242411.pdf)
- Marketing describes e-Lung as "FDA-cleared, CE-marked," with quantitative overlays of parenchymal features and change across multiple timepoints. The page says the cited studies were "not evaluated by FDA" — [Brainomix e-Lung page](https://www.brainomix.com/e-lung/)
- ILD-specific biomarker: the **weighted reticulovascular score (WRVS)**, which combines reticular opacities and peripheral vascular structures — [Diagnostic Imaging, May 2024](https://www.diagnosticimaging.com/view/fda-clears-ct-based-ai-software-for-assessing-interstitial-lung-disease)
- WRVS evidence:
  - IPF (OSIC cohorts): baseline WRVS ≥15% was associated with transplant-free survival (HR 3.00). A 3% increase (proposed MCID) at 12 months was associated with reduced survival independent of FVC — [ERJ Open Res 2024](https://publications.ersnet.org/content/erjor/10/6/00570-2024)
  - Non-IPF fibrotic ILD (OSIC test cohort plus German CoWorker validation): WRVS ≥15% gave HR 4.77 and 3.49. A 3% serial increase gave HR 5.69 and 1.99 — [Oxford ORA](https://ora.ox.ac.uk/objects/uuid:130c7172-b0fd-44a5-9987-dcfb31b84297)
  - An ERS 2025 abstract (Chicago) used a ≥20% cut-off and found HR 1.87 for mortality — [ERJ suppl. abstract PA1867](https://publications.ersnet.org/content/erj/66/suppl69/pa1867)
- Boehringer Ingelheim selected e-Lung as a co-primary endpoint in its Phase 3 DROP-FPF trial (Jan 2026). It was also validated on INBUILD data — [Applied Radiology](https://www.appliedradiology.com/articles/brainomix-ai-imaging-technology-to-serve-as-co-primary-endpoint-in-boehringer-ingelheim-s-phase-3-lung-fibrosis-trial); [PR Newswire](https://www.prnewswire.com/news-releases/brainomix-presents-robust-validation-of-its-fda-cleared-e-lung-technology-from-its-collaboration-with-boehringer-ingelheim-302456909.html)
- A press report says e-Lung flagged radiologic PPF up to 28 months before the local clinical diagnosis (vendor/trade source) — [MPO](https://www.mpo-mag.com/breaking-news/brainomix-boehringer-ingelheim-advance-partnership-in-pulmonary-fibrosis/)

**Thirona LungQ (Nijmegen, NL)**
- LungQ v3.0.0: FDA 510(k) K232412 (8 Jan 2024). Indications: "3-D segmentation and isolation of sub-compartments, volumetric analysis, density evaluations, fissure evaluation, and reporting tools." It segments the 5 lobes plus (sub)segments and the airways. The comparison table states "**User cannot manually edit segmentation**." Fissure completeness was validated with a target Az ≥0.95, and subsegmental volumes and density were compared with expert-corrected references — [FDA K232412](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K232412.pdf); [Thirona news](https://thirona.eu/lungq-3-0-0-receives-fda-510k-clearance/)
- LungQ 4 received FDA clearance in Oct 2025. It adds peripheral airway segmentation and estimates of chronic perfusion deficits from CT — [Diagnostic Imaging, Oct 2025](https://www.diagnosticimaging.com/view/fda-updated-ai-powered-software-chest-ct-lung-assessment)
- Health AI Register lists:
  - Features: airway morphology, fissure completeness, vascular morphology, volume density analysis.
  - Outputs: HTML, PDF, JSON, Zraw, segmentation overlays.
  - Regulatory: CE MDR Class IIa and FDA Class II.
  - Deployment: local, AI marketplace, or stand-alone web tool.
  - Processing time "> 10 minutes."
  - Target conditions: COPD, emphysema, air trapping, asthma, cystic fibrosis, COVID-19. ILD is not listed.
  - [Health AI Register: LungQ](https://healthairegister.com/radiology/products/thirona-lungq)
- In Sept 2025 VIDA and Thirona announced a partnership that gives trial sponsors access to Thirona analyses through VIDA's trial imaging services — [UIowa Research Park news](https://researchpark.uiowa.edu/node/1096)

**VIDA (Coralville, IA). VIDA Insights / VIDA|vision; renamed under vidaintelligence.ai**
- VIDA|vision: FDA 510(k) K200990 (7 Aug 2020).
  - Indications cover 3D segmentation and isolation of sub-compartments, volumetric analysis, density evaluations, **low-density cluster analysis**, **editing** and reporting.
  - Includes airway analysis and mapping, path planning and 3D reconstruction.
  - The comparison table lists "**Manual Correction**" and CSV/PDF reports.
  - Its GUDID entry is under the brand VIDA Insights.
  - [FDA K200990](https://www.accessdata.fda.gov/cdrh_docs/pdf20/K200990.pdf); [Health AI Register: VIDA Insights](https://healthairegister.com/radiology/products/vida-insights)
- Texture analysis in VIDA Insights quantifies ground glass/reticulation, consolidation and honeycombing. It includes a "Subpleura View" (1 mm under the pleura) and tomographic MPR (tMPR) — [VIDA OSF HealthCare blog](https://blog.vidalung.ai/osf-healthcare-partnership); search snippet of [VIDA DTA blog](https://blog.vidalung.ai/data-driven-texture-analysis-dta-fibrosis-score-for-interstitial-lung-disease-ild) (page fetch failed with an SSL error)
- Health AI Register lists high-density and low-density tissue quantification by lobe and a scan suitability check — [Health AI Register: VIDA Insights](https://healthairegister.com/radiology/products/vida-insights)
- The **DTA Fibrosis Score** was added to VIDA's trial imaging platform. DTA (Humphries et al.) combines unsupervised clustering with a CNN and reports % of lung windows classified as fibrosis. In IPF, a change of about 3.4% was clinically important — [VIDA blog](https://blog.vidalung.ai/data-driven-texture-analysis-dta-fibrosis-score-for-interstitial-lung-disease-ild); [Humphries, ERJ 2018](https://publications.ersnet.org/content/erj/52/3/1801384); [Ann Am Thorac Soc PFF registry](https://academic.oup.com/annalsats/article/21/2/218/8382083)
- vidaintelligence.ai now lists products named Maestro, Resonance, Harmony and Ensemble. It says VIDA "holds US regulatory clearances for clinical sales of its VIDA Insights solutions." VIDA's platform powers OSIC Cloud, which VIDA describes as the largest ILD imaging repository — [vidaintelligence.ai](https://vidaintelligence.ai/); [UIowa Research Park](https://researchpark.uiowa.edu/node/1096)
- The name "Apollo" (the older VIDA Apollo research workstation) does not appear on the current site — [vidaintelligence.ai](https://vidaintelligence.ai/)

**Coreline Soft AVIEW (Seoul, KR)**
- **AVIEW Lung Texture**: AI quantification of fibrotic lesions that maps "the six recognized patterns associated with ILD." The page does not name the six patterns. Results are shown per segmented lobe, with structured reports, automatic charts and tables, and a multi-layout display. The analysed pattern "can be easily adapted" and compared with the original in real time, which implies editing — [AVIEW Lung Texture (distributor page)](http://hckonnect.com/Ai-Portfolio/coreline/aview-lung-texture)
- Coreline's own FDA clearance list covers Lung Nodule CAD (K251203), LCS, CAC, COPD and fissure completeness. It does not include Lung Texture — [Coreline About](https://corelinesoft.com/en/company/about-us/)
- The AVIEW platform's 510(k) K243689 (cleared 19 Mar 2025) covers segmentation of lung, lobe, airways, **fissure completeness**, cardiac structures, and density evaluation. K171199 (2018) covered lobe and airway segmentation and airway wall measurement. K214036 validated fissure completeness against radiologists — [FDA K243689](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K243689.pdf); [K214036 (Innolitics)](https://fda.innolitics.com/device/K214036); [K171199 (Innolitics)](https://fda.innolitics.com/device/K171199)
- The **AVIEW COPD** brochure (undated) lists airway wall thickness and Pi10, emphysema distribution and fissure integrity. It reports 99% and 96% concordance with readers on 192 COPD CTs. The brochure is marked "investigational use only / 510(k) pending," which may be out of date — [AVIEW COPD brochure](https://www.corelinesoft.com/public/brochure/AVIEW%20COPD_en.pdf)

**Fujifilm: Interstitial Lung Disease Analysis Software FS-AI694 on SYNAPSE VINCENT (Japan)**
- PMDA approval number 30700BZX00073000. Released 2 Jul 2025, with sales from 3 Jul 2025. Fujifilm calls it the first approved device of this type in Japan. It was co-developed with Kyoto University — [Fujifilm JP press release](https://www.fujifilm.com/jp/ja/news/list/12525); [Fujifilm holdings](https://holdings.fujifilm.com/en/sustainability/activity/covid19/health-06)
- Features:
  - 6 classes: normal, GGO, reticular, consolidation, honeycombing, hyperlucent.
  - Volume and % per class, broken down per lobe (RUL, RML, RLL, LUL, LLL).
  - Prior and current studies side by side, with trend graphs switchable by lesion class or by region.
  - Normal-lung volume comparison for both lungs, right and left.
  - Colour-coded overlays in axial, sagittal, coronal and 3D views, plus graphs and tables.
  - Not intended for screening or standalone diagnosis.
  - [Fujifilm JP press release](https://www.fujifilm.com/jp/ja/news/list/12525)
- An earlier Fujifilm/Kyoto description mentions "seven" lesion characteristics, which conflicts with the six classes in the 2025 release — [Fujifilm holdings](https://holdings.fujifilm.com/en/sustainability/activity/covid19/health-06) vs [press release](https://www.fujifilm.com/jp/ja/news/list/12525)

**Imvaria (Berkeley, CA): ScreenDx and Fibresolve**
- ScreenDx: FDA 510(k) K241891, 21 CFR 892.2085, Class II, with a Predetermined Change Control Plan. Announced Jan 2025. It analyses chest CT for interstitial findings compatible with ILD and is aimed at ER, lung-cancer screening and clinic settings. Results "are not intended to rule lung fibrosis in or out" — [FDA K241891](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K241891.pdf); [BusinessWire Jan 2025](https://www.businesswire.com/news/home/20250113267863/en)
- Fibresolve (earlier marketing authorization) is a digital biomarker for lung fibrosis focused on IPF. It is the predicate for IQ-UIP — [BusinessWire](https://www.businesswire.com/news/home/20250113267863/en); [FDA K242467](https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfpmn/pmn.cfm?ID=K242467)

**Siemens Healthineers AI-Rad Companion Chest CT**
- Lobe segmentation (deep learning), low-attenuation volume (LAV) per lung and lobe, areas of opacity, and lobe volumes. FDA K183271 (2019). A "Pulmonary Density" function quantifies hyperdense areas; it was originally aimed at COVID GGO and consolidation. I found no ILD pattern classification — [Siemens product page](https://www.siemens-healthineers.com/en-sg/digital-health-solutions/digital-solutions-overview/clinical-decision-support/ai-rad-companion/chest-ct); [K183271 (Innolitics)](https://fda.innolitics.com/device/K183271); [VA40A whitepaper](https://marketing.webassets.siemens-healthineers.com/476934b0c2e43137/8ade3d70db76/D-A-AI-Rad-Companion-Chest-CT-VA40A_-Features--Data-and-Algorithms-Whitepaper-int-wo-US.PDF)

**Not ILD-relevant (checked)**
- **Median Technologies eyonis LCS**: CADe/CADx for lung nodules with a malignancy score. FDA 510(k) announced 9 Feb 2026, CE in Jul 2026. I found no ILD features — [Euronext, 9 Feb 2026](https://live.euronext.com/en/products/equities/company-news/2026-02-09-median-technologies-receives-fda-510k-clearance-eyonisr); [Morningstar/GlobeNewswire](https://www.morningstar.com/news/globe-newswire/9846224/eyonis-to-present-clinical-evidence-for-ai-powered-lung-cancer-screening-at-chest-2026)
- **Qure.ai qCT-Lung**: CE-marked, aimed at nodules and emphysema. FDA K261517 covers "qCT Lung v1.0," classed as CADe/CADx. I found no ILD quantification — [Qure.ai blog](https://qure.ai/blog/ai-for-lung-cancer-screening-programs); [FDA K261517](https://www.accessdata.fda.gov/cdrh_docs/pdf26/K261517.pdf)
- **Ziosoft QZIP-ILD** (Japan): a DL-based ILD quantification tool evaluated against CAD and FVC in a 104-patient study. Details were not retrieved — [Search result referencing PMC study](https://pmc.ncbi.nlm.nih.gov/articles/12427690)

### Inferences
- ILD features fall into two groups:
  - **Volumetric texture quantifiers**: Imbio LTA, Fujifilm FS-AI694, AVIEW Lung Texture, VIDA texture/DTA, and e-Lung WRVS. These give % lung per class, by lobe or region.
  - **Binary/score classifiers**: IQ-UIP, ScreenDx, Fibresolve. These give no volumes or overlays.
- No product combines texture classification with UIP-pattern probability in one output.
- The common 5–6 class scheme (normal, GGO, reticular, honeycomb, hyperlucent, ± consolidation) comes from CALIPER. A semi-automatic tool using this class set would line up with LTA and Fujifilm outputs.
- In the U.S., e-Lung's and VIDA's FDA clearances cover generic "density evaluations." ILD pattern metrics such as WRVS and texture % appear to be marketed or research-validated on top of those clearances rather than named in the indications. This is my reading of the summaries, not a regulatory determination.

### Gaps
- I found no source naming the six AVIEW Lung Texture classes, and no 510(k) for it.
- I could not confirm which VIDA 510(k), if any, explicitly covers texture/ILD analysis.
- I did not retrieve feature pages for Imbio LDA (inspiration/functional) or Imbio Airway Analysis.
- I found no ILD product from DeepHealth, Philips, GE or Canon.

## Q2. What do they output to the clinician (reports, overlays, trend graphs), and what metrics, normative values, integration and turnaround do they offer?

### Takeaway
The usual outputs are a PDF summary report plus a DICOM colour overlay or secondary capture, pushed to PACS. JSON/CSV/HL7 exports exist for some products. Longitudinal trend graphs are explicit only for Fujifilm FS-AI694 and Brainomix e-Lung (K242411); LTA lists therapy-response use without a stated mechanism. Published turnaround times are sparse: 1–10 min for Imbio LTA and >10 min for LungQ. I found no product documentation describing normative/reference-population values for ILD texture. The nearest equivalents are the IQ-UIP score histogram against its validation cohort and literature cut-offs (WRVS ≥15%, MCID 3%; DTA MCID ~3.4%).

### Cited Findings
- **Imbio LTA:**
  - Outputs: DICOM texture overlay, lobe overlay, PDF physician report, % and volume per texture by region, HL7.
  - Deployment: cloud or local VM/Docker.
  - Distribution: through Aidoc, Blackford, Nuance, Philips, Siemens, TeraRecon and Wellbeing.
  - Turnaround: 1–10 min.
  - [Health AI Register](https://healthairegister.com/radiology/products/imbio-lung-texture-analysis)
- **Imbio IQ-UIP:** a PDF report generated only for positive cases. It includes a header with acquisition parameters (kernel, slice thickness, mA, kVp), a fixed message "Suspicious for UIP Pattern. Review by specialist recommended.", a score of 1–10, a reference histogram, a guideline excerpt, and sensitivity/specificity in the footer. Results go to Imbio's web Portal or a partner worklist. An Input Check Failure Report can be output in DICOM-compatible format — [IQ-UIP manual](https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf)
- **Brainomix e-Lung:**
  - Reports in CSV, Excel and PDF.
  - A web UI viewer, and results sent to PACS and cloud.
  - Automated longitudinal grouping and density-difference computation.
  - Multi-timepoint side-by-side viewing.
  - DICOM query/retrieve.
  - [FDA K233875](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K233875.pdf); [FDA K242411](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242411.pdf)
- **Thirona LungQ:** HTML, PDF and JSON reports plus segmentation overlays; processing >10 min — [Health AI Register](https://healthairegister.com/radiology/products/thirona-lungq)
- **Fujifilm FS-AI694:** colour overlays in MPR and 3D, tables and graphs of volume and % by class and lobe, and time-trend graphs comparing prior studies — [Fujifilm JP](https://www.fujifilm.com/jp/ja/news/list/12525)
- **AVIEW Lung Texture:** structured report with automatically generated charts and tables, shown per lobe — [AVIEW Lung Texture](http://hckonnect.com/Ai-Portfolio/coreline/aview-lung-texture)
- **VIDA:** CSV/PDF reports and DICOM query/retrieve (K200990). Subpleura View and tMPR visualisations — [FDA K200990](https://www.accessdata.fda.gov/cdrh_docs/pdf20/K200990.pdf); [VIDA blog](https://blog.vidalung.ai/osf-healthcare-partnership)
- **Siemens AI-Rad Companion:** per-lobe LAV, opacity and volume — [Siemens](https://www.siemens-healthineers.com/en-sg/digital-health-solutions/digital-solutions-overview/clinical-decision-support/ai-rad-companion/chest-ct)
- Airway wall metrics (AWT-Pi10) are documented for AVIEW COPD (brochure). Airway morphology is documented for LungQ. VIDA|vision has airway analysis — [AVIEW COPD brochure](https://www.corelinesoft.com/public/brochure/AVIEW%20COPD_en.pdf); [Health AI Register LungQ](https://healthairegister.com/radiology/products/thirona-lungq); [FDA K200990](https://www.accessdata.fda.gov/cdrh_docs/pdf20/K200990.pdf)
- Fissure completeness is a cleared function in LungQ (K232412) and AVIEW (K243689, K214036) — [FDA K232412](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K232412.pdf); [FDA K243689](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K243689.pdf)
- Interpretive thresholds from the literature, rather than vendor normative databases:
  - WRVS ≥15% baseline and +3% change — [ERJ Open Res 2024](https://publications.ersnet.org/content/erjor/10/6/00570-2024)
  - DTA MCID ~3.4% — [Humphries ERJ 2018](https://publications.ersnet.org/content/erj/52/3/1801384)
  - CALIPER PVRS >5% — [NICE MIB272](https://www.nice.org.uk/advice/mib272/chapter/Clinical-and-technical-evidence)

### Inferences
- I found no documentation of DICOM SEG or DICOM SR output for any ILD product; outputs are PDF/overlay/secondary capture-style, plus CSV/JSON. Standards-based SEG/SR export, with structured per-lobe and per-class volumes that are editable and re-exportable, looks like a differentiator for a new tool.
- Longitudinal comparison is mostly limited to differencing scalar metrics. I found no evidence that any vendor does voxel-level registration-based change maps for ILD. This is absence of evidence only.

### Gaps
- I found no confirmed DICOM SR/SEG support for LTA, e-Lung, LungQ or AVIEW. Vendor DICOM conformance statements were not retrieved.
- Turnaround times are unknown for e-Lung, VIDA, AVIEW and Fujifilm.
- Normative reference values: none found for ILD texture. Some COPD tools may have normative emphysema/airway references (e.g., VIDA LungPrint), but I did not verify this.

## Q3. Do any allow manual correction of segmentations?

### Takeaway
Correction is limited where it exists. VIDA|vision (K200990) lists "manual correction" and editing. Brainomix e-Lung (K242411) lets users "edit the periphery of the lungs" (lung mask boundary) and recompute. Coreline AVIEW Lung Texture claims the analysed pattern "can be easily adapted." Thirona LungQ explicitly does not allow manual editing. Imbio IQ-UIP takes no user input. I found no product documenting voxel-level editing of ILD texture-class labels with re-quantification and SEG export.

### Cited Findings
- VIDA|vision workflow: "Automated contouring / Automated measurements / Manual Correction." Indications include "editing" — [FDA K200990](https://www.accessdata.fda.gov/cdrh_docs/pdf20/K200990.pdf)
- e-Lung: "The user is then able to edit the periphery of the lungs for that case and view updated quantifications." The K233875 comparison table lists "User Editing: Yes" — [FDA K242411](https://www.accessdata.fda.gov/cdrh_docs/pdf24/K242411.pdf); [FDA K233875](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K233875.pdf)
- LungQ v3.0.0: "User cannot manually edit segmentation." Reference standards were expert-corrected segmentations — [FDA K232412](https://www.accessdata.fda.gov/cdrh_docs/pdf23/K232412.pdf)
- IQ-UIP: "does not require user input … does not annotate images" — [IQ-UIP manual](https://4dmedical.com/wp-content/uploads/2025/09/Imbio-IQUIP-SW-Manual.pdf)
- AVIEW Lung Texture: the pattern "can be easily adapted" and compared with the original in real time — [AVIEW Lung Texture](http://hckonnect.com/Ai-Portfolio/coreline/aview-lung-texture)
- Imbio LTA, Fujifilm FS-AI694 and Siemens: no editing is described on the pages reviewed — [Health AI Register LTA](https://healthairegister.com/radiology/products/imbio-lung-texture-analysis); [Fujifilm JP](https://www.fujifilm.com/jp/ja/news/list/12525)

### Inferences
- The commercial ILD tools are mainly "black-box automatic" pipelines. Editing, where present, targets the lung boundary or airway contours, not the texture classes. Semi-automatic, interactive correction of ILD pattern labels with immediate re-quantification looks like a real gap in the market.

### Gaps
- I could not access the AVIEW Lung Texture or Fujifilm user manuals to see exactly what "adapt" means (threshold sliders vs brush editing).
- I could not access the Imbio LTA user manual to confirm that it has no correction workflow.
