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

import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { useActionTab, ActionTabProps } from './useActionTab';
import { SectionSummary } from './SectionBits';
import { hideNotification, describeError, getLabelColor } from '../../utils/GenericUtils';
import { currentSegmentsInfo } from '../../utils/SegUtils';
import './BaseTab.css';
import './RegionalStats.css';

// Same shared, single labelmap segmentation every other tab in this panel
// reads/writes (see MonaiLabelPanel.tsx's getLabelmapVolume('1') and friends
// - there's no dynamic lookup anywhere else in this extension either).
const SEGMENTATION_ID = '1';

// Not a real segmentation class (see backend/lib/regional_stats.py's
// "unclassified" bucket) so it has no entry in the app's shared anatomy
// color table - pick a neutral, deliberately muted gray instead of letting
// getLabelColor() hash it to an arbitrary color.
const UNCLASSIFIED_COLOR = 'rgb(90, 100, 110)';

// getLabelColor() is the same lookup MonaiLabelPanel.segmentColor() uses for
// the actual on-screen segmentation overlay, so a class's color here always
// matches its color everywhere else in the viewer.
function classColor(name: string): string {
  if (name === 'unclassified') {
    return UNCLASSIFIED_COLOR;
  }
  const { r, g, b } = getLabelColor(name);
  return `rgb(${r}, ${g}, ${b})`;
}

// "Peripheral" = lung within this distance (mm) of the lung surface; the
// rest is "central". Commercial ILD tools let users pick 5-25 mm; 20 mm is
// the server's default. Remembered in this browser.
const BAND_CHOICES = [5, 10, 15, 20, 25];
const DEFAULT_BAND_MM = 20;
const BAND_STORAGE_KEY = 'ild.regionalStats.peripheralMm';

export function loadBandMm(): number {
  try {
    const v = Number(window.localStorage.getItem(BAND_STORAGE_KEY));
    return BAND_CHOICES.includes(v) ? v : DEFAULT_BAND_MM;
  } catch {
    return DEFAULT_BAND_MM;
  }
}

// The band picker: a row of mm buttons, a small cross-section sketch whose
// outer ring grows with the choice, and one line saying what it means.
function PeripheralBandPicker({ value, onChange, disabled }) {
  // Sketch: lung outline (r=20) with the peripheral ring drawn to scale
  // against 25 mm = 10 px.
  const ring = (value / 25) * 10;
  return (
    <div className="peripheralBand">
      <svg className="peripheralBandSketch" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r={20 - ring / 2} fill="none" stroke="#5acce6" strokeOpacity="0.55" strokeWidth={ring} />
        <circle cx="24" cy="24" r="20" fill="none" stroke="#cdd" strokeWidth="1.2" />
      </svg>
      <div className="peripheralBandBody">
        <div className="peripheralBandTitle">Peripheral band</div>
        <div className="peripheralBandChoices" role="radiogroup" aria-label="Peripheral band depth">
          {BAND_CHOICES.map((mm) => (
            <button
              key={mm}
              type="button"
              role="radio"
              aria-checked={value === mm}
              className={`peripheralBandChoice ${value === mm ? 'active' : ''}`}
              disabled={disabled}
              onClick={() => onChange(mm)}
              title={`Peripheral = the outer ${mm} mm under the lung surface`}
            >
              {mm}
            </button>
          ))}
          <span className="peripheralBandUnit">mm</span>
        </div>
        <div className="peripheralBandHint">
          Outer {value} mm under the lung surface counts as peripheral
          {value === DEFAULT_BAND_MM ? ' (default)' : ''}
        </div>
      </div>
    </div>
  );
}

function formatPercent(value: number | null) {
  return value === null || value === undefined ? '—' : `${value.toFixed(1)}%`;
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// A single 100%-stacked horizontal bar for one region: one colored segment
// per class, width proportional to its % of that region's lung volume, in
// the same fixed class order everywhere (never re-sorted by value - color
// must always mean the same class at a glance). A 2px dark gap between
// segments (regionalStatsBarSegment's border-right) keeps adjacent similar
// hues (e.g. reticulation/consolidation) visually separable, and every
// segment carries a native title tooltip with the exact number, since color
// proximity alone isn't reliable for that pair.
function RegionBar({ classPercent, columns }) {
  return (
    <div className="regionalStatsBar">
      {columns.map((name) => {
        const pct = classPercent[name];
        if (!pct) {
          return null;
        }
        return (
          <div
            key={name}
            className="regionalStatsBarSegment"
            title={`${cap(name)}: ${pct.toFixed(1)}%`}
            style={{ width: `${pct}%`, backgroundColor: classColor(name) }}
          />
        );
      })}
    </div>
  );
}

function RegionRow({ region, columns, expanded, onToggle, bandMm }) {
  const isEmpty = !region.lung_volume_ml;
  return (
    <div className="regionalStatsRegionRow">
      <div className="regionalStatsRegionHeader clickable-row" onClick={onToggle}>
        <span className="regionalStatsChevron">{expanded ? '▾' : '▸'}</span>
        <span
          className="regionalStatsRegionLabel"
          title={
            bandMm
              ? region.depth === 'peripheral'
                ? `Within ${bandMm} mm of the lung surface`
                : `Deeper than ${bandMm} mm from the lung surface`
              : undefined
          }
        >
          {cap(region.depth)}
        </span>
        {isEmpty ? (
          <div className="regionalStatsBarEmpty" title="No lung tissue in this region" />
        ) : (
          <RegionBar classPercent={region.class_percent} columns={columns} />
        )}
        <span className="regionalStatsVolume">{region.lung_volume_ml.toFixed(1)} mL</span>
      </div>
      {expanded && (
        <div className="regionalStatsDetails">
          {isEmpty ? (
            <div>No lung tissue in this region.</div>
          ) : (
            columns.map(
              (name) =>
                !!region.class_percent[name] && (
                  <div className="regionalStatsDetailRow" key={name}>
                    <span
                      className="segColor"
                      style={{ backgroundColor: classColor(name), height: 10, width: 10 }}
                    />
                    <span>
                      {cap(name)}: {formatPercent(region.class_percent[name])}
                    </span>
                  </div>
                )
            )
          )}
        </div>
      )}
    </div>
  );
}

const RegionalStats = forwardRef<any, ActionTabProps>((props, ref) => {
  const { isBusy, setBusy, getActiveViewportInfo } = props;
  const { notification, tabId, onSelectActionTab } = useActionTab(props);

  // Kept by MonaiLabelPanel (props.result), so it is saved and loaded with
  // the segmentation.
  const result = props.result ?? null;
  const setResult = (value: any) => props.onResult?.(value);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showTable, setShowTable] = useState(false);
  // Absent/true = visible; only explicit `false` entries hide a class - lets
  // a fresh compute show everything without pre-populating this per class.
  const [hiddenClasses, setHiddenClasses] = useState<Record<string, boolean>>({});
  const [bandMm, setBandMm] = useState<number>(loadBandMm);

  // Same no-op transition handling as the other action tabs (e.g.
  // AutoSegmentation) - MonaiLabelPanel calls these unconditionally when the
  // active tab switches.
  useImperativeHandle(ref, () => ({
    onEnterActionTab: () => {},
    onLeaveActionTab: () => {},
  }));

  const onCompute = async (mm: number = bandMm) => {
    const { displaySet } = getActiveViewportInfo();
    if (!displaySet) {
      return;
    }

    const nid = notification.show({
      title: 'MONAI Label',
      message: 'Computing regional statistics...',
      type: 'info',
      autoClose: false,
    });

    setBusy(true);
    try {
      const response = await props.client().regional_stats(displaySet.SeriesInstanceUID, mm);
      hideNotification(nid, notification);

      if (!response || response.status !== 200) {
        notification.show({
          title: 'MONAI Label',
          message: `Failed to compute regional statistics: ${describeError(response)}`,
          type: 'error',
          duration: 8000,
        });
        return;
      }

      setResult(response.data);
      // Keep the open rows and class filter when only the band changed.
      if (mm === bandMm && !result) {
        setExpanded({});
        setHiddenClasses({});
      }
    } catch (e) {
      hideNotification(nid, notification);
      notification.show({
        title: 'MONAI Label',
        message: `Failed to compute regional statistics: ${describeError(e)}`,
        type: 'error',
        duration: 8000,
      });
    } finally {
      setBusy(false);
    }
  };

  // Picking a band re-runs the stats straight away if some are on screen
  // (nothing to compare otherwise - Compute uses the choice).
  const onBandChange = (mm: number) => {
    if (mm === bandMm) {
      return;
    }
    setBandMm(mm);
    try {
      window.localStorage.setItem(BAND_STORAGE_KEY, String(mm));
    } catch {
      // private mode etc. - just not remembered
    }
    if (result && !isBusy) {
      onCompute(mm);
    }
  };
  const resultMm = result?.peripheral_distance_mm;
  const columns = result?.regions?.length ? Object.keys(result.regions[0].class_percent) : [];
  const visibleColumns = columns.filter((name) => !hiddenClasses[name]);

  const regionKey = (r) => `${r.side}-${r.zone}-${r.depth}`;
  const toggleRegion = (key) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  // Unchecking a class here isn't just a display filter for this tab - it
  // also hides that class's real segment in the viewport (every viewport
  // showing this segmentation, so this stays consistent across the 3-panel
  // MPR layout), and re-checking shows it again. "unclassified" (and any
  // other name with no live segment - e.g. from an older save whose classes
  // aren't the ones currently loaded) has nothing to toggle in the viewport,
  // so it only affects this tab's own display, same as before.
  const toggleClassVisible = (name) => {
    const willBeHidden = !hiddenClasses[name];
    const segmentationService = props.servicesManager?.services?.segmentationService;
    const segmentIndex = segmentationService
      ? currentSegmentsInfo(segmentationService).info[name]?.segmentIndex
      : undefined;
    if (segmentationService && segmentIndex !== undefined) {
      segmentationService
        .getViewportIdsWithSegmentation(SEGMENTATION_ID)
        .forEach((viewportId) => {
          segmentationService.setSegmentVisibility(
            viewportId,
            SEGMENTATION_ID,
            segmentIndex,
            !willBeHidden
          );
        });
    }
    setHiddenClasses((prev) => ({ ...prev, [name]: willBeHidden }));
  };

  return (
    <div className="tab">
      <input
        type="checkbox"
        name="rd"
        id={tabId}
        className="tab-switch"
        defaultValue="regionalstats"
        onClick={onSelectActionTab}
      />
      <label htmlFor={tabId} className="tab-label">
        <span className="tabLabelText">
          Regional Stats
          {isBusy && <span className="tabBusyIndicator" title="Computing…" />}
        </span>
        <SectionSummary
          text={isBusy ? 'computing…' : result ? `done · ${result.peripheral_distance_mm} mm` : null}
          tone={result && !isBusy ? 'ok' : undefined}
        />
      </label>
      <div className="tab-content">
        <p style={{ fontSize: 'smaller' }}>
          Combines the latest saved lung + ILD-class segmentations into
          12-region (side / zone / depth) volumetric statistics.
        </p>
        <PeripheralBandPicker value={bandMm} onChange={onBandChange} disabled={isBusy} />
        <button className="actionButton" onClick={() => onCompute()} disabled={isBusy}>
          {isBusy ? 'Computing…' : result ? 'Recompute Regional Stats' : 'Compute Regional Stats'}
        </button>
        {result && (
          <>
            <p className="regionalStatsCaption">
              Lung saved <b>{result.lung_saved_at}</b>, ILD saved <b>{result.ild_saved_at}</b>
              &nbsp;· peripheral = outer&nbsp;<b>{resultMm}&nbsp;mm</b>
            </p>
            {resultMm !== undefined && Number(resultMm) !== bandMm && !isBusy && (
              <p className="regionalStatsStaleWarning">
                These results use a {resultMm} mm band - press Recompute for {bandMm} mm.
              </p>
            )}
            {result.stale_pairing_warning && (
              <p className="regionalStatsStaleWarning">
                ⚠ Lung/ILD saves are far apart in time — may not be a matched pair.
              </p>
            )}
            <button
              className="regionalStatsViewToggle"
              onClick={() => setShowTable((v) => !v)}
            >
              {showTable ? 'Show as bars' : 'Show as table'}
            </button>

            {showTable ? (
              <div className="bodyTableContainer">
                <table className="optionsTable">
                  <thead>
                    <tr>
                      <th title={resultMm ? `Peripheral = outer ${resultMm} mm` : undefined}>Region</th>
                      <th>Lung Vol (mL)</th>
                      {visibleColumns.map((c) => (
                        <th key={c}>{cap(c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.regions.map((region, i) => (
                      <tr key={i}>
                        <td>
                          {cap(region.side)} / {cap(region.zone)} / {cap(region.depth)}
                        </td>
                        <td>{region.lung_volume_ml.toFixed(1)}</td>
                        {visibleColumns.map((c) => (
                          <td key={c}>{formatPercent(region.class_percent[c])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <>
                {['left', 'right'].map((side) => (
                  <div className="regionalStatsSide" key={side}>
                    <div className="regionalStatsSideTitle">{cap(side)} Lung</div>
                    {['upper', 'middle', 'lower'].map((zone) => {
                      const regions = result.regions.filter(
                        (r) => r.side === side && r.zone === zone
                      );
                      return (
                        <div className="regionalStatsZone" key={zone}>
                          <div className="regionalStatsZoneTitle">{cap(zone)}</div>
                          {regions.map((region) => {
                            const key = regionKey(region);
                            return (
                              <RegionRow
                                key={key}
                                region={region}
                                columns={visibleColumns}
                                expanded={!!expanded[key]}
                                onToggle={() => toggleRegion(key)}
                                bandMm={resultMm}
                              />
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                ))}

                <div className="regionalStatsLegend">
                  {columns.map((name) => (
                    <label className="regionalStatsLegendItem" key={name}>
                      <input
                        type="checkbox"
                        checked={!hiddenClasses[name]}
                        onChange={() => toggleClassVisible(name)}
                      />
                      <span
                        className="segColor"
                        style={{ backgroundColor: classColor(name), height: 10, width: 10 }}
                      />
                      {cap(name)}
                    </label>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
});

RegionalStats.displayName = 'RegionalStats';

export default RegionalStats;
