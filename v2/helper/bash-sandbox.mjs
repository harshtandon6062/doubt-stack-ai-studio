// Host checks are read-only. Root setup is displayed to the student, never executed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { SECRET_FILE_GLOBS, isWithinDir } from './privacy.mjs';

export const APPARMOR_PROFILE = fs.readFileSync(new URL('./bwrap.apparmor', import.meta.url), 'utf8');
export const SETUP_COMMANDS = `# First inspect existing /usr/bin/bwrap attachments; do not install a duplicate.
# Save the exact profile below as ./bwrap.apparmor, then validate without loading:
apparmor_parser --skip-kernel-load --skip-read-cache ./bwrap.apparmor
# Review and run the two root actions:
sudo install -o root -g root -m 0644 ./bwrap.apparmor /etc/apparmor.d/bwrap
sudo apparmor_parser -r /etc/apparmor.d/bwrap
# Re-run diagnostics. Rollback (only the profile you installed):
sudo apparmor_parser -R /etc/apparmor.d/bwrap
sudo rm /etc/apparmor.d/bwrap`;
export const PACKAGE_DOMAINS = ['pypi.org', 'files.pythonhosted.org', 'registry.npmjs.org'];
const RUNTIMES = ['/dev', '/proc', '/usr', '/bin', '/lib', '/lib64', '/etc/ssl', '/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/hosts', '/etc/passwd', '/etc/group'];

export function inspectSandboxHost({ claudePath, run = spawnSync, readDir = fs.readdirSync, readFile = fs.readFileSync } = {}) {
  const exec = (bin, args) => { try { return run(bin, args, { encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024 }); } catch (e) { return { status: -1, stderr: e.message }; } };
  const pinned = typeof claudePath === 'string' && path.isAbsolute(claudePath);
  const version = pinned ? exec(claudePath, ['--version']) : { status: -1, stderr: 'Reinstall the helper to pin an absolute claude binary.' };
  const help = pinned ? exec(claudePath, ['--help']) : { status: -1 };
  const parsedVersion = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version.stdout || '').trim());
  const supportedVersion = parsedVersion && (Number(parsedVersion[1]) > 2 || (Number(parsedVersion[1]) === 2 && (Number(parsedVersion[2]) > 1 || (Number(parsedVersion[2]) === 1 && Number(parsedVersion[3]) >= 332))));
  const cliOK = !!supportedVersion && version.status === 0 && help.status === 0 && /--restricted/.test(help.stdout || '') && /--setting-sources/.test(help.stdout || '');
  const bwrap = exec('/usr/bin/bwrap', ['--ro-bind', '/', '/', '--unshare-user', '--unshare-net', '/bin/true']);
  const attachments = [];
  let apparmorError = '';
  try {
    for (const entry of readDir('/etc/apparmor.d', { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join('/etc/apparmor.d', entry.name);
      const text = readFile(file, 'utf8');
      if (text.split('\n').some(line => !line.trimStart().startsWith('#') && /(?:\/usr)?\/bin\/bwrap\b/.test(line))) attachments.push(file);
    }
  } catch (e) { apparmorError = e.message; }
  const available = cliOK && bwrap.status === 0;
  return { available, confined: !!available && parsedVersion?.slice(1).join('.') === '2.1.332', claude: { ok: cliOK, path: claudePath, version: String(version.stdout || '').trim() },
    bwrap: { ok: bwrap.status === 0, detail: String(bwrap.stderr || '').slice(0, 1000) }, attachments, apparmorError,
    reason: available ? '' : 'Pinned claude capability or bubblewrap/AppArmor is unavailable. Open Setup / diagnostics, resolve the checks, and retry.',
    profile: APPARMOR_PROFILE, commands: SETUP_COMMANDS,
    guidance: attachments.length ? 'Inspect these existing attachments before adding or replacing a profile.' : 'No direct bwrap attachment found. Inspect included profiles before installation.' };
}

function canonical(dir) {
  const abs = path.resolve(dir);
  if (fs.realpathSync(abs) !== abs) throw new Error(`Sandbox path uses a symlink: ${abs}`);
  return abs;
}
function checkScratch(dir, root) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      if (!isWithinDir(fs.realpathSync(target), root)) throw new Error('Sandbox scratch contains an outward symlink. Remove it before retrying.');
    } else if (entry.isDirectory()) checkScratch(target, root);
  }
}
export function scratchState(dir) {
  const files = new Map();
  function visit(folder) {
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, e.name);
      if (e.isDirectory()) visit(file);
      else if (e.isFile()) { const s = fs.statSync(file); files.set(file, `${s.size}:${s.mtimeMs}:${s.ctimeMs}`); }
    }
  }
  visit(dir);
  return files;
}

export function prepareSandbox({ lessonDir, policy = {}, claudePath, env = process.env, inspect = inspectSandboxHost }) {
  const host = inspect({ claudePath });
  if (!host.available) throw new Error(`${host.reason || 'Bash unavailable.'} Open Setup / diagnostics to check bubblewrap/AppArmor.`);
  const lesson = canonical(lessonDir);
  const scratch = path.join(lesson, 'scratch');
  fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
  canonical(scratch);
  checkScratch(scratch, scratch);
  for (const name of ['tmp', 'cache']) { fs.mkdirSync(path.join(scratch, name), { recursive: true, mode: 0o700 }); canonical(path.join(scratch, name)); }
  const claudeRuntime = path.dirname(fs.realpathSync(claudePath));
  const roots = [...(policy.readableFolders || []), ...(policy.readableFiles || [])].map(canonical);
  const alias = fs.mkdtempSync('/tmp/ds-');
  fs.chmodSync(alias, 0o700);
  fs.symlinkSync(path.join(scratch, 'tmp'), path.join(alias, 't'));
  const launchEnv = {};
  for (const key of ['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TERM']) if (env[key]) launchEnv[key] = env[key];
  launchEnv.PATH = ['/usr/bin', '/bin', path.dirname(process.execPath)].join(':');
  launchEnv.TMPDIR = launchEnv.CLAUDE_CODE_TMPDIR = path.join(alias, 't');
  for (const [key, name] of Object.entries({ XDG_CACHE_HOME: 'xdg', GOCACHE: 'go', npm_config_cache: 'npm', PIP_CACHE_DIR: 'pip' })) launchEnv[key] = path.join(scratch, 'cache', name);
  Object.assign(launchEnv, { DISABLE_AUTOUPDATER: '1', DISABLE_COMPACT: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', BASH_DEFAULT_TIMEOUT_MS: '120000', BASH_MAX_TIMEOUT_MS: '120000', GOTOOLCHAIN: 'local', GOPROXY: 'off' });
  return { host, cwd: scratch, lessonDir: lesson, alias, env: launchEnv, confined: host.confined === true,
    cleanup: () => fs.rmSync(alias, { recursive: true, force: true }),
    settings: { sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, excludedCommands: [], autoAllowBashIfSandboxed: false,
      filesystem: { denyRead: ['/', ...SECRET_FILE_GLOBS.map(g => `**/${g}`), '**/pip.conf', '**/pip.ini'],
        allowRead: [lesson, alias, ...roots, ...RUNTIMES, path.dirname(path.dirname(process.execPath)), claudeRuntime],
        denyWrite: [`/tmp/claude-${process.getuid()}`, path.join(lesson, 'lesson.json'), path.join(lesson, 'lesson.json.bak'), path.join(lesson, 'source.txt')] },
      network: { strictAllowlist: !policy.internet, allowedDomains: [...new Set([...(policy.packages ? PACKAGE_DOMAINS : []), ...Object.entries(policy.internet ? readDomainDecisions(lesson) : {}).filter(([,v]) => v === true).map(([k]) => k)])], deniedDomains: Object.entries(policy.internet ? readDomainDecisions(lesson) : {}).filter(([,v]) => v === false).map(([k]) => k), allowAllUnixSockets: false } } } };
}

export function normalizeDomain(host) {
  const value = String(host || '').toLowerCase().replace(/\.$/, '');
  return /^(?=.{1,253}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(value) ? value : null;
}
export function readDomainDecisions(lessonDir) {
  try { return JSON.parse(fs.readFileSync(path.join(lessonDir, 'sandbox-domains.json'), 'utf8')); } catch { return {}; }
}
export function saveDomainDecision(lessonDir, host, allow) {
  const file = path.join(lessonDir, 'sandbox-domains.json');
  const data = { ...readDomainDecisions(lessonDir), [host]: !!allow };
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
