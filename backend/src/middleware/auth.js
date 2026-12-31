const jwt = require('jsonwebtoken');

/**
 * Shared helper to verify a JWT and decode its payload.
 * Throws a CONFIG_ERROR if JWT_SECRET is missing on the server.
 */
function verifyToken(token) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    const err = new Error('JWT_SECRET is not configured on the server');
    err.code = 'CONFIG_ERROR';
    throw err;
  }
  return jwt.verify(token, secret);
}

/**
 * Checks whether an authenticated user belongs to the target project.
 * Prevents OWASP API1 (BOLA) by verifying project-level membership.
 */
function hasProjectAccess(user, projectId) {
  if (!user || !Array.isArray(user.projects) || !projectId) {
    return false;
  }
  const normalizedProjectId = String(projectId).trim();
  if (!normalizedProjectId) {
    return false;
  }
  return user.projects.includes(normalizedProjectId);
}

/**
 * Express middleware for authenticating REST API requests.
 * Expects header: Authorization: Bearer <token> (case-insensitive scheme).
 */
function authenticateHttp(req, res, next) {
  const authHeader = req.headers.authorization;

  // Match "Bearer " scheme case-insensitively per RFC 7235
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  }

  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return res.status(401).json({ error: 'Authentication token is required' });
  }

  try {
    const decoded = verifyToken(token);
    const userId = decoded.sub || decoded.userId || decoded.id;

    if (!userId) {
      return res.status(401).json({ error: 'Invalid token payload: missing user id' });
    }

    req.user = {
      id: userId,
      username: decoded.username || 'User',
      projects: Array.isArray(decoded.projects) ? decoded.projects : []
    };

    return next();
  } catch (err) {
    if (err && err.code === 'CONFIG_ERROR') {
      console.error('[Auth] Server configuration error:', err.message);
      return res.status(500).json({ error: 'Server authentication misconfiguration' });
    }
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Socket.io middleware for authenticating WebSocket handshakes.
 * Expects client to connect with: io(URL, { auth: { token } })
 */
function authenticateSocket(socket, next) {
  const token = socket.handshake.auth && socket.handshake.auth.token;

  if (!token || typeof token !== 'string') {
    return next(new Error('Unauthorized: missing handshake token'));
  }

  try {
    const decoded = verifyToken(token);
    const userId = decoded.sub || decoded.userId || decoded.id;

    if (!userId) {
      return next(new Error('Unauthorized: missing user id in token'));
    }

    socket.data.user = {
      id: userId,
      username: decoded.username || 'User',
      projects: Array.isArray(decoded.projects) ? decoded.projects : []
    };

    return next();
  } catch (err) {
    if (err && err.code === 'CONFIG_ERROR') {
      console.error('[Auth] Server configuration error:', err.message);
      return next(new Error('Server authentication misconfiguration'));
    }
    return next(new Error('Unauthorized: invalid or expired token'));
  }
}

module.exports = {
  verifyToken,
  authenticateHttp,
  authenticateSocket,
  hasProjectAccess
};
