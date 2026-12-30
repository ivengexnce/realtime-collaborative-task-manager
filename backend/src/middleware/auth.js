const jwt = require('jsonwebtoken');

/**
 * Shared helper to verify a JWT and decode its payload.
 * Throws if the token is invalid/expired or JWT_SECRET is not configured.
 */
function verifyToken(token) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured on the server');
  }
  return jwt.verify(token, secret);
}

/**
 * Express middleware for authenticating REST API requests.
 * Expects header: Authorization: Bearer <token>
 */
function authenticateHttp(req, res, next) {
  const authHeader = req.headers.authorization;

  // Reject immediately if header is missing or doesn't use the Bearer scheme
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  }

  // Strip the "Bearer " prefix (7 characters) to isolate the raw token
  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authentication token is required' });
  }

  try {
    const decoded = verifyToken(token);
    const userId = decoded.sub || decoded.userId || decoded.id;

    if (!userId) {
      return res.status(401).json({ error: 'Invalid token payload: missing user id' });
    }

    // Attach normalized user context for downstream route handlers and RBAC checks
    req.user = {
      id: userId,
      username: decoded.username || 'User',
      projects: Array.isArray(decoded.projects) ? decoded.projects : []
    };

    return next();
  } catch (err) {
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

    // Persist authenticated user context on socket.data for downstream socket events
    socket.data.user = {
      id: userId,
      username: decoded.username || 'User',
      projects: Array.isArray(decoded.projects) ? decoded.projects : []
    };

    return next();
  } catch (err) {
    return next(new Error('Unauthorized: invalid or expired token'));
  }
}

module.exports = {
  verifyToken,
  authenticateHttp,
  authenticateSocket
};


/**
 * Checks whether an authenticated user belongs to the target project.
 * Prevents OWASP API1 (BOLA) by verifying project-level membership.
 */

function hasProjectAccess(user, projectId) {
    if (!user || !Array.isArray(user.projects) || !projectId) {
        return false
    }

    const normalizedProjectId = String(projectId).trim()
    return user.projects.includes(normalizedProjectId);
} 

module.exports = {
    verifyToken,
    authenticateHttp,
    authenticateSocket,
    hasProjectAccess
};


