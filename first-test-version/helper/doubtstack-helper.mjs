#!/usr/bin/env node
// Doubt Stack helper: a Chrome native messaging host. Chrome starts it when the side panel calls
// chrome.runtime.connectNative('com.doubtstack.helper'), and only the extension IDs listed in the
// host manifest's allowed_origins can do that. No network port is opened.
//
// stdout carries the messages (4-byte little-endian length, then JSON), so nothing else may
// write to stdout. Logs go to <dataDir>/helper.log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.mjs';
import { createBackend } from './claude-backend.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.env.DOUBTSTACK_CONFIG || path.join(here, '..', 'config.json');
let config = {};
try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
const dataDir = path.dirname(configPath);
const root = config.root || path.join(os.homedir(), 'DoubtStack');
fs.mkdirSync(root, { recursive: true });

const logFile = path.join(dataDir, 'helper.log');
function log(msg) {
  try { fs.appendFileSync(logFile, `${new Date().toISOString()} [${process.pid}] ${msg}\n`); } catch {}
}
console.log = console.info = console.warn = console.error = (...a) => log(a.join(' '));

// Chrome starts us without the shell's nvm PATH, so every path is absolute and PATH is rebuilt.
const env = { ...process.env, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
env.PATH = [path.dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin', env.PATH || ''].join(':');
const claudePath = config.claudePath || 'claude';

const store = createStore(root);
const backend = createBackend({ claudePath, log, env });

// ---- native messaging framing ----
function send(obj) {
  const body = Buffer.from(JSON.stringify(obj));
  if (body.length > 1024 * 1024) {
    log(`dropping oversized message (${body.length} bytes) of type ${obj.type}`);
    obj = { type: 'error', req: obj.req, message: 'A reply was too large for Chrome (over 1 MB).' };
    return send(obj);
  }
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) break;
    const raw = buf.subarray(4, 4 + n).toString('utf8');
    buf = buf.subarray(4 + n);
    let msg;
    try { msg = JSON.parse(raw); } catch { log('bad json from chrome'); continue; }
    handle(msg).catch((e) => {
      log(`handler error for ${msg.type}: ${e.stack || e.message}`);
      send({ type: 'error', req: msg.req, message: e.message });
    });
  }
});
process.stdin.on('end', () => { log('chrome closed the port'); backend.closeAll(); setTimeout(() => process.exit(0), 2000).unref(); });
process.on('SIGTERM', () => { backend.closeAll(); process.exit(0); });

const keyOf = (lessonId, doubtId) => {
  if (!/^[\w.-]{1,64}$/.test(String(doubtId))) throw new Error('Bad doubt id');
  return `${lessonId}/${doubtId}`;
};

async function handle(msg) {
  switch (msg.type) {
    case 'hello':
      return send({
        type: 'hello', req: msg.req,
        helperVersion: 1,
        node: process.version, nodePath: process.execPath,
        claudePath, claudeVersion: config.claudeVersion || null,
        root, configFound: !!config.claudePath,
        startedBy: process.env.DOUBTSTACK_STARTED_BY || 'chrome',
      });
    case 'lesson.find':
      return send({ type: 'lesson', req: msg.req, lesson: await store.findBySource(msg.url) });
    case 'lesson.newId':
      return send({ type: 'lesson.id', req: msg.req, id: store.newId(msg.source) });
    case 'lesson.save': {
      const dir = await store.save(msg.lesson, msg.sourceText);
      return send({ type: 'saved', req: msg.req, id: msg.lesson.id, dir });
    }
    case 'lesson.list':
      return send({ type: 'lessons', req: msg.req, lessons: await store.list(msg.limit) });
    case 'ask': {
      const key = keyOf(msg.lessonId, msg.doubtId);
      const cwd = store.dirOf(msg.lessonId);
      fs.mkdirSync(cwd, { recursive: true });
      backend.ask({ ...msg, key, cwd }, (ev) => send({ type: 'ev', lessonId: msg.lessonId, doubtId: msg.doubtId, ...ev }));
      return;
    }
    case 'permission.reply':
      return backend.permissionReply(keyOf(msg.lessonId, msg.doubtId), msg.requestId, !!msg.allow);
    case 'stop':
      return backend.stop(keyOf(msg.lessonId, msg.doubtId));
    case 'forget':
      return backend.forget(keyOf(msg.lessonId, msg.doubtId));
    default:
      log(`unknown message type ${msg.type}`);
  }
}

log(`helper started: node=${process.version} claude=${claudePath} root=${root} config=${configPath} found=${!!config.claudePath}`);
