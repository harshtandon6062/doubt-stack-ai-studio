import http from 'node:http';
import fs from 'node:fs';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { openStorage } from './storage.mjs';
import { createAuth, AppError, checked, RESOURCE } from './auth.mjs';
import { renderPage } from './render.mjs';
import { events } from './stream.mjs';
import { createFiles } from './files.mjs';
import { phoneConfig, requestAccess } from './access.mjs';

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value));
}
async function body(req, maxBytes = 2 * 1024 * 1024) {
  let text = '';
  for await (const data of req) { text += data; if (Buffer.byteLength(text) > maxBytes) throw new AppError('Request is too large.', { status: 413 }); }
  try { return JSON.parse(text || '{}'); } catch { throw new AppError('Invalid JSON.'); }
}
const validPath = p => /^data\/users\/local\/s[a-zA-Z0-9_-]+(?:\/nodes(?:\/(?:root|n[a-zA-Z0-9_-]+))?)?$/.test(p);
export async function createApp({ directory, port = 3210, fetchImpl = fetch, jwks } = {}) {
  const storage = openStorage(directory);
  const auth = createAuth(storage, { fetchImpl, jwks });
  const documents = storage.read('topics.json', {});
  const files = createFiles(storage);
  const answerPreferences = storage.read('answer-settings.json', {});
  const choices = new Map(), controllers = new Set();
  let origin;
  async function models(a = auth.active()) {
    const token = await auth.access(a);
    const data = await (await checked(await fetchImpl(RESOURCE + '/models', { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000), redirect: 'error' }))).json();
    if (!Array.isArray(data.models)) throw new AppError('OpenAI returned an unexpected model catalog.', { code: 'invalid_catalog' });
    const list = data.models.filter(m => m.visibility === 'list' && typeof m.slug === 'string').map(m => ({ slug: m.slug, display_name: m.display_name || m.slug }));
    choices.set(a.key, list); return list;
  }
  function answerSettings(account, list) {
    const saved = answerPreferences[account.key] || {};
    const available = model => list.some(m => m.slug === model);
    return { account: account.key, lesson: available(saved.lesson) ? saved.lesson : list[0]?.slug || '', doubt: available(saved.doubt) ? saved.doubt : list[0]?.slug || '' };
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const config = phoneConfig(storage.read('phone-access.json', null));
      const access = requestAccess(req, server.address().port, config);
      const url = access.url, route = url.pathname;
      if (route === '/auth/callback' && req.method === 'GET') {
        const cookie = (req.headers.cookie || '').split('; ').find(x => x.startsWith('ds_oauth='))?.slice(9);
        await auth.callback(url.searchParams, cookie);
        res.writeHead(303, { Location: origin + '/?signed_in=1', 'Set-Cookie': 'ds_oauth=; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=0' }); return res.end();
      }
      if (route === '/' && access.local && req.headers.host.startsWith('localhost:')) { res.writeHead(302, { Location: origin + url.search }); return res.end(); }
      if (route.startsWith('/api/')) {
        if (req.headers['x-doubt-stack'] !== '1') throw new AppError('Open Doubt Stack locally to use this endpoint.', { status: 403 });
        if (route === '/api/status' && req.method === 'GET') return json(res, { ...auth.status(), access: { local: access.local, phoneOrigin: config?.origin || null } });
        if (route === '/api/phone-access' && req.method === 'POST') {
          const data = await body(req);
          if (data.enabled !== false) throw new AppError('Use the Ubuntu setup command to enable private phone access.');
          storage.write('phone-access.json', { enabled: false });
          return json(res, { enabled: false });
        }
        if (route === '/api/models' && req.method === 'GET') return json(res, await models());
        if (route === '/api/answer-settings' && ['GET', 'POST'].includes(req.method)) {
          const account = auth.active(); await auth.access(account);
          const list = choices.get(account.key) || await models(account);
          if (auth.active()?.key !== account.key) throw new AppError('The active account changed. Refresh this page.', { status: 409 });
          if (req.method === 'POST') {
            const changes = await body(req);
            const kinds = ['lesson', 'doubt'].filter(kind => changes[kind] !== undefined);
            if (!kinds.length || kinds.some(kind => !list.some(model => model.slug === changes[kind]))) throw new AppError('Choose an available GPT model.', { code: 'model_unavailable' });
            const current = answerSettings(account, list);
            for (const kind of kinds) current[kind] = changes[kind];
            answerPreferences[account.key] = { lesson: current.lesson, doubt: current.doubt };
            storage.write('answer-settings.json', answerPreferences);
          }
          return json(res, answerSettings(account, list));
        }
        if (route === '/api/auth/start' && req.method === 'POST') {
          const { key, consent } = await body(req);
          const attempt = auth.start(origin + '/auth/callback', key, consent === true);
          res.setHeader('Set-Cookie', `ds_oauth=${attempt.state}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600`);
          return json(res, { url: attempt.url });
        }
        if (route === '/api/account' && req.method === 'POST') {
          for (const c of controllers) c.abort();
          return json(res, auth.select((await body(req)).key));
        }
        if (route === '/api/signout' && req.method === 'POST') {
          for (const c of controllers) c.abort();
          return json(res, await auth.signOut());
        }
        if (route === '/api/files' && req.method === 'POST') {
          const data = await body(req, 15 * 1024 * 1024);
          if (data.op === 'list') return json(res, files.list(data.sessionId));
          if (data.op === 'add') return json(res, files.add(data));
          if (data.op === 'delete') return json(res, files.remove(data.sessionId, data.id));
          if (data.op === 'move') return json(res, files.move(data.from, data.to));
          throw new AppError('Unknown attachment operation.');
        }
        if (route === '/api/db' && req.method === 'POST') {
          const { op, path, data, order, limit } = await body(req);
          if (!validPath(path) && !(op === 'list' && path === 'data/users/local')) throw new AppError('Invalid topic path.');
          if (op === 'get') return json(res, { id: path.split('/').pop(), exists: !!documents[path], data: documents[path] });
          if (op === 'set') {
            if (path.split('/').length % 2 || !data || typeof data !== 'object' || Array.isArray(data)) throw new AppError('Invalid document.');
            documents[path] = data; storage.write('topics.json', documents); return json(res, {});
          }
          if (op === 'delete') { if (path.split('/').length === 4) files.removeSession(path.split('/').pop()); delete documents[path]; storage.write('topics.json', documents); return json(res, {}); }
          if (op === 'list') {
            let docs = Object.entries(documents).filter(([p]) => p.startsWith(path + '/') && p.split('/').length === path.split('/').length + 1)
              .map(([p, data]) => ({ id: p.split('/').pop(), exists: true, data }));
            if (order?.[0] === 'updated') docs.sort((a,b) => (a.data.updated - b.data.updated) * (order[1] === 'desc' ? -1 : 1));
            if (Number.isInteger(limit) && limit > 0) docs = docs.slice(0, limit);
            return json(res, { docs });
          }
          throw new AppError('Unknown storage operation.');
        }
        if (route === '/api/reply' && req.method === 'POST') {
          const data = await body(req), account = auth.active();
          const token = await auth.access(account);
          const list = choices.get(account.key) || await models(account);
          if (auth.active()?.key !== account.key || account.access_token !== token) throw new AppError('The active account changed. Submit the question again.', { status: 409, code: 'account_changed' });
          const model = ['lesson', 'doubt'].includes(data.kind) ? answerSettings(account, list)[data.kind] : data.model;
          if (!list.some(m => m.slug === model)) throw new AppError('Choose an available GPT model above the lesson.', { code: 'model_unavailable' });
          if (!Array.isArray(data.input) || !data.input.length || data.input.some(m => !['user','assistant'].includes(m.role) || typeof m.content !== 'string')) throw new AppError('Invalid lesson context.');
          if (res.destroyed) return;
          const ctl = new AbortController(); controllers.add(ctl);
          const cancel = () => ctl.abort(); res.on('close', cancel);
          const timer = setTimeout(cancel, 10 * 60 * 1000);
          try {
            const upstream = await checked(await fetchImpl(RESOURCE + '/responses', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
              body: JSON.stringify({ model, input: files.input(data.sessionId, data.input), store: false, stream: true }), signal: ctl.signal, redirect: 'error' }));
            const requestId = upstream.headers.get('x-request-id') || undefined;
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' }); res.flushHeaders();
            const send = async value => { if (!res.write(JSON.stringify(value) + '\n')) await once(res, 'drain', { signal: ctl.signal }); };
            let completed = false;
            try {
              for await (const event of events(upstream.body)) {
                if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') await send({ type: 'delta', delta: event.delta });
                if (['response.failed','response.incomplete','error'].includes(event.type)) {
                  const error = event.response?.error || event.error || event;
                  throw new AppError(error.message || 'OpenAI did not complete the reply.', { status: upstream.status, code: error.code || event.type, param: error.param, body: event, requestId });
                }
                if (event.type === 'response.completed') { completed = true; await send({ type: 'done', requestId }); break; }
              }
              if (!completed) throw new AppError('The stream ended before response.completed. Partial text was kept.', { code: 'stream_interrupted', requestId });
            } catch (e) {
              if (!res.destroyed) await send({ type: 'error', error: e instanceof AppError ? e.toJSON() : { code: 'stream_interrupted', message: 'The connection dropped before completion.', requestId } });
            }
            return res.end();
          } finally { clearTimeout(timer); controllers.delete(ctl); res.off('close', cancel); ctl.abort(); }
        }
        throw new AppError('Not found.', { status: 404 });
      }
      if (req.method !== 'GET') throw new AppError('Method not allowed.', { status: 405 });
      if (route === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        return res.end(renderPage());
      }
      const assets = {
        '/local/client.js': new URL('./client.js', import.meta.url),
        '/vendor/marked.js': new URL('../node_modules/marked/marked.min.js', import.meta.url),
        '/vendor/purify.js': new URL('../node_modules/dompurify/dist/purify.min.js', import.meta.url),
      };
      if (assets[route]) { res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); return res.end(fs.readFileSync(assets[route])); }
      if (route === '/favicon.ico') { res.writeHead(204); return res.end(); }
      throw new AppError('Not found.', { status: 404 });
    } catch (e) {
      if (res.destroyed) return;
      const error = e instanceof AppError ? e : new AppError('The local request failed. Check the connection and try again.', { status: 500 });
      if (req.url.startsWith('/auth/callback')) {
        // No callback URL, authorization code, or token is reflected into HTML/logs.
        res.writeHead(error.status, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('ChatGPT sign-in failed: ' + error.code + '\n' + error.message + '\nReturn to ' + origin + ' to try again.');
      }
      json(res, { error: error.toJSON() }, error.status);
    }
  });
  try { server.listen(port, '127.0.0.1'); await once(server, 'listening'); }
  catch (e) { storage.close(); throw e; }
  origin = 'http://127.0.0.1:' + server.address().port;
  return { server, origin, storage, auth, async close() {
    for (const c of controllers) c.abort();
    server.closeIdleConnections(); await new Promise(resolve => server.close(resolve)); storage.close();
  } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
  const app = await createApp({ port });
  console.log(`Doubt Stack local: ${app.origin}\nLocal data: ${app.storage.directory}`);
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal, async () => { await app.close(); process.exit(0); });
}
