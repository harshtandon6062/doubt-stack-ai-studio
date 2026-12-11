import { spawn } from 'node:child_process';
import fs from 'node:fs';
// A descendant keeps stdout open after the CLI exits, exposing exit-before-drain.
spawn(process.execPath, ['-e', 'setTimeout(() => {}, 100)'], { stdio: ['ignore', 'inherit', 'ignore'] }).unref();
process.stdin.once('data', () => {
  fs.writeSync(1, JSON.stringify({ type: 'result', subtype: 'success', result: 'final auxiliary result' }));
  process.exit(0);
});
