#!/usr/bin/env node
// Doubt Stack helper: a Chrome native messaging host. Chrome starts it when the side panel calls
// chrome.runtime.connectNative('com.doubtstack.helper'), and only the extension IDs listed in the
// host manifest's allowed_origins can do that. No network port is opened.
//
// stdout carries the messages (4-byte little-endian length, then JSON), so nothing else may
// write to stdout. Payloads larger than CHUNK_TARGET_BYTES are split into chunk envelopes so
// Chrome's 1 MB reply cap never drops a large Lesson. Logs go to <dataDir>/helper.log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, reconcileInterruptedTurns } from './store.mjs';
import { createBackend } from './claude-backend.mjs';
import { encodeMessages, frameJson, createChunkReassembler } from './native-framing.mjs';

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
const reassembler = createChunkReassembler();

// ---- native messaging framing (with transparent chunking below 1 MB) ----
function send(obj) {
  try {
    for (const json of encodeMessages(obj)) {
      process.stdout.write(frameJson(json));
    }
  } catch (e) {
    log(`failed to send ${obj?.type}: ${e.message}`);
    if (obj?.req) {
      const errJson = JSON.stringify({ type: 'error', req: obj.req, message: e.message });
      try { process.stdout.write(frameJson(errJson)); } catch {}
    }
  }
}

// Track active turns for periodic checkpointing and graceful shutdown recovery.
const activeState = new Map(); // `${lessonId}/${doubtId}/${turnId}` -> { lessonId, doubtId, turnId, attempt, text, tools, lastCheckpointAt, dirty }
const CHECKPOINT_MS = 1200;
let checkpointChain = Promise.resolve();

function checkpointActive(rec) {
  rec.dirty = false;
  rec.lastCheckpointAt = Date.now();
  const patch = { st: 'streaming', a: rec.text, tools: [...rec.tools] };
  checkpointChain = checkpointChain
    .then(() => store.patchTurn(rec.lessonId, rec.doubtId, rec.turnId, patch, rec.attempt))
    .catch((e) => log(`checkpoint failed: ${e.message}`));
}

let shuttingDown = false;
async function gracefulShutdown(why) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`shutting down (${why}); flushing ${activeState.size} active turn(s)`);
  const active = [...activeState.values()];
  activeState.clear();
  try {
    await Promise.race([
      Promise.allSettled(active.map((rec) =>
        store.patchTurn(
          rec.lessonId,
          rec.doubtId,
          rec.turnId,
          {
            st: 'interrupted',
            a: rec.text,
            tools: [...rec.tools],
            err: 'Interrupted when the panel closed. You can retry this question.',
          },
          rec.attempt,
        )
      )),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } catch (e) {
    log(`shutdown flush error: ${e.message}`);
  }
  backend.closeAll();
  setTimeout(() => process.exit(0), 150).unref();
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) break;
    const raw = buf.subarray(4, 4 + n).toString('utf8');
    buf = buf.subarray(4 + n);
    let parsed;
    try { parsed = JSON.parse(raw); } catch { log('bad json from chrome'); continue; }
    let msg;
    try { msg = reassembler.push(parsed); } catch (e) { log(`bad chunk from chrome: ${e.message}`); continue; }
    if (!msg) continue;
    handle(msg).catch((e) => {
      log(`handler error for ${msg.type}: ${e.stack || e.message}`);
      send({
        type: 'error',
        req: msg.req,
        code: e.code || undefined,
        filePath: e.filePath || undefined,
        message: e.message,
      });
    });
  }
});
process.stdin.on('end', () => { void gracefulShutdown('chrome closed the port'); });
process.on('SIGTERM', () => { void gracefulShutdown('SIGTERM'); });
process.on('SIGINT', () => { void gracefulShutdown('SIGINT'); });

const keyOf = (lessonId, doubtId) => {
  if (!/^[\w.-]{1,64}$/.test(String(doubtId))) throw new Error('Bad doubt id');
  return `${lessonId}/${doubtId}`;
};

async function reconcileAndSave(lesson) {
  if (!lesson) return null;
  const changed = reconcileInterruptedTurns(lesson, (lid, did, tid, att) =>
    backend.isRunning(keyOf(lid, did), tid, att)
  );
  if (changed) {
    try {
      const saved = await store.saveWithResult(lesson);
      return saved.lesson;
    } catch (e) {
      log(`reconcile save failed: ${e.message}`);
    }
  }
  return lesson;
}

async function handle(msg) {
  switch (msg.type) {
    case 'hello':
      return send({
        type: 'hello', req: msg.req,
        helperVersion: 2,
        node: process.version, nodePath: process.execPath,
        claudePath, claudeVersion: config.claudeVersion || null,
        root, configFound: !!config.claudePath,
        startedBy: process.env.DOUBTSTACK_STARTED_BY || 'chrome',
      });
    case 'lesson.find': {
      const res = await store.findBySourceWithMeta(msg.url);
      const lesson = await reconcileAndSave(res.lesson);
      return send({
        type: 'lesson',
        req: msg.req,
        lesson,
        recoveredFromBackup: res.recoveredFromBackup,
        corruptPath: res.corruptPath,
      });
    }
    case 'lesson.load': {
      const res = await store.loadWithMeta(msg.id);
      const lesson = await reconcileAndSave(res.lesson);
      return send({
        type: 'lesson',
        req: msg.req,
        lesson,
        recoveredFromBackup: res.recoveredFromBackup,
        corruptPath: res.corruptPath,
      });
    }
    case 'lesson.newId':
      return send({ type: 'lesson.id', req: msg.req, id: store.newId(msg.source) });
    case 'lesson.save': {
      const res = await store.saveWithResult(msg.lesson, msg.sourceText, {
        forDoubtUid: msg.forDoubtUid,
        forDoubtId: msg.forDoubtId,
        url: msg.snapshotUrl,
        title: msg.snapshotTitle,
      });
      return send({
        type: 'saved',
        req: msg.req,
        id: res.lesson.id,
        dir: res.dir,
        lesson: res.lesson,
        idRemap: res.idRemap,
        snapshot: res.snapshot,
      });
    }
    case 'lesson.list':
      return send({ type: 'lessons', req: msg.req, lessons: await store.list(msg.limit) });
    case 'ask': {
      const key = keyOf(msg.lessonId, msg.doubtId);
      const cwd = store.dirOf(msg.lessonId);
      fs.mkdirSync(cwd, { recursive: true });
      const activeKey = `${msg.lessonId}/${msg.doubtId}/${msg.turnId || ''}`;
      backend.ask({ ...msg, key, cwd }, (ev) => {
        if (ev.ev === 'start') {
          activeState.set(activeKey, {
            lessonId: msg.lessonId,
            doubtId: msg.doubtId,
            turnId: ev.turnId ?? msg.turnId,
            attempt: ev.attempt ?? msg.attempt ?? 1,
            text: '',
            tools: [],
            lastCheckpointAt: Date.now(),
            dirty: false,
          });
        } else if (ev.ev === 'text') {
          const rec = activeState.get(activeKey);
          if (rec) {
            rec.text += ev.text;
            rec.dirty = true;
            if (Date.now() - rec.lastCheckpointAt >= CHECKPOINT_MS) checkpointActive(rec);
          }
        } else if (ev.ev === 'tool') {
          const rec = activeState.get(activeKey);
          if (rec) {
            rec.tools.push({ name: ev.name, input: ev.input });
            rec.dirty = true;
          }
        } else if (ev.ev === 'done' || ev.ev === 'error') {
          if (!ev.busy) activeState.delete(activeKey);
        }
        send({
          type: 'ev',
          lessonId: msg.lessonId,
          doubtId: msg.doubtId,
          turnId: ev.turnId ?? msg.turnId,
          attempt: ev.attempt ?? msg.attempt ?? 1,
          ...ev,
        });
      });
      return;
    }
    case 'permission.reply':
      return backend.permissionReply(keyOf(msg.lessonId, msg.doubtId), msg.requestId, !!msg.allow, msg.turnId);
    case 'stop':
      return backend.stop(keyOf(msg.lessonId, msg.doubtId), msg.turnId);
    case 'forget':
      return backend.forget(keyOf(msg.lessonId, msg.doubtId));
    default:
      log(`unknown message type ${msg.type}`);
  }
}

log(`helper started: node=${process.version} claude=${claudePath} root=${root} config=${configPath} found=${!!config.claudePath}`);
