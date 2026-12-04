import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../components/Icons';

// A VS Code / JetBrains-style background-task indicator: one small row in
// the bottom-right corner while something is running (or for a moment after
// it finished), instead of a notification window over the images. Clicking
// it opens the details: every running task with its progress and time, and
// the recently finished ones.

export type RunningTask = {
  id: string;
  title: string;
  message: string;
  started: number;
  updated: number;
};

export type FinishedTask = {
  id: string;
  title: string;
  message: string;
  status: 'done' | 'success' | 'error' | 'warning';
  finished: number;
  tookMs: number | null;
};

export type Flash = {
  title: string;
  message: string;
  status: FinishedTask['status'];
};

const COLORS = {
  bg: 'rgba(9, 12, 41, 0.94)',
  border: '#3a3f99',
  text: '#e5e7eb',
  muted: '#9ca3af',
  accent: '#5acce6',
  track: 'rgba(90, 204, 230, 0.2)',
  hover: 'rgba(90, 204, 230, 0.12)',
};

// "45%" or "3 of 8" in a message -> 0..1, else null.
export function progressOf(message: string): number | null {
  const pct = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(message || '');
  if (pct) {
    return Math.min(1, Number(pct[1]) / 100);
  }
  const of = /(\d+)\s*(?:of|\/)\s*(\d+)/.exec(message || '');
  if (of && Number(of[2]) > 0) {
    return Math.min(1, Number(of[1]) / Number(of[2]));
  }
  return null;
}

function formatDuration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) {
    return `${s} s`;
  }
  const m = Math.floor(s / 60);
  return `${m} min ${s % 60} s`;
}

function formatTime(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const iconStyle = { width: 14, height: 14, flex: '0 0 auto' };

function StatusIcon({ status }: { status: FinishedTask['status'] | 'running' }) {
  if (status === 'running') {
    return <Icons.LoadingSpinner className="animate-spin" style={iconStyle} />;
  }
  if (status === 'error') {
    return <Icons.StatusError style={iconStyle} />;
  }
  if (status === 'warning') {
    return <Icons.StatusWarning style={iconStyle} />;
  }
  return <Icons.StatusSuccess style={iconStyle} />;
}

function ProgressLine({ value }: { value: number | null }) {
  if (value == null) {
    return null;
  }
  return (
    <div style={{ height: 2, background: COLORS.track, borderRadius: 1, overflow: 'hidden' }}>
      <div style={{ width: `${Math.round(value * 100)}%`, height: '100%', background: COLORS.accent }} />
    </div>
  );
}

function label(title: string, message: string) {
  return title && message ? `${title}: ${message}` : title || message;
}

type Props = {
  tasks: RunningTask[];
  history: FinishedTask[];
  flash: Flash | null;
  onClearHistory: () => void;
};

const TaskStatusBar = ({ tasks, history, flash, onClearHistory }: Props) => {
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  // Elapsed times in the details tick while it's open.
  useEffect(() => {
    if (!open || !tasks.length) {
      return;
    }
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [open, tasks.length]);

  // Closes on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (evt: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(evt.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (evt: KeyboardEvent) => evt.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!tasks.length && !flash && !open) {
    return null;
  }

  // The row shows the most recently updated running task.
  const current = tasks.length ? tasks.reduce((a, b) => (b.updated > a.updated ? b : a)) : null;
  const now = Date.now();

  return (
    <div
      ref={rootRef}
      style={{
        position: 'fixed',
        right: 8,
        bottom: 6,
        zIndex: 1000,
        fontSize: 12,
        color: COLORS.text,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 4,
        pointerEvents: 'none',
      }}
    >
      {open && (
        <div
          style={{
            pointerEvents: 'auto',
            width: 380,
            maxHeight: '50vh',
            overflowY: 'auto',
            background: COLORS.bg,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 6,
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ padding: '6px 10px', color: COLORS.muted, display: 'flex', justifyContent: 'space-between' }}>
            <span>{tasks.length ? `Running (${tasks.length})` : 'Nothing running'}</span>
            <span style={{ cursor: 'pointer' }} title="Close" onClick={() => setOpen(false)}>
              ✕
            </span>
          </div>
          {tasks.map((task) => (
            <div key={task.id} style={{ padding: '6px 10px', borderTop: `1px solid ${COLORS.border}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <StatusIcon status="running" />
                <span style={{ fontWeight: 600, flex: 1 }}>{task.title || 'Working'}</span>
                <span style={{ color: COLORS.muted }}>{formatDuration(now - task.started)}</span>
              </div>
              {task.message && <div style={{ margin: '3px 0 4px 20px', color: COLORS.muted }}>{task.message}</div>}
              <div style={{ marginLeft: 20 }}>
                <ProgressLine value={progressOf(task.message)} />
              </div>
            </div>
          ))}
          {history.length > 0 && (
            <>
              <div
                style={{
                  padding: '6px 10px',
                  color: COLORS.muted,
                  borderTop: `1px solid ${COLORS.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>Recent</span>
                <span style={{ cursor: 'pointer' }} onClick={onClearHistory}>
                  Clear
                </span>
              </div>
              {history.map((item) => (
                <div
                  key={`${item.id}-${item.finished}`}
                  style={{ padding: '4px 10px', display: 'flex', gap: 6, alignItems: 'flex-start' }}
                >
                  <span style={{ marginTop: 1 }}>
                    <StatusIcon status={item.status} />
                  </span>
                  <span style={{ flex: 1 }}>
                    <span style={{ fontWeight: 600 }}>{item.title}</span>
                    {item.message && <span style={{ color: COLORS.muted }}> - {item.message}</span>}
                  </span>
                  <span style={{ color: COLORS.muted, whiteSpace: 'nowrap' }}>
                    {item.tookMs != null ? formatDuration(item.tookMs) : formatTime(item.finished)}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {(current || flash) && (
        <div
          onClick={() => setOpen((o) => !o)}
          title={current ? 'Show running tasks' : 'Show recent tasks'}
          style={{
            pointerEvents: 'auto',
            cursor: 'pointer',
            maxWidth: 420,
            minHeight: 22,
            padding: '2px 8px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            background: COLORS.bg,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 4,
            boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', overflow: 'hidden' }}>
            <StatusIcon status={current ? 'running' : flash.status} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {current ? label(current.title, current.message) : label(flash.title, flash.message)}
            </span>
            {tasks.length > 1 && <span style={{ color: COLORS.muted }}>+{tasks.length - 1}</span>}
          </div>
          {current && (
            <div style={{ marginTop: 1 }}>
              <ProgressLine value={progressOf(current.message)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TaskStatusBar;
