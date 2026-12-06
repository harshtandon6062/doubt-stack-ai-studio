// Picture Anchors on the helper side (ticket 07).
//
// - Persists a captured PNG (sent once by the extension as a data URL on the Doubt's anchor)
//   into <lessonDir>/pictures/pic-N.png, assigns the stable handle `@pic-N`, and adds a
//   Lesson library entry titled "Picture N". The data URL never reaches lesson.json.
// - Builds the inline base64 image block that goes into the Tutor's stream-json message
//   (right before the uncached tail), plus the tail text that describes the picture.
// - Parses the one-line "Picture title: …" the Tutor writes while answering the first Doubt
//   that uses an untitled picture, so titling costs no extra model call.
// - Merges library entries across Chrome windows (newest title wins, handles never change).
import fs from 'node:fs/promises';
import path from 'node:path';

export const PICTURES_DIR = 'pictures';
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HANDLE_RE = /^@pic-(\d{1,6})$/;
const TITLE_LINE_RE = /^\s*(?:\*\*|__|\*)?\s*Picture title\s*(?:\*\*|__|\*)?\s*:\s*(?:\*\*|__|\*)?\s*(.+?)\s*(?:\*\*|__|\*)?\s*$/i;

const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? t.slice(0, n) + '…' : t;
};

export function isPictureAnchor(anchor) {
  return !!(anchor && anchor.kind === 'picture' && anchor.picture && typeof anchor.picture === 'object');
}

export function handleNumber(handle) {
  const m = HANDLE_RE.exec(String(handle || ''));
  return m ? Number(m[1]) : 0;
}

export function cleanPictureTitle(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^["'“”‘’`]+|["'“”‘’`.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

// Decode `data:image/png;base64,...` and verify it really is a PNG of sane size.
export function decodePngDataUrl(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('Picture must be a PNG data URL.');
  const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
  if (buf.length < PNG_SIGNATURE.length || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Picture data is not a valid PNG.');
  }
  if (buf.length > MAX_PICTURE_BYTES) throw new Error('Picture is larger than 8 MB. Snip a smaller region.');
  return buf;
}

export function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function titleStamp(entry) {
  return String(entry?.titleUpdatedAt || '');
}

// Union of library entries keyed by handle. The newer title wins; everything else keeps disk values.
export function mergeLibrary(diskLib, incLib) {
  const out = Array.isArray(diskLib) ? diskLib.map((e) => ({ ...e })) : [];
  if (!Array.isArray(incLib)) return out;
  const byHandle = new Map(out.map((e) => [e.handle, e]));
  for (const inc of incLib) {
    if (!inc || typeof inc.handle !== 'string') continue;
    const cur = byHandle.get(inc.handle);
    if (!cur) {
      const copy = { ...inc };
      out.push(copy);
      byHandle.set(copy.handle, copy);
      continue;
    }
    if (titleStamp(inc) > titleStamp(cur)) {
      cur.title = inc.title;
      cur.titleSource = inc.titleSource;
      cur.titleUpdatedAt = inc.titleUpdatedAt;
    }
  }
  return out;
}

function pictureEntries(lesson) {
  return (lesson?.library || []).filter((e) => e?.kind === 'picture');
}

export function findPictureEntry(lesson, { handle = null, captureId = null } = {}) {
  for (const e of pictureEntries(lesson)) {
    if (handle && e.handle === handle) return e;
    if (captureId && e.captureId === captureId) return e;
  }
  return null;
}

async function nextFreeNumber(dir, libs) {
  let max = 0;
  for (const lib of libs) for (const e of lib || []) max = Math.max(max, handleNumber(e?.handle));
  try {
    for (const f of await fs.readdir(path.join(dir, PICTURES_DIR))) {
      const m = /^pic-(\d+)\.png$/.exec(f);
      if (m) max = Math.max(max, Number(m[1]));
    }
  } catch {}
  return max + 1;
}

// Called inside the Lesson lock before merging an incoming save with disk.
// Writes any pending picture (anchor.picture.dataUrl) once, assigns its @pic-N handle,
// and strips the data URL so it never lands in lesson.json. Idempotent per captureId.
export async function persistPendingPictures(incoming, disk, dir) {
  const created = [];
  if (!incoming || !Array.isArray(incoming.doubts)) return created;
  for (const d of incoming.doubts) {
    const pic = d?.anchor?.kind === 'picture' ? d.anchor.picture : null;
    if (!pic || typeof pic !== 'object') continue;
    if (!pic.dataUrl) {
      if (!pic.handle && pic.captureId) {
        const known = findPictureEntry(disk, { captureId: pic.captureId }) || findPictureEntry(incoming, { captureId: pic.captureId });
        if (known) Object.assign(pic, { handle: known.handle, path: known.path });
      }
      continue;
    }
    const known = pic.captureId
      ? (findPictureEntry(disk, { captureId: pic.captureId }) || findPictureEntry(incoming, { captureId: pic.captureId }))
      : null;
    if (known) {
      delete pic.dataUrl;
      Object.assign(pic, { handle: known.handle, path: known.path });
      continue;
    }
    const buf = decodePngDataUrl(pic.dataUrl);
    await fs.mkdir(path.join(dir, PICTURES_DIR), { recursive: true });
    let n = await nextFreeNumber(dir, [disk?.library, incoming.library]);
    let rel;
    for (;;) {
      rel = `${PICTURES_DIR}/pic-${n}.png`;
      try {
        await fs.writeFile(path.join(dir, rel), buf, { flag: 'wx' });
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        n++;
      }
    }
    const size = pngSize(buf) || {};
    const entry = {
      handle: `@pic-${n}`,
      kind: 'picture',
      title: `Picture ${n}`,
      titleSource: 'auto',
      titleUpdatedAt: '',
      path: rel,
      captureId: pic.captureId || null,
      capturedAt: pic.capturedAt || new Date().toISOString(),
      width: size.width || pic.width || null,
      height: size.height || pic.height || null,
      sourceUrl: incoming.source?.url || null,
      private: !!incoming.private,
    };
    incoming.library = Array.isArray(incoming.library) ? incoming.library : [];
    incoming.library.push(entry);
    delete pic.dataUrl;
    Object.assign(pic, { handle: entry.handle, path: entry.path });
    created.push(entry);
  }
  return created;
}

// Fill in handle/path for an anchor that may still carry the transient data URL.
export function resolvePictureAnchor(anchor, lesson) {
  if (!isPictureAnchor(anchor)) return anchor;
  const pic = { ...anchor.picture };
  delete pic.dataUrl;
  if (!pic.handle) {
    const e = findPictureEntry(lesson, { captureId: pic.captureId });
    if (e) Object.assign(pic, { handle: e.handle, path: e.path });
  }
  const entry = pic.handle ? findPictureEntry(lesson, { handle: pic.handle }) : null;
  if (entry) {
    pic.title = entry.title;
    pic.needsTitle = entry.titleSource === 'auto';
    pic.path = entry.path;
  }
  return { ...anchor, picture: pic };
}

function safePicturePath(dir, rel) {
  const full = path.resolve(dir, String(rel || ''));
  const base = path.resolve(dir, PICTURES_DIR) + path.sep;
  if (!full.startsWith(base) || !full.endsWith('.png')) throw new Error('Bad picture path.');
  return full;
}

export async function readPicture(dir, rel) {
  return fs.readFile(safePicturePath(dir, rel));
}

// Inline base64 image block for the Tutor's stream-json user message.
export async function buildPictureImageBlock(dir, anchor) {
  if (!isPictureAnchor(anchor) || !anchor.picture.path) return null;
  const buf = await readPicture(dir, anchor.picture.path);
  return { type: 'image', source: { type: 'base64', media_type: 'image/png', data: buf.toString('base64') } };
}

// Insert the image right before the final (uncached tail) text block.
export function withPictureBlock(contentBlocks, imageBlock) {
  if (!imageBlock || !Array.isArray(contentBlocks) || !contentBlocks.length) return contentBlocks;
  const out = contentBlocks.slice();
  out.splice(out.length - 1, 0, imageBlock);
  return out;
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = (s - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${r}`;
}

// Tail text for a picture Anchor (used by prompt.mjs in place of <passage>).
export function pictureAnchorText(anchor) {
  const pic = anchor?.picture || {};
  const parts = [];
  const what = {
    img: 'an image',
    svg: 'an SVG diagram',
    canvas: 'a canvas chart or drawing',
    video: 'a frame of a video',
  }[pic.elementKind] || 'a region of the page';
  const handle = pic.handle || 'the picture';
  const titled = pic.title && !pic.needsTitle ? ` titled "${clip(pic.title, 80)}"` : '';
  parts.push(`The student is asking about ${handle}${titled}: ${pic.mode === 'snip' ? 'a snip box over' : 'the whole of'} ${what} on the page. The picture is attached above this message.`);
  if (pic.element?.label) parts.push(`Element label: ${clip(pic.element.label, 300)}`);
  if (Array.isArray(pic.svgLabels) && pic.svgLabels.length) {
    parts.push(`<svg-labels>\n${clip(pic.svgLabels.join('\n'), 2000)}\n</svg-labels>`);
  }
  if (pic.videoTime != null && Number.isFinite(Number(pic.videoTime))) {
    const dur = pic.videoDuration != null && Number.isFinite(Number(pic.videoDuration)) ? ` of ${fmtTime(pic.videoDuration)}` : '';
    parts.push(`Video timestamp: ${fmtTime(pic.videoTime)}${dur} (${Number(pic.videoTime).toFixed(2)} s).`);
  }
  if (anchor.paragraph) parts.push(`<nearby-text>\n${clip(anchor.paragraph, 2000)}\n</nearby-text>`);
  if (anchor.after) parts.push(`<after>\n${clip(anchor.after, 600)}\n</after>`);
  if (pic.needsTitle) {
    parts.push(`This picture has no title yet. On its own line just before the Takeaway line, write "Picture title: <a short descriptive title, 2 to 6 words>".`);
  }
  return parts.join('\n\n');
}

// Pull a trailing "Picture title: …" line out of the Tutor's answer (after Takeaway parsing).
export function extractPictureTitle(text) {
  const raw = String(text ?? '');
  const lines = raw.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = TITLE_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const title = cleanPictureTitle(m[1]);
    lines.splice(i, 1);
    const stripped = lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
    return { text: stripped, title };
  }
  return { text: raw, title: '' };
}

// Update a library entry's title under the Lesson lock via store.saveWithResult's prepare hook.
// source: 'tutor' (only replaces an auto title) | 'student' (always replaces).
export async function setPictureTitle(store, lessonId, handle, title, source = 'student') {
  const clean = cleanPictureTitle(title);
  if (!clean) throw new Error('Picture title cannot be empty.');
  const lesson = await store.load(lessonId);
  if (!lesson) throw new Error('Lesson not found.');
  let applied = null;
  const res = await store.saveWithResult(lesson, null, {
    prepare: (disk, incoming) => {
      const base = disk || incoming;
      const cur = findPictureEntry(base, { handle });
      if (!cur) throw new Error(`No picture ${handle} in this Lesson.`);
      if (source === 'tutor' && cur.titleSource !== 'auto') return;
      const at = new Date().toISOString();
      incoming.library = mergeLibrary(base.library, incoming.library);
      const target = findPictureEntry(incoming, { handle });
      Object.assign(target, { title: clean, titleSource: source, titleUpdatedAt: at > titleStamp(cur) ? at : titleStamp(cur) + '1' });
      applied = { ...target };
    },
  });
  return { entry: applied || findPictureEntry(res.lesson, { handle }), lesson: res.lesson };
}
