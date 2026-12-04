import React, { createContext, useContext, useCallback, useEffect, useRef, useState, ReactNode } from 'react';
import PropTypes from 'prop-types';
import { Toaster, toast } from '../components';
import TaskStatusBar, { RunningTask, FinishedTask, Flash } from './TaskStatusBar';

const NotificationContext = createContext(null);

export const useNotification = () => useContext(NotificationContext);

// Loading messages (type 'loading', or ones that never close by themselves)
// go to TaskStatusBar - one small row in the corner, VS Code-style - instead
// of a toast over the images; a success just flashes there for a moment.
// Errors, warnings and plain info messages are still toasts.
const FLASH_MS = 3000;
const HISTORY_SIZE = 20;
const MERGE_MS = 1500;
// Finished-OK tasks leave Recent after this; errors and warnings stay.
const SUCCESS_KEEP_MS = 10000;
const isOk = (item: FinishedTask) => item.status === 'success' || item.status === 'done';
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
  // Mirror of tasks for the (stable) show/hide callbacks.
  const tasksRef = useRef(new Map<string, RunningTask>());
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();

  const publishTasks = useCallback(() => {
    setTasks(Array.from(tasksRef.current.values()));
  }, []);

  const showFlash = useCallback((next: Flash) => {
    clearTimeout(flashTimer.current);
    setFlash(next);
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }, []);

  const upsertTask = useCallback(
    (id: string, title: string, message: string) => {
      const now = Date.now();
      const prev = tasksRef.current.get(id);
      tasksRef.current.set(id, {
        id,
        title: title || prev?.title || '',
        message: typeof message === 'string' ? message : prev?.message || '',
        started: prev?.started ?? now,
        updated: now,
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
        tasksRef.current.delete(id);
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

  const show = useCallback(options => {
    const { id, title, message, duration, position, type, promise, autoClose } = {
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
          toast.error(title || 'Error', { duration, position, description: text });
        }
      );
      return taskId;
    }

    const isLoading =
      type === 'loading' || (type === 'info' && (autoClose === false || duration === Infinity));
    if (isLoading) {
      const taskId = id ?? `task-${++taskCounter}`;
      upsertTask(taskId, title, message);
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

    if (type === 'error' || type === 'warning') {
      finishTask(id ?? null, type, title, message);
    } else if (id != null && tasksRef.current.has(id)) {
      finishTask(id, 'done');
    }

    // Same id as a toast still on screen = update it in place (sonner).
    return toast[type](title, {
      ...(id != null ? { id } : {}),
      duration,
      position,
      description: message,
    });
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

  const hasOk = history.some(isOk);
  useEffect(() => {
    if (!hasOk) {
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setHistory((prev) => {
        const kept = prev.filter((item) => !isOk(item) || now - item.finished < SUCCESS_KEEP_MS);
        return kept.length === prev.length ? prev : kept;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [hasOk]);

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
      {/* Toasts sit above the task row. */}
      <Toaster
        position="bottom-right"
        offset="40px"
      />
      <TaskStatusBar
        tasks={tasks}
        history={history}
        flash={flash}
        onClearHistory={() => setHistory([])}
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
