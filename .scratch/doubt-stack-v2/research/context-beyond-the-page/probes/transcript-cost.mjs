// Usage: LESSON_DIR=<empty folder> node transcript-cost.mjs <transcript.txt> <question> [plain|blocks|blocks-cc]
// blocks-cc puts a 1-hour cache breakpoint after the transcript block. Env SHOWRES=1 prints the raw result.
// Send the tutor prompt + a transcript + a question, in a fresh process each time; print usage.
// argv: transcriptFile question mode(plain|blocks|blocks-cc)
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
const { claudeArgs } = await import(new URL('../../../../../first-test-version/helper/claude-backend.mjs', import.meta.url));
const C = process.env.CLAUDE_BIN || process.env.HOME + '/.local/share/doubtstack/claude/2.1.332/claude';
const LESSON = process.env.LESSON_DIR || process.cwd();
const [file, question, mode = 'plain'] = process.argv.slice(2);
const transcript = fs.readFileSync(file, 'utf8');
const t = `<page>\nThe whole chat up to the passage:\n${transcript}\n</page>`;
const q = `<passage>\n(any)\n</passage>\n\nStudent's question: ${question}`;
let content;
if (mode === 'plain') content = t + '\n\n' + q;
else if (mode === 'blocks') content = [{ type: 'text', text: t }, { type: 'text', text: q }];
else content = [{ type: 'text', text: t, cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: q }];
const args = claudeArgs({ model: 'haiku' });
const child = spawn(C, args, { cwd: LESSON, env: { ...process.env, DISABLE_AUTOUPDATER: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
let err = ''; child.stderr.on('data', (d) => (err += d));
readline.createInterface({ input: child.stdout }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'no' } } }) + '\n');
  if (m.type === 'assistant') for (const c of m.message.content) if (c.type === 'tool_use') console.log('  tool_use', c.name);
  if (m.type === 'result') { if (process.env.SHOWRES) console.log('  RESULT', JSON.stringify({subtype: m.subtype, is_error: m.is_error, result: String(m.result).slice(0,120), errors: m.errors, modelUsage: m.modelUsage})); const u = m.usage; console.log(`  ${mode}: chars=${transcript.length} in=${u.input_tokens} cache_w=${u.cache_creation_input_tokens} cache_r=${u.cache_read_input_tokens} out=${u.output_tokens} usd=${m.total_cost_usd?.toFixed(5)} turns=${m.num_turns}`); child.kill('SIGTERM'); }
});
child.on('exit', () => { if (err.trim()) console.log('stderr', err.slice(-300)); });
child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
setTimeout(() => child.kill('SIGTERM'), 120000).unref();
