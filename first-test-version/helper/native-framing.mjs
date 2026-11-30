// Native messaging framing + transparent chunking below Chrome's 1 MB reply limit.
// Chrome caps messages sent from a native host to an extension at 1,048,576 bytes (1 MB).
// Payloads larger than CHUNK_TARGET_BYTES are split into UTF-8-safe JSON envelopes and
// reassembled transparently on the receiving side.
import crypto from 'node:crypto';

export const NATIVE_MAX_BYTES = 1024 * 1024;
export const CHUNK_TARGET_BYTES = 450 * 1024;

// Split a string into pieces whose JSON-encoded UTF-8 byte length stays comfortably below limit.
// Uses conservative ASCII-vs-multibyte slicing without breaking surrogate pairs.
export function splitForChunking(str, maxBytes = CHUNK_TARGET_BYTES) {
  const parts = [];
  let i = 0;
  while (i < str.length) {
    // Upper bound on characters: JSON escaping can expand quotes/backslashes/newlines up to 2x,
    // and UTF-8 up to 4 bytes/char, so start with a safe estimate and adjust by measured bytes.
    let end = Math.min(str.length, i + Math.floor(maxBytes / 2));
    if (end <= i) end = i + 1;
    // Never split a UTF-16 surrogate pair.
    if (end < str.length) {
      const code = str.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end--;
    }
    let slice = str.slice(i, end);
    let encodedBytes = Buffer.byteLength(JSON.stringify(slice), 'utf8');
    while (encodedBytes > maxBytes && end > i + 1) {
      end = i + Math.max(1, Math.floor((end - i) * (maxBytes / encodedBytes) * 0.9));
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end--;
      }
      slice = str.slice(i, end);
      encodedBytes = Buffer.byteLength(JSON.stringify(slice), 'utf8');
    }
    parts.push(slice);
    i = end;
  }
  return parts;
}

export function encodeMessages(obj, maxBytes = CHUNK_TARGET_BYTES) {
  const json = JSON.stringify(obj);
  if (Buffer.byteLength(json, 'utf8') <= maxBytes) {
    return [json];
  }
  const chunkId = crypto.randomUUID();
  // Reserve 1 KB for the chunk envelope metadata.
  const pieces = splitForChunking(json, Math.max(1024, maxBytes - 1024));
  return pieces.map((data, index) => JSON.stringify({
    type: 'chunk',
    chunkId,
    index,
    total: pieces.length,
    data,
  }));
}

export function frameJson(jsonStr) {
  const body = Buffer.from(jsonStr, 'utf8');
  if (body.length > NATIVE_MAX_BYTES) {
    throw new Error(`Native message frame exceeded 1 MB (${body.length} bytes)`);
  }
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

export function createChunkReassembler() {
  const pending = new Map(); // chunkId -> { total, parts, count }
  return {
    push(msg) {
      if (!msg || msg.type !== 'chunk') return msg;
      const { chunkId, index, total, data } = msg;
      if (!chunkId || !Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 0 || index >= total) {
        return null;
      }
      let rec = pending.get(chunkId);
      if (!rec) {
        rec = { total, parts: new Array(total), count: 0 };
        pending.set(chunkId, rec);
      }
      if (rec.parts[index] === undefined) rec.count++;
      rec.parts[index] = String(data ?? '');
      if (rec.count < rec.total) return null;
      pending.delete(chunkId);
      return JSON.parse(rec.parts.join(''));
    },
    clear() { pending.clear(); },
  };
}
