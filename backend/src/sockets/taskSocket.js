// Security: Import JWT handshake middleware and project membership RBAC helper
const { authenticateSocket, hasProjectAccess } = require('../middleware/auth');

function setupTaskSocket(io) {
  // Security: Enforce JWT authentication during the WebSocket handshake
  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    // Security: Use verified user identity from JWT instead of client-supplied values
    const user = socket.data.user;
    console.log(`[Socket.io] Client connected: ${socket.id} (user: ${user.id})`);

    // Join project-scoped room
    socket.on('join:project', ({ projectId }) => {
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
    socket.on('task:create', ({ projectId, task }) => {
      // Security: Block task creation broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:create',
          message: 'Forbidden: cannot create task in this project'
        });
      }
      socket.to(`project:${projectId}`).emit('task:created', task);
    });

    socket.on('task:update', ({ projectId, task }) => {
      // Security: Block task update broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:update',
          message: 'Forbidden: cannot update task in this project'
        });
      }
      socket.to(`project:${projectId}`).emit('task:updated', task);
    });

    socket.on('task:delete', ({ projectId, taskId }) => {
      // Security: Block task deletion broadcast for non-members
      if (!hasProjectAccess(user, projectId)) {
        return socket.emit('error:unauthorized', {
          event: 'task:delete',
          message: 'Forbidden: cannot delete task in this project'
        });
      }
      socket.to(`project:${projectId}`).emit('task:deleted', { taskId });
    });

    // Real-Time Typing Indicator
    socket.on('user:typing', ({ projectId, taskId }) => {
      // Security: Ignore typing events from non-members and use verified username
      if (!hasProjectAccess(user, projectId)) {
        return;
      }
      socket.to(`project:${projectId}`).emit('user:typing', { username: user.username, taskId });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });
}

module.exports = setupTaskSocket;
