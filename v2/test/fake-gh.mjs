#!/usr/bin/env node
// Fake read-only `gh` CLI binary for offline Doubt Stack v2 tests.
// Accepts ONLY the fixed read-only subcommands produced by v2/helper/github.mjs
// and fails loudly if invoked with any mutating method or unexpected command.
import fs from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_GH_LOG) {
  try {
    fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\n');
  } catch {}
}

let fixture = {
  repos: {
    'acme/demo-repo': {
      name: 'demo-repo',
      owner: { login: 'acme' },
      description: 'Public demo repository for offline tests',
      defaultBranchRef: { name: 'main' },
      isPrivate: false,
      url: 'https://github.com/acme/demo-repo',
      files: {
        'README.md': '# Demo Repo\nPublic documentation for Doubt Stack.\n',
        'src/index.js': 'export const answer = 42;\n',
      },
      dirs: {
        '': [
          { name: 'README.md', path: 'README.md', type: 'file' },
          { name: 'src', path: 'src', type: 'dir' },
        ],
        'src': [
          { name: 'index.js', path: 'src/index.js', type: 'file' },
        ],
      },
      prs: {
        '12': {
          number: 12,
          title: 'Add read-only cache lookup',
          body: 'Implements cache hit shortcut.',
          state: 'OPEN',
          url: 'https://github.com/acme/demo-repo/pull/12',
          files: [{ path: 'src/index.js' }],
          commits: [{ oid: 'abc1234' }],
        },
      },
      issues: {
        '7': {
          number: 7,
          title: 'Clarify hash collision behavior',
          body: 'Open addressing vs chaining.',
          state: 'OPEN',
          url: 'https://github.com/acme/demo-repo/issues/7',
          comments: [],
        },
      },
    },
  },
};

if (process.env.FAKE_GH_FIXTURE_JSON) {
  try {
    fixture = JSON.parse(process.env.FAKE_GH_FIXTURE_JSON);
  } catch {}
}

function fail(msg, code = 2) {
  process.stderr.write(msg + '\n');
  process.exit(code);
}

// 1) gh api --method GET [-H ...] repos/<owner>/<repo>/contents[/<path>][?ref=...]
if (args[0] === 'api') {
  const methodIdx = args.indexOf('--method');
  const method = methodIdx >= 0 ? args[methodIdx + 1] : '';
  if (method !== 'GET') {
    fail(`fake-gh rejected non-GET api method "${method}"`);
  }
  const endpoint = args[args.length - 1] || '';
  const m = /^repos\/([^/]+\/[^/]+)\/contents(?:\/([^?]+))?(?:\?ref=([^&]+))?$/.exec(endpoint);
  if (!m) fail(`fake-gh rejected unsupported api endpoint "${endpoint}"`);
  const [, repo, rawPath = '', rawRef = ''] = m;
  const repoObj = fixture.repos?.[repo];
  if (!repoObj) fail(`Repository not found: ${repo}`, 1);

  const decodedPath = rawPath ? rawPath.split('/').map(decodeURIComponent).join('/') : '';
  const rawHeader = args.some((a) => a.includes('application/vnd.github.raw+json'));
  if (rawHeader) {
    const fileContent = repoObj.files?.[decodedPath];
    if (typeof fileContent !== 'string') fail(`File not found: ${repo}:${decodedPath}`, 1);
    const suffix = rawRef ? `/* ref=${decodeURIComponent(rawRef)} */\n` : '';
    process.stdout.write(suffix + fileContent);
    process.exit(0);
  }

  const dirEntries = repoObj.dirs?.[decodedPath];
  if (!Array.isArray(dirEntries)) fail(`Directory not found: ${repo}:${decodedPath}`, 1);
  process.stdout.write(JSON.stringify(dirEntries));
  process.exit(0);
}

// 2) gh repo view <owner>/<repo> --json ...
if (args[0] === 'repo' && args[1] === 'view') {
  const repo = args[2];
  const repoObj = fixture.repos?.[repo];
  if (!repoObj) fail(`Repository not found: ${repo}`, 1);
  const { name, owner, description, defaultBranchRef, isPrivate, url } = repoObj;
  process.stdout.write(JSON.stringify({ name, owner, description, defaultBranchRef, isPrivate, url }));
  process.exit(0);
}

// 3) gh pr view <num> --repo <owner>/<repo> --json ...
if (args[0] === 'pr' && args[1] === 'view') {
  const num = args[2];
  const repoIdx = args.indexOf('--repo');
  const repo = repoIdx >= 0 ? args[repoIdx + 1] : '';
  const pr = fixture.repos?.[repo]?.prs?.[num];
  if (!pr) fail(`PR #${num} not found in ${repo}`, 1);
  process.stdout.write(JSON.stringify(pr));
  process.exit(0);
}

// 4) gh issue view <num> --repo <owner>/<repo> --json ...
if (args[0] === 'issue' && args[1] === 'view') {
  const num = args[2];
  const repoIdx = args.indexOf('--repo');
  const repo = repoIdx >= 0 ? args[repoIdx + 1] : '';
  const issue = fixture.repos?.[repo]?.issues?.[num];
  if (!issue) fail(`Issue #${num} not found in ${repo}`, 1);
  process.stdout.write(JSON.stringify(issue));
  process.exit(0);
}

// 5) gh search code --repo <owner>/<repo> --json ... --limit 10 -- <query>
if (args[0] === 'search' && args[1] === 'code') {
  const repoIdx = args.indexOf('--repo');
  const repo = repoIdx >= 0 ? args[repoIdx + 1] : '';
  const dashIdx = args.indexOf('--');
  const query = dashIdx >= 0 ? args[dashIdx + 1] : '';
  const repoObj = fixture.repos?.[repo];
  if (!repoObj) fail(`Repository not found: ${repo}`, 1);
  const hits = [];
  for (const [filePath, text] of Object.entries(repoObj.files || {})) {
    if (String(text).toLowerCase().includes(String(query).toLowerCase())) {
      hits.push({
        path: filePath,
        repository: { nameWithOwner: repo },
        textMatches: [{ fragment: String(text).slice(0, 120) }],
      });
    }
  }
  process.stdout.write(JSON.stringify(hits));
  process.exit(0);
}

fail(`fake-gh rejected disallowed command: ${args.join(' ')}`);
