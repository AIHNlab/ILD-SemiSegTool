// "Report" section: shows the ILD report of the current scan on screen (a
// full-window viewer; download from there if wanted) - a PDF for doctors (checks, impression, distribution, pattern
// extent by lobe, density, and fissures / airways when those tabs' results
// were saved) and a CSV with every number. Built on the server (backend
// lib/ild_report) from the user's newest SAVED lung, ILD and lobe
// segmentations (airways optional), so unsaved edits are not in it.
// Opening the section starts building the PDF in the background (about 10 s
// on the server, cached there), so "View report" is usually instant.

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
type Needed = { key: string; label: string; models?: string[]; result?: string; required: boolean };
const NEEDED: Needed[] = [
  { key: 'lung', label: 'Lung', models: ['nnunet_lung'], required: true },
  { key: 'ild', label: 'ILD patterns', models: ['nnunet_ild', 'sam2_ild'], required: true },
  { key: 'lobes', label: 'Lobes', models: ['nnunet_lobes'], required: true },
  { key: 'airways', label: 'Airways', models: ['nnunet_airways'], required: false },
  { key: 'fissures', label: 'Fissure Analysis', result: 'fissures', required: false },
  { key: 'airwaysplit', label: 'Airway Split', result: 'airwaysplit', required: false },
];


type SaveInfo = { tag: string; savedAt: Date | null };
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
      }))
      .sort((a, b) => a.ts - b.ts);
    const last = hits[hits.length - 1];
    out[n.key] = last ? { tag: last.tag, savedAt: last.savedAt } : null;
  });
  return out;
}

// Identifies one build: same scan, band and saves = same report.
const buildKey = (uid: string, mm: number, saves: Saves | null) =>
  [uid, mm, ...NEEDED.map((n) => saves?.[n.key]?.tag || '-')].join('|');

const fmtDate = (d: Date | null) =>
  d ? d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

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

const Report = forwardRef<any, ActionTabProps>((props, ref) => {
  const { isBusy, setBusy, getActiveViewportInfo } = props;
  const { notification, tabId, onSelectActionTab } = useActionTab(props);
  const [saves, setSaves] = useState<Saves | null>(null);
  const [running, setRunning] = useState<'pdf' | 'csv' | null>(null);
  const [startedAt, setStartedAt] = useState<number>(0);
  const [elapsed, setElapsed] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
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

  const refreshSaves = useCallback(async () => {
    const uid = seriesUid();
    if (!uid) {
      return;
    }
    try {
      const r = await props.client().list_labels(uid);
      const next = r?.status === 200 ? newestSaves(r.data) : null;
      setSaves(next);
      startPrefetch(uid, next);
    } catch {
      setSaves(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.client, getActiveViewportInfo]);

  useImperativeHandle(ref, () => ({
    onEnterActionTab: () => refreshSaves(),
    onLeaveActionTab: () => {},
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

  const download = async (format: 'pdf' | 'csv') => {
    const uid = seriesUid();
    if (!uid) {
      return;
    }
    const mm = loadBandMm();
    const key = buildKey(uid, mm, saves);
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
  return (
    <div className="tab">
      <input type="checkbox" name="rd" id={tabId} className="tab-switch" defaultValue="report" onClick={onSelectActionTab} />
      <label htmlFor={tabId} className="tab-label">
        <span className="tabLabelText">
          Report
          {running && <span className="tabBusyIndicator" title="Building…" />}
        </span>
        <SectionSummary
          text={running ? 'building…' : prepared && saves && prepared === buildKey(seriesUid() || '', loadBandMm(), saves) ? 'ready' : summary ? 'done' : null}
          tone={running ? undefined : tone}
        />
      </label>
      <div className="tab-content">
        <p style={{ fontSize: 'smaller' }}>
          Opens the report on screen (download from there), built from your latest <b>saved</b> segmentations. Save first if you changed anything.
        </p>

        <div className="reportSaves">
          {NEEDED.map((n) => {
            const s = saves?.[n.key];
            return (
              <div key={n.key} className={`reportSave ${s ? 'have' : n.required ? 'need' : 'optional'}`}>
                <span className="reportSaveMark">{s ? '✓' : n.required ? '✗' : '–'}</span>
                <span className="reportSaveName">{n.label}{!n.required && <i> (optional)</i>}</span>
                <span className="reportSaveDate">{s ? fmtDate(s.savedAt) : saves ? (n.required ? 'not saved' : 'none') : ''}</span>
              </div>
            );
          })}
          <button className="reportRefresh" onClick={refreshSaves} disabled={!!running} title="Check the saves again">
            ↻
          </button>
        </div>
        {saves && missing.length > 0 && (
          <div className="reportHint">
            Run and save {missing.map((m) => m.models?.[0]).join(', ')} first.
          </div>
        )}

        <button className="airwaySplitButton" onClick={() => download('pdf')} disabled={isBusy || !ready}>
          {running === 'pdf' ? <span className="airwaySplitSpinner" /> : <ReportIcon />}
          <span>{running === 'pdf' ? `Building report… ${elapsed}s` : 'View report'}</span>
        </button>
        <button className="reportSecondary" onClick={() => download('csv')} disabled={isBusy || !ready}>
          {running === 'csv' ? `Building CSV… ${elapsed}s` : 'Download CSV (all numbers)'}
        </button>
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
