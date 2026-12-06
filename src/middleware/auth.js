const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'medidrop-dev-secret-change-me';
const COOKIE_NAME = 'medidrop_token';

function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function parseCookieHeader(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function extractToken(req) {
  if (req.cookies && req.cookies[COOKIE_NAME]) {
    return req.cookies[COOKIE_NAME];
  }
  const authHeader = req.get?.('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.headers?.cookie) {
    const parsed = parseCookieHeader(req.headers.cookie);
    if (parsed[COOKIE_NAME]) return parsed[COOKIE_NAME];
  }
  return null;
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

function createAuthHelpers(db) {
  const findUserById = db.prepare(
    'SELECT id, name, email, role, license_number, created_at FROM users WHERE id = ?'
  );

  function resolveUserFromRequest(req) {
    const token = extractToken(req);
    if (!token) return null;
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      return findUserById.get(payload.sub) || null;
    } catch {
      return null;
    }
  }

  function requireAuth(req, res, next) {
    const user = resolveUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.user = user;
    return next();
  }

  function requireRole(...roles) {
    const allowed = new Set(roles);
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!allowed.has(req.user.role)) {
        return res.status(403).json({
          error: `Access restricted to ${roles.join(' or ')} accounts`,
        });
      }
      return next();
    };
  }

  return { resolveUserFromRequest, requireAuth, requireRole };
}

module.exports = {
  COOKIE_NAME,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  createAuthHelpers,
};
