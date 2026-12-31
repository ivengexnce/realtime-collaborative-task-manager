const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
require('dotenv').config();

const setupTaskSocket = require('./sockets/taskSocket');
// Security: Import JWT authentication and project membership RBAC helpers
const { authenticateHttp, hasProjectAccess } = require('./middleware/auth');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE']
  }
});

app.use(cors());
app.use(express.json());

// In-Memory sample task storage for instant out-of-the-box demo if Mongo isn't connected
let mockTasks = [
  { id: '1', title: 'Implement Redis Refresh Token Rotation', status: 'In Progress', priority: 'High', project_id: 'default' },
  { id: '2', title: 'Design MongoDB Compound Indexes', status: 'Done', priority: 'Critical', project_id: 'default' },
  { id: '3', title: 'Build Optimistic UI Kanban Board', status: 'Todo', priority: 'Medium', project_id: 'default' },
];

// Security: Require valid JWT and return only tasks from projects the user belongs to
app.get('/api/tasks', authenticateHttp, (req, res) => {
  const { project_id } = req.query;

  if (project_id !== undefined) {
    if (typeof project_id !== 'string' || !project_id.trim()) {
      return res.status(400).json({ error: 'project_id must be a non-empty string' });
    }
    const normalizedProjectId = project_id.trim();
    if (!hasProjectAccess(req.user, normalizedProjectId)) {
      return res.status(403).json({ error: 'Forbidden: no access to this project' });
    }
    return res.json(mockTasks.filter(t => t.project_id === normalizedProjectId));
  }

  const allowedTasks = mockTasks.filter(t => hasProjectAccess(req.user, t.project_id || 'default'));
  res.json(allowedTasks);
});

// Security: Require valid JWT and verify membership before creating a task in the project
app.post('/api/tasks', authenticateHttp, (req, res) => {
  const { title, status = 'Todo', priority = 'Medium' } = req.body;
  const rawProjectId = Object.prototype.hasOwnProperty.call(req.body, 'project_id')
    ? req.body.project_id
    : 'default';

  // Reject falsy or non-string project_id values (e.g. "", null, false)
  if (typeof rawProjectId !== 'string' || !rawProjectId.trim()) {
    return res.status(400).json({ error: 'project_id must be a non-empty string' });
  }

  const normalizedProjectId = rawProjectId.trim().slice(0, 50);

  if (!hasProjectAccess(req.user, normalizedProjectId)) {
    return res.status(403).json({ error: 'Forbidden: no access to this project' });
  }

  if (!title || typeof title !== 'string' || title.trim().length === 0 || title.length > 250) {
    return res.status(400).json({ error: 'Valid title between 1 and 250 characters is required' });
  }

  const sanitizedTask = {
    id: String(Date.now()),
    title: title.trim().slice(0, 250),
    status: ['Todo', 'In Progress', 'Review', 'Done'].includes(status) ? status : 'Todo',
    priority: ['Low', 'Medium', 'High', 'Critical'].includes(priority) ? priority : 'Medium',
    project_id: normalizedProjectId,
    created_at: new Date()
  };

  mockTasks.push(sanitizedTask);
  io.to(`project:${sanitizedTask.project_id}`).emit('task:created', sanitizedTask);
  res.status(201).json(sanitizedTask);
});

// Security: Require valid JWT, verify source & destination project membership, and prevent ID overwrites
app.put('/api/tasks/:id', authenticateHttp, (req, res) => {
  const { id } = req.params;
  const index = mockTasks.findIndex(t => t.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Task not found' });
  }

  // Use find() instead of bracket notation to satisfy static analysis rules
  const currentTask = mockTasks.find(t => t.id === id);
  const currentProjectId = currentTask.project_id || 'default';
  if (!hasProjectAccess(req.user, currentProjectId)) {
    return res.status(403).json({ error: 'Forbidden: no access to this project' });
  }

  let nextProjectId = currentProjectId;

  // Reject falsy destination project_id and authorize before storing or broadcasting
  if (Object.prototype.hasOwnProperty.call(req.body, 'project_id')) {
    if (typeof req.body.project_id !== 'string' || !req.body.project_id.trim()) {
      return res.status(400).json({ error: 'project_id must be a non-empty string' });
    }
    const candidateProjectId = req.body.project_id.trim().slice(0, 50);
    if (!hasProjectAccess(req.user, candidateProjectId)) {
      return res.status(403).json({ error: 'Forbidden: cannot move task to an unauthorized project' });
    }
    nextProjectId = candidateProjectId;
  }

  // Only allow safe fields to be updated; never allow client to overwrite task id
  const updatedTask = {
    ...currentTask,
    id: currentTask.id,
    project_id: nextProjectId
  };

  if (req.body.title !== undefined) {
    if (typeof req.body.title !== 'string' || !req.body.title.trim() || req.body.title.length > 250) {
      return res.status(400).json({ error: 'Valid title between 1 and 250 characters is required' });
    }
    updatedTask.title = req.body.title.trim().slice(0, 250);
  }

  if (req.body.status !== undefined) {
    if (!['Todo', 'In Progress', 'Review', 'Done'].includes(req.body.status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }
    updatedTask.status = req.body.status;
  }

  if (req.body.priority !== undefined) {
    if (!['Low', 'Medium', 'High', 'Critical'].includes(req.body.priority)) {
      return res.status(400).json({ error: 'Invalid priority value' });
    }
    updatedTask.priority = req.body.priority;
  }

  // Security: Use splice() instead of bracket assignment to avoid remote-property-injection warning
  mockTasks.splice(index, 1, updatedTask);
  io.to(`project:${updatedTask.project_id}`).emit('task:updated', updatedTask);
  res.json(updatedTask);
});

// Security: Require valid JWT and verify project membership before deleting the task
app.delete('/api/tasks/:id', authenticateHttp, (req, res) => {
  const { id } = req.params;
  const targetTask = mockTasks.find(t => t.id === id);
  if (!targetTask) {
    return res.status(404).json({ error: 'Task not found' });
  }
  const projectId = targetTask.project_id || 'default';
  if (!hasProjectAccess(req.user, projectId)) {
    return res.status(403).json({ error: 'Forbidden: no access to this project' });
  }
  mockTasks = mockTasks.filter(t => t.id !== id);
  // Security fix: Emit deletion strictly within the project-scoped room
  io.to(`project:${projectId}`).emit('task:deleted', { taskId: id, projectId });
  res.json({ success: true, deletedTaskId: id });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', socket_clients: io.engine.clientsCount });
});

setupTaskSocket(io);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`[TaskServer] Server running on port ${PORT}`);
});
