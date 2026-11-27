const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = path.resolve(__dirname, '..');
const SRC_HTML = path.join(ROOT, 'src', 'doubt-stack.html');
const FAKE_CLAUDE = path.join(ROOT, 'tests', 'fake_claude.js');
const PROTO_DIR = path.join(ROOT, '.scratch', 'doubt-stack-v2', 'prototypes');
const DEFAULT_PROTO = 'where-questions-appear.html';

const APP_TITLE = 'Doubt Stack';
const APP_DESC =
  'A study reader where you tap any confusing sentence to open a nested doubt right under it, fold finished doubts as you scroll, and export revision notes.';

function renderV1Page() {
  const raw = fs.readFileSync(SRC_HTML, 'utf8');
  const body = raw.replace(/^\s*<title>[\s\S]*?<\/title>\s*/i, '');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${APP_TITLE} (v1)</title>
<meta name="description" content="${APP_DESC}">
<meta property="og:title" content="${APP_TITLE}">
<meta property="og:description" content="${APP_DESC}">
<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}body{margin:0;font:14px system-ui,sans-serif;background:#fafaf9}img{max-width:100%}[hidden]{display:none!important}</style>
<script src="/fake_claude.js"></script>
</head>
<body>
${body}
</body>
</html>`;
}

function sendFile(res, filePath, contentType) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    return res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }

  if (urlPath === '/fake_claude.js') {
    return sendFile(res, FAKE_CLAUDE, 'application/javascript; charset=utf-8');
  }

  if (urlPath === '/v1' || urlPath === '/v1/') {
    try {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end(renderV1Page());
    } catch {
      res.writeHead(500);
      return res.end('Could not load Doubt Stack v1.');
    }
  }

  if (urlPath === '/' || urlPath === '/index.html') {
    const defaultPath = path.join(PROTO_DIR, DEFAULT_PROTO);
    if (fs.existsSync(defaultPath)) {
      return sendFile(res, defaultPath, 'text/html; charset=utf-8');
    }
    try {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end(renderV1Page());
    } catch {
      res.writeHead(500);
      return res.end('Could not load Doubt Stack.');
    }
  }

  if (urlPath.startsWith('/prototypes/')) {
    const rawName = urlPath.slice('/prototypes/'.length).replace(/\/+$/, '');
    if (!rawName || rawName.includes('..') || rawName.includes('/') || rawName.includes('\\')) {
      res.writeHead(400);
      return res.end('Invalid prototype name');
    }
    if (rawName.endsWith('.js')) {
      return sendFile(
        res,
        path.join(PROTO_DIR, rawName),
        'application/javascript; charset=utf-8'
      );
    }
    const fileName = rawName.endsWith('.html') ? rawName : rawName + '.html';
    return sendFile(res, path.join(PROTO_DIR, fileName), 'text/html; charset=utf-8');
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Doubt Stack listening on http://${HOST}:${PORT}`);
});
