/*
Copyright (c) MONAI Consortium
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at
    http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { Icon } from '@ohif/ui';
import './MonaiLabelPanel.css';
import AutoSegmentation from './actions/AutoSegmentation';
import SemiSegmentation from './actions/SemiSegmentation';
import RegionalStats from './actions/RegionalStats';
import LungDensity from './actions/LungDensity';
import Report from './actions/Report';
import AirwaySplit from './actions/AirwaySplit';
import FissureAnalysis, { FISSURE_CLASSES, LOBE_CLASSES } from './actions/FissureAnalysis';
import MonaiLabelClient from '../services/MonaiLabelClient';
import { hideNotification, getLabelColor, describeError, runStatusUpdater } from '../utils/GenericUtils';
import { Enums } from '@cornerstonejs/tools';
import { cache } from '@cornerstonejs/core';
import * as cornerstone from '@cornerstonejs/core';
import SegmentationReader from '../utils/SegmentationReader';
import { compressIfSupported, decodeLabelmap, encodeLabelmap, isRle } from '../utils/labelmapRle';
import { copyLabelmap, notifyModified, presentSegmentValues, removeSurfaceActors, sliceArrays, surfaceActorCount, writeLabelmap } from '../utils/labelmapAccess';
import annotationHistory from '../utils/AnnotationHistory';
import { currentSegmentsInfo } from '../utils/SegUtils';
import SettingsTable from './SettingsTable';
import * as cornerstoneTools from '@cornerstonejs/tools';
import optionsInputDialog from './OptionsInputDialog';
import saveSegmentationDialog from './SaveSegmentationDialog';
import loadSegmentationDialog, { SavedSegmentation, StudyDicomSeg } from './LoadSegmentationDialog';
import SurfaceOpacity from './SurfaceOpacity';
import exportDicomSegDialog from './ExportDicomSegDialog';
import { buildDicomSeg, dicomSegBlob } from '../utils/dicomSegExport';
import { readDicomSeg, matchSegmentsToClasses, decodeDicomSegToVolume, frameSlices } from '../utils/dicomSegImport';
import { DicomMetadataStore } from '@ohif/core';

// Feather-style "box" icon - the 3D opacity box.
const CubeIcon = () => (
  <svg viewBox="0 0 24 24" width="20px" height="20px" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
    <line x1="12" y1="22.08" x2="12" y2="12" />
  </svg>
);

// A file with an arrow leaving it - export as a DICOM file (unlike the
// Save / Load tray arrows next to it).
const ExportIcon = () => (
  <svg viewBox="0 0 24 24" width="20px" height="20px" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />
    <path d="M14 3v5h5" />
    <path d="M19 8v3" />
    <line x1="11" y1="16" x2="22" y2="16" />
    <polyline points="19 13 22 16 19 19" />
  </svg>
);

const SaveIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="20px"
    height="20px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
  </svg>
);

const LoadIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="20px"
    height="20px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 3v12" />
    <path d="m17 8-5-5-5 5" />
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
  </svg>
);


// The automated pipeline's steps (Report section), in run order. A model
// step runs that model and saves its result; an analysis step (fissures,
// airway split) loads the newest save of `model`, analyses it and saves it
// again with the analysis' results.
type PipelineStep = { key: string; label: string; model: string; analysis?: 'fissures' | 'airwaysplit' };
// sessionStorage key of the pipeline queue (see savePipeline).
const PIPELINE_STORE = 'ild-pipeline-queue';
const PIPELINE_STEPS: PipelineStep[] = [
  { key: 'lung', label: 'Lung', model: 'nnunet_lung' },
  { key: 'ild', label: 'ILD patterns', model: 'nnunet_ild' },
  { key: 'lobes', label: 'Lobes', model: 'nnunet_lobes' },
  { key: 'fissures', label: 'Fissure analysis', model: 'nnunet_lobes', analysis: 'fissures' },
  { key: 'airways', label: 'Airways', model: 'nnunet_airways' },
  { key: 'airwaysplit', label: 'Airway split', model: 'nnunet_airways', analysis: 'airwaysplit' },
];

export default class MonaiLabelPanel extends Component<any, any> {
  static propTypes = {
    commandsManager: PropTypes.any,
    servicesManager: PropTypes.any,
    extensionManager: PropTypes.any,
  };

  notification: any;
  settings;
  actions: {
    segmentation: any;
    semisegmentation: any;
    regionalstats: any;
    airwaysplit: any;
    fissures: any;
    density: any;
  };
  serverURI = 'http://127.0.0.1:8000';
  // Tracked purely for the Save Segmentation dialog's auto-filled "Model"
  // field - whichever model most recently produced a successful Run,
  // across any tab (see onModelUsed, called from AutoSegmentation/
  // SemiSegmentation in place of the old autosave-after-Run).
  lastUsedModel = '';

  constructor(props) {
    super(props);

    const { uiNotificationService } = props.servicesManager.services;
    this.notification = uiNotificationService;
    this.settings = React.createRef();
    this.actions = {
      segmentation: React.createRef(),
      semisegmentation: React.createRef(),
      regionalstats: React.createRef(),
      airwaysplit: React.createRef(),
      fissures: React.createRef(),
      density: React.createRef(),
      report: React.createRef(),
    };

    this.state = {
      info: { models: [], datasets: [] },
      action: 'segmentation', // the section open at start (AutoSegmentation's defaultChecked)
      options: {},
      busyActions: {},
      // Saves loaded together (Load dialog "Load selected together"):
      // {seriesUID, saves, top} - the panel then offers which one is on top.
      mergedLayers: null,
      // Each tab's calculated results (its table), by tab name - stored with
      // a saved segmentation and restored when that save is loaded.
      results: {},
      showOpacity: false, // the 3D opacity box (header cube icon)
      // Names of the classes with voxels in the segmentation now (null =
      // not checked yet) - the sections' class lists and "Needs" use it.
      presentClasses: null,
      // The automated pipeline (Report section): {seriesUID, steps: {key:
      // {state, detail}}} - see runPipeline.
      pipeline: { seriesUID: null, steps: {} },
      // Runs of this user's that this page didn't start (another tab, or the
      // page before a reload), by model: a short status for the Report rows.
      serverRuns: {},
    };
  }

  setResult = (tab: string, value: any) => {
    this.setState((prevState: any) => ({ results: { ...prevState.results, [tab]: value } }));
  };

  // The non-empty results, for a save.
  // Whether a loaded save was already edited by hand (carried into the next save).
  loadedEditedByHand = false;

  savedResults = () =>
    Object.fromEntries(Object.entries(this.state.results || {}).filter(([, v]) => v != null));

  onModelUsed = (model) => {
    this.lastUsedModel = model;
  };

  setBusy = (action, isBusy) => {
    // Any other action (Auto-Segmentation, Airway Split, Regional Stats, ...)
    // clears Semi-Segmentation's not-yet-run drawings when it starts, and
    // its pending brush edit is re-based once it's done.
    if (action !== 'semisegmentation') {
      const semi = this.actions['semisegmentation']?.current;
      if (isBusy) {
        semi?.onOtherActionStarted?.();
      } else {
        this.pendingViewUpdate.then(() => this.actions['semisegmentation']?.current?.onOtherActionFinished?.());
      }
    }
    this.setState((prevState) => ({
      busyActions: { ...prevState.busyActions, [action]: isBusy },
    }));
  };

  client = () => {
    const settings =
      this.settings && this.settings.current && this.settings.current.state
        ? this.settings.current.state
        : null;
    return new MonaiLabelClient(settings ? settings.url : this.serverURI);
  };

  segmentColor(label) {
    const color = getLabelColor(label);
    const rgbColor = [];
    for (const key in color) {
      rgbColor.push(color[key]);
    }
    rgbColor.push(255);
    return rgbColor;
  }

  getActiveViewportInfo = () => {
    const { viewportGridService, displaySetService } =
      this.props.servicesManager.services;
    const { viewports, activeViewportId } = viewportGridService.getState();
    const viewport = viewports.get(activeViewportId);
    // No active viewport yet (OHIF still building the layout, e.g. on page
    // load): both undefined - renders (Report's scan check) call this too.
    const uid = viewport?.displaySetInstanceUIDs?.[0];
    const displaySet = uid ? displaySetService.getDisplaySetByUID(uid) : undefined;

    // viewportId = viewport.viewportId
    // SeriesInstanceUID = displaySet.SeriesInstanceUID;
    // StudyInstanceUID = displaySet.StudyInstanceUID;
    // FrameOfReferenceUID = displaySet.instances[0].FrameOfReferenceUID;
    // displaySetInstanceUID = displaySet.displaySetInstanceUID;
    // numImageFrames = displaySet.numImageFrames;
    return { viewport, displaySet };
  };

  // quiet: the automatic connect when the panel opens (autoConnect) - no
  // "Connecting..." / error toasts; returns whether it connected.
  onInfo = async (serverURI, quiet = false) => {
    const nid = quiet
      ? null
      : this.notification.show({
          title: 'MONAI Label',
          message: 'Connecting to MONAI Label',
          type: 'info',
          duration: 2000,
        });

    this.serverURI = serverURI;
    const response = await this.client().info();

    if (nid) {
      hideNotification(nid, this.notification);
    }
    if (response.status !== 200) {
      console.error('Failed to connect to MONAI Label', response);
      if (!quiet) {
        this.notification.show({
          title: 'MONAI Label',
          message: `Failed to connect to MONAI Label: ${describeError(response)}`,
          type: 'error',
          duration: 8000,
        });
      }
      return false;
    }
    console.log(response.data);

    this.notification.show({
      title: 'MONAI Label',
      message: 'Connected to MONAI Label - Successful',
      type: 'success',
      duration: 2000,
    });
    this.watchServerRuns();

    const all_models = response.data.models;
    const all_model_names = Object.keys(all_models);
    const deepgrow_models = all_model_names.filter(
      (m) => all_models[m].type === 'deepgrow'
    );
    const deepedit_models = all_model_names.filter(
      (m) => all_models[m].type === 'deepedit'
    );
    const vista3d_models = all_model_names.filter(
      (m) => all_models[m].type === 'vista3d'
    );
    const segmentation_models = all_model_names.filter(
      (m) => all_models[m].type === 'segmentation'
    );
    const models = deepgrow_models
      .concat(deepedit_models)
      .concat(vista3d_models)
      .concat(segmentation_models);
    const all_labels = response.data.labels;

    const modelLabelToIdxMap = {};
    const modelIdxToLabelMap = {};
    const modelLabelNames = {};
    const modelLabelIndices = {};
    for (const model of models) {
      const labels = all_models[model]['labels'];
      modelLabelToIdxMap[model] = {};
      modelIdxToLabelMap[model] = {};
      if (Array.isArray(labels)) {
        for (let label_idx = 1; label_idx <= labels.length; label_idx++) {
          const label = labels[label_idx - 1];
          all_labels.push(label);
          modelLabelToIdxMap[model][label] = label_idx;
          modelIdxToLabelMap[model][label_idx] = label;
        }
      } else {
        for (const label of Object.keys(labels)) {
          const label_idx = labels[label];
          all_labels.push(label);
          modelLabelToIdxMap[model][label] = label_idx;
          modelIdxToLabelMap[model][label_idx] = label;
        }
      }
      modelLabelNames[model] = [
        ...Object.keys(modelLabelToIdxMap[model]),
      ].sort();
      modelLabelIndices[model] = [...Object.keys(modelIdxToLabelMap[model])]
        .sort()
        .map(Number);
    }

    // An airway model's result can be split into these two (Airway Split tab).
    if (all_labels.includes('airway')) {
      all_labels.push('trachea', 'bronchi');
    }
    // A lobe model's result can be analysed for fissures (Fissure Analysis tab).
    if (LOBE_CLASSES.every((name) => all_labels.includes(name))) {
      all_labels.push(...FISSURE_CLASSES);
    }
    const labelsOrdered = [...new Set(all_labels)].sort();
    const segmentations = [
      {
        segmentationId: '1',
        representation: {
          type: Enums.SegmentationRepresentations.Labelmap,
        },
        config: {
          label: 'Segmentations',
          segments: labelsOrdered.reduce((acc, label, index) => {
            acc[index + 1] = {
              segmentIndex: index + 1,
              label: label,
              active: index === 0, // First segment is active
              locked: false,
              color: this.segmentColor(label),
            };
            return acc;
          }, {}),
        },
      },
    ];

    const initialSegs = segmentations[0].config.segments;
    // The labelmap itself is NOT created here: OHIF builds it in one
    // synchronous block (a labelmap image per CT slice, a volume, GPU
    // textures for every viewport) that froze the page for seconds right
    // after connecting, while slices were still loading. It's created on
    // first use instead - see ensureSegmentation.
    this.segmentationsSpec = segmentations;

    const info = {
      models: models,
      labels: labelsOrdered,
      data: response.data,
      modelLabelToIdxMap: modelLabelToIdxMap,
      modelIdxToLabelMap: modelIdxToLabelMap,
      modelLabelNames: modelLabelNames,
      modelLabelIndices: modelLabelIndices,
      initialSegs: initialSegs,
    };

    console.log(info);
    this.setState({ info: info });
    this.setState({ isDataReady: true }); // Mark as ready
    this.setState({ options: {} });
    this.checkNewScanSoon();
    this.resumePipeline();
    return true;
  };

  // Connects as soon as the panel opens - no need to press the ↻ button. If
  // the AI server is still starting (the gateway answers 502 until its models
  // are loaded) it keeps trying quietly, and says so once if that takes long.
  private autoConnectTimer = null;
  private unmounted = false;

  autoConnect = async (attempt = 0) => {
    if (this.unmounted || this.state.isDataReady) {
      return;
    }
    const url = this.settings?.current?.state?.url || this.serverURI;
    if (await this.onInfo(url, true)) {
      return;
    }
    if (this.unmounted || this.state.isDataReady) {
      return;
    }
    if (attempt === 5) {
      this.notification.show({
        title: 'MONAI Label',
        message: 'The AI server is not reachable yet (it may still be starting) - retrying in the background.',
        type: 'warning',
        duration: 6000,
      });
    }
    if (attempt >= 60) {
      // ~10 minutes: give up; the ↻ button under Settings still works.
      this.notification.show({
        title: 'MONAI Label',
        message: 'Could not connect to the AI server. Press ↻ under Settings to try again.',
        type: 'error',
        duration: 10000,
      });
      return;
    }
    this.autoConnectTimer = setTimeout(() => this.autoConnect(attempt + 1), Math.min(2000 + attempt * 1000, 10000));
  };

  private segmentationsSpec = null;
  // The save(s) currently shown, for marking them in the Load dialog:
  // {seriesUID, tags} - cleared when something else is loaded from a file.
  private loadedSaves: { seriesUID: string; tags: string[] } | null = null;
  private segmentationCreation: Promise<void> | null = null;

  // Creates the segmentation labelmap the first time something needs it (an
  // AI result, loading a save, the brush) - not on connect, see onInfo. Safe
  // to call any number of times; concurrent callers share one creation.
  ensureSegmentation = async () => {
    const { segmentationService } = this.props.servicesManager.services;
    if (segmentationService.getSegmentation('1')) {
      await this.restoreSegmentationOnViewports(); // e.g. after the 3D layout
      await this.ensureLabelmapVolume();
      return;
    }
    if (!this.segmentationsSpec) {
      return;
    }
    if (!this.segmentationCreation) {
      const segmentations = this.segmentationsSpec;
      this.segmentationCreation = (async () => {
        this.knownFrameOfReference = null; // a new segmentation, maybe of another scan
        const nid = `segprep-${Date.now()}`;
        this.notification.show({ id: nid, title: 'MONAI Label', message: 'Preparing the segmentation layer...', type: 'loading' });
        await new Promise((resolve) => setTimeout(resolve, 50)); // let the toast paint first
        try {
          await this.props.commandsManager.runCommand('loadSegmentationsForViewport', { segmentations });
          // The labelmap VOLUME is built asynchronously after that command
          // returns (cornerstone converts the per-slice labelmap once the
          // representation reaches a volume viewport). Writing a result before
          // it exists would silently drop it, so wait for it.
          const deadline = Date.now() + 20000;
          while (!this.labelmapVolume() && Date.now() < deadline) {
            if (!this.has2DViewport()) {
              break; // only a 3D view: no one else will build it
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          await this.ensureLabelmapVolume();
          await this.restoreSegmentationOnViewports(); // e.g. the 3D view's surfaces
          const applyColors = () => {
            const { viewport } = this.getActiveViewportInfo();
            const segments = segmentations[0].config.segments;
            for (const key of Object.keys(segments)) {
              cornerstoneTools.segmentation.config.color.setSegmentIndexColor(
                viewport.viewportId,
                '1',
                segments[key].segmentIndex,
                segments[key].color
              );
            }
          };
          applyColors();
          this.segmentationFrameOfReference(); // remember its scan (see restoreSegmentationOnViewports)
          // Again shortly after, in case the representation was still settling
          // on the viewport (the old connect code waited a second for this).
          setTimeout(() => {
            try {
              applyColors();
            } catch (e) {
              console.warn('Could not set segment colors', e);
            }
          }, 500);
        } finally {
          this.notification.hide(nid);
        }
      })().finally(() => {
        this.segmentationCreation = null;
      });
    }
    return this.segmentationCreation;
  };

  // Airway Split tab: sends the airway voxels to the server, which splits
  // them into trachea and bronchi (backend lib/airway_split.py), and writes
  // the result over them - one undo step. Resolves to the server's summary,
  // or null on failure (reported here).
  splitAirways = async () => {
    const fail = (message) => {
      this.notification.show({ title: 'Airway Split', message, type: 'error', duration: 10000 });
      return null;
    };
    await this.ensureSegmentation();
    const volume = this.labelmapVolume();
    const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
    const index = (name) => info[name]?.segmentIndex;
    const [airway, trachea, bronchi] = [index('airway'), index('trachea'), index('bronchi')];
    if (!volume || !airway || !trachea || !bronchi) {
      return fail('The airway classes are not available - connect to a MONAI Label server with nnunet_airways.');
    }
    const data = copyLabelmap(volume);
    const mask = new Uint8Array(data.length);
    let count = 0;
    for (let i = 0; i < data.length; i++) {
      if (data[i] === airway) {
        mask[i] = 1;
        count++;
      }
    }
    if (!count) {
      return fail('No airway segmentation to split - run nnunet_airways (Auto-Segmentation) or load a saved one first.');
    }

    const nid = `split-${Date.now()}`;
    this.notification.show({ id: nid, title: 'Airway Split', message: 'Finding the trachea and carina...', type: 'loading' });
    try {
      const body = await compressIfSupported(new Blob(encodeLabelmap(mask).parts));
      const response = await this.client().split_airways(body, {
        sizes: Array.from(volume.dimensions),
        spacing: Array.from(volume.spacing),
        direction: Array.from(volume.direction),
      });
      this.notification.hide(nid);
      if (response?.status !== 200) {
        let detail = describeError(response);
        try {
          detail = JSON.parse(new TextDecoder().decode(response.response.data)).detail || detail;
        } catch (e) {
          // not a JSON error body - keep describeError's text
        }
        return fail(`Could not split the airways: ${detail}`);
      }
      const lut = new Uint8Array(256);
      lut[1] = trachea;
      lut[2] = bronchi;
      const { data: split } = decodeLabelmap(response.data, data.length, lut);
      for (let i = 0; i < data.length; i++) {
        if (split[i]) {
          data[i] = split[i];
        }
      }
      annotationHistory.recordReplace(() => writeLabelmap(volume, data), data);
      let meta = null;
      try {
        meta = JSON.parse(response.headers['x-split-meta'] || 'null');
      } catch (e) {
        meta = null;
      }
      this.notification.show({
        title: 'Airway Split',
        message: meta ? `Trachea and bronchi separated - trachea ${meta.trachea_length_mm} mm long` : 'Trachea and bronchi separated',
        type: 'success',
        duration: 5000,
      });
      return meta || {};
    } catch (e) {
      this.notification.hide(nid);
      return fail(`Could not split the airways: ${describeError(e)}`);
    }
  };

  // Fissure Analysis tab: sends the lobes (as 1..5, LOBE_CLASSES order) to
  // the server, which finds the fissure planes, detects the visible fissures
  // on the CT and measures them (backend lib/fissure_analysis.py); the
  // detected fissures are drawn over the lobes - one undo step. Resolves to
  // the server's results, or null on failure (reported here).
  // options.isotropic: measure on 0.7 mm cubes (default on - see backend
  // lib/fissure_analysis.py). The result also records the scan's slice
  // thickness and reconstruction kernel, for the tab's quality flags.
  analyseFissures = async (options: { isotropic?: boolean } = {}) => {
    const fail = (message) => {
      this.notification.show({ title: 'Fissure Analysis', message, type: 'error', duration: 10000 });
      return null;
    };
    await this.ensureSegmentation();
    const volume = this.labelmapVolume();
    const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
    const lobeIndex = LOBE_CLASSES.map((name) => info[name]?.segmentIndex);
    const fissureIndex = FISSURE_CLASSES.map((name) => info[name]?.segmentIndex);
    const { displaySet } = this.getActiveViewportInfo();
    if (!volume || !displaySet || lobeIndex.some((i) => !i) || fissureIndex.some((i) => !i)) {
      return fail('The lobe classes are not available - connect to a MONAI Label server with nnunet_lobes.');
    }
    const toLobe = new Uint8Array(256);
    lobeIndex.forEach((segmentIndex, i) => (toLobe[segmentIndex] = i + 1));
    const data = copyLabelmap(volume);
    const mask = new Uint8Array(data.length);
    const found = new Set();
    for (let i = 0; i < data.length; i++) {
      const lobe = toLobe[data[i]];
      if (lobe) {
        mask[i] = lobe;
        found.add(lobe);
      }
    }
    if (found.size < 2) {
      return fail('No lobe segmentation to analyse - run nnunet_lobes (Auto-Segmentation) or load a saved one first.');
    }

    const nid = `fissures-${Date.now()}`;
    this.notification.show({ id: nid, title: 'Fissure Analysis', message: 'Finding and measuring the fissures (1-3 min)...', type: 'loading' });
    try {
      const body = await compressIfSupported(new Blob(encodeLabelmap(mask).parts));
      const response = await this.client().analyse_fissures(displaySet.SeriesInstanceUID, body, {
        sizes: Array.from(volume.dimensions),
        spacing: Array.from(volume.spacing),
        direction: Array.from(volume.direction),
        origin: Array.from(volume.origin),
        isotropic: options.isotropic !== false,
      });
      this.notification.hide(nid);
      if (response?.status !== 200) {
        let detail = describeError(response);
        try {
          detail = JSON.parse(new TextDecoder().decode(response.response.data)).detail || detail;
        } catch (e) {
          // not a JSON error body - keep describeError's text
        }
        return fail(`Could not analyse the fissures: ${detail}`);
      }
      const lut = new Uint8Array(256);
      fissureIndex.forEach((segmentIndex, i) => (lut[i + 1] = segmentIndex));
      const { data: visible } = decodeLabelmap(response.data, data.length, lut);
      for (let i = 0; i < data.length; i++) {
        if (visible[i]) {
          data[i] = visible[i];
        }
      }
      annotationHistory.recordReplace(() => writeLabelmap(volume, data), data);
      let meta = null;
      try {
        meta = JSON.parse(response.headers['x-fissure-meta'] || 'null');
      } catch (e) {
        meta = null;
      }
      this.notification.show({ title: 'Fissure Analysis', message: 'Fissures detected and measured', type: 'success', duration: 4000 });
      const first = displaySet.instances?.[0] || {};
      const kernel = [].concat(first.ConvolutionKernel ?? []).filter((k) => k != null && k !== '').join('\\');
      const thickness = parseFloat([].concat(first.SliceThickness ?? [])[0]);
      return {
        ...(meta || {}),
        scan: {
          sliceThicknessMm: Number.isFinite(thickness) ? thickness : volume.spacing[2],
          sliceSpacingMm: volume.spacing[2],
          kernel: kernel || null,
          seriesDescription: displaySet.SeriesDescription || first.SeriesDescription || null,
        },
      };
    } catch (e) {
      this.notification.hide(nid);
      return fail(`Could not analyse the fissures: ${describeError(e)}`);
    }
  };

  // Lung Density tab: sends the lung (every lung / ILD / lobe class - the ILD
  // model paints over the lung, it's all still lung), the lobes and the
  // trachea to the server, which measures the CT under them (backend
  // lib/lung_density.py). Nothing is drawn. Resolves to the results plus the
  // scan's kernel / slice thickness / contrast for the tab's quality flags,
  // or null on failure (reported here).
  analyseDensity = async () => {
    const fail = (message) => {
      this.notification.show({ title: 'Lung Density', message, type: 'error', duration: 10000 });
      return null;
    };
    await this.ensureSegmentation();
    const volume = this.labelmapVolume();
    const { displaySet } = this.getActiveViewportInfo();
    if (!volume || !displaySet) {
      return fail('Open a scan and run a lung model first.');
    }
    const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
    const modelLabels = this.state.info?.modelLabelNames || {};
    const lungNames = new Set<string>(FISSURE_CLASSES);
    Object.entries(modelLabels).forEach(([model, names]: [string, string[]]) => {
      if (/lung|ild|lobe/i.test(model)) {
        names.forEach((n) => lungNames.add(n));
      }
    });
    ['airway', 'trachea', 'bronchi'].forEach((n) => lungNames.delete(n));
    const code = new Uint8Array(256);
    lungNames.forEach((name) => {
      const i = info[name]?.segmentIndex;
      if (i) {
        code[i] = 1;
      }
    });
    LOBE_CLASSES.forEach((name, k) => {
      const i = info[name]?.segmentIndex;
      if (i) {
        code[i] = 2 + k; // LUL, LLL, RUL, RML, RLL -> 2..6
      }
    });
    if (info.trachea?.segmentIndex) {
      code[info.trachea.segmentIndex] = 7;
    }
    if (info.airway?.segmentIndex) {
      code[info.airway.segmentIndex] = 8;
    }
    const data = copyLabelmap(volume);
    const mask = new Uint8Array(data.length);
    let lungVoxels = 0;
    for (let i = 0; i < data.length; i++) {
      const c = code[data[i]];
      mask[i] = c;
      if (c >= 1 && c <= 6) {
        lungVoxels++;
      }
    }
    if (!lungVoxels) {
      return fail('No lung segmentation to measure - run nnunet_lung, nnunet_ild or nnunet_lobes (Auto-Segmentation) or load a saved one first.');
    }

    const nid = `density-${Date.now()}`;
    this.notification.show({ id: nid, title: 'Lung Density', message: 'Measuring lung density...', type: 'loading' });
    try {
      const body = await compressIfSupported(new Blob(encodeLabelmap(mask).parts));
      const response = await this.client().analyse_density(displaySet.SeriesInstanceUID, body, {
        sizes: Array.from(volume.dimensions),
        spacing: Array.from(volume.spacing),
        direction: Array.from(volume.direction),
        origin: Array.from(volume.origin),
      });
      this.notification.hide(nid);
      if (response?.status !== 200) {
        return fail(`Could not measure the lung density: ${response?.response?.data?.detail || describeError(response)}`);
      }
      this.notification.show({ title: 'Lung Density', message: 'Lung density measured', type: 'success', duration: 3000 });
      const first = displaySet.instances?.[0] || {};
      const kernel = [].concat(first.ConvolutionKernel ?? []).filter((k) => k != null && k !== '').join('\\');
      const thickness = parseFloat([].concat(first.SliceThickness ?? [])[0]);
      const contrast = [].concat(first.ContrastBolusAgent ?? []).filter(Boolean).join(' ');
      return {
        ...response.data,
        scan: {
          sliceThicknessMm: Number.isFinite(thickness) ? thickness : volume.spacing[2],
          kernel: kernel || null,
          contrast: contrast || null,
        },
        measuredAt: new Date().toISOString(),
      };
    } catch (e) {
      this.notification.hide(nid);
      return fail(`Could not measure the lung density: ${describeError(e)}`);
    }
  };

  // ---- Automated pipeline (Report section) ----
  // Runs the report's models one at a time from a queue on this page, each
  // shown in the viewer and saved automatically (its own save, model and
  // results, like a manual Run + Save). Lobes are followed by Fissure
  // Analysis and airways by Airway Split, in the same step, since both need
  // that model's result in the viewer. When the queue runs dry after
  // finishing something, the report opens. Queued steps can be dropped and
  // the running one stopped (also on the server, see MonaiLabelClient.infer).
  pipelineSteps = (): PipelineStep[] => {
    const models = this.state.info?.data?.models || {};
    const labels: string[] = this.state.info?.labels || [];
    const has = (names: string[]) => names.every((n) => labels.includes(n));
    return PIPELINE_STEPS.filter(
      (s) =>
        models[s.model] &&
        (s.analysis !== 'fissures' || has([...LOBE_CLASSES, ...FISSURE_CLASSES])) &&
        (s.analysis !== 'airwaysplit' || has(['airway', 'trachea', 'bronchi']))
    );
  };

  private pipelineQueue: { key: string; seriesUID: string }[] = [];
  private pipelineCurrent: { key: string; seriesUID: string; stopper: AbortController; runId?: string } | null = null;
  // What the current batch (since the queue was last empty) did.
  private pipelineBatch = { done: 0, stopped: 0 };

  // The queue is kept in sessionStorage too, so a page reload doesn't lose
  // it: the new page stops the run the old page was waiting for (its result
  // would go nowhere) and queues the unfinished steps again - see
  // resumePipeline.
  savePipeline = () => {
    const cur = this.pipelineCurrent && !this.pipelineCurrent.stopper.signal.aborted ? [this.pipelineCurrent] : [];
    const steps = [...cur, ...this.pipelineQueue].map((q) => ({ key: q.key, seriesUID: q.seriesUID }));
    try {
      if (steps.length) {
        sessionStorage.setItem(
          PIPELINE_STORE,
          JSON.stringify({ steps, runId: cur[0]?.runId, batch: this.pipelineBatch, at: Date.now() })
        );
      } else {
        sessionStorage.removeItem(PIPELINE_STORE);
      }
    } catch {
      // storage full or blocked: only the reload safety net is lost
    }
  };

  private pipelineResumed = false;
  resumePipeline = async () => {
    if (this.pipelineResumed) {
      return;
    }
    this.pipelineResumed = true;
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(PIPELINE_STORE) || 'null');
    } catch {
      // unreadable: nothing to resume
    }
    if (!saved?.steps?.length || Date.now() - Number(saved.at) > 60 * 60 * 1000) {
      sessionStorage.removeItem(PIPELINE_STORE);
      return;
    }
    const seriesUID = saved.steps[0].seriesUID;

    // The old page's run of the interrupted step: its result can't reach
    // this page, so stop it rather than wait for it (the step runs again).
    if (saved.runId) {
      this.cancelledRuns.add(saved.runId);
      const adopted = this.adoptedRuns.get(saved.runId);
      if (adopted) {
        adopted.stopped = true;
      }
      this.client().cancel_run(saved.runId).catch(() => {});
    }

    // Wait for the server's model list (state.info - set just before this is
    // called, but React applies it a moment later) and for the same scan to
    // be open (OHIF opens it again after a reload).
    const deadline = Date.now() + 2 * 60 * 1000;
    while (!this.pipelineSteps().length || this.getActiveViewportInfo().displaySet?.SeriesInstanceUID !== seriesUID) {
      if (this.unmounted) {
        return;
      }
      if (Date.now() > deadline) {
        sessionStorage.removeItem(PIPELINE_STORE);
        this.notification.show({
          title: 'Run all',
          message: 'Stopped by the page reload - press Run all again to finish it',
          type: 'warning',
        });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const known = this.pipelineSteps();
    const keys: string[] = saved.steps
      .filter((q) => q.seriesUID === seriesUID && known.some((s) => s.key === q.key))
      .map((q) => q.key);
    if (!keys.length) {
      sessionStorage.removeItem(PIPELINE_STORE);
      return;
    }
    if (this.pipelineCurrent || this.pipelineQueue.length) {
      return; // the user already started something on this page
    }
    this.pipelineBatch = { done: Number(saved.batch?.done) || 0, stopped: 0 };
    const labels = keys.map((k) => known.find((s) => s.key === k)?.label).join(', ');
    this.notification.show({
      title: 'Run all',
      message: `Continuing after the page reload: ${labels}`,
      type: 'info',
    });
    this.runPipeline(keys);
  };

  setPipelineStep = (seriesUID: string, key: string, step: { state: string; detail?: string }) => {
    this.setState((prev: any) => {
      const same = prev.pipeline.seriesUID === seriesUID;
      return {
        pipeline: {
          seriesUID,
          steps: { ...(same ? prev.pipeline.steps : {}), [key]: step },
        },
      };
    });
  };

  // keys: the steps to queue (already queued or running ones are skipped).
  runPipeline = (keys: string[]) => {
    const { displaySet } = this.getActiveViewportInfo();
    const seriesUID = displaySet?.SeriesInstanceUID;
    if (!seriesUID) {
      return;
    }
    const known = this.pipelineSteps().map((s) => s.key);
    for (const key of keys) {
      if (!known.includes(key)) {
        continue;
      }
      const busy =
        (this.pipelineCurrent?.key === key) ||
        this.pipelineQueue.some((q) => q.key === key && q.seriesUID === seriesUID);
      if (busy) {
        continue;
      }
      this.pipelineQueue.push({ key, seriesUID });
      this.setPipelineStep(seriesUID, key, { state: 'queued' });
    }
    this.savePipeline();
    this.pumpPipeline();
  };

  // key null: stop everything (the queue and the running step).
  stopPipeline = (key: string | null) => {
    const dropped = this.pipelineQueue.filter((q) => key === null || q.key === key);
    this.pipelineQueue = this.pipelineQueue.filter((q) => !dropped.includes(q));
    dropped.forEach((q) => this.setPipelineStep(q.seriesUID, q.key, { state: 'stopped', detail: 'removed from the queue' }));
    this.pipelineBatch.stopped += dropped.length;
    const cur = this.pipelineCurrent;
    if (cur && (key === null || cur.key === key) && !cur.stopper.signal.aborted) {
      cur.stopper.abort();
      this.pipelineBatch.stopped++;
    }
    this.savePipeline();
  };

  pumpPipeline = async () => {
    if (this.pipelineCurrent || this.unmounted) {
      return;
    }
    const next = this.pipelineQueue.shift();
    if (!next) {
      return;
    }
    const stopper = new AbortController();
    this.pipelineCurrent = { key: next.key, seriesUID: next.seriesUID, stopper };
    this.savePipeline();
    this.setBusy('pipeline', true);
    let outcome: { state: string; detail?: string };
    try {
      outcome = await this.runPipelineStep(next.key, next.seriesUID, stopper.signal);
    } catch (e) {
      console.error('Pipeline step failed', next.key, e);
      outcome = { state: 'failed', detail: describeError(e) };
    }
    if (stopper.signal.aborted && outcome.state !== 'done') {
      outcome = { state: 'stopped' };
    }
    this.setPipelineStep(next.seriesUID, next.key, outcome);
    if (outcome.state === 'done') {
      this.pipelineBatch.done++;
    }
    this.pipelineCurrent = null;
    this.savePipeline();
    this.setBusy('pipeline', false);
    this.actions['report']?.current?.refresh?.();
    if (this.pipelineQueue.length) {
      this.pumpPipeline();
      return;
    }
    const batch = this.pipelineBatch;
    this.pipelineBatch = { done: 0, stopped: 0 };
    const { displaySet } = this.getActiveViewportInfo();
    if (batch.done && !batch.stopped && displaySet?.SeriesInstanceUID === next.seriesUID) {
      this.actions['report']?.current?.openReport?.();
    }
  };

  // One step: run the model, show it and save it - or, for an analysis step,
  // see runAnalysisStep. Resolves to the step's final {state, detail}.
  runPipelineStep = async (key: string, seriesUID: string, signal: AbortSignal) => {
    const step = this.pipelineSteps().find((s) => s.key === key);
    const say = (detail: string) => this.setPipelineStep(seriesUID, key, { state: 'running', detail });
    const failed = (detail: string) => ({ state: 'failed', detail });
    if (!step) {
      return failed('this model is not on the server');
    }
    const scanNow = () => this.getActiveViewportInfo().displaySet;
    if (scanNow()?.SeriesInstanceUID !== seriesUID) {
      return failed('another scan is open now');
    }
    if (step.analysis) {
      return this.runAnalysisStep(step, seriesUID, signal, say);
    }

    // The model needs the whole CT in the viewer first.
    const displaySet = scanNow();
    const volumeId = `${displaySet.volumeLoaderSchema}:${displaySet.displaySetInstanceUID}`;
    while (!cache.getVolume(volumeId)?.loadStatus?.loaded) {
      if (signal.aborted) {
        return { state: 'stopped' };
      }
      say('waiting for the scan to load…');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    say('starting…');
    const config = this.onOptionsConfig();
    const params: any = { ...(config?.infer?.[step.model] || {}) };
    const pending = this.client().infer(
      step.model,
      seriesUID,
      params,
      undefined,
      undefined,
      (status) => {
        if (status.state === 'queued') {
          say(`waiting for ${status.ahead} other AI run${status.ahead === 1 ? '' : 's'}…`);
        } else {
          const p = status.progress;
          const pct = p && p.total ? Math.floor((p.done * 100) / p.total) : null;
          say(pct === null ? 'preparing…' : pct >= 100 ? 'finishing…' : `${step.model} ${pct}%`);
        }
      },
      signal
    );
    // infer has set params.run_id by now: remembered so a reloaded page can
    // stop this run (see resumePipeline).
    if (this.pipelineCurrent?.key === key && params.run_id) {
      this.pipelineCurrent.runId = params.run_id;
      this.savePipeline();
    }
    const response = await pending;
    if (signal.aborted) {
      return { state: 'stopped' };
    }
    if (response?.status !== 200) {
      return failed(describeError(response));
    }
    if (scanNow()?.SeriesInstanceUID !== seriesUID) {
      return failed('another scan was opened while it ran');
    }
    say('showing the result…');
    // false: the layer was not ready and nothing was drawn - saving now would
    // store the previous step's labelmap under this model's name.
    if ((await this.updateView(response, step.model, this.state.info.modelLabelNames[step.model])) === false) {
      return failed('the result could not be shown - run it again');
    }
    this.onModelUsed(step.model);
    if (signal.aborted) {
      return { state: 'stopped', detail: 'not saved' };
    }

    say('saving…');
    const saved = await this.saveToServer(this.encodeSegmentation(), {
      model: step.model,
      results: {},
      editedByHand: false,
    });
    if (!saved) {
      return failed(saved === null ? 'the model found nothing to save' : 'saving failed');
    }
    return { state: 'done', detail: `saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` };
  };

  // Fissure analysis / airway split: loads the newest save of the step's
  // model (the lobes / airways, by the model or corrected by hand), analyses
  // it and saves it again with the result added - same labelmap, so the
  // report reads both from that save.
  runAnalysisStep = async (
    step: PipelineStep,
    seriesUID: string,
    signal: AbortSignal,
    say: (detail: string) => void
  ) => {
    const failed = (detail: string) => ({ state: 'failed', detail });
    const source = PIPELINE_STEPS.find((s) => s.model === step.model && !s.analysis);
    say('finding the saved result…');
    const r = await this.client().list_labels(seriesUID);
    if (r?.status !== 200 || !Array.isArray(r.data)) {
      return failed(`could not list the saves: ${describeError(r)}`);
    }
    const ts = (s) => Number(s.info?.ts) || (s.info?.saved_at ? Date.parse(s.info.saved_at) / 1000 : 0);
    const newest = r.data
      .filter((s) => s?.info?.model === step.model)
      .sort((a, b) => ts(a) - ts(b))
      .pop();
    if (!newest) {
      return failed(`run ${source?.label ?? step.model} first`);
    }
    if (signal.aborted) {
      return { state: 'stopped' };
    }
    const editedByHand = newest.info?.edited_by_hand === true || newest.info?.edited_by_hand === 'yes';
    say('loading it…');
    const loaded = await this.loadSave(seriesUID, {
      tag: newest.tag,
      savedAt: newest.info?.saved_at ? new Date(newest.info.saved_at) : null,
      results: newest.info?.results,
      editedByHand,
    });
    if (!loaded) {
      return failed('loading the saved result failed');
    }
    if (this.getActiveViewportInfo().displaySet?.SeriesInstanceUID !== seriesUID) {
      return failed('another scan was opened while it ran');
    }
    if (signal.aborted) {
      return { state: 'stopped' };
    }

    say(step.analysis === 'fissures' ? 'analysing the fissures…' : 'splitting the airways…');
    const result =
      step.analysis === 'fissures' ? await this.analyseFissures({ isotropic: true }) : await this.splitAirways();
    if (!result) {
      return failed(step.analysis === 'fissures' ? 'the fissure analysis failed' : 'the airway split failed');
    }
    this.setResult(step.analysis, result);
    if (signal.aborted) {
      return { state: 'stopped', detail: 'not saved' };
    }

    say('saving…');
    const saved = await this.saveToServer(this.encodeSegmentation(), {
      model: step.model,
      results: { ...(newest.info?.results || {}), [step.analysis]: result },
      editedByHand,
    });
    if (!saved) {
      return failed('saving failed');
    }
    return { state: 'done', detail: `saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` };
  };

  // A scan this user has never saved anything for: open the Report section
  // (its automated pipeline) and say so - once per scan per page.
  private checkedScans = new Set<string>();
  private newScanTimer = null;
  checkNewScanSoon = () => {
    clearTimeout(this.newScanTimer);
    this.newScanTimer = setTimeout(this.checkNewScan, 800);
  };

  checkNewScan = async () => {
    if (this.unmounted || !this.state.isDataReady) {
      return;
    }
    let seriesUID;
    try {
      seriesUID = this.getActiveViewportInfo().displaySet?.SeriesInstanceUID;
    } catch (e) {
      return; // no viewport yet
    }
    if (!seriesUID || this.checkedScans.has(seriesUID)) {
      return;
    }
    this.checkedScans.add(seriesUID);
    const r = await this.client().list_labels(seriesUID);
    if (r?.status !== 200 || !Array.isArray(r.data) || r.data.length || !this.pipelineSteps().length) {
      return;
    }
    const input = document.getElementById('tab-10') as HTMLInputElement | null; // the Report section
    if (input && !input.checked) {
      input.click();
    }
    this.notification.show({
      title: 'New scan',
      message: 'Nothing saved for this scan yet - "Run all" in the Report section runs every model, saves each result and opens the report.',
      type: 'info',
      duration: 8000,
    });
  };

  // With a 3D view open, its surfaces are built after a load (in a worker,
  // class by class - seconds to a minute). Shows a loading message until
  // they're drawn: some surface is there and no new one came for 2 s (at most
  // 2 min). Nothing to wait for without a 3D view.
  waitFor3DSurfaces = async (toast) => {
    const has3D = () => surfaceActorCount() >= 0;
    if (!has3D()) {
      return;
    }
    const id = toast.id || `surfaces-${Date.now()}`;
    this.notification.show({ ...toast, id, message: 'Building the 3D view...', type: 'loading' });
    const deadline = Date.now() + 120000;
    let last = -1;
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const count = surfaceActorCount();
      if (count !== last) {
        last = count;
        stableSince = Date.now();
      } else if (count > 0 && Date.now() - stableSince >= 2000) {
        break;
      }
    }
    if (!toast.id) {
      this.notification.hide(id);
    }
  };

  // Is a 2D (non-3D) viewport showing images? Only those make OHIF build the
  // labelmap volume.
  has2DViewport = () => {
    const { viewportGridService, cornerstoneViewportService } = this.props.servicesManager.services;
    return Array.from(viewportGridService.getState().viewports.keys()).some((id: string) => {
      const viewport = cornerstoneViewportService.getCornerstoneViewport(id);
      return viewport && viewport.type !== 'volume3d';
    });
  };

  // The labelmap VOLUME the panel reads and writes is built by OHIF only when
  // the segmentation is shown on a 2D volume viewport; on a 3D view it only
  // gets a surface (SegmentationService.handleVolumeViewportCase). So with
  // only the 3D view open, loading a save (or any result) had nowhere to go.
  // Build it from the per-slice labelmap then - it shares those slices, so a
  // 2D view opened later shows the same data.
  ensureLabelmapVolume = async () => {
    if (this.labelmapVolume()) {
      return;
    }
    const segmentation = cornerstoneTools.segmentation.state.getSegmentation('1') as any;
    if (!segmentation?.representationData?.Labelmap?.imageIds?.length) {
      return;
    }
    try {
      await cornerstoneTools.segmentation.helpers.convertStackToVolumeLabelmap({ segmentationId: '1' });
    } catch (e) {
      console.warn('Could not build the labelmap volume', e);
    }
  };

  // The labelmap volume, or null if it doesn't exist yet (see
  // ensureSegmentation) - segmentationService.getLabelmapVolume throws then.
  labelmapVolume = () => {
    const { segmentationService } = this.props.servicesManager.services;
    return segmentationService.getSegmentation('1') ? segmentationService.getLabelmapVolume('1') : null;
  };

  // The sidebar sections are checkboxes: any number can be open at once, and
  // clicking a section's header opens or closes just that one. Opening a
  // section "enters" it (e.g. Annotation Tools switches its drawing tool on),
  // closing it "leaves" it. state.action is the last opened section.
  onSelectActionTab = (name, input?: HTMLInputElement) => {
    const tab = this.actions[name]?.current;
    if (input && !input.checked) {
      tab?.onLeaveActionTab();
      if (this.state.action === name) {
        this.setState({ action: null });
      }
      return;
    }
    tab?.onEnterActionTab();
    this.setState({ action: name });
  };

  // The last result merge still running (updateView isn't awaited by its
  // callers) - setBusy(false) waits for it before telling Semi-Segmentation
  // the labelmap has settled.
  pendingViewUpdate: Promise<unknown> = Promise.resolve();

  updateView = (...args) => {
    const run = this.mergeResult(...(args as Parameters<MonaiLabelPanel['mergeResult']>));
    this.pendingViewUpdate = Promise.all([this.pendingViewUpdate, run]).catch(() => undefined);
    return run;
  };

  mergeResult = async (
    response,
    model_id,
    labels,
    override = false,
    label_class_unknown = false,
    sidx = -1,
    // {xmin, ymin, xmax, ymax} in voxel-index space, all slices - restricts
    // the override merge below to this in-plane box. Without it, "preserve
    // other classes" only compares label VALUES, not location: a second,
    // spatially unrelated run whose result happens to contain the same
    // class value anywhere wipes every voxel with that value everywhere,
    // including an earlier, disjoint ROI's result.
    xyBounds = null,
    // 'add' (default): merge response voxels in as this class, and, within
    // xyBounds, also let the model correct/replace whatever's already
    // there (used by the point/rectangle/freehand ROI prompts, where the
    // whole point is "redo this region"). 'remove': the response is a
    // propagated brush-erase mask (see SemiSegmentation.tsx's
    // buildBrushParamsList) - wherever it's nonzero, clear that voxel
    // instead of writing it, and only if it's currently this same class.
    // 'add-brush': the response is a propagated brush-PAINT mask - only
    // write voxels where it's nonzero, and never clear anything else in
    // xyBounds. Unlike plain 'add', a brush stroke is already a deliberate,
    // correct edit - the propagation's job is purely to extend it to other
    // slices, not to let SAM2's padded margin "correct" existing,
    // untouched same-class mask nearby.
    mode = 'add'
  ) => {
    console.log('UpdateView: ', {
      model_id,
      labels,
      override,
      label_class_unknown,
      sidx,
      xyBounds,
      mode,
    });

    await this.ensureSegmentation();
    const labelNames = {};
    const currentSegs = currentSegmentsInfo(
      this.props.servicesManager.services.segmentationService
    );
    const modelToSegMapping = {};
    modelToSegMapping[0] = 0;

    let tmp_model_seg_idx = 1;
    for (const label of labels) {
      const s = currentSegs.info[label];
      if (!s) {
        // 255 is never a class: in a result it means "not looked at" (below).
        for (let i = 1; i < 255; i++) {
          if (!currentSegs.indices.has(i)) {
            labelNames[label] = i;
            currentSegs.indices.add(i);
            break;
          }
        }
      } else {
        labelNames[label] = s.segmentIndex;
      }

      const seg_idx = labelNames[label];
      let model_seg_idx = this.state.info.modelLabelToIdxMap[model_id][label];
      model_seg_idx = model_seg_idx ? model_seg_idx : tmp_model_seg_idx;
      modelToSegMapping[model_seg_idx] = 0xff & seg_idx;
      tmp_model_seg_idx++;
    }
    console.log('Index Remap', labels, modelToSegMapping);

    // The model's value -> this session's segment index, as a lookup table:
    // the same rule for every voxel, so it's worked out once per value (256)
    // instead of once per voxel (~80 million).
    const lut = new Uint8Array(256);
    for (let midx = 0; midx < 256; midx++) {
      const sidxForValue = modelToSegMapping[midx];
      if (midx === 255) {
        // A voxel the model never looked at (SAM2 marks the slices it didn't
        // reach this way): the merge below keeps what is there.
        lut[midx] = 255;
      } else if (midx && sidxForValue) {
        lut[midx] = sidxForValue;
      } else if (override && label_class_unknown && labels.length === 1) {
        lut[midx] = midx ? labelNames[labels[0]] : 0;
      } else if (labels.length > 0) {
        lut[midx] = 0;
      } else {
        lut[midx] = midx;
      }
    }

    const { segmentationService } = this.props.servicesManager.services;
    const volumeLoadObject = this.labelmapVolume();
    if (!volumeLoadObject) {
      console.error('Segmentation layer not available - result not shown');
      this.notification.show({
        title: 'MONAI Label',
        message: 'The result arrived, but the segmentation layer is not ready yet - please run it again.',
        type: 'error',
        duration: 10000,
      });
      return false; // nothing written (the pipeline must not save then)
    }
    const { voxelManager } = volumeLoadObject;
    const [width, height, depth] = volumeLoadObject.dimensions || [];
    const total = width * height * depth;

    // AI results normally arrive run-length encoded (result_format 'rle' -
    // see MonaiLabelClient._infer): rebuilt with block fills. A plain NRRD
    // (older server) still works, remapped voxel by voxel.
    let convertedData;
    let present;
    if (isRle(response.data)) {
      ({ data: convertedData, present } = decodeLabelmap(response.data, total, lut));
    } else {
      const ret = SegmentationReader.parseNrrdData(response.data);
      if (!ret) {
        throw new Error('Failed to parse NRRD data');
      }
      convertedData = new Uint8Array(ret.image);
      present = new Uint8Array(256);
      for (let i = 0; i < convertedData.length; i++) {
        const v = lut[convertedData[i]];
        convertedData[i] = v;
        present[v] = 1;
      }
    }

    if (override === true) {
      const sliceLength = width * height;
      // Only the region this run covered is visited (not the whole volume):
      // the slice the run was for (sidx), the in-plane box xyBounds, and -
      // SAM2 runs only, see SemiSegmentation.tsx's SAM2_MAX_FRAMES_TO_TRACK -
      // xyBounds.zmin/zmax, the slices that model actually tracked. Outside
      // them the result array is just a zero-filled placeholder, so writing
      // it would wipe unrelated segmentation; and outside the box, "preserve
      // other classes" must not touch an earlier, disjoint ROI's result.
      let z0 = 0;
      let z1 = depth - 1;
      let y0 = 0;
      let y1 = height - 1;
      let x0 = 0;
      let x1 = width - 1;
      if (sidx >= 0) {
        z0 = z1 = sidx;
      }
      if (xyBounds && width) {
        x0 = Math.max(x0, xyBounds.xmin);
        x1 = Math.min(x1, xyBounds.xmax);
        y0 = Math.max(y0, xyBounds.ymin);
        y1 = Math.min(y1, xyBounds.ymax);
        if (xyBounds.zmin != null) {
          z0 = Math.max(z0, xyBounds.zmin);
        }
        if (xyBounds.zmax != null) {
          z1 = Math.min(z1, xyBounds.zmax);
        }
      }
      console.log('merge region: ', { mode, x0, x1, y0, y1, z0, z1, dimensions: volumeLoadObject.dimensions });

      // Edited in place in the live slices (labelmapAccess) - no whole-volume
      // copy - and only slices z0..z1 are redrawn.
      const arrays = sliceArrays(volumeLoadObject);
      const full = arrays ? null : voxelManager?.getCompleteScalarDataArray();
      let changed = 0;
      for (let z = z0; z <= z1; z++) {
        const current = arrays ? arrays[z] : full.subarray(z * sliceLength, (z + 1) * sliceLength);
        const offset = z * sliceLength;
        for (let y = y0; y <= y1; y++) {
          for (let j = y * width + x0, end = y * width + x1; j <= end; j++) {
            const v = convertedData[offset + j];
            if (mode === 'remove') {
              // Brush-erase propagation: clear exactly the voxels the model
              // tracked the erased region onto, and only if they're currently
              // this same class - never "response says 0 here, write 0",
              // which would wipe every background voxel in the padded box.
              if (v !== 0 && current[j] === v) {
                current[j] = 0;
                changed++;
              }
            } else if (mode === 'add-brush') {
              // Brush-paint propagation: only ADD the tracked voxels, never
              // clear anything - a brush stroke is a deliberate edit, so
              // SAM2's padded margin mustn't "correct" untouched mask nearby.
              // Only unlabelled voxels are filled: other classes are kept,
              // same as the brush itself (their segments are locked).
              if (v !== 0 && v !== 255 && current[j] === 0) {
                current[j] = v;
                changed++;
              }
            } else if (v !== 255 && present[current[j]]) {
              // 'add': within the region, the model redoes the classes it
              // returned (and background); other classes are kept.
              current[j] = v;
              changed++;
            }
          }
        }
      }
      console.log('merge done: ', { mode, changed });
      const slices = z1 >= z0 ? Array.from({ length: z1 - z0 + 1 }, (_, k) => z0 + k) : [];
      if (arrays) {
        notifyModified(volumeLoadObject, slices);
      } else if (full) {
        writeLabelmap(volumeLoadObject, full, slices);
      }
      return;
    }

    // One compact undo step for the whole result - no full-volume diff.
    annotationHistory.recordReplace(() => writeLabelmap(volumeLoadObject, convertedData), convertedData);
    console.log("updated the segmentation's scalar data");
    return true;
  };

  openConfigurations = (e) => {
    e.preventDefault();

    const { uiDialogService } = this.props.servicesManager.services;
    optionsInputDialog(
      uiDialogService,
      this.state.options,
      this.state.info,
      (options, actionId) => {
        if (actionId === 'save' || actionId == 'reset') {
          this.setState({ options: options });
        }
      }
    );
  };

  // Keeps state.presentClasses up to date: rechecked shortly after the
  // segmentation changes (a brush stroke, a model result, a load) - one pass
  // over the labelmap, not one per event.
  private presentTimer = null;
  private presentEvents = [];
  refreshPresentClasses = () => {
    clearTimeout(this.presentTimer);
    this.presentTimer = setTimeout(() => {
      if (this.unmounted) {
        return;
      }
      try {
        const volume = this.labelmapVolume();
        const seen = volume ? presentSegmentValues(volume) : null;
        const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
        const names = seen ? Object.keys(info).filter((name) => seen[info[name].segmentIndex]).sort() : [];
        const prev = this.state.presentClasses;
        if (!prev || prev.join('\n') !== names.join('\n')) {
          this.setState({ presentClasses: names });
        }
      } catch (err) {
        console.warn('Could not check which classes are segmented', err);
      }
    }, 700);
  };

  async componentDidMount() {
    this.watchViewports();
    const E = cornerstoneTools.Enums.Events;
    this.presentEvents = [E.SEGMENTATION_DATA_MODIFIED, E.SEGMENTATION_MODIFIED, E.SEGMENTATION_ADDED, E.SEGMENTATION_REMOVED].filter(Boolean);
    this.presentEvents.forEach((e) => cornerstone.eventTarget.addEventListener(e, this.refreshPresentClasses));
    this.refreshPresentClasses();
    (window as any).ildSegState = () => console.info(this.describeSegmentationState());
    // Diagnostics for blank/grey images on a particular browser: the decoded
    // pixel values of the displayed image(s) and volume, logged and sent to
    // the server log (/monai/client-log).
    // An earlier diagnostic switch (ildRenderMode) saved its choice here -
    // drop it so no browser stays on a test setting.
    try {
      localStorage.removeItem('ildRenderMode');
    } catch (e) {}
    (window as any).ildPixelCheck = () => {
      const stats = (arr) => {
        if (!arr || !arr.length) {
          return null;
        }
        let min = Infinity;
        let max = -Infinity;
        const step = Math.max(1, Math.floor(arr.length / 200000));
        for (let i = 0; i < arr.length; i += step) {
          const v = arr[i];
          if (v < min) min = v;
          if (v > max) max = v;
        }
        return { type: arr.constructor?.name, length: arr.length, min, max, first: Array.from(arr.slice(0, 6)) };
      };
      const out: any = { viewports: [] };
      for (const engine of cornerstone.getRenderingEngines?.() || []) {
        for (const vp of engine.getViewports()) {
          const info: any = { id: vp.id, type: vp.type };
          try {
            const imageId = vp.getCurrentImageId?.();
            info.imageId = imageId?.slice(-60);
            const image = imageId && cache.getImage(imageId);
            if (image) {
              info.image = {
                ...stats(image.voxelManager?.getScalarData?.() ?? image.getPixelData?.()),
                slope: image.slope,
                intercept: image.intercept,
                minPixel: image.minPixelValue,
                maxPixel: image.maxPixelValue,
                rows: image.rows,
                cols: image.columns,
              };
            }
            const meta = imageId && cornerstone.metaData.get('imagePixelModule', imageId);
            info.pixelModule = meta && { bits: meta.bitsAllocated, stored: meta.bitsStored, signed: meta.pixelRepresentation, photometric: meta.photometricInterpretation };
            info.transferSyntax = imageId && cornerstone.metaData.get('transferSyntax', imageId);
            const volId = vp.getVolumeId?.();
            const vol = volId && cache.getVolume(volId);
            if (vol) {
              info.volume = { dims: vol.dimensions, dataType: vol.dataType, ...stats(vol.voxelManager?.getCompleteScalarDataArray?.()) };
            }
            info.voi = vp.getProperties?.()?.voiRange;
          } catch (e) {
            info.error = String(e);
          }
          out.viewports.push(info);
        }
      }
      console.info('ildPixelCheck', JSON.stringify(out, null, 1));
      fetch('/monai/client-log', { method: 'POST', body: JSON.stringify({ kind: 'pixelCheck', ua: navigator.userAgent, ...out }) }).catch(() => {});
      return out;
    };
    if (this.state.isDataReady) {
      return;
    }

    this.autoConnect();
  }

  // AI runs keep going on the server when the page is reloaded, but the new
  // page knows nothing of them: show this user's runs that this page didn't
  // start in the status bar (progress + Stop) until they end. Their result
  // went to the old page, so the user is told to run it again.
  private serverRunsTimer = null;
  private adoptedRuns = new Map<string, { nid: string; title: string; stopped: boolean }>();
  // Runs this page stopped on purpose (resumePipeline), so they end as
  // "Stopped" rather than "Finished".
  private cancelledRuns = new Set<string>();
  private setServerRuns = (byModel: Record<string, string>) => {
    if (JSON.stringify(byModel) !== JSON.stringify(this.state.serverRuns || {})) {
      this.setState({ serverRuns: byModel });
    }
  };
  watchServerRuns = () => {
    if (this.serverRunsTimer || this.unmounted) {
      return;
    }
    const poll = async () => {
      this.serverRunsTimer = null;
      if (this.unmounted) {
        return;
      }
      let runs = [];
      try {
        runs = (await this.client().runs()).filter((r) => !MonaiLabelClient.ownRuns.has(r.run_id));
      } catch (e) {
        return; // older server without /runs, or offline: nothing to show
      }
      const seen = new Set();
      const byModel: Record<string, string> = {};
      for (const run of runs) {
        if (run.model && !run.stopping && !this.cancelledRuns.has(run.run_id)) {
          const p = run.progress;
          const pct = p && p.total ? Math.floor((p.done * 100) / p.total) : null;
          byModel[run.model] = run.state === 'queued' ? 'queued elsewhere' : pct === null ? 'running elsewhere' : `running elsewhere ${pct}%`;
        }
        seen.add(run.run_id);
        let entry = this.adoptedRuns.get(run.run_id);
        if (!entry) {
          const title = 'MONAI Label - ' + (run.model || 'AI run');
          entry = { nid: 'server-run-' + run.run_id, title, stopped: !!run.stopping || this.cancelledRuns.has(run.run_id) };
          this.adoptedRuns.set(run.run_id, entry);
          const adopted = entry;
          this.notification.show({
            id: entry.nid,
            title,
            message: 'Running (started on another page or before a reload)...',
            type: 'loading',
            autoClose: false,
            onCancel: () => {
              adopted.stopped = true;
              this.client().cancel_run(run.run_id).catch((e) => console.warn('Could not stop the run', e));
            },
          });
        }
        runStatusUpdater(this.notification, entry.nid, entry.title, 'Running (started on another page or before a reload)...')(run);
      }
      for (const [runId, entry] of this.adoptedRuns) {
        if (seen.has(runId)) {
          continue;
        }
        this.adoptedRuns.delete(runId);
        hideNotification(entry.nid, this.notification);
        this.notification.show({
          title: entry.title,
          message: entry.stopped || this.cancelledRuns.has(runId)
            ? 'Stopped'
            : 'Finished - its result went to the page that started it, not this one',
          type: 'info',
        });
      }
      this.setServerRuns(byModel);
      if (this.adoptedRuns.size) {
        this.serverRunsTimer = setTimeout(poll, 1500);
      }
    };
    poll();
  };

  componentWillUnmount() {
    this.unmounted = true;
    clearTimeout(this.presentTimer);
    this.presentEvents.forEach((e) => cornerstone.eventTarget.removeEventListener(e, this.refreshPresentClasses));
    clearTimeout(this.serverRunsTimer);
    clearTimeout(this.autoConnectTimer);
    this.viewportSubscriptions.forEach((s) => s?.unsubscribe?.());
    this.viewportSubscriptions = [];
    clearTimeout(this.restoreTimer);
    clearTimeout(this.newScanTimer);
  }

  // Switching layouts (e.g. 3D and back to 2D) rebuilds the viewports, and
  // OHIF only puts a segmentation back on a new viewport that is the same
  // kind as one it was shown on before - so after 3D the 2D viewports came
  // back without it (and Load/AI results then wrote into a layer nothing
  // showed). Whenever the viewports change, show it again on every 2D
  // viewport of the same scan.
  private viewportSubscriptions = [];
  private restoreTimer = null;
  watchViewports = () => {
    const { cornerstoneViewportService, viewportGridService } = this.props.servicesManager.services;
    const later = () => {
      this.checkNewScanSoon();
      clearTimeout(this.restoreTimer);
      // Twice: OHIF may still be rebuilding the viewports at the first try.
      this.restoreTimer = setTimeout(async () => {
        await this.restoreSegmentationOnViewports();
        this.restoreTimer = setTimeout(() => this.restoreSegmentationOnViewports(), 1200);
      }, 300);
    };
    this.viewportSubscriptions = [
      cornerstoneViewportService?.subscribe?.(cornerstoneViewportService.EVENTS.VIEWPORT_DATA_CHANGED, later),
      viewportGridService?.subscribe?.(viewportGridService.EVENTS.LAYOUT_CHANGED, later),
      viewportGridService?.subscribe?.(viewportGridService.EVENTS.GRID_STATE_CHANGED, later),
    ].filter(Boolean);
  };

  // The frame of reference (scan) of segmentation "1". OHIF removes it from a
  // viewport when that viewport is destroyed (layout change), so remember it
  // while some viewport still shows it; else read it from the images.
  private knownFrameOfReference: string | null = null;
  segmentationFrameOfReference = () => {
    const { segmentationService, cornerstoneViewportService } = this.props.servicesManager.services;
    for (const id of segmentationService.getViewportIdsWithSegmentation('1') || []) {
      const viewport = cornerstoneViewportService.getCornerstoneViewport(id);
      const frameOfReference = viewport?.type !== 'volume3d' && viewport?.getFrameOfReferenceUID?.();
      if (frameOfReference) {
        this.knownFrameOfReference = frameOfReference;
        return frameOfReference;
      }
    }
    if (this.knownFrameOfReference) {
      return this.knownFrameOfReference;
    }
    const volume = this.labelmapVolume();
    const imageIds = volume?.imageIds || [];
    const image = imageIds.length ? cache.getImage(imageIds[0]) : null;
    const candidates = [
      volume?.metadata?.FrameOfReferenceUID,
      image?.referencedImageId &&
        cornerstone.metaData.get('imagePlaneModule', image.referencedImageId)?.frameOfReferenceUID,
      imageIds[0] && cornerstone.metaData.get('imagePlaneModule', imageIds[0])?.frameOfReferenceUID,
    ];
    return candidates.find(Boolean) || null;
  };

  // One line describing segmentation "1" and every viewport - for debugging,
  // type ildSegState() in the browser console.
  describeSegmentationState = () => {
    const { segmentationService, cornerstoneViewportService, viewportGridService } =
      this.props.servicesManager.services;
    const out: any = {};
    try {
      const seg = segmentationService.getSegmentation('1');
      out.segmentation = !!seg;
      out.representationData = seg ? Object.keys(seg.representationData || {}) : [];
      let volume = null;
      try {
        volume = this.labelmapVolume();
      } catch (e) {
        out.volumeError = String(e);
      }
      out.volumeId = volume?.volumeId || null;
      out.volumeInCache = !!(volume?.volumeId && cache.getVolume(volume.volumeId));
      out.frameOfReference = this.segmentationFrameOfReference();
      out.viewportsWithSegmentation = seg ? segmentationService.getViewportIdsWithSegmentation('1') : [];
      out.viewports = Array.from(viewportGridService.getState().viewports.keys()).map((id: string) => {
        const viewport = cornerstoneViewportService.getCornerstoneViewport(id) as any;
        let reps = [];
        try {
          reps = seg ? segmentationService.getSegmentationRepresentations(id, { segmentationId: '1' }) || [] : [];
        } catch (e) {
          reps = [String(e)];
        }
        return {
          id,
          type: viewport?.type || 'none',
          frameOfReference: viewport?.getFrameOfReferenceUID?.() || null,
          representations: reps.map((r) => (typeof r === 'string' ? r : `${r.type}${r.visible === false ? ' (hidden)' : ''}${r.active ? ' active' : ''}`)),
          actors: (viewport?.getActors?.() || []).map((a) => a.representationUID || a.referencedId || a.uid),
        };
      });
    } catch (e) {
      out.error = String(e);
    }
    return JSON.stringify(out);
  };

  restoreSegmentationOnViewports = async () => {
    const { segmentationService, cornerstoneViewportService, viewportGridService } =
      this.props.servicesManager.services;
    try {
      if (!segmentationService.getSegmentation('1')) {
        return;
      }
      const viewportIds = Array.from(viewportGridService.getState().viewports.keys()) as string[];
      const frameOfReference = this.segmentationFrameOfReference();
      if (!frameOfReference) {
        console.warn('Segmentation: could not tell which scan it belongs to - not re-adding it to the viewports');
        return;
      }
      for (const viewportId of viewportIds) {
        const viewport = cornerstoneViewportService.getCornerstoneViewport(viewportId);
        if (!viewport) {
          continue; // not rendered yet
        }
        if (viewport.getFrameOfReferenceUID?.() !== frameOfReference) {
          continue; // a different scan
        }
        const types = (segmentationService.getSegmentationRepresentations(viewportId, { segmentationId: '1' }) || [])
          .map((r) => r.type);
        if (viewport.type === 'volume3d') {
          // A 3D view can only draw surfaces. When the segmentation is first
          // created with only the 3D view open, OHIF gives it the labelmap
          // representation there - nothing is drawn. Swap it for the surface.
          if (types.includes(Enums.SegmentationRepresentations.Labelmap)) {
            segmentationService.removeSegmentationRepresentations(viewportId, {
              segmentationId: '1',
              type: Enums.SegmentationRepresentations.Labelmap,
            });
          }
          if (!types.includes(Enums.SegmentationRepresentations.Surface)) {
            await segmentationService.addSegmentationRepresentation(viewportId, {
              segmentationId: '1',
              type: Enums.SegmentationRepresentations.Surface,
            });
            console.info(`Segmentation shown as 3D surfaces on viewport ${viewportId}`);
          }
          continue;
        }
        // Back from the 3D layout, OHIF puts the 3D surface representation on
        // the 2D viewports (same saved presentation) - which they can't show.
        // Swap it for the labelmap.
        if (types.includes(Enums.SegmentationRepresentations.Surface)) {
          segmentationService.removeSegmentationRepresentations(viewportId, {
            segmentationId: '1',
            type: Enums.SegmentationRepresentations.Surface,
          });
          removeSurfaceActors(viewport);
        }
        if (types.includes(Enums.SegmentationRepresentations.Labelmap)) {
          continue;
        }
        await segmentationService.addSegmentationRepresentation(viewportId, {
          segmentationId: '1',
          type: Enums.SegmentationRepresentations.Labelmap,
        });
        console.info(`Segmentation shown again on viewport ${viewportId}`);
      }
    } catch (e) {
      console.warn('Could not show the segmentation on all viewports', e);
    }
  };

  onOptionsConfig = () => {
    return this.state.options;
  };

  // Saves go to the server, in the logged-in user's own store (one file per
  // save, tag 'save-<timestamp>'), so they can be loaded again from any device
  // (Load dialog) and Regional Stats reads them (backend/lib/regional_stats.py).
  onSaveSegmentation = async (encoded) => {
    // Shown at once, then replaced in place (same id) by the result.
    const nid = `save-${Date.now()}`;
    this.notification.show({ id: nid, title: 'MONAI Label', message: 'Saving segmentation on the server...', type: 'loading' });
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the toast paint first
    const saved = await this.saveToServer(encoded);
    if (saved === null) {
      this.notification.hide(nid);
      return;
    }
    this.notification.show({
      id: nid,
      title: 'MONAI Label',
      message: saved ? 'Segmentation saved on the server' : 'Saving failed - please try again',
      type: saved ? 'success' : 'error',
      duration: saved ? 4000 : 10000,
    });
  };

  // Auto-fills the confirm dialog from the current segmentation state:
  // whichever model most recently ran (onModelUsed), and whichever classes
  // actually have voxels right now. The labelmap is encoded once here and the
  // same upload is sent on confirm.
  onClickSaveSegmentation = (e) => {
    e.preventDefault();
    const encoded = this.encodeSegmentation();
    if (!encoded) {
      return;
    }
    const { uiDialogService } = this.props.servicesManager.services;
    const classes = encoded.classes.map((c) => c.name);
    saveSegmentationDialog(uiDialogService, { model: this.lastUsedModel, classes }, () => {
      this.onSaveSegmentation(encoded);
    });
  };

  // The current segmentation in its light upload form (utils/labelmapRle.js)
  // plus what the server needs to write the stored .nrrd: geometry, and the
  // classes with voxels as {name, index, color}. Voxel indices are only
  // meaningful within one session (the alphabetical union of whatever models
  // the server has loaded - see onInfo), so the file records each class's NAME
  // next to its index; onImportSegmentationFile remaps by name.
  // null if there's nothing to save (already reported).
  encodeSegmentation = () => {
    const { segmentationService } = this.props.servicesManager.services;
    const volumeLoadObject = this.labelmapVolume();
    const scalarData = volumeLoadObject ? copyLabelmap(volumeLoadObject) : null;
    const { displaySet } = this.getActiveViewportInfo();
    const nothing = () => {
      this.notification.show({ title: 'MONAI Label', message: 'Nothing to save yet', type: 'warning', duration: 4000 });
      return null;
    };
    if (!scalarData || !displaySet) {
      return nothing();
    }

    const { parts, seen } = encodeLabelmap(scalarData);
    const { info } = currentSegmentsInfo(segmentationService);
    const classes = Object.keys(info)
      .map((name) => ({ name, index: info[name].segmentIndex, color: info[name].color }))
      .filter((c) => c.index > 0 && c.index < 256 && seen[c.index])
      .sort((a, b) => a.index - b.index);
    if (!classes.length) {
      return nothing();
    }

    return {
      parts,
      classes,
      displaySet,
      geometry: {
        sizes: Array.from(volumeLoadObject.dimensions),
        spacing: Array.from(volumeLoadObject.spacing),
        direction: Array.from(volumeLoadObject.direction),
        origin: Array.from(volumeLoadObject.origin),
      },
    };
  };

  // Stores the current segmentation on the server under its own
  // 'save-<timestamp>' tag; the server writes the .nrrd (backend/lib/label_upload.py).
  // Returns true/false, or null if there was nothing to save (already
  // reported); callers own the success/failure notification.
  // overrides (the automated pipeline): {model, results, editedByHand} in
  // place of the last used model, every tab's results and the edit history.
  saveToServer = async (
    encoded = this.encodeSegmentation(),
    overrides: { model?: string; results?: any; editedByHand?: boolean } = {}
  ) => {
    if (!encoded) {
      return null;
    }
    const savedAt = new Date();
    const { displaySet } = encoded;
    try {
      const body = await compressIfSupported(new Blob(encoded.parts));
      const response = await this.client().save_label(
        displaySet.SeriesInstanceUID,
        body,
        {
          model: overrides.model ?? (this.lastUsedModel || ''),
          classes: encoded.classes,
          geometry: encoded.geometry,
          study_instance_uid: displaySet.StudyInstanceUID,
          series_instance_uid: displaySet.SeriesInstanceUID,
          saved_at: savedAt.toISOString(),
          // The tabs' result tables (Airway Split, Fissure Analysis, ...).
          results: overrides.results ?? this.savedResults(),
          // Hand edits (brush) since loading, or in a loaded save: the report's summary.
          edited_by_hand: overrides.editedByHand ?? (this.loadedEditedByHand || annotationHistory.hasManualEdits()),
        },
        `save-${savedAt.getTime()}`,
        'label.ildrle'
      );
      if (response.status !== 200) {
        console.error('Failed to save segmentation to the server', response);
        return false;
      }
      return true;
    } catch (e) {
      console.error('Failed to save segmentation to the server', e);
      return false;
    }
  };

  // Loads several saves layered into one (server: merge_saved_labels) -
  // largest underneath, or `top` (a save's tag) on top - and remembers them so
  // the panel's "Merged layers" box can switch which one is on top.
  loadMerged = async (seriesUID, saves, top) => {
    const nid = `load-${Date.now()}`;
    this.notification.show({ id: nid, title: 'MONAI Label', message: `Merging ${saves.length} saved segmentations...`, type: 'loading' });
    try {
      const r = await this.client().download_label_merged(seriesUID, saves.map(s => s.tag), top);
      if (r.status !== 200) {
        throw new Error(describeError(r));
      }
      const meta = JSON.parse(r.headers?.['x-label-meta'] || '{}');
      const total = (meta.sizes || []).reduce((a, b) => a * b, 1);
      const onTop = saves.find(s => s.tag === meta.top);
      await this.onImportSegmentationFile(
        { name: `${saves.length} saves merged${onTop ? ` (${onTop.model || 'manual'} on top)` : ''}` },
        {
          fromServer: true,
          nid,
          mergedLayers: { seriesUID, saves, top: meta.top || null },
          loadedTags: saves.map(s => s.tag),
          loaded: {
            sizes: meta.sizes || [],
            keys: meta.keys || {},
            decode: (lut) => decodeLabelmap(r.data as ArrayBuffer, total, lut).data,
          },
        }
      );
      // The saves' result tables (Fissure Analysis, Airway Split, ...): each
      // tab's from the save on top if it has one, else from the newest save
      // that has one.
      const byPriority = [
        ...(onTop ? [onTop] : []),
        ...[...saves].sort((a, b) => (b.savedAt?.getTime() ?? 0) - (a.savedAt?.getTime() ?? 0)),
      ];
      const results = {};
      for (const save of byPriority) {
        for (const [tab, value] of Object.entries(save.results || {})) {
          if (results[tab] == null && value != null) {
            results[tab] = value;
          }
        }
      }
      this.setState({ results });
      this.loadedEditedByHand = saves.some((s) => s.editedByHand);
    } catch (err) {
      this.notification.hide(nid);
      this.notification.show({
        title: 'MONAI Label',
        message: `Merging the saved segmentations failed: ${err?.message || err}`,
        type: 'error',
        duration: 8000,
      });
    }
  };

  // "Merged layers" box: puts another of the merged saves on top. Rebuilt from
  // the saves, so edits made since loading would be lost - ask first.
  onMergedTopChange = (tag) => {
    const merged = this.state.mergedLayers;
    if (!merged || merged.top === tag) {
      return;
    }
    if (
      annotationHistory.hasEdits() &&
      !window.confirm(
        'Changing which layer is on top reloads the merged saves, so your edits since loading ' +
          'them are lost (save first to keep them). Continue?'
      )
    ) {
      return;
    }
    this.loadMerged(merged.seriesUID, merged.saves, tag);
  };

  // Export DICOM SEG (header button): the current segmentation as a standard
  // DICOM Segmentation of the open scan - downloaded, or stored in the user's
  // Orthanc next to the scan (utils/dicomSegExport.js).
  onClickExportDicomSeg = (e) => {
    e.preventDefault();
    const volume = this.labelmapVolume();
    const { displaySet } = this.getActiveViewportInfo();
    const present = volume ? presentSegmentValues(volume) : null;
    const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
    const classes = Object.keys(info).filter((name) => present?.[info[name].segmentIndex]);
    if (!displaySet || !classes.length) {
      this.notification.show({ title: 'DICOM SEG', message: 'Nothing to export yet - run a model or draw on this scan first', type: 'warning', duration: 5000 });
      return;
    }
    const { uiDialogService } = this.props.servicesManager.services;
    exportDicomSegDialog(
      uiDialogService,
      { classes, seriesDescription: displaySet.SeriesDescription },
      (where) => this.exportDicomSeg(where)
    );
  };

  // The CT slice (its DICOM header) under each slice of the labelmap volume.
  sliceInstances = (volume) =>
    (volume?.imageIds || []).map((id, z) => {
      const refId = (cache.getImage(id) as any)?.referencedImageId;
      const instance = refId && cornerstone.metaData.get('instance', refId);
      if (!instance?.ImagePositionPatient || !instance?.SOPInstanceUID) {
        throw new Error(`the scan's DICOM header for slice ${z + 1} is not loaded`);
      }
      return instance;
    });

  // DICOM SEG series in the study that were made on this series (OHIF has
  // already read their headers), newest first - for the Load dialog.
  studyDicomSegs = (seriesUID: string): StudyDicomSeg[] => {
    const { displaySetService } = this.props.servicesManager.services;
    const parseDate = (d, t) => {
      const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(d || ''));
      if (!m) {
        return null;
      }
      const tt = String(t || '').padEnd(6, '0');
      return new Date(+m[1], +m[2] - 1, +m[3], +tt.slice(0, 2), +tt.slice(2, 4), +tt.slice(4, 6));
    };
    return displaySetService
      .getActiveDisplaySets()
      .filter((ds) => ds.Modality === 'SEG' && ds.referencedSeriesInstanceUID === seriesUID)
      .map((ds) => {
        const inst = ds.instance || {};
        return {
          displaySetInstanceUID: ds.displaySetInstanceUID,
          description: ds.SeriesDescription || inst.SeriesDescription || '',
          date: parseDate(inst.ContentDate || inst.SeriesDate, inst.ContentTime || inst.SeriesTime),
          segments: [].concat(inst.SegmentSequence || []).map((sg) => sg.SegmentLabel).filter(Boolean),
        };
      })
      .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
  };

  // Loads a DICOM SEG from the study into the labelmap (utils/dicomSegImport.js)
  // through the same path as a saved segmentation, so it is editable, undoable,
  // stored on the server and measurable like any other.
  loadDicomSeg = async (item: StudyDicomSeg) => {
    const nid = `load-${Date.now()}`;
    const toast = { id: nid, title: 'DICOM SEG' };
    this.notification.show({ ...toast, message: 'Loading the DICOM SEG...', type: 'loading' });
    try {
      const { displaySetService, userAuthenticationService } = this.props.servicesManager.services;
      const segDisplaySet = displaySetService.getDisplaySetByUID(item.displaySetInstanceUID);
      const { dicomLoaderService } = this.props.extensionManager.getModuleEntry(
        '@ohif/extension-cornerstone.utilityModule.common'
      ).exports;
      const buffer = await dicomLoaderService.findDicomDataPromise(
        segDisplaySet,
        null,
        userAuthenticationService.getAuthorizationHeader()
      );
      const seg = readDicomSeg(buffer);

      await this.ensureSegmentation();
      const volume = this.labelmapVolume();
      const { displaySet } = this.getActiveViewportInfo();
      if (!volume?.dimensions || !displaySet) {
        throw new Error('open the scan in a 2D view first');
      }
      const slices = this.sliceInstances(volume).map((inst) => ({
        sopUID: inst.SOPInstanceUID,
        position: inst.ImagePositionPatient.map(Number),
      }));
      const unplaced = frameSlices(seg, slices).filter((z) => z < 0).length;
      if (unplaced === seg.frames.length) {
        throw new Error('it was made on a different scan - none of its frames are on a slice of the open one');
      }
      if (unplaced) {
        console.warn(`DICOM SEG: ${unplaced} of ${seg.frames.length} frames are not on a slice of the open scan`);
      }
      const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
      const match = matchSegmentsToClasses(seg.segments, Object.keys(info));
      const dims = Array.from(volume.dimensions) as number[];
      await this.onImportSegmentationFile(
        { name: item.description || 'the DICOM SEG' },
        {
          nid,
          loaded: {
            sizes: dims,
            keys: {
              series_instance_uid: seg.referencedSeriesUID || displaySet.SeriesInstanceUID,
              // Matched segments under their class name, the rest under
              // their own label (reported as skipped).
              classes: JSON.stringify(
                seg.segments.filter((sg) => sg.number < 256).map((sg) => ({ name: match[sg.number] || sg.label, index: sg.number }))
              ),
            },
            decode: (lut) => decodeDicomSegToVolume(seg, slices, dims, lut).data,
          },
        }
      );
    } catch (err) {
      console.error('DICOM SEG load failed', err);
      this.notification.show({ ...toast, message: `Could not load the DICOM SEG: ${err?.message || err}`, type: 'error', duration: 10000 });
    }
  };

  // Which model made a class, for the SEG's "algorithm" - the last model run
  // if it makes that class, else any model that does; null = drawn by hand
  // (no model run or loaded in this session).
  algorithmFor = (name: string): string | null => {
    if (!this.lastUsedModel) {
      return null;
    }
    if (FISSURE_CLASSES.includes(name)) {
      return 'ILD-SemiSegTool Fissure Analysis';
    }
    if (name === 'trachea' || name === 'bronchi') {
      return 'ILD-SemiSegTool Airway Split';
    }
    const byModel = this.state.info?.modelLabelNames || {};
    const model = byModel[this.lastUsedModel]?.includes(name)
      ? this.lastUsedModel
      : Object.keys(byModel).find((m) => byModel[m].includes(name));
    return model ? `ILD-SemiSegTool ${model}` : null;
  };

  exportDicomSeg = async (where: 'download' | 'store') => {
    const nid = `dicomseg-${Date.now()}`;
    const toast = { id: nid, title: 'DICOM SEG' };
    this.notification.show({ ...toast, message: 'Building the DICOM SEG...', type: 'loading' });
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the toast paint first
    try {
      const volume = this.labelmapVolume();
      const { displaySet } = this.getActiveViewportInfo();
      const ids = volume?.imageIds;
      const arrays = volume ? sliceArrays(volume) : null;
      if (!ids?.length || !arrays) {
        throw new Error('the segmentation is not available slice by slice - open the scan in a 2D view first');
      }
      const slices = this.sliceInstances(volume).map((instance, z) => ({ instance, labels: arrays[z] }));
      const { info } = currentSegmentsInfo(this.props.servicesManager.services.segmentationService);
      const segments = Object.keys(info).map((name) => ({
        index: info[name].segmentIndex,
        name,
        color: info[name].color || this.segmentColor(name),
        algorithmName: this.algorithmFor(name),
      }));
      let creator = '';
      try {
        creator = (await (await fetch('/whoami', { cache: 'no-store' })).text()).trim().slice(0, 64);
      } catch (err) {
        creator = '';
      }
      const { dataset, segments: count } = buildDicomSeg(slices, segments, {
        SeriesDescription: `ILD segmentation - ${displaySet.SeriesDescription || 'scan'}`.slice(0, 64),
        ContentCreatorName: creator,
      });

      if (where === 'download') {
        const url = URL.createObjectURL(dicomSegBlob(dataset));
        const link = document.createElement('a');
        link.href = url;
        link.download = `segmentation_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.dcm`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        this.notification.show({ ...toast, message: `DICOM SEG downloaded (${count} segments)`, type: 'success', duration: 4000 });
        return;
      }
      const [dataSource] = this.props.extensionManager.getActiveDataSource();
      await dataSource.store.dicom(dataset);
      // Shows it in the study's series list right away (OHIF's own storeSegmentation does the same).
      dataset.wadoRoot = dataSource.getConfig().wadoRoot;
      DicomMetadataStore.addInstances([dataset], true);
      this.notification.show({ ...toast, message: `DICOM SEG saved to the study list (${count} segments)`, type: 'success', duration: 5000 });
    } catch (err) {
      console.error('DICOM SEG export failed', err);
      this.notification.show({ ...toast, message: `DICOM SEG export failed: ${err?.message || err}`, type: 'error', duration: 10000 });
    }
  };

  // Opens the list of this series' saves on the server (Load / Download /
  // Delete each), which also offers loading a .nrrd file from the computer.
  // Shows one server save in the viewer (Load dialog, Report section's Load),
  // with its result tables. save: {tag, savedAt?, results?, editedByHand?}.
  loadSave = async (
    seriesUID: string,
    save: { tag: string; savedAt?: Date | null; results?: any; editedByHand?: boolean }
  ): Promise<boolean> => {
    const nid = `load-${Date.now()}`;
    this.notification.show({ id: nid, title: 'MONAI Label', message: 'Loading segmentation...', type: 'loading' });
    try {
      // Run-length encoded by the server (lib/user_context.py), so the
      // browser never decompresses the whole volume itself.
      const r = await this.client().download_label_rle(seriesUID, save.tag);
      if (r.status !== 200) {
        throw new Error(describeError(r));
      }
      const meta = JSON.parse(r.headers?.['x-label-meta'] || '{}');
      const total = (meta.sizes || []).reduce((a, b) => a * b, 1);
      const ok = await this.onImportSegmentationFile(
        { name: `the save from ${save.savedAt?.toLocaleString() ?? save.tag}` },
        {
          fromServer: true,
          loadedTags: [save.tag],
          nid,
          loaded: {
            sizes: meta.sizes || [],
            keys: meta.keys || {},
            decode: (lut) => decodeLabelmap(r.data as ArrayBuffer, total, lut).data,
          },
        }
      );
      if (!ok) {
        return false; // onImportSegmentationFile said why
      }
      // That save's result tables (none for saves made before they were stored).
      this.setState({ results: save.results || {} });
      this.loadedEditedByHand = !!save.editedByHand;
      return true;
    } catch (err) {
      this.notification.hide(nid);
      this.notification.show({
        title: 'MONAI Label',
        message: `Loading the segmentation failed: ${err?.message || err}`,
        type: 'error',
        duration: 8000,
      });
      return false;
    }
  };

  onClickLoadSegmentation = async (e) => {
    e?.preventDefault();
    const { displaySet } = this.getActiveViewportInfo();
    if (!displaySet) {
      return;
    }
    const seriesUID = displaySet.SeriesInstanceUID;
    const response = await this.client().list_labels(seriesUID);
    if (response.status !== 200) {
      // 404/500 here usually just means nothing was ever saved or run for this
      // series on the server yet - still offer loading from a file.
      console.warn('Could not list saved segmentations', response);
    }
    const saves: SavedSegmentation[] = (response.status === 200 ? response.data : [])
      .filter(({ tag }) => tag.startsWith('save-'))
      .map(({ tag, info }) => {
        const ms = Number(tag.slice('save-'.length));
        return {
          tag,
          model: info?.model,
          classes: info?.classes,
          results: info?.results,
          editedByHand: info?.edited_by_hand === 'yes',
          savedAt: info?.saved_at ? new Date(info.saved_at) : Number.isFinite(ms) ? new Date(ms) : null,
        };
      })
      .sort((a, b) => (b.savedAt?.getTime() ?? 0) - (a.savedAt?.getTime() ?? 0));

    const fetchSave = async (save: SavedSegmentation) => {
      const r = await this.client().download_label(seriesUID, save.tag);
      if (r.status !== 200) {
        throw new Error(describeError(r));
      }
      return r.data as ArrayBuffer;
    };
    const name = (save: SavedSegmentation) => {
      const d = save.savedAt || new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return (
        `segmentation_${save.model || 'manual'}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
        `-${pad(d.getHours())}${pad(d.getMinutes())}.nrrd`
      );
    };
    const failed = (what: string, err) =>
      this.notification.show({
        title: 'MONAI Label',
        message: `${what} failed: ${err?.message || err}`,
        type: 'error',
        duration: 8000,
      });

    const { uiDialogService } = this.props.servicesManager.services;
    const loadedTags = this.loadedSaves?.seriesUID === seriesUID ? this.loadedSaves.tags : [];
    loadSegmentationDialog(uiDialogService, saves, {
      onLoad: (save) => this.loadSave(seriesUID, save),
      onLoadMerged: picked => this.loadMerged(seriesUID, picked, null),
      onDownload: async save => {
        try {
          const buffer = await fetchSave(save);
          const url = URL.createObjectURL(new Blob([buffer], { type: 'application/octet-stream' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = name(save);
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (err) {
          failed('Downloading', err);
        }
      },
      onDelete: async save => {
        const r = await this.client().remove_label(seriesUID, save.tag);
        if (r.status !== 200) {
          failed('Deleting', describeError(r));
        } else {
          this.notification.show({ title: 'MONAI Label', message: 'Saved segmentation deleted', type: 'success', duration: 3000 });
        }
        this.onClickLoadSegmentation(null); // reopen with the updated list
      },
      onDeleteMany: async (picked) => {
        const nid = `delete-${Date.now()}`;
        this.notification.show({ id: nid, title: 'MONAI Label', message: `Deleting ${picked.length} saved segmentations...`, type: 'loading' });
        let errors = 0;
        let lastError = '';
        for (const save of picked) {
          const r = await this.client().remove_label(seriesUID, save.tag);
          if (r.status !== 200) {
            errors++;
            lastError = describeError(r);
          }
        }
        const deleted = picked.length - errors;
        this.notification.show({
          id: nid,
          title: 'MONAI Label',
          message: errors
            ? `Deleted ${deleted} of ${picked.length} - ${errors} failed: ${lastError}`
            : `${deleted} saved segmentation${deleted === 1 ? '' : 's'} deleted`,
          type: errors ? 'error' : 'success',
          duration: errors ? 8000 : 3000,
        });
        this.actions['report']?.current?.refresh?.();
        this.onClickLoadSegmentation(null); // reopen with the updated list
      },
      onLoadDicomSeg: (seg) => this.loadDicomSeg(seg),
      onLoadFile: () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.nrrd';
        input.onchange = () => {
          const file = input.files?.[0];
          if (file) {
            const nid = `load-${Date.now()}`;
            this.notification.show({ id: nid, title: 'MONAI Label', message: 'Loading segmentation...', type: 'loading' });
            // let the toast paint before the file is read and decoded
            setTimeout(() => this.onImportSegmentationFile(file, { nid }), 50);
          }
        };
        input.click();
      },
    }, loadedTags, this.studyDicomSegs(seriesUID));
  };

  // Loads a segmentation saved via saveToServer - from the server, or
  // a downloaded .nrrd on this or any other device. Also accepts a plain uint8
  // label NRRD without this tool's metadata (e.g. one written by another
  // tool, or a server save from before the header was added), in which case
  // voxel values are taken as this session's segment indices.
  // fromServer: it is already stored there, so don't save it again.
  // `loaded` (a save from the server - see onClickLoadSegmentation):
  // {sizes, keys, decode(lut)} with the voxels still run-length encoded, so
  // they're rebuilt and remapped in one pass of block fills. Without it, `file`
  // is a .nrrd from the computer, parsed here.
  // `nid`: id of a "Loading..." toast already showing - the result replaces it.
  onImportSegmentationFile = async (
    file,
    { fromServer = false, loaded = null, nid = null, mergedLayers = null, loadedTags = null } = {}
  ) => {
    const toast = { title: 'MONAI Label', ...(nid ? { id: nid } : {}) };
    const fail = (message) => this.notification.show({ ...toast, message, type: 'error', duration: 8000 });

    if (!loaded) {
      try {
        const ret = SegmentationReader.parseNrrdData(await file.arrayBuffer());
        const data = new Uint8Array(ret.image);
        loaded = {
          sizes: ret.header.sizes || [],
          keys: ret.header.keys || {},
          decode: (lut) => {
            const out = new Uint8Array(data.length);
            for (let i = 0; i < data.length; i++) {
              out[i] = lut[data[i]];
            }
            return out;
          },
        };
      } catch (err) {
        console.error('Failed to parse loaded segmentation', err);
        fail(`${file.name} is not a readable NRRD segmentation file`);
        return;
      }
    }

    const { segmentationService } = this.props.servicesManager.services;
    const dbg = (step, extra = {}) => {
      const seg = cornerstoneTools.segmentation.state.getSegmentation('1') as any;
      const { viewportGridService, cornerstoneViewportService } = this.props.servicesManager.services;
      const vps = Array.from(viewportGridService.getState().viewports.keys()).map((id: string) => {
        const vp = cornerstoneViewportService.getCornerstoneViewport(id) as any;
        const reps = (segmentationService.getSegmentationRepresentations(id, { segmentationId: '1' }) || []).map((r) => r.type);
        return `${id}:${vp?.type}:[${reps}]:actors=${vp?.getActors?.()?.length}`;
      });
      console.error('[ild-debug load3d]', step, JSON.stringify({
        segExists: !!seg,
        labelmapImageIds: seg?.representationData?.Labelmap?.imageIds?.length,
        volumeId: seg?.representationData?.Labelmap?.volumeId,
        volume: !!this.labelmapVolume(),
        surfaceGeometries: seg?.representationData?.Surface?.geometryIds?.size,
        has2D: this.has2DViewport(),
        vps,
        ...extra,
      }));
    };
    dbg('before ensureSegmentation');
    await this.ensureSegmentation();
    dbg('after ensureSegmentation');
    const volumeLoadObject = this.labelmapVolume();
    const { displaySet } = this.getActiveViewportInfo();
    const sizes = loaded.sizes;
    const dims = volumeLoadObject?.dimensions || [];
    if (
      !volumeLoadObject?.voxelManager ||
      sizes.length !== dims.length ||
      sizes.some((s, i) => s !== dims[i])
    ) {
      fail(
        `${file.name} does not match the open image (file ${sizes.join('x') || '?'}, ` +
          `image ${dims.join('x') || '?'}) - open the series it was saved from`
      );
      return;
    }

    const keys = loaded.keys;
    if (
      keys.series_instance_uid &&
      displaySet &&
      keys.series_instance_uid !== displaySet.SeriesInstanceUID &&
      !window.confirm(
        `${file.name} was saved from a different series than the one open now. ` +
          'Its size matches, but the anatomy may not. Load it anyway?'
      )
    ) {
      if (nid) {
        this.notification.hide(nid);
      }
      return;
    }

    const { info } = currentSegmentsInfo(segmentationService);
    const lookup = new Uint8Array(256);
    const missing = [];
    let fileClasses = null;
    try {
      fileClasses = keys.classes ? JSON.parse(keys.classes) : null;
    } catch (err) {
      console.warn('Ignoring unreadable class list in loaded segmentation', err);
    }
    if (Array.isArray(fileClasses)) {
      for (const { name, index } of fileClasses) {
        const target = info[name]?.segmentIndex;
        if (target) {
          lookup[index] = target;
        } else {
          missing.push(name);
        }
      }
    } else {
      Object.values(info).forEach(({ segmentIndex }: any) => {
        lookup[segmentIndex] = segmentIndex;
      });
    }

    let remapped;
    try {
      remapped = loaded.decode(lookup);
    } catch (err) {
      console.error('Failed to decode loaded segmentation', err);
      fail(`${file.name} could not be read: ${err?.message || err}`);
      return;
    }

    // This is a wholesale state install, not a user edit - see
    // resetBaseline's own comment for why undo shouldn't be able to step
    // back past it to whatever segmentation existed before.
    annotationHistory.installState(() => writeLabelmap(volumeLoadObject, remapped), remapped);
    dbg('after write', { written: remapped.reduce((n, v) => n + (v ? 1 : 0), 0), present: Array.from(presentSegmentValues(volumeLoadObject) || []).map((v, i) => (v ? i : 0)).filter(Boolean) });
    setTimeout(() => dbg('2 s after write'), 2000);
    setTimeout(() => dbg('8 s after write'), 8000);
    // A class picked in Annotation Tools for the previous segmentation
    // doesn't carry over to this one.
    this.actions['semisegmentation']?.current?.onSegmentationReplaced?.();
    // The "Merged layers" box only applies to what was just merged.
    this.setState({ mergedLayers });
    this.loadedSaves = loadedTags && displaySet ? { seriesUID: displaySet.SeriesInstanceUID, tags: loadedTags } : null;
    if (keys.model) {
      // Later saves and Regional Stats then attribute this segmentation to
      // the model that originally produced it.
      this.lastUsedModel = keys.model;
    }

    await this.waitFor3DSurfaces(toast);

    // A file from the computer is stored on the server too, so it shows up
    // in the Load list and Regional Stats can use it.
    const synced = fromServer ? true : await this.saveToServer();

    const source = keys.model ? ` (model: ${keys.model})` : '';
    const problems = [
      missing.length ? `skipped classes this server has no model for: ${missing.join(', ')}` : '',
      synced ? '' : "storing it on the server failed, so it won't be in the Load list or Regional Stats",
    ].filter(Boolean);
    this.notification.show({
      ...toast,
      message: problems.length
        ? `Loaded ${file.name}${source}, but ${problems.join('; ')}`
        : `Loaded ${file.name}${source}`,
      type: problems.length ? 'warning' : 'success',
      duration: problems.length ? 10000 : 4000,
    });
    return true; // loaded (the early returns above: not loaded)
  };

  resetSegmentation = () => {
    const { segmentationService } = this.props.servicesManager.services;
    const volumeLoadObject = this.labelmapVolume();
    if (!volumeLoadObject) {
      return;
    }
    const [width, height, depth] = volumeLoadObject.dimensions || [];
    if (!depth) {
      return;
    }
    writeLabelmap(volumeLoadObject, new Uint8Array(width * height * depth));
    this.actions['semisegmentation']?.current?.onSegmentationReplaced?.();
  };

  render() {
    const { isDataReady } = this.state;
    return (
      <div className="monaiLabelPanel">
        <br style={{ margin: '3px' }} />

        <SettingsTable ref={this.settings} onInfo={this.onInfo} />
        {isDataReady && (
          <div style={{ color: 'white' }}>
            <p className="subtitle">{this.state.info.data.name}</p>
            <hr className="separator" />
            <div className="headerToolbar">
            <a
              href="#"
              onClick={this.openConfigurations}
              title="Options / Configurations"
              aria-label="Options / Configurations"
              className="headerIconLink"
            >
              <Icon name="icon-settings" width="20px" height="20px" />
              <span className="headerIconCaption">Options</span>
            </a>
            <a
              href="#"
              onClick={this.onClickSaveSegmentation}
              title="Save Segmentation (on the server)"
              aria-label="Save Segmentation"
              className="headerIconLink"
            >
              <SaveIcon />
              <span className="headerIconCaption">Save</span>
            </a>
            <a
              href="#"
              onClick={this.onClickLoadSegmentation}
              title="Load Segmentation (saved on the server, or a .nrrd file)"
              aria-label="Load Segmentation"
              className="headerIconLink"
            >
              <LoadIcon />
              <span className="headerIconCaption">Load</span>
            </a>
            <a
              href="#"
              onClick={this.onClickExportDicomSeg}
              title="Export DICOM SEG (download, or save next to the scan in the study list)"
              aria-label="Export DICOM SEG"
              className="headerIconLink"
            >
              <ExportIcon />
              <span className="headerIconCaption">Export</span>
            </a>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                this.setState({ showOpacity: !this.state.showOpacity });
              }}
              title="3D view: opacity of each class"
              aria-label="3D opacity"
              className={`headerIconLink${this.state.showOpacity ? ' headerIconActive' : ''}`}
            >
              <CubeIcon />
              <span className="headerIconCaption">3D</span>
            </a>
            </div>
            {this.state.showOpacity && (
              <SurfaceOpacity
                segmentationService={this.props.servicesManager.services.segmentationService}
                labelmapVolume={this.labelmapVolume}
                modelLabelNames={this.state.info?.modelLabelNames || {}}
              />
            )}
            <hr className="separator" />
            {this.state.mergedLayers && (
              <div className="mergedLayers">
                <div className="mergedLayersTitle">Merged layers - on top:</div>
                {this.state.mergedLayers.saves.map(save => (
                  <label key={save.tag} className="mergedLayersRow">
                    <input
                      type="radio"
                      name="merged-top"
                      checked={this.state.mergedLayers.top === save.tag}
                      onChange={() => this.onMergedTopChange(save.tag)}
                    />
                    <span>{save.model || 'manual'}</span>
                    <span className="mergedLayersDate">
                      {save.savedAt ? save.savedAt.toLocaleString() : save.tag}
                    </span>
                  </label>
                ))}
                <hr className="separator" />
              </div>
            )}
          </div>
        )}
        {isDataReady && (
          <div className="tabs scrollbar" id="style-3">
            <AutoSegmentation
              presentClasses={this.state.presentClasses}
              ref={this.actions['segmentation']}
              tabIndex={3}
              info={this.state.info}
              client={this.client}
              updateView={this.updateView}
              setBusy={(busy: boolean) => this.setBusy('segmentation', busy)}
              isBusy={!!this.state.busyActions['segmentation']}
              onSelectActionTab={this.onSelectActionTab}
              onOptionsConfig={this.onOptionsConfig}
              getActiveViewportInfo={this.getActiveViewportInfo}
              onModelUsed={this.onModelUsed}
              servicesManager={this.props.servicesManager}
            />
            <RegionalStats
              presentClasses={this.state.presentClasses}
              ref={this.actions['regionalstats']}
              tabIndex={6}
              info={this.state.info}
              client={this.client}
              setBusy={(busy: boolean) => this.setBusy('regionalstats', busy)}
              isBusy={!!this.state.busyActions['regionalstats']}
              result={this.state.results['regionalstats']}
              onResult={(r) => this.setResult('regionalstats', r)}
              onSelectActionTab={this.onSelectActionTab}
              getActiveViewportInfo={this.getActiveViewportInfo}
              servicesManager={this.props.servicesManager}
            />
            <LungDensity
              presentClasses={this.state.presentClasses}
              ref={this.actions['density']}
              tabIndex={9}
              info={this.state.info}
              client={this.client}
              setBusy={(busy: boolean) => this.setBusy('density', busy)}
              isBusy={!!this.state.busyActions['density']}
              result={this.state.results['density']}
              onResult={(r) => this.setResult('density', r)}
              onSelectActionTab={this.onSelectActionTab}
              onAnalyse={this.analyseDensity}
              servicesManager={this.props.servicesManager}
            />
            {this.state.info?.labels?.includes('airway') && (
            <AirwaySplit
              presentClasses={this.state.presentClasses}
              ref={this.actions['airwaysplit']}
              tabIndex={7}
              info={this.state.info}
              client={this.client}
              setBusy={(busy: boolean) => this.setBusy('airwaysplit', busy)}
              isBusy={!!this.state.busyActions['airwaysplit']}
              result={this.state.results['airwaysplit']}
              onResult={(r) => this.setResult('airwaysplit', r)}
              onSelectActionTab={this.onSelectActionTab}
              onSplit={this.splitAirways}
              servicesManager={this.props.servicesManager}
            />
            )}
            {LOBE_CLASSES.every((name) => this.state.info?.labels?.includes(name)) && (
            <FissureAnalysis
              presentClasses={this.state.presentClasses}
              ref={this.actions['fissures']}
              tabIndex={8}
              info={this.state.info}
              client={this.client}
              setBusy={(busy: boolean) => this.setBusy('fissures', busy)}
              isBusy={!!this.state.busyActions['fissures']}
              result={this.state.results['fissures']}
              onResult={(r) => this.setResult('fissures', r)}
              onSelectActionTab={this.onSelectActionTab}
              onAnalyse={this.analyseFissures}
              servicesManager={this.props.servicesManager}
            />
            )}
            <Report
              presentClasses={this.state.presentClasses}
              ref={this.actions['report']}
              tabIndex={10}
              info={this.state.info}
              client={this.client}
              setBusy={(busy: boolean) => this.setBusy('report', busy)}
              isBusy={!!this.state.busyActions['report']}
              result={this.state.results['report']}
              onResult={(r) => this.setResult('report', r)}
              onSelectActionTab={this.onSelectActionTab}
              pipelineSteps={this.pipelineSteps()}
              pipeline={this.state.pipeline}
              serverRuns={this.state.serverRuns}
              onPipelineRun={this.runPipeline}
              onPipelineStop={this.stopPipeline}
              onLoadSave={this.loadSave}
              getActiveViewportInfo={this.getActiveViewportInfo}
              servicesManager={this.props.servicesManager}
            />
            <SemiSegmentation
              presentClasses={this.state.presentClasses}
              ref={this.actions['semisegmentation']}
              tabIndex={4}
              info={this.state.info}
              client={this.client}
              updateView={this.updateView}
              setBusy={(busy: boolean) => this.setBusy('semisegmentation', busy)}
              isBusy={!!this.state.busyActions['semisegmentation']}
              onSelectActionTab={this.onSelectActionTab}
              onOptionsConfig={this.onOptionsConfig}
              getActiveViewportInfo={this.getActiveViewportInfo}
              servicesManager={this.props.servicesManager}
              commandsManager={this.props.commandsManager}
              resetSegmentation={this.resetSegmentation}
              ensureSegmentation={this.ensureSegmentation}
              onModelUsed={this.onModelUsed}
            />
          </div>
        )}
      </div>
    );
  }
}
