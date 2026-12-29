function setupTaskSocket(io) {
  io.on('connection', (socket) => {
    console.log(`[Socket.io] Client connected: ${socket.id}`);

    // Join project-scoped room
    socket.on('join:project', ({ projectId, username }) => {
      socket.join(`project:${projectId}`);
      socket.to(`project:${projectId}`).emit('user:joined', {
        userId: socket.id,
        username: username || 'Anonymous User',
        timestamp: Date.now()
      });
      console.log(`[Socket.io] User ${username || socket.id} joined project room: ${projectId}`);
    });

    // Task Events
    socket.on('task:create', ({ projectId, task }) => {
      socket.to(`project:${projectId}`).emit('task:created', task);
    });

    socket.on('task:update', ({ projectId, task }) => {
      socket.to(`project:${projectId}`).emit('task:updated', task);
    });

    socket.on('task:delete', ({ projectId, taskId }) => {
      socket.to(`project:${projectId}`).emit('task:deleted', { taskId });
    });

    // Real-Time Typing Indicator
    socket.on('user:typing', ({ projectId, username, taskId }) => {
      socket.to(`project:${projectId}`).emit('user:typing', { username, taskId });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });
}

module.exports = setupTaskSocket;
