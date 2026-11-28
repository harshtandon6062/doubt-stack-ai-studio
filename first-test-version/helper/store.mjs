// All saving code lives here. Lessons are folders under the root (default ~/DoubtStack):
//   <root>/<lessonId>/lesson.json   the Lesson: source, doubts, turns
//   <root>/<lessonId>/source.txt    the page text as last captured (the tutor may Read it)
// A Lesson started from a Source is found again by the hash of its URL, which ends the folder name.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,95}$/;

export function sourceKey(url) {
  let u = String(url || '');
  try {
    const p = new URL(u);
    p.hash = '';
    // Tracking parameters don't make a different Source.
    for (const k of [...p.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/.test(k)) p.searchParams.delete(k);
    u = p.toString();
  } catch {}
  return crypto.createHash('sha256').update(u).digest('hex').slice(0, 10);
}

function slug(s) {
  return String(s || 'lesson').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'lesson';
}

export function createStore(root) {
  const dirOf = (id) => {
    if (!ID_RE.test(id)) throw new Error(`Bad lesson id: ${id}`);
    return path.join(root, id);
  };

  async function writeAtomic(file, data) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }

  async function findBySource(url) {
    const key = sourceKey(url);
    let names = [];
    try { names = await fs.readdir(root); } catch { return null; }
    const hit = names.find((n) => n.endsWith('-' + key));
    return hit ? load(hit) : null;
  }

  async function load(id) {
    try {
      return JSON.parse(await fs.readFile(path.join(dirOf(id), 'lesson.json'), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  function newId(source) {
    const day = new Date().toISOString().slice(0, 10);
    return `${day}-${slug(source.title || source.url)}-${sourceKey(source.url)}`;
  }

  async function save(lesson, sourceText) {
    const dir = dirOf(lesson.id);
    await fs.mkdir(dir, { recursive: true });
    lesson.updated = new Date().toISOString();
    await writeAtomic(path.join(dir, 'lesson.json'), JSON.stringify(lesson, null, 2));
    if (typeof sourceText === 'string' && sourceText.length) await writeAtomic(path.join(dir, 'source.txt'), sourceText);
    return dir;
  }

  async function list(limit = 20) {
    let names = [];
    try { names = await fs.readdir(root); } catch { return []; }
    const out = [];
    for (const n of names) {
      if (!ID_RE.test(n)) continue;
      const l = await load(n).catch(() => null);
      if (l) out.push({ id: l.id, title: l.title, url: l.source?.url, updated: l.updated, doubts: (l.doubts || []).length });
    }
    out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    return out.slice(0, limit);
  }

  return { root, dirOf, findBySource, load, save, list, newId };
}
