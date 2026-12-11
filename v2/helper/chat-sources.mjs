// Chat extraction lives at external boundaries. Never opens the T3 database for writing.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const defaultT3Path = async () => {
  const installed = path.join(os.homedir(), '.t3/bin/t3');
  return await fs.access(installed).then(() => installed, () => 't3');
};

export function t3ThreadId(url) {
  try {
    const u = new URL(url);
    if (!['app.t3.codes', 'localhost', '127.0.0.1'].includes(u.hostname) && u.protocol !== 't3:') return null;
    return /\/threads\/(?:[^/]+\/)?([a-f0-9-]{36})(?:\/|$)/i.exec(u.pathname)?.[1] || null;
  } catch { return null; }
}

async function readTurnItems(dbFile, threadId) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    // Table and column identifiers come from fixed allowlists, never page input.
    for (const table of ['turn_items', 'orchestration_v2_projection_turn_items']) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
      if (!columns.includes('thread_id') || !columns.includes('payload_json')) continue;
      const order = columns.includes('ordinal') ? ' ORDER BY ordinal' : '';
      return db.prepare(`SELECT * FROM ${table} WHERE thread_id = ?${order}`).all(threadId);
    }
    throw new Error('Unrecognized T3 tool history schema');
  } finally { db.close(); }
}

export async function extractT3({ url, t3Path, dbFile = path.join(os.homedir(), '.t3/userdata/statev2.sqlite'), env = process.env }) {
  const id = t3ThreadId(url);
  if (!id) throw new Error('Open a T3 thread before loading its conversation.');
  let data;
  try {
    const { stdout } = await exec(t3Path || await defaultT3Path(), ['thread', 'show', id, '--json'], { env, timeout: 30000, maxBuffer: 128 * 1024 * 1024 });
    data = JSON.parse(stdout);
  } catch { throw new Error('T3 could not read this thread. Check the configured T3 executable; you can still study the page snapshot.'); }
  if (data.error || !Array.isArray(data.messages)) throw new Error('T3 could not read this thread. You can still study the page snapshot.');
  const messages = data.messages.map(m => `## ${m.role || 'message'}\n${typeof m.text === 'string' ? m.text : JSON.stringify(m)}`);
  let tools = [], warning = null;
  try { tools = await readTurnItems(dbFile, id); }
  catch { warning = 'T3 tool history is unavailable. Saved the CLI conversation; you can still study it.'; }
  const text = [`# ${data.thread?.title || 'T3 conversation'}`, ...messages,
    ...(tools.length ? ['# Tool calls, commands, diffs, thinking and attachments', ...tools.map(t => {
      let payload; try { payload = JSON.stringify(JSON.parse(t.payload_json), null, 2); } catch { payload = t.payload_json; }
      return `## ${t.type || 'turn item'}\n${payload}`;
    })] : [])].join('\n\n');
  return { text, title: data.thread?.title || 'T3 conversation', warning };
}

export async function saveChatCapture({ store, lessonId, capture, additional = false }) {
  if (!capture || typeof capture.text !== 'string' || !capture.text.trim()) throw new Error('The conversation was empty. Keep the page snapshot or try again.');
  const citations = [...new Set((capture.citations || []).filter(value => {
    try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; }
  }))];
  if (additional) {
    const { attachLibraryItem } = await import('./library.mjs');
    const { lesson, result: item } = await store.updateLesson(lessonId, (l, dir) => attachLibraryItem({
      lesson: l, lessonDir: dir, item: { kind: 'chat', content: capture.text, title: capture.title, url: capture.url, citations },
    }));
    return { lesson, item };
  }
  // Save under the ordinary snapshot path: huge Chats use the same section index/window as any Source.
  const lesson = await store.load(lessonId);
  if (!lesson) throw new Error('This Lesson is no longer available.');
  lesson.chatCitations = [...new Set([...(lesson.chatCitations || []), ...citations])];
  lesson.privacy = 'private';
  return store.saveWithResult(lesson, capture.text, { url: capture.url, title: capture.title, citations, captureKind: t3ThreadId(capture.url) ? 't3-full' : 'chat-full' });
}
