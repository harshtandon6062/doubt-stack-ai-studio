// Test-only OAuth issuer and Responses transport. Never imported by the local app.
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server.mjs';

export async function fixture(directory, port = 0, autoSignIn = false) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'fixture' };
  const state = { nonce: '', subject: 'user-a', scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    modelRequests: 0, refreshes: 0, calls: [], mode: 'normal', aborted: 0, tokenError: null, tokenBody: null };
  const lesson = '# A lesson about caches\n\nA cache keeps recently used data close to the processor. Reading nearby data saves time compared with reading main memory.\n\nA cache hit means the data was already in the cache. A cache miss means the processor must fetch it from memory.\n\n```js\nconst x = 1;\nconsole.log(x);\n```\n\n| Term | Meaning |\n|---|---|\n| Hit | Data found |\n\nThe cache has limited space. When it fills up, an eviction policy chooses what to remove.';
  const doubt = 'A cache **hit** avoids a trip to main memory. Think of keeping a book on your desk instead of walking to the library.\n\nThe nearby book is quicker to reach. The library still holds many more books than the desk can fit.';
  async function fetchImpl(url, options = {}) {
    url = String(url);
    if (url.endsWith('/oauth/token')) {
      const form = new URLSearchParams(options.body); state.tokenBody = Object.fromEntries(form);
      if (state.tokenError) return Response.json(state.tokenError, { status: 400 });
      if (form.get('grant_type') === 'refresh_token') { state.refreshes++; await new Promise(resolve => setTimeout(resolve, 30)); }
      const id_token = await new SignJWT({ nonce: state.nonce, email: 'test@example.com' }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
        .setIssuer(state.issuer || 'https://auth.openai.com').setAudience(state.audience || 'oaiapp_test').setSubject(state.subject).setIssuedAt().setExpirationTime(state.expiry || '1h').sign(privateKey);
      return Response.json({ access_token: 'access-test-' + state.refreshes, refresh_token: 'refresh-test-' + state.refreshes, token_type: 'Bearer', expires_in: 3600, scope: state.scope, id_token: state.badSignature ? id_token.slice(0,-12) + 'invalidsig00' : id_token });
    }
    if (url.endsWith('/models')) { state.modelRequests++; if (state.delayModels) await new Promise(resolve => setTimeout(resolve,state.delayModels)); return Response.json({ models: [
      { slug: 'test-gpt', display_name: 'Test GPT', visibility: 'list' }, { slug: 'test-careful', display_name: 'Test Careful', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' } ] }); }
    if (url.endsWith('/responses')) {
      const data = JSON.parse(options.body); state.calls.push(data);
      fs.writeFileSync(path.join(directory, 'test-requests.json'), JSON.stringify(state.calls));
      if (state.mode === 'http-error') return Response.json({ detail: 'The selected account is not eligible in this region.' }, { status: 403, headers: { 'x-request-id': 'req-fixture-403' } });
      const content = typeof data.input[0].content === 'string' ? data.input[0].content : data.input[0].content.filter(c => c.type === 'input_text').map(c => c.text).join('\n');
      const text = content.includes('paused on one passage') ? doubt : lesson;
      let chunks = text.match(/[\s\S]{1,19}/g), i = 0;
      const slow = JSON.stringify(data.input).includes('SLOW');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        async pull(controller) {
          await new Promise(resolve => setTimeout(resolve, slow ? 100 : 8));
          if (options.signal.aborted) { state.aborted++; controller.close(); return; }
          if (i < chunks.length) controller.enqueue(encoder.encode('data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: chunks[i++] }) + '\r\n\r\n'));
          else {
            if (state.mode !== 'disconnect') controller.enqueue(encoder.encode('data: ' + JSON.stringify(state.mode === 'failed' ? { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'App usage limit reached.' } } } : { type: 'response.completed' }) + '\n\n'));
            controller.close();
          }
        }, cancel() { state.aborted++; },
      }), { headers: { 'Content-Type': 'text/event-stream', 'x-request-id': 'req-fixture-stream' } });
    }
    if (url.endsWith('openid-configuration')) return Response.json({ revocation_endpoint: 'https://auth.openai.com/revoke' });
    if (url.endsWith('/revoke')) return new Response('');
    throw new Error('Unexpected fixture URL: ' + url);
  }
  const app = await createApp({ directory, port, fetchImpl, jwks: createLocalJWKSet({ keys: [jwk] }) });
  async function signIn({ key, nonce, client = 'oaiapp_test' } = {}) {
    const attempt = app.auth.start(app.origin + '/auth/callback', key);
    state.nonce = nonce ?? new URL(attempt.url).searchParams.get('nonce');
    return app.auth.callback(new URLSearchParams({ code: 'fixture-code', state: attempt.state, client_id: client }), attempt.state);
  }
  if (autoSignIn && !app.auth.active()?.access_token) await signIn();
  return { app, state, signIn, fetchImpl };
}
if (process.argv[1]?.endsWith('/fixture.mjs')) {
  const { app } = await fixture(process.argv[2], Number(process.argv[3]), true);
  console.log(app.origin);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(); });
}
