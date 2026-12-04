import { AppError } from './auth.mjs';

const LOCAL_ONLY = new Set(['/auth/callback', '/api/auth/start', '/api/account', '/api/signout', '/api/phone-access']);
const fail = message => { throw new AppError(message, { status: 403, code: 'access_denied' }); };

export function phoneConfig(value) {
  if (!value || value.enabled === false) return null;
  const url = new URL(value.origin);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net') || url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password || typeof value.login !== 'string' || !value.login.trim()) {
    throw new Error('Invalid private phone-access configuration.');
  }
  return { origin: url.origin, login: value.login };
}

// Only Tailscale Serve may supply remote identity. Keep Node bound to loopback.
// Serve strips incoming identity headers before inserting the verified user.
export function requestAccess(req, port, config) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) fail('Connect through the private Tailscale HTTPS address.');
  const host = req.headers.host;
  const local = [`127.0.0.1:${port}`, `localhost:${port}`].includes(host);
  const forwarded = Object.keys(req.headers).some(name => name.startsWith('tailscale-') || name.startsWith('x-forwarded-') || name === 'forwarded');
  if (local && forwarded) fail('A proxied request cannot use the local administrator address.');
  let origin;
  if (local) origin = 'http://' + host;
  else {
    if (!config || host !== new URL(config.origin).host) fail('This address is not enabled for phone access.');
    if (req.headers['tailscale-user-login'] !== config.login) fail('Use the same Tailscale account as this Ubuntu computer.');
    origin = config.origin;
  }
  if (req.headers.origin && req.headers.origin !== origin) fail('Cross-origin request rejected.');
  const url = new URL(req.url, origin);
  if (url.origin !== origin) fail('Invalid request address.');
  if (!local && LOCAL_ONLY.has(url.pathname)) fail('Manage ChatGPT sign-in and account access on your Ubuntu computer.');
  return { local, origin, url };
}
