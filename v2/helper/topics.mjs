// Helper-owned Topic registry. The root lock serializes registry + assignment mutations
// across native hosts; Lesson .locks still protect individual checkpoint saves.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeSourceUrl } from './source-url.mjs';

const normalize = value => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function createTopics({ store, matchTitle }) {
  const file = path.join(store.root, 'topics.json');
  const lock = path.join(store.root, '.topics.lock');
  async function locked(fn) {
    await fs.mkdir(store.root, { recursive: true });
    const deadline = Date.now() + 12000;
    while (true) {
      try {
        const handle = await fs.open(lock, 'wx');
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }));
        await handle.close();
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try {
          const info = JSON.parse(await fs.readFile(lock, 'utf8'));
          if ((!alive(info.pid)) || Date.now() - info.at > 60000) { await fs.unlink(lock); continue; }
        } catch (error) {
          if (error.code === 'ENOENT') continue;
          if (Date.now() - (await fs.stat(lock)).mtimeMs > 60000) { await fs.unlink(lock); continue; }
        }
        if (Date.now() > deadline) throw new Error('Topic registry is busy. Try again.');
        await new Promise(r => setTimeout(r, 20));
      }
    }
    try { return await fn(); } finally { await fs.unlink(lock).catch(() => {}); }
  }
  async function read() {
    let data;
    try { data = JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return []; throw new Error('Could not read topics.json. Repair the Topic registry before editing it.'); }
    if (!Array.isArray(data) || data.some(t => !/^topic-[a-f0-9-]+$/.test(t?.id) || !normalize(t.name) || (!Number.isInteger(t.order) || t.order < 0))
      || new Set(data.map(t => t.id)).size !== data.length || new Set(data.map(t => t.order)).size !== data.length || new Set(data.map(t => normalize(t.name).toLowerCase())).size !== data.length) {
      throw new Error('Invalid Topic registry. Repair topics.json before editing it.');
    }
    return data.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }
  async function write(topics) {
    const next = topics.map((t, order) => ({ ...t, order }));
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const handle = await fs.open(temp, 'wx');
    try { await handle.writeFile(JSON.stringify(next, null, 2)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temp, file);
    return next;
  }
  function requireTopic(topics, id) {
    if (id !== null && !topics.some(t => t.id === id)) throw new Error('Topic no longer exists. Choose another Topic.');
  }
  function nameFor(topics, name, exceptId = null) {
    const value = normalize(name);
    if (!value || value.length > 100) throw new Error('Topic name must contain 1–100 characters.');
    if (topics.some(t => t.id !== exceptId && t.name.toLowerCase() === value.toLowerCase())) throw new Error('A Topic with that name already exists.');
    return value;
  }
  async function assignUnlocked(topics, { lessonId, topicId = null, automatic = false, expectedRev }) {
    requireTopic(topics, topicId);
    return (await store.updateLesson(lessonId, lesson => {
      if (automatic && (lesson.topicSetupDone || (expectedRev != null && Number(lesson.topicRev || 0) !== expectedRev))) return;
      lesson.topicId = topicId;
      lesson.topicRev = Number(lesson.topicRev || 0) + 1;
      if (!automatic) lesson.topicSetupDone = true;
    })).lesson;
  }
  const list = () => read();
  const create = name => locked(async () => {
    const topics = await read();
    const topic = { id: 'topic-' + crypto.randomUUID(), name: nameFor(topics, name), order: topics.length };
    await write([...topics, topic]); return topic;
  });
  const rename = (id, name) => locked(async () => {
    const topics = await read(); requireTopic(topics, id);
    const topic = topics.find(t => t.id === id);
    if (!topic) throw new Error('Topic no longer exists.');
    topic.name = nameFor(topics, name, id); await write(topics); return topic;
  });
  const reorder = ids => locked(async () => {
    const topics = await read();
    if (!Array.isArray(ids) || ids.length !== topics.length || new Set(ids).size !== topics.length || ids.some(id => !topics.some(t => t.id === id))) throw new Error('Supply each Topic ID once.');
    return write(ids.map(id => topics.find(t => t.id === id)));
  });
  const remove = id => locked(async () => {
    const topics = await read();
    if (typeof id !== 'string') throw new Error('Choose a Topic to delete.');
    requireTopic(topics, id);
    const next = topics.filter(t => t.id !== id);
    // Clear assignments before removing the ID. A crash leaves a valid registry.
    for (const meta of await store.list(Infinity)) if (meta.topicId === id) await assignUnlocked(topics, { lessonId: meta.id, topicId: null });
    return write(next);
  });
  const assign = opts => locked(async () => assignUnlocked(await read(), opts));
  async function prepareLesson(disk, incoming) {
    // Assignments are helper-authoritative after creation. A stale window cannot
    // restore an old choice, including after a Topic has been deleted/unassigned.
    if (disk) {
      incoming.topicId = disk.topicId ?? null;
      incoming.topicRev = Number(disk.topicRev || 0);
      incoming.topicSetupDone = !!disk.topicSetupDone;
      return;
    }
    const topics = await read();
    incoming.topicId = topics.some(t => t.id === incoming.topicId) ? incoming.topicId : null;
    incoming.topicRev = 1;
    incoming.topicSetupDone = !!incoming.topicSetupDone;
  }
  async function suggest({ source = {}, inheritFromLessonId, originLink } = {}) {
    const topics = await read();
    const valid = id => topics.some(t => t.id === id) ? id : null;
    const parentId = inheritFromLessonId || originLink?.lessonId || source.originLink?.lessonId;
    if (parentId) {
      const parent = await store.load(parentId);
      if (parent) return { topicId: valid(parent.topicId), reason: 'inherited' };
    }
    if (!topics.length) return { topicId: null, reason: 'none' };
    const history = await store.list(Infinity);
    const url = normalizeSourceUrl(source.url);
    let earlier = history.find(l => normalizeSourceUrl(l.url) === url && valid(l.topicId));
    // Chats match their canonical conversation, never an unrelated viewer URL.
    const site = value => { try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? u.hostname : null; } catch { return null; } };
    const chat = /(^|\.)(claude\.ai|chatgpt\.com|chat\.openai\.com|gemini\.google\.com|aistudio\.google\.com)$/;
    const host = site(url);
    if (!earlier && host && source.kind !== 'chat' && !chat.test(host)) earlier = history.find(l => site(l.url) === host && valid(l.topicId));
    if (earlier) return { topicId: earlier.topicId, reason: 'history' };
    let selected = null;
    try {
      const raw = await matchTitle({ title: String(source.title || '').slice(0, 2000), topics });
      const parsed = JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      selected = parsed?.topicId;
    } catch {}
    // Recheck after the model: deleting a Topic while it runs must win.
    const current = await read();
    return { topicId: current.some(t => t.id === selected) ? selected : null, reason: 'match' };
  }
  return { list, create, rename, reorder, remove, assign, prepareLesson, suggest, withRegistryLock: locked };
}
