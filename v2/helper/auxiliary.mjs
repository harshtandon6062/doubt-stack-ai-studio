// Isolated, one-shot model jobs (Haiku by default). No tools, warm session, Lesson Turns, or log entries.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { claudeArgs, buildClaudeEnv } from './tutor-backend.mjs';

export function runAuxiliary({ claudePath, env = process.env, cwd, systemPrompt, prompt, timeoutMs = 120_000, model = 'haiku' }) {
  return new Promise((resolve, reject) => {
    const args = claudeArgs({ model, systemPrompt, tools: '', settings: { permissions: { allow: [], deny: [] } } });
    const isScript = /\.(?:m?js|cjs)$/i.test(String(claudePath || ''));
    const child = spawn(isScript ? process.execPath : (claudePath || 'claude'), isScript ? [claudePath, ...args] : args, {
      cwd, env: buildClaudeEnv(env), stdio: ['pipe', 'pipe', 'pipe'],
    });
    let settled = false;
    let text = '';
    let stderr = '';
    const stop = () => child.kill('SIGTERM');
    process.once('exit', stop);
    const timer = setTimeout(() => finish(new Error('Auxiliary model job timed out.')), timeoutMs);
    const lines = readline.createInterface({ input: child.stdout });
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.removeListener('exit', stop);
      lines.close();
      stop();
      const forceStop = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1000);
      forceStop.unref();
      if (error) reject(error); else resolve(result);
    }
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', (e) => finish(e));
    child.stdin.on('error', (e) => finish(e));
    child.on('close', () => finish(new Error(`Auxiliary model job exited before a result. ${stderr}`)));
    lines.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.type === 'control_request') {
        child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { behavior: 'deny', message: 'Auxiliary jobs have no tools.' } } }) + '\n');
      }
      if (msg.type === 'stream_event' && msg.event?.delta?.type === 'text_delta') {
        text += msg.event.delta.text || '';
        if (text.length > 2_000_000) finish(new Error('Auxiliary model output was too large.'));
      }
      if (msg.type === 'result') {
        if (msg.is_error || msg.subtype !== 'success') finish(new Error('Auxiliary model job failed.'));
        else finish(null, typeof msg.result === 'string' ? msg.result : text);
      }
    });
    child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n');
  });
}
