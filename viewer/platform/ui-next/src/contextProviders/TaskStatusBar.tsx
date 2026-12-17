import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../components/Icons';
import { useStatusBarSlot } from './statusBarSlot';

// A VS Code / JetBrains-style status bar at the bottom of the right side
// panel (drawn into the panel's slot, see statusBarSlot.ts), so it never
// covers the panel's content; with no right panel open it floats in the
// bottom-right corner. Always shown: the running task (with progress) or the latest message (errors and
// warnings highlighted), else a bell with the number of messages. Clicking
// it opens the details: every running task with its progress and time, and
// all messages so far (until cleared).

export type RunningTask = {
  id: string;
  title: string;
  message: string;
  started: number;
  updated: number;
  // Set when the task can be stopped: shows a Stop button.
  onCancel?: () => void;
  cancelling?: boolean;
};

export type FinishedTask = {
  id: string;
  title: string;
  message: string;
  status: 'done' | 'success' | 'info' | 'error' | 'warning';
  finished: number;
  tookMs: number | null;
};

export type Flash = {
  title: string;
  message: string;
  status: FinishedTask['status'];
};

// Error / warning rows are highlighted with these.
const ALERT = {
  error: { color: '#f87171', bg: 'rgba(69, 10, 10, 0.95)' },
  warning: { color: '#fbbf24', bg: 'rgba(66, 32, 6, 0.95)' },
};
const alertOf = (status: string) => ALERT[status as keyof typeof ALERT] || null;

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

// Height of the bar.
export const STATUS_BAR_HEIGHT = 24;

// Stop button of a running task, or "Stopping..." once pressed.
function StopButton({ task, onCancelTask }: { task: RunningTask; onCancelTask: (id: string) => void }) {
  if (!task.onCancel) {
    return null;
  }
  if (task.cancelling) {
    return <span style={{ color: ALERT.warning.color, whiteSpace: 'nowrap' }}>Stopping...</span>;
  }
  return (
    <span
      role="button"
      title="Stop this run"
      onClick={(evt) => {
        evt.stopPropagation();
        onCancelTask(task.id);
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '0 6px',
        border: `1px solid ${ALERT.error.color}`,
        borderRadius: 3,
        color: ALERT.error.color,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        lineHeight: '15px',
      }}
    >
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
        <rect width="8" height="8" rx="1" fill={ALERT.error.color} />
      </svg>
      Stop
    </span>
  );
}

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
  if (status === 'info') {
    return <Icons.Info style={{ ...iconStyle, color: COLORS.accent }} />;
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

const BellIcon = () => (
  <svg
    viewBox="0 0 24 24"
    style={iconStyle}
    fill="none"
    stroke={COLORS.muted}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

// One item in the bar. A long text is cut off with "..."; the whole of it is
// in the tooltip and in the details (click).
const rowStyle: React.CSSProperties = {
  position: 'relative',
  cursor: 'pointer',
  minWidth: 0,
  maxWidth: '100%',
  height: STATUS_BAR_HEIGHT - 4,
  padding: '0 8px',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  border: '1px solid transparent',
  borderRadius: 3,
  overflow: 'hidden',
};

const rowLineStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  lineHeight: '16px',
  minWidth: 0,
};

const rowTextStyle: React.CSSProperties = {
  flex: '1 1 auto',
  minWidth: 0,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

function label(title: string, message: string) {
  return title && message ? `${title}: ${message}` : title || message;
}

type Props = {
  tasks: RunningTask[];
  history: FinishedTask[];
  flash: Flash | null;
  // Errors/warnings not yet looked at (the details not opened since).
  unseenAlerts: number;
  onClearHistory: () => void;
  onDismissFlash: () => void;
  onCancelTask: (id: string) => void;
  onOpened: () => void;
};

const TaskStatusBar = ({
  tasks,
  history,
  flash,
  unseenAlerts,
  onClearHistory,
  onDismissFlash,
  onCancelTask,
  onOpened,
}: Props) => {
  const [open, setOpen] = useState(false);
  const slot = useStatusBarSlot();

  useEffect(() => {
    if (open) {
      onOpened();
    }
  }, [open, unseenAlerts, onOpened]);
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

  // The row shows the most recently updated running task.
  const current = tasks.length ? tasks.reduce((a, b) => (b.updated > a.updated ? b : a)) : null;
  const now = Date.now();

  const bar = (
    <div
      ref={rootRef}
      style={{
        ...(slot
          ? { position: 'relative', borderTop: `1px solid ${COLORS.border}` }
          : {
              position: 'fixed',
              right: 8,
              bottom: 6,
              zIndex: 1000,
              maxWidth: 'min(420px, 70vw)',
              border: `1px solid ${COLORS.border}`,
              borderRadius: 4,
              boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
            }),
        height: STATUS_BAR_HEIGHT,
        fontSize: 12,
        color: COLORS.text,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 4,
        padding: '0 2px',
        background: '#090c29',
      }}
    >
      {open && (
        <div
          style={{
            position: 'absolute',
            right: slot ? 4 : 0,
            bottom: STATUS_BAR_HEIGHT + 4,
            zIndex: 1000,
            width: slot ? 'calc(100% - 8px)' : 380,
            maxWidth: 'calc(100vw - 12px)',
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
                <StopButton task={task} onCancelTask={onCancelTask} />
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
                <span>Messages ({history.length})</span>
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
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}>
                    <span style={{ fontWeight: 600, color: alertOf(item.status)?.color }}>{item.title}</span>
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
      {flash && (
        <div
          onClick={() => setOpen((o) => !o)}
          title={label(flash.title, flash.message)}
          style={{
            ...rowStyle,
            background: alertOf(flash.status)?.bg || COLORS.bg,
            border: `1px solid ${alertOf(flash.status)?.color || COLORS.border}`,
            borderLeft: `3px solid ${alertOf(flash.status)?.color || COLORS.border}`,
          }}
        >
          <div style={rowLineStyle}>
            <StatusIcon status={flash.status} />
            <span style={rowTextStyle}>
              {flash.title && <span style={{ fontWeight: 600, color: alertOf(flash.status)?.color }}>{flash.title}</span>}
              {flash.title && flash.message ? ': ' : ''}
              {flash.message}
            </span>
            <span
              title="Dismiss"
              style={{ color: COLORS.muted, marginLeft: 4 }}
              onClick={(evt) => {
                evt.stopPropagation();
                onDismissFlash();
              }}
            >
              ✕
            </span>
          </div>
        </div>
      )}
      {current && (
        <div
          onClick={() => setOpen((o) => !o)}
          title={`${label(current.title, current.message)} (click for details)`}
          style={rowStyle}
        >
          <div style={rowLineStyle}>
            <StatusIcon status="running" />
            <span style={rowTextStyle}>{label(current.title, current.message)}</span>
            {tasks.length > 1 && <span style={{ color: COLORS.muted }}>+{tasks.length - 1}</span>}
            <StopButton task={current} onCancelTask={onCancelTask} />
          </div>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
            <ProgressLine value={progressOf(current.message)} />
          </div>
        </div>
      )}
      {!current && !flash && !unseenAlerts && (
        <div
          onClick={() => setOpen((o) => !o)}
          title={history.length ? 'Show messages' : 'No messages'}
          style={rowStyle}
        >
          <div style={rowLineStyle}>
            <BellIcon />
            <span style={{ color: COLORS.muted }}>{history.length ? history.length : 'Ready'}</span>
          </div>
        </div>
      )}
      {!current && !flash && unseenAlerts > 0 && (
        <div
          onClick={() => setOpen(true)}
          title="Show errors"
          style={{ ...rowStyle, border: `1px solid ${ALERT.error.color}`, borderLeft: `3px solid ${ALERT.error.color}` }}
        >
          <div style={rowLineStyle}>
            <StatusIcon status="error" />
            <span style={{ color: ALERT.error.color, fontWeight: 600 }}>
              {unseenAlerts} {unseenAlerts === 1 ? 'problem' : 'problems'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
};

export default TaskStatusBar;
