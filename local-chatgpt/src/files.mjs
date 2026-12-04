import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from './auth.mjs';

export const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
const TYPES = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
};
const TEXT = new Set('txt text md markdown csv tsv json jsonl yaml yml toml xml html htm css js jsx ts tsx mjs cjs py java c cc cpp h hpp cs go rs rb php sql sh bash zsh log tex rst srt vtt ipynb'.split(' '));
export const validSession = id => typeof id === 'string' && /^(s[a-zA-Z0-9_-]+|draft-[a-f0-9-]{36})$/.test(id);
export function createFiles(storage) {
  let index = storage.read('files.json', []);
  const directory = path.join(storage.directory, 'attachments');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.chmodSync(directory, 0o700);
  const save = () => storage.write('files.json', index);
  const filePath = id => path.join(directory, id + '.json');
  function list(sessionId) {
    if (!validSession(sessionId)) throw new AppError('Invalid attachment topic.');
    return index.filter(f => f.sessionId === sessionId).map(({ id, name, size, mime }) => ({ id, name, size, mime }));
  }
  function add({ sessionId, name, data }) {
    const existing = list(sessionId);
    if (typeof name !== 'string' || !name.trim() || name.length > 240 || /[\\/\x00-\x1f]/.test(name)) throw new AppError('Choose a file with a simple filename.');
    const extension = name.toLowerCase().split('.').pop();
    const mime = TYPES[extension] || (TEXT.has(extension) ? 'text/plain' : null);
    if (!mime) throw new AppError('Choose a PDF, Office document, image, text, or code file.', { code: 'unsupported_file' });
    if (typeof data !== 'string' || data.length > Math.ceil(MAX_FILE / 3) * 4 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new AppError('The file data is invalid or exceeds 10 MiB.', { status: 413, code: 'file_too_large' });
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > MAX_FILE) throw new AppError('Files must contain data and be at most 10 MiB.', { code: 'file_too_large' });
    if (existing.length >= 10 || existing.reduce((sum, f) => sum + f.size, 0) + bytes.length > MAX_TOTAL) throw new AppError('A lesson can hold up to 10 files and 20 MiB total.', { code: 'attachment_limit' });
    const file = { id: randomUUID(), sessionId, name, size: bytes.length, mime };
    storage.write('attachments/' + file.id + '.json', { data });
    index.push(file); save(); return list(sessionId);
  }
  function remove(sessionId, id) {
    list(sessionId);
    const found = index.find(f => f.sessionId === sessionId && f.id === id);
    if (!found) throw new AppError('Attachment was not found.', { status: 404 });
    index = index.filter(f => f !== found); save(); fs.rmSync(filePath(found.id), { force: true }); return list(sessionId);
  }
  function move(from, to) {
    const old = list(from); const target = list(to);
    if (old.length + target.length > 10 || [...old, ...target].reduce((sum,f) => sum + f.size, 0) > MAX_TOTAL) throw new AppError('Too many attached files for this lesson.');
    for (const file of index) if (file.sessionId === from) file.sessionId = to;
    save(); return list(to);
  }
  function removeSession(sessionId) { for (const file of list(sessionId)) remove(sessionId, file.id); }
  function input(sessionId, messages) {
    if (!sessionId) return messages;
    const files = list(sessionId);
    if (!files.length) return messages;
    const content = [{ type: 'input_text', text: messages[0].content }];
    for (const file of files) {
      const { data } = storage.read('attachments/' + file.id + '.json', {});
      if (!data) throw new AppError('A saved attachment is missing. Remove it and attach the file again.');
      if (file.mime === 'text/plain') content.push({ type: 'input_text', text: `Attached file: ${file.name}\n<attached_file>\n${Buffer.from(data, 'base64').toString('utf8')}\n</attached_file>` });
      else if (file.mime.startsWith('image/')) content.push({ type: 'input_image', image_url: `data:${file.mime};base64,${data}` });
      else content.push({ type: 'input_file', filename: file.name, file_data: `data:${file.mime};base64,${data}` });
    }
    return [{ ...messages[0], content }, ...messages.slice(1)];
  }
  return { list, add, remove, move, removeSession, input };
}
