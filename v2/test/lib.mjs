// Shared test utilities for Doubt Stack v2 offline browser tests and local Chrome E2E.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { frameJson } from '../helper/native-framing.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const V2_ROOT = path.resolve(HERE, '..');
export const EXT_DIR = path.join(V2_ROOT, 'extension');
export const HELPER_JS = path.join(V2_ROOT, 'helper', 'doubtstack-helper.mjs');
export const FAKE_CLAUDE = path.join(HERE, 'fake-claude.mjs');
export const FAKE_T3 = path.join(HERE, 'fake-t3.mjs');
export const FAKE_GH = path.join(HERE, 'fake-gh.mjs');
export const PAGES_DIR = path.join(HERE, 'pages');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let filePath = null;
    if (u.pathname.startsWith('/pages/')) {
      filePath = path.join(PAGES_DIR, u.pathname.slice('/pages/'.length));
    } else if (u.pathname.startsWith('/ext/')) {
      filePath = path.join(EXT_DIR, u.pathname.slice('/ext/'.length));
    } else if (u.pathname === '/navigated-away') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>Navigated Away</title><h1>Navigated Away</h1>');
      return;
    }

    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath);
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (u.pathname === '/pages/strict-csp.html') {
      headers['Content-Security-Policy'] = "default-src 'none'; style-src 'none'; script-src 'none'";
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function loadPlaywrightCore() {
  const candidates = [
    'playwright-core',
    'playwright',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
  ];
  for (const c of candidates) {
    try {
      const mod = await import(c.startsWith('/') ? pathToFileURL(c).href : c);
      if (mod?.chromium || mod?.default?.chromium) return mod.default || mod;
    } catch {}
  }
  const req = createRequire(import.meta.url);
  for (const c of ['playwright-core', 'playwright']) {
    try { return req(c); } catch {}
  }
  throw new Error('Could not locate playwright-core or playwright.');
}

export function findHeadlessChromium() {
  const candidates = [
    process.env.CHROME_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

// Creates a native-messaging-compatible Port backed by a real doubtstack-helper.mjs OS process.
export function spawnHelperPort({ dataDir, claudeBin = FAKE_CLAUDE, ghBin = FAKE_GH, t3Bin = FAKE_T3, extraEnv = {} }) {
  const child = spawn(process.execPath, [HELPER_JS], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...extraEnv,
      DOUBTSTACK_DIR: dataDir,
      DOUBTSTACK_DATA: dataDir,
      DOUBTSTACK_CLAUDE_BIN: claudeBin,
      DOUBTSTACK_T3_BIN: extraEnv.DOUBTSTACK_T3_BIN || t3Bin,
      DOUBTSTACK_T3_DB: extraEnv.DOUBTSTACK_T3_DB || path.join(dataDir, 'fixture-t3.sqlite'),
      ...(ghBin ? { DOUBTSTACK_GH_BIN: ghBin } : {}),
      DOUBTSTACK_IDLE_MS: String(10 * 60 * 1000),
    },
  });

  const msgListeners = new Set();
  const discListeners = new Set();
  let disconnected = false;
  let stderrBuf = '';
  let buf = Buffer.alloc(0);

  child.stderr.on('data', (d) => { stderrBuf += d.toString('utf8'); });
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const raw = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      try {
        const msg = JSON.parse(raw);
        for (const fn of msgListeners) fn(msg);
      } catch {}
    }
  });

  function fireDisconnect() {
    if (disconnected) return;
    disconnected = true;
    for (const fn of discListeners) fn();
  }
  child.on('exit', fireDisconnect);
  child.on('error', fireDisconnect);

  return {
    child,
    get stderr() { return stderrBuf; },
    postMessage(obj) {
      if (disconnected) throw new Error('Port disconnected');
      child.stdin.write(frameJson(JSON.stringify(obj)));
    },
    onMessage: {
      addListener(fn) { msgListeners.add(fn); },
      removeListener(fn) { msgListeners.delete(fn); },
    },
    onDisconnect: {
      addListener(fn) { discListeners.add(fn); },
      removeListener(fn) { discListeners.delete(fn); },
    },
    disconnect() {
      try { child.kill('SIGTERM'); } catch {}
    },
  };
}

export async function waitUntil(fn, { timeoutMs = 8000, intervalMs = 40, label = 'condition' } = {}) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}
