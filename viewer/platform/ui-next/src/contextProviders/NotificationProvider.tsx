import React, { createContext, useContext, useCallback, useEffect, useRef, useState, ReactNode } from 'react';
import PropTypes from 'prop-types';
import { Toaster, toast } from '../components';
import TaskStatusBar, { RunningTask, FinishedTask, Flash } from './TaskStatusBar';

const NotificationContext = createContext(null);

export const useNotification = () => useContext(NotificationContext);

// Every message goes to TaskStatusBar - small rows in the corner, VS
// Code-style - instead of a toast window over the images: loading messages
// as running tasks, the rest as a short-lived row (errors/warnings
// highlighted, and counted until the details are opened).
const FLASH_MS: Record<string, number> = { success: 3000, info: 5000, warning: 8000, error: 10000 };
const HISTORY_SIZE = 50;
const MERGE_MS = 1500;
// Safety net: a task never closed by its caller (a loading toast used to
// vanish by itself after 5 s) leaves the bar after this long without news.
const STALE_MS = 10 * 60 * 1000;
let taskCounter = 0;

const NotificationProvider = ({ children, service }) => {
  const DEFAULT_OPTIONS = {
    title: '',
    message: '',
    duration: 5000,
    position: 'bottom-right', // Aligning to Sonner's positioning system
    type: 'info', // info, success, error
  };

  const [tasks, setTasks] = useState<RunningTask[]>([]);
  const [history, setHistory] = useState<FinishedTask[]>([]);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [unseenAlerts, setUnseenAlerts] = useState(0);
  // Mirror of tasks for the (stable) show/hide callbacks.
  const tasksRef = useRef(new Map<string, RunningTask>());
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();

  const publishTasks = useCallback(() => {
    setTasks(Array.from(tasksRef.current.values()));
  }, []);

  // duration: the caller's, if it asked for longer than the default
  // (Infinity = stays until dismissed or the next message).
  const showFlash = useCallback((next: Flash, duration?: number) => {
    clearTimeout(flashTimer.current);
    setFlash(next);
    if (next.status === 'error' || next.status === 'warning') {
      setUnseenAlerts((n) => n + 1);
    }
    const base = FLASH_MS[next.status] ?? FLASH_MS.info;
    const ms = Math.max(base, typeof duration === 'number' && Number.isFinite(duration) ? duration : base);
    if (duration !== Infinity) {
      flashTimer.current = setTimeout(() => setFlash(null), ms);
    }
  }, []);

  const dismissFlash = useCallback(() => {
    clearTimeout(flashTimer.current);
    setFlash(null);
  }, []);

  const markSeen = useCallback(() => setUnseenAlerts(0), []);

  const upsertTask = useCallback(
    (id: string, title: string, message: string, onCancel?: () => void) => {
      const now = Date.now();
      const prev = tasksRef.current.get(id);
      tasksRef.current.set(id, {
        id,
        title: title || prev?.title || '',
        message: typeof message === 'string' ? message : prev?.message || '',
        started: prev?.started ?? now,
        updated: now,
        // Progress updates re-show the task without onCancel: keep the first one.
        onCancel: typeof onCancel === 'function' ? onCancel : prev?.onCancel,
        cancelling: prev?.cancelling,
      });
      publishTasks();
    },
    [publishTasks]
  );

  // Ends a running task (if id is one) and records it under Recent.
  const finishTask = useCallback(
    (id: string | null, status: FinishedTask['status'], title?: string, message?: string) => {
      const task = id != null ? tasksRef.current.get(id) : undefined;
      if (task) {
        tasksRef.current.delete(task.id);
        publishTasks();
      }
      if (!task && status === 'done') {
        return;
      }
      const now = Date.now();
      const entry: FinishedTask = {
        id: id ?? `note-${++taskCounter}`,
        title: title || task?.title || '',
        message: status === 'done' ? task?.message || '' : message || '',
        status,
        finished: now,
        tookMs: task ? now - task.started : null,
      };
      setHistory((prev) => {
        // The usual pattern is hide(loading id) then a separate success
        // message: fold that into the task's own entry instead of two rows.
        const last = prev[0];
        if (
          !task &&
          last?.status === 'done' &&
          last.title === entry.title &&
          now - last.finished < MERGE_MS
        ) {
          return [{ ...last, status, message: entry.message }, ...prev.slice(1)];
        }
        return [entry, ...prev].slice(0, HISTORY_SIZE);
      });
    },
    [publishTasks]
  );

  // The Stop button of a running task (show({..., onCancel})): calls the
  // caller's onCancel once and marks the task "Stopping..." until it ends.
  const cancelTask = useCallback(
    (id: string) => {
      const task = tasksRef.current.get(id);
      if (!task?.onCancel || task.cancelling) {
        return;
      }
      tasksRef.current.set(id, { ...task, cancelling: true, updated: Date.now() });
      publishTasks();
      try {
        task.onCancel();
      } catch (e) {
        console.error('Stopping the task failed', e);
      }
    },
    [publishTasks]
  );

  const show = useCallback(options => {
    const { id, title, message, duration, position, type, promise, autoClose, onCancel } = {
      ...DEFAULT_OPTIONS,
      ...options,
    };

    if (promise) {
      const taskId = id ?? `task-${++taskCounter}`;
      upsertTask(taskId, title || 'Loading...', '');
      promise.then(
        (data: unknown) => {
          const text = typeof message === 'function' ? message(data) : message;
          finishTask(taskId, 'success', title || 'Success', text);
          showFlash({ title: title || 'Success', message: text, status: 'success' });
        },
        (err: unknown) => {
          const text = typeof message === 'function' ? message(err) : message;
          finishTask(taskId, 'error', title || 'Error', text);
          showFlash({ title: title || 'Error', message: text, status: 'error' }, duration);
        }
      );
      return taskId;
    }

    const isLoading =
      type === 'loading' || (type === 'info' && (autoClose === false || duration === Infinity));
    if (isLoading) {
      const taskId = id ?? `task-${++taskCounter}`;
      upsertTask(taskId, title, message, onCancel);
      if (id != null) {
        toast.dismiss(id);
      }
      return taskId;
    }

    if (type === 'success') {
      finishTask(id ?? null, 'success', title, message);
      showFlash({ title, message, status: 'success' });
      if (id != null) {
        toast.dismiss(id);
      }
      return id ?? `note-${++taskCounter}`;
    }

    // error / warning / info
    const status = type === 'error' || type === 'warning' ? type : 'info';
    finishTask(id ?? null, status, title, typeof message === 'string' ? message : '');
    showFlash({ title, message: typeof message === 'string' ? message : '', status }, duration);
    if (id != null) {
      toast.dismiss(id);
    }
    return id ?? `note-${++taskCounter}`;
  }, []);

  const hide = useCallback(id => {
    if (id != null && tasksRef.current.has(id)) {
      finishTask(id, 'done');
    }
    toast.dismiss(id);
  }, []);

  const hideAll = useCallback(() => {
    toast.dismiss();
  }, []);

  /**
   * Sets the implementation of a notification service that can be used by extensions.
   *
   * @returns void
   */
  useEffect(() => {
    if (service) {
      service.setServiceImplementation({ hide, show });
    }
  }, [service, hide, show]);

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  useEffect(() => {
    if (!tasks.length) {
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      for (const task of Array.from(tasksRef.current.values())) {
        if (now - task.updated > STALE_MS) {
          finishTask(task.id, 'done');
        }
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [tasks.length, finishTask]);

  return (
    <NotificationContext.Provider value={{ show, hide, hideAll }}>
      {/* Only for code that calls sonner's toast() directly. */}
      <Toaster
        position="bottom-right"
        offset="40px"
      />
      <TaskStatusBar
        tasks={tasks}
        history={history}
        flash={flash}
        unseenAlerts={unseenAlerts}
        onClearHistory={() => setHistory([])}
        onDismissFlash={dismissFlash}
        onCancelTask={cancelTask}
        onOpened={markSeen}
      />
      {children}
    </NotificationContext.Provider>
  );
};

NotificationProvider.propTypes = {
  children: PropTypes.node.isRequired,
};

export const withNotification = Component => {
  return function WrappedComponent(props) {
    const notificationContext = useNotification();
    return (
      <Component
        {...props}
        notificationContext={notificationContext}
      />
    );
  };
};

export default NotificationProvider;
