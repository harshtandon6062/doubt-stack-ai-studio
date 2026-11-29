// Usage: LESSON_DIR=<folder holding snip-1.png> node image-input.mjs inline|file
// inline: the PNG goes in the stream-json message; file: the tutor is told to Read it from its folder.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
const { claudeArgs } = await import(new URL('../../../../../first-test-version/helper/claude-backend.mjs', import.meta.url));
const C = process.env.CLAUDE_BIN || process.env.HOME + '/.local/share/doubtstack/claude/2.1.332/claude';
const LESSON = process.env.LESSON_DIR || process.cwd();
const mode = process.argv[2];
const q = 'The student snipped a diagram. What does it show, and what happens after 3 failures? Two sentences.';
const content = mode === 'inline'
  ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: fs.readFileSync(LESSON + '/snip-1.png').toString('base64') } }, { type: 'text', text: q }]
  : `The snipped picture is saved as snip-1.png in your working folder. ${q}`;
const child = spawn(C, claudeArgs({ model: 'haiku' }), { cwd: LESSON, env: { ...process.env, DISABLE_AUTOUPDATER: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
readline.createInterface({ input: child.stdout }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') console.log('  permission request', m.request?.tool_name);
  if (m.type === 'assistant') for (const c of m.message.content) { if (c.type === 'tool_use') console.log('  tool_use', c.name, JSON.stringify(c.input)); }
  if (m.type === 'result') { const u = m.usage; console.log(`  ${mode}: ${String(m.result).replace(/\s+/g, ' ').slice(0, 260)}\n  in=${u.input_tokens} cache_w=${u.cache_creation_input_tokens} cache_r=${u.cache_read_input_tokens} out=${u.output_tokens} turns=${m.num_turns}`); child.kill('SIGTERM'); }
});
child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
setTimeout(() => child.kill('SIGTERM'), 120000).unref();
