// Offline verification suite for Ticket 02:
// Cache-first Full context, append-only Doubt log, batch half-collapse,
// Takeaway parsing, warm Follow-up deltas, HTTP 400 cache-marker rebuild,
// ~/DoubtStack/preferences.md, and Context mode UI tags.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  EXT_DIR,
  FAKE_CLAUDE,
  startFixtureServer,
  loadPlaywrightCore,
  findHeadlessChromium,
  spawnHelperPort,
  waitUntil,
} from './lib.mjs';
import {
  TUTOR_PROMPT,
  CACHE_BOOKMARK,
  MAX_CACHE_LOOKBACK_BLOCKS,
  parseTakeaway,
  buildSystemPrompt,
  buildPromptPayload,
  computeCollapsedEntries,
} from '../helper/prompt.mjs';
import { createStore } from '../helper/store.mjs';
import { DEFAULT_MODEL } from '../helper/tutor-backend.mjs';

function mkTmp(prefix = 'ds-v2-t02-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createHelperClient(dataDir) {
  const port = spawnHelperPort({ dataDir, claudeBin: FAKE_CLAUDE });
  let reqSeq = 0;
  const waiters = new Map();
  const events = [];

  port.onMessage.addListener((m) => {
    if (m.req && waiters.has(m.req)) {
      const w = waiters.get(m.req);
      waiters.delete(m.req);
      if (m.type === 'error') w.reject(new Error(m.message || 'Helper error'));
      else w.resolve(m);
      return;
    }
    if (m.type === 'ev') events.push(m);
  });

  function call(type, payload = {}) {
    const req = 'r' + (++reqSeq);
    return new Promise((resolve, reject) => {
      waiters.set(req, { resolve, reject });
      port.postMessage({ type, req, ...payload });
    });
  }

  function askAndWait(askPayload, { timeoutMs = 8000 } = {}) {
    const turnId = askPayload.turnId || ('t_' + (++reqSeq));
    const collected = [];
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        port.onMessage.removeListener(onMsg);
        reject(new Error(`Timed out waiting for ask turn ${turnId}; saw: ${collected.map((e) => e.ev).join(',')}`));
      }, timeoutMs);
      function onMsg(m) {
        if (m.type !== 'ev') return;
        if (m.lessonId !== askPayload.lessonId || m.doubtId !== askPayload.doubtId) return;
        if (m.turnId && m.turnId !== turnId) return;
        collected.push(m);
        if (m.ev === 'done' || m.ev === 'error') {
          clearTimeout(timer);
          port.onMessage.removeListener(onMsg);
          resolve({ final: m, events: collected });
        }
      }
      port.onMessage.addListener(onMsg);
      port.postMessage({ type: 'ask', ...askPayload, turnId });
    });
  }

  async function close() {
    if (port.child.exitCode === null) {
      const exited = new Promise((r) => port.child.once('exit', r));
      port.disconnect();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 600))]);
    }
  }

  return { port, call, askAndWait, events, close };
}

function parseEcho(finalEv) {
  assert.equal(finalEv.ev, 'done', `Expected done event, got ${JSON.stringify(finalEv)}`);
  return JSON.parse(finalEv.text);
}

// Helper to persist a pending Turn onto a Lesson before calling ask, matching coordinator.js.
async function savePendingTurn(client, lesson, doubt, turn, sourceText = null) {
  doubt.turns.push(turn);
  const res = await client.call('lesson.save', {
    lesson,
    sourceText,
    forDoubtUid: doubt.uid,
    forDoubtId: doubt.id,
    snapshotUrl: lesson.source.url,
    snapshotTitle: lesson.source.title,
  });
  Object.assign(lesson, res.lesson);
  return lesson.doubts.find((d) => d.id === doubt.id);
}

// =====================================================================
// 1. Unit tests: Takeaway parsing, Tutor standing rules, 20-block lookback
// =====================================================================
test('1. Unit: Takeaway parsing, standing Tutor rules, and 20-block lookback cap', () => {
  // Takeaway parsing variants
  const p1 = parseTakeaway('Attention scales dot products by sqrt(d_k).\n\nTakeaway: Scaling prevents softmax gradients from vanishing.');
  assert.equal(p1.text, 'Attention scales dot products by sqrt(d_k).');
  assert.equal(p1.takeaway, 'Scaling prevents softmax gradients from vanishing.');

  const p2 = parseTakeaway('Line one.\n**Takeaway:** Keep the prefix immutable.');
  assert.equal(p2.text, 'Line one.');
  assert.equal(p2.takeaway, 'Keep the prefix immutable.');

  const p3 = parseTakeaway('Just a short answer without a takeaway line.');
  assert.equal(p3.text, 'Just a short answer without a takeaway line.');
  assert.equal(p3.takeaway, '');

  // Standing rules: third-person naming of Source author + passage terminology + Takeaway instruction
  const sys = buildSystemPrompt({ preferences: 'Prefer algebraic intuition.' });
  assert.match(sys, /third person/i);
  assert.match(sys, /the chat says/i);
  assert.match(sys, /the article/i);
  assert.match(sys, /Use "I" only for your own earlier answers/i);
  assert.match(sys, /Reuse the passage's own terminology/i);
  assert.match(sys, /brackets/i);
  assert.match(sys, /Takeaway:/);
  assert.match(sys, /Prefer algebraic intuition\./);

  // 20-block lookback limit when >20 Doubts exist in the Doubt log
  const manyDoubts = [];
  for (let i = 1; i <= 24; i++) {
    manyDoubts.push({
      id: `d${i}`,
      uid: `u${i}`,
      parent: null,
      seq: i,
      anchor: { quote: `Sentence ${i} in the article.` },
      turns: [{
        id: `t${i}`,
        logSeq: i,
        st: 'done',
        q: `Question ${i}`,
        a: `Answer ${i}.`,
        takeaway: `Takeaway ${i}.`,
        at: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`,
      }],
    });
  }
  const lesson = {
    v: 2,
    id: '2026-01-01-many',
    source: { url: 'https://example.com/many', title: 'Many Doubts' },
    doubts: manyDoubts,
  };
  const payload = buildPromptPayload({
    lesson,
    doubt: { id: 'd25', seq: 25, parent: null, anchor: { quote: 'Sentence 25.' }, turns: [] },
    sourceText: 'Full immutable Source text for all 25 doubts.',
    question: 'Question 25?',
    mode: 'full',
  });
  const markerIndices = payload.contentBlocks
    .map((b, i) => (b.cache_control ? i : -1))
    .filter((i) => i >= 0);
  assert.deepEqual(markerIndices.length, 1, 'Exactly one cache_control bookmark must be placed');
  assert.ok(
    markerIndices[0] < MAX_CACHE_LOOKBACK_BLOCKS,
    `Bookmark index ${markerIndices[0]} must be < ${MAX_CACHE_LOOKBACK_BLOCKS}`,
  );
  assert.deepEqual(payload.contentBlocks[markerIndices[0]].cache_control, CACHE_BOOKMARK);
  assert.equal(payload.contentBlocks[payload.contentBlocks.length - 1].cache_control, undefined, 'Tail block must never be cached');
});

// =====================================================================
// 2. Default Sonnet 5.5, DISABLE_COMPACT=1, stability order, single 1h bookmark,
//    append-only Doubt log (no raw tool output / thinking), and preferences.md
// =====================================================================
test('2. Helper+Backend: Sonnet 5.5 default, stability order, single 1h bookmark, append-only log, and preferences.md across Lessons', async () => {
  const dir = mkTmp();
  const client = createHelperClient(dir);
  try {
    const hello = await client.call('hello');
    assert.equal(hello.defaultModel, 'claude-sonnet-5-5');
    assert.equal(DEFAULT_MODEL, 'claude-sonnet-5-5');

    // Save preferences.md via helper
    const prefText = 'Use concrete numerical examples and concise math notation.';
    const prefSaved = await client.call('preferences.save', { content: prefText });
    assert.equal(prefSaved.content, prefText);
    assert.equal(fs.readFileSync(path.join(dir, 'preferences.md'), 'utf8'), prefText);

    const prefRead = await client.call('preferences.get');
    assert.equal(prefRead.content, prefText);

    // Create Lesson 1 with immutable Source text
    const sourceText = 'Paragraph A: Transformers use scaled dot-product attention.\n\nParagraph B: Layer normalization stabilizes residual streams.';
    const lesson1 = {
      v: 2,
      id: '2026-01-01-lesson-one',
      title: 'Attention Notes',
      source: { url: 'https://example.com/lesson-1', title: 'Attention Notes' },
      counter: 2,
      logSeqCounter: 0,
      doubts: [],
    };

    // Doubt 1 Turn 1 (empty Doubt log -> single 1h bookmark on Source block!)
    const d1 = {
      id: 'd1',
      uid: 'uid-d1',
      parent: null,
      seq: 1,
      anchor: {
        quote: 'Transformers use scaled dot-product attention.',
        paragraph: 'Paragraph A: Transformers use scaled dot-product attention.',
        after: 'Paragraph B: Layer normalization stabilizes residual streams.',
      },
      turns: [],
    };
    lesson1.doubts.push(d1);
    await savePendingTurn(client, lesson1, d1, {
      id: 't1',
      attempt: 1,
      logSeq: 1,
      mode: 'full',
      factCheckLevel: 'Notice',
      q: '[ECHO_BLOCKS] Explain scaled dot-product.',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:01Z',
    }, sourceText);

    const r1 = await client.askAndWait({
      lessonId: lesson1.id,
      doubtId: 'd1',
      turnId: 't1',
      attempt: 1,
      mode: 'full',
      factCheckLevel: 'Notice',
      question: '[ECHO_BLOCKS] Explain scaled dot-product.',
      source: lesson1.source,
      anchor: d1.anchor,
    });

    const e1 = parseEcho(r1.final);
    assert.equal(e1.model, 'claude-sonnet-5-5', 'Default model must be Sonnet 5.5');
    assert.equal(e1.env.DISABLE_COMPACT, '1', 'CLI automatic compaction must be disabled');
    assert.equal(e1.env.DISABLE_AUTOUPDATER, '1');
    assert.match(e1.systemPrompt, /third person/i);
    assert.match(e1.systemPrompt, /Use concrete numerical examples/);
    assert.match(e1.tools, /WebSearch/);
    assert.equal(e1.contentIsArray, true);
    assert.equal(e1.blockCount, 2, 'Empty Doubt log -> [Source, Tail]');
    assert.equal(e1.cacheMarkerCount, 1, 'Exactly one cache_control bookmark');
    assert.deepEqual(e1.cacheMarkers, [{ index: 0, cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    assert.ok(e1.blocks[0].text.includes(sourceText), 'Block 0 must contain whole saved Source');
    assert.ok(!e1.blocks[0].text.includes('<passage>'), 'Source block must NEVER be edited to mark the Anchor');
    assert.ok(e1.blocks[1].text.includes('<passage>\nTransformers use scaled dot-product attention.\n</passage>'));
    assert.ok(e1.blocks[1].text.includes('Fact-check level: Notice'));

    // Now test real WebSearch + Takeaway persistence, deleted/btw exclusion, and append-only creation order:
    // Ask Doubt 1b (d2) with real [WEBSEARCH:...] + [TAKEAWAY:...], then add deleted/btw doubts + Follow-up on d1 -> check Doubt 3!
    const d2 = {
      id: 'd2',
      uid: 'uid-d2',
      parent: null,
      seq: 2,
      anchor: { quote: 'Layer normalization stabilizes residual streams.' },
      turns: [],
    };
    lesson1.doubts.push(d2);
    await savePendingTurn(client, lesson1, d2, {
      id: 't2',
      attempt: 1,
      logSeq: 2,
      mode: 'full',
      q: '[WEBSEARCH:scaled dot-product attention] [TAKEAWAY:LayerNorm stabilizes per-token feature distributions.] Why layer norm?',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:02Z',
    });

    const r2 = await client.askAndWait({
      lessonId: lesson1.id,
      doubtId: 'd2',
      turnId: 't2',
      attempt: 1,
      mode: 'full',
      question: '[WEBSEARCH:scaled dot-product attention] [TAKEAWAY:LayerNorm stabilizes per-token feature distributions.] Why layer norm?',
      source: lesson1.source,
      anchor: d2.anchor,
    });
    assert.equal(r2.final.ev, 'done');
    assert.equal(r2.final.takeaway, 'WebSearch verified "scaled dot-product attention" automatically.');

    const store = createStore(dir);
    const loaded1 = await store.load(lesson1.id);
    const ld1 = loaded1.doubts.find((d) => d.id === 'd1');

    // Add a deleted doubt and a btw doubt (both MUST be excluded from the Doubt log)
    loaded1.doubts.push({
      id: 'd_del',
      uid: 'uid-del',
      parent: null,
      seq: 98,
      status: 'deleted',
      anchor: { quote: 'Deleted quote' },
      turns: [{ id: 'tdel', logSeq: 3, st: 'done', q: 'Deleted Q', a: 'DELETED_ANSWER_LEAK', at: '2026-01-01T00:00:03Z' }],
    });
    loaded1.doubts.push({
      id: 'd_btw',
      uid: 'uid-btw',
      parent: null,
      seq: 99,
      kind: 'btw',
      anchor: { quote: 'Btw quote' },
      turns: [{ id: 'tbtw', logSeq: 4, st: 'done', q: 'Btw Q', a: 'BTW_ANSWER_LEAK', at: '2026-01-01T00:00:04Z' }],
    });

    // Add a Follow-up on Doubt 1 (logSeq 5 — created AFTER Doubt 2!)
    ld1.turns.push({
      id: 't3',
      logSeq: 5,
      st: 'done',
      q: 'Why square root specifically?',
      a: 'Variance of a sum of d_k unit-variance terms grows as d_k, so std dev is sqrt(d_k).',
      takeaway: 'Dividing by sqrt(d_k) restores unit variance.',
      rawToolOutput: 'SECRET_RAW_TOOL_OUTPUT_MUST_NOT_APPEAR',
      thinking: 'SECRET_THINKING_MUST_NOT_APPEAR',
      at: '2026-01-01T00:00:05Z',
    });

    // Doubt 3 (cold ask) inspects the resulting Doubt log
    const d3 = {
      id: 'd3',
      uid: 'uid-d3',
      parent: null,
      seq: 3,
      anchor: { quote: 'Layer normalization stabilizes residual streams.' },
      turns: [],
    };
    loaded1.doubts.push(d3);
    await savePendingTurn(client, loaded1, d3, {
      id: 't4',
      attempt: 1,
      logSeq: 6,
      mode: 'full',
      factCheckLevel: 'Check closely',
      q: '[ECHO_BLOCKS] Check log order',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:06Z',
    });

    const r3 = await client.askAndWait({
      lessonId: loaded1.id,
      doubtId: 'd3',
      turnId: 't4',
      attempt: 1,
      mode: 'full',
      factCheckLevel: 'Check closely',
      question: '[ECHO_BLOCKS] Check log order',
      source: loaded1.source,
      anchor: d3.anchor,
      model: 'opus',
      effort: 'high',
    });

    const e3 = parseEcho(r3.final);
    assert.equal(e3.model, 'opus', 'Configured model tier must be passed');
    assert.equal(e3.effort, 'high', 'Configured reasoning effort must be passed');
    // Blocks: [0]=Source, [1]=Doubt 1 (logSeq 1), [2]=Doubt 2 (logSeq 2), [3]=Doubt 1 Follow-up 1 (logSeq 5) [BOOKMARK], [4]=Tail
    assert.equal(e3.blockCount, 5);
    assert.equal(e3.cacheMarkerCount, 1);
    assert.deepEqual(e3.cacheMarkers, [{ index: 3, cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    assert.equal(e3.blocks[0].text, e1.blocks[0].text, 'Source block must remain byte-for-byte identical across different Anchors');
    assert.match(e3.blocks[1].text, /^\[Doubt 1\]/);
    assert.match(e3.blocks[2].text, /^\[Doubt 2\]/);
    assert.match(e3.blocks[2].text, /Sources: WebSearch: scaled dot-product attention/);
    assert.match(e3.blocks[2].text, /Takeaway: WebSearch verified "scaled dot-product attention" automatically\./);
    assert.ok(!e3.blocks[2].text.includes('WebSearch results for'), 'Raw tool output from WebSearch must NEVER appear in Doubt log');
    assert.match(e3.blocks[3].text, /^\[Doubt 1 · Follow-up 1\]/, 'Follow-up on Doubt 1 must append AFTER Doubt 2 in creation order');
    assert.match(e3.blocks[4].text, /Fact-check level: Check closely/);

    const allText = e3.blocks.map((b) => b.text).join('\n');
    assert.ok(!allText.includes('DELETED_ANSWER_LEAK'), 'Deleted Doubt must be excluded from Doubt log');
    assert.ok(!allText.includes('BTW_ANSWER_LEAK'), 'Btw Doubt must be excluded from Doubt log');
    assert.ok(!allText.includes('SECRET_RAW_TOOL_OUTPUT'), 'Raw tool output must never enter Doubt log');
    assert.ok(!allText.includes('SECRET_THINKING'), 'Tutor thinking must never enter Doubt log');

    // Lesson 2: verify preferences.md is sent across ALL Lessons
    const lesson2 = {
      v: 2,
      id: '2026-01-01-lesson-two',
      title: 'Different Article',
      source: { url: 'https://example.com/lesson-2', title: 'Different Article' },
      counter: 1,
      logSeqCounter: 0,
      doubts: [{
        id: 'd1',
        uid: 'uid-l2-d1',
        parent: null,
        seq: 1,
        anchor: { quote: 'Another page quote.' },
        turns: [],
      }],
    };
    await savePendingTurn(client, lesson2, lesson2.doubts[0], {
      id: 'tl2',
      attempt: 1,
      logSeq: 1,
      mode: 'full',
      q: '[ECHO_BLOCKS] Second lesson check',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:01:00Z',
    }, 'Second lesson source text.');

    const rl2 = await client.askAndWait({
      lessonId: lesson2.id,
      doubtId: 'd1',
      turnId: 'tl2',
      attempt: 1,
      mode: 'full',
      question: '[ECHO_BLOCKS] Second lesson check',
      source: lesson2.source,
      anchor: lesson2.doubts[0].anchor,
    });
    const el2 = parseEcho(rl2.final);
    assert.match(el2.systemPrompt, /Use concrete numerical examples/, 'preferences.md must apply across all Lessons');
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =====================================================================
// 3. Warm Follow-up reuse with cross-Lesson deltas, settings/preferences
//    invalidation, and "Only this thread" mode filtering
// =====================================================================
test('3. Helper+Backend: warm Follow-up prepends new Doubts as deltas, invalidates on settings/preferences change, and honors Only this thread', async () => {
  const dir = mkTmp();
  const client = createHelperClient(dir);
  try {
    const lesson = {
      v: 2,
      id: '2026-01-01-warm-deltas',
      title: 'Warm Test',
      source: { url: 'https://example.com/warm', title: 'Warm Test' },
      counter: 2,
      logSeqCounter: 0,
      doubts: [],
    };
    const d1 = {
      id: 'd1',
      uid: 'u1',
      parent: null,
      seq: 1,
      anchor: { quote: 'Alpha sentence in source.' },
      turns: [],
    };
    lesson.doubts.push(d1);

    // Turn 1 on Doubt 1 (cold)
    await savePendingTurn(client, lesson, d1, {
      id: 't1',
      attempt: 1,
      logSeq: 1,
      mode: 'full',
      q: '[ECHO_BLOCKS] First question on d1',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:01Z',
    }, 'Source text for warm delta test.');

    const r1 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd1',
      turnId: 't1',
      attempt: 1,
      mode: 'full',
      question: '[ECHO_BLOCKS] First question on d1',
      source: lesson.source,
      anchor: d1.anchor,
    });
    const e1 = parseEcho(r1.final);
    assert.equal(r1.final.timing.warm, false);
    assert.equal(e1.turnCount, 1);
    assert.equal(e1.cacheMarkerCount, 1);

    // Now ask Doubt 2 elsewhere in the same Lesson (completes and saves Takeaway to disk!)
    const d2 = {
      id: 'd2',
      uid: 'u2',
      parent: null,
      seq: 2,
      anchor: { quote: 'Beta sentence in source.' },
      turns: [],
    };
    lesson.doubts.push(d2);
    await savePendingTurn(client, lesson, d2, {
      id: 't2',
      attempt: 1,
      logSeq: 2,
      mode: 'full',
      q: '[TAKEAWAY:Beta controls regularization strength.] What does beta do?',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:02Z',
    });

    const r2 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd2',
      turnId: 't2',
      attempt: 1,
      mode: 'full',
      question: '[TAKEAWAY:Beta controls regularization strength.] What does beta do?',
      source: lesson.source,
      anchor: d2.anchor,
    });
    assert.equal(r2.final.ev, 'done');
    assert.equal(r2.final.takeaway, 'Beta controls regularization strength.', 'Takeaway parsed without extra model call');

    // Verify Takeaway persisted in lesson.json on disk
    const store = createStore(dir);
    const savedAfterD2 = await store.load(lesson.id);
    const savedD2Turn = savedAfterD2.doubts.find((d) => d.id === 'd2').turns[0];
    assert.equal(savedD2Turn.takeaway, 'Beta controls regularization strength.');

    // Now send a Follow-up on Doubt 1 -> MUST reuse Doubt 1's warm process (same pid!)
    // AND prepend Doubt 2 as a delta block with ZERO new cache_control markers!
    const d1Reload = savedAfterD2.doubts.find((d) => d.id === 'd1');
    await savePendingTurn(client, savedAfterD2, d1Reload, {
      id: 't3',
      attempt: 1,
      logSeq: 3,
      mode: 'full',
      q: '[ECHO_BLOCKS] Warm follow-up on d1',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:03Z',
    });

    const r3 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd1',
      turnId: 't3',
      attempt: 1,
      mode: 'full',
      question: '[ECHO_BLOCKS] Warm follow-up on d1',
      source: lesson.source,
      anchor: d1Reload.anchor,
    });
    const e3 = parseEcho(r3.final);
    assert.equal(r3.final.timing.warm, true, 'Follow-up must reuse warm process');
    assert.equal(e3.pid, e1.pid, 'Warm Follow-up must hit exact same Claude CLI PID');
    assert.equal(e3.turnCount, 2);
    assert.equal(e3.cacheMarkerCount, 0, 'Warm Follow-up must NOT add a second cache_control marker');
    assert.equal(e3.lifetimeCacheMarkerCount, 1, 'Total lifetime caller markers on warm process stays at 1');
    assert.equal(e3.blockCount, 2, 'Warm Follow-up should send [delta Doubt 2, Follow-up tail]');
    assert.match(e3.blocks[0].text, /New doubt asked elsewhere in this Lesson/);
    assert.match(e3.blocks[0].text, /\[Doubt 2\]/);
    assert.match(e3.blocks[0].text, /Takeaway: Beta controls regularization strength\./);

    // Edit preferences.md -> next Follow-up on Doubt 1 MUST invalidate warm process & rebuild!
    await client.call('preferences.save', { content: 'Always show units.' });
    const afterPrefLesson = await store.load(lesson.id);
    const d1Pref = afterPrefLesson.doubts.find((d) => d.id === 'd1');
    await savePendingTurn(client, afterPrefLesson, d1Pref, {
      id: 't4',
      attempt: 1,
      logSeq: 4,
      mode: 'full',
      q: '[ECHO_BLOCKS] After preference edit',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:04Z',
    });

    const r4 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd1',
      turnId: 't4',
      attempt: 1,
      mode: 'full',
      question: '[ECHO_BLOCKS] After preference edit',
      source: lesson.source,
      anchor: d1Pref.anchor,
    });
    const e4 = parseEcho(r4.final);
    assert.equal(r4.final.timing.warm, false, 'Preference change must invalidate warm process');
    assert.notEqual(e4.pid, e1.pid);
    assert.equal(e4.turnCount, 1);
    assert.match(e4.systemPrompt, /Always show units\./);

    // Switch to "Only this thread" (mode: 'thread') on a fresh root Doubt 3 (and a nested Doubt 2.1):
    // Doubt 2.1's Path is ONLY [Doubt 2], so it MUST include Source + Doubt 2 and EXCLUDE unrelated Doubt 1!
    const afterT4 = await store.load(lesson.id);
    const d21 = {
      id: 'd3',
      uid: 'u3',
      parent: 'd2',
      seq: 1,
      anchor: { quote: 'Nested anchor inside Doubt 2 answer.' },
      turns: [],
    };
    afterT4.doubts.push(d21);
    await savePendingTurn(client, afterT4, d21, {
      id: 't5',
      attempt: 1,
      logSeq: 5,
      mode: 'thread',
      q: '[ECHO_BLOCKS] Only this thread question',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:05Z',
    });

    const r5 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd3',
      turnId: 't5',
      attempt: 1,
      mode: 'thread',
      question: '[ECHO_BLOCKS] Only this thread question',
      source: lesson.source,
      anchor: d21.anchor,
    });
    const e5 = parseEcho(r5.final);
    const threadAll = e5.blocks.map((b) => b.text).join('\n');
    assert.ok(threadAll.includes('Source text for warm delta test.'), 'Thread mode must include Source');
    assert.ok(threadAll.includes('[Doubt 2]'), 'Thread mode must include ancestor Doubt 2');
    assert.ok(threadAll.includes('Beta controls regularization'), 'Thread mode must include ancestor Doubt 2 takeaway');
    assert.ok(!threadAll.includes('[Doubt 1]'), 'Thread mode must EXCLUDE unrelated sibling Doubt 1');
    assert.ok(!threadAll.includes('First question on d1'), 'Thread mode must EXCLUDE unrelated sibling Doubt 1 question');
    assert.equal(e5.cacheMarkerCount, 1);
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =====================================================================
// 4. Batch half-collapse at configurable token budget:
//    oldest half collapses in one batch, subsequent Doubts keep identical
//    cacheable prefix, and current thread repeats in full if collapsed.
// =====================================================================
test('4. Helper+Backend: batch half-collapse at token budget keeps prefix stable and repeats collapsed current thread in tail', async () => {
  const dir = mkTmp();
  const client = createHelperClient(dir);
  try {
    const lesson = {
      v: 2,
      id: '2026-01-01-collapse',
      title: 'Collapse Test',
      source: { url: 'https://example.com/collapse', title: 'Collapse Test' },
      counter: 6,
      logSeqCounter: 4,
      doubts: [],
    };
    const pad = 'x'.repeat(500);
    for (let i = 1; i <= 4; i++) {
      lesson.doubts.push({
        id: `d${i}`,
        uid: `u${i}`,
        parent: null,
        seq: i,
        anchor: { quote: `Quote ${i}` },
        turns: [{
          id: `t${i}`,
          logSeq: i,
          st: 'done',
          q: `Question ${i}?`,
          a: `Detailed full answer ${i}: ${pad}`,
          takeaway: `Compact takeaway ${i}.`,
          at: `2026-01-01T00:00:0${i}Z`,
        }],
      });
    }

    // Budget sized so 4 full entries (~650 tokens) EXCEED budget, while 2 collapsed + 2 full (~380 tokens) fit under 480.
    const budget = 480;

    // Ask Doubt 5 -> triggers one-batch half-collapse of Doubts 1 & 2!
    const d5 = { id: 'd5', uid: 'u5', parent: null, seq: 5, anchor: { quote: 'Quote 5' }, turns: [] };
    lesson.doubts.push(d5);
    await savePendingTurn(client, lesson, d5, {
      id: 't5',
      attempt: 1,
      logSeq: 5,
      mode: 'full',
      q: '[ECHO_BLOCKS] Trigger batch half-collapse',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:05Z',
    }, 'Immutable Source for collapse test.');

    const r5 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd5',
      turnId: 't5',
      attempt: 1,
      mode: 'full',
      doubtLogTokenBudget: budget,
      question: '[ECHO_BLOCKS] Trigger batch half-collapse',
      source: lesson.source,
      anchor: d5.anchor,
    });
    const e5 = parseEcho(r5.final);
    // Blocks: [0]=Source, [1]=d1(collapsed), [2]=d2(collapsed), [3]=d3(full), [4]=d4(full)[bookmark], [5]=tail
    assert.equal(e5.blockCount, 6);
    assert.match(e5.blocks[1].text, /^\[Doubt 1 \(collapsed\)\]/);
    assert.match(e5.blocks[1].text, /Takeaway: Compact takeaway 1\./);
    assert.ok(!e5.blocks[1].text.includes('Detailed full answer 1'), 'Collapsed Doubt 1 must omit full answer body');
    assert.match(e5.blocks[2].text, /^\[Doubt 2 \(collapsed\)\]/);
    assert.ok(!e5.blocks[2].text.includes('Detailed full answer 2'), 'Collapsed Doubt 2 must omit full answer body');
    assert.match(e5.blocks[3].text, /^\[Doubt 3\]/);
    assert.ok(e5.blocks[3].text.includes('Detailed full answer 3'), 'Newer half Doubt 3 stays full');
    assert.match(e5.blocks[4].text, /^\[Doubt 4\]/);
    assert.ok(e5.blocks[4].text.includes('Detailed full answer 4'), 'Newer half Doubt 4 stays full');
    assert.deepEqual(e5.cacheMarkers, [{ index: 4, cache_control: { type: 'ephemeral', ttl: '1h' } }]);

    // Verify collapsedLogEntries persisted to disk
    const store = createStore(dir);
    const after5 = await store.load(lesson.id);
    assert.deepEqual(after5.collapsedLogEntries, ['d1:t1', 'd2:t2']);

    // Replace d5's saved echo JSON with a short answer (attempt 2 so merge accepts it) so Doubt 6 stays UNDER budget,
    // and verify Doubt 6 keeps an IDENTICAL cacheable prefix for blocks 0..4!
    await store.patchTurn(lesson.id, 'd5', 't5', { st: 'done', a: 'Short answer 5.', takeaway: 'Short takeaway 5.' }, 2);
    const after5Short = await store.load(lesson.id);
    const d6 = { id: 'd6', uid: 'u6', parent: null, seq: 6, anchor: { quote: 'Quote 6' }, turns: [] };
    after5Short.doubts.push(d6);
    await savePendingTurn(client, after5Short, d6, {
      id: 't6',
      attempt: 1,
      logSeq: 6,
      mode: 'full',
      q: '[ECHO_BLOCKS] Prefix stability check',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:06Z',
    });

    const r6 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd6',
      turnId: 't6',
      attempt: 1,
      mode: 'full',
      doubtLogTokenBudget: budget,
      question: '[ECHO_BLOCKS] Prefix stability check',
      source: lesson.source,
      anchor: d6.anchor,
    });
    const e6 = parseEcho(r6.final);
    for (let i = 0; i <= 4; i++) {
      assert.equal(e6.blocks[i].text, e5.blocks[i].text, `Prefix block ${i} must remain byte-for-byte identical after batch collapse`);
    }

    // Now ask a Follow-up on collapsed Doubt 1 -> current thread MUST be repeated in full in the uncached tail!
    const after6 = await store.load(lesson.id);
    const d1Reload = after6.doubts.find((d) => d.id === 'd1');
    await savePendingTurn(client, after6, d1Reload, {
      id: 't7',
      attempt: 1,
      logSeq: 7,
      mode: 'full',
      q: '[ECHO_BLOCKS] Follow-up on collapsed Doubt 1',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:07Z',
    });

    const r7 = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd1',
      turnId: 't7',
      attempt: 1,
      mode: 'full',
      doubtLogTokenBudget: budget,
      question: '[ECHO_BLOCKS] Follow-up on collapsed Doubt 1',
      source: lesson.source,
      anchor: d1Reload.anchor,
    });
    const e7 = parseEcho(r7.final);
    const tailText = e7.blocks[e7.blocks.length - 1].text;
    assert.match(e7.blocks[1].text, /^\[Doubt 1 \(collapsed\)\]/, 'Log entry stays collapsed in prefix');
    assert.match(tailText, /Current thread repeated in full/);
    assert.ok(tailText.includes('Detailed full answer 1'), 'Collapsed current thread must be repeated in full in uncached tail');
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =====================================================================
// 5. HTTP 400 cache-marker error recovery: restart & rebuild cleanly
//    without caller markers, with zero error events emitted.
// =====================================================================
test('5. Helper+Backend: cache-marker HTTP 400 triggers automatic marker-free restart and rebuild', async () => {
  const dir = mkTmp();
  const client = createHelperClient(dir);
  try {
    const lesson = {
      v: 2,
      id: '2026-01-01-cache400',
      title: 'Cache 400 Recovery',
      source: { url: 'https://example.com/cache400', title: 'Cache 400 Recovery' },
      counter: 1,
      logSeqCounter: 1,
      doubts: [{
        id: 'd1',
        uid: 'u1',
        parent: null,
        seq: 1,
        anchor: { quote: 'Marker limit quote.' },
        turns: [],
      }],
    };
    await savePendingTurn(client, lesson, lesson.doubts[0], {
      id: 't1',
      attempt: 1,
      logSeq: 1,
      mode: 'full',
      q: '[CACHE_400] [ECHO_BLOCKS] Recover cleanly without markers',
      a: '',
      st: 'pending',
      at: '2026-01-01T00:00:01Z',
    }, 'Source text for cache 400 recovery.');

    const res = await client.askAndWait({
      lessonId: lesson.id,
      doubtId: 'd1',
      turnId: 't1',
      attempt: 1,
      mode: 'full',
      question: '[CACHE_400] [ECHO_BLOCKS] Recover cleanly without markers',
      source: lesson.source,
      anchor: lesson.doubts[0].anchor,
    });

    assert.equal(res.final.ev, 'done', '400 cache-marker error must recover cleanly to done');
    assert.equal(res.events.some((e) => e.ev === 'error'), false, 'No error event should leak during automatic rebuild');
    assert.equal(res.final.timing.cacheMarkerFallback, true);
    const echo = parseEcho(res.final);
    assert.equal(echo.cacheMarkerCount, 0, 'Rebuilt prompt must carry zero caller cache_control markers');
    assert.equal(echo.lifetimeCacheMarkerCount, 0);
    assert.equal(echo.turnCount, 1, 'Rebuild must run on a freshly spawned process');
    const startEv = res.events.find((e) => e.ev === 'start');
    assert.notEqual(echo.pid, startEv.pid, 'Rebuilt process must have a new PID');
    assert.ok(echo.blocks[0].text.includes('Source text for cache 400 recovery.'), 'Rebuilt prompt must preserve full Source');
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =====================================================================
// 6. Offline Browser UI: Settings (Sonnet 5.5 default + preferences.md
//    across Lessons), "Only this thread" toggle + inheritance, and
//    rendered Mode tags + Takeaways in both Shadow DOM and side panel.
// =====================================================================
function loadNodeCoordinator() {
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    TextEncoder,
    crypto: globalThis.crypto,
    URL,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'source-url.js'), 'utf8'), sandbox, { filename: 'source-url.js' });
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'coordinator.js'), 'utf8'), sandbox, { filename: 'coordinator.js' });
  return { DSSourceUrl: sandbox.DSSourceUrl, DSCoordinator: sandbox.DSCoordinator };
}

const CONTENT_SCRIPTS = [
  'vendor/marked.min.js',
  'vendor/purify.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/styles.js', 'answer-renderer.js', 'handoff.js', 'fact-check.js', 'logical-text.js',
  'source-url.js',
  'sentence.js',
  'surface.js',
  'scroll-stability.js', 'shadow-card.js',
  'content.js',
].map((rel) => ({ rel, code: fs.readFileSync(path.join(EXT_DIR, rel), 'utf8') }));
const CONTENT_CSS = fs.readFileSync(path.join(EXT_DIR, 'content.css'), 'utf8');

async function altClickText(page, selector, substring, { inShadow = false } = {}) {
  const pt = await page.evaluate(({ sel, sub, inSh }) => {
    const findInRoot = (root) => {
      const el = root.querySelector(sel);
      if (!el) return null;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const idx = n.data.indexOf(sub);
        if (idx >= 0) {
          const r = document.createRange();
          r.setStart(n, idx);
          r.setEnd(n, idx + Math.min(sub.length, 6));
          const rect = r.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          }
        }
      }
      const b = el.getBoundingClientRect();
      return { x: b.left + Math.min(20, b.width / 2), y: b.top + Math.min(12, b.height / 2) };
    };
    if (inSh) {
      const slot = document.querySelector('doubt-stack-slot');
      return slot?.shadowRoot ? findInRoot(slot.shadowRoot) : null;
    }
    return findInRoot(document);
  }, { sel: selector, sub: substring, inSh: inShadow });
  assert.ok(pt, `Could not find "${substring}" inside ${selector}`);
  await page.keyboard.down('Alt');
  try {
    await page.mouse.click(pt.x, pt.y);
  } finally {
    await page.keyboard.up('Alt');
  }
}

test('6. Offline Browser UI: Sonnet 5.5 Settings, preferences.md across Lessons, Only this thread toggle + inheritance, Mode tags & Takeaways', async () => {
  const dataDir = mkTmp('ds-v2-t02-ui-');
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({
    executablePath: findHeadlessChromium(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 } });
  const { DSSourceUrl, DSCoordinator } = loadNodeCoordinator();
  const helperPorts = [];
  let savedSettings = null;
  let activeTabId = 1;
  const tabPages = new Map();
  const panelPages = new Set();
  const pageErrors = [];
  const PANEL_ORIGIN_URL = 'chrome-extension://hjldkmglnhlbpblgfmcfpeaebjpcdooi/panel.html';

  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    connectNative: () => {
      const port = spawnHelperPort({ dataDir });
      helperPorts.push(port);
      return port;
    },
    getLastError: () => 'Helper exited',
    isPanelSender: (sender) => !sender?.tab && typeof sender?.url === 'string' && sender.url.startsWith(PANEL_ORIGIN_URL),
    getActiveTabId: () => activeTabId,
    sendToTab: (tabId, msg) => {
      const page = tabPages.get(tabId);
      if (!page || page.isClosed()) return;
      for (const frame of page.frames()) {
        frame.evaluate((m) => { globalThis.__dsDeliver?.(m); }, msg).catch(() => {});
      }
    },
    sendToPanels: (msg) => {
      for (const p of panelPages) {
        if (!p.isClosed()) p.evaluate((m) => { globalThis.__dsDeliver?.(m); }, msg).catch(() => {});
      }
    },
    loadSettings: async () => savedSettings,
    saveSettings: async (s) => { savedSettings = { ...s }; },
  });

  try {
    await coordinator.init();
    await waitUntil(() => coordinator.state.helper?.helperVersion === 2, { label: 'helper hello' });

    // Attach page tab
    const page = await context.newPage();
    tabPages.set(1, page);
    page.on('pageerror', (e) => pageErrors.push(`[page] ${e.message}`));
    await page.exposeBinding('__dsHostSend', async (_src, msg) => {
      const topUrl = page.url();
      let topTitle = topUrl;
      try { topTitle = await page.title(); } catch {}
      return coordinator.handleMessage(msg, { tab: { id: 1, windowId: 1, url: topUrl, title: topTitle }, frameId: 0, url: topUrl });
    });

    const injectContent = async () => {
      await page.evaluate(() => {
        if (globalThis.__dsContentShim) return;
        globalThis.__dsContentShim = true;
        const listeners = [];
        globalThis.__dsDeliver = (msg) => { for (const fn of listeners) { try { fn(msg, {}, () => {}); } catch {} } };
        globalThis.chrome = {
          runtime: {
            sendMessage: (msg) => globalThis.__dsHostSend(msg),
            onMessage: { addListener: (fn) => listeners.push(fn) },
          },
        };
      });
      await page.evaluate((css) => {
        const s = new CSSStyleSheet();
        s.replaceSync(css);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
      }, CONTENT_CSS);
      for (const s of CONTENT_SCRIPTS) await page.evaluate(s.code);
    };

    // Open real panel.html
    const panel = await context.newPage();
    panelPages.add(panel);
    panel.on('pageerror', (e) => pageErrors.push(`[panel] ${e.message}`));
    await panel.exposeBinding('__dsPanelSend', async (_src, msg) => coordinator.handleMessage(msg, { url: PANEL_ORIGIN_URL }));
    await panel.exposeBinding('__dsQueryActiveTab', async () => {
      let title = page.url();
      try { title = await page.title(); } catch {}
      return [{ id: 1, windowId: 1, url: page.url(), title }];
    });
    await panel.addInitScript(() => {
      const listeners = [];
      globalThis.__dsDeliver = (msg) => { for (const fn of listeners) { try { fn(msg, {}, () => {}); } catch {} } };
      globalThis.chrome = {
        runtime: { sendMessage: (msg) => globalThis.__dsPanelSend(msg), onMessage: { addListener: (fn) => listeners.push(fn) } },
        tabs: { query: () => globalThis.__dsQueryActiveTab(), onActivated: { addListener: () => {} }, onUpdated: { addListener: () => {} } },
      };
    });

    await page.goto(`${server.baseUrl}/pages/article.html`, { waitUntil: 'load' });
    await injectContent();
    await panel.goto(`${server.baseUrl}/ext/panel.html`, { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 120));

    // 6a. Settings defaults to Sonnet 5.5 and allows editing & saving preferences.md
    await panel.click('#settings-toggle');
    const defaultModelVal = await panel.locator('#model-select').inputValue();
    assert.equal(defaultModelVal, 'claude-sonnet-5-5', 'Settings model selector must default to Sonnet 5.5');

    await panel.fill('#preferences-input', 'Explain with physical analogies.');
    await panel.click('#preferences-save');
    await waitUntil(async () => (await panel.locator('#preferences-status').textContent()).includes('Saved'), { label: 'preferences saved' });
    assert.equal(fs.readFileSync(path.join(dataDir, 'preferences.md'), 'utf8'), 'Explain with physical analogies.');
    await panel.click('#settings-toggle');

    // 6b. Inline draft defaults to Full context and allows toggling "Only this thread" before sending
    await altClickText(page, '#link-p', 'representation subspaces');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));

    const initialDraftMode = await page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot').shadowRoot;
      return {
        badge: root.querySelector('[data-mode-tag]')?.textContent?.trim(),
        checked: root.querySelector('input[data-action="toggle-mode"]')?.checked,
      };
    });
    assert.equal(initialDraftMode.badge, 'Full');
    assert.equal(initialDraftMode.checked, false);

    const clickInShadow = async (selector) => {
      const pt = await page.evaluate((sel) => {
        const el = document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, selector);
      assert.ok(pt, `Could not find ${selector} inside shadowRoot`);
      await page.mouse.click(pt.x, pt.y);
    };

    // Toggle "Only this thread" ON before sending Doubt 1 (real trusted user click)
    await clickInShadow('input[data-action="toggle-mode"]');
    await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot').shadowRoot;
      return root.querySelector('[data-mode-tag]')?.textContent?.trim() === 'This thread';
    }), { label: 'draft mode toggled to This thread' });

    await clickInShadow('textarea[data-input-key="draft"]');
    await page.keyboard.type('[TAKEAWAY:Subspaces let heads specialize.] Explain subspaces.');
    await page.keyboard.press('Enter');

    // Wait for Turn 1 to finish and verify visible Mode tag + rendered Takeaway in Shadow DOM AND side panel!
    const renderedTurn1 = await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const takeaway = root?.querySelector('[data-takeaway="1"]')?.textContent?.trim();
      const modeTag = root?.querySelector('.ds-turn [data-mode-tag]')?.textContent?.trim();
      const followCb = root?.querySelector('.ds-composer input[data-action="toggle-mode"]');
      return takeaway && modeTag && followCb ? { takeaway, modeTag, followChecked: followCb.checked } : null;
    }), { label: 'Turn 1 mode tag & takeaway rendered inline' });
    assert.equal(renderedTurn1.modeTag, 'This thread');
    assert.match(renderedTurn1.takeaway, /Subspaces let heads specialize\./);
    assert.equal(renderedTurn1.followChecked, true, 'Follow-up composer must inherit last Turn mode (This thread)');

    // Side panel also renders Mode tag & Takeaway
    const panelTurn1 = await waitUntil(async () => {
      const tag = await panel.locator('#doubts-section [data-mode-tag]').first().textContent();
      const tk = await panel.locator('#doubts-section [data-takeaway="1"]').first().textContent();
      return tag && tk ? { tag: tag.trim(), tk: tk.trim() } : null;
    }, { label: 'Turn 1 mode tag & takeaway rendered in panel' });
    assert.equal(panelTurn1.tag, 'This thread');
    assert.match(panelTurn1.tk, /Subspaces let heads specialize\./);

    // Follow-up mode can be switched back to Full before sending!
    await clickInShadow('.ds-composer input[data-action="toggle-mode"]');
    await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot').shadowRoot;
      return root.querySelector('.ds-composer input[data-action="toggle-mode"]').checked === false;
    }), { label: 'Follow-up toggled back to Full' });

    await clickInShadow('textarea[data-input-key^="followup:"]');
    await page.keyboard.type('[ECHO_BLOCKS] Follow-up in Full mode');
    await page.keyboard.press('Enter');

    const renderedTurn2 = await waitUntil(() => page.evaluate(() => {
      const root = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const turns = [...(root?.querySelectorAll('.ds-turn') || [])];
      if (turns.length < 2) return null;
      const ans = turns[1].querySelector('[data-ds-answer="1"]')?.textContent || '';
      if (!ans.includes('systemPrompt')) return null;
      return {
        tag: turns[1].querySelector('[data-mode-tag]')?.textContent?.trim(),
      };
    }), { label: 'Turn 2 completed in Full mode' });
    assert.equal(renderedTurn2.tag, 'Full');
    const lesson1Raw = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      const t = l?.doubts?.[0]?.turns?.[1];
      return t?.st === 'done' ? t : null;
    }, { label: 'Turn 2 saved on Lesson 1' });
    const echoPage1 = JSON.parse(lesson1Raw.a);
    assert.match(echoPage1.systemPrompt, /Explain with physical analogies\./);

    // Navigate to a SECOND Lesson (quirks.html) and verify preferences.md still arrives in systemPrompt!
    await page.goto(`${server.baseUrl}/pages/quirks.html`, { waitUntil: 'load' });
    await injectContent();
    await new Promise((r) => setTimeout(r, 120));

    await altClickText(page, '#visible-target', 'Repeated target');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));
    await page.keyboard.type('[ECHO_BLOCKS] Lesson 2 preference check');
    await page.keyboard.press('Enter');

    const lesson2Turn = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/quirks.html`);
      const t = l?.doubts?.[0]?.turns?.[0];
      return t?.st === 'done' ? t : null;
    }, { label: 'Lesson 2 echo answered' });
    const echoPage2 = JSON.parse(lesson2Turn.a);
    assert.match(echoPage2.systemPrompt, /Explain with physical analogies\./, 'preferences.md must apply across all Lessons in UI');
    assert.equal(echoPage2.model, 'claude-sonnet-5-5');

    assert.deepEqual(pageErrors, []);
  } finally {
    for (const p of helperPorts) {
      try { p.disconnect(); } catch {}
    }
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
