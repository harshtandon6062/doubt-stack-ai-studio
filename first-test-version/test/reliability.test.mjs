// Offline reliability tests for Ticket 17 (store, URL routing, snapshots, chunked native
// messaging, multi-window concurrency, turn isolation, and recovery with fake-claude.mjs).
// Run with: node --test first-test-version/test/reliability.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { normalizeSourceUrl, sourceKey } from '../helper/source-url.mjs';
import { createStore, LessonCorruptError, mergeLessons, reconcileInterruptedTurns, snapshotIdOf } from '../helper/store.mjs';
import { NATIVE_MAX_BYTES, encodeMessages, frameJson, createChunkReassembler } from '../helper/native-framing.mjs';
import { buildFirstMessage } from '../helper/prompt.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.resolve(HERE, '../helper/doubtstack-helper.mjs');
const FAKE_CLAUDE = path.resolve(HERE, './fake-claude.mjs');
const EXT_SOURCE_URL_JS = path.resolve(HERE, '../extension/source-url.js');

async function makeTempDir(prefix = 'ds-t17-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

// Spawn a real doubtstack-helper.mjs process over 4-byte-framed native messaging stdio.
// Strictly enforces Chrome's 1 MB host-to-extension frame cap on every frame read from stdout.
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

// =========================================================================
// 1. Source URL normalization (hash-routed Sources vs ordinary section links)
// =========================================================================
test('hash-routed Sources keep separate keys while ordinary section links share one key', async () => {
  // Also load extension/source-url.js in a VM to verify 100% parity with helper/source-url.mjs.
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
    assert.equal(normalizeSourceUrl(a), normalizeSourceUrl(b), `Expected same normalized URL: ${a} vs ${b}`);
    assert.equal(sourceKey(a), sourceKey(b), `Expected same sourceKey: ${a} vs ${b}`);
    assert.equal(extNorm(a), normalizeSourceUrl(a), `Extension/helper mismatch for ${a}`);
    assert.equal(extNorm(b), normalizeSourceUrl(b), `Extension/helper mismatch for ${b}`);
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
    assert.notEqual(normalizeSourceUrl(a), normalizeSourceUrl(b), `Expected different normalized URL: ${a} vs ${b}`);
    assert.notEqual(sourceKey(a), sourceKey(b), `Expected different sourceKey: ${a} vs ${b}`);
    assert.equal(extNorm(a), normalizeSourceUrl(a), `Extension/helper mismatch for ${a}`);
    assert.equal(extNorm(b), normalizeSourceUrl(b), `Extension/helper mismatch for ${b}`);
  }
});

// =========================================================================
// 2. Store: corrupt load protection, backup recovery, interrupted saves,
//    multi-window structural merge, and immutable snapshots
// =========================================================================
test('corrupt lesson.json without backup fails loudly and never gets overwritten', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/corrupt-test';
  const id = store.newId({ url, title: 'Corrupt Test' });
  const lessonDir = path.join(dir, id);
  await fs.mkdir(lessonDir, { recursive: true });
  const badContent = '{ "id": "broken", "doubts": [ UNTERMINATED';
  await fs.writeFile(path.join(lessonDir, 'lesson.json'), badContent, 'utf8');

  await assert.rejects(() => store.findBySource(url), (e) => e instanceof LessonCorruptError && e.code === 'LESSON_CORRUPT');
  await assert.rejects(() => store.save({ v: 1, id, title: 'New', source: { url }, counter: 0, doubts: [] }), (e) => e instanceof LessonCorruptError);

  // Original corrupt file must still be untouched on disk.
  const stillThere = await fs.readFile(path.join(lessonDir, 'lesson.json'), 'utf8');
  assert.equal(stillThere, badContent);
});

test('corrupt lesson.json with valid rolling backup recovers data and keeps corrupt copy', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/backup-test';
  const id = store.newId({ url, title: 'Backup Test' });

  await store.save({
    v: 1, id, title: 'Backup Test', source: { url, title: 'Backup Test' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'First quote.' }, turns: [{ id: 't1', attempt: 1, q: 'Q1', a: 'A1', st: 'done' }] }],
  });
  // Second save creates lesson.json.bak from the first valid copy.
  await store.save({
    v: 1, id, title: 'Backup Test', source: { url, title: 'Backup Test' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'First quote.' }, turns: [{ id: 't1', attempt: 1, q: 'Q1', a: 'A1', st: 'done' }] }],
  });
  // Simulate torn/corrupt primary file + leftover .tmp from interrupted save.
  const lessonDir = path.join(dir, id);
  await fs.writeFile(path.join(lessonDir, 'lesson.json'), '{broken', 'utf8');
  await fs.writeFile(path.join(lessonDir, 'lesson.json.99999.tmp'), '{partial', 'utf8');

  const res = await store.findBySourceWithMeta(url);
  assert.equal(res.recoveredFromBackup, true);
  assert.ok(res.corruptPath);
  assert.equal(res.lesson.doubts.length, 1);
  assert.equal(res.lesson.doubts[0].turns[0].a, 'A1');
  assert.equal(await fs.readFile(res.corruptPath, 'utf8'), '{broken');
});

test('two windows saving colliding doubts concurrently preserve both changes with clean ID remap', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://example.com/two-windows';
  const id = store.newId({ url, title: 'Two Windows' });

  const base = {
    v: 1, id, title: 'Two Windows', source: { url, title: 'Two Windows' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-root', parent: null, seq: 1, anchor: { quote: 'Shared.' }, turns: [{ id: 't-root', attempt: 1, q: 'Shared?', a: 'Shared answer.', st: 'done' }] }],
  };
  await store.save(base);

  // Window A and Window B both loaded `base` and independently create a local `d2`.
  const winA = JSON.parse(JSON.stringify(base));
  winA.counter = 2;
  winA.doubts.push({ id: 'd2', uid: 'u-winA', parent: null, seq: 2, anchor: { quote: 'Quote A.' }, turns: [{ id: 't-A', attempt: 1, q: 'From A?', a: 'Answer A.', st: 'done' }] });

  const winB = JSON.parse(JSON.stringify(base));
  winB.counter = 2;
  winB.doubts.push({ id: 'd2', uid: 'u-winB', parent: null, seq: 2, anchor: { quote: 'Quote B.' }, turns: [{ id: 't-B', attempt: 1, q: 'From B?', a: 'Answer B.', st: 'done' }] });
  winB.doubts.push({ id: 'd3', uid: 'u-winB-child', parent: 'd2', seq: 1, anchor: { quote: 'Child of B.' }, turns: [{ id: 't-Bc', attempt: 1, q: 'Nested B?', a: 'Nested answer B.', st: 'done' }] });
  winB.counter = 3;

  const [resA, resB] = await Promise.all([
    store.saveWithResult(winA),
    store.saveWithResult(winB),
  ]);

  const final = await store.load(id);
  const uids = new Set(final.doubts.map((d) => d.uid));
  assert.deepEqual(uids, new Set(['u-root', 'u-winA', 'u-winB', 'u-winB-child']));
  // Every doubt has a distinct id.
  assert.equal(new Set(final.doubts.map((d) => d.id)).size, 4);
  // Child of B still points to B's (possibly remapped) id!
  const bParent = final.doubts.find((d) => d.uid === 'u-winB');
  const bChild = final.doubts.find((d) => d.uid === 'u-winB-child');
  assert.equal(bChild.parent, bParent.id);
  // At least one of the saves returned a non-empty idRemap for the collision.
  assert.ok(Object.keys(resA.idRemap).length > 0 || Object.keys(resB.idRemap).length > 0);
});

test('regenerated or changed page text keeps earlier doubts attached to their immutable snapshot', async () => {
  const dir = await makeTempDir();
  const store = createStore(dir);
  const url = 'https://chatgpt.com/c/demo-regen';
  const id = store.newId({ url, title: 'ChatGPT Demo' });

  const textV1 = 'Assistant v1: Hash tables use chaining to handle collisions.';
  const textV2 = 'Assistant v2 (regenerated): Open addressing probes neighboring slots directly.';

  const lesson = {
    v: 1, id, title: 'ChatGPT Demo', source: { url, title: 'ChatGPT Demo' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u-d1', parent: null, seq: 1, anchor: { quote: 'Hash tables use chaining to handle collisions.' }, turns: [{ id: 't1', attempt: 1, q: 'Why?', a: 'Because lists grow.', st: 'done' }] }],
  };
  const r1 = await store.saveWithResult(lesson, textV1, { forDoubtUid: 'u-d1' });
  const snap1 = r1.lesson.doubts[0].snapshotFile;
  assert.ok(snap1 && snap1.startsWith('snapshots/snap-'));

  // Recapture regenerated page for d2.
  const next = JSON.parse(JSON.stringify(r1.lesson));
  next.counter = 2;
  next.doubts.push({ id: 'd2', uid: 'u-d2', parent: null, seq: 2, anchor: { quote: 'Open addressing probes neighboring slots directly.' }, turns: [{ id: 't2', attempt: 1, q: 'How?', a: 'Linear probing.', st: 'done' }] });
  const r2 = await store.saveWithResult(next, textV2, { forDoubtUid: 'u-d2' });

  const loaded = await store.load(id);
  const d1 = loaded.doubts.find((d) => d.uid === 'u-d1');
  const d2 = loaded.doubts.find((d) => d.uid === 'u-d2');
  assert.equal(d1.snapshotFile, snap1);
  assert.notEqual(d2.snapshotFile, snap1);
  assert.equal(loaded.snapshots.length, 2);

  // Original source.txt and snap1 file are both untouched and hold v1!
  assert.equal(await fs.readFile(path.join(dir, id, 'source.txt'), 'utf8'), textV1);
  assert.equal(await fs.readFile(path.join(dir, id, d1.snapshotFile), 'utf8'), textV1);
  assert.equal(await fs.readFile(path.join(dir, id, d2.snapshotFile), 'utf8'), textV2);

  // Prompt for d1 points to d1's snapshot (v1), not v2!
  const prompt = buildFirstMessage({ source: loaded.source, anchor: d1.anchor, question: 'Follow-up', snapshotFile: d1.snapshotFile });
  assert.ok(prompt.includes(`Saved snapshot: ${d1.snapshotFile}`));
});

// =========================================================================
// 3. Helper + fake-claude integration: >1 MB chunking, turn isolation,
//    busy double-submit protection, panel close & crash recovery, permissions,
//    and two concurrent helper processes
// =========================================================================
test('Lessons larger than Chrome 1 MB native message limit save and reopen intact via chunking', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/huge-lesson';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Huge Lesson' } });
    // Build a Lesson > 1.5 MB of UTF-8 text (well over Chrome's 1,048,576 byte reply cap).
    const bigAnswer = 'Explanation with unicode — café — ' + 'x'.repeat(250_000);
    const doubts = Array.from({ length: 7 }, (_, i) => ({
      id: `d${i + 1}`,
      uid: `u-${i + 1}`,
      parent: null,
      seq: i + 1,
      anchor: { quote: `Passage number ${i + 1}.` },
      turns: [{ id: `t-${i + 1}`, attempt: 1, q: `Question ${i + 1}?`, a: bigAnswer, st: 'done' }],
    }));
    const lesson = { v: 1, id, title: 'Huge Lesson', source: { url, title: 'Huge Lesson' }, counter: 7, doubts };
    assert.ok(Buffer.byteLength(JSON.stringify(lesson), 'utf8') > 1_500_000);

    const saved = await helper.call('lesson.save', { lesson });
    assert.equal(saved.id, id);

    const found = await helper.call('lesson.find', { url });
    assert.equal(found.lesson.id, id);
    assert.equal(found.lesson.doubts.length, 7);
    assert.equal(found.lesson.doubts[6].turns[0].a, bigAnswer);

    // Every individual native frame sent by the helper stayed below Chrome's 1 MB ceiling.
    const st = helper.stats();
    assert.ok(st.maxFrameBytes < NATIVE_MAX_BYTES, `maxFrameBytes=${st.maxFrameBytes}`);
    assert.ok(st.frameCount > 6, `expected multiple chunk frames, got ${st.frameCount}`);
  } finally {
    await helper.closeGracefully();
  }
});

test('double-ask during streaming leaves original turn intact and routes turnId strictly', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/turn-iso';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Turn Iso' } });
    const lesson = {
      v: 1, id, title: 'Turn Iso', source: { url, title: 'Turn Iso' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'A sentence.' }, turns: [{ id: 't1', attempt: 1, q: 'First [SLOW:80]', a: '', st: 'pending' }] }],
    };
    await helper.call('lesson.save', { lesson });

    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: 'First [SLOW:80]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'haiku', effort: '',
    });
    await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'start' && m.turnId === 't1');

    // Attempt a duplicate ask on the same busy doubt with a different turnId 't2'.
    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't2', attempt: 1,
      question: 'Hijack attempt', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'haiku', effort: '',
    });

    const err2 = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'error' && m.turnId === 't2');
    assert.equal(err2.busy, true);

    // Original turn t1 must finish cleanly without error!
    const done1 = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    assert.ok(done1.text.includes('regarding "First"'));
  } finally {
    await helper.closeGracefully();
  }
});

test('closing panel mid-stream and hard helper crash both leave unfinished turns recoverable on reopen', async () => {
  // Case A: Graceful panel close (stdin closes mid-stream) preserves partial text as 'interrupted'.
  const tmpA = await makeTempDir();
  const h1 = await startHelper(tmpA);
  const urlA = 'https://example.com/close-mid-stream';
  const { id: idA } = await h1.call('lesson.newId', { source: { url: urlA, title: 'Close Mid' } });
  const lessonA = {
    v: 1, id: idA, title: 'Close Mid', source: { url: urlA, title: 'Close Mid' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Mid stream.' }, turns: [{ id: 't1', attempt: 1, q: 'Long question [SLOW:400]', a: '', st: 'pending' }] }],
  };
  await h1.call('lesson.save', { lesson: lessonA });
  h1.post('ask', {
    lessonId: idA, doubtId: 'd1', turnId: 't1', attempt: 1,
    question: 'Long question [SLOW:400]', source: lessonA.source, anchor: lessonA.doubts[0].anchor, history: [], model: 'haiku', effort: '',
  });
  await h1.waitEvent((m) => m.type === 'ev' && m.ev === 'text' && m.turnId === 't1');
  // Close the panel port immediately before the 2nd & 3rd chunks finish!
  await h1.closeGracefully();

  // Reopen with a brand-new helper process.
  const h2 = await startHelper(tmpA);
  try {
    const reopened = await h2.call('lesson.find', { url: urlA });
    const t = reopened.lesson.doubts[0].turns[0];
    assert.equal(t.st, 'interrupted');
    assert.ok(t.a.includes('Fake answer'), `expected preserved partial text, got: ${t.a}`);
    assert.ok(t.err && t.err.includes('Interrupted'));
  } finally {
    await h2.closeGracefully();
  }

  // Case B: Hard helper crash (SIGKILL) leaving turn as 'pending' on disk is reconciled on reopen.
  const tmpB = await makeTempDir();
  const h3 = await startHelper(tmpB);
  const urlB = 'https://example.com/crash-mid-stream';
  const { id: idB } = await h3.call('lesson.newId', { source: { url: urlB, title: 'Crash Mid' } });
  const lessonB = {
    v: 1, id: idB, title: 'Crash Mid', source: { url: urlB, title: 'Crash Mid' }, counter: 1,
    doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Crash.' }, turns: [{ id: 't1', attempt: 1, q: 'Will crash [SLOW:800]', a: '', st: 'pending' }] }],
  };
  await h3.call('lesson.save', { lesson: lessonB });
  h3.post('ask', {
    lessonId: idB, doubtId: 'd1', turnId: 't1', attempt: 1,
    question: 'Will crash [SLOW:800]', source: lessonB.source, anchor: lessonB.doubts[0].anchor, history: [], model: 'haiku', effort: '',
  });
  await h3.waitEvent((m) => m.type === 'ev' && m.ev === 'start' && m.turnId === 't1');
  await h3.killHard();

  const h4 = await startHelper(tmpB);
  try {
    const reopened = await h4.call('lesson.find', { url: urlB });
    const t = reopened.lesson.doubts[0].turns[0];
    assert.equal(t.st, 'interrupted');
    assert.ok(t.err && t.err.includes('Interrupted'));
  } finally {
    await h4.closeGracefully();
  }
});

test('two separate helper processes (simulating two Chrome windows) preserve both doubts and answers', async () => {
  const tmpDir = await makeTempDir();
  const h1 = await startHelper(tmpDir);
  const h2 = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/multi-proc';
    const { id } = await h1.call('lesson.newId', { source: { url, title: 'Multi Proc' } });
    const makeSingleDoubt = (uid, quote, q, tid) => ({
      v: 1, id, title: 'Multi Proc', source: { url, title: 'Multi Proc' }, counter: 1,
      doubts: [{ id: 'd1', uid, parent: null, seq: 1, anchor: { quote }, turns: [{ id: tid, attempt: 1, q, a: '', st: 'pending' }] }],
    });

    // Both windows simultaneously save their first doubt on the same new Lesson.
    const [s1, s2] = await Promise.all([
      h1.call('lesson.save', { lesson: makeSingleDoubt('u-w1', 'Win 1 quote.', 'Win 1 question', 't-w1'), forDoubtUid: 'u-w1', sourceText: 'Page v1' }),
      h2.call('lesson.save', { lesson: makeSingleDoubt('u-w2', 'Win 2 quote.', 'Win 2 question', 't-w2'), forDoubtUid: 'u-w2', sourceText: 'Page v1' }),
    ]);

    const d1Id = s1.lesson.doubts.find((d) => d.uid === 'u-w1').id;
    const d2Id = s2.lesson.doubts.find((d) => d.uid === 'u-w2').id;
    assert.notEqual(d1Id, d2Id, 'Colliding local d1 IDs must be remapped to distinct IDs');

    // Both helpers run their tutor turns concurrently and save final answers.
    h1.post('ask', { lessonId: id, doubtId: d1Id, turnId: 't-w1', attempt: 1, question: 'Win 1 question', source: { url, title: 'Multi Proc' }, anchor: { quote: 'Win 1 quote.' }, history: [], model: 'haiku', effort: '' });
    h2.post('ask', { lessonId: id, doubtId: d2Id, turnId: 't-w2', attempt: 1, question: 'Win 2 question', source: { url, title: 'Multi Proc' }, anchor: { quote: 'Win 2 quote.' }, history: [], model: 'haiku', effort: '' });

    const [done1, done2] = await Promise.all([
      h1.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-w1'),
      h2.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-w2'),
    ]);

    s1.lesson.doubts.find((d) => d.uid === 'u-w1').turns[0] = { id: 't-w1', attempt: 1, q: 'Win 1 question', a: done1.text, st: 'done' };
    s2.lesson.doubts.find((d) => d.uid === 'u-w2').turns[0] = { id: 't-w2', attempt: 1, q: 'Win 2 question', a: done2.text, st: 'done' };
    await Promise.all([
      h1.call('lesson.save', { lesson: s1.lesson }),
      h2.call('lesson.save', { lesson: s2.lesson }),
    ]);

    const final = await h1.call('lesson.find', { url });
    assert.equal(final.lesson.doubts.length, 2);
    const out1 = final.lesson.doubts.find((d) => d.uid === 'u-w1');
    const out2 = final.lesson.doubts.find((d) => d.uid === 'u-w2');
    assert.equal(out1.turns[0].st, 'done');
    assert.ok(out1.turns[0].a.includes('Win 1 question'));
    assert.equal(out2.turns[0].st, 'done');
    assert.ok(out2.turns[0].a.includes('Win 2 question'));
  } finally {
    await h1.closeGracefully();
    await h2.closeGracefully();
  }
});

test('permission approval routes strictly by lessonId/doubtId/turnId and completes turn', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/perm-test';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Perm Test' } });
    const lesson = {
      v: 1, id, title: 'Perm Test', source: { url, title: 'Perm Test' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Check link.' }, turns: [{ id: 't1', attempt: 1, q: '[PERM:https://example.com/doc]', a: '', st: 'pending' }] }],
    };
    await helper.call('lesson.save', { lesson });

    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: '[PERM:https://example.com/doc]', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [], model: 'haiku', effort: '',
    });

    const perm = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'permission');
    assert.equal(perm.lessonId, id);
    assert.equal(perm.doubtId, 'd1');
    assert.equal(perm.turnId, 't1');
    assert.equal(perm.input.url, 'https://example.com/doc');

    // A mismatched turnId reply must be ignored.
    helper.post('permission.reply', { lessonId: id, doubtId: 'd1', turnId: 'wrong-turn', requestId: perm.requestId, allow: true });
    // Real reply (deny) resolves it cleanly.
    helper.post('permission.reply', { lessonId: id, doubtId: 'd1', turnId: 't1', requestId: perm.requestId, allow: false });
    const done = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    assert.ok(done.text.includes('Denied fetch of https://example.com/doc'));
  } finally {
    await helper.closeGracefully();
  }
});

test('fake-claude receives each doubt original immutable snapshotFile even after page recapture', async () => {
  const tmpDir = await makeTempDir();
  const helper = await startHelper(tmpDir);
  try {
    const url = 'https://example.com/regen-snap';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Regen' } });
    const s1 = await helper.call('lesson.save', {
      lesson: {
        v: 1, id, title: 'Regen', source: { url, title: 'Regen' }, counter: 1,
        doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Old answer sentence.' }, turns: [{ id: 't1', attempt: 1, q: '[ECHO_PROMPT]', a: '', st: 'pending' }] }],
      },
      sourceText: 'Original captured page v1',
      forDoubtUid: 'u1',
    });
    const d1Snap = s1.lesson.doubts[0].snapshotFile;

    // Now simulate a regenerated answer captured for d2.
    const next = JSON.parse(JSON.stringify(s1.lesson));
    next.counter = 2;
    next.doubts.push({ id: 'd2', uid: 'u2', parent: null, seq: 2, anchor: { quote: 'New regenerated sentence.' }, turns: [{ id: 't2', attempt: 1, q: '[ECHO_PROMPT]', a: '', st: 'pending' }] });
    const s2 = await helper.call('lesson.save', {
      lesson: next,
      sourceText: 'Regenerated page v2',
      forDoubtUid: 'u2',
    });
    const d2Snap = s2.lesson.doubts.find((d) => d.uid === 'u2').snapshotFile;
    assert.notEqual(d1Snap, d2Snap);

    // Ask d1: tutor must see d1's original snapshotFile (v1) and original passage!
    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: '[ECHO_PROMPT]', source: s2.lesson.source, snapshotFile: d1Snap,
      anchor: s2.lesson.doubts[0].anchor, history: [], model: 'haiku', effort: '',
    });
    const done1 = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    assert.ok(done1.text.includes(`Snapshot=${d1Snap}`), done1.text);
    assert.ok(done1.text.includes('Passage=Old answer sentence.'), done1.text);
  } finally {
    await helper.closeGracefully();
  }
});
