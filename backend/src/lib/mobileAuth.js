const crypto = require('crypto');

// The mobile app signs in once and keeps a token. The token is simply the signed session cookie value,
// sent as "Authorization: Bearer <token>". The server turns it back into the session cookie, so every
// existing login/session rule (roles, expiry, logout) works unchanged. Websites keep using cookies.
const secret = () => process.env.SESSION_SECRET || 'local-development-only-session-secret-change-me';
const sign = value => `${value}.${crypto.createHmac('sha256', secret()).update(value).digest('base64').replace(/=+$/, '')}`;   // same format as express-session

/** Express middleware, mounted before the session middleware. */
function bearerAsCookie(req, res, next) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  if (m) req.headers.cookie = `onecar.sid=${m[1]}`;
  next();
}
/** Token for the current session (call after a successful login). */
const tokenFor = req => (req.sessionID ? encodeURIComponent(`s:${sign(req.sessionID)}`) : null);

module.exports = { bearerAsCookie, tokenFor, sign };
