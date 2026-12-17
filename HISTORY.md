# HISTORY.md - project state and work log

Read this first when starting on the project. Add an entry to the log at the
bottom after each piece of work: newest first, with the date and the files.
Keep the "Open items" list current.

## What this is

ILD SemiSeg Tool: a web tool for semi-automatic segmentation and quantitative
reporting of interstitial lung disease (ILD) on chest CT. It has three parts:

- **viewer/**: an OHIF v3 viewer. Almost all the custom code lives in the
  `monai-label` extension, `viewer/extensions/monai-label/src/components/`.
- **backend/**: a MONAI Label app, plus custom endpoints in
  `backend/lib/user_context.py`. The models are configured in
  `backend/lib/configs/` and `backend/lib/infers/`. The weights are in
  `backend/model/` and are not in git.
- **docker/**: the deployment, managed by `docker/manage.sh`. It runs a gateway
  (Caddy: login, the built viewer and the proxy), the AI container and one
  Orthanc per user. All settings are in `docker/.env`. `ENGINE` there says
  docker or podman.

Models: `nnunet_lung`, `nnunet_ild`, `sam2_ild`, `nnunet_lobes`, `nnunet_airways`.

## Running and developing

| What | How |
|---|---|
| Start / stop everything | `cd docker && ./manage.sh up` / `down` |
| Viewer dev server (live reload) | `./manage.sh dev`; runs on port `DEV_PORT` (3300) in front of the running gateway. Container `ild-semiseg-viewer-dev`; check `docker logs` for "compiled". |
| Ship viewer changes to the real site | `./manage.sh build gateway && ./manage.sh up` |
| Backend code changes | `backend/lib` is bind-mounted, but the server does **not** hot-reload. Run `./manage.sh restart monailabel` (container `ild-semiseg-monailabel-1`). A restart interrupts any AI run in progress. |
| `docker/gateway/app-config.js` changed | Restart the gateway, because the file is a single-file bind mount. The dev server uses its own copy, `viewer/platform/app/public/config/ild-dev.js`. |
| Type-check the extension | Node is not on PATH: `export PATH=$HOME/.nvm/versions/node/v20.20.2/bin:$PATH`. Plain `tsc` on the whole repo is noisy. Check only for **new** errors: about 8 pre-existing ones are in MonaiLabelPanel.tsx (`@ohif/ui` resolution and similar). |

## Conventions and gotchas

- Commits carry **no** `Co-Authored-By: Claude` trailer. The user commits
  themselves; don't commit unless asked.
- **Segment indices are dynamic.** A saved label's voxel values do not match a
  model config's `labels` dict. Always map them through the save's
  `info["classes"]`; see `_class_index_map` in `backend/lib/regional_stats.py`.
- The viewer keeps **one shared labelmap** for all models. `updateView` /
  `mergeResult` without override replaces the whole labelmap, so each model's
  result is its own save.
- Saves are server-side files per user and scan: `save_label`, `list_labels`,
  `download_label_rle`, `remove_label`. Each save's info holds `model`,
  `classes`, `saved_at`, `results` (the result tables of the Fissure Analysis
  and Airway Split tabs) and `edited_by_hand`.
- **Report** (`backend/lib/ild_report/`):
  - It is built from the user's newest **saved** segmentations: lung, ILD and
    lobes are required, airways are optional. Fissures and airway measures come
    from the newest save that holds `results.fissures` / `results.airwaysplit`.
  - `compute.py` computes the numbers and figures into `data.json`,
    `template.typ` (Typst) makes the PDF, and `report_csv.py` makes the CSV.
  - Results are cached in `/tmp/ild_report_cache` in the container. The cache
    key includes the saves and the modification times of these code files.
  - After each save, `prebuild_later` pre-builds the report, with a 6 s debounce.
- Blank or grey CT slices on Firefox and tablets: the WebGL fixes are in
  `docker/gateway/app-config.js`. The vtk.js half-float path is broken; don't
  use it.

## Main viewer files

- `MonaiLabelPanel.tsx`: the right-side panel (a class component). It holds:
  - the sections (tabs) and the save, load and merge logic;
  - the automated pipeline: `PIPELINE_STEPS`, `runPipeline`, `stopPipeline`,
    `pumpPipeline`, `runPipelineStep`, `runAnalysisStep`;
  - the new-scan detection (`checkNewScan`), which opens the Report section;
  - `loadSave`.
- `actions/*.tsx`: one file per section, each a forwardRef with
  `useImperativeHandle`:
  - AutoSegmentation, SemiSegmentation (annotation tools);
  - RegionalStats, LungDensity, FissureAnalysis, AirwaySplit;
  - BrushHuRange, Report.
- `LoadSegmentationDialog.tsx`: the saves list, with multi-select, Load
  together (merge), download and delete, plus the DICOM SEG list.
- `backend/lib/run_queue.py`: runs AI jobs on the server one at a time.
  `MonaiLabelClient.infer(..., signal)`: aborting the signal calls
  `POST /run-cancel/<run_id>`.

## Feature timeline (from git)

1. **Start:** initial version, login with multiple users, data backup and
   restore, Podman support.
2. **Segmentation models:** merging saved segmentations, the lobes model,
   airway classes and airway split, the fissure analysis metrics and the 3D view.
3. **Viewer fixes:** Firefox/tablet blank slices, tablet annotation (pen),
   HTTPS, the resizable sidebar, NIfTI import, user registration, per-user logs.
4. **Removed and added:** preprocessing and active learning were removed; the
   notification status bar and stopping a running AI job were added.
5. **Analysis:** density plus HU-limited brush, subpleural depth setting,
   DICOM SEG export.
6. **Report (`69f42d0`):** the PDF/CSV report section.
7. **Automated pipeline (`4640351`, `a792f4f`):** the pipeline in the Report
   section; fissure analysis and airway split are separate steps.

## Work log

### 2026-12-17

- **Automated pipeline, Report section** (MonaiLabelPanel.tsx, actions/Report.tsx, Report.css)
  - **Offer:** when a scan has no saves yet, the Report section opens and a
    notification offers the pipeline.
  - **Buttons:**
    - every row of the saves list has Run, or Stop while it runs or is queued;
    - the footer has Run all and Stop all;
    - each row also has Load, which shows that save in the viewer.
  - **Queue:** steps run one at a time, and each result is saved automatically.
    When the whole batch finishes with nothing stopped, the report opens.
  - **Steps:** lung → ILD → lobes → fissure analysis → airways → airway split.
    - Fissure analysis and airway split are their own steps
      (`runAnalysisStep`). Each loads the newest lobes or airways save, which
      may be a hand-corrected one, analyses it and re-saves it with the result
      in `results`.
    - If no source save exists, the step fails with "run Lobes first" (or
      "run Airways first").
  - **Changes made for the pipeline:**
    - `getActiveViewportInfo` is null-safe; it used to crash with "viewport is
      undefined".
    - `mergeResult` returns false when the labelmap isn't ready.
    - `loadSave` and `onImportSegmentationFile` return success.
- **Load Segmentation dialog** (LoadSegmentationDialog.tsx)
  - **Multi-select:** select all, Delete (N) with confirmation, and a
    `onDeleteMany` handler in the panel.
  - **Layout:** a compact table with a toolbar; Load together merges two or
    more saves; download and delete are icon buttons.
  - Not yet checked visually in a browser.
- **Report CSV** (backend/lib/ild_report/report_csv.py, new; compute.py; __init__.py)
  - **Before:** one long table, one row per region × measure.
  - **Now:** the CSV follows the PDF, 13 numbered sections in order, each a
    titled table with units in the headings. It carries more detail than the
    PDF:
    - all density measures and lobe × depth;
    - the 6 zones and the 12 regions;
    - all 17 fissure measures;
    - each trachea cross-section;
    - the impression's criteria, thresholds and limitations;
    - the saves used.
  - **Encoding:** UTF-8 with a byte-order mark (BOM) so Excel reads it.
  - Tested on cached data inside the container.
- Not committed: the CSV work (the user commits themselves).
- **Compact Report panel for small screens** (actions/Report.tsx, Report.css)
  - Rows stay on one line; a long name or date is cut off with "…".
  - Short labels: ILD, Fissures, Airway split. The model name is in the tooltip.
  - The optional rows sit under one small "Optional" divider instead of
    "(optional)" on each row.
  - Dates show the time if the save is from today, else the day; the full date
    is in the tooltip.
  - Shorter intro text. View report and CSV share one row.
  - No new type errors. Not yet checked in a browser.
- **All sections made compact like Report** (actions/*.tsx, *.css, ModelSelector)
  - The shared `.sectionIntro` class (SectionBits.css) replaces the inline
    `fontSize: smaller` paragraphs. Each intro is one short line.
  - One primary button style everywhere (`.airwaySplitButton`, now 30 px).
    Regional Stats uses it too ("Compute" / "Recompute").
  - Model picker (Auto-Segmentation, Annotation Tools): one row with the list
    and a small Run button, instead of a table with a "Models:" line and a
    pill button. The "Experience fully automated…" text is gone.
  - Smaller gaps throughout: tab padding 8/10 px, class rows, Needs chips,
    results boxes, HU-range box, peripheral band picker (32 px sketch).
  - Annotation Tools: a small "Class" title instead of "Class:" plus a rule.
  - Dev server compiles; no new type errors. Not checked visually.
- **Notification bar docked in the right panel** (platform/ui-next: TaskStatusBar.tsx,
  contextProviders/statusBarSlot.ts, components/SidePanel/SidePanel.tsx)
  - It was a floating box in the bottom-right corner that covered the end of
    the right panel. It's now a 24 px strip at the bottom of the right panel.
  - The open right panel gives an element at its bottom (`setStatusBarSlot`
    ref), and the bar renders into it with a portal. The panel content sits
    in a `flex-1 min-h-0` box above it, so it scrolls above the bar.
  - With no open right panel (study list, panel collapsed), the bar floats
    in the bottom-right corner as before.
  - Long texts are cut off with "…". The full text is in the tooltip and in
    the details, which pop up above the bar.
  - A first version as a full-width footer was undone: the user wants it in
    the right panel only.
- **Run all survives a page reload** (MonaiLabelPanel.tsx)
  - **Before:** a reload lost the queue. The old page's server run finished
    but its result went nowhere, so it was never saved.
  - **Now:** the queue (with the running step's run_id) is kept in
    sessionStorage under `ild-pipeline-queue`. After a reload,
    `resumePipeline`:
    1. stops the old run on the server;
    2. waits up to 2 min for the same scan to open;
    3. queues the unfinished steps again and says "Continuing after the page
       reload: …".
  - A saved queue older than 1 hour is ignored.
  - Bug fixed the same day: the first version read `pipelineSteps()` right
    after `setState({info})`, before React applied it. It saw no models,
    dropped the queue, and still cancelled the old run. It now waits until
    `pipelineSteps()` is non-empty and the scan is open.
  - Runs this page didn't start (another tab or device of the same user, or
    the page before a reload) now show in the matching Report row as "running
    elsewhere NN%" (state.serverRuns, from watchServerRuns). Their result
    goes to the page that started them.
  - The status bar's wording is now "started on another page or before a
    reload". A run that resumePipeline stopped ends as "Stopped", not
    "Finished".
  - If the scan doesn't open in time, a warning says to press Run all again.
- **Docker moved back to the SSD** (machine setup, not repo code)
  - The HDD is an SMR drive, which made Docker very slow. `/var/lib/docker` and
    `/var/lib/containerd` are on the SSD again; the fstab bind lines were
    removed.
  - Ollama models stay on the HDD in `/mnt/dockerdata/ollama-models`.
  - A weekly cron cleanup and a 20 GB build-cache limit (in daemon.json) keep
    the SSD from filling up.

## Open items

- **Restart the backend** (`./manage.sh restart monailabel`) so it serves the
  new CSV. Until then it uses the old compute.py.
- Check the compact Load Segmentation dialog in a browser, in particular that
  the Tailwind opacity classes such as `bg-white/5` render.
