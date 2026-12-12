// "HU range" option of the Annotation Tools brush: when on, the brush only
// paints voxels whose CT value (HU) is inside the range - e.g. paint ground
// glass without painting over vessels, or only the air of honeycomb cysts.
// Same idea as 3D Slicer's "Editable intensity range" and ITK-SNAP's
// threshold paint: it limits the brush, it doesn't grow a region.
//
// Uses cornerstone3D's own ThresholdCircularBrush (registered in
// modes/monai-label/src/initToolGroups.js), which also honours the segment
// locks Annotation Tools sets, so it still only edits the ticked class.
// Erasing is never limited.

import React, { useEffect, useRef, useState } from 'react';
import { getEnabledElement } from '@cornerstonejs/core';
import './BrushHuRange.css';

export const HU_BRUSH_TOOL = 'ThresholdCircularBrush';

export interface HuRange {
  enabled: boolean;
  min: number;
  max: number;
}

// Starting points - adjust per scan (kernel and dose shift these).
export const HU_PRESETS: { name: string; min: number; max: number; tip: string }[] = [
  { name: 'Aerated lung', min: -1024, max: -500, tip: 'Lung tissue, skipping vessels and airway walls' },
  { name: 'Air / cysts', min: -1024, max: -900, tip: 'Emphysema, honeycomb cysts, airways' },
  { name: 'Ground glass', min: -750, max: -300, tip: 'Hazy increased density' },
  { name: 'Dense', min: -300, max: 100, tip: 'Consolidation, fibrosis, soft tissue' },
];

export const DEFAULT_HU_RANGE: HuRange = { enabled: false, min: -750, max: -300 };

// Pushes the range onto the HU brush in every tool group (2D and MPR views).
export function applyHuRange(toolGroupService, range: HuRange) {
  const lo = Math.min(range.min, range.max);
  const hi = Math.max(range.min, range.max);
  toolGroupService?.getToolGroupIds?.()?.forEach((id) => {
    const toolGroup = toolGroupService.getToolGroup(id);
    if (toolGroup?.hasTool?.(HU_BRUSH_TOOL)) {
      // setToolConfiguration merges only the top level - keep the rest.
      const current = toolGroup.getToolInstance?.(HU_BRUSH_TOOL)?.configuration?.strategySpecificConfiguration || {};
      toolGroup.setToolConfiguration(HU_BRUSH_TOOL, {
        strategySpecificConfiguration: {
          ...current,
          THRESHOLD: { ...(current.THRESHOLD || {}), threshold: [lo, hi], isDynamic: false },
        },
      });
    }
  });
}

const HU_MIN = -1024;
const HU_MAX = 3071;
const clampHu = (v: number) => Math.max(HU_MIN, Math.min(HU_MAX, Math.round(v)));

// The bar shows -1024..+200 HU (everything lung work needs); values above
// still work, typed in the boxes, and sit at the bar's right end.
const BAR_MIN = -1024;
const BAR_MAX = 200;
const toPct = (hu: number) => ((Math.max(BAR_MIN, Math.min(BAR_MAX, hu)) - BAR_MIN) / (BAR_MAX - BAR_MIN)) * 100;
const fromPct = (pct: number) => BAR_MIN + (Math.max(0, Math.min(100, pct)) / 100) * (BAR_MAX - BAR_MIN);
// Drags snap to 10 HU.
const snap = (hu: number) => clampHu(Math.round(hu / 10) * 10);

// Landmarks under the bar.
const BAR_TICKS = [
  { hu: -1000, label: 'air' },
  { hu: -700, label: 'lung' },
  { hu: -400, label: 'GGO' },
  { hu: 0, label: 'tissue' },
];

// CT value (HU) of the voxel under the mouse in whichever viewport it's
// over, or null (not over an image / no value). Walks up from the event
// target to the viewport element cornerstone enabled.
function huUnderPointer(e: MouseEvent): number | null {
  let el = e.target as HTMLElement | null;
  for (let i = 0; el && i < 8; i++, el = el.parentElement) {
    let enabled;
    try {
      enabled = getEnabledElement(el as any);
    } catch {
      enabled = null;
    }
    if (!enabled?.viewport) {
      continue;
    }
    try {
      const vp = enabled.viewport as any;
      const rect = el.getBoundingClientRect();
      const world = vp.canvasToWorld([e.clientX - rect.left, e.clientY - rect.top]);
      const data = vp.getImageData?.();
      if (!data?.imageData || !data.voxelManager) {
        return null;
      }
      const [i0, j0, k0] = data.imageData.worldToIndex(world).map(Math.round);
      const [w, h, d] = data.dimensions;
      if (i0 < 0 || j0 < 0 || k0 < 0 || i0 >= w || j0 >= h || k0 >= (d || 1)) {
        return null;
      }
      const v = data.voxelManager.getAtIJK(i0, j0, k0);
      return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
    } catch {
      return null;
    }
  }
  return null;
}

// Follows the mouse over the images while the option is on (one lookup per
// frame at most).
function useHuUnderPointer(active: boolean): number | null {
  const [hu, setHu] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      setHu(null);
      return;
    }
    let frame = 0;
    let last: MouseEvent | null = null;
    const onMove = (e: MouseEvent) => {
      last = e;
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (last) {
            setHu(huUnderPointer(last));
          }
        });
      }
    };
    document.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      document.removeEventListener('mousemove', onMove);
      if (frame) {
        cancelAnimationFrame(frame);
      }
    };
  }, [active]);
  return hu;
}

// A number box that only applies on Enter / leaving it, so typing "-7..."
// doesn't jump the range around mid-number.
function HuInput({ value, onCommit, label }: { value: number; onCommit: (n: number) => void; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n)) {
      onCommit(clampHu(n));
    } else {
      setText(String(value));
    }
  };
  return (
    <input
      type="number"
      step={10}
      value={text}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setText(String(value));
        }
      }}
    />
  );
}

// The grey HU scale with the range as a coloured band, two handles to drag
// (or drag the band to move it), a click to move the nearer handle there,
// and a marker for the voxel under the mouse.
function HuBar({ lo, hi, cursorHu, onChange }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ what: 'lo' | 'hi' | 'band'; startHu: number; lo: number; hi: number } | null>(null);
  const huAt = (clientX: number) => {
    const r = ref.current.getBoundingClientRect();
    return fromPct(((clientX - r.left) / r.width) * 100);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) {
      return;
    }
    const hu = huAt(e.clientX);
    const target = (e.target as HTMLElement).dataset.part as 'lo' | 'hi' | 'band' | undefined;
    let what = target;
    if (!what) {
      // Click on the bare track: move the nearer handle there.
      what = Math.abs(hu - lo) <= Math.abs(hu - hi) ? 'lo' : 'hi';
      onChange(what === 'lo' ? { min: snap(Math.min(hu, hi)), max: hi } : { min: lo, max: snap(Math.max(hu, lo)) });
    }
    drag.current = { what, startHu: hu, lo, hi };
    ref.current.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) {
      return;
    }
    const hu = huAt(e.clientX);
    if (d.what === 'lo') {
      onChange({ min: snap(Math.min(hu, d.hi - 10)), max: d.hi });
    } else if (d.what === 'hi') {
      onChange({ min: d.lo, max: snap(Math.max(hu, d.lo + 10)) });
    } else {
      const shift = Math.max(BAR_MIN - d.lo, Math.min(BAR_MAX - d.hi, hu - d.startHu));
      onChange({ min: snap(d.lo + shift), max: snap(d.hi + shift) });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    drag.current = null;
    ref.current?.releasePointerCapture?.(e.pointerId);
  };
  // Arrow keys nudge a focused handle by 10 HU (50 with Shift).
  const onKey = (which: 'lo' | 'hi') => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 50 : 10) * (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0);
    if (!step) {
      return;
    }
    e.preventDefault();
    if (which === 'lo') {
      onChange({ min: clampHu(Math.min(lo + step, hi - 10)), max: hi });
    } else {
      onChange({ min: lo, max: clampHu(Math.max(hi + step, lo + 10)) });
    }
  };
  const inside = cursorHu !== null && cursorHu >= lo && cursorHu <= hi;
  return (
    <div className="huBarWrap">
      <div
        ref={ref}
        className="huBar"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        title="Drag the handles or the band; click the scale to move the nearer handle"
      >
        <div className="huBand" data-part="band" style={{ left: `${toPct(lo)}%`, width: `${toPct(hi) - toPct(lo)}%` }} />
        {(['lo', 'hi'] as const).map((which) => (
          <div
            key={which}
            className="huHandle"
            data-part={which}
            role="slider"
            tabIndex={0}
            aria-label={which === 'lo' ? 'Lowest HU' : 'Highest HU'}
            aria-valuemin={HU_MIN}
            aria-valuemax={HU_MAX}
            aria-valuenow={which === 'lo' ? lo : hi}
            onKeyDown={onKey(which)}
            style={{ left: `${toPct(which === 'lo' ? lo : hi)}%` }}
          />
        ))}
        {cursorHu !== null && (
          <div className={`huCursor ${inside ? 'in' : 'out'}`} style={{ left: `${toPct(cursorHu)}%` }} />
        )}
      </div>
      <div className="huTicks">
        {BAR_TICKS.map((t) => (
          <span key={t.hu} style={{ left: `${toPct(t.hu)}%` }}>
            {t.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function BrushHuRangeControl({ value, onChange }: { value: HuRange; onChange: (next: HuRange) => void }) {
  const lo = Math.min(value.min, value.max);
  const hi = Math.max(value.min, value.max);
  const preset = HU_PRESETS.find((p) => p.min === lo && p.max === hi);
  const cursorHu = useHuUnderPointer(value.enabled);
  const setRange = ({ min, max }) => onChange({ ...value, min, max });
  const inside = cursorHu !== null && cursorHu >= lo && cursorHu <= hi;

  return (
    <div className={`huRange ${value.enabled ? 'on' : ''}`}>
      <label className="huRangeToggle" title="Only paint voxels whose CT value is in this range">
        <input type="checkbox" checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} />
        <span>Only paint HU range</span>
        {!value.enabled && <span className="huRangeHint">e.g. skip vessels</span>}
      </label>
      {value.enabled && (
        <div className="huRangeBody">
          <div className="huChips">
            {HU_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className={`huChip ${preset?.name === p.name ? 'active' : ''}`}
                onClick={() => setRange({ min: p.min, max: p.max })}
                aria-pressed={preset?.name === p.name}
              >
                <span className="huChipName">{p.name}</span>
                <span className="huChipRange">
                  {p.min} … {p.max}
                </span>
              </button>
            ))}
          </div>
          <div className="huPresetTip">{preset ? preset.tip : 'Custom range'}</div>

          <HuBar lo={lo} hi={hi} cursorHu={cursorHu} onChange={setRange} />

          <div className="huRangeRow">
            <HuInput value={lo} label="Lowest HU" onCommit={(n) => setRange({ min: Math.min(n, hi), max: hi })} />
            <span>to</span>
            <HuInput value={hi} label="Highest HU" onCommit={(n) => setRange({ min: lo, max: Math.max(n, lo) })} />
            <span>HU</span>
          </div>

          <div className={`huReadout ${cursorHu === null ? '' : inside ? 'in' : 'out'}`}>
            {cursorHu === null ? (
              'Move the mouse over the image to see its HU here'
            ) : (
              <>
                Under the cursor: <b>{cursorHu} HU</b> - {inside ? 'will be painted' : 'skipped'}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
