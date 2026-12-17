// "Report" section: shows the ILD report of the current scan on screen (a
// full-window viewer; download from there if wanted) - a PDF for doctors (checks, impression, distribution, pattern
// extent by lobe, density, and fissures / airways when those tabs' results
// were saved) and a CSV with every number. Built on the server (backend
// lib/ild_report) from the user's newest SAVED lung, ILD and lobe
// segmentations (airways optional), so unsaved edits are not in it.
// Opening the section starts building the PDF in the background (about 10 s
// on the server, cached there), so "View report" is usually instant.
// Each row of the saves list has Run / Stop, and "Run all" runs them all: the
// models one at a time - queue, run and stop are MonaiLabelPanel's
// (runPipeline) - each result saved; the report opens once the queue is done.

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SectionSummary } from './SectionBits';
import { useActionTab, ActionTabProps } from './useActionTab';
import { loadBandMm } from './RegionalStats';
import { hideNotification } from '../../utils/GenericUtils';
import './BaseTab.css';
import './AirwaySplit.css';
import './Report.css';

// What the report reads, newest save of each (same rules as the backend).
// Fissures / airway measures: the newest save holding that tab's results.
// step: the pipeline step (MonaiLabelPanel PIPELINE_STEPS) that makes it -
// Fissure Analysis / Airway Split analyse the newest lobes / airways save.
type Needed = { key: string; label: string; models?: string[]; result?: string; required: boolean; step: string };
const NEEDED: Needed[] = [
  { key: 'lung', label: 'Lung', models: ['nnunet_lung'], required: true, step: 'lung' },
  { key: 'ild', label: 'ILD', models: ['nnunet_ild', 'sam2_ild'], required: true, step: 'ild' },
  { key: 'lobes', label: 'Lobes', models: ['nnunet_lobes'], required: true, step: 'lobes' },
  { key: 'airways', label: 'Airways', models: ['nnunet_airways'], required: false, step: 'airways' },
  { key: 'fissures', label: 'Fissures', result: 'fissures', required: false, step: 'fissures' },
  { key: 'airwaysplit', label: 'Airway split', result: 'airwaysplit', required: false, step: 'airwaysplit' },
];


type PipelineStepInfo = { key: string; label: string; model: string; analysis?: string };
type PipelineStatus = { state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; detail?: string };

interface ReportProps extends ActionTabProps {
  pipelineSteps?: PipelineStepInfo[];
  pipeline?: { seriesUID: string | null; steps: Record<string, PipelineStatus> };
  // Status of runs this page didn't start, by model (MonaiLabelPanel.watchServerRuns).
  serverRuns?: Record<string, string>;
  onPipelineRun?: (keys: string[]) => void;
  onPipelineStop?: (key: string | null) => void;
  // Shows a save in the viewer (MonaiLabelPanel.loadSave).
  onLoadSave?: (seriesUID: string, save: { tag: string; savedAt?: Date | null; results?: any; editedByHand?: boolean }) => Promise<unknown>;
}

type SaveInfo = { tag: string; savedAt: Date | null; results?: any; editedByHand?: boolean };
type Saves = Record<string, SaveInfo | null>;

const ReportIcon = () => (
  <svg viewBox="0 0 24 24" width="16px" height="16px" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="8" y1="13" x2="16" y2="13" />
    <line x1="8" y1="17" x2="13" y2="17" />
  </svg>
);

function newestSaves(list: any[]): Saves {
  const out: Saves = {};
  NEEDED.forEach((n) => {
    const hits = (list || [])
      .filter((s) => (n.models ? n.models.includes(s?.info?.model) : s?.info?.results?.[n.result] != null))
      .map((s) => ({
        tag: s.tag,
        ts: Number(s.info?.ts) || (s.info?.saved_at ? Date.parse(s.info.saved_at) / 1000 : 0),
        savedAt: s.info?.saved_at ? new Date(s.info.saved_at) : s.info?.ts ? new Date(s.info.ts * 1000) : null,
        results: s.info?.results,
        editedByHand: s.info?.edited_by_hand === true || s.info?.edited_by_hand === 'yes',
      }))
      .sort((a, b) => a.ts - b.ts);
    const last = hits[hits.length - 1];
    out[n.key] = last ? { tag: last.tag, savedAt: last.savedAt, results: last.results, editedByHand: last.editedByHand } : null;
  });
  return out;
}

// Identifies one build: same scan, band and saves = same report.
const buildKey = (uid: string, mm: number, saves: Saves | null) =>
  [uid, mm, ...NEEDED.map((n) => saves?.[n.key]?.tag || '-')].join('|');

const fmtDate = (d: Date | null) =>
  d ? d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

// Short form for the narrow rows: the time if it is today, else the day.
const fmtShort = (d: Date | null) => {
  if (!d) return '';
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

async function errorText(response: any): Promise<string> {
  const data = response?.response?.data ?? response?.data;
  if (data instanceof Blob) {
    try {
      const j = JSON.parse(await data.text());
      if (j?.detail) {
        return String(j.detail);
      }
    } catch {
      /* not JSON */
    }
  }
  if (response?.code === 'ECONNABORTED') {
    return 'the server took too long';
  }
  return response?.message || `HTTP ${response?.response?.status ?? response?.status ?? '?'}`;
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function fileName(response: any, fallback: string): string {
  const cd = response?.headers?.['content-disposition'] || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  return m ? m[1] : fallback;
}


type Shown = { url: string; blob: Blob; name: string; summary: any };

// Full-window report viewer: the PDF in the browser's own viewer, with
// download buttons. Esc or the backdrop closes it.
function ReportViewer({ shown, onClose, onCsv, csvBusy }: { shown: Shown; onClose: () => void; onCsv: () => void; csvBusy: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const s = shown.summary;
  return createPortal(
    <div className="reportViewerBackdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="reportViewer" role="dialog" aria-label="ILD report">
        <div className="reportViewerBar">
          <div className="reportViewerTitle">
            <span>ILD report</span>
            {s?.label && <span className={`reportViewerImpression ${s.level || ''}`}>{s.label} · confidence {s.confidence}</span>}
          </div>
          <button className="reportViewerBtn primary" onClick={() => saveFile(shown.blob, shown.name)}>Download PDF</button>
          <button className="reportViewerBtn" onClick={onCsv} disabled={csvBusy}>{csvBusy ? 'Preparing CSV…' : 'Download CSV'}</button>
          <button className="reportViewerClose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <iframe className="reportViewerFrame" src={`${shown.url}#view=FitH`} title="ILD report" />
      </div>
    </div>,
    document.body
  );
}

const Report = forwardRef<any, ReportProps>((props, ref) => {
  const { isBusy, setBusy, getActiveViewportInfo } = props;
  const { notification, tabId, onSelectActionTab } = useActionTab(props);
  const [saves, setSaves] = useState<Saves | null>(null);
  const [running, setRunning] = useState<'pdf' | 'csv' | null>(null);
  const [startedAt, setStartedAt] = useState<number>(0);
  const [elapsed, setElapsed] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const [loading, setLoading] = useState<string | null>(null); // tag of the save being loaded
  const closeViewer = useCallback(() => {
    setShown((cur) => {
      if (cur) {
        URL.revokeObjectURL(cur.url);
      }
      return null;
    });
  }, []);
  // Kept by MonaiLabelPanel (props.result): the impression of the last report.
  const summary = props.result ?? null;

  const seriesUid = () => getActiveViewportInfo?.()?.displaySet?.SeriesInstanceUID;

  // Background build started when the section opens: {key, promise of the response}.
  const prefetch = useRef<{ key: string; promise: Promise<any> } | null>(null);
  const [prepared, setPrepared] = useState<string | null>(null); // key of a finished background build

  const startPrefetch = (uid: string, current: Saves | null) => {
    if (!current || NEEDED.some((n) => n.required && !current[n.key])) {
      return;
    }
    const mm = loadBandMm();
    const key = buildKey(uid, mm, current);
    if (prefetch.current?.key === key) {
      return;
    }
    const promise = props.client().ild_report(uid, 'pdf', mm);
    prefetch.current = { key, promise };
    promise.then((r) => {
      if (prefetch.current?.key !== key) {
        return;
      }
      if (r?.status === 200) {
        setPrepared(key);
      } else {
        prefetch.current = null; // try again (and show the error) on click
      }
    });
  };

  // Resolves to the saves found (null if they could not be listed).
  const refreshSaves = useCallback(async (): Promise<Saves | null> => {
    const uid = seriesUid();
    if (!uid) {
      return null;
    }
    try {
      const r = await props.client().list_labels(uid);
      const next = r?.status === 200 ? newestSaves(r.data) : null;
      setSaves(next);
      startPrefetch(uid, next);
      return next;
    } catch {
      setSaves(null);
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.client, getActiveViewportInfo]);

  useImperativeHandle(ref, () => ({
    onEnterActionTab: () => refreshSaves(),
    onLeaveActionTab: () => {},
    // After a pipeline step saved.
    refresh: () => refreshSaves(),
    // The pipeline's queue is done: show the report if it can be built.
    openReport: async () => {
      const next = await refreshSaves();
      const lacking = next ? NEEDED.filter((n) => n.required && !next[n.key]) : NEEDED;
      if (lacking.length) {
        notification.show({
          title: 'Report',
          message: `All runs finished, but the report still needs: ${lacking.map((n) => n.label).join(', ')}.`,
          type: 'warning',
          duration: 8000,
        });
        return;
      }
      download('pdf', next);
    },
  }));

  useEffect(() => {
    if (!running) {
      return;
    }
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running, startedAt]);

  const missing = saves ? NEEDED.filter((n) => n.required && !saves[n.key]) : [];
  const ready = !!saves && missing.length === 0;

  // current: the saves to build from (default: the ones shown).
  const download = async (format: 'pdf' | 'csv', current: Saves | null = saves) => {
    const uid = seriesUid();
    if (!uid) {
      return;
    }
    const mm = loadBandMm();
    const key = buildKey(uid, mm, current);
    const reuse = format === 'pdf' && prefetch.current?.key === key ? prefetch.current.promise : null;
    setRunning(format);
    setStartedAt(Date.now());
    setElapsed(0);
    setBusy(true);
    const nid = shown || prepared === key
      ? null
      : notification.show({
          title: 'Report',
          message: 'Building the report (about 10 s)...',
          type: 'info',
          autoClose: false,
        });
    try {
      const response = await (reuse || props.client().ild_report(uid, format, mm));
      if (nid) {
        hideNotification(nid, notification);
      }
      if (!response || response.status !== 200) {
        notification.show({
          title: 'Report',
          message: `Could not build the report: ${await errorText(response)}`,
          type: 'error',
          duration: 10000,
        });
        refreshSaves();
        return;
      }
      let s: any = null;
      try {
        s = JSON.parse(response.headers?.['x-report-summary'] || '{}');
        if (s?.label) {
          props.onResult?.({ ...s, peripheralMm: mm, builtAt: new Date().toISOString() });
        }
      } catch {
        /* no summary */
      }
      const name = fileName(response, `ILD_report.${format}`);
      if (format === 'csv') {
        saveFile(response.data, name);
      } else {
        const blob = new Blob([response.data], { type: 'application/pdf' });
        setShown({ url: URL.createObjectURL(blob), blob, name, summary: s });
      }
    } catch (e) {
      if (nid) {
        hideNotification(nid, notification);
      }
      notification.show({ title: 'Report', message: `Could not build the report: ${await errorText(e)}`, type: 'error', duration: 10000 });
    } finally {
      setRunning(null);
      setBusy(false);
    }
  };

  const tone = summary?.level === 'high' ? 'warn' : summary ? 'ok' : undefined;

  const pipelineSteps = props.pipelineSteps || [];
  const uidNow = seriesUid();
  const pipelineStatus = props.pipeline?.seriesUID && props.pipeline.seriesUID === uidNow ? props.pipeline.steps : {};
  const stepActive = (k: string) => ['queued', 'running'].includes(pipelineStatus[k]?.state);
  const pipelineActive = pipelineSteps.some((st) => stepActive(st.key));
  const allActive = pipelineSteps.length > 0 && pipelineSteps.every((st) => stepActive(st.key));
  return (
    <div className="tab">
      <input type="checkbox" name="rd" id={tabId} className="tab-switch" defaultValue="report" onClick={onSelectActionTab} />
      <label htmlFor={tabId} className="tab-label">
        <span className="tabLabelText">
          Report
          {running && <span className="tabBusyIndicator" title="Building…" />}
        </span>
        <SectionSummary
          text={running ? 'building…' : pipelineActive ? 'pipeline running…' : prepared && saves && prepared === buildKey(seriesUid() || '', loadBandMm(), saves) ? 'ready' : summary ? 'done' : null}
          tone={running ? undefined : tone}
        />
      </label>
      <div className="tab-content">
        <p className="sectionIntro">
          Built from your latest <b>saved</b> segmentations.
          {pipelineSteps.length > 0 && <> <b>Run</b> makes and saves one; <b>Run all</b> does every step, then opens the report.</>}
        </p>

        <div className="reportSaves">
          {NEEDED.map((n, i) => {
            const s = saves?.[n.key];
            const step = pipelineSteps.find((p) => p.key === n.step);
            const st = step ? pipelineStatus[step.key] : undefined;
            const active = !!step && stepActive(step.key);
            // While the step is queued / running / just ended, its state replaces the date.
            // A run of this model from another tab or the page before a reload:
            // shown, but its result won't come to this page.
            const elsewhere = !active && step && !step.analysis ? props.serverRuns?.[step.model] : undefined;
            const stepText = st && st.state !== 'done'
              ? st.state === 'queued' ? 'queued' : st.state === 'running' ? st.detail || 'running…' : st.detail || st.state
              : elsewhere ?? null;
            return (
              <React.Fragment key={n.key}>
              {!n.required && NEEDED[i - 1]?.required && <div className="reportSavesGroup">Optional</div>}
              <div className={`reportSave ${s ? 'have' : n.required ? 'need' : 'optional'} ${st ? `step-${st.state}` : ''} ${elsewhere ? 'step-elsewhere' : ''}`}>
                <span className="reportSaveMark">
                  {st?.state === 'running' || elsewhere ? <span className="airwaySplitSpinner" /> : s ? '✓' : n.required ? '✗' : '–'}
                </span>
                <span className="reportSaveName" title={n.models ? `${n.label} (${n.models[0]})` : n.label}>{n.label}</span>
                <span className="reportSaveDate" title={elsewhere && stepText === elsewhere
                  ? 'Started on another page or before a reload - its result goes there, not here. Press Run to run it here.'
                  : stepText || (s ? `Saved ${fmtDate(s.savedAt)}` : undefined)}>
                  {stepText ?? (s ? fmtShort(s.savedAt) : saves ? (n.required ? 'not saved' : 'none') : '')}
                </span>
                {s && (
                  <button className="reportRunBtn" onClick={async () => {
                    setLoading(s.tag);
                    try {
                      await props.onLoadSave?.(uidNow, s);
                    } finally {
                      setLoading(null);
                    }
                  }}
                    disabled={!uidNow || !!loading || pipelineActive}
                    title={pipelineActive ? 'Wait for the runs to finish' : `Show this save (${fmtDate(s.savedAt)}) in the viewer`}>
                    {loading === s.tag ? '…' : 'Load'}
                  </button>
                )}
                {step && (active ? (
                  <button className="reportRunBtn stop" onClick={() => props.onPipelineStop?.(step.key)}
                    title={st?.state === 'queued' ? 'Remove from the queue' : 'Stop this run'}>
                    Stop
                  </button>
                ) : (
                  <button className="reportRunBtn" onClick={() => props.onPipelineRun?.([step.key])} disabled={!uidNow}
                    title={step.analysis ? `Run the ${step.label.toLowerCase()} on the newest ${step.model} save and save it with the result` : `Run ${step.model} and save the result`}>
                    Run
                  </button>
                ))}
              </div>
              </React.Fragment>
            );
          })}
          <div className="reportSavesFooter">
            {pipelineSteps.length > 0 && (
              <button className="reportRunBtn primary" onClick={() => props.onPipelineRun?.(pipelineSteps.map((p) => p.key))}
                disabled={!uidNow || allActive} title="Run every model one at a time, save each result, then open the report">
                Run all
              </button>
            )}
            {pipelineActive && (
              <button className="reportRunBtn stop" onClick={() => props.onPipelineStop?.(null)}>
                Stop all
              </button>
            )}
            <button className="reportRefresh" onClick={() => refreshSaves()} disabled={!!running} title="Check the saves again">
              ↻
            </button>
          </div>
        </div>
        {saves && missing.length > 0 && (
          <div className="reportHint">
            Run and save {missing.map((m) => m.models?.[0]).join(', ')} first.
          </div>
        )}

        <div className="reportActions">
          <button className="airwaySplitButton" onClick={() => download('pdf')} disabled={isBusy || !ready}>
            {running === 'pdf' ? <span className="airwaySplitSpinner" /> : <ReportIcon />}
            <span>{running === 'pdf' ? `Building… ${elapsed}s` : 'View report'}</span>
          </button>
          <button className="reportSecondary" onClick={() => download('csv')} disabled={isBusy || !ready}
            title="Download every number of the report as a CSV">
            {running === 'csv' ? `${elapsed}s` : 'CSV'}
          </button>
        </div>
        {shown && <ReportViewer shown={shown} onClose={closeViewer} onCsv={() => download('csv')} csvBusy={running === 'csv'} />}
        <div className="reportMeta">Peripheral band {loadBandMm()} mm (set in Regional Stats)</div>

        {summary?.label && !running && (
          <div className={`reportImpression ${summary.level || ''}`}>
            <div className="reportImpressionLabel">Impression</div>
            <div className="reportImpressionText">{summary.label}</div>
            <div className="reportImpressionMeta">
              Confidence {summary.confidence}
              {summary.lung_volume_l ? ` · lung ${Number(summary.lung_volume_l).toFixed(2)} L` : ''}
            </div>
            {summary.limitations?.length > 0 && (
              <div className="reportImpressionLimits">{summary.limitations.join(' · ')}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export default Report;
