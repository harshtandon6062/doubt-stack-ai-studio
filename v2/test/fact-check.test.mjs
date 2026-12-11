import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnHelperPort, FAKE_CLAUDE } from './lib.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPromptPayload, buildWarmFollowupBlocks } from '../helper/prompt.mjs';

const lesson = { id: 'fact-check', source: { url: 'https://example.com/article' }, doubts: [], dismissedFlags: [{ quoteHash: 'dismissed-claim' }] };
const doubt = { id: 'd1', seq: 1, parent: null, anchor: { quote: 'Two plus two is five.' }, turns: [] };

test('Fact-check levels change only the uncached tail, including warm follow-ups', () => {
  const payloads = ['Off', 'Notice', 'Check'].map(factCheckLevel => buildPromptPayload({ lesson, doubt, sourceText: 'Two plus two is five.', question: 'Explain?', factCheckLevel }));
  assert.deepEqual(payloads[0].contentBlocks.slice(0, -1), payloads[2].contentBlocks.slice(0, -1));
  assert.match(payloads[0].contentBlocks.at(-1).text, /Explain only; do not check or flag/i);
  assert.match(payloads[1].contentBlocks.at(-1).text, /only if you spot a problem while answering/i);
  assert.match(payloads[2].contentBlocks.at(-1).text, /Open with.*Holds.*Tutor disagrees.*Couldn't check/s);
  const warm = buildWarmFollowupBlocks({ lesson, doubt, question: 'Why?', factCheckLevel: 'Off' });
  assert.match(warm.contentBlocks.at(-1).text, /Explain only; do not check or flag/i);
  assert.match(payloads[2].contentBlocks.at(-1).text, /dismissed-claim/);
});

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



test('Helper persists evidence-backed Flags, rejects unsupported claims, and suppresses dismissed passages on later Turns', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-fact-check-'));
  const client = createHelperClient(dir);
  try {
    let lesson = { v: 2, id: 'check-lesson', source: { url: 'https://example.com/check' }, counter: 1, doubts: [{ id: 'd1', uid: 'u1', seq: 1, parent: null, anchor: { quote: 'Two plus two is five.' }, turns: [] }] };
    for (let n = 1; n <= 3; n++) {
      lesson.doubts[0].turns.push({ id: `t${n}`, attempt: 1, st: 'pending', q: '[FACT_CHECK]', a: '' });
      const saved = await client.call('lesson.save', { lesson, sourceText: 'Two plus two is five. Another claim. Third claim. Fourth claim.', forDoubtId: 'd1' });
      lesson = saved.lesson;
      const { final } = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd1', turnId: `t${n}`, attempt: 1, factCheckLevel: 'Check', question: '[FACT_CHECK]' });
      assert.equal(final.ev, 'done');
      assert.equal(final.factChecks.filter(c => c.verdict === 'Tutor disagrees').length, n === 1 ? 1 : 0);
      assert.ok(!final.text.includes('doubtstack-fact-check'), 'wire report is removed from answer prose');
      lesson = (await client.call('lesson.load', { id: lesson.id })).lesson;
      if (n === 1) {
        const claim = lesson.doubts[0].turns[0].factChecks[0];
        assert.equal(claim.quote, 'Two plus two is five.');
        assert.ok(lesson.doubts[0].turns[0].factChecks.some(c => c.verdict === "Couldn't check"), 'missing evidence is downgraded');
        lesson = (await client.call('factCheck.dismiss', { lessonId: lesson.id, quoteHash: claim.quoteHash })).lesson;
        assert.equal(lesson.dismissedFlags.length, 1);
      }
    }
    const changed = await client.call('factCheck.setLevel', { lessonId: lesson.id, level: 'Off' });
    assert.equal(changed.lesson.factCheckLevel, 'Off');
    // A stale window cannot erase dismissals or undo the level selected under lock.
    lesson.dismissedFlags = [];
    lesson.factCheckLevel = 'Notice';
    const merged = await client.call('lesson.save', { lesson });
    assert.equal(merged.lesson.factCheckLevel, 'Off');
    assert.equal(merged.lesson.dismissedFlags.length, 1);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Helper applies Off/Notice/Check rules and audits more than three claims on whole answers at Off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-fact-whole-'));
  const client = createHelperClient(dir);
  try {
    let lesson = { v: 2, id: 'whole-check', source: { url: 'https://example.com/whole' }, counter: 1, doubts: [{ id: 'd1', uid: 'whole-u1', seq: 1, parent: null, anchor: { kind: 'whole-answer', paragraph: 'Two plus two is five. Another claim. Third claim. Fourth claim.' }, turns: [] }] };
    for (const level of ['Off', 'Notice', 'Check']) {
      const id = `echo-${level}`;
      lesson.doubts[0].turns.push({ id, st: 'pending', q: '[ECHO_BLOCKS]', a: '' });
      lesson = (await client.call('lesson.save', { lesson, sourceText: 'Two plus two is five. Another claim. Third claim. Fourth claim.', forDoubtId: 'd1' })).lesson;
      const { final } = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd1', turnId: id, factCheckLevel: level, question: '[ECHO_BLOCKS]' });
      const echo = JSON.parse(final.text);
      assert.match(echo.blocks.at(-1).text, new RegExp(`Fact-check level: ${level}`));
      assert.match(echo.blocks.at(-1).text, level === 'Off' ? /Explain only/ : level === 'Notice' ? /only if you spot a problem/ : /Open with an explicit verdict/);
      lesson = (await client.call('lesson.load', { id: lesson.id })).lesson;
    }
    const offId = 'off-no-flags';
    lesson.doubts[0].turns.push({ id: offId, st: 'pending', q: '[FACT_CHECK]', a: '' });
    lesson = (await client.call('lesson.save', { lesson })).lesson;
    const off = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd1', turnId: offId, factCheckLevel: 'Off', question: '[FACT_CHECK]' });
    assert.deepEqual(off.final.factChecks, []);
    lesson = (await client.call('lesson.load', { id: lesson.id })).lesson;
    lesson.doubts.push({ id: 'd2', uid: 'whole-u2', seq: 2, parent: null, checkWhole: true, anchor: { kind: 'whole-answer', paragraph: 'Two plus two is five. Another claim. Third claim. Fourth claim.' }, turns: [{ id: 'whole', st: 'pending', q: '[FACT_CHECK]', a: '' }] });
    lesson = (await client.call('lesson.save', { lesson })).lesson;
    const { final } = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd2', turnId: 'whole', factCheckLevel: 'Off', question: '[FACT_CHECK]' });
    assert.equal(final.factChecks.filter(c => c.verdict === 'Tutor disagrees').length, 4);
    const reopened = (await client.call('lesson.load', { id: lesson.id })).lesson;
    assert.equal(reopened.doubts[1].turns.at(-1).factChecks.length, 4);
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Helper gates Flags on full-Source attestation, saved claims, and each supported evidence form', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-fact-evidence-'));
  const client = createHelperClient(dir);
  try {
    let lesson = { v: 2, id: 'evidence', source: { url: 'https://example.com/evidence' }, doubts: [{ id: 'd1', uid: 'ev-u1', seq: 1, parent: null, anchor: { quote: 'Two plus two is five.' }, turns: [] }] };
    const sourceText = 'Two plus two is five.\nLater: two plus two is four.';
    const sourceEvidence = { kind: 'source', quote: 'Two plus two is four.', url: 'https://example.org/arithmetic' };
    const cases = [
      { sourceRead: true, evidence: sourceEvidence, expected: 'Tutor disagrees' },
      { sourceRead: false, evidence: sourceEvidence, expected: "Couldn't check" },
      { sourceRead: true, evidence: { ...sourceEvidence, url: 'javascript:alert(1)' }, expected: "Couldn't check" },
      { sourceRead: true, evidence: { kind: 'contradiction', quotes: ['Two plus two is five.', 'Later: two plus two is four.'] }, expected: 'Tutor disagrees' },
      { sourceRead: true, evidence: { kind: 'contradiction', quotes: ['Two plus two is five.', 'An invented passage.'] }, expected: "Couldn't check" },
      { sourceRead: true, evidence: { kind: 'calculation', code: 'print(2 + 2) # 4' }, expected: 'Tutor disagrees' },
      { sourceRead: true, evidence: null, expected: "Couldn't check" },
    ];
    for (const [index, item] of cases.entries()) {
      const question = '[FACT_REPORT:' + Buffer.from(JSON.stringify({ sourceRead: item.sourceRead, claims: [{ quote: 'Two plus two is five.', verdict: 'Tutor disagrees', evidence: item.evidence, right: 'Two plus two is four.' }, { quote: 'An invented claim.', verdict: 'Tutor disagrees', evidence: sourceEvidence, right: 'Invented.' }] })).toString('base64') + ']';
      const id = `evidence-${index}`;
      lesson.doubts[0].turns.push({ id, q: question, st: 'pending', a: '' });
      lesson = (await client.call('lesson.save', { lesson, sourceText, forDoubtId: 'd1' })).lesson;
      const { final } = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd1', turnId: id, question, factCheckLevel: 'Check' });
      assert.equal(final.factChecks.length, 1, 'claims absent from saved text cannot become Flags');
      assert.equal(final.factChecks[0].verdict, item.expected);
      lesson = (await client.call('lesson.load', { id: lesson.id })).lesson;
    }
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Whole-answer audits retain the entire answer in the uncached tail', () => {
  const answer = 'Material claim. '.repeat(2000) + 'LAST MATERIAL CLAIM.';
  const auditDoubt = { ...doubt, checkWhole: true, anchor: { kind: 'whole-answer', paragraph: answer } };
  const payload = buildPromptPayload({ lesson, doubt: auditDoubt, sourceText: 'Saved Source.', factCheckLevel: 'Off', question: 'Check all claims.' });
  assert.ok(payload.contentBlocks.at(-1).text.includes(answer));
});

test('A contradiction against an earlier Tutor Turn stays bound to that Turn after a Follow-up', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-fact-earlier-'));
  const client = createHelperClient(dir);
  try {
    const report = { sourceRead: true, claims: [{ quote: 'Two plus two is five.', verdict: 'Tutor disagrees', evidence: { kind: 'contradiction', quotes: ['Two plus two is five.', 'Later: two plus two is four.'] }, right: 'Two plus two is four.' }] };
    const question = '[FACT_REPORT:' + Buffer.from(JSON.stringify(report)).toString('base64') + ']';
    const lesson = { v: 2, id: 'earlier-turn', source: { url: 'https://example.com/earlier' }, doubts: [
      { id: 'd1', uid: 'earlier-u1', seq: 1, parent: null, turns: [{ id: 'old', st: 'done', a: 'Two plus two is five.' }, { id: 'new', st: 'done', a: 'A later answer.' }] },
      { id: 'd2', uid: 'earlier-u2', seq: 1, parent: 'd1', anchor: { quote: 'Two plus two is five.', turnId: 'old' }, turns: [{ id: 'audit', st: 'pending', q: question, a: '' }] },
    ] };
    await client.call('lesson.save', { lesson, sourceText: 'Later: two plus two is four.', forDoubtId: 'd1' });
    const { final } = await client.askAndWait({ lessonId: lesson.id, doubtId: 'd2', turnId: 'audit', question, factCheckLevel: 'Check' });
    assert.equal(final.factChecks[0]?.verdict, 'Tutor disagrees');
    assert.deepEqual(final.factChecks[0].target, { doubtId: 'd1', turnId: 'old' });
  } finally { await client.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Fact-check calculation evidence can contain code fences without dropping claims or leaking JSON', async () => {
  const { parseFactCheck } = await import('../helper/fact-check.mjs');
  const { runInNewContext } = await import('node:vm');
  const code = '```python\nprint(2 + 2)\n```';
  const report = { sourceRead: true, claims: [{ quote: 'Two plus two is five.', verdict: 'Tutor disagrees', evidence: { kind: 'calculation', code }, right: 'Two plus two is four.' }] };
  const text = 'Explanation.\n\n```doubtstack-fact-check\n' + JSON.stringify(report) + '\n```\n\nTakeaway: Four.';
  const parsed = parseFactCheck(text, { sourceText: 'Two plus two is five.' });
  assert.equal(parsed.claims.length, 1);
  assert.equal(parsed.claims[0].evidence.code, code);
  assert.equal(parsed.text, 'Explanation.\n\n\n\nTakeaway: Four.');
  const scope = {};
  runInNewContext(fs.readFileSync('v2/extension/fact-check.js', 'utf8'), scope);
  assert.equal(scope.DSFactCheck.cleanText(text), parsed.text);
  assert.equal(scope.DSFactCheck.cleanText('Answer.\n```doubtstack-fact-check\n{"partial":"```'), 'Answer.');
});
