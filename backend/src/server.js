const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
require('dotenv').config();

const setupTaskSocket = require('./sockets/taskSocket');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE']
  }
});

app.use(cors({ origin: process.env.FRONTEND_URL || '*' }));
app.use(express.json({ limit: '32kb' }));

// In-Memory sample task storage for instant out-of-the-box demo if Mongo isn't connected
let mockTasks = [
  { id: '1', title: 'Implement Redis Refresh Token Rotation', status: 'In Progress', priority: 'High', project_id: 'default' },
  { id: '2', title: 'Design MongoDB Compound Indexes', status: 'Done', priority: 'Critical', project_id: 'default' },
  { id: '3', title: 'Build Optimistic UI Kanban Board', status: 'Todo', priority: 'Medium', project_id: 'default' },
];

app.get('/api/tasks', (req, res) => {
  res.json(mockTasks);
});

app.post('/api/tasks', (req, res) => {
  const { title, status = 'Todo', priority = 'Medium', project_id = 'default' } = req.body;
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

app.put('/api/tasks/:id', (req, res) => {
  const { id } = req.params;
  const index = mockTasks.findIndex(t => t.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Task not found' });
  }
  const updates = {};
  if (typeof req.body.title === 'string' && req.body.title.trim()) {
    updates.title = req.body.title.trim().slice(0, 250);
  }
  if (['Todo', 'In Progress', 'Review', 'Done'].includes(req.body.status)) {
    updates.status = req.body.status;
  }
  if (['Low', 'Medium', 'High', 'Critical'].includes(req.body.priority)) {
    updates.priority = req.body.priority;
  }
  mockTasks[index] = { ...mockTasks[index], ...updates };
  io.to(`project:${mockTasks[index].project_id || 'default'}`).emit('task:updated', mockTasks[index]);
  res.json(mockTasks[index]);
});

app.delete('/api/tasks/:id', (req, res) => {
  const { id } = req.params;
  const targetTask = mockTasks.find(t => t.id === id);
  if (!targetTask) {
    return res.status(404).json({ error: 'Task not found' });
  }
  const projectId = targetTask.project_id || 'default';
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
