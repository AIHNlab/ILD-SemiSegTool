// "Lung Density" tab: the standard quantitative-CT density numbers of the
// lung under the current segmentation - LAA% (low attenuation, emphysema /
// air trapping), HAA% (high attenuation, ground glass / fibrosis), Perc15,
// mean density, histogram skewness / kurtosis, volume and mass - for the whole
// lung, each side and each lobe. The work happens on the server (backend
// lib/lung_density.py); MonaiLabelPanel.analyseDensity sends the mask.

import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { Needs, SectionSummary } from './SectionBits';
import { useActionTab, ActionTabProps } from './useActionTab';
import { isLungKernel } from './FissureAnalysis';
import './BaseTab.css';
import './Preprocessing.css';
import './AirwaySplit.css';
import './LungDensity.css';

interface LungDensityProps extends ActionTabProps {
  // Resolves to the server's results, or null if it failed (already reported).
  onAnalyse: () => Promise<any>;
}

// Feather-style "bar-chart-2" icon.
const DensityIcon = () => (
  <svg viewBox="0 0 24 24" width="16px" height="16px" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="14" />
  </svg>
);

const MAX_SLICE_MM = 1.25;

const fmt = (v, unit = '', digits?: number) =>
  v == null ? '—' : `${digits != null ? Number(v).toFixed(digits) : v}${unit}`;

// Scan-level warnings. Density thresholds are fixed HU values, so anything
// that shifts or spreads HU shifts the numbers (QIBA lung density profile).
function scanFlags(result): string[] {
  const scan = result?.scan;
  const flags = [];
  if (!scan) {
    return flags;
  }
  if (scan.sliceThicknessMm > MAX_SLICE_MM) {
    flags.push(`Slices are ${+scan.sliceThicknessMm.toFixed(2)} mm thick (> ${MAX_SLICE_MM} mm) - LAA% comes out lower`);
  }
  if (isLungKernel(scan.kernel) === true) {
    flags.push(`Sharp kernel (${scan.kernel}) - noise raises LAA%; use the soft-kernel reconstruction if there is one`);
  }
  if (scan.contrast) {
    flags.push(`Contrast-enhanced scan (${scan.contrast}) - mean density and HAA% are raised`);
  }
  if (result.air_off) {
    flags.push(`Air in the trachea reads ${result.air_hu} HU (expected about -1000) - all thresholds are shifted`);
  }
  return flags;
}

// The main numbers: [label, value, tooltip].
function mainRows(r): [string, string, string][] {
  return [
    ['Volume', fmt(r.volume_ml != null ? r.volume_ml / 1000 : null, ' L', 2), 'Lung volume'],
    ['LAA% < -950 HU', fmt(r.laa950_pct, ' %'), 'Low attenuation area: share of lung below -950 HU (emphysema, on an inspiratory scan)'],
    ['HAA% -600 to -250 HU', fmt(r.haa_pct, ' %'), 'High attenuation area (MESA definition): denser lung - ground glass, reticulation'],
    ['Mean density', fmt(r.mean_hu, ' HU'), 'Mean lung attenuation - rises with fibrosis'],
    ['Perc15', fmt(r.perc15_hu, ' HU'), 'HU below which the lowest 15 % of lung voxels lie - falls with emphysema'],
    ['Skewness', fmt(r.skewness), 'Asymmetry of the histogram (-1024 to -200 HU) - falls with fibrosis'],
    ['Kurtosis (excess)', fmt(r.kurtosis), 'Peakedness of the histogram (-1024 to -200 HU) - falls with fibrosis'],
  ];
}

function detailRows(r): [string, string, string][] {
  return [
    ['Mass', fmt(r.mass_g, ' g'), 'Tissue mass from density: (HU + 1000) / 1000 g/ml'],
    ['Median', fmt(r.median_hu, ' HU'), ''],
    ['SD', fmt(r.sd_hu, ' HU'), 'Spread of lung attenuation'],
    ['LAA% < -910 HU', fmt(r.laa910_pct, ' %'), ''],
    ['LAA% < -856 HU', fmt(r.laa856_pct, ' %'), 'Air trapping - only meaningful on an expiratory scan'],
  ];
}

function Row({ label, value, title = undefined, warn = false }) {
  return (
    <div className={`preprocessStatsRow${warn ? ' fissureFlag' : ''}`} title={title}>
      <span className="preprocessStatsLabel">{label}</span>
      <span className="preprocessStatsValue">{value}</span>
    </div>
  );
}

// Whole-lung histogram, -1000..0 HU, with the LAA (-950) line and HAA band.
function Histogram({ histogram }) {
  const { start, step, counts } = histogram || {};
  if (!counts?.length) {
    return null;
  }
  const W = 200;
  const H = 56;
  const max = Math.max(...counts) || 1;
  const x = (hu) => ((hu - start) / (step * counts.length)) * W;
  const bw = W / counts.length;
  return (
    <div className="densityHistogram" title="Whole-lung histogram, -1000 to 0 HU">
      <svg viewBox={`0 0 ${W} ${H + 10}`} width="100%" preserveAspectRatio="none">
        <rect x={x(-600)} y={0} width={x(-250) - x(-600)} height={H} className="densityHaaBand" />
        {counts.map((c, i) => {
          const h = (c / max) * H;
          return <rect key={i} x={i * bw} y={H - h} width={bw} height={h} className="densityBar" />;
        })}
        <line x1={x(-950)} x2={x(-950)} y1={0} y2={H} className="densityLaaLine" />
        <text x={0} y={H + 9} className="densityAxis">-1000</text>
        <text x={x(-500)} y={H + 9} className="densityAxis" textAnchor="middle">-500</text>
        <text x={W} y={H + 9} className="densityAxis" textAnchor="end">0 HU</text>
      </svg>
      <div className="densityLegend">
        <span><i className="densityLegendLaa" />-950 HU</span>
        <span><i className="densityLegendHaa" />HAA band</span>
      </div>
    </div>
  );
}

// The classes measured as lung - the same rule as
// MonaiLabelPanel.analyseDensity: every class of a lung / ILD / lobe model
// except the airways.
function lungClasses(info): string[] {
  const names = new Set<string>();
  Object.entries(info?.modelLabelNames || {}).forEach(([model, labels]) => {
    if (/lung|ild|lobe/i.test(model)) {
      (labels as string[]).forEach((n) => names.add(n));
    }
  });
  ['airway', 'trachea', 'bronchi'].forEach((n) => names.delete(n));
  return Array.from(names);
}

const LungDensity = forwardRef<any, LungDensityProps>((props, ref) => {
  const { isBusy, setBusy, onAnalyse } = props;
  const { tabId, onSelectActionTab } = useActionTab(props);
  // Kept by MonaiLabelPanel (props.result), so it is saved and loaded with
  // the segmentation.
  const result = props.result ?? null;
  const setResult = (value: any) => props.onResult?.(value);
  const [details, setDetails] = useState(false);

  useImperativeHandle(ref, () => ({
    onEnterActionTab: () => {},
    onLeaveActionTab: () => {},
  }));

  const run = async () => {
    setBusy(true);
    try {
      const r = await onAnalyse();
      if (r) {
        setResult(r);
      }
    } finally {
      setBusy(false);
    }
  };

  const regions = result?.regions || [];
  const whole = regions.find((r) => r.key === 'whole');
  return (
    <div className="tab">
      <input
        type="checkbox"
        name="rd"
        id={tabId}
        className="tab-switch"
        defaultValue="density"
        onClick={onSelectActionTab}
      />
      <label htmlFor={tabId} className="tab-label">
        <span className="tabLabelText">
          Lung Density
          {isBusy && <span className="tabBusyIndicator" title="Running…" />}
        </span>
        <SectionSummary
          text={isBusy ? 'measuring…' : whole?.laa950_pct != null ? `LAA ${Number(whole.laa950_pct).toFixed(1)} %` : result ? 'done' : null}
          tone={whole && !isBusy ? 'ok' : undefined}
        />
      </label>
      <div className="tab-content">
        <p style={{ fontSize: 'smaller' }}>
          Density numbers (LAA%, HAA%, Perc15, histogram) of the segmented lung. With lobes,
          each lobe is measured too.
        </p>
        {lungClasses(props.info).length > 0 && <Needs
          items={[{ label: 'Lung', classes: lungClasses(props.info), model: 'nnunet_lung, nnunet_ild or nnunet_lobes' }]}
          present={props.presentClasses ?? null}
        />}
        <button className="airwaySplitButton" onClick={run} disabled={isBusy}>
          {isBusy ? <span className="airwaySplitSpinner" /> : <DensityIcon />}
          <span>{isBusy ? 'Measuring…' : 'Measure Density'}</span>
        </button>
        {result && whole && (
          <div className="preprocessStats airwayStats densityStats">
            {scanFlags(result).map((flag) => (
              <Row key={flag} label="⚠ Scan" value={flag} warn />
            ))}
            <div className="preprocessStatsRow fissureStatsHeader">
              <span>Whole lung</span>
            </div>
            {mainRows(whole).map(([name, value, tip]) => <Row key={name} label={name} value={value} title={tip} />)}
            {details && detailRows(whole).map(([name, value, tip]) => <Row key={name} label={name} value={value} title={tip} />)}
            <Histogram histogram={result.histogram} />

            <div className="preprocessStatsRow fissureStatsHeader">
              <span>By region</span>
            </div>
            <table className="densityTable">
              <thead>
                <tr>
                  <th />
                  <th title="Volume">L</th>
                  <th title="LAA% < -950 HU">LAA</th>
                  <th title="HAA% -600 to -250 HU">HAA</th>
                  <th title="Mean density (HU)">Mean</th>
                  <th title="Perc15 (HU)">P15</th>
                </tr>
              </thead>
              <tbody>
                {regions.filter((r) => r.key !== 'whole').map((r) => (
                  <tr key={r.key}>
                    <td>{r.name}</td>
                    {r.too_small ? (
                      <td colSpan={5}>too small</td>
                    ) : (
                      <>
                        <td>{fmt(r.volume_ml / 1000, '', 2)}</td>
                        <td>{fmt(r.laa950_pct, '', 1)}</td>
                        <td>{fmt(r.haa_pct, '', 1)}</td>
                        <td>{fmt(r.mean_hu, '', 0)}</td>
                        <td>{fmt(r.perc15_hu, '', 0)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {result.side_split !== 'lobes' && (
              <p className="densityNote">
                {result.lobe_coverage_pct > 0
                  ? `Lobes cover only ${result.lobe_coverage_pct} % of the lung (other classes are painted over them), so there are no per-lobe numbers and left / right is split at the midline.`
                  : 'No lobes - left / right is split at the midline. Run nnunet_lobes for per-lobe numbers.'}
              </p>
            )}
            {details && (
              <>
                <Row label="Image noise" value={fmt(result.noise_hu, ' HU')} title="Noise in the lung parenchyma - higher noise raises LAA%" />
                <Row label="Air in trachea" value={fmt(result.air_hu, ' HU')} title="Should be close to -1000 HU (needs the trachea or airway class)" />
                <Row label="Kernel / slices" value={`${result.scan?.kernel || '?'} / ${fmt(result.scan?.sliceThicknessMm, ' mm')}`} />
              </>
            )}
            <button className="fissureDetailsToggle" onClick={() => setDetails(!details)}>
              {details ? 'Hide details' : 'More details'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

LungDensity.displayName = 'LungDensity';

export default LungDensity;
