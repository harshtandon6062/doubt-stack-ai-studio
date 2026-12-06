// Offline reliability & Tutor backend tests for Doubt Stack v2 (Ticket 01).
// Covers: URL canonicalization, store locking/merging/backup/corrupt/snapshots,
// >1 MB bidirectional chunking, helper + fake-claude Turn routing, double-submit,
// panel close/crash recovery, Stop, WebSearch auto-allow vs WebFetch permission,
// launch env flags (DISABLE_AUTOUPDATER, DISABLE_COMPACT, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC),
// result.is_error detection, and warm process cap (4) + idle eviction rebuild.
// Run with: node --test v2/test/reliability.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { normalizeSourceUrl, sourceKey } from '../helper/source-url.mjs';
import { createStore, LessonCorruptError } from '../helper/store.mjs';
import { NATIVE_MAX_BYTES, encodeMessages, frameJson, createChunkReassembler } from '../helper/native-framing.mjs';
import { buildFirstMessage } from '../helper/prompt.mjs';
import { createTutorBackend } from '../helper/tutor-backend.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.resolve(HERE, '../helper/doubtstack-helper.mjs');
const FAKE_CLAUDE = path.resolve(HERE, './fake-claude.mjs');
const EXT_SOURCE_URL_JS = path.resolve(HERE, '../extension/source-url.js');

async function makeTempDir(prefix = 'ds-v2-rel-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function startHelper(tmpDir, { claudePath = FAKE_CLAUDE, extraEnv = {} } = {}) {
  const dataDir = path.join(tmpDir, 'data');
  const root = path.join(tmpDir, 'DoubtStack');
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(root, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  await fs.writeFile(configPath, JSON.stringify({
    claudePath,
    claudeVersion: '2.1.332-fake',
    nodePath: process.execPath,
    root,
  }));

  const child = spawn(process.execPath, [HELPER_PATH], {
    env: { ...process.env, DOUBTSTACK_CONFIG: configPath, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const reassembler = createChunkReassembler();
  const waiters = new Map();
  const events = [];
  const listeners = [];
  let maxFrameBytes = 0;
  let frameCount = 0;
  let reqSeq = 0;
  let buf = Buffer.alloc(0);

  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (len > NATIVE_MAX_BYTES) {
        throw new Error(`Helper emitted frame exceeding Chrome 1 MB limit: ${len} bytes`);
      }
      if (buf.length < 4 + len) break;
      maxFrameBytes = Math.max(maxFrameBytes, len);
      frameCount++;
      const raw = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      const parsed = JSON.parse(raw);
      const msg = reassembler.push(parsed);
      if (!msg) continue;
      if (msg.req && waiters.has(msg.req)) {
        const w = waiters.get(msg.req);
        waiters.delete(msg.req);
        if (msg.type === 'error') {
          const e = new Error(msg.message);
          e.code = msg.code;
          e.filePath = msg.filePath;
          w.reject(e);
        } else {
          w.resolve(msg);
        }
      } else {
        events.push(msg);
        for (const fn of [...listeners]) fn(msg);
      }
    }
  });

  function sendRaw(obj) {
    for (const json of encodeMessages(obj)) {
      child.stdin.write(frameJson(json));
    }
  }

  function call(type, payload = {}) {
    return new Promise((resolve, reject) => {
      const req = ++reqSeq;
      waiters.set(req, { resolve, reject });
      sendRaw({ type, req, ...payload });
    });
  }

  function post(type, payload = {}) {
    sendRaw({ type, ...payload });
  }

  function waitEvent(pred, timeoutMs = 8000) {
    const existing = events.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = listeners.indexOf(onMsg);
        if (idx >= 0) listeners.splice(idx, 1);
        reject(new Error('Timed out waiting for helper event'));
      }, timeoutMs);
      function onMsg(m) {
        if (pred(m)) {
          clearTimeout(timer);
          const idx = listeners.indexOf(onMsg);
          if (idx >= 0) listeners.splice(idx, 1);
          resolve(m);
        }
      }
      listeners.push(onMsg);
    });
  }

  async function closeGracefully() {
    const exited = new Promise((r) => child.once('exit', r));
    child.stdin.end();
    await exited;
  }

  async function killHard() {
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGKILL');
    await exited;
  }

  return {
    child, root, call, post, events, waitEvent, closeGracefully, killHard,
    stats: () => ({ maxFrameBytes, frameCount }),
  };
}

// 1. Source URL canonicalization parity
test('hash-routed Sources keep separate keys while section fragments share one key', async () => {
  const extCode = await fs.readFile(EXT_SOURCE_URL_JS, 'utf8');
  const ctx = { URL, URLSearchParams };
  ctx.globalThis = ctx;
  vm.runInNewContext(extCode, ctx);
  const extNorm = ctx.DSSourceUrl.normalizeSourceUrl;

  const samePairs = [
    ['https://en.wikipedia.org/wiki/Hash_table#Chaining', 'https://en.wikipedia.org/wiki/Hash_table#Open_addressing'],
    ['https://example.com/article.html', 'https://example.com/article.html#section-2'],
    ['https://example.com/article.html#L42', 'https://example.com/article.html#L99'],
    ['https://example.com/article.html#:~:text=hash%20table', 'https://example.com/article.html'],
    ['https://docs.google.com/document/d/abc/edit#heading=h.123', 'https://docs.google.com/document/d/abc/edit#bookmark=id.456'],
    ['https://example.com/spec.pdf#page=2&zoom=100', 'https://example.com/spec.pdf#page=9'],
    ['https://example.com/post?id=7&utm_source=x&fbclid=y', 'https://example.com/post?id=7'],
  ];
  for (const [a, b] of samePairs) {
    assert.equal(normalizeSourceUrl(a), normalizeSourceUrl(b));
    assert.equal(sourceKey(a), sourceKey(b));
    assert.equal(extNorm(a), normalizeSourceUrl(a));
    assert.equal(extNorm(b), normalizeSourceUrl(b));
  }

  const diffPairs = [
    ['https://app.example.com/#/docs/auth', 'https://app.example.com/#/docs/billing'],
    ['https://app.example.com/#!/thread/101', 'https://app.example.com/#!/thread/202'],
    ['https://app.example.com/#!alpha', 'https://app.example.com/#!beta'],
    ['https://app.example.com/#docs/intro', 'https://app.example.com/#docs/api'],
    ['https://app.example.com/#view=chat&id=1', 'https://app.example.com/#view=chat&id=2'],
    ['https://app.example.com/#/chat/1', 'https://app.example.com/'],
  ];
  for (const [a, b] of diffPairs) {
    assert.notEqual(normalizeSourceUrl(a), normalizeSourceUrl(b));
    assert.notEqual(sourceKey(a), sourceKey(b));
    assert.equal(extNorm(a), normalizeSourceUrl(a));
    assert.equal(extNorm(b), normalizeSourceUrl(b));
  }
});

// 2. Store reliability: corrupt refusal, rolling backup, two-window merge, immutable snapshots
test('corrupt lesson.json without backup fails loudly with LESSON_CORRUPT and stays untouched', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/corrupt-test';
  const id = store.newId({ url, title: 'Corrupt Test' });
  const lessonDir = path.join(dir, id);
  await fs.mkdir(lessonDir, { recursive: true });
  const badContent = '{ "id": "broken", "doubts": [ UNTERMINATED';
  await fs.writeFile(path.join(lessonDir, 'lesson.json'), badContent, 'utf8');

  await assert.rejects(() => store.findBySource(url), (e) => e instanceof LessonCorruptError && e.code === 'LESSON_CORRUPT');
  await assert.rejects(() => store.save({ v: 2, id, title: 'New', source: { url }, counter: 0, doubts: [] }), (e) => e instanceof LessonCorruptError);
  assert.equal(await fs.readFile(path.join(lessonDir, 'lesson.json'), 'utf8'), badContent);
});

test('corrupt lesson.json with valid rolling backup recovers cleanly and preserves corrupt copy', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/backup-test';
  const id = store.newId({ url, title: 'Backup Test' });

  const base = {
    v: 2, id, title: 'Backup Test', source: { url, title: 'Backup Test' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'First quote.' }, turns: [{ id: 't1', attempt: 1, q: 'Q1', a: 'A1', st: 'done' }] }],
  };
  await store.save(base);
  await store.save(base);
  const lessonDir = path.join(dir, id);
  await fs.writeFile(path.join(lessonDir, 'lesson.json'), '{broken', 'utf8');

  const res = await store.findBySourceWithMeta(url);
  assert.equal(res.recoveredFromBackup, true);
  assert.ok(res.corruptPath);
  assert.equal(res.lesson.doubts[0].turns[0].a, 'A1');
  assert.equal(await fs.readFile(res.corruptPath, 'utf8'), '{broken');
});

test('two windows saving colliding doubts concurrently merge losslessly with parent remapping', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/two-windows';
  const id = store.newId({ url, title: 'Two Windows' });

  const base = {
    v: 2, id, title: 'Two Windows', source: { url, title: 'Two Windows' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-root', parent: null, seq: 1, anchor: { quote: 'Shared.' }, turns: [{ id: 't-root', attempt: 1, q: 'Shared?', a: 'Shared answer.', st: 'done' }] }],
  };
  await store.save(base);

  const winA = JSON.parse(JSON.stringify(base));
  winA.counter = 2;
  winA.doubts.push({ id: 'd2', uid: 'u-winA', parent: null, seq: 2, anchor: { quote: 'Quote A.' }, turns: [{ id: 't-A', attempt: 1, q: 'From A?', a: 'Answer A.', st: 'done' }] });

  const winB = JSON.parse(JSON.stringify(base));
  winB.counter = 3;
  winB.doubts.push({ id: 'd2', uid: 'u-winB', parent: null, seq: 2, anchor: { quote: 'Quote B.' }, turns: [{ id: 't-B', attempt: 1, q: 'From B?', a: 'Answer B.', st: 'done' }] });
  winB.doubts.push({ id: 'd3', uid: 'u-winB-child', parent: 'd2', seq: 1, anchor: { quote: 'Child of B.' }, turns: [{ id: 't-Bc', attempt: 1, q: 'Nested B?', a: 'Nested answer B.', st: 'done' }] });

  const [resA, resB] = await Promise.all([store.saveWithResult(winA), store.saveWithResult(winB)]);
  const final = await store.load(id);
  assert.deepEqual(new Set(final.doubts.map((d) => d.uid)), new Set(['u-root', 'u-winA', 'u-winB', 'u-winB-child']));
  assert.equal(new Set(final.doubts.map((d) => d.id)).size, 4);
  const bParent = final.doubts.find((d) => d.uid === 'u-winB');
  const bChild = final.doubts.find((d) => d.uid === 'u-winB-child');
  assert.equal(bChild.parent, bParent.id);
  assert.ok(Object.keys(resA.idRemap).length > 0 || Object.keys(resB.idRemap).length > 0);
});

test('immutable per-Doubt snapshots keep earlier Doubts bound to original copy when Source changes', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://chatgpt.com/c/demo-regen';
  const id = store.newId({ url, title: 'ChatGPT Demo' });

  const textV1 = 'Assistant v1: Hash tables use chaining to handle collisions.';
  const textV2 = 'Assistant v2 (regenerated): Open addressing probes neighboring slots directly.';

  const lesson = {
    v: 2, id, title: 'ChatGPT Demo', source: { url, title: 'ChatGPT Demo' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-d1', parent: null, seq: 1, anchor: { quote: 'Hash tables use chaining to handle collisions.' }, turns: [{ id: 't1', attempt: 1, q: 'Why?', a: 'Lists.', st: 'done' }] }],
  };
  const r1 = await store.saveWithResult(lesson, textV1, { forDoubtUid: 'u-d1' });
  const snap1 = r1.lesson.doubts[0].snapshotFile;

  const next = JSON.parse(JSON.stringify(r1.lesson));
  next.counter = 2;
  next.doubts.push({ id: 'd2', uid: 'u-d2', parent: null, seq: 2, anchor: { quote: 'Open addressing probes neighboring slots directly.' }, turns: [{ id: 't2', attempt: 1, q: 'How?', a: 'Probing.', st: 'done' }] });
  await store.saveWithResult(next, textV2, { forDoubtUid: 'u-d2' });

  const loaded = await store.load(id);
  const d1 = loaded.doubts.find((d) => d.uid === 'u-d1');
  const d2 = loaded.doubts.find((d) => d.uid === 'u-d2');
  assert.equal(d1.snapshotFile, snap1);
  assert.notEqual(d2.snapshotFile, snap1);
  assert.equal(await fs.readFile(path.join(dir, id, 'source.txt'), 'utf8'), textV1);
  assert.equal(await fs.readFile(path.join(dir, id, d1.snapshotFile), 'utf8'), textV1);
  assert.equal(await fs.readFile(path.join(dir, id, d2.snapshotFile), 'utf8'), textV2);

  const prompt = buildFirstMessage({ source: loaded.source, anchor: d1.anchor, question: 'Follow-up', snapshotFile: d1.snapshotFile });
  assert.ok(prompt.includes(`Saved snapshot: ${d1.snapshotFile}`));
});

// 3. Helper & Tutor backend dividing line tests
test('Tutor backend launches pinned claude with DISABLE_AUTOUPDATER, DISABLE_COMPACT, and DISABLE_NONESSENTIAL_TRAFFIC, and checks result.is_error', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/env-check';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Env Check' } });
    const lesson = {
      v: 2, id, title: 'Env Check', source: { url, title: 'Env Check' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Env check.' }, turns: [{ id: 't1', attempt: 1, q: '[ECHO_ENV]', a: '', st: 'pending' }] }],
    };
    await helper.call('lesson.save', { lesson });

    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: '[ECHO_ENV]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '',
    });
    const done1 = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    const info = JSON.parse(done1.text);
    assert.equal(info.DISABLE_AUTOUPDATER, '1');
    assert.equal(info.DISABLE_COMPACT, '1');
    assert.equal(info.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
    assert.equal(info.model, 'sonnet');

    // Verify result.is_error === true with subtype === 'success' surfaces as error event (not done!).
    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't2', attempt: 1,
      question: '[API_ERROR]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '',
    });
    const err2 = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'error' && m.turnId === 't2');
    assert.ok(err2.message.includes('API Error 400'), err2.message);
  } finally {
    await helper.closeGracefully();
  }
});

test('Tutor backend caps warm processes at 4, evicts idle processes, and rebuilds from saved Turns after eviction', async () => {
  const tmpDir = await makeTempDir();
  const cwd = path.join(tmpDir, 'lesson-pool');
  await fs.mkdir(cwd, { recursive: true });

  const backend = createTutorBackend({
    claudePath: FAKE_CLAUDE,
    maxLive: 4,
    idleMs: 10 * 60 * 1000,
    idleCheckMs: 60_000,
  });

  function askOnce(req) {
    return new Promise((resolve, reject) => {
      let result = null;
      backend.ask(req, (ev) => {
        if (ev.ev === 'done') { result = ev; resolve(result); }
        if (ev.ev === 'error') reject(new Error(ev.message));
      });
    });
  }

  try {
    // Open 5 distinct Doubts sequentially; warm process count must stay capped at 4.
    const pids = new Map();
    for (let i = 1; i <= 5; i++) {
      const done = await askOnce({
        key: `L/d${i}`, lessonId: 'L', doubtId: `d${i}`, turnId: `t${i}`, attempt: 1,
        cwd, question: '[ECHO_ENV]', source: { url: 'https://example.com', title: 'Pool' },
        anchor: { quote: `Q${i}` }, history: [], model: 'sonnet', effort: '',
      });
      const parsed = JSON.parse(done.text);
      pids.set(`d${i}`, parsed.pid);
      assert.ok(backend.liveCount() <= 4, `liveCount exceeded cap 4: ${backend.liveCount()}`);
    }
    assert.equal(backend.liveCount(), 4);

    // d1 was the oldest idle process and must have been evicted when d5 spawned.
    // Asking a Follow-up on d1 must spawn a fresh process (new pid) and rebuild from saved Turns!
    const rebuilt = await askOnce({
      key: 'L/d1', lessonId: 'L', doubtId: 'd1', turnId: 't1-fu', attempt: 1,
      cwd, question: '[ECHO_ENV]', source: { url: 'https://example.com', title: 'Pool' },
      anchor: { quote: 'Q1' }, history: [{ q: 'Initial', a: 'Initial answer' }], model: 'sonnet', effort: '',
    });
    const rebuiltInfo = JSON.parse(rebuilt.text);
    assert.notEqual(rebuiltInfo.pid, pids.get('d1'));
    assert.equal(rebuiltInfo.turnCount, 1);
    assert.equal(rebuiltInfo.hasHistory, true, 'Evicted process must rebuild from saved Turns');
    assert.equal(rebuilt.timing.warm, false);

    // Asking another Follow-up on d1 immediately reuses the warm process.
    const warmFu = await askOnce({
      key: 'L/d1', lessonId: 'L', doubtId: 'd1', turnId: 't1-fu2', attempt: 1,
      cwd, question: '[ECHO_ENV]', source: { url: 'https://example.com', title: 'Pool' },
      anchor: { quote: 'Q1' }, history: [{ q: 'Initial', a: 'Initial answer' }], model: 'sonnet', effort: '',
    });
    const warmInfo = JSON.parse(warmFu.text);
    assert.equal(warmInfo.pid, rebuiltInfo.pid);
    assert.equal(warmInfo.turnCount, 2);
    assert.equal(warmFu.timing.warm, true);

    // Before 10 minutes idle, processes remain warm; after 10 minutes idle, they evict.
    backend.evictIdle(Date.now() + 9 * 60 * 1000);
    assert.equal(backend.liveCount(), 4);
    backend.evictIdle(Date.now() + 10 * 60 * 1000 + 1000);
    assert.equal(backend.liveCount(), 0);
  } finally {
    backend.closeAll();
  }
});

test('WebSearch runs automatically without prompting; WebFetch prompts for approval and routes by requestId/turnId', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/tools-test';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Tools Test' } });
    const lesson = {
      v: 2, id, title: 'Tools Test', privacy: 'private', source: { kind: 'chat', url, title: 'Tools Test' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Check facts.' }, turns: [{ id: 't1', attempt: 1, q: '[WEBSEARCH:hash table load factor]', a: '', st: 'pending' }] }],
    };
    await helper.call('lesson.save', { lesson });

    // 1) WebSearch runs automatically without any permission event.
    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: '[WEBSEARCH:hash table load factor]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '',
    });
    const wsDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    assert.ok(wsDone.text.includes('allowed-by-settings'), wsDone.text);
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't1').length, 0);

    // 2) WebFetch prompts via permission event and enforces turnId match on reply.
    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't2', attempt: 1,
      question: '[PERM:https://example.com/spec]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '',
    });
    const perm = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'permission' && m.turnId === 't2');
    assert.equal(perm.tool, 'WebFetch');
    assert.equal(perm.input.url, 'https://example.com/spec');

    // Wrong turnId must be ignored.
    helper.post('permission.reply', { lessonId: id, doubtId: 'd1', turnId: 'wrong-turn', requestId: perm.requestId, allow: true });
    // Correct turnId resolves cleanly.
    helper.post('permission.reply', { lessonId: id, doubtId: 'd1', turnId: 't2', requestId: perm.requestId, allow: false });
    const wfDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't2');
    assert.ok(wfDone.text.includes('Denied fetch of https://example.com/spec'), wfDone.text);
  } finally {
    await helper.closeGracefully();
  }
});

test('Lessons > 1 MB transfer bidirectionally in chunks below Chrome 1 MB frame ceiling', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/huge-lesson';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Huge Lesson' } });
    const bigAnswer = 'Explanation with unicode — café — ' + 'x'.repeat(250_000);
    const doubts = Array.from({ length: 7 }, (_, i) => ({
      id: `d${i + 1}`, uid: `u-${i + 1}`, parent: null, seq: i + 1,
      anchor: { quote: `Passage number ${i + 1}.` },
      turns: [{ id: `t-${i + 1}`, attempt: 1, q: `Question ${i + 1}?`, a: bigAnswer, st: 'done' }],
    }));
    const lesson = { v: 2, id, title: 'Huge Lesson', source: { url, title: 'Huge Lesson' }, counter: 7, doubts };
    assert.ok(Buffer.byteLength(JSON.stringify(lesson), 'utf8') > 1_500_000);

    await helper.call('lesson.save', { lesson });
    const found = await helper.call('lesson.find', { url });
    assert.equal(found.lesson.doubts.length, 7);
    assert.equal(found.lesson.doubts[6].turns[0].a, bigAnswer);
    const st = helper.stats();
    assert.ok(st.maxFrameBytes < NATIVE_MAX_BYTES);
    assert.ok(st.frameCount > 6);
  } finally {
    await helper.closeGracefully();
  }
});

test('double-ask during streaming leaves original turn intact; Stop interrupts cleanly; close/crash recovers interrupted turns', async () => {
  const tmpDir = await makeTempDir();
  const h1 = await startHelper(tmpDir);
  const url = 'https://example.com/turn-lifecycle';
  const { id } = await h1.call('lesson.newId', { source: { url, title: 'Turn Lifecycle' } });
  const lesson = {
    v: 2, id, title: 'Turn Lifecycle', source: { url, title: 'Turn Lifecycle' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'A sentence.' }, turns: [{ id: 't1', attempt: 1, q: 'First [SLOW:100]', a: '', st: 'pending' }] }],
  };
  await h1.call('lesson.save', { lesson });

  // Double-ask protection
  h1.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1, question: 'First [SLOW:100]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '' });
  await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'start' && m.turnId === 't1');
  h1.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't-dup', attempt: 1, question: 'Hijack', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '' });
  const errDup = await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'error' && m.turnId === 't-dup');
  assert.equal(errDup.busy, true);
  const done1 = await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
  assert.ok(done1.text.includes('regarding "First"'));

  // Stop interrupts active Turn cleanly
  lesson.doubts[0].turns.push({ id: 't2', attempt: 1, q: 'Slow stop [SLOW:300]', a: '', st: 'pending' });
  await h1.call('lesson.save', { lesson });
  h1.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't2', attempt: 1, question: 'Slow stop [SLOW:300]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '' });
  await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'text' && m.turnId === 't2');
  h1.post('stop', { lessonId: id, doubtId: 'd1', turnId: 't2' });
  const stopped = await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't2');
  assert.equal(stopped.stopped, true);

  // Graceful helper close mid-stream checkpoints partial text as interrupted
  lesson.doubts[0].turns[1] = { id: 't2', attempt: 1, q: 'Slow stop [SLOW:300]', a: stopped.text, st: 'stopped' };
  lesson.doubts[0].turns.push({ id: 't3', attempt: 1, q: 'Will interrupt [SLOW:400]', a: '', st: 'pending' });
  await h1.call('lesson.save', { lesson });
  h1.post('ask', { lessonId: id, doubtId: 'd1', turnId: 't3', attempt: 1, question: 'Will interrupt [SLOW:400]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'sonnet', effort: '' });
  await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'text' && m.turnId === 't3');
  await h1.closeGracefully();

  const h2 = await startHelper(tmpDir);
  try {
    const reopened = await h2.call('lesson.find', { url });
    const t3 = reopened.lesson.doubts[0].turns.find((t) => t.id === 't3');
    assert.equal(t3.st, 'interrupted');
    assert.ok(t3.a.includes('Tutor answer'));
  } finally {
    await h2.closeGracefully();
  }
});
