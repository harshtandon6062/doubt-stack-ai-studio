import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export function defaultDirectory() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'doubt-stack');
}

// One process owns the directory, including rotating refresh tokens.
export function openStorage(directory = defaultDirectory()) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  const lock = path.join(directory, 'server.lock');
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    try { process.kill(pid, 0); }
    catch (e) {
      if (e.code === 'ESRCH') { fs.unlinkSync(lock); return openStorage(directory); }
      throw e;
    }
    throw new Error('Doubt Stack is already using this storage directory. Stop that server first.');
  }
  function read(name, fallback) {
    try { const file = path.join(directory, name); fs.chmodSync(file, 0o600); return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  }
  function write(name, value) {
    const dest = path.join(directory, name), tmp = dest + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, dest);
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  }
  const host = read('host.json', { id: 'urn:uuid:' + randomUUID() });
  write('host.json', host);
  return { directory, host, read, write, close() { fs.rmSync(lock, { force: true }); } };
}
