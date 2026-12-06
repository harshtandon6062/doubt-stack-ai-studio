// Helper-executed read-only GitHub access via fixed read-only `gh` commands.
// Tutor and its sandbox NEVER receive GitHub tokens or arbitrary `gh` access.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isSecretPath } from './privacy.mjs';

const execFileAsync = promisify(execFile);

export const GITHUB_TOKEN_ENV_KEYS = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GITHUB_PAT',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
];

export const ALLOWED_GH_ACTIONS = [
  'readFile',
  'listDir',
  'repoView',
  'prView',
  'issueView',
  'searchCode',
];

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function stripGitHubTokensFromEnv(env = {}) {
  const out = { ...env };
  for (const key of GITHUB_TOKEN_ENV_KEYS) {
    delete out[key];
  }
  return out;
}

export function validateRepo(repo) {
  const val = String(repo || '').trim();
  if (!REPO_RE.test(val) || val.includes('..') || val.startsWith('-')) {
    throw makeError('GH_INVALID_ARG', `Invalid GitHub repository: "${repo}"`);
  }
  return val;
}

export function validateRepoPath(filePath, { allowEmpty = false } = {}) {
  const raw = String(filePath ?? '').trim().replace(/^\/+/, '');
  if (!raw) {
    if (allowEmpty) return '';
    throw makeError('GH_INVALID_ARG', 'GitHub file path is required');
  }
  if (raw.includes('\0') || raw.includes('?') || raw.includes('#') || raw.includes('\\') || /[\r\n]/.test(raw)) {
    throw makeError('GH_INVALID_ARG', `Invalid GitHub path: "${filePath}"`);
  }
  const parts = raw.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw makeError('GH_INVALID_ARG', `Path traversal is not allowed in GitHub path: "${filePath}"`);
    }
  }
  if (isSecretPath(raw)) {
    throw makeError('GH_INVALID_ARG', `Refused to read secret path in GitHub repo: "${raw}"`);
  }
  return raw;
}

export function validateRef(ref) {
  if (ref == null || ref === '') return '';
  const val = String(ref).trim();
  if (!REF_RE.test(val) || val.includes('..') || val.startsWith('-')) {
    throw makeError('GH_INVALID_ARG', `Invalid GitHub ref: "${ref}"`);
  }
  return val;
}

export function validateIssueNumber(num) {
  const n = Number(num);
  if (!Number.isInteger(n) || n <= 0 || n > 10_000_000) {
    throw makeError('GH_INVALID_ARG', `Invalid GitHub issue/PR number: "${num}"`);
  }
  return n;
}

function encodeRepoPath(p) {
  return p.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export function buildReadOnlyGhArgs(req = {}) {
  const action = String(req.action || '').trim();
  if (!ALLOWED_GH_ACTIONS.includes(action)) {
    throw makeError('GH_ACTION_FORBIDDEN', `Disallowed GitHub action: "${action}"`);
  }

  const repo = validateRepo(req.repo);

  switch (action) {
    case 'readFile': {
      const filePath = validateRepoPath(req.filePath, { allowEmpty: false });
      const ref = validateRef(req.ref);
      const endpoint = `repos/${repo}/contents/${encodeRepoPath(filePath)}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
      return ['api', '--method', 'GET', '-H', 'Accept: application/vnd.github.raw+json', endpoint];
    }
    case 'listDir': {
      const dirPath = validateRepoPath(req.dirPath ?? '', { allowEmpty: true });
      const ref = validateRef(req.ref);
      const suffix = dirPath ? `/${encodeRepoPath(dirPath)}` : '';
      const endpoint = `repos/${repo}/contents${suffix}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
      return ['api', '--method', 'GET', endpoint];
    }
    case 'repoView':
      return ['repo', 'view', repo, '--json', 'name,owner,description,defaultBranchRef,isPrivate,url'];
    case 'prView': {
      const num = validateIssueNumber(req.number);
      return ['pr', 'view', String(num), '--repo', repo, '--json', 'number,title,body,state,url,files,commits'];
    }
    case 'issueView': {
      const num = validateIssueNumber(req.number);
      return ['issue', 'view', String(num), '--repo', repo, '--json', 'number,title,body,state,url,comments'];
    }
    case 'searchCode': {
      const query = String(req.query || '').trim();
      if (!query || query.length > 256 || /[\r\n\0]/.test(query)) {
        throw makeError('GH_INVALID_ARG', 'Invalid search query');
      }
      return ['search', 'code', '--repo', repo, '--json', 'path,repository,textMatches', '--limit', '10', '--', query];
    }
    default:
      throw makeError('GH_ACTION_FORBIDDEN', `Disallowed GitHub action: "${action}"`);
  }
}

export async function runReadOnlyGitHub(
  req,
  { ghPath = 'gh', env = process.env, timeoutMs = 15_000, maxBuffer = 2 * 1024 * 1024 } = {},
) {
  const args = buildReadOnlyGhArgs(req);
  const isJsScript = /\.(?:m?js|cjs)$/i.test(String(ghPath || ''));
  const bin = isJsScript ? process.execPath : ghPath;
  const spawnArgs = isJsScript ? [ghPath, ...args] : args;

  let stdout = '';
  try {
    const res = await execFileAsync(bin, spawnArgs, {
      env,
      timeout: timeoutMs,
      maxBuffer,
      shell: false,
      windowsHide: true,
    });
    stdout = String(res.stdout || '');
  } catch (e) {
    const stderr = String(e.stderr || '').trim();
    throw makeError('GH_EXEC_FAILED', stderr || e.message || 'gh command failed');
  }

  if (req.action === 'readFile') {
    let content = stdout;
    try {
      const parsed = JSON.parse(stdout);
      if (parsed && typeof parsed.content === 'string' && parsed.encoding === 'base64') {
        content = Buffer.from(parsed.content.replace(/\s+/g, ''), 'base64').toString('utf8');
      }
    } catch {
      // Raw text response from application/vnd.github.raw+json.
    }
    return {
      ok: true,
      action: req.action,
      repo: req.repo,
      filePath: req.filePath,
      ref: req.ref || null,
      content,
    };
  }

  let data = null;
  try {
    data = stdout ? JSON.parse(stdout) : null;
  } catch {
    data = stdout;
  }
  return {
    ok: true,
    action: req.action,
    repo: req.repo,
    data,
  };
}
