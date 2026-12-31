// Security: Import JWT handshake middleware and project membership RBAC helper
const { authenticateSocket, hasProjectAccess } = require('../middleware/auth');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function setupTaskSocket(io) {
  // Security: Enforce JWT authentication during the WebSocket handshake
  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    // Security: Use verified user identity from JWT instead of client-supplied values
    const user = socket.data.user;
    console.log(`[Socket.io] Client connected: ${socket.id} (user: ${user.id})`);

    // Join project-scoped room
    socket.on('join:project', (payload) => {
      if (!isPlainObject(payload) || typeof payload.projectId !== 'string' || !payload.projectId.trim()) {
        return socket.emit('error:invalid_payload', {
          event: 'join:project',
          message: 'A valid projectId string is required'
        });
      }

      const projectId = payload.projectId.trim();

      // Security: Validate caller membership before allowing room join
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'join:project',
          message: 'Forbidden: you do not have access to this project'
        });
      }

      socket.join(`project:${projectId}`);
      socket.to(`project:${projectId}`).emit('user:joined', {
        userId: user.id,
        username: user.username,
        timestamp: Date.now()
      });
      console.log(`[Socket.io] User ${user.username} joined project room: ${projectId}`);
    });

    // Task Events
    socket.on('task:create', (payload) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.projectId !== 'string' ||
        !payload.projectId.trim() ||
        !isPlainObject(payload.task)
      ) {
        return socket.emit('error:invalid_payload', {
          event: 'task:create',
          message: 'Valid projectId and task object are required'
        });
      }

      const projectId = payload.projectId.trim();

      // Security: Block task creation broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:create',
          message: 'Forbidden: cannot create task in this project'
        });
      }

      // Security: Prevent broadcasting a task whose project_id does not match the authorized room
      if (payload.task.project_id !== undefined && String(payload.task.project_id).trim() !== projectId) {
        return socket.emit('error:unauthorized', {
          event: 'task:create',
          message: 'Forbidden: task project_id does not match target project'
        });
      }

      socket.to(`project:${projectId}`).emit('task:created', {
        ...payload.task,
        project_id: projectId
      });
    });

    socket.on('task:update', (payload) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.projectId !== 'string' ||
        !payload.projectId.trim() ||
        !isPlainObject(payload.task)
      ) {
        return socket.emit('error:invalid_payload', {
          event: 'task:update',
          message: 'Valid projectId and task object are required'
        });
      }

      const projectId = payload.projectId.trim();

      // Security: Block task update broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:update',
          message: 'Forbidden: cannot update task in this project'
        });
      }

      // Security: Prevent broadcasting a task update targeting a different project
      if (payload.task.project_id !== undefined && String(payload.task.project_id).trim() !== projectId) {
        return socket.emit('error:unauthorized', {
          event: 'task:update',
          message: 'Forbidden: task project_id does not match target project'
        });
      }

      socket.to(`project:${projectId}`).emit('task:updated', {
        ...payload.task,
        project_id: projectId
      });
    });

    socket.on('task:delete', (payload) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.projectId !== 'string' ||
        !payload.projectId.trim() ||
        typeof payload.taskId !== 'string' ||
        !payload.taskId.trim()
      ) {
        return socket.emit('error:invalid_payload', {
          event: 'task:delete',
          message: 'Valid projectId and taskId strings are required'
        });
      }

      const projectId = payload.projectId.trim();
      const taskId = payload.taskId.trim();

      // Security: Block task deletion broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:delete',
          message: 'Forbidden: cannot delete task in this project'
        });
      }

      socket.to(`project:${projectId}`).emit('task:deleted', { taskId, projectId });
    });

    // Real-Time Typing Indicator
    socket.on('user:typing', (payload) => {
      if (!isPlainObject(payload) || typeof payload.projectId !== 'string' || !payload.projectId.trim()) {
        return;
      }

      const projectId = payload.projectId.trim();

      // Security: Ignore typing events from non-members and use verified username
      if (!hasProjectAccess(user, projectId)) {
        return;
      }

      socket.to(`project:${projectId}`).emit('user:typing', {
        username: user.username,
        taskId: payload.taskId
      });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });
}

module.exports = setupTaskSocket;
