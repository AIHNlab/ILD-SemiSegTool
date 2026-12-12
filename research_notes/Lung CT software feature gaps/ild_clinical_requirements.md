# Clinical and research requirements for quantitative CT (qCT) software in interstitial lung disease (ILD)

Scope: what clinicians, radiologists, trialists and multicentre researchers need from qCT software for ILD, meaning requirements and evidence rather than product comparisons. Evidence is from 2018–2026 where possible. Method note: some full texts could not be read (ERS publications and one PMC page returned 403 or CAPTCHA). Those claims come from search-result abstracts and snippets and are flagged where relevant.

## Q1. Which quantitative features have the strongest evidence for prognosis and progression in ILD?

### Takeaway
Across fibrotic ILD subtypes, the strongest prognostic signals are the total extent of fibrosis (reticulation plus honeycombing plus traction bronchiectasis), the severity of traction bronchiectasis, the honeycombing extent, and CALIPER pulmonary vessel-related structure (VRS) volume. The best predictors of outcome are longitudinal changes: rising fibrosis or ground-glass extent, falling lung volume, and rising VRS. These now outperform or add to FVC decline. Software therefore needs (a) per-pattern segmentation, (b) whole-lung and zonal volumes, (c) vessel quantification, and (d) registered serial-scan change metrics mapped to guideline progression criteria.

### Cited Findings

**Guideline anchors (what software outputs must map to)**
- 2022 ATS/ERS/JRS/ALAT guideline (Raghu et al., AJRCCM 2022;205:e18–e47): progressive pulmonary fibrosis (PPF) in non-IPF ILD requires at least 2 of 3 criteria within the past year with no alternative explanation. The criteria are worsening symptoms, physiological progression, and radiological progression. — [PubMed 35486072](https://pubmed.ncbi.nlm.nih.gov/35486072/); [PMC9851481](https://pmc.ncbi.nlm.nih.gov/articles/9851481)
- The radiological progression criteria are any of the following. Each is a concrete per-feature change a qCT tool could measure:
  - increased extent or severity of traction bronchiectasis or bronchiolectasis
  - new ground-glass opacity with traction bronchiectasis
  - new fine reticulation
  - increased extent or coarseness of reticular abnormality
  - new or increased honeycombing
  - increased lobar volume loss

  Source: [PMC9851481 Table 4](https://pmc.ncbi.nlm.nih.gov/articles/PMC9851481/table/tbl4)
- Physiological criteria are an absolute FVC decline of at least 5% predicted, or an absolute DLCO decline (Hb-corrected) of at least 10% predicted, within 1 year. The guideline notes that symptoms and DLCO are less specific than FVC and CT changes. — [PubMed 35486072](https://pubmed.ncbi.nlm.nih.gov/35486072/)
- The 2022 IPF guideline kept the four HRCT categories from 2018: UIP, probable UIP, indeterminate for UIP, and alternative diagnosis. Probable UIP can support an IPF diagnosis at MDD without biopsy. — [PMC10906386](https://pmc.ncbi.nlm.nih.gov/articles/PMC10906386); [ATS full-length guideline PDF](https://www.thoracic.org:443/statements/resources/interstitial-lung-disease/diagnosis-IPF-full-length.pdf)
- The Fleischner Society white paper (Lynch et al., Lancet Respir Med 2018) expanded CT's role so that IPF can be diagnosed without surgical biopsy in selected cases with a probable UIP pattern. Its CT categories (typical, probable, indeterminate, alternative) depend on subpleural, basal-predominant distribution, honeycombing and traction bronchiectasis. — [PubMed 29154106](https://pubmed.ncbi.nlm.nih.gov/29154106/)
- One cohort found 2-year mortality of 40.2% for UIP vs 7.1% for probable UIP, which argues for keeping the categories separate in software outputs. Secondary source; not independently verified. — [PMC10906386](https://pmc.ncbi.nlm.nih.gov/articles/PMC10906386)

**Baseline features with prognostic evidence**
- Canadian Registry (fibrotic ILD, multiple subtypes): honeycombing extent was independently associated with transplant-free survival (HR 1.20 per 10% lung involvement, 95% CI 1.06–1.36), as was traction bronchiectasis extent, with a dose-dependent effect of fibrosis extent. Guideline UIP and fHP patterns lost prognostic value once fibrosis extent was accounted for. This argues that *extent* matters more than *pattern label*. The URL mapping is from the search-result set. — [PMC7402558 (tables)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7402558/table/T3)
- CTD-related fibrotic lung disease (n=168): traction bronchiectasis severity (HR 1.10), honeycombing extent (HR 1.08) and DLCO each independently predicted mortality. A binary traction bronchiectasis score had better interobserver agreement (weighted κ 0.69) and prognostic strength (HR 4.00) than the honeycombing score (κw 0.50). — [Thorax 2014;69:216](https://thorax.bmj.com/content/69/3/216.abstract)
- Systemic sclerosis systematic review (15 studies, 2,332 patients): CT extent and reticulation extent independently predicted mortality, and honeycombing extent was linked to respiratory mortality. There was no meta-analysis because of heterogeneity. — [Frontiers in Medicine 2021](https://www.frontiersin.org/journals/medicine/articles/10.3389/fmed.2021.807982/full)
- CALIPER VRS volume is described as strongly associated with prognosis across multiple ILD diagnoses and as a strong predictor of mortality in IPF. In 225 patients (IPF, IPAF, CTD-ILD, cHP), increased VRS volume was associated with both diagnosis and survival. — [PMC7700631 (Automated CT analysis of major forms of ILD)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7700631/); [PMC8098894](https://pmc.ncbi.nlm.nih.gov/articles/PMC8098894)
- A baseline CALIPER VRS score above 4.4% of lung volume was reported to reduce the required sample size of an IPF drug trial by 26% through cohort enrichment. — [Jacob et al., UCL eprint](https://discovery.ucl.ac.uk/id/eprint/10045780/1/Jacob_Predicting_outcome_idiopathic.pdf)
- The 2025 Eur Respir Rev systematic review (Dixon, Thould, Wells; ERR 34(176):240194) found that qCT shows promise for prognostication and monitoring in ILD. Full text was not accessible here (403), so pooled results were not extracted. — [ERR 2025](https://publications.ersnet.org/content/errev/34/176/240194)
- A 2025 review in Radiology: Cardiothoracic Imaging, "Quantitative Imaging for ILD", covers qCT for fibrotic ILD plus emerging quantitative MRI. — [PubMed 41342677](https://pubmed.ncbi.nlm.nih.gov/41342677/)

**Longitudinal change thresholds**
- Jacob et al. (ERJ 2019;54:1802341): in discovery and validation IPF cohorts, a CALIPER VRS increase of at least 0.30% independently predicted mortality alongside a ≥10% FVC decline threshold. At ≥0.50% VRS increase, FVC decline no longer added significant information. A ≥0.40% change performed best: 67% of patients reached it vs 46% reaching ≥10% FVC decline (p=0.0003). The authors say optimal clinical thresholds still need work. — [ERJ 54:1802341](https://publications.ersnet.org/content/erj/54/3/1802341); [PMC6860992](https://pmc.ncbi.nlm.nih.gov/articles/PMC6860992)
- Wang et al., AJRCCM 2025;211(10):1785–1793, "qctPPF" (CALIPER; test cohort n=350 at Michigan, validation n=92 at Chicago; median about 11 months between scans):
  - Analysis method: relative change in total lung volume and VRS volume, and absolute change in % GGO, reticulation and honeycombing, over about 12 months. A composite of ΔGGO, Δhoneycombing and Δrelative lung volume was dichotomised at a data-driven threshold chosen by BIC.
  - Survival: qctPPF(+) carried a 2-year transplant-free survival HR of 4.41 (95% CI 2.77–7.03) in the test cohort and 3.54 (1.62–7.71) in the validation cohort, pooled HR 4.28. Pooled HR was 6.40 for non-IPF and 3.09 for IPF, with no effect modification by diagnosis.
  - Agreement with visual review: agreement with radiologist-reported progression was poor (κ=0.20). 111 patients were qctPPF(+) but radiology(−); qctPPF(+) discordant patients had worse survival than qctPPF(−)/radiology(+) patients (p=0.03). This suggests qCT detects progression earlier than visual reads.
  - Vessel and lung-function findings: VRS change was not consistently associated with outcome in this cohort. qctPPF did not predict subsequent FVC change.
  - The paper cites prior work proposing a **3% change in qCT fibrosis extent as the minimal clinically important difference in IPF**.

  Source: [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- Conflict to note: VRS change was a strong mortality predictor in Jacob 2019 (IPF) but was not consistent in Wang 2025 (mixed fibrotic ILD). — [ERJ 54:1802341](https://publications.ersnet.org/content/erj/54/3/1802341); [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- Longitudinal automated CT analysis in IPF (Altmann et al.) and automated assessment of IPF severity and progression (PubMed 32028067) support serial automated measures for outcome prediction. Details were not extracted. — [Altmann UCL eprint](https://discovery.ucl.ac.uk/id/eprint/10074226/9/Altmann_Longitudinal%20prediction%20of%20outcome%20in%20idiopathic%20pulmonary%20fibrosis%20using%20automated%20CT%20analysis_VoR.pdf); [PubMed 32028067](https://pubmed.ncbi.nlm.nih.gov/32028067/)
- A visual-scoring cohort study reported that categorical worsening of traction bronchiectasis severity on serial CT was among the strongest mortality associations (pooled HR 2.14). The exact source URL mapping is uncertain (from the search-result set). — [PMC7960545](https://pmc.ncbi.nlm.nih.gov/articles/PMC7960545)

**Interstitial lung abnormalities (ILA) and normative reference values**
- Fleischner 2020 ILA position paper (Hatabu et al.): ILA is an incidental, non-dependent CT finding involving more than 5% of a lung zone in someone not suspected of ILD.
  - Zones are upper, middle and lower, divided by the inferior aortic arch and the right inferior pulmonary vein.
  - Qualifying features are GGO, reticulation, lung distortion, traction bronchiectasis, honeycombing and non-emphysematous cysts.
  - Subcategories are non-subpleural, subpleural non-fibrotic, and subpleural fibrotic. Fibrosis means architectural distortion with traction bronchiectasis and/or honeycombing.
  - The authors call the 5% threshold arbitrary.

  This implies software needs **per-zone percentage involvement** using anatomic landmarks and a **subpleural vs central** mask. Sources: [PMC7970441](https://pmc.ncbi.nlm.nih.gov/articles/PMC7970441); [PMC7995484 table](https://pmc.ncbi.nlm.nih.gov/articles/PMC7995484/table/tbl0005)
- 2025 ATS clinical statement on ILA (Podolanczuk et al.): revises the Fleischner definition, removing the exclusion of high-risk individuals while keeping the >5% lung-zone threshold. — [Podolanczuk et al. 2025 PDF](https://cris.unibo.it/retrieve/handle/11585/1026956/c94ac5f7-0efa-43b9-a182-6321082ad8d0/podolanczuk-et-al-2025-approach-to-the-evaluation-and-management-of-interstitial-lung-abnormalities-an-official.pdf)
- Normative values for high-attenuation areas (HAA) from MESA (Respirology 2020):
  - Definition: HAA is the % of lung volume between −600 and −250 HU.
  - Reference sample: healthy never-smokers with normal spirometry, n=696 (of 3,110 scans). Median HAA was 4.3% (range 2.7–17.8%).
  - Model: the reference equation uses age, sex, race, height and weight, but adjusted R² was only 0.139.
  - Clinical association: HAA z-scores were associated with ILD outcomes including ILA.
  - Before this work, no normative HAA range existed.

  Sources: [PMC8176866](https://pmc.ncbi.nlm.nih.gov/articles/PMC8176866); [Iowa repository record](https://iro.uiowa.edu/esploro/outputs/journalArticle/Reference-values-for-high-attenuation-areas/9984318694402771)
- In MESA, HAA was linked to inflammation and ECM-remodelling biomarkers, reduced lung function, ILA, and higher mortality. — [PMC5089905](https://pmc.ncbi.nlm.nih.gov/articles/PMC5089905)

### Inferences
- Minimum expected metric set:
  - per-pattern volumes and % of lung (GGO, reticulation, honeycombing, consolidation, emphysema), lobar and zonal
  - total ILD/fibrosis extent
  - a traction bronchiectasis severity or extent measure (airway-based)
  - VRS / vessel volume
  - total and lobar lung volume
  - HAA % with z-score against MESA reference
  - serial-scan deltas, both absolute and relative, with thresholds that can be configured (for example 3% fibrosis MCID, VRS ≥0.3–0.4%, lobar volume loss)
- Regional output should match how guidelines describe disease:
  - upper, middle and lower zones per Fleischner landmarks
  - lobes
  - a subpleural rind vs core, to express "subpleural, basal predominant"
- Because pattern labels such as UIP lose prognostic value after accounting for extent, and κ for UIP category is only moderate (Q2), quantitative extent plus change is where software can add the most clinical value. Automated UIP classification is secondary.
- Visual and qCT progression disagree substantially (κ=0.20), so tools should present qCT change side by side with the guideline's six radiological PPF criteria for human adjudication, rather than replacing them.

### Gaps
- No pooled meta-analytic HRs across qCT tools were found; the ERR 2025 systematic review full text could not be read.
- No validated, tool-independent change thresholds exist. The thresholds above are specific to CALIPER and to particular cohorts.
- Quantitative traction bronchiectasis metrics (for example airway-to-artery ratio or airway tapering) were not specifically researched here. Evidence above is mostly from visual scores.
- Exact Fleischner 2018 CT technique wording could not be verified from full text.

## Q2. What workflow features are needed for clinical trials and multicentre research (audit trail, reader studies, inter-observer agreement, export, anonymisation, harmonisation, QC, reporting standards)?

### Takeaway
Trials and multicentre studies need software that supports several things together:
- **Harmonisation.** Slice thickness and reconstruction kernel materially change ILD quantification.
- **Protocol QC and acquisition metadata checks.** These include inspiratory effort, kernel, thickness, prone/expiratory series, and phantom calibration.
- **Blinded multi-reader workflows** that can compute agreement, because visual UIP agreement is only moderate.
- **Part 11–compliant audit trails** under an imaging charter, per FDA imaging-endpoint guidance.
- **Standards-based export.** Segmentations go out as DICOM SEG and measurements as DICOM SR TID 1500.

No qCT ILD measure has completed FDA biomarker qualification. FVC remains the accepted primary endpoint, and qCT is used as a secondary or exploratory endpoint.

### Cited Findings

**Acquisition and reconstruction variability and harmonisation**
- Slice thickness affects threshold-based quantification of ILD components and changes lung-mask contours (n=53, 2025). — [PMC12367816](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12367816/)
- In fibrosing ILD radiomics test–retest work, intra- and inter-scanner reproducibility was more affected by slice thickness than by kernel, and was specific to reconstruction parameters. — [PubMed 32891727](https://www.pubmed.gov/32891727/)
- Photon-counting CT (ERS 2025 abstract): thinner slices and sharper kernels gave significant variability in automatic ILD quantification, which is relevant to follow-up. — [ERJ 66 suppl 69 OA1154](https://publications.ersnet.org/content/erj/66/suppl69/oa1154)
- Deep-learning kernel conversion narrowed limits of agreement for ILD quantification from about [−5.0, 12.7]% to [−2.7, 2.1]%. — [AMiner record](https://www.aminer.cn/pub/64c74db33fda6d7f069c15d9/deep-learning-based-ct-reconstruction-kernel-conversion-in-the-quantification-of-interstitial)
- Wang 2025 qctPPF listed non-standardised retrospective protocols as a limitation (variable slice thickness, kernel and inspiratory effort) and calls for prospective validation with standardised HRCT. — [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- On protocol, the Pulmonary Fibrosis Foundation position (Hobbs et al., 2021) recommends thin-section CT with inspiratory, expiratory and prone sequences as the key imaging tool. A review describes expiratory imaging as needed to detect air-trapping suggestive of HP or CTD, and prone imaging as needed to resolve dependent density. The full text could not be read (CAPTCHA), so this comes from secondary snippets. — [RSNA ryct.2021210011](https://pubs.rsna.org/doi/epdf/10.1148/ryct.2021210011); [PMC7977697](https://pmc.ncbi.nlm.nih.gov/articles/PMC7977697); [PMC6636264](https://pmc.ncbi.nlm.nih.gov/articles/PMC6636264)

**QIBA and density calibration (models for QC claims)**
- QIBA CT Lung Density Profile (draft, 2020) targets emphysema, not ILD:
  - Perc15 claim: a decrease of at least 18 HU indicates true emphysema progression with 95% confidence, or at least 11 HU with volume adjustment.
  - RA-950 claim: an increase of at least 3.7% without volume adjustment.

  This shows the QIBA "claim + conformance" model that an ILD profile would need. Sources: [QIBA profile draft PDF](https://qibawiki.rsna.org:443/images/b/b8/QIBA_CT_Lung_Density_Profile_090420-marked.pdf); [QIBA RSNA 2018 poster](https://qibawiki.rsna.org:443/images/d/d1/LUNG-DENSITY-Poster_QIBA_Kiosk_RSNA2018.pdf)
- A comparison of eight software tools on COPDGene data found each tool deterministic within itself but different across tools. Recommendation: use the same software (and version) for serial studies. — [PMC7944589](https://pmc.ncbi.nlm.nih.gov/articles/PMC7944589)
- Dose and breath-hold variation produced a Perc15 reproducibility coefficient of 32.8 HU. Median filtering plus volume adjustment cut it to 7.4 HU. — [RSNA ryct.2021200503](https://pubs.rsna.org/doi/full/10.1148/ryct.2021200503)
- Phantom calibration with a simplified physical model reduced instrumental CT density variability to under 1 HU across manufacturers (NIST). — [NIST](https://nist.gov/publications/standardizing-ct-lung-density-measure-across-scanner-manufacturers)
- I found no QIBA profile specific to ILD or fibrosis. Only the lung density (emphysema) profile and related work turned up. — [QIBA profile draft](https://qibawiki.rsna.org:443/images/b/b8/QIBA_CT_Lung_Density_Profile_090420-marked.pdf)

**Inter-observer agreement (why reader-study tooling and quantitative support matter)**
- 112 observers rating 150 fibrotic ILD CTs: agreement on ATS/ERS/JRS/ALAT UIP categories was moderate (κ about 0.48–0.52) and did not improve with experience. — [Thorax 2015/2016](https://thorax.bmj.com/content/thoraxjnl/early/2015/11/19/thoraxjnl-2015-207252.full.pdf)
- Fleischner 2018 UIP categories, 5 readers, 44 biopsied patients:
  - UIP pattern: κ 0.59–0.61
  - binary score: κ 0.77–0.79
  - honeycombing: almost perfect
  - at least one shared diagnosis: only 36.4% of cases
  - diagnostic confidence: κ 0.19–0.21

  Source: [PMC8993175](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8993175/)
- Pattern-level κ ranged from 0.28 (intralobular lines) to 0.85 (tree-in-bud). UIP κ was 0.58 under the 2011 criteria and 0.69 under the 2018 criteria. — [Respir Res 2021 s12931-021-01670-7](https://link.springer.com/10.1186/s12931-021-01670-7)

**Regulatory and clinical-trial use**
- FDA "Clinical Trial Imaging Endpoint Process Standards" guidance:
  - recommends an imaging charter, with appendices on pre-imaging charter content and on monitoring plans and charter modifications
  - recommends blinded independent central review where site reads vary and measurements drive eligibility, safety or efficacy
  - is non-binding

  Source: [FDA guidance (HHS copy)](https://www.hhs.gov/guidance/sites/default/files/hhs-guidance-documents/FDA/Clinical-Trial-Imaging-Endpoint-Process-Standards-Guidance-for-Industry.pdf)
- Imaging core labs typically run validated systems that conform to 21 CFR Part 11, with time-stamped audit trails. This is industry, not regulatory, text. — [Applied Clinical Trials](https://www.appliedclinicaltrialsonline.com/view/imaging-sites-and-clinical-trial-harmony-0); [NAMSA](https://namsa.com/resources/blog/imaging-core-labs-medical-device-trials/)
- No available qCT method has completed FDA biomarker qualification. FVC remains the accepted surrogate primary endpoint but is prone to missing data. A 2026 commentary says qualification pathways and multi-study track records are needed before qCT can be a primary or co-primary endpoint. — [PMC6218992](https://pmc.ncbi.nlm.nih.gov/articles/PMC6218992); [Clinical Leader, Oct 2026](https://www.clinicalleader.com/doc/new-imaging-approach-could-improve-ipf-trial-design-0001)
- A phase II trial of BMS-986020 (an LPA1 antagonist) used machine-learning quantitative HRCT as a secondary efficacy endpoint over 26 weeks, showing that qCT is usable in a double-blind RCT. The URL mapping is from the search-result set; verify before citing. — [PMC8013716](https://pmc.ncbi.nlm.nih.gov/articles/PMC8013716); [Jacob QCT AJRCCM eprint](https://discovery.ucl.ac.uk/id/eprint/10054647/1/Jacob_QCT%20AJRCCM%20(002).pdf)

**Reporting and interoperability standards**
- DICOM SEG objects carry rasterised segmentations, and DICOM SR TID 1500 (Measurement Report) carries measurements derived from them, from volume to texture features. The open-source dcmqi library converts research formats into these. — [Herz et al. 2017 (dcmqi)](https://labs.cs.queensu.ca/perklab/wp-content/uploads/sites/3/2024/02/Herz2017_1.pdf); [DICOM PS3.21](https://dicom.nema.org/medical/dicom/current/output/html/part21.html)
- The HL7 FHIR DICOM-SR implementation guide covers only the TID 1500 tree. This matters for EHR integration. — [HL7 FHIR DICOM SR IG](https://hl7.org/fhir/uv/dicom-sr/2024Sep/background.html)
- Practical gap (DICOM forum, 2025): viewers can display SR, but acting on it requires TID 1500 semantics, and SR may not reference the source image or segmentation. — [DICOM forum thread](https://groups.google.com/g/dicomforum/c/vjOqgipgENo)

### Inferences
- **Required trial and multicentre features.** All of these follow from the findings above:
  - an acquisition-parameter gate or QC report: kernel, slice thickness and spacing, dose, contrast, series type (inspiratory, expiratory, prone), and a lung-volume or inspiratory-effort check
  - kernel and thickness harmonisation, or at least flagging serial pairs whose parameters do not match
  - lock-down of software and model version per study
  - blinded, randomised reader sessions with per-reader storage and κ/ICC computation
  - adjudication workflow
  - audit trail recording user, time, action and model version on every edit
  - de-identification
  - export as DICOM SEG + SR TID 1500, plus CSV/FHIR
- **Clinical-use requirements.** Volume adjustment for inspiratory effort, as in QIBA, is likely also needed for ILD volume and extent metrics. Serial comparison should warn when kernel or thickness differs between timepoints.
- **Prone and expiratory series** need handling. Dependent-density discrimination uses prone images, and air-trapping quantification uses expiratory images, which HP and CTD workups need.

### Gaps
- No ILD-specific QIBA profile or published conformance claim for fibrosis extent was found.
- There is no FDA qualification decision document for any ILD qCT biomarker. FDA's Biomarker Qualification Program records were not checked directly.
- Specific requirements for anonymisation in ILD qCT studies were not found beyond general practice.
- Reproducibility coefficients for ILD pattern volumes (as opposed to emphysema density) were not found.

## Q3. What is commonly missing in research tools vs clinical needs?

### Takeaway
Research qCT tools are mostly validated retrospectively, in single cohorts, on one vendor or tool. They output pattern percentages but often lack the following:
- explicit mapping to guideline categories (PPF radiological criteria, UIP categories, ILA zones and subcategories)
- validated tool-independent change thresholds
- robustness to acquisition and reconstruction variability
- normative and z-score context
- standards-based reporting that can be integrated with PACS (SR TID 1500)
- regulated workflow features (audit, reader studies, version lock)

### Cited Findings
- None of the available qCT methods for IPF had completed regulatory biomarker qualification. — [PMC6218992](https://pmc.ncbi.nlm.nih.gov/articles/PMC6218992)
- Change thresholds are tool- and cohort-specific. Jacob et al. state that further work is needed to set optimal thresholds for clinical practice, and Wang et al. used a data-driven threshold rather than an MCID. — [ERJ 54:1802341](https://publications.ersnet.org/content/erj/54/3/1802341); [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- qCT progression and radiologist-reported progression agree poorly (κ=0.20). Without side-by-side visual evidence, clinicians cannot reconcile the two. — [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- Wang et al. note that "GGO" output may partly capture fibrotic features, so labels may not match their intended meaning. This is a semantic-validity problem in pattern classifiers. — [PMC12378963](https://pmc.ncbi.nlm.nih.gov/articles/PMC12378963/)
- Different software tools give different density values. Within-tool determinism does not mean cross-tool agreement. — [PMC7944589](https://pmc.ncbi.nlm.nih.gov/articles/PMC7944589)
- The effect of slice thickness on threshold-based ILD quantification "remains underexplored". — [PMC12367816](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12367816/)
- Normative HAA reference values exist, but the model explains little variance (R² 0.139). No equivalent norms were found for pattern-specific ILD extent. — [PMC8176866](https://pmc.ncbi.nlm.nih.gov/articles/PMC8176866)
- Evidence for qCT prognostication is mostly from reviews and small retrospective studies. The value of VRS should be treated as promising rather than settled. — [PMC7700631](https://pmc.ncbi.nlm.nih.gov/articles/PMC7700631/); [ERR 2025 systematic review](https://publications.ersnet.org/content/errev/34/176/240194)
- SR interoperability is imperfect in practice: displaying SR is not the same as acting on it semantically, and source references are often missing. — [DICOM forum thread](https://groups.google.com/g/dicomforum/c/vjOqgipgENo)

### Inferences
These are capability gaps that a semi-automatic segmentation and annotation tool could target. Each item draws on the findings above:
1. Output checklists for the PPF radiological criteria and for Fleischner ILA zone percentages and subcategories, not just raw pattern percentages.
2. Serial-scan registration and a delta report with configurable thresholds and confidence or measurement-error bands.
3. An acquisition-metadata QC panel, with warnings on kernel or thickness mismatch.
4. A subpleural/central and zonal/lobar distribution summary.
5. A quantitative traction bronchiectasis or airway measure, which is a strong prognostic feature that many pattern classifiers miss.
6. HAA % and z-score against the MESA reference.
7. DICOM SEG + SR TID 1500 export.
8. Reader-study mode with κ/ICC.
9. An audit log with model-version provenance.

Human-in-the-loop editing, with provenance, addresses the semantic-validity concern (GGO vs fine fibrosis) and the low visual–quantitative agreement.

### Gaps
- No systematic survey of clinician-stated feature requirements was found; the needs above are inferred from guidelines and outcome studies.
- No cost-effectiveness or workflow-time evidence for qCT in clinical ILD practice was retrieved.
- The unicatt review "Towards the adoption of quantitative CT in the management of ILD", which likely discusses adoption barriers, returned 403 and could not be read. — [unicatt PDF](https://publicatt.unicatt.it/bitstream/10807/324281/1/Towards%20the%20adoption%20of%20quantitative%20computed%20tomography%20in%20the%20management%20of%20interstitial%20lung%20disease.pdf)
