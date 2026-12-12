// Features other lung CT tools have that we don't.
// Compile: typst compile "Lung CT software feature gaps.typ"

#set page(paper: "a4", margin: (x: 2.2cm, y: 2cm), numbering: "1")
#set text(font: "IBM Plex Sans", size: 10pt)
#set par(justify: false, leading: 0.75em, spacing: 1.1em)
#set list(spacing: 0.6em, indent: 0pt, body-indent: 0.5em)
#show heading.where(level: 1): it => block(above: 2em, below: 1em, text(size: 14pt, it))

#let grey = luma(110)

// Screenshots from other tools: feature number -> (image path, caption).
// Filled in from images/ ; a feature without an entry shows no picture.
#let shots = (
  "1": ("images/01_per_lobe.png", 85%, [Imbio Lung Texture Analysis: volume and % of each pattern per lung and per upper/middle/lower region (red = abnormal). Our per-lobe table could follow this layout. Source: imbio.com sample report.]),
  "2": ("images/02_density.png", 70%, [Imbio Lung Density Analysis: low-density (emphysema) map, HU histogram with the 15th percentile, and per-lobe tables. Source: imbio.com sample report.]),
  "3": ("images/03_report.png", 36%, [Imbio Lung Texture Analysis one-page report: header with patient and scan details, 3D rendering, peripheral vs. central charts, summary table. Source: imbio.com sample report.]),
  "4": ("images/04_threshold_brush.jpg", 60%, [3D Slicer: picking an intensity range (threshold + local histogram). With "use for masking", the paint brush then only paints inside this range. Source: discourse.slicer.org.]),
  "5": ("images/05_subpleural_rind.png", 75%, [Imbio: pattern % shown separately for the peripheral "rind" and the central "core" of each lung region. Source: imbio.com sample report.]),
  "6": ("images/06_dicom_seg.png", 85%, [OHIF viewer displaying a DICOM SEG file (brain MRI example) with its segment list. Our exported lung masks would open the same way. Source: github.com/OHIF/Viewers, MIT.]),
  "7": ("images/07_islands.jpg", 75%, [3D Slicer Islands tool: keep largest, remove small islands (minimum size), split into separate segments. Source: discourse.slicer.org.]),
  "8": ("images/08_input_check.png", 65%, [Imbio IQ-UIP "Input Check Report": each scan requirement with its value and a pass / warning / fail mark. Source: Imbio IQ-UIP user manual, p. 15.]),
  "9": ("images/09_longitudinal.jpg", 85%, [Fujifilm FS-AI694: prior (A) and current (B) scans side by side with pattern overlays, and bar charts comparing healthy-lung volume per lung and per lobe. Source: fujifilm.com press release (Japanese).]),
  "10": ("images/10_vessels.png", 40%, [TotalSegmentator `lung_vessels`: lung vessels (red) and airways (green). Source: github.com/wasserth/TotalSegmentator, Apache-2.0.]),
  "11": ("images/11_lung_zones.jpg", 85%, [Coreline AVIEW ILA: abnormality % for six lung zones, a zone diagram flagging zones at or above 5 %, and overlays. Source: corelinesoft.com.]),
  "12": ("images/12_segment_comparison.png", 45%, [SlicerRT Segment Comparison: Dice coefficient, true/false positive %, and Hausdorff distances between two segmentations. Source: SlicerRT docs, BSD.]),
)

#let label(t) = text(size: 8.5pt, weight: "semibold", fill: grey, upper(t))

// One feature section.
#let card(n, name, effort, what, today, example, why, others, should) = {
  pagebreak(weak: true)
  let phase = if n <= 8 [Quick win] else [Build later]
  text(size: 9pt, fill: grey)[Feature #n of 12 · #phase · Effort: #effort]
  v(0.1em)
  text(size: 17pt, weight: "bold")[#name]
  v(0.8em)
  block(width: 100%)[
  #grid(columns: (9em, 1fr), row-gutter: 1em, column-gutter: 0.8em,
    label[What it is], what,
    label[Today], today,
    label[Example], emph(example),
    label[Why it matters], why,
    label[In other tools], others,
    label[Ours should have], should,
  )
  #let key = str(n)
  #if key in shots {
    let (path, w, cap) = shots.at(key)
    v(0.8em)
    align(center, block(width: w, breakable: false)[
      #image(path, width: 100%)
      #v(-0.2em)
      #align(left, text(size: 8pt, fill: grey, cap))
    ])
  }
  ]
}

#text(size: 20pt, weight: "bold")[Missing features: what to build next]
#v(0.2em)
#text(size: 9pt, fill: luma(90))[ILD-SemiSegTool vs. other lung CT software · Dec 2026 · every item checked against the current app]

Our segmentation and editing are already better than the commercial tools. What we're missing is mostly *what you do with the masks afterwards*: numbers, reports, comparisons and export.

*How to read:* each feature says what it is, what our app does today, an example (numbers are made up), why it matters, what other tools offer, and what ours should include. Screenshots show how other tools do it. *Effort:* S = a few days, M = 1–3 weeks.

= At a glance

#table(columns: (auto, 1.1fr, 1.6fr, auto), stroke: none, inset: (x: 6pt, y: 6pt),
  fill: (x, y) => if calc.odd(y) { luma(245) },
  text(weight: "bold")[\#], text(weight: "bold")[Feature], text(weight: "bold")[What you get], text(weight: "bold")[Effort],
  [1], [Per-lobe statistics], [Volume and % of each pattern for each of the 5 lobes], [S],
  [2], [Lung density numbers], [Emphysema %, mean lung density, dense-lung % from the CT itself], [S],
  [3], [PDF / CSV report], [One-click report to share or use in a study], [S],
  [4], [Smart brush (HU range)], [Brush paints only air, or only tissue, under the circle], [S],
  [5], [Subpleural depth setting], [Choose 5–25 mm for the "peripheral" band], [S],
  [6], [DICOM SEG export], [Open our masks in other viewers or a hospital PACS], [S],
  [7], [Remove small islands], [Delete tiny specks of a label in one click], [S],
  [8], [Scan-quality warning], [Warn about thick slices or a soft kernel before ILD analysis], [S],
  [9], [Compare with an earlier scan], [See how each pattern changed; flag progression], [M],
  [10], [Vessel segmentation], [Vessels as their own label, not counted as reticulation], [M],
  [11], [Better lung zones], [Upper/lower zones based on anatomy, not equal thirds], [S–M],
  [12], [Compare two readers], [Agreement score between two people's annotations], [M],
)

Features 1–8 are quick wins. 9–12 are bigger and come after. Each feature has its own page next, with a screenshot of how another tool does it.


#card(1, [Per-lobe statistics], [S],
  [For each of the 5 lobes: its volume and the % covered by each ILD pattern.],
  [Regional stats splits each lung into equal top/middle/bottom thirds of its height, not into lobes. The lobe model is only used for Fissure Analysis and the 3D view.],
  [Right lower lobe: 1.1 L · reticulation 18 % · honeycombing 6 % · GGO 4 %],
  [Doctors think and report in lobes, and lobe shrinkage is a sign of progression in the guidelines.],
  [*Fujifilm FS-AI694:* volume and % of each of 6 classes per lobe (RUL, RML, RLL, LUL, LLL), shown as tables and graphs. *AVIEW:* per-lobe results with automatic charts. *Imbio:* lobe overlay plus % affected.],
  [
    - Table: one row per lobe, with volume (mL), % of total lung, and % of each pattern.
    - Left vs. right lung totals.
    - A small stacked bar per lobe (same colours as the overlay).
    - Uses the latest saved lobe + ILD saves, like regional stats does now.
  ])

#card(2, [Lung density numbers], [S],
  [Numbers computed from the CT brightness (HU = Hounsfield units: air ≈ −1000, tissue ≈ 0) inside the lung, without needing any pattern labels.],
  [None. Regional stats only counts labelled voxels and never looks at the CT values.],
  [Mean lung density −790 HU · emphysema (below −950 HU) 3 % · dense lung (−600 to −250 HU) 12 %, where healthy people have ≈ 4 %],
  [Objective numbers that need no annotation. Fibrosis often comes with emphysema, and we can't measure emphysema at all.],
  [*Siemens, Philips, GE, Fujifilm, AVIEW:* emphysema % (LAA-950), mean lung density, 15th percentile. *YACTA:* the same with proposed normal ranges. *Research (MESA):* healthy reference values for the "dense lung" % (median 4.3 %).],
  [
    - Mean lung density, emphysema % (below −950 HU), 15th percentile HU, dense-lung % (−600 to −250 HU).
    - For the whole lung, each lung, each lobe and each region.
    - A HU histogram of the lung.
    - Dense-lung % shown next to the healthy reference.
  ])

#card(3, [PDF / CSV report], [S],
  [One click produces a file with the results of the current scan.],
  [Result tables are only visible on screen (and stored inside a save). Download gives the mask file (.nrrd) only.],
  [Click _Export_ → a 1–2 page PDF to attach to a patient file, or a CSV that opens in Excel for a study.],
  [Results currently can't leave the app except by screenshot or copying numbers by hand.],
  [*Imbio LTA:* "physician summary report" (PDF, also HL7/DICOM). *Imbio IQ-UIP:* scan details in the header, and a separate report when the input check fails. *e-Lung:* CSV, Excel, PDF. *Thirona LungQ:* HTML, PDF, JSON. *Fujifilm:* tables and trend graphs. *AVIEW:* structured report with automatic charts.],
  [
    - *Header:* patient/study ID, scan date, scan settings (kernel, slice thickness, contrast), and any quality warnings.
    - *Summary:* total lung volume, total fibrosis % (reticulation + honeycombing), % of each pattern.
    - *Distribution:* per-lobe table, 12-region table, and one-line verdicts (e.g. "lower-zone, peripheral predominant").
    - *Density numbers* (feature 2) and *airway/fissure results* if those were run.
    - *Images:* 3 axial slices (upper/middle/lower) and 1 coronal slice with the colour overlay, plus a 3D view.
    - *Change since last scan* once feature 9 exists.
    - *Provenance:* models used, save name, who edited it, whether manual edits were made, and the date.
    - A "research use only" note.
    - *CSV/JSON:* the same numbers, one row per region/lobe, for statistics.
  ])

#card(4, [Brush with HU range ("smart brush")], [S],
  [An option on our existing brush, not a new tool. You set an HU range, and the brush paints only the voxels inside that range; everything else under the circle is skipped.],
  [The brush paints every voxel under the circle. Cornerstone's threshold brushes are set up in the code but not connected to the UI.],
  [Set −1000 to −700 HU and sweep a large brush over honeycombing: only the air cysts get labelled, not their walls or the vessels between them.],
  [Much faster and more precise manual correction of patchy patterns.],
  [*3D Slicer:* "editable intensity range" mask on every paint tool, plus "only inside another segment". *XNAT:* "smart CT" brush.],
  [
    - A toggle and a range slider next to the brush size.
    - Presets per class (e.g. "air/cysts", "ground-glass", "dense"), with values tuned on our data.
    - Works for the eraser too.
    - Optional "paint only inside the lung" mask.
  ])

#card(5, [Subpleural depth setting], [S],
  [Let the user choose how deep the "peripheral" (under-the-lung-surface) band is.],
  [Fixed at 20 mm. The server already accepts other values; the panel just never sends one.],
  [Change "peripheral = 20 mm" to 10 mm → the peripheral/central numbers recalculate.],
  [Guidelines describe ILD as "subpleural", and different studies use different depths.],
  [*e-Lung:* user-defined depth of 5–25 mm in 5 mm steps. *VIDA:* "Subpleura View" of the layer just under the pleura.],
  [
    - A dropdown (5, 10, 15, 20, 25 mm) in the Regional Stats tab.
    - The chosen depth printed in the results and the report.
  ])

#card(6, [DICOM SEG export], [S],
  [Save our masks in DICOM SEG, the standard hospital format for segmentations.],
  [Saves are in our own format; download is .nrrd. OHIF's built-in SEG export exists, but its panel isn't shown in our mode.],
  [Click _Export SEG_ → a .dcm file that opens in 3D Slicer or a hospital PACS with the same coloured labels.],
  [Other viewers, hospitals and collaborators can use our results directly.],
  [*TotalSegmentator:* `--output_type dicom_seg`. *Kaapana:* nnU-Net results stored as DICOM SEG. *Siemens:* results as DICOM SR (numbers).],
  [
    - One segment per class, with its name and colour.
    - Linked to the original CT series.
    - Two choices: download the file, or store it in the user's Orthanc so it appears in the study list.
    - Works for the current segmentation or any saved version.
  ])

#card(7, [Remove small islands], [S],
  [One click deletes tiny, disconnected bits of a label.],
  [Not available; specks have to be erased by hand.],
  [After a SAM2 run, 40 tiny GGO specks scattered in the lung disappear in one click.],
  [Specks are noise that slightly inflate the stats and take time to clean.],
  [*3D Slicer:* Islands tool (keep largest, remove small, split into separate pieces), plus grow/shrink, fill holes and smoothing.],
  [
    - "Remove pieces smaller than _N_ mm³" for one class or all classes.
    - Shows how many pieces will be removed before applying.
    - One undo step.
    - Later: fill holes and smoothing.
  ])

#card(8, [Scan-quality warning for ILD], [S],
  [Warn when a scan isn't suitable for ILD analysis.],
  [*Already exists in Fissure Analysis* (kernel and slice thickness). Not shown when running ILD segmentation or regional stats.],
  [⚠ "Kernel B30f is a soft kernel, not a lung kernel. ILD percentages may be unreliable."],
  [The same patient gives different ILD % on different scan settings; users should know before trusting the numbers.],
  [*Imbio IQ-UIP:* scan details in the report header, and an "input check failure" report. *e-Lung:* checks scan protocol compatibility. *Literature:* a check of kernel, slice thickness, contrast, series type (inspiration/expiration/prone) and breath-hold.],
  [
    - Reuse the Fissure Analysis checks before ILD runs and in Regional Stats.
    - Add checks for contrast, and for expiratory or prone series (from DICOM tags).
    - Flag an unusually small lung volume, which suggests a poor breath-hold.
    - For NIfTI uploads (no tags): ask the user once.
    - Warnings are also printed in the report.
  ])


#card(9, [Compare with an earlier scan], [M],
  [Pick two scans of the same patient and see how each pattern and region changed.],
  [None. Each scan is analysed alone. NIfTI uploads have no real scan date, so the user must pick the pair and enter the dates.],
  [2024 → 2025: reticulation 12 % → 17 % (+5 %), mostly in the lower zones → marked "progression" (more than 3 %).],
  [The most useful clinical feature: progression of fibrosis is defined by change between scans.],
  [*Fujifilm:* prior and current side by side, trend graphs per class or per region. *e-Lung:* groups a patient's scans automatically, computes differences, shows several scans at once; uses a 3 % increase as the meaningful change. *VIDA:* ≈ 3.4 % change considered clinically important.],
  [
    - A "Compare" picker: choose the earlier scan and its saved result.
    - Table: before / after / change for each pattern, lobe and region.
    - Flag fibrosis increases of 3 % or more, plus lung volume loss.
    - A trend graph when 3 or more scans exist.
    - Side-by-side viewports with synced scrolling.
    - A warning if the two scans have different settings (links to feature 8).
  ])

#card(10, [Vessel segmentation], [M],
  [A model that labels the lung blood vessels as their own class.],
  [None.],
  [Vessels shown in their own colour; reticulation drops from 15 % to 12 % once vessels are no longer counted as reticulation.],
  [Vessels look like reticulation and inflate it. Vessel volume also predicts outcome in IPF.],
  [*CALIPER / Imbio:* vessel-related structures (VRS) as % of lung, kept out of the pattern classes. *e-Lung:* score combining reticulation and peripheral vessels. *LungQ:* vessel morphology. *Open:* TotalSegmentator `lung_vessels` (reported to struggle on severely abnormal lungs).],
  [
    - Vessel volume as % of lung (VRS), per lobe and region.
    - Vessel voxels excluded from the ILD percentages.
    - First test TotalSegmentator on our fibrotic cases before adopting it.
  ])

#card(11, [Better lung zones], [S–M],
  [Define upper/middle/lower zones and "peripheral" from anatomy instead of simple geometry.],
  [Zones are equal thirds of lung height, and "peripheral" also includes the lung surface next to the heart.],
  ["Lower zone" follows the lobes/anatomy, so "lower-zone predominant" means what radiologists mean by it.],
  [Our numbers would then match the wording radiologists and guidelines use (e.g. ILA: more than 5 % of a lung zone).],
  [*AVIEW Lung Texture (research):* ILA analysis by lung zone.],
  [
    - Zones from anatomy: lobes or landmarks; agree the exact definition with the radiologists.
    - "Peripheral" measured from the outer (rib-side) lung surface only.
    - Keep the current split as an option, so old results stay comparable.
  ])

#card(12, [Compare two readers], [M],
  [Compare two people's annotations of the same scan and show how much they agree (Dice: 1 = identical, 0 = no overlap).],
  [None. Saves can be merged, not compared, and each user only sees their own data, so this needs an admin view.],
  [Case 7, reader A vs. B: honeycombing Dice 0.82, GGO Dice 0.45 → GGO needs a consensus review.],
  [Needed for research studies; radiologists often disagree on ILD patterns.],
  [*Labelling platforms (V7, Encord):* consensus and reviewer workflows. *3D Slicer:* segment comparison (Dice, distance).],
  [
    - An admin picks two saves of the same scan.
    - Dice and volume difference per class.
    - An overlay that colours where the two readers disagree.
    - Optional "blinded" mode: readers don't see the AI result or each other's work.
    - Results exported as CSV.
  ])

#pagebreak()
= Not now
- *Slice interpolation* (draw slices 10 and 20, the tool fills 11–19): SAM2 already fills slices, and it needs a library upgrade.
- *Accept/reject AI preview* and *live stats panel*: undo and regional stats already cover these.
- *DICOM SR / sending to PACS*: only needed for clinical deployment.
- *Nodule detection, UIP score, airway wall metrics*: a different use case, or not useful for ILD.

= What we already do better
- You can *edit the ILD pattern labels* and recompute the stats. No commercial tool allows this (LungQ: "user cannot manually edit segmentation"; e-Lung: lung outline only).
- An *open ILD model*, plus *fissure completeness* with scan checks, *SAM2 prompts* and *multi-user*, all in one web app.

#v(0.5em)
#text(size: 8pt, fill: luma(110))[Sources: `research_notes/Lung CT software feature gaps/`]
