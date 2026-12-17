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

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Icon } from '@ohif/ui';
import ModelSelector from '../ModelSelector';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { eventTarget, getEnabledElements } from '@cornerstonejs/core';
import { useActionTab, ActionTabProps } from './useActionTab';
import { SectionSummary } from './SectionBits';
import { BrushHuRangeControl, HU_BRUSH_TOOL, DEFAULT_HU_RANGE, applyHuRange, HuRange } from './BrushHuRange';
import { hideNotification, describeError, runStatusUpdater } from '../../utils/GenericUtils';
import { renderAllViewports } from '../../utils/AnnotationHistory';
import { copyLabelmap, presentSegmentValues, sliceArrays, trackModifiedSlices } from '../../utils/labelmapAccess';

const SHAPE_TOOLS = {
  point: 'ProbeMONAILabel',
  rectangle: 'RectangleROI',
  freehand: 'PlanarFreehandROI',
  // CircularBrush/CircularEraser are cornerstone3D's own labelmap-editing
  // tools (already registered passively in initToolGroups.js for the
  // segmentation toolbox) - reused here rather than built from scratch,
  // since exclude/add for a brush is exactly their existing fill/erase
  // strategy pair.
  brush: 'CircularBrush',
};

// Exclude is a mode, not a fourth shape: it swaps whichever shape tool is
// active for its "exclude" counterpart, so the same point/box/freehand
// interactions draw a region to remove instead of a region to add.
const EXCLUDE_SHAPE_TOOLS = {
  point: 'ProbeMONAILabelExclude',
  rectangle: 'RectangleROIExclude',
  freehand: 'PlanarFreehandROIExclude',
  brush: 'CircularEraser',
};

// Half-width of the local neighborhood a point prompt expands to, matching
// nnU-Net's own XY_MIN_SIZE=96 padding (backend/lib/infers/nnunet.py) -
// keep these in sync, this only affects which merge region gets protected
// on the frontend, not what the backend actually crops/classifies.
const POINT_NEIGHBORHOOD_RADIUS = 48;

// Mirrors sam2_interactive.py's MAX_FRAMES_TO_TRACK (brush edits only - a
// point/box/freehand prompt is tracked as far as the structure goes and marks
// what it didn't reach itself, see onRunInference). SAM2 only ever writes
// (or genuinely decides) anything within this many slices of the prompted
// slice - everywhere else its result array is just a zero-filled
// placeholder that was never inferenced, not an actual "not this class"
// decision. The merge in updateView can't tell those apart on its own, so
// runs against the SAM2 model attach a z range here to keep it from
// overwriting real earlier labels on slices SAM2 never looked at. nnU-Net's
// rectangle/freehand path is deliberately left z-unbounded (see
// nnunet.py's _roi_to_bbox) since its result IS a real full-depth
// classification, not a placeholder.
const SAM2_MAX_FRAMES_TO_TRACK = 60;

// Mirrors sam2_interactive.py's BRUSH_PATCH_MARGIN - a brush stroke is
// already pixel-exact, so this only needs enough room for SAM2 to
// refine/shift slightly slice to slice, not to grow an outline.
const BRUSH_NEIGHBORHOOD_MARGIN = 24;

// Half of nnunet.py's Z_MIN_SIZE - a point's hull is grown from local pixel
// similarity on ONE slice, so (unlike a hand-drawn rectangle/freehand ROI,
// which nnU-Net deliberately classifies through the whole study depth)
// nnU-Net only ever classifies a small z window around that slice for a
// point prompt. Without a matching z bound here, the merge would read every
// slice outside that window - never actually inferenced, just a zero-filled
// placeholder - as "nnU-Net decided background here" and wipe out real,
// unrelated segmentation from earlier runs on those slices.
const POINT_Z_MARGIN = 32;

// Matches initToolGroups.js's own CircularBrush/CircularEraser default -
// this is just the initial value the slider starts at; the tool's actual
// configured size always tracks brushSize state once the component mounts.
const DEFAULT_BRUSH_SIZE = 5;
const MIN_BRUSH_SIZE = 1;
const MAX_BRUSH_SIZE = 20;

const UndoIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="16px"
    height="16px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="9 14 4 9 9 4" />
    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
  </svg>
);

const RedoIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="16px"
    height="16px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="15 14 20 9 15 4" />
    <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
  </svg>
);

const ExcludeIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="16px"
    height="16px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9" />
    <line x1="7" y1="12" x2="17" y2="12" />
  </svg>
);

const ResetIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="16px"
    height="16px"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </svg>
);

// --- Pure helpers (no props/state - hoisted out of the component so they
// aren't recreated every render) ---

// Every tool this panel draws with - any other tool taking the primary
// mouse button (Zoom, Pan, ... from the top toolbar) deselects this panel's.
const PANEL_TOOL_NAMES = new Set([...Object.values(SHAPE_TOOLS), ...Object.values(EXCLUDE_SHAPE_TOOLS), HU_BRUSH_TOOL]);

// huRange: the brush paints only an HU range (BrushHuRange.tsx) - a
// different cornerstone tool; erasing is never limited.
function toolNameFor(shape, excludeMode, huRange = false) {
  if (shape === 'brush' && !excludeMode && huRange) {
    return HU_BRUSH_TOOL;
  }
  return excludeMode ? EXCLUDE_SHAPE_TOOLS[shape] : SHAPE_TOOLS[shape];
}

function segColorToRgb(s) {
  const c = s ? s.color : [0, 0, 0];
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

// {xmin, ymin, xmax, ymax} of a list of [x, y, ...] points - every prompt
// builder below needs this same bounding box (of a point's neighborhood, a
// rectangle's corners, a freehand outline's vertices, or a brush stroke's
// touched pixels), so it's computed in one place instead of being
// re-derived slightly differently at each call site.
function boundsOf(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    xmin: Math.min(...xs),
    ymin: Math.min(...ys),
    xmax: Math.max(...xs),
    ymax: Math.max(...ys),
  };
}

// The plane a shape was drawn in: 0 axial, 1 coronal, 2 sagittal (same
// numbering as sam2_interactive.py's PLANE_ORDERS). PLANE_AXES[axis] picks a
// voxel index [x, y, z] apart into that plane's [column, row, frame] - the
// coordinates the server expects a prompt in.
const PLANE_AXES = { 0: [0, 1, 2], 1: [0, 2, 1], 2: [1, 2, 0] };

// Which plane an annotation was drawn in: the volume axis its view's normal
// runs along (the largest step in index space along the normal).
function planeAxisOf(annotation, worldToIndex): number {
  const normal = annotation.metadata?.viewPlaneNormal;
  const point = annotation.data?.handles?.points?.[0] || annotation.data?.contour?.polyline?.[0];
  if (!normal || !point) {
    return 0;
  }
  const a = worldToIndex(point);
  const b = worldToIndex([point[0] + normal[0], point[1] + normal[1], point[2] + normal[2]]);
  const step = [0, 1, 2].map((i) => Math.abs(b[i] - a[i]));
  const indexAxis = step.indexOf(Math.max(...step)); // 0 x, 1 y, 2 z
  return indexAxis === 2 ? 0 : indexAxis === 1 ? 1 : 2;
}

function toPlane(index: number[], axis: number): number[] {
  return PLANE_AXES[axis].map((i) => index[i]);
}

// For now Annotation Tools offers only these models (if the server has
// them). Empty the list to offer every prompt-capable model again.
const SEMI_SEGMENTATION_MODELS = ['sam2_ild'];

function getModels(info) {
  // Both prompt-driven models can work here: 'deepgrow' (SAM2 - genuine
  // object-mask tracing, single class per run) and 'segmentation' (nnU-Net -
  // classifies the prompted region into all classes at once). Same
  // type-based filtering AutoSegmentation.tsx uses for its own list.
  const all = Object.keys(info.data.models).filter(
    (m) =>
      info.data.models[m].type === 'deepgrow' ||
      info.data.models[m].type === 'segmentation'
  );
  const chosen = all.filter((m) => SEMI_SEGMENTATION_MODELS.includes(m));
  // Never leave the tab without a model if the server lacks the chosen ones.
  return SEMI_SEGMENTATION_MODELS.length && chosen.length ? chosen : all;
}

function isSam2Model(info, model) {
  return model && info.data.models[model]?.type === 'deepgrow';
}

// The classes the annotation model (SAM2) knows - the ILD patterns. Only
// these get the AI tools; every other class is edited with the brush.
function aiClassNames(info): string[] {
  const model = getModels(info)[0];
  const names = (model && info.modelLabelNames[model]) || [];
  return names.filter((name) => name !== 'background');
}

// Names of the segmentation's classes that currently have voxels, sorted.
function activeClassNames(segmentationService, segInfo) {
  const volume = segmentationService?.getSegmentation('1')
    ? segmentationService.getLabelmapVolume('1')
    : null;
  const seen = volume ? presentSegmentValues(volume) : null;
  if (!seen) {
    return [];
  }
  return Object.keys(segInfo)
    .filter((name) => {
      const idx = segInfo[name].segmentIndex;
      return idx > 0 && idx < 256 && seen[idx];
    })
    .sort((a, b) => a.localeCompare(b));
}

// Point/rectangle/freehand prompts (and their exclude shapes) drawn but not
// run yet. Picking the brush clears them: Run sends every drawn shape, so
// leftovers would otherwise be run together with the brush stroke.
function clearShapePrompts() {
  const toolNames = [
    SHAPE_TOOLS.point,
    SHAPE_TOOLS.rectangle,
    SHAPE_TOOLS.freehand,
    EXCLUDE_SHAPE_TOOLS.point,
    EXCLUDE_SHAPE_TOOLS.rectangle,
    EXCLUDE_SHAPE_TOOLS.freehand,
  ];
  removeToolAnnotations(toolNames);
}

// Removes every annotation of these tools, wherever it is stored - by its own
// id, so it doesn't depend on which frame of reference / group it was filed
// under (looking them up by the viewports' frame of reference missed some).
function removeToolAnnotations(toolNames: string[]) {
  const { state } = cornerstoneTools.annotation;
  const all = state.getAllAnnotations?.() || [];
  for (const item of all) {
    if (toolNames.includes(item?.metadata?.toolName) && item.annotationUID) {
      state.removeAnnotation(item.annotationUID);
    }
  }
  renderAllViewports();
}

// Removes the given annotations (prompt shapes a run has used).
function removeAnnotationsByUID(uids: string[]) {
  const { state } = cornerstoneTools.annotation;
  for (const uid of uids) {
    if (uid && state.getAnnotation(uid)) {
      state.removeAnnotation(uid);
    }
  }
  renderAllViewports();
}

// Same "used up once run" reasoning as the prompt shapes - an exclude
// shape is a one-shot correction to whatever run it was attached to, not a
// standing marker.
function clearExcludeAnnotations() {
  removeToolAnnotations(Object.values(EXCLUDE_SHAPE_TOOLS));
}

const SemiSegmentation = forwardRef<any, ActionTabProps>((props, ref) => {
  const {
    info,
    isBusy,
    setBusy,
    updateView,
    onOptionsConfig,
    getActiveViewportInfo,
    servicesManager,
    commandsManager,
    resetSegmentation,
    onModelUsed,
  } = props;
  const { notification, tabId, resolveModel, segmentInfo, onSelectActionTab } = useActionTab(props);

  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [currentShape, setCurrentShape] = useState('point');
  const [currentLabel, setCurrentLabel] = useState<string | null>(null);
  const [excludeMode, setExcludeMode] = useState(false);
  // False once a top-toolbar tool (Zoom, Pan, ...) took the left mouse
  // button: no tool button shows as selected until one is clicked again.
  const [toolPicked, setToolPicked] = useState(true);
  // The classes the image's segmentation currently contains (have voxels) -
  // what the class list offers. Refreshed when the labelmap changes.
  const [activeLabels, setActiveLabels] = useState<string[]>([]);
  // Classes added with "+ Add class" - listed (even while still empty) until
  // removed with their x or a different segmentation is loaded.
  const [addedLabels, setAddedLabels] = useState<string[]>([]);
  // Classes taken off the list with their x - their annotation stays in the
  // segmentation; "+ Add class" lists them again.
  const [hiddenLabels, setHiddenLabels] = useState<string[]>([]);
  const refreshActiveLabels = () => {
    const names = activeClassNames(servicesManager?.services?.segmentationService, segmentInfo());
    setActiveLabels((prev) => (prev.join('\n') === names.join('\n') ? prev : names));
  };
  const refreshRef = useRef(refreshActiveLabels);
  refreshRef.current = refreshActiveLabels;
  useEffect(() => {
    // Debounced: a brush stroke fires this event on every mouse move.
    let timer = null;
    const onModified = () => {
      clearTimeout(timer);
      timer = setTimeout(() => refreshRef.current(), 600);
    };
    const event = cornerstoneTools.Enums.Events.SEGMENTATION_DATA_MODIFIED;
    eventTarget.addEventListener(event, onModified);
    onModified();
    return () => {
      clearTimeout(timer);
      eventTarget.removeEventListener(event, onModified);
    };
  }, []);
  // Baseline for the brush tool's before/after diff (see snapshotBrush and
  // buildBrushParamsList) - null means no brush edits are pending.
  const [brushSnapshot, setBrushSnapshot] = useState<any>(null);
  // Which slices changed since the snapshot (brush strokes report theirs),
  // so the diff at Run time only looks at those, not the whole volume.
  const brushTracker = useRef<ReturnType<typeof trackModifiedSlices> | null>(null);
  useEffect(() => () => brushTracker.current?.stop(), []);
  // Radius (mm) CircularBrush/CircularEraser paint/erase with - see
  // onBrushSizeChange/applyBrushSize.
  const [brushSize, setBrushSize] = useState(DEFAULT_BRUSH_SIZE);
  // "Only paint HU range" (BrushHuRange.tsx); kept in a ref too, for
  // applyBrushSize, which also re-pushes it whenever the brush is armed.
  const [huRange, setHuRange] = useState<HuRange>(DEFAULT_HU_RANGE);
  const huRangeRef = useRef<HuRange>(DEFAULT_HU_RANGE);

  // Pushes the given radius (mm) onto both CircularBrush and CircularEraser
  // in the active viewport's tool group - both, always, regardless of which
  // one (paint vs erase) is currently active, so switching Exclude on/off
  // never leaves the two tools at different sizes.
  const applyBrushSize = (size: number) => {
    const { toolGroupService } = servicesManager?.services || {};
    const toolGroup = toolGroupService?.getToolGroup();
    if (!toolGroup) {
      return;
    }
    cornerstoneTools.utilities.segmentation.setBrushSizeForToolGroup(toolGroup.id, size);
    applyHuRange(toolGroupService, huRangeRef.current);
  };

  // Changing the range just reconfigures the HU brush; switching the option
  // on / off swaps the paint tool (CircularBrush <-> HU brush) if the brush
  // is the active tool right now.
  const onHuRangeChange = (next: HuRange) => {
    huRangeRef.current = next;
    applyHuRange(servicesManager?.services?.toolGroupService, next);
    if (next.enabled !== huRange.enabled && currentShape === 'brush' && !excludeMode && toolPicked) {
      switchTool(toolNameFor('brush', false, huRange.enabled), toolNameFor('brush', false, next.enabled));
      armBrush(currentLabel);
      applyBrushSize(brushSize);
    }
    setHuRange(next);
  };

  useEffect(() => {
    // initToolGroups.js sets the tools' own default at registration time,
    // before this component (or its state) exists - push this component's
    // default onto them explicitly so the slider's starting position and
    // the tool's actual size are never out of sync.
    applyBrushSize(brushSize);
    // Mount-only, matching the old componentDidMount - onBrushSizeChange and
    // onSelectShape's brush-entry already re-apply this whenever it matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Disables one cornerstone tool and activates another - every caller that
  // swaps tools (picking a new shape, toggling exclude mode) needs exactly
  // this pair of commands in exactly this order, so it's centralized here
  // rather than repeated inline at each call site.
  const switchTool = (fromToolName: string, toToolName: string) => {
    commandsManager.runCommand('setToolDisable', { toolName: fromToolName });
    commandsManager.runCommand('setToolActive', { toolName: toToolName });
  };

  const getWorldToIndex = () => {
    const { viewport } = getActiveViewportInfo();
    const { cornerstoneViewportService } = servicesManager.services;
    const viewportInfo = cornerstoneViewportService.getViewportInfo(viewport.viewportId);
    return viewportInfo.viewportData.data[0].volume.imageData.worldToIndex;
  };

  const getElement = () => {
    const { viewport } = getActiveViewportInfo();
    const { cornerstoneViewportService } = servicesManager.services;
    return cornerstoneViewportService.getCornerstoneViewport(viewport.viewportId).element;
  };

  // Baseline for the brush diff: a copy of the labelmap (slice-wise memory
  // copies, cheap) plus a tracker of which slices change from now on. Not
  // pinned to "the current slice": the user can pick the brush on one slice
  // and then scroll before painting - the tracker records whichever slice(s)
  // actually changed.
  const takeBrushBaseline = () => {
    const { segmentationService } = servicesManager.services;
    const volumeLoadObject = (segmentationService.getSegmentation('1') ? segmentationService.getLabelmapVolume('1') : null);
    const [width, height] = volumeLoadObject?.dimensions || [];
    const data = volumeLoadObject ? copyLabelmap(volumeLoadObject) : null;
    brushTracker.current?.stop();
    brushTracker.current = data && width ? trackModifiedSlices() : null;
    return data && width ? { before: data, width, sliceLength: width * height } : null;
  };

  // CircularBrush/CircularEraser otherwise touch whatever class's voxels
  // happen to be under the circle, not just the one currently selected -
  // cornerstone3D's fill/erase strategies already skip any segment index
  // present in this list (used for its own "locked segment" feature), so
  // locking every class except the active one is what keeps a paint or
  // erase stroke scoped to just that class, leaving anything else already
  // labeled there untouched either way.
  const activateBrushSegment = (segIndex: number) => {
    cornerstoneTools.segmentation.segmentIndex.setActiveSegmentIndex('1', segIndex);
    Object.values(segmentInfo()).forEach(({ segmentIndex: otherIndex }: any) => {
      try {
        cornerstoneTools.segmentation.segmentLocking.setSegmentIndexLocked(
          '1',
          otherIndex,
          otherIndex !== segIndex
        );
      } catch (e) {
        // Segment not yet registered in cornerstone3D's own segmentation
        // state (still just an OHIF-level entry) - nothing to lock yet.
      }
    });
  };

  // Undoes activateBrushSegment's locks - they only make sense while the
  // brush is the active tool, and left in place they'd silently block every
  // other class from being painted/erased by any later brush stroke.
  const unlockAllSegments = () => {
    Object.values(segmentInfo()).forEach(({ segmentIndex }: any) => {
      try {
        cornerstoneTools.segmentation.segmentLocking.setSegmentIndexLocked('1', segmentIndex, false);
      } catch (e) {
        // Not registered in cornerstone3D's segmentation state yet - nothing to unlock.
      }
    });
  };

  // Points the brush at the given class: keeps the pending baseline if it
  // already belongs to that class (so a not-yet-sent edit isn't discarded),
  // otherwise arms a fresh one. Must run whenever the brush becomes active or
  // the class changes - a baseline left over from an earlier brush session
  // keeps that OLD class active and every other class (including the one
  // now ticked) locked, so painting/erasing the ticked class does nothing.
  const armBrush = async (label: string | null) => {
    // The brush paints into the segmentation layer, created on first use.
    await props.ensureSegmentation?.();
    const segIndex = label && segmentInfo()[label]?.segmentIndex;
    if (brushSnapshot && segIndex != null && brushSnapshot.segIndex === segIndex) {
      activateBrushSegment(segIndex);
      return;
    }
    snapshotBrush(label);
  };

  // Arms a fresh brush baseline: the current state of the given class
  // across the whole volume. Also points CircularBrush/CircularEraser at
  // that class's segment index, so painting actually edits it rather than
  // whichever segment was last active. Called on entering brush mode and on
  // picking/changing the class while already in it - but NOT if doing so
  // would just re-baseline against a not-yet-sent edit for the exact same
  // class (see onSelectShape/onSelectLabel), which would silently discard
  // it. Takes the label explicitly rather than reading currentLabel state,
  // since callers (onSelectLabel) need to snapshot against the class the
  // user JUST picked, before that state update has actually re-rendered.
  const snapshotBrush = (label: string | null) => {
    const segIndex = label && segmentInfo()[label]?.segmentIndex;
    if (segIndex == null) {
      brushTracker.current?.stop();
      brushTracker.current = null;
      setBrushSnapshot(null);
      return;
    }
    activateBrushSegment(segIndex);
    const snapshot = takeBrushBaseline();
    setBrushSnapshot(snapshot ? { segIndex, ...snapshot } : null);
  };

  // Reads live annotations directly instead of AnnotationManager.saveAnnotations(),
  // which structuredClone()s the whole state - PlanarFreehandROI annotations carry
  // a non-cloneable onInterpolationComplete callback (attached by cornerstone
  // itself), which throws a DataCloneError as soon as any freehand ROI exists.
  const getToolAnnotations = (toolName: string) =>
    cornerstoneTools.annotation.state.getAnnotations(toolName, getElement());

  // Points are seeds for ONE shared region, not independent prompts: the
  // backend grows a real, edge-aware region from them (graph-based region
  // growing, not a shape that just connects the clicks), so every current
  // point annotation combines into a single prompt here - unlike the
  // rectangle/freehand builders below, which batch one prompt per shape.
  const buildPointParamsList = () => {
    const worldToIndex = getWorldToIndex();
    const annotations = getToolAnnotations('ProbeMONAILabel');
    if (!annotations.length) {
      return [];
    }

    // One prompt per view the points were placed in (normally just one),
    // in that plane's [column, row, frame] coordinates (= [x, y, z] axial).
    const byAxis = new Map();
    for (const annotation of annotations) {
      const axis = planeAxisOf(annotation, worldToIndex);
      const point = toPlane(worldToIndex(annotation.data.handles.points[0]).map(Math.round), axis);
      if (!byAxis.has(axis)) {
        byAxis.set(axis, { points: [], uids: [] });
      }
      byAxis.get(axis).points.push(point);
      byAxis.get(axis).uids.push(annotation.annotationUID);
    }
    return Array.from(byAxis.entries()).map(([axis, { points, uids }]) => {
      // Padded bounding box around all points - a safe upper bound for the
      // merge-protection region regardless of whether the backend ends up
      // tracing a hull (which stays within this box) or falling back to a
      // small local neighborhood for <3 points.
      const { xmin, ymin, xmax, ymax } = boundsOf(points);
      return {
        kind: 'point',
        axis,
        params: { foreground: points },
        xyBounds: {
          xmin: xmin - POINT_NEIGHBORHOOD_RADIUS,
          ymin: ymin - POINT_NEIGHBORHOOD_RADIUS,
          xmax: xmax + POINT_NEIGHBORHOOD_RADIUS,
          ymax: ymax + POINT_NEIGHBORHOOD_RADIUS,
        },
        // points[0][2]: same "points share one key slice" assumption the
        // backend already makes for this prompt (nnunet.py/sam2_interactive.py
        // both key off foreground[0]'s frame).
        z: points[0][2],
        uids,
      };
    });
  };

  // A box prompt is inherently a single box, so every rectangle currently in
  // the viewport (old ones aren't auto-cleared) becomes its own separate
  // prompt/run here - drawing several boxes then hitting Run once processes
  // all of them, instead of silently unioning them into one giant box or
  // only acting on whichever was drawn most recently.
  const buildRectangleParamsList = () => {
    const worldToIndex = getWorldToIndex();
    const annotations = getToolAnnotations('RectangleROI');

    return annotations.map((annotation) => {
      const axis = planeAxisOf(annotation, worldToIndex);
      const corners = annotation.data.handles.points.map((pt) => toPlane(worldToIndex(pt).map(Math.round), axis));
      const z = corners[0][2];
      const { xmin, ymin, xmax, ymax } = boundsOf(corners);
      return {
        axis,
        params: { roi: { start: [xmin, ymin, z], end: [xmax, ymax, z] } },
        xyBounds: { xmin, ymin, xmax, ymax },
        z,
        uids: [annotation.annotationUID],
      };
    });
  };

  // Same reasoning as buildRectangleParamsList: one drawn polygon = one prompt.
  const buildFreehandParamsList = () => {
    const worldToIndex = getWorldToIndex();
    const annotations = getToolAnnotations('PlanarFreehandROI');

    return annotations.map((annotation) => {
      const axis = planeAxisOf(annotation, worldToIndex);
      const vertices = annotation.data.contour.polyline.map((pt) => toPlane(worldToIndex(pt).map(Math.round), axis));
      const z = vertices[0][2];
      return {
        axis,
        params: {
          mask_polygon: vertices.map((p) => [p[0], p[1]]),
          roi_slice: z,
        },
        xyBounds: boundsOf(vertices),
        z,
        uids: [annotation.annotationUID],
      };
    });
  };

  // CircularBrush/CircularEraser edit the segmentation directly, so there's
  // no annotation to build a prompt from - instead this diffs the current
  // whole-volume state of the snapshotted class (see snapshotBrush) against
  // that baseline, then groups whatever changed by slice (the user may have
  // scrolled and painted on more than one since the last snapshot/Run).
  // Painted-in pixels become one 'add-brush' prompt (mode below) covering
  // every touched slice, erased pixels become one 'remove' prompt the same
  // way (see updateView's mode param) - NOT one prompt per slice: SAM2's
  // video predictor already supports adding several frames' exact masks to
  // the same tracking pass before propagating, so batching them into a
  // single request (see sam2_interactive.py's _propagate_multi) avoids
  // running a whole separate forward+backward propagation per slice, whose
  // tracked windows (MAX_FRAMES_TO_TRACK) mostly re-cover each other anyway
  // when the touched slices are close together. 'add-brush' is deliberately
  // its own mode, distinct from the plain 'add' that point/rectangle/
  // freehand ROI prompts use: those are meant to replace whatever's in their
  // drawn box (so the model can also correct/clear an existing bad mask
  // there), but a brush stroke is a deliberate, already-correct edit -
  // propagating it should only ADD the tracked voxels, never let SAM2's
  // padded margin clear other, unrelated same-class mask nearby that was
  // never touched by the brush.
  const buildBrushParamsList = () => {
    if (!brushSnapshot) {
      return [];
    }
    const { segIndex, before, width, sliceLength } = brushSnapshot;
    const { segmentationService } = servicesManager.services;
    const volumeLoadObject = (segmentationService.getSegmentation('1') ? segmentationService.getLabelmapVolume('1') : null);
    const [w, h, depth] = volumeLoadObject?.dimensions || [];
    if (!volumeLoadObject || w !== width || w * h !== sliceLength || before.length !== sliceLength * depth) {
      return [];
    }
    // Only the slices that changed since the snapshot (all, if some change
    // didn't say which), read live - no whole-volume copy.
    const tracker = brushTracker.current;
    const slices =
      !tracker || tracker.all
        ? Array.from({ length: depth }, (_, z) => z)
        : Array.from(tracker.slices).sort((a, b) => a - b);
    const arrays = sliceArrays(volumeLoadObject);
    const full = arrays ? null : volumeLoadObject.voxelManager?.getCompleteScalarDataArray();
    if (!arrays && !full) {
      return [];
    }

    const addedBySlice = new Map();
    const removedBySlice = new Map();
    for (const sliceIndex of slices) {
      const now = arrays ? arrays[sliceIndex] : full.subarray(sliceIndex * sliceLength, (sliceIndex + 1) * sliceLength);
      const base = sliceIndex * sliceLength;
      for (let local = 0; local < sliceLength; local++) {
        const isNow = now[local] === segIndex;
        if (isNow === (before[base + local] === segIndex)) {
          continue;
        }
        const pixel = [local % width, Math.floor(local / width)];
        const bySlice = isNow ? addedBySlice : removedBySlice;
        if (!bySlice.has(sliceIndex)) {
          bySlice.set(sliceIndex, []);
        }
        bySlice.get(sliceIndex).push(pixel);
      }
    }

    // One prompt per mode, carrying every touched slice's own mask -
    // bounds3d covers the union of all of them, padded for the plane they
    // were painted in.
    const toPrompt = (bySlice, mode) => {
      const sliceIndices = Array.from(bySlice.keys()).map(Number);
      const allPixels = sliceIndices.flatMap((sliceIndex) => bySlice.get(sliceIndex));
      const { xmin, ymin, xmax, ymax } = boundsOf(allPixels);
      const zmin = Math.min(...sliceIndices);
      const zmax = Math.max(...sliceIndices);
      // The plane it was painted in - the axis with the fewest distinct
      // coordinates, ties to axial; same rule as the server
      // (sam2_interactive.py _propagate_brush). SAM2 tracks along that axis,
      // so the merge region reaches SAM2_MAX_FRAMES_TO_TRACK past the stroke
      // along it and BRUSH_NEIGHBORHOOD_MARGIN around it in-plane.
      const distinct = [
        sliceIndices.length,
        new Set(allPixels.map((p) => p[1])).size,
        new Set(allPixels.map((p) => p[0])).size,
      ];
      const axis = distinct.indexOf(Math.min(...distinct)); // 0 z, 1 y, 2 x
      const pad = (a) => (a === axis ? SAM2_MAX_FRAMES_TO_TRACK : BRUSH_NEIGHBORHOOD_MARGIN);
      return {
        bounds3d: {
          xmin: xmin - pad(2),
          xmax: xmax + pad(2),
          ymin: ymin - pad(1),
          ymax: ymax + pad(1),
          zmin: zmin - pad(0),
          zmax: zmax + pad(0),
        },
        kind: 'brush',
        mode,
        params: {
          brush_masks: sliceIndices.map((sliceIndex) => ({
            roi_slice: sliceIndex,
            brush_mask: bySlice.get(sliceIndex),
          })),
        },
      };
    };

    const prompts = [];
    if (addedBySlice.size) {
      prompts.push(toPrompt(addedBySlice, 'add-brush'));
    }
    if (removedBySlice.size) {
      prompts.push(toPrompt(removedBySlice, 'remove'));
    }
    return prompts;
  };

  // Exclude shapes (drawn in exclude mode - see onToggleExclude) aren't a
  // prompt of their own: they carve a region back out of whatever this
  // run's other prompt(s) produce, so they get attached to every prompt
  // built above rather than treated as an independent entry in that list.
  // Returns the shapes (for the generic post-hoc cut, every model/prompt
  // type) plus the point-only subset (for SAM2's own native negative-point
  // input, which only understands points, not boxes/polygons).
  const buildExcludeShapes = () => {
    const worldToIndex = getWorldToIndex();
    const shapes = [];
    const points = [];

    // Each in the [column, row] coordinates of the view it was drawn in,
    // tagged with that plane (axis) - see PLANE_AXES.
    const inPlane = (annotation, pts) => {
      const axis = planeAxisOf(annotation, worldToIndex);
      return { axis, coords: pts.map((pt) => toPlane(worldToIndex(pt).map(Math.round), axis)) };
    };

    for (const annotation of getToolAnnotations('ProbeMONAILabelExclude')) {
      const { axis, coords } = inPlane(annotation, [annotation.data.handles.points[0]]);
      const [x, y, z] = coords[0];
      shapes.push({ type: 'point', xy: [x, y], axis });
      points.push({ axis, point: [x, y, z] });
    }

    for (const annotation of getToolAnnotations('RectangleROIExclude')) {
      const { axis, coords } = inPlane(annotation, annotation.data.handles.points);
      const { xmin, ymin, xmax, ymax } = boundsOf(coords);
      shapes.push({ type: 'box', start: [xmin, ymin], end: [xmax, ymax], axis });
    }

    for (const annotation of getToolAnnotations('PlanarFreehandROIExclude')) {
      const { axis, coords } = inPlane(annotation, annotation.data.contour.polyline);
      shapes.push({ type: 'polygon', points: coords.map((p) => [p[0], p[1]]), axis });
    }

    return { shapes, points };
  };

  const onSelectModel = (model: string) => {
    // currentLabel is cleared since the two models' class lists may differ
    // (and SAM2 requires re-confirming one before Run either way) - but
    // brushSnapshot is left alone: it's keyed by segment index, which is a
    // property of the segmentation itself, not of whichever model happens
    // to be selected, so a pending not-yet-sent brush edit stays valid
    // across a model switch instead of being silently discarded.
    setCurrentModel(model);
    setCurrentLabel(null);
  };

  const isAiClass = (label: string | null) => !!label && aiClassNames(info).includes(label);

  const onSelectLabel = (label: string) => {
    setCurrentLabel(label);
    // Only ILD classes have a model (SAM2) - the others are edited with the
    // brush alone, so leave a shape tool that has nothing to run.
    if (currentShape !== 'brush' && !isAiClass(label)) {
      onSelectShape('brush', label);
    } else if (currentShape === 'brush' && toolPicked) {
      armBrush(label);
    }
  };

  const onSelectShape = (shape: string, label: string | null = currentLabel) => {
    if (!toolPicked) {
      // Coming back from a toolbar tool: re-activate this panel's tool.
      setToolPicked(true);
      if (shape === currentShape) {
        commandsManager.runCommand('setToolActive', { toolName: toolNameFor(shape, excludeMode, huRange.enabled) });
        if (shape === 'brush') {
          armBrush(label);
          applyBrushSize(brushSize);
        }
        return;
      }
    }
    if (shape === currentShape) {
      // Already this shape - re-running the tool swap is a no-op anyway,
      // and re-snapshotting here would silently discard a pending,
      // not-yet-sent brush edit for no reason.
      return;
    }
    switchTool(toolNameFor(currentShape, excludeMode, huRange.enabled), toolNameFor(shape, excludeMode, huRange.enabled));
    setCurrentShape(shape);
    if (shape !== 'brush') {
      if (currentShape === 'brush') {
        unlockAllSegments();
      }
      return;
    }
    clearShapePrompts();
    // Re-targets the ticked class (it may have changed while another tool
    // was active) - a pending edit for that same class is kept, see armBrush.
    armBrush(label);
    // The tool group may not have existed yet at mount (e.g. panel opened
    // before the viewport finished initializing) - re-apply here too so the
    // slider's value is never stale once brush is actually selectable.
    applyBrushSize(brushSize);
  };

  // Toggles exclude mode without changing which shape is selected - swaps
  // the active tool for its exclude counterpart (see EXCLUDE_SHAPE_TOOLS),
  // so the next thing you draw with the same shape removes instead of adds.
  const onToggleExclude = () => {
    const nextExcludeMode = !excludeMode;
    switchTool(toolNameFor(currentShape, excludeMode, huRange.enabled), toolNameFor(currentShape, nextExcludeMode, huRange.enabled));
    setExcludeMode(nextExcludeMode);
    setToolPicked(true);
    if (currentShape === 'brush') {
      armBrush(currentLabel);
    }
  };

  const onEnterActionTab = () => {
    refreshActiveLabels();
    setToolPicked(true);
    commandsManager.runCommand('setToolActive', { toolName: toolNameFor(currentShape, excludeMode, huRange.enabled) });
    if (currentShape === 'brush') {
      armBrush(currentLabel);
    }
  };

  const onLeaveActionTab = () => {
    commandsManager.runCommand('setToolDisable', { toolName: toolNameFor(currentShape, excludeMode, huRange.enabled) });
    if (currentShape === 'brush') {
      unlockAllSegments();
    }
  };

  // Lets go of the picked class: no class ticked, brush locks/baseline off.
  const clearPickedClass = () => {
    setCurrentLabel(null);
    if (currentShape === 'brush') {
      unlockAllSegments();
    }
    brushTracker.current?.stop();
    brushTracker.current = null;
    setBrushSnapshot(null);
  };

  // The panel calls this when the whole segmentation is replaced (a save or
  // file loaded, Reset): a class picked for the previous one - possibly
  // added but never painted - doesn't belong to the new one.
  const onSegmentationReplaced = () => {
    clearPickedClass();
    setAddedLabels([]);
    setHiddenLabels([]);
    refreshActiveLabels();
  };

  // The x on a class row: takes the class off this list only - its
  // annotation stays in the segmentation (and on the images); "+ Add class"
  // brings it back.
  const onRemoveClass = (label: string, evt: React.MouseEvent) => {
    evt.stopPropagation();
    setHiddenLabels((prev) => (prev.includes(label) ? prev : [...prev, label]));
    setAddedLabels((prev) => prev.filter((name) => name !== label));
    if (currentLabel === label) {
      clearPickedClass();
    }
  };

  // "+ Add class": list it and pick it.
  const onAddClass = (label: string) => {
    setHiddenLabels((prev) => prev.filter((name) => name !== label));
    setAddedLabels((prev) => (prev.includes(label) ? prev : [...prev, label]));
    onSelectLabel(label);
  };

  // MonaiLabelPanel calls these two unconditionally on every action tab's
  // ref when the active tab switches. Recreated every render (no deps
  // array) so it always closes over the latest currentShape/excludeMode -
  // cheap, and safer than hand-maintaining a dependency list here.
  // Another action (Auto-Segmentation, a script, ...) started: the
  // point/box/freehand/exclude drawings not run yet are cleared, and a
  // pending brush edit is dropped - that action may rewrite the labelmap,
  // so its before/after diff would no longer be the user's strokes.
  const onOtherActionStarted = () => {
    clearShapePrompts();
    brushTracker.current?.stop();
    brushTracker.current = null;
    setBrushSnapshot(null);
  };

  // ...and once it's done, an active brush gets a fresh baseline so the
  // next strokes are picked up again.
  const onOtherActionFinished = () => {
    if (currentShape === 'brush' && toolPicked && currentLabel) {
      snapshotBrush(currentLabel);
    }
  };

  useImperativeHandle(ref, () => ({
    onEnterActionTab,
    onLeaveActionTab,
    onSegmentationReplaced,
    onOtherActionStarted,
    onOtherActionFinished,
  }));

  // A top-toolbar tool (Zoom, Pan, Window/Level, ...) bound to the left
  // mouse button replaces this panel's tool in cornerstone - show that by
  // deselecting the panel's tool button (and lift the brush's class locks,
  // which only belong to an active brush).
  const toolbarTakeoverRef = useRef<() => void>(() => {});
  toolbarTakeoverRef.current = () => {
    if (!toolPicked) {
      return;
    }
    setToolPicked(false);
    if (currentShape === 'brush') {
      unlockAllSegments();
    }
  };
  useEffect(() => {
    const primary = cornerstoneTools.Enums.MouseBindings.Primary;
    const onActivated = (evt) => {
      const { toolName, toolBindingsOptions } = evt.detail || {};
      const bindings = toolBindingsOptions?.bindings || [];
      if (PANEL_TOOL_NAMES.has(toolName) || !bindings.some((b) => b.mouseButton === primary)) {
        return;
      }
      toolbarTakeoverRef.current();
    };
    const event = cornerstoneTools.Enums.Events.TOOL_ACTIVATED;
    eventTarget.addEventListener(event, onActivated);
    return () => eventTarget.removeEventListener(event, onActivated);
  }, []);

  const onUndo = () => {
    commandsManager.runCommand('undoMonaiAnnotation');
  };

  const onRedo = () => {
    commandsManager.runCommand('redoMonaiAnnotation');
  };

  const onReset = () => {
    if (!window.confirm('Reset all segments? This clears the entire segmentation and cannot be undone.')) {
      return;
    }
    resetSegmentation();
  };

  const onBrushSizeChange = (evt: React.ChangeEvent<HTMLInputElement>) => {
    const size = Number(evt.target.value);
    setBrushSize(size);
    applyBrushSize(size);
  };

  const onRunInference = async () => {
    const { displaySet } = getActiveViewportInfo();

    const models = getModels(info);
    const model = resolveModel(models, currentModel);
    if (!model) {
      notification.show({
        title: 'MONAI Label',
        message: 'Something went wrong: Model is not selected',
        type: 'error',
        duration: 10000,
      });
      return;
    }

    // SAM2 only ever produces one binary mask per run and has no notion of
    // which of the 8 patterns it is - unlike nnU-Net, which classifies the
    // prompted region into all of them at once - so only the SAM2 model
    // needs a class picked before running.
    if (isSam2Model(info, model) && !currentLabel) {
      notification.show({
        title: 'MONAI Label - ' + model,
        message: 'Select a class first',
        type: 'error',
        duration: 6000,
      });
      return;
    }

    // currentShape only tracks which tool is active for drawing right now -
    // Run itself should act on every shape drawn so far regardless of which
    // tool was active when each one was drawn, so gather all kinds.
    const allPrompts = [
      ...buildPointParamsList(),
      ...buildRectangleParamsList(),
      ...buildFreehandParamsList(),
      ...buildBrushParamsList(),
    ];

    const isSam2 = isSam2Model(info, model);
    // The brush prompt is a mask fed to SAM2's own video-propagation API
    // (add_new_mask) - nnU-Net has no comparable mask-prompt input, and a
    // hand-painted single-class mask doesn't fit its "classify everything
    // inside a region" interface anyway. A pending brush edit lingers
    // across shape/model switches on purpose (see buildBrushParamsList/
    // onSelectShape), so it can show up here even though this Run is for a
    // completely different, current shape - skip it rather than blocking
    // everything else this Run was actually meant to do.
    const withoutBrush = isSam2 ? allPrompts : allPrompts.filter((p) => p.kind !== 'brush');
    const skippedBrush = allPrompts.length - withoutBrush.length;
    // Only SAM2 takes shapes drawn on a coronal/sagittal view; nnU-Net reads
    // every shape as drawn on an axial slice.
    const prompts = isSam2 ? withoutBrush : withoutBrush.filter((p) => !p.axis);
    const skippedPlane = withoutBrush.length - prompts.length;

    if (skippedPlane) {
      notification.show({
        title: 'MONAI Label - ' + model,
        message: `Skipping ${skippedPlane} shape(s) drawn on a coronal/sagittal view - this model only takes shapes drawn on the axial view`,
        type: 'warning',
        duration: 8000,
      });
    }
    if (!prompts.length) {
      notification.show({
        title: 'MONAI Label - ' + model,
        message: skippedBrush
          ? 'Brush painting only works with the SAM2 model - switch models to send it'
          : skippedPlane
            ? 'Draw the shape on the axial view for this model'
            : 'Draw a point, rectangle, freehand ROI, or brush stroke on the image first',
        type: 'error',
        duration: 6000,
      });
      return;
    }
    if (skippedBrush) {
      notification.show({
        title: 'MONAI Label - ' + model,
        message: 'Skipping a pending brush edit - switch to the SAM2 model to send it',
        type: 'warning',
        duration: 6000,
      });
    }

    const stopper = new AbortController();
    const nid = notification.show({
      title: 'MONAI Label - ' + model,
      message:
        prompts.length > 1
          ? `Running Annotation (0/${prompts.length})...`
          : 'Running Annotation...',
      type: 'loading',
      autoClose: false,
      // Stop button in the status bar: drops the current request, stops its
      // run on the server (MonaiLabelClient.infer) and skips the rest.
      onCancel: () => stopper.abort(),
    });
    let applied = 0;

    const config = onOptionsConfig();
    const label_names = info.modelLabelNames[model];
    const { shapes: excludeShapes, points: excludePoints } = buildExcludeShapes();
    setBusy(true);

    let failures = 0;
    let lastError = null;
    // The point/rectangle/freehand shapes of the prompts that ran - removed
    // afterwards (used up); a failed prompt's shape stays for a retry.
    const usedShapeUIDs: string[] = [];
    let brushRunSucceeded = false;
    let excludeUsed = false;
    // Everything below is wrapped so a thrown exception - e.g. updateView
    // failing to parse a malformed/error response body from the backend -
    // can't skip setBusy(false)/hideNotification: without this, the tab's
    // busy spinner and the "Running..." notification would stay stuck
    // forever even though the backend request itself already finished
    // (response.status !== 200 alone doesn't catch this - MonaiLabelClient's
    // axios wrapper never rejects, but a 200 response with an unexpected
    // body still throws downstream, in updateView, not here).
    try {
      for (let i = 0; i < prompts.length; i++) {
        const { kind, params: roi, xyBounds, z, mode, bounds3d, uids, axis = 0 } = prompts[i];
        // nnU-Net's result across the full depth is normally a real
        // classification, not a placeholder - EXCEPT for a point prompt,
        // whose hull is grown from one slice's local pixel similarity and
        // which nnU-Net therefore only classifies within a small z window
        // around it too (see POINT_Z_MARGIN/nnunet.py's Z_MIN_SIZE). A brush prompt
        // carries zMin/zMax (the union of every slice it touched) instead
        // of a single z - matches sam2_interactive.py's _propagate_multi,
        // which tracks SAM2_MAX_FRAMES_TO_TRACK past each end of that same
        // range rather than around one slice.
        let bounds = xyBounds;
        if (kind === 'brush' && bounds3d) {
          bounds = bounds3d;
        } else if (isSam2) {
          // SAM2 point/box/freehand: tracked as far as the structure goes
          // (sam2_interactive.py _propagate), and every voxel it didn't
          // decide comes back as 255, which the merge keeps - so no region
          // limit is needed here.
          bounds = undefined;
        } else if (z != null && kind === 'point') {
          bounds = { ...xyBounds, zmin: z - POINT_Z_MARGIN, zmax: z + POINT_Z_MARGIN };
        }
        const promptExcludeShapes = isSam2 ? excludeShapes : excludeShapes.filter((shape) => !shape.axis);
        const promptExcludePoints = excludePoints.filter((p) => p.axis === axis).map((p) => p.point);
        const params = {
          ...(config && config.infer && config.infer[model] ? config.infer[model] : {}),
          ...(currentLabel ? { label: currentLabel } : {}),
          ...roi,
          ...(axis ? { axis } : {}),
          // exclude_shapes: guaranteed post-hoc cut, every model/prompt type
          // (SAM2 cuts each in the plane it was drawn in; nnU-Net takes the
          // axial ones). background: SAM2's own native negative-point input
          // (points only, those drawn in this prompt's plane) - harmless to
          // also send when the model is nnU-Net, which ignores it.
          ...(promptExcludeShapes.length ? { exclude_shapes: promptExcludeShapes } : {}),
          ...(promptExcludePoints.length ? { background: promptExcludePoints } : {}),
        };

        // eslint-disable-next-line no-await-in-loop
        const response = await props.client().infer(
          model, displaySet.SeriesInstanceUID, params, undefined, undefined,
          runStatusUpdater(notification, nid, 'MONAI Label - ' + model, () =>
            prompts.length > 1
              ? `Running Annotation (${i + 1}/${prompts.length})...`
              : 'Running Annotation...'
          ),
          stopper.signal
        );

        if (stopper.signal.aborted) {
          break;
        }
        if (response.status !== 200) {
          failures++;
          lastError = response;
          console.error('Annotation prompt failed', response);
          continue;
        }

        if (uids) {
          usedShapeUIDs.push(...uids);
        }
        if (kind === 'brush') {
          brushRunSucceeded = true;
        }
        if (excludeShapes.length) {
          excludeUsed = true;
        }

        // override=true merges this run's mask into the existing labelmap
        // (only voxels currently 0 or already this class get touched)
        // instead of replacing the whole volume - so classes/regions from
        // earlier runs stay visible. xyBounds further restricts that merge
        // to this run's own drawn region, so separate shapes never clobber
        // each other. mode ('remove' for a brush-erase prompt, 'add-brush'
        // for a brush-paint prompt, 'add' for every other prompt type) tells
        // it whether to merge this class in, carve it back out, or
        // (add-brush) merge in additively without clearing anything else
        // nearby.
        // eslint-disable-next-line no-await-in-loop
        // SAM2's mask is one object with no class of its own: it is written
        // as the picked class, whichever model that class came from (lobes,
        // airways, ILD...). nnU-Net classifies into its own classes.
        if (isSam2 && currentLabel) {
          await updateView(response, model, [currentLabel], true, true, -1, bounds, mode);
        } else {
          await updateView(response, model, label_names, true, false, -1, bounds, mode);
        }
        applied++;
      }

      // Points, rectangles and freehand outlines are used up once run -
      // removed so the next Run doesn't send them again (and new points
      // start a fresh outline instead of combining with these).
      if (usedShapeUIDs.length) {
        removeAnnotationsByUID(usedShapeUIDs);
      }
      if (excludeUsed) {
        clearExcludeAnnotations();
      }
      // Re-arm the brush baseline against the now-updated segmentation
      // (which just gained/lost whatever SAM2 propagated), so the next
      // stroke diffs cleanly instead of against the pre-propagation state.
      if (brushRunSucceeded) {
        snapshotBrush(currentLabel);
      }

      hideNotification(nid, notification);

      if (stopper.signal.aborted) {
        notification.show({
          title: 'MONAI Label - ' + model,
          message: applied ? `Stopped - ${applied} of ${prompts.length} prompts applied` : 'Stopped',
          type: 'info',
        });
        return;
      }
      if (failures === prompts.length) {
        notification.show({
          title: 'MONAI Label - ' + model,
          message: `Annotation failed: ${describeError(lastError)}`,
          type: 'error',
          duration: 8000,
        });
        return;
      }

      onModelUsed?.(model);

      notification.show({
        title: 'MONAI Label - ' + model,
        message:
          failures > 0
            ? `Running Annotation - ${prompts.length - failures}/${prompts.length} succeeded (${describeError(lastError)})`
            : 'Running Annotation - Successful',
        type: failures > 0 ? 'warning' : 'success',
        duration: failures > 0 ? 8000 : 4000,
      });
    } catch (e) {
      hideNotification(nid, notification);
      if (stopper.signal.aborted) {
        notification.show({ title: 'MONAI Label - ' + model, message: 'Stopped', type: 'info' });
        return;
      }
      console.error('Annotation failed', e);
      notification.show({
        title: 'MONAI Label - ' + model,
        message: `Annotation failed: ${describeError(e)}`,
        type: 'error',
        duration: 8000,
      });
    } finally {
      setBusy(false);
    }
  };

  const models = getModels(info);
  const segInfo = segmentInfo();
  // The segmentation's classes, plus the ones added below (even while still
  // empty) and the picked one.
  const labels = Array.from(
    new Set([
      ...activeLabels.filter((name) => !hiddenLabels.includes(name)),
      ...addedLabels,
      ...(currentLabel ? [currentLabel] : []),
    ])
  ).sort((a, b) => a.localeCompare(b));
  const otherLabels = Object.keys(segInfo)
    .filter((name) => segInfo[name].segmentIndex > 0 && !labels.includes(name))
    .sort((a, b) => a.localeCompare(b));
  // SAM2 and its prompt tools only for an ILD class.
  const aiTools = models.length > 0 && isAiClass(currentLabel);

  const toolButton = (shape: string, title: string, icon: React.ReactNode) => (
    <button
      className={`annotationToolButton ${toolPicked && currentShape === shape ? 'active' : ''}`}
      title={title}
      onClick={() => onSelectShape(shape)}
    >
      {icon}
    </button>
  );

  return (
    <div className="tab">
      <input
        type="checkbox"
        name="rd"
        id={tabId}
        className="tab-switch"
        defaultValue="semisegmentation"
        onClick={onSelectActionTab}
      />
      <label htmlFor={tabId} className="tab-label">
        <span className="tabLabelText">
          Annotation Tools
          {isBusy && <span className="tabBusyIndicator" title="Running…" />}
        </span>
        <SectionSummary text={isBusy ? 'running…' : currentLabel ? `drawing: ${currentLabel}` : null} />
      </label>
      <div className="tab-content">
        <div className="optionsTableContainer">
          <div className="sectionClassesTitle">Class</div>
          {labels.length === 0 && <p className="annotationHint">No classes yet - add one below.</p>}
          <div className="bodyTableContainer">
            <table className="optionsTable">
              <tbody>
                {labels.map((label) => (
                  <tr key={label} className="clickable-row" onClick={() => onSelectLabel(label)}>
                    <td>
                      <input type="checkbox" checked={currentLabel === label} readOnly />
                    </td>
                    <td>
                      <span className="segColor" style={{ backgroundColor: segColorToRgb(segInfo[label]) }} />
                    </td>
                    <td>{label}</td>
                    <td className="annotationRemoveCell">
                      <button
                        className="annotationRemoveClass"
                        title={`Remove ${label} from this list (its annotation stays)`}
                        onClick={(evt) => onRemoveClass(label, evt)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {otherLabels.length > 0 && (
            <select
              className="annotationAddClass"
              value=""
              onChange={(e) => e.target.value && onAddClass(e.target.value)}
            >
              <option value="">+ Add class…</option>
              {otherLabels.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="annotationToolRow">
          {aiTools && (
            <>
              {toolButton('point', 'Point', <Icon name="tool-probe" width="16px" height="16px" />)}
              {toolButton('rectangle', 'Rectangle', <Icon name="tool-rectangle" width="16px" height="16px" />)}
              {toolButton('freehand', 'Freehand', <Icon name="icon-tool-freehand-roi" width="16px" height="16px" />)}
            </>
          )}
          {toolButton('brush', 'Brush', <Icon name="icon-tool-brush" width="16px" height="16px" />)}
          <button
            className={`annotationToolButton excludeToolButton ${excludeMode ? 'active' : ''}`}
            title={currentShape === 'brush' ? 'Erase' : 'Exclude - draw a region to remove from the result'}
            onClick={onToggleExclude}
          >
            <ExcludeIcon />
          </button>
          <div className="annotationToolDivider" />
          <button className="annotationToolButton" title="Undo" onClick={onUndo}>
            <UndoIcon />
          </button>
          <button className="annotationToolButton" title="Redo" onClick={onRedo}>
            <RedoIcon />
          </button>
          <div className="annotationToolDivider" />
          <button className="annotationToolButton" title="Reset all segments" onClick={onReset}>
            <ResetIcon />
          </button>
        </div>

        {currentShape === 'brush' && (
          <div className="brushSizeRow">
            <span className="brushSizeLabel">Brush Radius</span>
            <input
              type="range"
              min={MIN_BRUSH_SIZE}
              max={MAX_BRUSH_SIZE}
              step={1}
              value={brushSize}
              onChange={onBrushSizeChange}
              title={`${brushSize}mm radius`}
              style={
                {
                  '--pct': `${((brushSize - MIN_BRUSH_SIZE) / (MAX_BRUSH_SIZE - MIN_BRUSH_SIZE)) * 100}%`,
                } as React.CSSProperties
              }
            />
            <span className="brushSizeValue">{brushSize}mm</span>
          </div>
        )}
        {currentShape === 'brush' && !excludeMode && <BrushHuRangeControl value={huRange} onChange={onHuRangeChange} />}

        {!currentLabel && <p className="annotationHint">Pick a class to start annotating.</p>}

        {aiTools && (
          <ModelSelector
            title="Annotation Tools"
            models={models}
            currentModel={currentModel}
            onClick={onRunInference}
            onSelectModel={onSelectModel}
            usage={
              <p className="annotationHint">
                {currentShape === 'brush'
                  ? 'Paint on a slice, then Run to spread it to nearby slices.'
                  : 'Draw on the image, then Run.'}
              </p>
            }
          />
        )}
      </div>
    </div>
  );
});

SemiSegmentation.displayName = 'SemiSegmentation';

export default SemiSegmentation;
