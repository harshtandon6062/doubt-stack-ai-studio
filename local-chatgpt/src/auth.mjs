import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const ISSUER = 'https://auth.openai.com';
export const RESOURCE = 'https://api.openai.com/v1';
const AUTHORIZE = ISSUER + '/api/accounts/authorize';
const TOKEN = ISSUER + '/api/accounts/oauth/token';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');
export class AppError extends Error {
  constructor(message, { status = 400, code = 'local_error', body, requestId, param } = {}) {
    super(message); Object.assign(this, { status, code, body, requestId, param });
  }
  toJSON() { return { message: this.message, status: this.status, code: this.code, body: this.body, requestId: this.requestId, param: this.param }; }
}
export async function checked(response) {
  if (response.ok) return response;
  const raw = await response.text();
  let body; try { body = JSON.parse(raw); } catch { body = raw; }
  const detail = body?.error;
  throw new AppError(detail?.message || body?.detail || (typeof body === 'string' ? body : detail) || 'OpenAI rejected the request.', {
    status: response.status, code: detail?.code || (typeof detail === 'string' ? detail : 'http_' + response.status),
    param: detail?.param, body, requestId: response.headers.get('x-request-id') || undefined,
  });
}
export function createAuth(storage, { fetchImpl = fetch, jwks = createRemoteJWKSet(new URL(ISSUER + '/.well-known/jwks.json')) } = {}) {
  const state = storage.read('accounts.json', { accounts: [], active: null });
  const pending = new Map(), refreshing = new Map(), signingOut = new Set();
  let lastError = null;
  const persist = () => storage.write('accounts.json', state);
  const active = () => state.accounts.find(a => a.key === state.active);
  const publicAccount = a => ({ key: a.key, email: a.email, label: a.email + ' · ' + a.client_id.slice(-8), signedIn: !!a.access_token, planEnabled: !!a.access_token && a.scopes.includes('chatgpt.tokens.use.direct') });
  function status() { return { accounts: state.accounts.map(publicAccount), active: active() ? publicAccount(active()) : null, error: lastError }; }
  function start(redirectURI, key, consent = false) {
    for (const [k, p] of pending) if (p.expires < Date.now()) pending.delete(k);
    if (pending.size >= 20) throw new AppError('Too many pending sign-ins. Wait ten minutes.');
    const account = key ? state.accounts.find(a => a.key === key) : null;
    if (key && !account) throw new AppError('Unknown account.');
    const p = { state: random(), nonce: random(), verifier: random(), redirectURI, key, client: account?.client_id || (!key ? state.pending_client_id : undefined), subject: account?.subject, expires: Date.now() + 600000 };
    pending.set(p.state, p); lastError = null;
    const url = new URL(AUTHORIZE);
    url.search = new URLSearchParams({ client_id: p.client || 'dynamic_agent_client', ext_agent_host_id: storage.host.id,
      response_type: 'code', redirect_uri: redirectURI, scope: SCOPES, resource: RESOURCE,
      state: p.state, nonce: p.nonce, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(p.verifier).digest('base64url') });
    if (!p.client) url.searchParams.set('agent_name_hint', 'Doubt Stack');
    if (account?.id_token) url.searchParams.set('id_token_hint', account.id_token);
    if (account?.email) url.searchParams.set('login_hint', account.email);
    if (consent) url.searchParams.set('prompt', 'consent');
    return { url: url.toString(), state: p.state };
  }
  async function token(params) {
    return (await checked(await fetchImpl(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, resource: RESOURCE }), signal: AbortSignal.timeout(30000), redirect: 'error' }))).json();
  }
  function mergeTokens(account, data) {
    if (!data.access_token || data.token_type?.toLowerCase() !== 'bearer' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new AppError('OpenAI returned an incomplete token response.');
    return { ...account, access_token: data.access_token, refresh_token: data.refresh_token || account.refresh_token,
      id_token: data.id_token || account.id_token, scopes: typeof data.scope === 'string' ? data.scope.split(/\s+/).filter(Boolean) : account.scopes || [],
      expires_at: Date.now() + data.expires_in * 1000, earliest_refresh_at: data.earliest_refresh_at, saved_at: new Date().toISOString() };
  }
  async function callback(params, browserState) {
    const value = params.get('state') || '';
    const p = pending.get(value);
    const same = browserState && value.length === browserState.length && timingSafeEqual(Buffer.from(value), Buffer.from(browserState));
    if (!p || !same || p.expires < Date.now()) throw new AppError('Sign-in state is invalid or expired. Start sign-in again.', { code: 'invalid_state' });
    pending.delete(value);
    let issuedClient;
    try {
      if (params.has('error')) throw new AppError(params.get('error_description') || params.get('error'), { code: params.get('error') });
      const client = params.get('client_id') || p.client;
      if (!client || client === 'dynamic_agent_client' || (p.client && p.client !== client)) throw new AppError('OpenAI did not return the expected issued client ID.', { code: 'invalid_client' });
      issuedClient = client;
      if (!params.get('code')) throw new AppError('The authorization callback has no code.');
      // Retain the registration on a failed exchange so the next attempt reuses it.
      const data = await token({ grant_type: 'authorization_code', client_id: client, code: params.get('code'), code_verifier: p.verifier, redirect_uri: p.redirectURI });
      const { payload } = await jwtVerify(data.id_token, jwks, { issuer: ISSUER, audience: client, algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp', 'iat', 'nonce'] });
      if (payload.nonce !== p.nonce || (p.subject && p.subject !== payload.sub)) throw new AppError('The signed-in identity does not match this sign-in attempt.', { code: 'identity_mismatch' });
      const key = client + ':' + payload.sub;
      const old = state.accounts.find(a => a.key === key);
      const account = mergeTokens({ ...old, key, client_id: client, subject: payload.sub, issuer: ISSUER, email: payload.email || 'ChatGPT account' }, data);
      state.accounts = state.accounts.filter(a => a.key !== key); state.accounts.push(account); state.active = key; delete state.pending_client_id; persist(); lastError = null;
      return publicAccount(account);
    } catch (error) {
      if (error.code === 'invalid_grant' && issuedClient && !p.key) { state.pending_client_id = issuedClient; persist(); }
      lastError = error instanceof AppError ? error.toJSON() : { code: 'token_validation_failed', message: 'ID-token validation failed. Start sign-in again.' }; throw error; }
  }
  async function access(account = active()) {
    if (signingOut.has(account?.key)) throw new AppError('This account is signing out.', { status: 401, code: 'sign_in_required' });
    if (!account?.access_token) throw new AppError('Continue with ChatGPT to enable replies.', { status: 401, code: 'sign_in_required' });
    if (!account.scopes.includes('chatgpt.tokens.use.direct')) throw new AppError('Signed in, but ChatGPT plan permission was not granted. Enable plan access in Settings.', { status: 403, code: 'plan_permission_missing' });
    if (account.expires_at > Date.now() + 60000) return account.access_token;
    if (!refreshing.has(account.key)) {
      refreshing.set(account.key, (async () => {
        if (!account.refresh_token) throw new AppError('Sign in again to renew this account.', { status: 401, code: 'sign_in_required' });
        try {
          const data = await token({ grant_type: 'refresh_token', client_id: account.client_id, refresh_token: account.refresh_token });
          if (!data.refresh_token) throw new AppError('OpenAI did not return a replacement refresh token.');
          Object.assign(account, mergeTokens(account, data)); persist();
        } catch (e) {
          if (['invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired','refresh_token_invalidated','refresh_token_reused'].includes(e.code)) {
            delete account.access_token; delete account.refresh_token; delete account.id_token; persist();
          }
          throw e;
        }
      })().finally(() => refreshing.delete(account.key)));
    }
    await refreshing.get(account.key);
    if (!account.scopes.includes('chatgpt.tokens.use.direct')) throw new AppError('ChatGPT plan permission is no longer granted.', { status: 403, code: 'plan_permission_missing' });
    return account.access_token;
  }
  async function signOut() {
    const account = active(); if (!account) return { revoked: true };
    signingOut.add(account.key);
    try { await refreshing.get(account.key); } catch {}
    let revoked = !account.refresh_token;
    try {
      if (account.refresh_token) {
        const config = await (await checked(await fetchImpl(ISSUER + '/.well-known/openid-configuration', { signal: AbortSignal.timeout(15000) }))).json();
        const endpoint = new URL(config.revocation_endpoint);
        if (endpoint.origin !== ISSUER) throw new Error('Unexpected revocation endpoint.');
        await checked(await fetchImpl(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: account.refresh_token, token_type_hint: 'refresh_token', client_id: account.client_id }), signal: AbortSignal.timeout(15000) }));
        revoked = true;
      }
    } catch { /* Local sign-out still succeeds; the UI explains remote revocation. */ }
    delete account.access_token; delete account.refresh_token; delete account.id_token; persist(); signingOut.delete(account.key);
    return { revoked };
  }
  return { status, start, callback, access, active, signOut, select(key) {
    const a = state.accounts.find(a => a.key === key); if (!a?.access_token) throw new AppError('Sign in to that account first.');
    state.active = key; persist(); return publicAccount(a);
  } };
}
