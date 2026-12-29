import React, { useState, useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { CheckCircle2, Clock, AlertCircle, Plus, Users, Zap } from 'lucide-react';

interface Task {
  id: string;
  title: string;
  status: 'Todo' | 'In Progress' | 'Review' | 'Done';
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  project_id: string;
}

const SOCKET_URL = 'http://localhost:5000';
const COLUMNS: Task['status'][] = ['Todo', 'In Progress', 'Review', 'Done'];

export const App: React.FC = () => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [onlineUsers, setOnlineUsers] = useState<string[]>(['You']);

  useEffect(() => {
    const s = io(SOCKET_URL);
    setSocket(s);

    s.emit('join:project', { projectId: 'default', username: `User-${Math.floor(Math.random() * 1000)}` });

    // Fetch initial tasks
    fetch(`${SOCKET_URL}/api/tasks`)
      .then(res => res.json())
      .then(data => setTasks(data))
      .catch(() => {
        // Fallback demo tasks
        setTasks([
          { id: '1', title: 'Implement Redis Refresh Token Rotation', status: 'In Progress', priority: 'High', project_id: 'default' },
          { id: '2', title: 'Design MongoDB Compound Indexes', status: 'Done', priority: 'Critical', project_id: 'default' },
          { id: '3', title: 'Build Optimistic UI Kanban Board', status: 'Todo', priority: 'Medium', project_id: 'default' },
        ]);
      });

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
  }, []);

  // OPTIMISTIC UI UPDATE IMPLEMENTATION
  const updateTaskStatus = async (taskId: string, newStatus: Task['status']) => {
    const previousTasks = [...tasks];

    // Step 1: Immediate local state update (0ms perceived latency)
    setTasks(prev =>
      prev.map(t => (t.id === taskId ? { ...t, status: newStatus } : t))
    );

    try {
      const res = await fetch(`${SOCKET_URL}/api/tasks/${taskId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });

      if (!res.ok) throw new Error('Server update failed');
      socket?.emit('task:update', { projectId: 'default', task: { id: taskId, status: newStatus } });
    } catch (err) {
      // Step 2: Rollback on server error
      console.warn("Optimistic update failed, rolling back state...", err);
      setTasks(previousTasks);
      alert("Failed to update task. Rolled back to previous state.");
    }
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;

    const tempId = `temp-${Date.now()}`;
    const newTask: Task = {
      id: tempId,
      title: newTaskTitle.trim(),
      status: 'Todo',
      priority: 'Medium',
      project_id: 'default'
    };

    setTasks(prev => [...prev, newTask]);
    setNewTaskTitle('');

    try {
      const res = await fetch(`${SOCKET_URL}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newTask)
      });
      const saved = await res.json();
      setTasks(prev => prev.map(t => t.id === tempId ? saved : t));
    } catch {
      // Keep optimistic item in demo mode
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur px-6 py-4 flex justify-between items-center">
        <div>
          <h1 className="text-base font-bold text-white flex items-center gap-2">
            📋 CollabTask Live
            <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-400 border border-indigo-800 font-mono">
              Socket.io Rooms Active
            </span>
          </h1>
          <p className="text-xs text-slate-400">Optimistic UI Updates • Latency ~0ms • MongoDB Compound Indexes</p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-300 bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">
            <Users className="w-3.5 h-3.5 text-emerald-400" />
            <span>Online: <strong>{onlineUsers.length}</strong></span>
          </div>
        </div>
      </header>

      {/* Main Kanban Board */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 space-y-6">
        <form onSubmit={addTask} className="flex gap-2 max-w-md">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="Add new collaborative task..."
            className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <button type="submit" className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> Add
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {COLUMNS.map(column => {
            const columnTasks = tasks.filter(t => t.status === column);
            return (
              <div key={column} className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-col">
                <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-800">
                  <h3 className="text-xs uppercase font-bold text-slate-300 tracking-wider">{column}</h3>
                  <span className="text-xs font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded-full">
                    {columnTasks.length}
                  </span>
                </div>

                <div className="space-y-3 flex-1">
                  {columnTasks.map(task => (
                    <div key={task.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 shadow-sm hover:border-slate-700 transition">
                      <p className="text-sm font-medium text-white">{task.title}</p>
                      <div className="flex justify-between items-center mt-3 pt-2 border-t border-slate-900 text-xs">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          task.priority === 'Critical' ? 'bg-rose-950 text-rose-400' :
                          task.priority === 'High' ? 'bg-amber-950 text-amber-400' : 'bg-slate-800 text-slate-300'
                        }`}>
                          {task.priority}
                        </span>

                        <select
                          value={task.status}
                          onChange={(e) => updateTaskStatus(task.id, e.target.value as any)}
                          className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-300"
                        >
                          {COLUMNS.map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
};

export default App;
