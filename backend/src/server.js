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

  if (project_id) {
    if (!hasProjectAccess(req.user, project_id)) {
      return res.status(403).json({ error: 'Forbidden: no access to this project' });
    }
    return res.json(mockTasks.filter(t => t.project_id === String(project_id).trim()));
  }

  const allowedTasks = mockTasks.filter(t => hasProjectAccess(req.user, t.project_id || 'default'));
  res.json(allowedTasks);
});

// Security: Require valid JWT and verify membership before creating a task in the project
app.post('/api/tasks', authenticateHttp, (req, res) => {
  const { title, status = 'Todo', priority = 'Medium', project_id = 'default' } = req.body;

  if (!hasProjectAccess(req.user, project_id)) {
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
    project_id: String(project_id).trim().slice(0, 50),
    created_at: new Date()
  };

  mockTasks.push(sanitizedTask);
  io.to(`project:${sanitizedTask.project_id}`).emit('task:created', sanitizedTask);
  res.status(201).json(sanitizedTask);
});

// Security: Require valid JWT and verify membership for both source and target project
app.put('/api/tasks/:id', authenticateHttp, (req, res) => {
  const { id } = req.params;
  const index = mockTasks.findIndex(t => t.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Task not found' });
  }

  const targetProjectId = mockTasks[index].project_id || 'default';
  if (!hasProjectAccess(req.user, targetProjectId)) {
    return res.status(403).json({ error: 'Forbidden: no access to this project' });
  }

  // Security: Prevent moving a task into a project the user does not belong to
  if (req.body.project_id && !hasProjectAccess(req.user, req.body.project_id)) {
    return res.status(403).json({ error: 'Forbidden: cannot move task to an unauthorized project' });
  }

  mockTasks[index] = { ...mockTasks[index], ...req.body };
  io.to(`project:${mockTasks[index].project_id || 'default'}`).emit('task:updated', mockTasks[index]);
  res.json(mockTasks[index]);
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
