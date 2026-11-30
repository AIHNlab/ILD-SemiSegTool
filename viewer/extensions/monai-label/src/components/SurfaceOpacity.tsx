// The "3D opacity" box (opened from the panel header's cube icon): the classes
// present in the segmentation, grouped by the model they come from (Lobes,
// Lung, ILD, ...; the fissures on their own), one slim slider per class and
// per group, plus "All". Only the 3D view's surfaces change - see
// setSurfaceOpacities in utils/labelmapAccess.

import React, { useCallback, useEffect, useState } from 'react';
import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { currentSegmentsInfo } from '../utils/SegUtils';
import { getSurfaceOpacity, presentSegmentValues, setSurfaceOpacities } from '../utils/labelmapAccess';
import { FISSURE_CLASSES } from './actions/FissureAnalysis';

interface Props {
  segmentationService: any;
  labelmapVolume: () => any;
  // model name -> its class names (MonaiLabelPanel's info.modelLabelNames)
  modelLabelNames: Record<string, string[]>;
}

interface ClassRow {
  index: number;
  label: string;
  color: string;
}

// Classes the server's models don't list themselves: which group they join.
const EXTRA_GROUPS: Record<string, string> = {
  ...Object.fromEntries(FISSURE_CLASSES.map((name) => [name, 'Fissures'])),
  trachea: 'Airways',
  bronchi: 'Airways',
};

// nnunet_lobes -> "Lobes", sam2_ild -> "ILD".
function groupName(model: string) {
  const base = model.replace(/^(nnunet|sam2|segmentation|deepedit|deepgrow)_?/i, '') || model;
  return base.length <= 3 ? base.toUpperCase() : base[0].toUpperCase() + base.slice(1);
}

// A class's name inside its group, without the word the group already says:
// "Left lower lobe (LLL)" -> "Left lower (LLL)", "Right oblique fissure" -> "Right oblique".
function shortName(label: string, group: string) {
  const word = group === 'Fissures' ? 'fissure' : group === 'Lobes' ? 'lobe' : null;
  return word ? label.replace(new RegExp(`\\s+${word}\\b`, 'i'), '') : label;
}

// class name -> group name. Fissures and the nnU-Net models' groups win over
// another model listing the same class (e.g. sam2_lung's "lung").
function groupOf(modelLabelNames: Record<string, string[]>) {
  const out: Record<string, string> = { ...EXTRA_GROUPS };
  const models = Object.keys(modelLabelNames || {}).sort(
    (a, b) => Number(!a.startsWith('nnunet')) - Number(!b.startsWith('nnunet')) || a.localeCompare(b)
  );
  for (const model of models) {
    for (const label of modelLabelNames[model] || []) {
      out[label] = out[label] || groupName(model);
    }
  }
  return out;
}

function Slider({ value, onChange, title }: { value: number; onChange: (v: number) => void; title: string }) {
  return (
    <input
      type="range"
      min={0}
      max={100}
      step={5}
      value={value}
      title={title}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ '--pct': `${value}%` } as React.CSSProperties}
    />
  );
}

export default function SurfaceOpacity({ segmentationService, labelmapVolume, modelLabelNames }: Props) {
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [values, setValues] = useState<Record<number, number>>({});

  // The classes that have voxels now (all of them if that can't be read).
  const refresh = useCallback(() => {
    const { info } = currentSegmentsInfo(segmentationService);
    let present = null;
    try {
      present = presentSegmentValues(labelmapVolume());
    } catch (e) {
      present = null;
    }
    const rows = Object.entries(info)
      .map(([label, v]: [string, any]) => ({
        label,
        index: v.segmentIndex,
        color: v.color ? `rgb(${v.color[0]}, ${v.color[1]}, ${v.color[2]})` : '#888',
      }))
      .filter((row) => !present || present[row.index])
      .sort((a, b) => a.label.localeCompare(b.label));
    setClasses(rows);
    setValues(Object.fromEntries(rows.map((row) => [row.index, Math.round(getSurfaceOpacity(row.index) * 100)])));
  }, [segmentationService, labelmapVolume]);

  useEffect(() => {
    refresh();
    let timer = null;
    const onModified = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 1000);
    };
    const event = cornerstoneTools.Enums.Events.SEGMENTATION_DATA_MODIFIED;
    eventTarget.addEventListener(event, onModified);
    return () => {
      clearTimeout(timer);
      eventTarget.removeEventListener(event, onModified);
    };
  }, [refresh]);

  const set = (indices: number[], percent: number) => {
    setValues((prev) => ({ ...prev, ...Object.fromEntries(indices.map((i) => [i, percent])) }));
    setSurfaceOpacities(Object.fromEntries(indices.map((i) => [i, percent / 100])));
  };

  if (!classes.length) {
    return <div className="surfaceOpacity surfaceOpacityEmpty">No classes in the segmentation yet.</div>;
  }
  const all = classes.map((row) => row.index);
  const common = (indices: number[]) =>
    indices.every((i) => values[i] === values[indices[0]]) ? values[indices[0]] ?? 100 : null;
  const groupBy = groupOf(modelLabelNames);
  const groups = new Map<string, ClassRow[]>();
  for (const row of classes) {
    const group = groupBy[row.label] || 'Other';
    groups.set(group, [...(groups.get(group) || []), row]);
  }
  const header = (name: string, indices: number[], className: string, title: string) => {
    const value = common(indices);
    return (
      <div className={`surfaceOpacityRow ${className}`} key={`group-${name}`}>
        <span className="surfaceOpacityName">{name}</span>
        <Slider value={value ?? 100} onChange={(v) => set(indices, v)} title={title} />
        <span className="surfaceOpacityValue">{value == null ? 'mixed' : `${value}%`}</span>
      </div>
    );
  };
  return (
    <div className="surfaceOpacity">
      {header('All classes', all, 'surfaceOpacityAll', 'Opacity of every class in the 3D view')}
      {Array.from(groups.entries())
        .sort(([a], [b]) => Number(a === 'Other') - Number(b === 'Other') || a.localeCompare(b))
        .map(([group, rows]) => (
          <React.Fragment key={group}>
            {header(group, rows.map((row) => row.index), 'surfaceOpacityGroup', `Opacity of all ${group} classes in the 3D view`)}
            {rows.map((row) => (
              <div className="surfaceOpacityRow surfaceOpacityClass" key={row.index}>
                <span className="surfaceOpacityName" title={row.label}>
                  <span className="segColor" style={{ backgroundColor: row.color }} />
                  {shortName(row.label, group)}
                </span>
                <Slider
                  value={values[row.index] ?? 100}
                  onChange={(v) => set([row.index], v)}
                  title={`Opacity of ${row.label} in the 3D view`}
                />
                <span className="surfaceOpacityValue">{values[row.index] ?? 100}%</span>
              </div>
            ))}
          </React.Fragment>
        ))}
    </div>
  );
}
