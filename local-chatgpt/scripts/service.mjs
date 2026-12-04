import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { defaultDirectory } from '../src/storage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const unitName = 'doubt-stack-local.service';
const unitDirectory = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd/user');
const quote = value => '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%') + '"';
function systemctl(...args) {
  const result = spawnSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('systemctl --user ' + args.join(' ') + ' failed.');
}
const command = process.argv[2] || 'status';
if (command === 'install') {
  const port = Number(process.env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  fs.mkdirSync(unitDirectory, { recursive: true });
  const unit = path.join(unitDirectory, unitName);
  if (fs.existsSync(unit) && spawnSync('systemctl', ['--user', 'is-active', '--quiet', unitName]).status === 0) systemctl('stop', unitName);
  // Replace only a server launched from this project's checkout.
  const lock = path.join(defaultDirectory(), 'server.lock');
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    try {
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
      if ((args[1] === 'src/server.mjs' && cwd === root.replace(/\/$/, '')) || args[1] === path.join(root, 'src/server.mjs')) {
        process.kill(pid, 'SIGTERM');
        for (let i=0; i<100 && fs.existsSync(lock); i++) await new Promise(resolve => setTimeout(resolve, 50));
      } else throw new Error('Another checkout is using this data directory. Stop its server first.');
    } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ESRCH') throw e; }
  }
  const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  fs.writeFileSync(unit, `[Unit]\nDescription=Doubt Stack local ChatGPT app\n\n[Service]\nType=simple\nWorkingDirectory=${root.replaceAll('%', '%%')}\nExecStart=${quote(process.execPath)} ${quote(path.join(root,'src/server.mjs'))}\nEnvironment=PORT=${port}\nEnvironment=${quote('XDG_CONFIG_HOME='+configHome)}\nUMask=0077\nRestart=on-failure\nRestartSec=3\nTimeoutStopSec=15\n\n[Install]\nWantedBy=default.target\n`, { mode: 0o600 });
  systemctl('daemon-reload'); systemctl('enable', unitName); systemctl('restart', unitName); systemctl('is-active', '--quiet', unitName);
  console.log('Doubt Stack is managed by systemd and starts independently of T3.');
} else if (['status','restart','stop','start'].includes(command)) systemctl(command, unitName);
else throw new Error('Use install, status, restart, start, or stop.');
