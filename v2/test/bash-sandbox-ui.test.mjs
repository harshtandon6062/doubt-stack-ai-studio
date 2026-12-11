import test from 'node:test';
import assert from 'node:assert/strict';
import { startFixtureServer, loadPlaywrightCore, findHeadlessChromium } from './lib.mjs';

test('Settings keep Bash, packages and Internet off and show diagnostics, root steps, rollback and private-domain warning', async t => {
  const server = await startFixtureServer();
  t.after(() => server.close());
  const pw = await loadPlaywrightCore();
  const browser = await pw.chromium.launch({ executablePath: findHeadlessChromium(), headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const sent = [];
  await page.exposeFunction('__send', async msg => {
    sent.push(msg);
    if (msg.type === 'panel.getState') return { ok: true, payload: { tab: { id: 1 }, settings: {}, lesson: null, approvals: [] } };
    if (msg.type === 'panel.getDiagnostics') return { ok: true, claude: { ok: true, path: '/pinned/claude', version: '2.1.332' }, bwrap: { ok: false, detail: 'AppArmor user namespace denied' }, attachments: ['/etc/apparmor.d/existing'], guidance: 'Inspect existing attachments before installing.', profile: 'profile bwrap /usr/bin/bwrap flags=(unconfined) { userns, }', commands: 'sudo install -o root -g root -m 0644 ./bwrap.apparmor /etc/apparmor.d/bwrap\nsudo apparmor_parser -r /etc/apparmor.d/bwrap\n# Rollback\nsudo apparmor_parser -R /etc/apparmor.d/bwrap\nsudo rm /etc/apparmor.d/bwrap' };
    return { ok: true };
  });
  await page.addInitScript(() => {
    const listeners = [];
    globalThis.deliver = msg => listeners.forEach(fn => fn(msg));
    globalThis.chrome = { runtime: { sendMessage: msg => globalThis.__send(msg), onMessage: { addListener: fn => listeners.push(fn) } }, commands: { getAll: async () => [{ name: 'ask-selection', shortcut: '' }] } };
  });
  await page.goto(`${server.baseUrl}/ext/panel.html`);
  await page.click('#settings-toggle');
  for (const id of ['sandboxed-bash', 'package-installs', 'internet-in-bash']) {
    assert.equal(await page.isChecked('#' + id), false);
    await page.check('#' + id);
  }
  assert.equal(sent.filter(m => m.type === 'panel.updateSettings').at(-1).settings.internetInBash, true);
  await page.click('#sandbox-setup summary');
  await page.click('#sandbox-diagnose');
  await page.waitForFunction(() => document.querySelector('#sandbox-diagnostics').textContent.includes('/pinned/claude'));
  const status = await page.textContent('#sandbox-diagnostics');
  assert.match(status, /AppArmor user namespace denied/);
  assert.match(status, /Unbound.*chrome:\/\/extensions\/shortcuts/);
  assert.match(status, /\/etc\/apparmor.d\/existing/);
  assert.match(await page.textContent('#sandbox-profile'), /profile bwrap/);
  assert.match(await page.textContent('#sandbox-commands'), /apparmor_parser -R/);
  await page.evaluate(() => globalThis.deliver({ type: 'ds.panelState', tabId: 1, payload: { tab: { id: 1 }, settings: {}, lesson: null, approvals: [{ requestId: 'net-1', lessonId: 'l1', tool: 'SandboxNetworkAccess', input: { host: 'api.example.com' }, privacyWarning: 'Private Lesson: this connection can send private Lesson content to this domain.' }] } }));
  await page.waitForSelector('.privacy-warning');
  assert.match(await page.textContent('.privacy-warning'), /private Lesson content/);
  await page.click('[data-action="deny-approval"]');
  assert.equal(sent.at(-1).allow, false);
  assert.equal(sent.at(-1).requestId, 'net-1');
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});
