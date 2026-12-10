// Temporary compatible implementation; ticket 04 owns this interface.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
export function runAuxiliary({ claudePath, env, cwd, systemPrompt, prompt, timeoutMs = 10000 }) {
  return new Promise((resolve, reject) => {
    const script = /\.m?js$/.test(claudePath);
    const child = spawn(script ? process.execPath : claudePath, [...(script ? [claudePath] : []),'-p', '--model', 'haiku', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--disable-slash-commands', '--tools', '', '--system-prompt', systemPrompt], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Auxiliary match timed out')); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); if (code) reject(new Error('Auxiliary match failed')); });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.type !== 'result') return;
      clearTimeout(timer); child.kill();
      if (msg.is_error || (msg.subtype && msg.subtype !== 'success')) reject(new Error('Auxiliary match failed'));
      else resolve(msg.result || '');
    });
    child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n');
  });
}
