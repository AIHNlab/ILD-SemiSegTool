// Small shared pieces for the panel's sections, so every section works the
// same way:
// - ClassList: the classes a section uses or produces - each shows whether
//   it is in the current segmentation, and an eye that shows / hides it in
//   the viewer (click anywhere on the row).
// - Needs: what a section needs first, ticked off live ("Airway ✓"), with
//   which model to run when something is missing.
// - SectionSummary: a short status in the section header ("LAA 3.1 %",
//   "done"), so results are visible even when the section is closed.
//
// `present` (MonaiLabelPanel.presentClasses): names of the classes that have
// voxels in the segmentation right now, or null while unknown.

import React, { useEffect, useState } from 'react';
import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { getLabelColor } from '../../utils/GenericUtils';
import { currentSegmentsInfo } from '../../utils/SegUtils';
import './SectionBits.css';

const SEGMENTATION_ID = '1';

export function classColor(label: string): string {
  const { r, g, b } = getLabelColor(label);
  return `rgb(${r}, ${g}, ${b})`;
}

const EyeIcon = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
    {!open && <line x1="2" y1="2" x2="22" y2="22" />}
  </svg>
);

// Segment index of a class in the live segmentation, or undefined.
function segmentIndexOf(segmentationService, name: string): number | undefined {
  return segmentationService ? currentSegmentsInfo(segmentationService).info[name]?.segmentIndex : undefined;
}

// Every representation (2D labelmap, 3D surface ...) of the segmentation in
// every viewport showing it.
function allRepresentations(segmentationService) {
  const out = [];
  (segmentationService?.getViewportIdsWithSegmentation?.(SEGMENTATION_ID) || []).forEach((viewportId) => {
    try {
      // cornerstone's own objects - OHIF's getSegmentationRepresentations
      // returns copies.
      (cornerstoneTools.segmentation.state.getSegmentationRepresentations(viewportId, { segmentationId: SEGMENTATION_ID }) || []).forEach(
        (rep) => out.push({ viewportId, rep })
      );
    } catch {
      // viewport being torn down
    }
  });
  return out;
}

// Applied view by view and representation by representation, so one view
// that can't take it (cornerstone throws when a representation has no entry
// for the segment yet) doesn't stop the others.
function setVisible(segmentationService, segmentIndex: number, visible: boolean) {
  allRepresentations(segmentationService).forEach(({ viewportId, rep }) => {
    try {
      if (rep.segments && !rep.segments[segmentIndex]) {
        rep.segments[segmentIndex] = { visible };
      }
      segmentationService.setSegmentVisibility(viewportId, SEGMENTATION_ID, segmentIndex, visible, rep.type);
    } catch (err) {
      console.warn(`Could not ${visible ? 'show' : 'hide'} segment ${segmentIndex} in ${viewportId}`, err);
    }
  });
}

// Which classes the lists have hidden (segment indices), shared by every
// ClassList so they all agree. The list keeps this itself rather than
// reading it back from cornerstone, so a click always flips it.
const hiddenSegments = new Set<number>();
const hiddenListeners = new Set<() => void>();
function toggleHidden(segmentationService, segmentIndex: number) {
  const hide = !hiddenSegments.has(segmentIndex);
  if (hide) {
    hiddenSegments.add(segmentIndex);
  } else {
    hiddenSegments.delete(segmentIndex);
  }
  setVisible(segmentationService, segmentIndex, !hide);
  hiddenListeners.forEach((fn) => fn());
}

// A new or removed segmentation starts with every class shown again.
[cornerstoneTools.Enums.Events.SEGMENTATION_ADDED, cornerstoneTools.Enums.Events.SEGMENTATION_REMOVED].forEach((e) =>
  eventTarget.addEventListener(e, () => {
    if (hiddenSegments.size) {
      hiddenSegments.clear();
      hiddenListeners.forEach((fn) => fn());
    }
  })
);

// Re-renders when the segmentation's display changes (visibility toggled
// here or anywhere else).
function useSegmentationTick() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    hiddenListeners.add(bump);
    const E = cornerstoneTools.Enums.Events;
    const events = [E.SEGMENTATION_REPRESENTATION_MODIFIED, E.SEGMENTATION_MODIFIED].filter(Boolean);
    events.forEach((e) => eventTarget.addEventListener(e, bump));
    return () => {
      hiddenListeners.delete(bump);
      events.forEach((e) => eventTarget.removeEventListener(e, bump));
    };
  }, []);
}

export function ClassList({
  classes,
  present,
  servicesManager,
  title = 'Classes',
}: {
  classes: { label: string; name?: string }[];
  present: string[] | null;
  servicesManager?: any;
  title?: string;
}) {
  useSegmentationTick();
  if (!classes.length) {
    return null;
  }
  const segmentationService = servicesManager?.services?.segmentationService;
  const shown = present ? classes.filter((c) => present.includes(c.label)).length : null;
  return (
    <div className="sectionClasses">
      <div className="sectionClassesTitle">
        {title}
        {shown !== null && (
          <span className="sectionClassesCount">
            {shown} of {classes.length} in this scan
          </span>
        )}
      </div>
      {classes.map(({ label, name }) => {
        const has = present ? present.includes(label) : null;
        const index = has ? segmentIndexOf(segmentationService, label) : undefined;
        const visible = index === undefined || !hiddenSegments.has(index);
        const canToggle = index !== undefined;
        return (
          <div
            key={label}
            className={`sectionClassRow${has === false ? ' absent' : ''}${canToggle ? ' toggleable' : ''}${visible ? '' : ' hidden'}`}
            onClick={canToggle ? () => toggleHidden(segmentationService, index) : undefined}
            role={canToggle ? 'switch' : undefined}
            aria-checked={canToggle ? visible : undefined}
            title={
              canToggle
                ? `${visible ? 'Hide' : 'Show'} ${name || label} in the viewer`
                : has === false
                ? 'Not in the segmentation yet'
                : undefined
            }
          >
            <span className="sectionClassDot" style={{ backgroundColor: classColor(label) }} />
            <span className="sectionClassName">{name || label}</span>
            {has === false && <span className="sectionClassState">not yet</span>}
            {canToggle && (
              <span className="sectionClassEye">
                <EyeIcon open={visible} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// items: [{label: shown name, classes: any of these present = met, model: what makes it}]
export function Needs({
  items,
  present,
}: {
  items: { label: string; classes: string[]; model: string }[];
  present: string[] | null;
}) {
  if (!present) {
    return null;
  }
  const missing = items.filter((it) => !it.classes.some((c) => present.includes(c)));
  return (
    <div className={`sectionNeeds${missing.length ? ' missing' : ' ok'}`}>
      <span className="sectionNeedsLabel">Needs</span>
      {items.map((it) => {
        const met = it.classes.some((c) => present.includes(c));
        return (
          <span key={it.label} className={`sectionNeed ${met ? 'met' : 'unmet'}`} title={met ? 'Found in the segmentation' : `Run ${it.model} first`}>
            {met ? '✓' : '✗'} {it.label}
          </span>
        );
      })}
      {missing.length > 0 && (
        <div className="sectionNeedsHint">
          Run {Array.from(new Set(missing.map((m) => m.model))).join(' / ')} in Auto-Segmentation first.
        </div>
      )}
    </div>
  );
}

// Status text in a section's header; tone: 'ok' | 'warn' | undefined.
export function SectionSummary({ text, tone }: { text?: string | null; tone?: 'ok' | 'warn' }) {
  if (!text) {
    return null;
  }
  return <span className={`sectionSummary${tone ? ` ${tone}` : ''}`}>{text}</span>;
}
