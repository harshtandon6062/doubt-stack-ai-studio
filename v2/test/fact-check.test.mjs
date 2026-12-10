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
