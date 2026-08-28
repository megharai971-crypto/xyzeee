const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { query } = require('../config/db');

function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role, email: user.email }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

function setAuthCookie(res, token) {
  res.cookie('kd_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function clearAuthCookie(res) {
  res.clearCookie('kd_token', { path: '/' });
}

function readToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  if (req.cookies && req.cookies.kd_token) return req.cookies.kd_token;
  return null;
}

async function optionalAuth(req, _res, next) {
  try {
    const token = readToken(req);
    if (!token) return next();
    const payload = jwt.verify(token, env.jwtSecret);
    const { rows } = await query(
      'SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = $1',
      [payload.id]
    );
    if (rows[0] && rows[0].is_active) req.user = rows[0];
  } catch {
    /* ignore */
  }
  next();
}

async function requireAuth(req, res, next) {
  try {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: 'Please log in to continue.' });
    const payload = jwt.verify(token, env.jwtSecret);
    const { rows } = await query(
      'SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = $1',
      [payload.id]
    );
    if (!rows[0] || !rows[0].is_active) {
      return res.status(401).json({ error: 'Account not found or inactive.' });
    }
    req.user = rows[0];
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized.' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have access to this action.' });
    }
    next();
  };
}

module.exports = {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  optionalAuth,
  requireAuth,
  requireRoles,
};
