#!/usr/bin/env node
// Doubt Stack v2 helper: a Chrome native messaging host.
// Chrome starts it when the extension calls chrome.runtime.connectNative('com.doubtstack.helper'),
// and only the extension IDs listed in the host manifest's allowed_origins can connect.
// No localhost HTTP or WebSocket port is opened.
//
// stdout carries 4-byte little-endian length-prefixed UTF-8 JSON frames exclusively.
// Payloads larger than CHUNK_TARGET_BYTES are chunked transparently in both directions.
// Logs go to <dataDir>/helper.log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, reconcileInterruptedTurns } from './store.mjs';
import { createTutorBackend, DEFAULT_MODEL, DEFAULT_TOOLS, BTW_TOOLS } from './tutor-backend.mjs';
import { encodeMessages, frameJson, createChunkReassembler } from './native-framing.mjs';
import {
  DEFAULT_TOKEN_BUDGET,
  buildSystemPrompt,
  buildPromptPayload,
  isWarmPrefixCompatible,
  buildWarmFollowupBlocks,
  stripCacheMarkers,
} from './prompt.mjs';
import * as pictures from './pictures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.env.DOUBTSTACK_CONFIG || path.join(here, '..', 'config.json');
let config = {};
try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
const root = process.env.DOUBTSTACK_DIR || process.env.DOUBTSTACK_ROOT || config.root || path.join(os.homedir(), 'DoubtStack');
const dataDir = process.env.DOUBTSTACK_DATA || (process.env.DOUBTSTACK_DIR ? root : path.dirname(configPath));
fs.mkdirSync(root, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const logFile = path.join(dataDir, 'helper.log');
function log(msg) {
  try { fs.appendFileSync(logFile, `${new Date().toISOString()} [${process.pid}] ${msg}\n`); } catch {}
}
console.log = console.info = console.warn = console.error = (...a) => log(a.join(' '));

// Chrome starts native hosts without shell nvm PATH, so rebuild PATH explicitly.
const env = { ...process.env };
env.PATH = [path.dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin', env.PATH || ''].join(':');
const claudePath = config.claudePath || process.env.DOUBTSTACK_CLAUDE_BIN || 'claude';

const maxLive = Number(process.env.DOUBTSTACK_MAX_LIVE || config.maxLive || 4);
const idleMs = Number(process.env.DOUBTSTACK_IDLE_MS || config.idleMs || 10 * 60 * 1000);
const idleCheckMs = Number(process.env.DOUBTSTACK_IDLE_CHECK_MS || 60_000);

const store = createStore(root);
const backend = createTutorBackend({ claudePath, log, env, maxLive, idleMs, idleCheckMs });
const reassembler = createChunkReassembler();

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

// Track active Turns for periodic checkpointing and graceful shutdown recovery.
const activeState = new Map(); // `${lessonId}/${doubtId}/${turnId}` -> record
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
            err: 'Interrupted when the helper or panel closed. You can retry this question.',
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
        type: 'hello',
        req: msg.req,
        helperVersion: 2,
        node: process.version,
        nodePath: process.execPath,
        claudePath,
        claudeVersion: config.claudeVersion || null,
        defaultModel: DEFAULT_MODEL,
        defaultTokenBudget: DEFAULT_TOKEN_BUDGET,
        preferencesPath: store.preferencesPath,
        root,
        configFound: !!config.claudePath,
        liveProcesses: backend.liveCount(),
        startedBy: process.env.DOUBTSTACK_STARTED_BY || 'chrome',
      });
    case 'preferences.get':
      return send({
        type: 'preferences',
        req: msg.req,
        content: await store.readPreferences(),
        path: store.preferencesPath,
      });
    case 'preferences.save': {
      const content = String(msg.content ?? '');
      const prefPath = await store.writePreferences(content);
      return send({ type: 'preferences', req: msg.req, content, path: prefPath });
    }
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
    case 'lesson.readerAsset':
      return send({ type: 'reader.asset', req: msg.req, asset: await store.readReaderAsset(msg.id, msg.format) });
    case 'lesson.save': {
      const res = await store.saveWithResult(msg.lesson, msg.sourceText, {
        sourceAsset: msg.sourceAsset,
        forDoubtUid: msg.forDoubtUid,
        forDoubtId: msg.forDoubtId,
        url: msg.snapshotUrl,
        title: msg.snapshotTitle,
        prepare: (disk, incoming, dir) => pictures.persistPendingPictures(incoming, disk, dir),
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
    case 'picture.read': {
      const lesson = await store.load(msg.lessonId);
      const entry = pictures.findPictureEntry(lesson, { handle: msg.handle });
      if (!entry) throw new Error(`No picture ${msg.handle} in this Lesson.`);
      const buf = await pictures.readPicture(store.dirOf(msg.lessonId), entry.path);
      return send({ type: 'picture', req: msg.req, entry, dataUrl: `data:image/png;base64,${buf.toString('base64')}` });
    }
    case 'picture.rename': {
      const res = await pictures.setPictureTitle(store, msg.lessonId, msg.handle, msg.title, 'student');
      return send({ type: 'picture', req: msg.req, entry: res.entry, library: res.lesson.library || [] });
    }
    case 'lesson.list':
      return send({ type: 'lessons', req: msg.req, lessons: await store.list(msg.limit) });
    case 'ask': {
      const key = keyOf(msg.lessonId, msg.doubtId);
      const activeKey = `${msg.lessonId}/${msg.doubtId}/${msg.turnId || ''}`;

      const preferences = await store.readPreferences().catch(() => '');
      const systemPrompt = buildSystemPrompt({ preferences });
      const lesson = await store.load(msg.lessonId).catch(() => null);
      const doubt = lesson?.doubts?.find((d) => d.id === msg.doubtId) || null;
      const isBtw = msg.mode === 'btw' || msg.kind === 'btw' || doubt?.kind === 'btw';
      const mode = isBtw ? 'btw' : (msg.mode === 'thread' ? 'thread' : 'full');

      const cwd = isBtw ? path.join(dataDir, 'btw-empty') : store.dirOf(msg.lessonId);
      fs.mkdirSync(cwd, { recursive: true });

      const snapshotFile = isBtw
        ? null
        : (msg.snapshotFile || doubt?.snapshotFile || lesson?.snapshots?.[lesson.snapshots.length - 1]?.file || null);
      const sourceText = isBtw
        ? ''
        : await store.readSourceSnapshot(msg.lessonId, snapshotFile).catch(() => '');
      const factCheckLevel = msg.factCheckLevel || lesson?.factCheckLevel || 'Notice';
      // Picture Anchors: resolve @pic-N from the library and attach the PNG inline (no Read round trip).
      const askAnchor = isBtw ? null : pictures.resolvePictureAnchor(msg.anchor || doubt?.anchor, lesson);
      const pictureHandle = pictures.isPictureAnchor(askAnchor) ? askAnchor.picture.handle : null;
      const pictureBlock = pictureHandle
        ? await pictures.buildPictureImageBlock(cwd, askAnchor).catch((e) => { log(`picture read failed: ${e.message}`); return null; })
        : null;
      if (msg.anchor?.picture?.dataUrl) msg.anchor = askAnchor;
      const tokenBudget = Number(msg.doubtLogTokenBudget || config.doubtLogTokenBudget || DEFAULT_TOKEN_BUDGET);

      const coldPayload = buildPromptPayload({
        lesson,
        doubt,
        source: isBtw ? null : (msg.source || lesson?.source),
        sourceText,
        snapshotFile,
        path: isBtw ? [] : (msg.path || []),
        anchor: askAnchor,
        history: msg.history || [],
        question: msg.question,
        mode,
        factCheckLevel,
        tokenBudget,
        excludeTurnId: msg.turnId,
        disableCacheMarkers: false,
      });

      if (!isBtw && coldPayload.collapseChanged && lesson) {
        await store.setCollapsedLogEntries(msg.lessonId, coldPayload.collapsedIds).catch((e) => {
          log(`failed to persist collapsed log entries: ${e.message}`);
        });
      }

      const askReq = {
        ...msg,
        key,
        cwd,
        tools: isBtw ? BTW_TOOLS : DEFAULT_TOOLS,
        systemPrompt,
        mode,
        canReuseWarm: (warmMeta) => isWarmPrefixCompatible(warmMeta, coldPayload),
        buildColdContent: ({ disableCacheMarkers = false } = {}) => ({
          content: pictures.withPictureBlock(
            disableCacheMarkers ? stripCacheMarkers(coldPayload.contentBlocks) : coldPayload.contentBlocks,
            pictureBlock,
          ),
          nextWarmMeta: {
            mode: coldPayload.mode,
            sourceHash: coldPayload.sourceHash,
            doubtId: msg.doubtId,
            seenStates: coldPayload.entryStates.map((s) => ({ ...s })),
            cacheMarkersDisabled: !!disableCacheMarkers,
          },
        }),
        buildWarmContent: (warmMeta) => {
          const seenIds = new Set((warmMeta?.seenStates || []).map((s) => s.entryId));
          const warmRes = buildWarmFollowupBlocks({
            lesson,
            doubt,
            question: msg.question,
            mode,
            factCheckLevel,
            seenEntryIds: seenIds,
            collapsedSet: coldPayload.collapsedSet,
            excludeTurnId: msg.turnId,
          });
          return {
            content: warmRes.contentBlocks,
            nextWarmMeta: {
              ...warmMeta,
              seenStates: [...(warmMeta?.seenStates || []), ...warmRes.deltaEntryStates],
            },
          };
        },
        onWarmCommit: (warmMeta) => {
          if (!warmMeta || !msg.turnId) return warmMeta;
          const entryId = `${msg.doubtId}:${msg.turnId}`;
          const already = (warmMeta.seenStates || []).some((s) => s.entryId === entryId);
          if (already) return warmMeta;
          return {
            ...warmMeta,
            seenStates: [...(warmMeta.seenStates || []), { entryId, collapsed: false }],
          };
        },
      };

      backend.ask(askReq, (ev) => {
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
        } else if (ev.ev === 'done') {
          activeState.delete(activeKey);
          let pictureTitle = '';
          if (pictureHandle) {
            const picParsed = pictures.extractPictureTitle(ev.text);
            pictureTitle = picParsed.title;
            ev = { ...ev, text: picParsed.text };
          }
          const doneTurnId = ev.turnId ?? msg.turnId;
          const doneAttempt = ev.attempt ?? msg.attempt ?? 1;
          const patch = {
            st: ev.stopped ? 'stopped' : 'done',
            a: ev.text,
            tools: ev.tools || [],
          };
          if (ev.takeaway) patch.takeaway = ev.takeaway;
          if (Array.isArray(ev.sources) && ev.sources.length) patch.sources = ev.sources;
          checkpointChain = checkpointChain
            .then(() => store.patchTurn(msg.lessonId, msg.doubtId, doneTurnId, patch, doneAttempt))
            .catch((e) => log(`done turn patch failed: ${e.message}`));
          if (pictureTitle) {
            checkpointChain = checkpointChain
              .then(() => pictures.setPictureTitle(store, msg.lessonId, pictureHandle, pictureTitle, 'tutor'))
              .then(() => { ev = { ...ev, pictureTitle: { handle: pictureHandle, title: pictureTitle } }; })
              .catch((e) => log(`picture title save failed: ${e.message}`));
          }
          checkpointChain.finally(() => {
            send({
              type: 'ev',
              lessonId: msg.lessonId,
              doubtId: msg.doubtId,
              turnId: doneTurnId,
              attempt: doneAttempt,
              ...ev,
            });
          });
          return;
        } else if (ev.ev === 'error') {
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
      backend.permissionReply(keyOf(msg.lessonId, msg.doubtId), msg.requestId, !!msg.allow, msg.turnId);
      return;
    case 'stop':
      backend.stop(keyOf(msg.lessonId, msg.doubtId), msg.turnId);
      return;
    case 'forget':
      backend.forget(keyOf(msg.lessonId, msg.doubtId));
      return;
    case 'status':
      return send({ type: 'status', req: msg.req, liveProcesses: backend.liveCount(), activeTurns: backend.activeTurns() });
    default:
      log(`unknown message type ${msg.type}`);
  }
}

log(`helper started: node=${process.version} claude=${claudePath} root=${root} config=${configPath} found=${!!config.claudePath}`);
