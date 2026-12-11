// Per-Turn trace recording and confined disk storage for the "What I did" drawer.
// Traces are written atomically to <lessonDir>/traces/<turnId>-a<attempt>.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { isWithinDir } from './privacy.mjs';

function safeTurnSlug(turnId) {
  const cleaned = String(turnId || 'turn').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return (cleaned || 'turn').slice(0, 80);
}

export function traceRelPath(turnId, attempt = 1) {
  const att = Math.max(1, Number(attempt) || 1);
  return `traces/${safeTurnSlug(turnId)}-a${att}.json`;
}

function previewBlocks(content) {
  const arr = Array.isArray(content)
    ? content
    : [{ type: 'text', text: String(content ?? '') }];
  return arr.map((b, index) => {
    const text = typeof b?.text === 'string' ? b.text : JSON.stringify(b ?? '');
    return {
      index,
      type: b?.type || 'text',
      chars: text.length,
      cacheControl: !!b?.cache_control,
      preview: text.slice(0, 240),
    };
  });
}

export function createTurnTrace({
  lessonId,
  doubtId,
  turnId,
  attempt = 1,
  mode = 'full',
  privacy = 'private',
  model = null,
  effort = null,
  question = '',
  crossLessonReading = true,
  atReferences = [],
  listedLessons = [],
} = {}) {
  const relPath = traceRelPath(turnId, attempt);
  const data = {
    v: 1,
    lessonId,
    doubtId,
    turnId,
    attempt: Math.max(1, Number(attempt) || 1),
    mode,
    privacy,
    model,
    effort,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: 'running',
    error: null,
    timing: null,
    usage: null,
    contextSent: {
      question: String(question || ''),
      systemPromptChars: 0,
      warm: false,
      blockCount: 0,
      blocks: [],
      crossLessonReading: !!crossLessonReading,
      atReferences: [...(atReferences || [])],
      listedLessons: [...(listedLessons || [])],
    },
    thinking: '',
    toolCalls: [],
    decisions: [],
    crossLessonReads: [],
    githubReads: [],
    scratchWrites: [],
    blockedNetwork: [],
  };

  return {
    relPath,
    setContextSent({ systemPrompt = '', content = [], warm = false } = {}) {
      const blocks = previewBlocks(content);
      data.contextSent.systemPromptChars = String(systemPrompt || '').length;
      data.contextSent.warm = !!warm;
      data.contextSent.blockCount = blocks.length;
      data.contextSent.blocks = blocks;
    },
    addThinking(delta) {
      if (typeof delta === 'string' && delta) {
        data.thinking += delta;
      }
    },
    addToolCall({ id, name, input, parentToolUseId = null, agentId = null } = {}) {
      data.toolCalls.push({
        id: id || null,
        name: name || 'Tool',
        input: input ?? null,
        parentToolUseId: parentToolUseId || null,
        agentId: agentId || null,
        at: new Date().toISOString(),
        result: null,
        isError: false,
        resultAt: null,
      });
    },
    addToolResult({ toolUseId, content, isError = false } = {}) {
      const text = typeof content === 'string' ? content : JSON.stringify(content ?? '');
      const hit = [...data.toolCalls].reverse().find((tc) => tc.id && tc.id === toolUseId);
      if (hit) {
        hit.result = text.slice(0, 2000);
        hit.isError = !!isError;
        hit.resultAt = new Date().toISOString();
      } else {
        data.toolCalls.push({
          id: toolUseId || null,
          name: 'ToolResult',
          input: null,
          parentToolUseId: null,
          at: new Date().toISOString(),
          result: text.slice(0, 2000),
          isError: !!isError,
          resultAt: new Date().toISOString(),
        });
      }
    },
    addDecision({ requestId = null, tool, target = '', decision, source = 'policy', reason = '', toolUseId = null, parentToolUseId = null, agentId = null } = {}) {
      data.decisions.push({
        at: new Date().toISOString(),
        requestId, toolUseId, parentToolUseId, agentId,
        tool: tool || 'Tool',
        target: String(target || ''),
        decision: decision || 'deny',
        source,
        reason: String(reason || ''),
      });
    },
    addCrossLessonRead({ lessonId: readLessonId, title = '', path: readPath = '', tool = 'Read' } = {}) {
      data.crossLessonReads.push({
        at: new Date().toISOString(),
        lessonId: readLessonId,
        title: title || readLessonId,
        path: readPath,
        tool,
      });
    },
    addGitHubRead({ action, repo, filePath = null, dirPath = null, ref = null, number = null, query = null, ok = true, error = null } = {}) {
      data.githubReads.push({
        at: new Date().toISOString(),
        action,
        repo,
        filePath,
        dirPath,
        ref,
        number,
        query,
        ok: !!ok,
        error: error ? String(error) : null,
      });
    },
    addScratchWrite({ tool = 'Write', path: writePath = '' } = {}) {
      data.scratchWrites.push({
        at: new Date().toISOString(),
        tool,
        path: String(writePath || ''),
      });
    },
    addBlockedNetwork({ tool = 'WebFetch', url = null, host = null, reason = '' } = {}) {
      data.blockedNetwork.push({
        at: new Date().toISOString(),
        tool,
        url: url || null,
        host: host || null,
        reason: String(reason || ''),
      });
    },
    finish({ status = 'done', error = null, timing = null, usage = null, model: finalModel = null } = {}) {
      data.finishedAt = new Date().toISOString();
      data.status = status;
      if (error) data.error = String(error);
      if (timing) data.timing = timing;
      if (usage) data.usage = usage;
      if (finalModel) data.model = finalModel;
    },
    toJSON() {
      return data;
    },
  };
}

export async function saveTurnTrace(lessonDir, trace) {
  const tracesDir = path.resolve(lessonDir, 'traces');
  const absPath = path.resolve(lessonDir, trace.relPath);
  if (!isWithinDir(absPath, tracesDir)) {
    throw new Error(`Trace path escaped traces directory: ${trace.relPath}`);
  }
  await fs.mkdir(tracesDir, { recursive: true });
  const tmp = `${absPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(trace.toJSON(), null, 2), 'utf8');
  await fs.rename(tmp, absPath);
  return trace.relPath;
}

export async function readTurnTrace(lessonDir, { traceFile = null, turnId = null, attempt = 1 } = {}) {
  const tracesDir = path.resolve(lessonDir, 'traces');
  const rel = traceFile || (turnId ? traceRelPath(turnId, attempt) : null);
  if (!rel) return null;
  const absPath = path.resolve(lessonDir, rel);
  if (!isWithinDir(absPath, tracesDir)) {
    const err = new Error('Invalid trace path');
    err.code = 'TRACE_PATH_DENIED';
    throw err;
  }
  try {
    const raw = await fs.readFile(absPath, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
