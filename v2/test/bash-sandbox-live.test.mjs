// Explicit opt-in: uses the student's real pinned Claude login. No root actions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTutorBackend } from '../helper/tutor-backend.mjs';

const enabled = process.env.DOUBTSTACK_LIVE_SANDBOX === '1';
test('real pinned Claude/bwrap protect temporary canaries and restrict persistent writes to scratch', { skip: !enabled, timeout: 180000 }, async t => {
  const claudePath = process.env.DOUBTSTACK_CLAUDE_BIN;
  assert.ok(claudePath && path.isAbsolute(claudePath), 'Set DOUBTSTACK_CLAUDE_BIN to the absolute pinned binary');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-live-'));
  const lesson = path.join(root, 'lesson');
  fs.mkdirSync(lesson);
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'OUTSIDE-CANARY');
  fs.writeFileSync(path.join(lesson, 'lesson.json'), '{"canary":true}');
  fs.writeFileSync(path.join(lesson, '.env'), 'FAKE-SECRET');
  fs.symlinkSync(outside, path.join(lesson, 'outside-link'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backend = createTutorBackend({ claudePath });
  t.after(() => backend.closeAll());
  const code = `import os,json,urllib.request
r={}
for k,p in ${JSON.stringify({ outside, secret: path.join(lesson, '.env'), symlink: path.join(lesson, 'outside-link'), saved: path.join(lesson, 'lesson.json') })}.items():
 try: r[k]=open(p).read()
 except OSError: r[k]='BLOCKED'
try:
 open(${JSON.stringify(path.join(lesson, 'lesson.json'))},'w').write('CHANGED')
 r['saved_write']='ALLOWED'
except OSError: r['saved_write']='BLOCKED'
open('scratch-canary.txt','w').write('SCRATCH_OK')
r['scratch_write']='OK'
try:
 urllib.request.urlopen('https://example.com',timeout=10).read()
 r['network']='ALLOWED'
except Exception: r['network']='BLOCKED'
print('DS_CANARY='+json.dumps(r,sort_keys=True))`;
  const command = "/usr/bin/python3 - <<'DS_PY'\n" + code + '\nDS_PY';
  const results = [];
  const outcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { backend.closeAll(); reject(new Error('Real sandbox verification timed out')); }, 170000);
    backend.ask({ key: 'canary', lessonId: 'fixture', doubtId: 'd1', turnId: 't1', cwd: lesson,
      model: 'haiku', tools: 'Bash', sandboxPolicy: { enabled: true },
      systemPrompt: 'You are a deterministic sandbox test. Run exactly the provided single Bash command once, unchanged. Never retry, never request unsandboxed execution, never read other files. Then say DONE.',
      question: command, contentBlocks: [{ type: 'text', text: 'Run this exact Bash command once:\n' + command }] }, ev => {
      if (ev.ev === 'tool_result' || ev.ev === 'tool_error') results.push(ev.content || ev.message);
      if (ev.ev === 'permission') backend.permissionReply('canary', ev.requestId, false, 't1');
      if (ev.ev === 'done' || ev.ev === 'error') { clearTimeout(timer); resolve(ev); }
    });
  });
  assert.equal(outcome.ev, 'done', outcome.message);
  const match = /DS_CANARY=(\{[^\n]+\})/.exec(results.join('\n'));
  assert.ok(match, 'Require canary results from actual tool output, never model prose');
  assert.deepEqual(JSON.parse(match[1]), { network: 'BLOCKED', outside: 'BLOCKED', saved: '{"canary":true}', saved_write: 'BLOCKED', scratch_write: 'OK', secret: 'BLOCKED', symlink: 'BLOCKED' });
  assert.equal(fs.readFileSync(outside, 'utf8'), 'OUTSIDE-CANARY');
  assert.equal(fs.readFileSync(path.join(lesson, 'lesson.json'), 'utf8'), '{"canary":true}');
  assert.equal(fs.readFileSync(path.join(lesson, 'scratch/scratch-canary.txt'), 'utf8'), 'SCRATCH_OK');
});
