// Offline verification suite for Ticket 03:
// Multi-Doubt tabs + "+ New doubt on this line", Held doubts + Held tray with send-time context,
// short question titles, Delete subtree + ~10s Undo toast + stable sibling numbering,
// /btw isolation / crash persistence / explicit close with zero cache invalidation / Keep promotion,
// and whole-answer / whole-Source Anchors.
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
  buildSystemPrompt,
  buildPromptPayload,
  buildWarmFollowupBlocks,
  collectExportableDoubts,
  collectDoubtLogEntries,
} from '../helper/prompt.mjs';
import { createStore, mergeLessons } from '../helper/store.mjs';

function mkTmp(prefix = 'ds-v2-t03-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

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

function parseEchoText(text) {
  assert.equal(typeof text, 'string');
  return JSON.parse(text);
}

// =====================================================================
// 1. Unit: Short titles, /btw prompt isolation, whole-Source / whole-answer
//    Anchors, export exclusion, and mergeLessons tombstone stability
// =====================================================================
test('1. Unit: short titles, /btw prompt isolation, whole-Source/whole-answer Anchors, and tombstone merge', async () => {
  const { DSCoordinator } = loadNodeCoordinator();

  // Short question titles (strips directives & /btw, caps cleanly at <= 46 chars)
  assert.equal(
    DSCoordinator.generateShortTitle('[ECHO_BLOCKS] [TAKEAWAY:foo] Why split attention heads?'),
    'Why split attention heads?',
  );
  assert.equal(
    DSCoordinator.generateShortTitle('/btw   What is 17 * 23 in mental math?'),
    'What is 17 * 23 in mental math?',
  );
  const longTitle = DSCoordinator.generateShortTitle('Can you explain step by step how the normalization factor interacts with residual variance across deep transformer layers?');
  assert.ok(longTitle.length <= 46, `Short title too long: ${longTitle.length}`);
  assert.ok(longTitle.endsWith('…'));

  // /btw prefix parsing
  assert.deepEqual({ ...DSCoordinator.parseBtwPrefix('/btw quick check') }, { isBtw: true, cleaned: 'quick check' });
  assert.deepEqual({ ...DSCoordinator.parseBtwPrefix('/BTW   spaced') }, { isBtw: true, cleaned: 'spaced' });
  assert.deepEqual({ ...DSCoordinator.parseBtwPrefix('Normal question') }, { isBtw: false, cleaned: 'Normal question' });

  // Whole-Source & whole-answer Anchor formatting via buildPromptPayload
  const wsPayload = buildPromptPayload({
    lesson: { v: 2, id: 'l-ws', source: { url: 'https://example.com/ws', title: 'WS' }, doubts: [] },
    doubt: { id: 'dws', seq: 1, parent: null, anchor: { kind: 'whole-source' }, turns: [] },
    sourceText: 'Full article body.',
    question: 'Summarize this source.',
    mode: 'full',
  });
  assert.match(wsPayload.contentBlocks[wsPayload.contentBlocks.length - 1].text, /entire Source/i);

  const waPayload = buildPromptPayload({
    lesson: { v: 2, id: 'l-wa', source: { url: 'https://example.com/wa', title: 'WA' }, doubts: [] },
    doubt: { id: 'dwa', seq: 1, parent: null, anchor: { kind: 'whole-answer', label: 'AI answer #2', quote: 'Adam tracks both moments.' }, turns: [] },
    sourceText: 'Full chat body.',
    question: 'Check this answer.',
    mode: 'full',
  });
  const waTail = waPayload.contentBlocks[waPayload.contentBlocks.length - 1].text;
  assert.match(waTail, /AI answer #2/);
  assert.match(waTail, /<answer>\nAdam tracks both moments\.\n<\/answer>/);

  // /btw prompt isolation (cold & warm)
  const lesson = {
    v: 2,
    id: '2026-01-01-unit',
    source: { url: 'https://example.com/a', title: 'Secret Source Title' },
    doubts: [
      {
        id: 'd1',
        uid: 'u1',
        parent: null,
        seq: 1,
        anchor: { kind: 'whole-source' },
        turns: [{ id: 't1', logSeq: 1, st: 'done', q: 'Secret Q1', a: 'Secret A1', at: '2026-01-01T00:00:01Z' }],
      },
      {
        id: 'd2',
        uid: 'u2',
        parent: null,
        seq: 2,
        status: 'deleted',
        anchor: { quote: 'Deleted passage' },
        turns: [{ id: 't2', logSeq: 2, st: 'done', q: 'Deleted Q', a: 'Deleted A', at: '2026-01-01T00:00:02Z' }],
      },
      {
        id: 'd2c',
        uid: 'u2c',
        parent: 'd2',
        seq: 1,
        anchor: { quote: 'Child of deleted' },
        turns: [{ id: 't2c', logSeq: 3, st: 'done', q: 'Child Q', a: 'Child A', at: '2026-01-01T00:00:03Z' }],
      },
      {
        id: 'd_held',
        uid: 'u_held',
        parent: null,
        seq: 0,
        status: 'held',
        heldQuestion: 'Held question not yet sent',
        anchor: { quote: 'Held passage' },
        turns: [],
      },
      {
        id: 'd_btw',
        uid: 'u_btw',
        parent: null,
        seq: 0,
        kind: 'btw',
        anchor: { quote: 'Side quote' },
        turns: [{ id: 't_btw', st: 'done', q: 'Side Q', a: 'Side A', at: '2026-01-01T00:00:04Z' }],
      },
    ],
  };

  const exportable = collectExportableDoubts(lesson);
  assert.deepEqual(exportable.map((d) => d.id), ['d1'], 'Only active non-deleted, non-held, non-btw doubts are exportable');

  const logEntries = collectDoubtLogEntries(lesson);
  assert.deepEqual(logEntries.map((e) => e.doubtId), ['d1'], 'Doubt log excludes deleted subtree, held, and btw');
  assert.match(logEntries[0].passage, /^Whole Source/);

  const btwPayload = buildPromptPayload({
    lesson,
    doubt: lesson.doubts[4],
    sourceText: 'TOP_SECRET_SOURCE_TEXT_MUST_NOT_LEAK',
    question: 'What is 6 * 7?',
    kind: 'btw',
    preferences: 'Be brief.',
  });
  const btwJoined = btwPayload.contentBlocks.map((b) => b.text).join('\n');
  assert.ok(!btwJoined.includes('TOP_SECRET_SOURCE_TEXT'), '/btw must not receive Source');
  assert.ok(!btwJoined.includes('Secret Q1'), '/btw must not receive Doubt log');
  assert.ok(!btwJoined.includes('Secret A1'), '/btw must not receive Doubt log answers');
  assert.equal(btwPayload.contentBlocks.some((b) => b.cache_control), false, '/btw must carry zero cache_control markers');
  const btwSys = buildSystemPrompt({ preferences: 'Be brief.' });
  assert.match(btwSys, /Be brief\./, '/btw must still receive preferences.md');
  assert.match(btwSys, /third person/i, '/btw must still receive Tutor standing rules');

  const warmBtw = buildWarmFollowupBlocks({
    lesson,
    doubt: lesson.doubts[4],
    question: 'And plus 1?',
    kind: 'btw',
  });
  const warmJoined = warmBtw.contentBlocks.map((b) => b.text).join('\n');
  assert.ok(!warmJoined.includes('Secret Q1'), 'Warm /btw must not receive Lesson delta blocks');
  assert.equal(warmBtw.contentBlocks.length, 1);

  // Store mergeLessons tombstone + stable sibling numbering + active count in store.list()
  const dir = mkTmp();
  try {
    const store = createStore(dir);
    await store.save(lesson);
    const list = await store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].doubts, 1, 'store.list() counts only active normal doubts (excludes deleted, held, btw)');

    const merged = mergeLessons(lesson, {
      ...lesson,
      doubts: [
        ...lesson.doubts.map((d) => ({ ...d })),
        {
          id: 'd_new',
          uid: 'u_new',
          parent: null,
          seq: 2, // colliding with deleted tombstone d2 (seq: 2)!
          anchor: { quote: 'Fresh quote' },
          turns: [],
        },
      ],
    });
    const dNew = merged.lesson.doubts.find((d) => d.uid === 'u_new');
    assert.equal(dNew.seq, 3, 'mergeLessons must never reuse a deleted tombstone sibling seq');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =====================================================================
// 2. Helper + Backend + Coordinator:
//    - Held doubt send-time context
//    - Delete subtree + Undo + stable sibling numbering
//    - /btw total isolation, crash persistence, explicit close with ZERO
//      Doubt-log cache invalidation, and Keep promotion to Full context
// =====================================================================
test('2. Coordinator+Helper: Held send-time context, Delete+Undo+stable numbering, /btw isolation + zero cache invalidation + Keep promotion', async () => {
  const dataDir = mkTmp('ds-v2-t03-coord-');
  const { DSSourceUrl, DSCoordinator } = loadNodeCoordinator();
  const helperPorts = [];
  const panelMsgs = [];
  const tabMsgs = [];
  let savedSettings = null;
  const PANEL_URL = 'chrome-extension://test/panel.html';
  const PAGE_URL = 'https://example.com/lifecycle';

  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    undoDurationMs: 10000,
    connectNative: () => {
      const port = spawnHelperPort({ dataDir, claudeBin: FAKE_CLAUDE });
      helperPorts.push(port);
      return port;
    },
    getLastError: () => 'Helper exited',
    isPanelSender: (sender) => !sender?.tab && sender?.url === PANEL_URL,
    getActiveTabId: () => 1,
    sendToTab: (_tabId, msg) => { tabMsgs.push(msg); },
    sendToPanels: (msg) => { panelMsgs.push(msg); },
    loadSettings: async () => savedSettings,
    saveSettings: async (s) => { savedSettings = { ...s }; },
  });

  const pageSender = { tab: { id: 1, windowId: 1, url: PAGE_URL, title: 'Lifecycle Article' }, frameId: 0, url: PAGE_URL };
  const panelSender = { url: PANEL_URL };
  const sourceText = 'Paragraph 1: Residual streams carry features across layers.\n\nParagraph 2: Attention heads write low-rank updates.';

  try {
    await coordinator.init();
    await waitUntil(() => coordinator.state.helper?.helperVersion === 2, { label: 'helper hello' });

    await coordinator.handleMessage({
      type: 'cs.ready',
      url: PAGE_URL,
      title: 'Lifecycle Article',
      pageText: sourceText,
      aiAnswers: [],
    }, pageSender);

    // ---------------------------------------------------------
    // 2A. Held doubt builds context at SEND TIME, not write time
    // ---------------------------------------------------------
    await coordinator.handleMessage({
      type: 'panel.savePreferences',
      content: 'PREF_V1_INITIAL',
    }, panelSender);

    // Create draft & Hold it while PREF_V1 is active and 0 Doubts exist
    const heldDraftRes = await coordinator.handleMessage({
      type: 'cs.capture',
      anchor: { quote: 'Attention heads write low-rank updates.', paragraph: 'Paragraph 2: Attention heads write low-rank updates.' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    assert.equal(heldDraftRes.ok, true);

    const holdRes = await coordinator.handleMessage({
      type: 'cs.holdDraft',
      question: '[ECHO_BLOCKS] Explain low-rank updates',
      mode: 'full',
    }, pageSender);
    assert.equal(holdRes.ok, true);
    const heldId = holdRes.doubtId;
    const lessonId = holdRes.lessonId;

    // Now ask Doubt 1 AND update preferences.md BEFORE sending the Held doubt!
    await coordinator.handleMessage({
      type: 'cs.capture',
      anchor: { quote: 'Residual streams carry features across layers.', paragraph: 'Paragraph 1: Residual streams carry features across layers.' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const d1Ask = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: '[ECHO_BLOCKS] [TAKEAWAY:Residual streams sum sublayer outputs.] Explain residual streams.',
      mode: 'full',
    }, pageSender);
    assert.equal(d1Ask.ok, true);

    const d1Done = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const d = l?.doubts?.find((x) => x.id === d1Ask.doubtId);
      return d?.turns?.[0]?.st === 'done' ? d : null;
    }, { label: 'Doubt 1 done' });
    const d1Echo = parseEchoText(d1Done.turns[0].a);
    assert.ok(!d1Echo.blocks.map((b) => b.text).join('\n').includes('Explain low-rank updates'), 'Held doubt must stay excluded from Doubt log while held');

    // Update preferences.md to V2 before sending the Held doubt
    await coordinator.handleMessage({
      type: 'panel.savePreferences',
      content: 'PREF_V2_AT_SEND_TIME',
    }, panelSender);

    // Send the Held doubt -> must build context at SEND TIME (includes Doubt 1 + PREF_V2!)
    const sendHeldRes = await coordinator.handleMessage({
      type: 'panel.sendHeld',
      tabId: 1,
      lessonId,
      doubtId: heldId,
    }, panelSender);
    assert.equal(sendHeldRes.ok, true);

    const heldDone = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const d = l?.doubts?.find((x) => x.id === heldId);
      return d?.turns?.[0]?.st === 'done' ? d : null;
    }, { label: 'Sent Held doubt done' });
    assert.equal(heldDone.status, 'active');
    assert.equal(heldDone.seq, 2, 'Sent Held doubt receives next permanent seq');
    const heldEcho = parseEchoText(heldDone.turns[0].a);
    assert.match(heldEcho.systemPrompt, /PREF_V2_AT_SEND_TIME/, 'Held doubt must use preferences.md as of SEND time');
    const heldJoined = heldEcho.blocks.map((b) => b.text).join('\n');
    assert.ok(heldJoined.includes('[Doubt 1]'), 'Held doubt must see Doubts asked after it was held');
    assert.ok(heldJoined.includes('Residual streams sum sublayer outputs.'), 'Held doubt must see Takeaway of intermediate Doubt');

    // ---------------------------------------------------------
    // 2B. Delete subtree + Undo + stable sibling numbering
    // ---------------------------------------------------------
    // Create nested Doubt 2.1 under Doubt 2 (heldId) and root Doubt 3
    await coordinator.handleMessage({
      type: 'cs.capture',
      parentId: heldId,
      lessonId,
      anchor: { quote: 'low-rank updates' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const nestedAsk = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: 'Child question under Doubt 2',
      mode: 'full',
    }, pageSender);
    assert.equal(nestedAsk.ok, true, `nestedAsk failed: ${JSON.stringify(nestedAsk)}`);
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const nd = l?.doubts?.find((x) => x.id === nestedAsk.doubtId);
      if (nd?.turns?.[0]?.st === 'error') throw new Error(`nestedAsk error: ${nd.turns[0].err}`);
      return nd?.turns?.[0]?.st === 'done';
    }, { label: 'Nested Doubt 2.1 done' });

    await coordinator.handleMessage({
      type: 'cs.capture',
      anchor: { quote: 'Residual streams carry features across layers.' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const d3Ask = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: 'Third root doubt',
      mode: 'full',
    }, pageSender);
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      return l?.doubts?.find((x) => x.id === d3Ask.doubtId)?.turns?.[0]?.st === 'done';
    }, { label: 'Doubt 3 done' });

    // Delete Doubt 2 -> deletes both Doubt 2 and nested Doubt 2.1, starts Undo toast
    const del1 = await coordinator.handleMessage({ type: 'cs.deleteDoubt', lessonId, doubtId: heldId }, pageSender);
    assert.equal(del1.ok, true);
    assert.equal(del1.deletedIds.length, 2);
    const payloadAfterDel = coordinator.buildTabPayload(1, { forPanel: true });
    assert.ok(payloadAfterDel.undoToast, 'Undo toast must be active');
    assert.equal(payloadAfterDel.undoToast.count, 2);
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === heldId).status, 'deleted');
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === nestedAsk.doubtId).status, 'deleted');

    // Undo restores BOTH Doubt 2 and nested Doubt 2.1
    const undoRes = await coordinator.handleMessage({ type: 'cs.undoDelete', lessonId, undoId: del1.undoId }, pageSender);
    assert.equal(undoRes.ok, true);
    assert.equal(coordinator.buildTabPayload(1, { forPanel: true }).undoToast, null);
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === heldId).status, 'active');
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === nestedAsk.doubtId).status, 'active');

    // Delete Doubt 2 again (permanently left deleted)
    const del2 = await coordinator.handleMessage({ type: 'panel.deleteDoubt', lessonId, doubtId: heldId }, panelSender);
    assert.equal(del2.ok, true);
    await coordinator.handleMessage({ type: 'panel.dismissUndo', lessonId, undoId: del2.undoId }, panelSender);

    // Doubt 3 keeps seq === 3, and a new root Doubt gets seq === 4 (never reuses 2),
    // and Doubt 4's Doubt log excludes deleted Doubt 2 & 2.1!
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === d3Ask.doubtId).seq, 3);
    await coordinator.handleMessage({
      type: 'cs.capture',
      anchor: { quote: 'Residual streams carry features across layers.' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const d4Ask = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: '[ECHO_BLOCKS] Check post-delete numbering & log',
      mode: 'full',
    }, pageSender);
    const d4Done = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const d = l?.doubts?.find((x) => x.id === d4Ask.doubtId);
      return d?.turns?.[0]?.st === 'done' ? d : null;
    }, { label: 'Doubt 4 done' });
    assert.equal(d4Done.seq, 4, 'Deleted sibling number 2 must NEVER be reused');
    const d4Echo = parseEchoText(d4Done.turns[0].a);
    const d4Joined = d4Echo.blocks.map((b) => b.text).join('\n');
    assert.ok(!d4Joined.includes('Explain low-rank updates'), 'Deleted root Doubt 2 excluded from future Doubt logs');
    assert.ok(!d4Joined.includes('Child question under Doubt 2'), 'Deleted nested Doubt 2.1 excluded from future Doubt logs');
    assert.ok(d4Joined.includes('[Doubt 3]'), 'Surviving Doubt 3 retains its original number in Doubt log');

    // ---------------------------------------------------------
    // 2C. /btw isolation, crash persistence, explicit close with ZERO
    //     Doubt-log cache invalidation, and Keep promotion
    // ---------------------------------------------------------
    const warmD4Pid = d4Echo.pid;

    // Start a /btw Doubt using "/btw " prefix
    await coordinator.handleMessage({
      type: 'cs.capture',
      anchor: { quote: 'Residual streams carry features across layers.' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const btwAsk = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: '/btw [ECHO_BLOCKS] Quick isolated side question',
      mode: 'full',
    }, pageSender);
    assert.equal(btwAsk.ok, true);
    const btwDone = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const d = l?.doubts?.find((x) => x.id === btwAsk.doubtId);
      return d?.turns?.[0]?.st === 'done' ? d : null;
    }, { label: '/btw done' });

    assert.equal(btwDone.kind, 'btw');
    assert.equal(btwDone.turns[0].mode, 'btw');
    assert.equal(btwDone.turns[0].logSeq, null, '/btw turn must not get a Doubt-log logSeq');
    const btwEcho = parseEchoText(btwDone.turns[0].a);
    assert.equal(btwEcho.cacheMarkerCount, 0, '/btw must carry zero cache_control markers');
    assert.ok(!btwEcho.tools.includes('Read'), '/btw must not have library Read tool');
    assert.ok(!btwEcho.tools.includes('Glob'), '/btw must not have library Glob tool');
    assert.ok(!btwEcho.tools.includes('Grep'), '/btw must not have library Grep tool');
    assert.ok(btwEcho.cwd.endsWith('btw-empty'), `/btw must run in isolated empty cwd, got ${btwEcho.cwd}`);
    assert.match(btwEcho.systemPrompt, /PREF_V2_AT_SEND_TIME/, '/btw must still receive preferences.md');
    const btwJoined = btwEcho.blocks.map((b) => b.text).join('\n');
    assert.ok(!btwJoined.includes('Residual streams carry features'), '/btw must NOT receive Source text');
    assert.ok(!btwJoined.includes('[Doubt 1]'), '/btw must NOT receive Doubt log');

    // Verify /btw persisted on disk (crash persistence) yet excluded from exportable doubts
    const store = createStore(dataDir);
    const onDisk = await store.load(lessonId);
    assert.ok(onDisk.doubts.some((d) => d.id === btwAsk.doubtId && d.kind === 'btw'), '/btw must persist on disk while open');
    assert.ok(!collectExportableDoubts(onDisk).some((d) => d.id === btwAsk.doubtId), '/btw excluded from exports');

    // Create a nested child under /btw -> inherits kind: 'btw'
    await coordinator.handleMessage({
      type: 'cs.capture',
      parentId: btwAsk.doubtId,
      lessonId,
      anchor: { quote: 'isolated side' },
      source: { url: PAGE_URL, title: 'Lifecycle Article' },
      pageText: sourceText,
    }, pageSender);
    const btwChildAsk = await coordinator.handleMessage({
      type: 'cs.askDraft',
      question: 'Nested side check',
    }, pageSender);
    const btwChildDone = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const d = l?.doubts?.find((x) => x.id === btwChildAsk.doubtId);
      return d?.turns?.[0]?.st === 'done' ? d : null;
    }, { label: 'Nested /btw done' });
    assert.equal(btwChildDone.kind, 'btw');

    // Explicitly close /btw -> deletes entire /btw subtree with Undo toast
    const closeBtwRes = await coordinator.handleMessage({ type: 'cs.closeBtw', lessonId, doubtId: btwAsk.doubtId }, pageSender);
    assert.equal(closeBtwRes.ok, true);
    assert.equal(closeBtwRes.deletedIds.length, 2);
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === btwAsk.doubtId).status, 'deleted');
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === btwChildAsk.doubtId).status, 'deleted');

    // Undo restores /btw subtree, then close again
    await coordinator.handleMessage({ type: 'cs.undoDelete', lessonId, undoId: closeBtwRes.undoId }, pageSender);
    assert.equal(coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === btwAsk.doubtId).status, 'active');
    await coordinator.handleMessage({ type: 'cs.closeBtw', lessonId, doubtId: btwAsk.doubtId }, pageSender);

    // CRITICAL: Ask a Follow-up on Doubt 4 -> MUST reuse EXACT SAME warm PID (zero Doubt-log cache invalidation!)
    await coordinator.handleMessage({
      type: 'cs.askFollowup',
      lessonId,
      doubtId: d4Ask.doubtId,
      question: '[ECHO_BLOCKS] Warm follow-up after /btw close',
      mode: 'full',
    }, pageSender);
    const d4Followup = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const t = l?.doubts?.find((x) => x.id === d4Ask.doubtId)?.turns?.[1];
      return t?.st === 'done' ? t : null;
    }, { label: 'Doubt 4 warm follow-up done' });
    const d4FollowEcho = parseEchoText(d4Followup.a);
    assert.equal(d4FollowEcho.pid, warmD4Pid, 'Opening and closing /btw must cause ZERO Doubt-log cache invalidation on Doubt 4');
    assert.equal(d4FollowEcho.turnCount, 2);
    assert.equal(d4FollowEcho.cacheMarkerCount, 0);

    // Start a second /btw and click Keep -> promotes into ordinary Doubt 5 appended to Doubt log,
    // and its Follow-up runs in Full context (includes Source + Doubt log + Read tool)!
    await coordinator.handleMessage({
      type: 'panel.startBtwDraft',
      tabId: 1,
      anchor: { kind: 'whole-source', label: 'Standalone /btw' },
    }, panelSender);
    const btw2Ask = await coordinator.handleMessage({
      type: 'panel.askDraft',
      tabId: 1,
      question: '[TAKEAWAY:Promoted side note is useful.] Side thought worth keeping',
      mode: 'btw',
      kind: 'btw',
    }, panelSender);
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      return l?.doubts?.find((x) => x.id === btw2Ask.doubtId)?.turns?.[0]?.st === 'done';
    }, { label: 'Second /btw done' });

    const keepRes = await coordinator.handleMessage({
      type: 'panel.keepBtw',
      tabId: 1,
      lessonId,
      doubtId: btw2Ask.doubtId,
    }, panelSender);
    assert.equal(keepRes.ok, true);
    const promoted = coordinator.cacheBySource.get(PAGE_URL).doubts.find((d) => d.id === btw2Ask.doubtId);
    assert.equal(promoted.kind, 'normal');
    assert.equal(promoted.seq, 5, 'Promoted /btw gets next permanent sibling seq (5)');
    assert.ok(Number(promoted.turns[0].logSeq) > 0, 'Promoted /btw Turn is appended to Doubt log with fresh logSeq');
    assert.ok(collectExportableDoubts(coordinator.cacheBySource.get(PAGE_URL)).some((d) => d.id === promoted.id));

    // Follow-up on promoted Doubt runs in Full context (Source + Doubt log + full tools!)
    await coordinator.handleMessage({
      type: 'panel.askFollowup',
      tabId: 1,
      lessonId,
      doubtId: promoted.id,
      question: '[ECHO_BLOCKS] Follow-up after Keep promotion',
    }, panelSender);
    const promotedTurn2 = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(PAGE_URL);
      const t = l?.doubts?.find((x) => x.id === promoted.id)?.turns?.[1];
      return t?.st === 'done' ? t : null;
    }, { label: 'Promoted /btw Follow-up done' });
    assert.equal(promotedTurn2.mode, 'full', 'Follow-ups on a promoted /btw default to Full context');
    const promEcho = parseEchoText(promotedTurn2.a);
    assert.ok(promEcho.tools.includes('Read'), 'Promoted /btw Follow-up regains full library tools');
    const promJoined = promEcho.blocks.map((b) => b.text).join('\n');
    assert.ok(promJoined.includes('Residual streams carry features across layers.'), 'Promoted /btw Follow-up sees whole Source');
    assert.ok(promJoined.includes('[Doubt 1]'), 'Promoted /btw Follow-up sees Lesson Doubt log');
    assert.ok(promJoined.includes('[Doubt 5]'), 'Promoted /btw Turn 1 is present in Doubt log under its new label');
  } finally {
    for (const p of helperPorts) {
      try {
        const exited = p.child.exitCode === null ? new Promise((r) => p.child.once('exit', r)) : Promise.resolve();
        p.disconnect();
        await Promise.race([exited, new Promise((r) => setTimeout(r, 600))]);
      } catch {}
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// =====================================================================
// 3. Offline Headless Browser UI (chrome-headless-shell):
//    Multi-Doubt tabs + "+ New doubt on this line", Held doubts tray +
//    doubtstack-held highlight, short titles, Delete + Undo toast +
//    stable numbering, /btw reload persistence + close + Keep, and
//    Whole-Source & Whole-Answer Anchors (article.html + chat.html)
// =====================================================================
test('3. Offline Browser UI: multi-Doubt tabs, Held tray, short titles, Delete+Undo, /btw lifecycle, Whole-Source & Whole-Answer Anchors', async () => {
  const dataDir = mkTmp('ds-v2-t03-ui-');
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({
    executablePath: findHeadlessChromium(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1240, height: 880 } });
  const { DSSourceUrl, DSCoordinator } = loadNodeCoordinator();
  const helperPorts = [];
  let savedSettings = null;
  const tabPages = new Map();
  const panelPages = new Set();
  const pageErrors = [];
  const PANEL_ORIGIN_URL = 'chrome-extension://hjldkmglnhlbpblgfmcfpeaebjpcdooi/panel.html';

  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    undoDurationMs: 10000,
    connectNative: () => {
      const port = spawnHelperPort({ dataDir, claudeBin: FAKE_CLAUDE });
      helperPorts.push(port);
      return port;
    },
    getLastError: () => 'Helper exited',
    isPanelSender: (sender) => !sender?.tab && typeof sender?.url === 'string' && sender.url.startsWith(PANEL_ORIGIN_URL),
    getActiveTabId: () => 1,
    sendToTab: (tabId, msg) => {
      const p = tabPages.get(tabId);
      if (!p || p.isClosed()) return;
      for (const frame of p.frames()) {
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

    const clickInShadow = async (selector, { hostTag = 'doubt-stack-slot', slotIndex = 0 } = {}) => {
      const pt = await page.evaluate(({ sel, tag, idx }) => {
        const hosts = [...document.querySelectorAll(tag)];
        const host = hosts[idx];
        const el = host?.shadowRoot?.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, { sel: selector, tag: hostTag, idx: slotIndex });
      assert.ok(pt, `Could not find ${selector} inside ${hostTag}[${slotIndex}]`);
      await page.mouse.click(pt.x, pt.y);
    };

    const altClickText = async (_p, selector, substring, { inShadow = false, shift = false } = {}) => {
      const pt = await page.evaluate(({ sel, sub, inSh }) => {
        const findInRoot = (root) => {
          const el = root.querySelector(sel);
          if (!el) return null;
          el.scrollIntoView({ block: 'center' });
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
      if (shift) await page.keyboard.down('Shift');
      try {
        await page.mouse.click(pt.x, pt.y);
      } finally {
        if (shift) await page.keyboard.up('Shift');
        await page.keyboard.up('Alt');
      }
    };

    await page.goto(`${server.baseUrl}/pages/article.html`, { waitUntil: 'load' });
    await injectContent();
    await panel.goto(`${server.baseUrl}/ext/panel.html`, { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 150));

    // ---------------------------------------------------------
    // 3A. Multi-Doubt tabs + "+ New doubt on this line" + short titles
    // ---------------------------------------------------------
    await altClickText(page, '#link-p', 'representation subspaces');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));

    await clickInShadow('textarea[data-input-key="draft"]');
    await page.keyboard.type('Why do representation subspaces help attention?');
    await page.keyboard.press('Enter');

    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return sr?.querySelector('[data-ds-answer="1"]')?.textContent?.includes('Tutor answer');
    }), { label: 'Doubt 1 answered inline' });

    // Short title displayed alongside label on card
    const d1Header = await page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot').shadowRoot;
      return {
        label: sr.querySelector('.ds-label')?.textContent?.trim(),
        title: sr.querySelector('[data-doubt-title="1"]')?.textContent?.trim(),
        newBtn: sr.querySelector('[data-action="new-doubt-on-line"]')?.textContent?.trim(),
      };
    });
    assert.equal(d1Header.label, 'Doubt 1');
    assert.match(d1Header.title, /Why do representation subspaces/);
    assert.equal(d1Header.newBtn, '+ New doubt on this line');

    // Click "+ New doubt on this line" WITHOUT re-selecting text -> ask Doubt 2
    await clickInShadow('[data-action="new-doubt-on-line"]');
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]')), {
      label: 'second draft on same line opened',
    });

    await clickInShadow('textarea[data-input-key="draft"]');
    await page.keyboard.type('How many heads are typical in practice?');
    await page.keyboard.press('Enter');

    // Wait for single tabbed slot with 2 tabs & count indicator
    const tabbedInfo = await waitUntil(() => page.evaluate(() => {
      const slots = document.querySelectorAll('doubt-stack-slot');
      if (slots.length !== 1) return null;
      const sr = slots[0].shadowRoot;
      const tabs = [...sr.querySelectorAll('button.ds-tab[role="tab"]')];
      if (tabs.length !== 2) return null;
      const ans = sr.querySelector('[data-ds-answer="1"]')?.textContent || '';
      if (!ans.includes('How many heads are typical')) return null;
      return {
        slotCount: slots.length,
        countText: sr.querySelector('[data-tab-count]')?.textContent?.trim(),
        tabs: tabs.map((t) => ({
          id: t.dataset.tabDoubtId,
          active: t.getAttribute('aria-selected') === 'true',
          label: t.querySelector('.ds-tab-label')?.textContent?.trim(),
          title: t.querySelector('[data-doubt-title="1"]')?.textContent?.trim(),
        })),
      };
    }), { label: 'two-Doubt tabbed slot rendered' });

    assert.equal(tabbedInfo.slotCount, 1, 'Multiple Doubts on same passage share ONE tabbed slot');
    assert.equal(tabbedInfo.countText, '2 doubts');
    assert.equal(tabbedInfo.tabs[0].label, '1');
    assert.match(tabbedInfo.tabs[0].title, /Why do representation subspaces/);
    assert.equal(tabbedInfo.tabs[1].label, '2');
    assert.match(tabbedInfo.tabs[1].title, /How many heads are typical/);
    assert.equal(tabbedInfo.tabs[1].active, true);

    // Switch back to Tab 1 via trusted click
    await clickInShadow(`button.ds-tab[data-tab-doubt-id="${tabbedInfo.tabs[0].id}"]`);
    await waitUntil(() => page.evaluate((id) => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const t = sr?.querySelector(`button.ds-tab[data-tab-doubt-id="${id}"]`);
      return t?.getAttribute('aria-selected') === 'true';
    }, tabbedInfo.tabs[0].id), { label: 'switched to tab 1' });

    // Fold and verify folded chip shows short title + count, then tap highlight to reopen
    await clickInShadow('[data-action="toggle-fold"]');
    const foldedText = await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      const bar = sr?.querySelector('.ds-folded-bar');
      if (!bar) return null;
      return `${sr.querySelector('.ds-tab-strip')?.textContent || ''} ${sr.querySelector('.ds-head')?.textContent || ''} ${bar.textContent || ''}`.trim();
    }), { label: 'folded multi-doubt chip' });
    assert.match(foldedText, /Doubt 1/);
    assert.match(foldedText, /2 doubts/);
    assert.match(foldedText, /Why do representation subspaces/);

    // Tap the highlight on the page to reopen the tabbed slot
    const hlPt = await page.evaluate(() => {
      const el = document.querySelector('#link-p');
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const idx = n.data.indexOf('representation');
        if (idx >= 0) {
          const r = document.createRange();
          r.setStart(n, idx);
          r.setEnd(n, idx + 6);
          const b = r.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        }
      }
      return null;
    });
    await page.mouse.click(hlPt.x, hlPt.y);
    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return sr?.querySelectorAll('button.ds-tab[role="tab"]').length === 2 && !!sr.querySelector('.ds-body');
    }), { label: 'tapping highlight reopens tabbed slot' });

    // ---------------------------------------------------------
    // 3B. Held doubts: Hold, doubtstack-held highlight, Held tray
    //     (Edit, Send with send-time context, Drop, Send All)
    // ---------------------------------------------------------
    await altClickText(page, '#abbrev-p', 'layer normalization');
    await waitUntil(() => page.evaluate(() => {
      return [...document.querySelectorAll('doubt-stack-slot')].some((h) => h.shadowRoot?.querySelector('textarea[data-input-key="draft"]'));
    }), { label: 'draft opened on #abbrev-p' });

    const draftSlotIdx = await page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].findIndex((h) => h.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));
    await clickInShadow('textarea[data-input-key="draft"]', { slotIndex: draftSlotIdx });
    await page.keyboard.type('Initial held draft text');
    await clickInShadow('[data-action="hold-draft"]', { slotIndex: draftSlotIdx });

    // Verify distinct doubtstack-held highlight exists and Held tray appears in panel
    const heldState = await waitUntil(async () => {
      const hlCount = await page.evaluate(() => globalThis.CSS?.highlights?.get('doubtstack-held')?.size || 0);
      const trayVisible = await panel.locator('#held-tray:not([hidden])').count();
      return hlCount === 1 && trayVisible === 1 ? { hlCount, trayVisible } : null;
    }, { label: 'held highlight and panel Held tray visible' });
    assert.equal(heldState.hlCount, 1);

    // Edit the Held doubt in the panel tray
    await panel.click('#held-tray [data-action="edit-held"]');
    await panel.fill('#held-tray textarea[data-edit-held-id]', '[ECHO_BLOCKS] Edited held question');
    await panel.click('#held-tray [data-action="save-held-edit"]');
    await waitUntil(async () => (await panel.locator('#held-tray .held-item-question').first().textContent()).includes('Edited held question'), {
      label: 'held edit saved',
    });

    // Change preferences.md before sending Held doubt to verify send-time context in browser
    await panel.click('#settings-toggle');
    await panel.fill('#preferences-input', 'BROWSER_SEND_TIME_PREF');
    await panel.click('#preferences-save');
    await waitUntil(async () => (await panel.locator('#preferences-status').textContent()).includes('Saved'));
    await panel.click('#settings-toggle');

    // Send Held doubt from tray -> must include Doubt 1, Doubt 2, and BROWSER_SEND_TIME_PREF
    await panel.click('#held-tray [data-action="send-held"]');
    const sentHeld = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      const d = l?.doubts?.find((x) => x.seq === 3 && x.status === 'active' && x.turns?.[0]?.st === 'done');
      return d || null;
    }, { label: 'sent Held doubt completed as Doubt 3' });
    const sentHeldEcho = parseEchoText(sentHeld.turns[0].a);
    assert.match(sentHeldEcho.systemPrompt, /BROWSER_SEND_TIME_PREF/);
    assert.ok(sentHeldEcho.blocks.map((b) => b.text).join('\n').includes('[Doubt 2]'));

    // Hold two more doubts -> Drop one -> Send All remaining
    for (const q of ['Hold to drop', 'Hold to send all']) {
      await altClickText(page, '#abbrev-p', 'positional offsets');
      await waitUntil(() => page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].some((h) => h.shadowRoot?.querySelector('textarea[data-input-key="draft"]'))));
      const idx = await page.evaluate(() => [...document.querySelectorAll('doubt-stack-slot')].findIndex((h) => h.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));
      await clickInShadow('textarea[data-input-key="draft"]', { slotIndex: idx });
      await page.keyboard.type(q);
      await clickInShadow('[data-action="hold-draft"]', { slotIndex: idx });
      await new Promise((r) => setTimeout(r, 80));
    }
    await waitUntil(async () => (await panel.locator('#held-tray .held-item').count()) === 2, { label: '2 held items in tray' });

    // Drop the first held item
    await panel.locator('#held-tray [data-action="drop-held"]').first().click();
    await waitUntil(async () => (await panel.locator('#held-tray .held-item').count()) === 1, { label: '1 held item after drop' });

    // Send All remaining
    await panel.click('#held-tray [data-action="send-all-held"]');
    await waitUntil(async () => (await panel.locator('#held-tray:not([hidden])').count()) === 0, { label: 'held tray empty after Send All' });
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      return l?.doubts?.some((x) => x.seq === 4 && x.turns?.[0]?.st === 'done');
    }, { label: 'Send All doubt completed as Doubt 4' });

    // ---------------------------------------------------------
    // 3C. Delete subtree + inline & panel Undo toast + stable numbering
    // ---------------------------------------------------------
    // Create nested Doubt 1.1 inside Doubt 1's Shadow DOM answer
    await altClickText(page, '[data-ds-answer="1"]', 'second sentence', { inShadow: true });
    await waitUntil(() => page.evaluate(() => !!document.querySelector('doubt-stack-slot')?.shadowRoot?.querySelector('textarea[data-input-key="draft"]')));
    await clickInShadow('textarea[data-input-key="draft"]');
    await page.keyboard.type('Nested doubt inside Doubt 1');
    await page.keyboard.press('Enter');
    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return sr?.querySelector('.ds-nested [data-ds-answer="1"]')?.textContent?.includes('Tutor answer');
    }), { label: 'Nested Doubt 1.1 rendered' });

    // Delete Doubt 1 from the inline Shadow DOM card
    await clickInShadow('[data-action="delete-doubt"]');

    // Both inline Shadow DOM toast and panel toast appear!
    await waitUntil(async () => {
      const inlineToast = await page.evaluate(() => !!document.querySelector('doubt-stack-toast')?.shadowRoot?.querySelector('[data-undo-toast="1"]'));
      const panelToast = await panel.locator('#undo-toast:not([hidden])').count();
      return inlineToast && panelToast === 1;
    }, { label: 'Undo toast visible in inline Shadow DOM and panel' });

    // Click Undo inside inline Shadow DOM toast -> Doubt 1 & nested Doubt 1.1 restored!
    await clickInShadow('button[data-action="undo-delete"]', { hostTag: 'doubt-stack-toast', slotIndex: 0 });
    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return sr?.querySelector('.ds-nested')?.textContent?.includes('Doubt 1.1');
    }), { label: 'Undo restored Doubt 1 and nested Doubt 1.1' });

    // Delete Doubt 1 again -> Doubt 2 stays Doubt 2 (no renumbering!)
    await clickInShadow('[data-action="delete-doubt"]');
    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return sr?.querySelector('.ds-label')?.textContent?.trim() === 'Doubt 2';
    }), { label: 'Doubt 2 keeps its original number after Doubt 1 deleted' });

    // ---------------------------------------------------------
    // 3D. /btw browser lifecycle: start, reload persistence, close+Undo, Keep
    // ---------------------------------------------------------
    await panel.click('#ask-btw-btn');
    await waitUntil(async () => (await panel.locator('#draft-section:not([hidden]) textarea').count()) === 1, { label: 'panel /btw draft opened' });
    await panel.fill('#draft-section textarea', 'Quick side check on matrices');
    await panel.click('#draft-section button.btn-primary');

    const btwId = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      const b = l?.doubts?.find((d) => d.kind === 'btw' && d.status !== 'deleted' && d.turns?.[0]?.st === 'done');
      return b?.id || null;
    }, { label: '/btw completed in browser' });

    // Reload page -> /btw MUST remain open (crash/navigation persistence)
    await page.reload({ waitUntil: 'load' });
    await injectContent();
    await new Promise((r) => setTimeout(r, 150));
    const btwStillOpen = await panel.locator(`.card[data-doubt-id="${btwId}"][data-doubt-kind="btw"]`).count();
    assert.equal(btwStillOpen, 1, '/btw must stay open across reload/crash');

    // Explicit close ("Got it") deletes /btw with Undo toast, Undo restores it
    await panel.locator(`.card[data-doubt-id="${btwId}"] [data-action="close-btw"]`).first().click();
    await waitUntil(async () => (await panel.locator(`.card[data-doubt-id="${btwId}"]`).count()) === 0, { label: '/btw deleted on explicit close' });
    await panel.click('#undo-toast [data-action="undo-delete"]');
    await waitUntil(async () => (await panel.locator(`.card[data-doubt-id="${btwId}"]`).count()) === 1, { label: '/btw restored on Undo' });

    // Click Keep -> promotes to ordinary Doubt 5 (not reusing deleted 1!)
    await panel.click(`.card[data-doubt-id="${btwId}"] [data-action="keep-btw"]`);
    await waitUntil(async () => {
      const card = panel.locator(`.card[data-doubt-id="${btwId}"]`);
      const kind = await card.getAttribute('data-doubt-kind');
      const label = await card.locator('.card-label').textContent();
      return kind === 'normal' && label?.trim() === 'Doubt 5';
    }, { label: '/btw promoted to ordinary Doubt 5' });

    // ---------------------------------------------------------
    // 3E. Whole-Source Anchor & Whole-Answer Anchor (Tutor answer + chat.html)
    // ---------------------------------------------------------
    // Whole-Source Anchor via panel button (opens inline draft on page)
    await panel.click('#ask-whole-source-btn');
    const wsDraftSlot = await waitUntil(() => page.evaluate(() => {
      const idx = [...document.querySelectorAll('doubt-stack-slot')].findIndex((h) =>
        h.shadowRoot?.querySelector('textarea[data-input-key="draft"]') && h.shadowRoot?.querySelector('[data-anchor-kind="whole-source"]'),
      );
      return idx >= 0 ? { idx } : null;
    }), { label: 'Whole Source draft opened inline' });
    await clickInShadow('textarea[data-input-key="draft"]', { slotIndex: wsDraftSlot.idx });
    await page.keyboard.type('Summarize the thesis of this whole article');
    await page.keyboard.press('Enter');

    const wholeSourceId = await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      const d = l?.doubts?.find((x) => x.anchor?.kind === 'whole-source' && x.kind !== 'btw' && x.turns?.[0]?.st === 'done' && x.turns?.[0]?.q?.includes('Summarize'));
      return d?.id || null;
    }, { label: 'Whole-Source Doubt completed' });

    // Displayed clearly in BOTH side panel and inline Shadow DOM card
    const wsPanelCount = await panel.locator(`.card[data-doubt-id="${wholeSourceId}"] [data-anchor-kind="whole-source"]`).count();
    assert.equal(wsPanelCount, 1, 'Whole Source badge shown in side panel');
    const wsInlineCount = await waitUntil(() => page.evaluate(() => {
      return [...document.querySelectorAll('doubt-stack-slot')].filter((h) => h.shadowRoot?.querySelector('[data-anchor-kind="whole-source"]')).length;
    }), { label: 'Whole Source badge shown in inline card' });
    assert.ok(wsInlineCount >= 1);

    // Whole-answer Anchor on a Tutor answer via "Ask about this whole answer" button in panel
    await panel.locator(`.card[data-doubt-id="${wholeSourceId}"] [data-action="ask-whole-answer"]`).first().click();
    await waitUntil(async () => (await panel.locator(`.card[data-doubt-id="${wholeSourceId}"] .nested textarea`).count()) === 1, {
      label: 'Tutor whole-answer nested draft opened in panel',
    });
    await panel.fill(`.card[data-doubt-id="${wholeSourceId}"] .nested textarea`, 'Clarify that entire Tutor answer');
    await panel.click(`.card[data-doubt-id="${wholeSourceId}"] .nested button.btn-primary`);
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/article.html`);
      return l?.doubts?.some((x) => x.anchor?.kind === 'whole-answer' && x.parent === wholeSourceId && x.turns?.[0]?.st === 'done');
    }, { label: 'Whole-answer nested Doubt on Tutor answer completed' });

    // Navigate to chat.html -> test Alt+Shift+click on AI answer block + panel "Whole answer" button
    await page.goto(`${server.baseUrl}/pages/chat.html`, { waitUntil: 'load' });
    await injectContent();
    await new Promise((r) => setTimeout(r, 150));

    await altClickText(page, '#ai-answer-1', 'narrow ravines', { shift: true });
    await waitUntil(() => page.evaluate(() => {
      const sr = document.querySelector('doubt-stack-slot')?.shadowRoot;
      return !!sr?.querySelector('textarea[data-input-key="draft"]') && !!sr?.querySelector('[data-anchor-kind="whole-answer"]');
    }), { label: 'Alt+Shift+click opened whole-answer draft on AI chat message' });

    await clickInShadow('textarea[data-input-key="draft"]');
    await page.keyboard.type('Is this momentum intuition exact for non-convex losses?');
    await page.keyboard.press('Enter');

    const chatAnswerBadge = await waitUntil(() => page.evaluate(() => {
      const slot = document.querySelector('doubt-stack-slot');
      const sr = slot?.shadowRoot;
      if (!sr?.querySelector('[data-ds-answer="1"]')?.textContent?.includes('Tutor answer')) return null;
      return {
        prevId: slot.previousElementSibling?.id || '',
        badge: sr.querySelector('[data-anchor-kind="whole-answer"]')?.textContent?.trim() || '',
      };
    }), { label: 'Whole-answer inline card placed after #ai-answer-1' });
    assert.equal(chatAnswerBadge.prevId, 'ai-answer-1', 'Whole-answer inline slot placed directly after the AI answer block');
    assert.match(chatAnswerBadge.badge, /Whole answer/);

    const panelChatBadge = await panel.locator('#doubts-section [data-anchor-kind="whole-answer"]').first().textContent();
    assert.match(panelChatBadge, /Whole answer/);

    // Also test panel "Whole answer" quickbar button on chat.html (opens inline draft on latest AI answer)
    await panel.click('#ask-whole-answer-btn');
    const wa2Slot = await waitUntil(() => page.evaluate(() => {
      const idx = [...document.querySelectorAll('doubt-stack-slot')].findIndex((h) =>
        h.shadowRoot?.querySelector('textarea[data-input-key="draft"]') && h.shadowRoot?.querySelector('[data-anchor-kind="whole-answer"]'),
      );
      return idx >= 0 ? { idx } : null;
    }), { label: 'Panel Whole answer button opened draft on chat.html' });
    await clickInShadow('textarea[data-input-key="draft"]', { slotIndex: wa2Slot.idx });
    await page.keyboard.type('Compare Adam bias correction with RMSProp');
    await page.keyboard.press('Enter');
    await waitUntil(() => {
      const l = coordinator.cacheBySource.get(`${server.baseUrl}/pages/chat.html`);
      return l?.doubts?.filter((x) => x.anchor?.kind === 'whole-answer' && x.turns?.[0]?.st === 'done').length === 2;
    }, { label: 'Second whole-answer Doubt completed on chat.html' });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  } finally {
    await browser.close();
    await server.close();
    for (const p of helperPorts) {
      try {
        const exited = p.child.exitCode === null ? new Promise((r) => p.child.once('exit', r)) : Promise.resolve();
        p.disconnect();
        await Promise.race([exited, new Promise((r) => setTimeout(r, 600))]);
      } catch {}
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
