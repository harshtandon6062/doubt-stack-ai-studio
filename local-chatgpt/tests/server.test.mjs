import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fixture } from './fixture.mjs';
import { createApp } from '../src/server.mjs';
import { openStorage } from '../src/storage.mjs';
import { events } from '../src/stream.mjs';

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-local-'));
  const f = await fixture(dir);
  t.after(async () => { await f.app.close(); fs.rmSync(dir, { force: true, recursive: true }); });
  const api = (route, data, headers = {}) => fetch(f.app.origin + '/api/' + route, { method: data === undefined ? 'GET' : 'POST',
    headers: { 'X-Doubt-Stack': '1', 'Content-Type': 'application/json', ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  return { ...f, dir, api };
}
test('OAuth uses dynamic registration, loopback, PKCE, scopes, stable host and protected files', async t => {
  const { app, state, dir, signIn, api } = await setup(t);
  const first = app.auth.start(app.origin + '/auth/callback');
  const params = new URL(first.url).searchParams;
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.equal(params.get('agent_name_hint'), 'Doubt Stack'); assert.equal(params.get('code_challenge_method'), 'S256');
  assert.match(params.get('ext_agent_host_id'), /^urn:uuid:/); assert.match(params.get('scope'), /chatgpt.tokens.use.direct/);
  assert.equal(params.get('redirect_uri'), app.origin + '/auth/callback');
  const a = await signIn(); assert.equal(a.planEnabled, true);
  assert.equal(state.tokenBody.client_id, 'oaiapp_test'); assert.equal(state.tokenBody.resource, 'https://api.openai.com/v1');
  assert.equal(state.tokenBody.code_verifier.length >= 43, true);
  const again = new URL(app.auth.start(app.origin + '/auth/callback', a.key).url).searchParams;
  assert.equal(again.get('client_id'), 'oaiapp_test'); assert.ok(again.has('id_token_hint')); assert.ok(!again.has('agent_name_hint')); assert.ok(!again.has('prompt'));
  const info = await (await api('status')).text(); assert.ok(!info.includes('access-test')); assert.ok(!info.includes('refresh-test')); assert.ok(!info.includes('id_token'));
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  for (const name of ['host.json','accounts.json']) assert.equal(fs.statSync(path.join(dir,name)).mode & 0o777, 0o600);
  assert.throws(() => openStorage(dir), /already using/);
});
test('invalid state, replay, nonce, client and identity never replace credentials', async t => {
  const { app, state, signIn } = await setup(t);
  const a = await signIn(); const token = app.auth.active().access_token;
  const attempt = app.auth.start(app.origin + '/auth/callback', a.key);
  const params = new URLSearchParams({ state: attempt.state, code: 'x', client_id: 'oaiapp_test' });
  await assert.rejects(app.auth.callback(params, 'wrong'), e => e.code === 'invalid_state');
  await assert.rejects(app.auth.callback(new URLSearchParams({ ...Object.fromEntries(params), client_id: 'other' }), attempt.state), e => e.code === 'invalid_client');
  await assert.rejects(app.auth.callback(params, attempt.state), e => e.code === 'invalid_state');
  await assert.rejects(signIn({ key: a.key, nonce: 'wrong-nonce' }), /identity/);
  state.subject = 'different-user'; await assert.rejects(signIn({ key: a.key }), /identity/);
  assert.equal(app.auth.active().subject, 'user-a'); assert.equal(app.auth.active().access_token, token);
});
test('denied consent and missing plan scope do not permit inference', async t => {
  const { app, state, signIn, api } = await setup(t);
  const p = app.auth.start(app.origin + '/auth/callback');
  await assert.rejects(app.auth.callback(new URLSearchParams({ state: p.state, error: 'access_denied' }), p.state), e => e.code === 'access_denied');
  state.scope = 'openid profile email'; await signIn();
  const response = await api('reply', { model: 'test-gpt', input: [{ role: 'user', content: 'test' }] });
  assert.equal(response.status, 403); assert.equal((await response.json()).error.code, 'plan_permission_missing'); assert.equal(state.calls.length, 0);
});
test('refresh rotates once for concurrent requests and clears only terminal failures', async t => {
  const { app, state, signIn } = await setup(t); await signIn();
  app.auth.active().expires_at = 0;
  const tokens = await Promise.all([app.auth.access(), app.auth.access(), app.auth.access()]);
  assert.equal(state.refreshes, 1); assert.equal(new Set(tokens).size, 1); assert.equal(app.auth.active().refresh_token, 'refresh-test-1');
  app.auth.active().expires_at = 0; state.tokenError = { error: 'temporarily_unavailable' };
  await assert.rejects(app.auth.access()); assert.ok(app.auth.active().refresh_token);
  state.tokenError = { error: 'invalid_grant' }; await assert.rejects(app.auth.access()); assert.equal(app.auth.active().access_token, undefined);
  assert.equal(app.auth.active().client_id, 'oaiapp_test');
});
test('catalog and Responses use account token, array history, stream true and store false', async t => {
  const { state, signIn, api } = await setup(t); await signIn();
  assert.deepEqual((await (await api('models')).json()).map(m => m.slug), ['test-gpt','test-careful']);
  const input = [{ role: 'user', content: 'Teach caches' }, { role: 'assistant', content: 'A cache stores data.' }, { role: 'user', content: 'Why?' }];
  const response = await api('reply', { model: 'test-gpt', input }); const text = await response.text();
  assert.ok(text.includes('"type":"delta"')); assert.ok(text.includes('"type":"done"'));
  assert.deepEqual(state.calls[0], { model: 'test-gpt', input, store: false, stream: true });
  assert.equal((await api('reply', { model: 'hidden', input })).status, 400);
});
test('failed, incomplete transport and direct-admission errors preserve precise diagnostics', async t => {
  const { state, signIn, api } = await setup(t); await signIn();
  const data = { model: 'test-gpt', input: [{ role: 'user', content: 'Explain caches' }] };
  for (const [mode, code] of [['failed','subscription_sharing_usage_limit_exceeded'],['disconnect','stream_interrupted']]) {
    state.mode = mode; const text = await (await api('reply', data)).text();
    assert.ok(text.includes('"type":"delta"')); assert.ok(text.includes(code)); assert.ok(!text.includes('"type":"done"')); assert.ok(text.includes('req-fixture-stream'));
  }
  state.mode = 'http-error'; const response = await api('reply', data); const e = (await response.json()).error;
  assert.equal(response.status,403); assert.deepEqual(e.body, { detail: 'The selected account is not eligible in this region.' }); assert.equal(e.requestId, 'req-fixture-403');
});
test('stop closes upstream and local server rejects cross-origin/Host attacks', async t => {
  const { signIn, api, state, app } = await setup(t); await signIn();
  assert.equal((await api('status', undefined, { Origin: 'https://evil.test' })).status, 403);
  assert.equal((await fetch(app.origin + '/api/status')).status, 403);
  assert.equal((await api('db', { op:'set', path: '../../accounts.json', data:{} })).status, 400);
  const response = await api('reply', { model: 'test-gpt', input: [{role:'user',content:'SLOW'}] });
  const reader = response.body.getReader(); await reader.read(); await reader.cancel();
  await new Promise(resolve => setTimeout(resolve,150)); assert.ok(state.aborted > 0);
});
test('topics, account registration and host survive process restart', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-restart-'));
  let app; t.after(async () => { await app?.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const f = await fixture(dir); app = f.app; await f.signIn(); const host = app.storage.host.id;
  const doc = { title: 'Saved topic', updated: 123 };
  await fetch(app.origin + '/api/db', { method:'POST', headers:{'X-Doubt-Stack':'1'}, body:JSON.stringify({op:'set',path:'data/users/local/s123',data:doc}) });
  await app.close(); app = null;
  app = await createApp({directory:dir,port:0,fetchImpl:f.fetchImpl});
  assert.equal(app.storage.host.id,host); assert.equal(app.auth.active().subject,'user-a');
  assert.deepEqual(app.storage.read('topics.json',{})['data/users/local/s123'], doc);
  const signedOut = await app.auth.signOut(); assert.equal(signedOut.revoked,true); assert.equal(app.auth.active().access_token, undefined); assert.equal(app.auth.active().client_id, 'oaiapp_test');
});
test('SSE decoder handles byte splits, multibyte text, CRLF and multiple events', async () => {
  const bytes = new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"café"}\r\n\r\ndata: {"type":"response.completed"}\n\n');
  async function* chunks() { for (const byte of bytes) yield Uint8Array.of(byte); }
  assert.deepEqual((await Array.fromAsync(events(chunks()))).map(e => e.type), ['response.output_text.delta','response.completed']);
});
test('a failed initial code exchange reuses its issued registration', async t => {
  const { app, state, signIn } = await setup(t);
  state.tokenError = { error: 'invalid_grant' };
  await assert.rejects(signIn(), e => e.code === 'invalid_grant');
  const params = new URL(app.auth.start(app.origin + '/auth/callback').url).searchParams;
  assert.equal(params.get('client_id'), 'oaiapp_test'); assert.equal(params.has('agent_name_hint'), false);
  state.tokenError = null; await signIn(); assert.ok(app.auth.active().access_token);
});
test('loopback HTTP callback is browser-bound, consumes state and never reflects a code', async t => {
  const { app, state, api } = await setup(t);
  const response = await api('auth/start',{}); const cookie = response.headers.get('set-cookie').split(';')[0];
  const data = await response.json(), params = new URL(data.url).searchParams;
  state.nonce = params.get('nonce');
  const callback = new URL(app.origin + '/auth/callback'); callback.search = new URLSearchParams({state:params.get('state'),client_id:'oaiapp_test',code:'do-not-reflect-me'});
  const bad = await fetch(callback, {redirect:'manual'}); assert.equal(bad.status,400); assert.ok(!(await bad.text()).includes('do-not-reflect-me'));
  const good = await fetch(callback, {headers:{Cookie:cookie},redirect:'manual'}); assert.equal(good.status,303); assert.equal(good.headers.get('location'),app.origin+'/?signed_in=1');
  assert.equal((await fetch(callback,{headers:{Cookie:cookie},redirect:'manual'})).status,400);
  const localhost = await fetch(app.origin.replace('127.0.0.1','localhost')+'/',{redirect:'manual'}); assert.equal(localhost.status,302);
});
test('attachments bind to a lesson, send inline files/images/text, persist and stay isolated', async t => {
  const { api, signIn, app, state, dir } = await setup(t); await signIn();
  const draft = 'draft-00000000-0000-4000-8000-000000000000';
  const upload = (name, value, sessionId=draft) => api('files', {op:'add', sessionId, name, data:Buffer.from(value).toString('base64')});
  assert.equal((await upload('notes.txt','ATTACHED_SOURCE')).status,200);
  assert.equal((await upload('chapter.pdf','%PDF-1.7 fixture')).status,200);
  assert.equal((await upload('picture.png','fixture-image')).status,200);
  assert.equal((await upload('../secret.pdf','x')).status,400);
  assert.equal((await upload('program.exe','x')).status,400);
  const moved = await (await api('files',{op:'move',from:draft,to:'sfile123'})).json(); assert.equal(moved.length,3);
  const reply = await api('reply',{model:'test-gpt',sessionId:'sfile123',input:[{role:'user',content:'Teach this file'}]}); await reply.text();
  const parts = state.calls[0].input[0].content;
  assert.equal(parts[0].text,'Teach this file'); assert.match(parts[1].text,/ATTACHED_SOURCE/); assert.equal(parts[2].type,'input_file'); assert.match(parts[2].file_data,/^data:application\/pdf;base64,/); assert.equal(parts[3].type,'input_image');
  const other = await api('reply',{model:'test-gpt',sessionId:'sother123',input:[{role:'user',content:'Other topic'}]}); await other.text(); assert.equal(typeof state.calls[1].input[0].content,'string');
  assert.equal(app.storage.read('files.json',[]).length,3);
  const filepath = path.join(dir,'attachments',moved[0].id+'.json'); assert.equal(fs.statSync(filepath).mode & 0o777,0o600);
  await api('files',{op:'delete',sessionId:'sfile123',id:moved[0].id}); assert.equal(fs.existsSync(filepath),false);
  await api('db',{op:'delete',path:'data/users/local/sfile123'}); assert.equal(app.storage.read('files.json',[]).length,0);
});
test('large binary attachments fit the advertised file limit without parser failures', async t => {
  const { api } = await setup(t);
  const response = await api('files',{op:'add',sessionId:'slarge123',name:'large.pdf',data:Buffer.alloc(10*1024*1024,42).toString('base64')});
  assert.equal(response.status,200); assert.equal((await response.json())[0].size,10*1024*1024);
});
test('ID tokens with invalid signature, issuer, audience or expiry are rejected', async t => {
  const { app, state, signIn } = await setup(t); const a = await signIn(); const token = app.auth.active().access_token;
  for (const [key, value] of [['badSignature',true],['issuer','https://wrong.example'],['audience','wrong-client'],['expiry','-1h']]) {
    state[key] = value; await assert.rejects(signIn({key:a.key})); delete state[key];
    assert.equal(app.auth.active().access_token,token); assert.equal(app.auth.active().subject,'user-a');
  }
});
test('stopping during model preflight prevents an inference request', async t => {
  const { app, state, signIn, api } = await setup(t); await signIn(); state.delayModels = 150;
  const badHost = await new Promise((resolve,reject) => { const req = http.request(app.origin+'/api/status', {headers:{Host:'evil.example','X-Doubt-Stack':'1'}}, res => { res.resume(); resolve(res.statusCode); }); req.on('error',reject); req.end(); });
  assert.equal(badHost,403);
  const ctl = new AbortController();
  const request = fetch(app.origin+'/api/reply',{method:'POST',headers:{'X-Doubt-Stack':'1'},signal:ctl.signal,
    body:JSON.stringify({model:'test-gpt',input:[{role:'user',content:'Stop before starting'}]})}).catch(e => e.name);
  await new Promise(resolve => setTimeout(resolve,40)); ctl.abort(); await request;
  await new Promise(resolve => setTimeout(resolve,200)); assert.equal(state.calls.length,0);
});
test('model choices are shared, persisted, and applied to new lesson and doubt requests', async t => {
  const { app, api, state, signIn } = await setup(t); await signIn();
  const saved = await (await api('answer-settings', { lesson: 'test-careful', doubt: 'test-gpt' })).json();
  assert.equal(saved.lesson, 'test-careful');
  assert.equal((await (await api('answer-settings')).json()).doubt, 'test-gpt');
  assert.deepEqual(app.storage.read('answer-settings.json', {})[saved.account], { lesson: 'test-careful', doubt: 'test-gpt' });
  const reply = await api('reply', { kind: 'lesson', model: 'test-gpt', input: [{ role: 'user', content: 'Teach caches' }] }); await reply.text();
  assert.equal(state.calls[0].model, 'test-careful');
  assert.equal((await api('answer-settings', { doubt: 'hidden' })).status, 400);
  assert.equal((await (await api('answer-settings')).json()).doubt, 'test-gpt');
});
