import React, { useState, useEffect, useMemo, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { CheckCircle2, Clock, AlertCircle, Plus, Users, Zap, Trash2, Search, Radio, X } from 'lucide-react';

interface Task {
  id: string;
  title: string;
  status: 'Todo' | 'In Progress' | 'Review' | 'Done';
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  project_id: string;
}

interface ToastState {
  id: number;
  message: string;
}

const SOCKET_URL = (import.meta as unknown as { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL || '';
const COLUMNS: Task['status'][] = ['Todo', 'In Progress', 'Review', 'Done'];
const ROOMS = ['eng-team', 'ai-squad', 'design-ops'];
const STORAGE_KEY = 'rt_collab_tasks_v1';
const REQUEST_TIMEOUT_MS = 8000;

const DEFAULT_TASKS: Task[] = [
  { id: '1', title: 'Implement Redis Refresh Token Rotation', status: 'In Progress', priority: 'High', project_id: 'eng-team' },
  { id: '2', title: 'Design MongoDB Compound Indexes', status: 'Done', priority: 'Critical', project_id: 'eng-team' },
  { id: '3', title: 'Build Optimistic UI Kanban Board', status: 'Todo', priority: 'Medium', project_id: 'eng-team' },
  { id: '4', title: 'Benchmark 4-bit QLoRA Memory Footprint', status: 'Review', priority: 'High', project_id: 'ai-squad' },
  { id: '5', title: 'Audit Glassmorphism Dark Theme Tokens', status: 'In Progress', priority: 'Low', project_id: 'design-ops' },
];

// Helper to abort stalled fetch requests so optimistic rollbacks always run
async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export const App: React.FC = () => {
  const [room, setRoom] = useState<string>('eng-team');
  const [tasks, setTasks] = useState<Task[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : DEFAULT_TASKS;
    } catch {
      return DEFAULT_TASKS;
    }
  });
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newPriority, setNewPriority] = useState<Task['priority']>('Medium');
  const [search, setSearch] = useState('');
  const [onlineUsers, setOnlineUsers] = useState<string[]>(['You']);
  // UX: Non-blocking accessible toast state for optimistic rollback alerts
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showRollbackToast = (message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Persist & broadcast across browser tabs even without external Socket.io server
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch {
      // ignore storage quota errors
    }
  }, [tasks]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('rt_collab_sync');
    ch.onmessage = (ev) => {
      if (ev.data?.type === 'SYNC_TASKS' && Array.isArray(ev.data.tasks)) {
        setTasks(ev.data.tasks);
      }
    };
    return () => ch.close();
  }, []);

  const broadcastLocal = (nextTasks: Task[]) => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('rt_collab_sync');
      ch.postMessage({ type: 'SYNC_TASKS', tasks: nextTasks });
      ch.close();
    }
  };

  useEffect(() => {
    if (!SOCKET_URL) return;
    const s = io(SOCKET_URL, { reconnectionAttempts: 2 });
    setSocket(s);

    s.on('connect', () => {
      setConnected(true);
      s.emit('join:project', { projectId: room, username: `User-${Math.floor(Math.random() * 1000)}` });
    });
    s.on('disconnect', () => setConnected(false));

    fetch(`${SOCKET_URL}/api/tasks`)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data) && data.length) setTasks(data);
      })
      .catch(() => {});

    s.on('task:created', (newTask: Task) => {
      setTasks(prev => [...prev.filter(t => t.id !== newTask.id), newTask]);
    });
    s.on('task:updated', (updated: Task) => {
      setTasks(prev => prev.map(t => (t.id === updated.id ? updated : t)));
    });
    s.on('task:deleted', ({ taskId }: { taskId: string }) => {
      setTasks(prev => prev.filter(t => t.id !== taskId));
    });
    s.on('user:joined', (user: { username: string }) => {
      setOnlineUsers(prev => Array.from(new Set([...prev, user.username])));
    });

    return () => {
      s.disconnect();
    };
  }, [room]);

  const roomTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter(
      t => t.project_id === room && (!q || t.title.toLowerCase().includes(q) || t.priority.toLowerCase().includes(q))
    );
  }, [tasks, room, search]);

  const updateTaskStatus = async (taskId: string, newStatus: Task['status']) => {
    const previousTask = tasks.find(t => t.id === taskId);
    if (!previousTask) return;

    setTasks(prev => {
      const next = prev.map(t => (t.id === taskId ? { ...t, status: newStatus } : t));
      broadcastLocal(next);
      return next;
    });

    if (SOCKET_URL && connected) {
      try {
        const res = await fetchWithTimeout(`${SOCKET_URL}/api/tasks/${taskId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: newStatus })
        });
        if (!res.ok) throw new Error('Server update failed');
        socket?.emit('task:update', { projectId: room, task: { id: taskId, status: newStatus, project_id: room } });
      } catch {
        // UX: Roll back only this specific task so concurrent updates are preserved
        setTasks(prev => {
          const next = prev.map(t => (t.id === taskId ? { ...t, status: previousTask.status } : t));
          broadcastLocal(next);
          return next;
        });
        showRollbackToast('Failed to update task status. Changes were reverted.');
      }
    }
  };

  const deleteTask = async (taskId: string) => {
    const deletedTask = tasks.find(t => t.id === taskId);
    if (!deletedTask) return;

    setTasks(prev => {
      const next = prev.filter(t => t.id !== taskId);
      broadcastLocal(next);
      return next;
    });

    if (SOCKET_URL && connected) {
      try {
        const res = await fetchWithTimeout(`${SOCKET_URL}/api/tasks/${taskId}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Server delete failed');
      } catch {
        // UX: Restore only the deleted task so concurrent changes are preserved
        setTasks(prev => {
          if (prev.some(t => t.id === deletedTask.id)) return prev;
          const next = [...prev, deletedTask];
          broadcastLocal(next);
          return next;
        });
        showRollbackToast('Failed to delete task. The task has been restored.');
      }
    }
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const submittedTitle = newTaskTitle.trim();
    if (!submittedTitle) return;

    const newTask: Task = {
      id: `task-${Date.now()}`,
      title: submittedTitle,
      status: 'Todo',
      priority: newPriority,
      project_id: room
    };

    setTasks(prev => {
      const next = [...prev, newTask];
      broadcastLocal(next);
      return next;
    });
    setNewTaskTitle('');

    if (SOCKET_URL && connected) {
      try {
        const res = await fetchWithTimeout(`${SOCKET_URL}/api/tasks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newTask)
        });
        if (!res.ok) throw new Error('Server create failed');
        const created = await res.json();
        setTasks(prev => prev.map(t => (t.id === newTask.id ? created : t)));
      } catch {
        // UX: Remove only the failed optimistic task and restore the input title
        setTasks(prev => {
          const next = prev.filter(t => t.id !== newTask.id);
          broadcastLocal(next);
          return next;
        });
        setNewTaskTitle(prev => (prev ? prev : submittedTitle));
        showRollbackToast('Failed to create task. Changes were reverted.');
      }
    }
  };

  const getPriorityBadge = (priority: Task['priority']) => {
    switch (priority) {
      case 'Critical': return 'bg-rose-950/90 text-rose-400 border-rose-800';
      case 'High': return 'bg-amber-950/90 text-amber-400 border-amber-800';
      case 'Medium': return 'bg-indigo-950/90 text-indigo-400 border-indigo-800';
      default: return 'bg-slate-800 text-slate-400 border-slate-700';
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur px-6 py-4 flex flex-wrap gap-3 justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-white shadow-lg shadow-indigo-500/30">
            <Zap className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white flex items-center gap-2">
              Real-Time Collaborative Workspace
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 font-normal flex items-center gap-1">
                <Radio className="w-3 h-3" /> {connected ? 'Socket.io Live' : 'Multi-Tab Broadcast Sync'}
              </span>
            </h1>
            <p className="text-xs text-slate-400">Project-Scoped Rooms • Optimistic UI • BOLA Isolation</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1">
            {ROOMS.map(r => (
              <button
                key={r}
                onClick={() => setRoom(r)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${room === r ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}
              >
                #{r}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-xs bg-slate-800/80 border border-slate-700 px-3 py-1.5 rounded-full">
            <Users className="w-3.5 h-3.5 text-indigo-400" />
            <span>{onlineUsers.length} Active</span>
          </div>
        </div>
      </header>

      <div className="max-w-7xl w-full mx-auto px-6 pt-6 flex flex-wrap gap-3 items-center justify-between">
        <form onSubmit={addTask} className="flex flex-1 min-w-[280px] max-w-2xl gap-2">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder={`Add task to #${room} (0ms optimistic update)...`}
            className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition"
          />
          <select
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value as Task['priority'])}
            className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High</option>
            <option value="Critical">Critical</option>
          </select>
          <button
            type="submit"
            className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-4 py-2 rounded-xl flex items-center gap-1.5 transition shadow-lg shadow-indigo-500/20"
          >
            <Plus className="w-4 h-4" /> Add
          </button>
        </form>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tasks..."
            className="bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <main className="flex-1 max-w-7xl w-full mx-auto p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {COLUMNS.map(col => {
          const colTasks = roomTasks.filter(t => t.status === col);
          return (
            <div key={col} className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-xs font-semibold tracking-wide uppercase text-slate-300 flex items-center gap-2">
                  {col === 'Done' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                  {col === 'In Progress' && <Clock className="w-3.5 h-3.5 text-indigo-400" />}
                  {col === 'Review' && <AlertCircle className="w-3.5 h-3.5 text-amber-400" />}
                  {col}
                </span>
                <span className="text-xs font-mono bg-slate-800 px-2 py-0.5 rounded-full text-slate-400">
                  {colTasks.length}
                </span>
              </div>

              <div className="flex flex-col gap-2.5">
                {colTasks.map(task => (
                  <div
                    key={task.id}
                    className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl p-3.5 shadow-sm transition group flex flex-col gap-2.5"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${getPriorityBadge(task.priority)}`}>
                        {task.priority}
                      </span>
                      <button
                        onClick={() => deleteTask(task.id)}
                        title="Delete task"
                        className="text-slate-600 hover:text-rose-400 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-sm font-medium text-slate-200 leading-snug">{task.title}</p>
                    <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-800/80">
                      {COLUMNS.filter(c => c !== col).map(targetCol => (
                        <button
                          key={targetCol}
                          onClick={() => updateTaskStatus(task.id, targetCol)}
                          className="text-[10px] px-2 py-1 rounded bg-slate-800 hover:bg-indigo-600/30 hover:text-indigo-300 text-slate-400 transition"
                        >
                          → {targetCol}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {colTasks.length === 0 && (
                  <div className="text-center py-8 text-xs text-slate-600 border border-dashed border-slate-800 rounded-xl">
                    No tasks in {col}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </main>

      {/* Accessible, non-blocking optimistic rollback notification */}
      {toast && (
        <div
          key={toast.id}
          role="alert"
          aria-live="assertive"
          aria-atomic="true"
          className="fixed bottom-5 right-5 z-50 pointer-events-auto max-w-sm w-full bg-rose-950/95 border border-rose-700 text-rose-100 rounded-xl shadow-2xl shadow-black/50 px-4 py-3 flex items-start gap-3"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs leading-relaxed flex-1">{toast.message}</p>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-rose-300 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
