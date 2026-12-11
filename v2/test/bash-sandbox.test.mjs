import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitUntil } from './lib.mjs';
import { createTutorBackend } from '../helper/tutor-backend.mjs';
import { inspectSandboxHost, prepareSandbox } from '../helper/bash-sandbox.mjs';

const fake = path.resolve('v2/test/fake-claude.mjs');
const available = () => ({ available: true, confined: true, claude: { ok: true }, bwrap: { ok: true }, attachments: [] });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function ask(backend, req, onEvent = () => {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tutor timed out')), 5000);
    backend.ask({ key: 'one', lessonId: 'lesson', doubtId: 'd1', turnId: 't1', question: '[ECHO_BLOCKS]', ...req }, ev => {
      onEvent(ev);
      if (ev.ev === 'done' || ev.ev === 'error') { clearTimeout(timer); resolve(ev); }
    });
  });
}

test('Bash fails closed before launching when host capability is unavailable', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: () => ({ available: false, reason: 'AppArmor unavailable' }) });
  t.after(() => backend.closeAll());
  const ev = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true } });
  assert.equal(ev.ev, 'error');
  assert.match(ev.message, /AppArmor.*Setup|Setup.*AppArmor/);
  assert.equal(backend.liveCount(), 0);
});

test('Bash launch confines reads, temp, caches and environment; rejects outward scratch links', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available, env: { ...process.env, SECRET_TOKEN: 'must-not-leak', NODE_OPTIONS: '--no-warnings', SSH_AUTH_SOCK: '/secret' } });
  t.after(() => backend.closeAll());
  const ev = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true } });
  assert.equal(ev.ev, 'done', ev.message);
  const echo = JSON.parse(ev.text);
  assert.equal(echo.cwd, path.join(dir, 'scratch'));
  assert.equal(echo.settings.sandbox.failIfUnavailable, true);
  assert.equal(echo.settings.sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(echo.settings.sandbox.excludedCommands, []);
  assert.ok(echo.args.includes('--setting-sources'));
  assert.ok(echo.args.includes('WebSearch,WebFetch,Read,Glob,Grep,Bash'));
  const launch = prepareSandbox({ lessonDir: dir, claudePath: fake, inspect: available, env: { HOME: os.homedir(), SECRET_TOKEN: 'hidden', PATH: '/bad' } });
  assert.equal(launch.env.SECRET_TOKEN, 'hidden');
  assert.equal(fs.realpathSync(launch.env.TMPDIR), path.join(dir, 'scratch/tmp'));
  assert.equal(launch.env.TMPDIR, launch.env.CLAUDE_CODE_TMPDIR);
  assert.match(launch.env.npm_config_cache, /scratch\/cache\/npm$/);
  launch.cleanup();
  assert.equal(fs.existsSync(launch.alias), false);
  fs.symlinkSync(os.tmpdir(), path.join(dir, 'scratch', 'escape'));
  assert.throws(() => prepareSandbox({ lessonDir: dir, claudePath: fake, inspect: available }), /outward symlink/);
});

for (const allow of [true, false]) test(`Internet in Bash coalesces concurrent prompts and remembers ${allow ? 'Allow' : 'Deny'} across processes and restarts`, async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const prompts = [];
  const decisions = [];
  const req = { cwd: dir, question: '[BLOCKED_NET:api.example.com]', sandboxPolicy: { enabled: true, internet: true, privacy: 'private' } };
  const receive = ev => { if (ev.ev === 'permission') prompts.push(ev); if (ev.ev === 'decision') decisions.push(ev); };
  const first = ask(backend, { ...req, key: 'a' }, receive);
  const second = ask(backend, { ...req, key: 'b', doubtId: 'd2', turnId: 't2' }, receive);
  await waitUntil(() => prompts.length > 0, { label: 'domain permission' });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].privacyWarning, /Private Lesson.*private Lesson content/);
  assert.equal(backend.permissionReply('a', prompts[0].requestId, allow, 'wrong'), false);
  const key = backend.permissionReply('a', prompts[0].requestId, allow, 't1') ? 'a' : 'b';
  if (key === 'b') assert.equal(backend.permissionReply('b', prompts[0].requestId, allow, 't2'), true);
  const results = await Promise.all([first, second]);
  for (const result of results) assert.match(result.text, allow ? /Network allowed/ : /Network blocked/);
  assert.equal(decisions.length, 2);
  const third = await ask(backend, { ...req, key: 'c' }, receive);
  assert.match(third.text, allow ? /Network allowed/ : /Network blocked/);
  assert.equal(prompts.length, 1);
  const seeded = JSON.parse((await ask(backend, { ...req, key: 'seed', question: '[ECHO_BLOCKS]' })).text).settings.sandbox.network;
  assert.ok((allow ? seeded.allowedDomains : seeded.deniedDomains).includes('api.example.com'));
  const restarted = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => restarted.closeAll());
  const fourth = await ask(restarted, req, receive);
  assert.match(fourth.text, allow ? /Network allowed/ : /Network blocked/);
  assert.equal(prompts.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'sandbox-domains.json')))['api.example.com'], allow);
});

test('diagnostics use read-only injectable host probes and report conflicting attachments', () => {
  const calls = [];
  const status = inspectSandboxHost({ claudePath: '/pinned/claude', run: (bin, args) => {
    calls.push([bin, args]);
    return { status: 0, stdout: args[0] === '--help' ? '--restricted --setting-sources' : '2.1.332', stderr: '' };
  }, readDir: () => [{ name: 'existing', isFile: () => true }], readFile: () => 'profile existing /usr/bin/bwrap flags=(unconfined) { userns, }' });
  assert.equal(status.available, true);
  assert.deepEqual(status.attachments, ['/etc/apparmor.d/existing']);
  assert.match(status.guidance, /Inspect these existing attachments/);
  assert.match(status.profile, /profile bwrap \/usr\/bin\/bwrap/);
  assert.match(status.commands, /apparmor_parser -R/);
  assert.deepEqual(calls.map(c => c[0]), ['/pinned/claude', '/pinned/claude', '/usr/bin/bwrap']);
});

test('each package-capable Bash command requires panel approval and registry access stays separate from Internet', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const events = [];
  const req = { cwd: dir, question: '[BASH:npm install semver --prefix .]', sandboxPolicy: { enabled: true, packages: true } };
  const done = await ask(backend, req, ev => {
    events.push(ev);
    if (ev.ev === 'permission') backend.permissionReply('one', ev.requestId, true, 't1');
  });
  assert.equal(events.filter(ev => ev.ev === 'permission').length, 1);
  assert.match(done.text, /Bash allowed/);
  assert.ok(events.some(ev => ev.ev === 'scratch_write' && ev.path.endsWith('fake-bash.txt')));
  const repeated = await ask(backend, { ...req, turnId: 't2' }, ev => {
    if (ev.ev === 'permission') { events.push(ev); backend.permissionReply('one', ev.requestId, false, 't2'); }
  });
  assert.match(repeated.text, /Bash denied/);
  assert.equal(events.filter(ev => ev.ev === 'permission').length, 2);
  const echo = await ask(backend, { ...req, question: '[ECHO_BLOCKS]' });
  assert.deepEqual(JSON.parse(echo.text).settings.sandbox.network.allowedDomains, ['pypi.org', 'files.pythonhosted.org', 'registry.npmjs.org']);
  const denied = await ask(backend, { ...req, question: '[BLOCKED_NET:api.example.com]' });
  assert.match(denied.text, /Network blocked/);
});

test('Bash is automatic only with verified confinement, and remains off by default', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: () => ({ ...available(), confined: false }) });
  t.after(() => backend.closeAll());
  let count = 0;
  const onEvent = ev => { if (ev.ev === 'permission') { count++; backend.permissionReply('one', ev.requestId, false, 't1'); } };
  const gated = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true }, question: '[BASH:echo hello]' }, onEvent);
  assert.match(gated.text, /Bash denied/);
  assert.equal(count, 1);
  const off = await ask(backend, { cwd: dir, question: '[BASH:echo hello]' }, onEvent);
  assert.match(off.text, /Bash denied/);
  assert.equal(count, 1);
});

test('Bash policy composes with opted-in connectors and preserves read-only children and warm reuse', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const req = { cwd: dir, sandboxPolicy: { enabled: true }, connectors: ['gmail'], subagents: true };
  const first = JSON.parse((await ask(backend, req)).text);
  assert.ok(first.args.includes('--setting-sources'));
  assert.ok(!first.args.includes('--strict-mcp-config'));
  assert.equal(first.settings.sandbox.failIfUnavailable, true);
  const children = JSON.parse(first.args[first.args.indexOf('--agents') + 1]);
  assert.ok(children['doubt-verifier'].disallowedTools.includes('Bash'));
  assert.ok(first.settings.permissions.ask.includes('Bash'));
  const second = JSON.parse((await ask(backend, { ...req, turnId: 't2' })).text);
  assert.equal(second.pid, first.pid);
  const decisions = [];
  const child = await ask(backend, { ...req, question: '[BASH_CHILD:echo hello]' }, ev => { if (ev.ev === 'decision') decisions.push(ev); });
  assert.match(child.text, /Bash denied/);
  assert.equal(decisions[0].agentId, 'child-one');
  assert.match(decisions[0].reason, /read-only/);
});

test('confined Bash commands emit command and scratch-write trace events without approval', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const events = [];
  const result = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true }, question: '[BASH:echo calculation]' }, ev => events.push(ev));
  assert.match(result.text, /Bash allowed/);
  assert.equal(events.filter(ev => ev.ev === 'permission').length, 0);
  assert.ok(events.some(ev => ev.ev === 'tool' && ev.name === 'Bash' && ev.input.command === 'echo calculation'));
  assert.ok(events.some(ev => ev.ev === 'scratch_write' && ev.path.endsWith('fake-bash.txt') && ev.turnId === 't1'));
});

test('strict-allowlist Bash network failures produce a blocked-network trace event without a domain prompt', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const events = [];
  await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true }, question: '[BASH:curl https://api.example.com]' }, ev => events.push(ev));
  const blocked = events.find(ev => ev.ev === 'blocked_network');
  assert.equal(blocked?.host, 'api.example.com');
  assert.match(blocked.reason, /Network blocked: curl https:\/\/api.example.com \(domain not approved\)/);
  assert.equal(events.filter(ev => ev.ev === 'permission').length, 0);
});

test('every allowed Bash command receives hard inherited memory/CPU bounds and a clamped wall timeout', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const done = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true }, question: "[BASH:printf 'calculation'][BASH_LIMITS]" });
  const input = JSON.parse(done.text);
  assert.equal(input.command, "/usr/bin/prlimit --as=17179869184 --cpu=120 -- /bin/bash -c 'printf '\\''calculation'\\'''" );
  assert.equal(input.timeout, 120000);
  assert.equal(input.run_in_background, false);
});

test('cache-marker rebuild reports unsafe scratch as a Turn error without terminating the host', async t => {
  const dir = fixture(t);
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: available });
  t.after(() => backend.closeAll());
  const ev = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true },
    contentBlocks: [{ type: 'text', text: '[CACHE_400]', cache_control: { type: 'ephemeral' } }],
    onContentBuilt: () => fs.symlinkSync(os.tmpdir(), path.join(dir, 'scratch', 'escape')) });
  assert.equal(ev.ev, 'error');
  assert.equal(ev.turnId, 't1');
  assert.match(ev.message, /outward symlink/);
  assert.equal(backend.liveCount(), 0);
});

test('cache-marker rebuild reuses host capability inspection but revalidates the workspace', async t => {
  const dir = fixture(t);
  let probes = 0;
  const backend = createTutorBackend({ claudePath: fake, sandboxHost: () => { probes++; return available(); } });
  t.after(() => backend.closeAll());
  const ev = await ask(backend, { cwd: dir, sandboxPolicy: { enabled: true },
    contentBlocks: [{ type: 'text', text: '[CACHE_400]', cache_control: { type: 'ephemeral' } }] });
  assert.equal(ev.ev, 'done', ev.message);
  assert.equal(probes, 1, 'recovery must not block on repeated host subprocess probes');
});

test('sandboxed Tutor retains CLI authentication, configuration and proxy environment', t => {
  const dir = fixture(t);
  const env = { ...process.env, ANTHROPIC_API_KEY: 'api-key', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', ANTHROPIC_BASE_URL: 'https://api.example.test', CLAUDE_CONFIG_DIR: '/config/claude', XDG_CONFIG_HOME: '/config', HTTPS_PROXY: 'http://proxy:8080', HTTP_PROXY: 'http://proxy:8080', NO_PROXY: 'localhost', GH_TOKEN: 'github-secret' };
  const launch = prepareSandbox({ lessonDir: dir, claudePath: fake, inspect: available, env });
  t.after(() => launch.cleanup());
  for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY']) assert.equal(launch.env[key], env[key], key);
  assert.equal(launch.env.GH_TOKEN, undefined);
});
