import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { defaultDirectory } from '../src/storage.mjs';
import { phoneConfig } from '../src/access.mjs';

const directory = defaultDirectory(), target = path.join(directory, 'phone-access.json');
function write(config) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temporary, JSON.stringify(config), { mode: 0o600 }); fs.renameSync(temporary, target); }
  finally { fs.rmSync(temporary, { force: true }); }
}
const command = process.argv[2] || 'setup';
if (command === 'disable') {
  write({ enabled: false }); console.log('Phone access disabled. The localhost app remains available.');
} else if (command === 'status') {
  const config = fs.existsSync(target) ? phoneConfig(JSON.parse(fs.readFileSync(target,'utf8'))) : null;
  console.log(config ? 'Private phone URL: ' + config.origin : 'Phone access is disabled.');
} else if (command === 'setup') {
  const result = spawnSync('tailscale', ['status','--json'], { encoding: 'utf8', timeout: 15000 });
  if (result.error?.code === 'ENOENT') throw new Error('Install Tailscale first. See the phone-access instructions in README.md.');
  let status; try { status = JSON.parse(result.stdout); } catch { throw new Error('Tailscale is not ready. Run tailscale up and complete sign-in in your browser.'); }
  if (status.BackendState !== 'Running') throw new Error('Run tailscale up and complete sign-in in your browser first.');
  const login = status.User?.[status.Self?.UserID]?.LoginName;
  const hostname = status.Self?.DNSName?.replace(/\.$/, '');
  const config = phoneConfig({ origin: 'https://' + hostname, login });
  const port = Number(process.env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  const served = spawnSync('tailscale', ['serve','--bg','--https=443','--yes',`http://127.0.0.1:${port}`], { stdio:'inherit' });
  if (served.status !== 0) throw new Error('Tailscale Serve is not enabled. Complete any consent page it displays, then run this command again.');
  write(config);
  console.log('\nPrivate phone URL: ' + config.origin + '\nAllowed Tailscale account: ' + config.login);
  console.log('On Android: connect Tailscale using this same account, then open the URL in Chrome.');
} else throw new Error('Use setup, status, or disable.');
