import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../helper/store.mjs';
import { EXT_DIR, spawnHelperPort, waitUntil, loadPlaywrightCore, findHeadlessChromium } from './lib.mjs';
import { partitionSource, selectSourceWindow } from '../helper/sections.mjs';

const sourceText = Array.from({ length: 20 }, (_, i) => `# Chapter ${i + 1}\n${String(i).padStart(2, '0')}-` + 'material '.repeat(1500)).join('\n\n');

test('huge snapshots have deterministic, contiguous exact-text sections; normal snapshots need no index', () => {
  assert.equal(partitionSource('small Source'), null);
  const sections = partitionSource(sourceText);
  assert.deepEqual(partitionSource(sourceText), sections);
  assert.ok(sections.length > 3);
  assert.equal(sections[0].startChar, 0);
  assert.equal(sections.at(-1).endChar, sourceText.length);
  assert.equal(sections.map((s) => sourceText.slice(s.startChar, s.endChar)).join(''), sourceText);
  for (let i = 1; i < sections.length; i++) assert.equal(sections[i].startChar, sections[i - 1].endChar);
});

test('windows contain the Source Anchor section and neighbors; nested Anchors use the root Source passage', () => {
  const sections = partitionSource(sourceText);
  const quote = '# Chapter 11';
  const offset = sourceText.indexOf(quote);
  const mid = sections.find((s) => s.startChar <= offset && s.endChar > offset);
  const prefix = sourceText.slice(offset - 80, offset);
  const root = { id: 'd1', anchor: { quote, prefix } };
  const child = { id: 'd2', parent: 'd1', anchor: { quote: '# Chapter 20' } };
  const lesson = { doubts: [root, child] };
  const window = selectSourceWindow({ sourceText, sections, lesson, doubt: child });
  assert.equal(window.activeSectionId, mid.id);
  assert.deepEqual(window.sections.map((s) => s.id), sections.slice(sections.indexOf(mid) - 1, sections.indexOf(mid) + 2).map((s) => s.id));
  assert.equal(selectSourceWindow({ sourceText, sections, anchor: { kind: 'whole-source' } }).activeSectionId, 's1');
  assert.equal(selectSourceWindow({ sourceText, sections, anchor: { quote: 'missing passage' } }).activeSectionId, 's1');
});

function helper(dataDir, extraEnv = {}, saveTurns = false) {
  const port = spawnHelperPort({ dataDir, extraEnv });
  const messages = [];
  let disconnected = false;
  port.onDisconnect.addListener(() => { disconnected = true; });
  port.onMessage.addListener((m) => messages.push(m));
  let seq = 0;
  return {
    async ask(lesson, doubt, anchor = doubt.anchor, mode = 'full') {
      const turnId = `window-${process.pid}-${++seq}`;
      if (saveTurns) await createStore(dataDir).updateLesson(lesson.id, (saved) => {
        const node = saved.doubts.find((d) => d.id === doubt.id);
        saved.logSeqCounter = (saved.logSeqCounter || 0) + 1;
        node.turns.push({ id: turnId, attempt: 1, logSeq: saved.logSeqCounter, q: '[ECHO_BLOCKS] Explain.', a: '', st: 'pending', mode });
      });
      port.postMessage({ type: 'ask', lessonId: lesson.id, doubtId: doubt.id, turnId, attempt: 1, question: '[ECHO_BLOCKS] Explain.', anchor, mode });
      await waitUntil(() => disconnected || messages.some((m) => m.turnId === turnId && ['done', 'error'].includes(m.ev)), { timeoutMs: 15_000 });
      if (disconnected) throw new Error('Helper disconnected');
      const final = messages.find((m) => m.turnId === turnId && ['done', 'error'].includes(m.ev));
      assert.equal(final.ev, 'done', JSON.stringify(final));
      return final.stopped ? { stopped: true } : JSON.parse(final.text);
    },
    stop(lessonId, doubtId) { port.postMessage({ type: 'stop', lessonId, doubtId }); },
    events: messages,
    async close() {
      if (port.child.exitCode !== null) return;
      const exited = new Promise((resolve) => port.child.once('exit', resolve));
      port.disconnect();
      await exited;
    },
  };
}

async function fixture(dir, text = sourceText) {
  const store = createStore(dir);
  const lesson = { v: 2, id: '2026-12-10-huge-source', title: 'Huge Source', source: { title: 'Huge Source', url: 'https://example.test/huge' }, doubts: [{ id: 'd1', uid: 'uid-1', seq: 1, anchor: { quote: '# Chapter 11' }, turns: [] }] };
  await store.saveWithResult(lesson, text, { forDoubtId: 'd1' });
  return { store, lesson: await store.load(lesson.id) };
}

function assertBookmark(echo) {
  assert.equal(echo.cacheMarkerCount, 1);
  assert.deepEqual(echo.cacheMarkers[0], { index: echo.blocks.length - 2, cache_control: { type: 'ephemeral', ttl: '1h' } });
  assert.ok(echo.blocks.length <= 21);
  assert.equal(echo.blocks.at(-1).cache_control, null);
}

test('helper persists one Haiku contents page per snapshot, windows exact Source text, and reloads it after restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  let client = helper(dir, { FAKE_AUXILIARY_LOG: log });
  try {
    const { store, lesson } = await fixture(dir);
    const doubt = lesson.doubts[0];
    const echo = await client.ask(lesson, doubt);
    assertBookmark(echo);
    const saved = await store.load(lesson.id);
    const index = saved.snapshots[0].sections;
    assert.equal(index.status, 'ready');
    assert.equal(typeof index.contentsPage, 'string');
    assert.ok(index.sectionsIndex.every((s) => s.summary && Number.isInteger(s.startChar)));
    const first = echo.blocks[0].text;
    assert.match(first, /<contents>/);
    assert.ok(first.includes('Active section: s12'));
    assert.ok(first.indexOf('<contents>') < first.indexOf('<source-window>'));
    assert.ok(first.includes('<section id="s11"'));
    assert.ok(first.includes('<section id="s12"'));
    assert.ok(first.includes('<section id="s13"'));
    assert.ok(first.includes(sourceText.slice(120000, 132000)), 'full anchor section text');
    assert.ok(!first.includes('00-' + 'material '.repeat(100)), 'distant Source text omitted');
    assert.ok(first.includes(doubt.snapshotFile), 'search instructions point to bound immutable snapshot');
    assert.equal(fs.readFileSync(path.join(dir, lesson.id, doubt.snapshotFile), 'utf8'), sourceText);
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].model, 'haiku');
    assert.equal(calls[0].tools, '');
    assert.equal(saved.doubts[0].turns.length, 0, 'auxiliary job never creates a Turn');
    await client.close();
    client = helper(dir, { FAKE_AUXILIARY_LOG: log });
    const reopened = await client.ask(lesson, doubt);
    assert.equal(reopened.blocks[0].text, first);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('normal snapshots keep their full text; Btw skips huge Source indexing and auxiliary calls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-small-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  const client = helper(dir, { FAKE_AUXILIARY_LOG: log });
  try {
    const text = 'Original  spacing\n\n😀 Source text\twith exact characters.';
    const { store, lesson } = await fixture(dir, text);
    const echo = await client.ask(lesson, lesson.doubts[0]);
    assert.ok(echo.blocks[0].text.endsWith(`\n\n${text}\n</source>`));
    assertBookmark(echo);
    const huge = await store.saveWithResult(lesson, sourceText);
    const hugeDoubt = { id: 'd2', uid: 'uid-2', seq: 2, anchor: {}, snapshotFile: huge.snapshot.file, turns: [] };
    huge.lesson.doubts.push(hugeDoubt);
    await store.saveWithResult(huge.lesson);
    const btw = await client.ask(huge.lesson, hugeDoubt, null, 'btw');
    assert.equal(btw.blockCount, 1);
    assert.ok(!btw.blocks[0].text.includes('<contents>'));
    assert.ok(!fs.existsSync(log));
    assert.ok((await store.load(lesson.id)).snapshots.every((s) => !s.sections));
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('concurrent native helpers share a snapshot contents job, and stale client saves preserve generated metadata', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-concurrent-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  const a = helper(dir, { FAKE_AUXILIARY_LOG: log, FAKE_AUXILIARY_DELAY_MS: '300' });
  const b = helper(dir, { FAKE_AUXILIARY_LOG: log, FAKE_AUXILIARY_DELAY_MS: '300' });
  try {
    const { store, lesson } = await fixture(dir);
    const [first, second] = await Promise.all([a.ask(lesson, lesson.doubts[0]), b.ask(lesson, lesson.doubts[0])]);
    assert.equal(first.blocks[0].text, second.blocks[0].text);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
    await store.saveWithResult(lesson);
    const reloaded = await store.load(lesson.id);
    assert.equal(reloaded.snapshots[0].sections.status, 'ready');
    assert.equal(reloaded.logSeqCounter, undefined);
    assert.equal(reloaded.doubts[0].turns.length, 0);
  } finally { await Promise.all([a.close(), b.close()]); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('section switches rebuild warm context while retaining stable contents and the Doubt log; old snapshots keep their own index', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-switch-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  const client = helper(dir, { FAKE_AUXILIARY_LOG: log }, true);
  try {
    const { store, lesson } = await fixture(dir);
    const doubt = lesson.doubts[0];
    const first = await client.ask(lesson, doubt);
    const same = await client.ask(lesson, doubt);
    assert.equal(same.pid, first.pid, 'same window reuses warm process');
    assert.equal(same.cacheMarkerCount, 0, 'warm tail adds no bookmark');
    const atStart = await client.ask(lesson, doubt, { quote: '# Chapter 1' });
    assert.notEqual(atStart.pid, first.pid, 'window change restarts the process');
    assertBookmark(atStart);
    assert.ok(atStart.blocks[0].text.includes('Active section: s1'));
    assert.ok(atStart.blocks[0].text.includes('<section id="s2"'));
    assert.ok(!atStart.blocks[0].text.includes('<section id="s3"'));
    assert.equal(first.blocks[0].text.split('Active section:')[0], atStart.blocks[0].text.split('Active section:')[0], 'contents and full-snapshot search instructions stay identical');

    const withLog = await store.load(lesson.id);
    for (let i = 2; i <= 30; i++) withLog.doubts.push({ id: `d${i}`, uid: `uid-${i}`, seq: i, anchor: { quote: '# Chapter 1' }, turns: [{ id: `t${i}`, logSeq: i, q: `Question ${i}`, a: `Answer ${i}`, takeaway: `Takeaway ${i}`, st: 'done' }] });
    await store.saveWithResult(withLog);
    const atEnd = await client.ask(lesson, doubt, { quote: '# Chapter 20' });
    assertBookmark(atEnd);
    assert.ok(atEnd.blocks[0].text.includes('Active section: s22'));
    assert.ok(atEnd.blocks[0].text.includes('<section id="s23"'));
    assert.ok(atEnd.blocks.slice(1, -1).some((b) => b.text.includes('Question 30')));
    assert.ok(!atEnd.blocks[0].text.includes('Question 30'));

    // Recapturing creates another snapshot; an older Doubt still sends the original.
    const recaptured = await store.saveWithResult(await store.load(lesson.id), sourceText.replaceAll('Chapter', 'New chapter'));
    const secondDoubt = { id: 'd31', uid: 'uid-31', seq: 31, snapshotFile: recaptured.snapshot.file, snapshotId: recaptured.snapshot.id, anchor: { quote: '# New chapter 11' }, turns: [] };
    recaptured.lesson.doubts.push(secondDoubt);
    await store.saveWithResult(recaptured.lesson);
    const newer = await client.ask(recaptured.lesson, secondDoubt);
    assert.ok(newer.blocks[0].text.includes(recaptured.snapshot.file));
    const original = await client.ask(lesson, doubt);
    assert.ok(original.blocks[0].text.includes(doubt.snapshotFile));
    assert.ok(!original.blocks[0].text.includes('# New chapter 11'));
    const saved = await store.load(lesson.id);
    assert.equal(saved.snapshots.length, 2);
    assert.ok(saved.snapshots.every((s) => s.sections.status === 'ready'));
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 2);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('invalid Haiku contents persist an explicit fallback and do not trigger repeated hidden jobs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-failure-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  let client = helper(dir, { FAKE_AUXILIARY_LOG: log, FAKE_SECTION_FAILURE: '1' });
  try {
    const { store, lesson } = await fixture(dir);
    const echo = await client.ask(lesson, lesson.doubts[0]);
    assertBookmark(echo);
    assert.ok(echo.blocks[0].text.includes('Section summaries unavailable'));
    assert.ok(echo.blocks[0].text.includes('<source-window>'));
    assert.equal((await store.load(lesson.id)).snapshots[0].sections.status, 'fallback');
    await client.close();
    client = helper(dir, { FAKE_AUXILIARY_LOG: log });
    const reopened = await client.ask(lesson, lesson.doubts[0]);
    assert.equal(reopened.blocks[0].text, echo.blocks[0].text);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a helper stopped during the one-time job leaves resumable boundaries rather than a permanent partial cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-recovery-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  let client = helper(dir, { FAKE_AUXILIARY_LOG: log, FAKE_AUXILIARY_DELAY_MS: '5000' });
  try {
    const { store, lesson } = await fixture(dir);
    const inFlight = client.ask(lesson, lesson.doubts[0]).catch(() => null);
    await waitUntil(() => fs.existsSync(log), { timeoutMs: 5000 });
    assert.equal((await store.load(lesson.id)).snapshots[0].sections.status, 'pending');
    await client.close();
    client = helper(dir, { FAKE_AUXILIARY_LOG: log });
    const recovered = await client.ask(lesson, lesson.doubts[0]);
    assertBookmark(recovered);
    assert.equal((await store.load(lesson.id)).snapshots[0].sections.status, 'ready');
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 2, 'only interrupted work is retried');
    await inFlight;
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('ordinary host capture preserves a Source above 50k tokens instead of clipping before windowing can run', async () => {
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<title>Huge host Source</title><main id="source"></main>');
    await page.evaluate((text) => {
      document.getElementById('source').textContent = text;
      globalThis.__captures = [];
      const listeners = [];
      globalThis.__deliver = (m) => listeners.forEach((fn) => fn(m, {}, () => {}));
      globalThis.chrome = { runtime: {
        sendMessage: async (m) => { if (m.type === 'cs.capture') globalThis.__captures.push(m); return { ok: true }; },
        onMessage: { addListener: (fn) => listeners.push(fn) },
      } };
    }, sourceText);
    const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
    for (const file of manifest.content_scripts[0].js) await page.evaluate(fs.readFileSync(path.join(EXT_DIR, file), 'utf8'));
    await page.evaluate(() => globalThis.__deliver({ type: 'capture-whole-source' }));
    const captured = await page.evaluate(() => globalThis.__captures[0]);
    assert.equal(captured.anchor.kind, 'whole-source');
    assert.equal(captured.pageText.length, sourceText.trim().length);
    assert.ok(captured.pageText === sourceText.trim());
    assert.ok(partitionSource(captured.pageText), 'real host capture reaches huge-Source threshold');
  } finally { await browser.close(); }
});

test('Source paragraph context disambiguates repeated quotes without changing saved-text offsets', () => {
  const text = 'Opening: repeated fact here.\n' + sourceText + '\nFinal paragraph: repeated\n  fact with different context.';
  const sections = partitionSource(text);
  const selected = selectSourceWindow({ sourceText: text, sections, anchor: { quote: 'repeated fact', paragraph: 'Final paragraph: repeated fact with different context.' } });
  assert.equal(selected.activeSectionId, sections.at(-1).id);
});


test('Stop during first contents generation prevents a delayed Tutor answer while preserving the reusable contents', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-stop-'));
  const log = path.join(dir, 'auxiliary.jsonl');
  const client = helper(dir, { FAKE_AUXILIARY_LOG: log, FAKE_AUXILIARY_DELAY_MS: '400' }, true);
  try {
    const { store, lesson } = await fixture(dir);
    const answer = client.ask(lesson, lesson.doubts[0]);
    await waitUntil(() => fs.existsSync(log));
    client.stop(lesson.id, 'd1');
    assert.equal((await answer).stopped, true);
    assert.ok(!client.events.some((e) => e.ev === 'start'), 'stopped preparation never starts the Tutor');
    const saved = await store.load(lesson.id);
    assert.equal(saved.doubts[0].turns[0].st, 'stopped');
    assert.equal(saved.snapshots[0].sections.status, 'ready');
    const next = await client.ask(lesson, lesson.doubts[0]);
    assertBookmark(next);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Source preparation failure ends the pending Turn with a correlated error and keeps helper alive', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-sections-error-'));
  const port = spawnHelperPort({ dataDir: dir });
  const events = [];
  port.onMessage.addListener(m => events.push(m));
  try {
    const { store, lesson } = await fixture(dir);
    await store.updateLesson(lesson.id, saved => saved.doubts[0].turns.push({ id: 'bad-window', attempt: 1, q: 'Explain', a: '', st: 'pending' }));
    port.postMessage({ type: 'ask', lessonId: lesson.id, doubtId: 'd1', turnId: 'bad-window', attempt: 1, question: 'Explain', snapshotFile: 'snapshots/missing.txt' });
    await waitUntil(() => events.some(m => m.ev === 'error' && m.turnId === 'bad-window'), { timeoutMs: 2000 });
    const error = events.find(m => m.ev === 'error');
    assert.equal(error.lessonId, lesson.id);
    assert.equal(error.doubtId, 'd1');
    assert.equal(error.attempt, 1);
    assert.match(error.message, /saved snapshot/);
    assert.equal((await store.load(lesson.id)).doubts[0].turns[0].st, 'error');
    assert.equal(port.child.exitCode, null);
  } finally { port.disconnect(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('auxiliary jobs accept a final result drained after the CLI exits', async () => {
  const { runAuxiliary } = await import('../helper/auxiliary.mjs');
  const result = await runAuxiliary({ claudePath: path.resolve('v2/test/fixtures/auxiliary-exit.mjs'), prompt: 'Summarize', timeoutMs: 2000 });
  assert.equal(result, 'final auxiliary result');
});
