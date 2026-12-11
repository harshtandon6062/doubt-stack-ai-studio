// Offline verification suite for Ticket 10:
// Lesson library, @ references (handles + titles, no thumbnails), cross-Lesson reading Setting,
// attach-time privacy classification, smart WebFetch gating, helper-executed read-only `gh`,
// explicit secret denies without `--add-dir`, and the "What I did" per-Turn trace drawer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import {
  EXT_DIR,
  HELPER_JS,
  FAKE_CLAUDE,
  FAKE_GH,
  startFixtureServer,
  loadPlaywrightCore,
  findHeadlessChromium,
  spawnHelperPort,
  waitUntil,
} from './lib.mjs';
import { encodeMessages, frameJson, createChunkReassembler } from '../helper/native-framing.mjs';
import {
  classifyLessonPrivacy,
  buildToolPolicySettings,
  isSecretPath,
} from '../helper/privacy.mjs';
import {
  attachLibraryItem,
  removeLibraryItem,
  sortCrossLessons,
} from '../helper/library.mjs';
import { runReadOnlyGitHub, buildReadOnlyGhArgs, stripGitHubTokensFromEnv } from '../helper/github.mjs';

async function makeTempDir(prefix = 'ds-v2-lib-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function startHelper(dataDir, extraEnv = {}) {
  const child = spawn(process.execPath, [HELPER_JS], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DOUBTSTACK_DIR: dataDir,
      DOUBTSTACK_DATA: dataDir,
      DOUBTSTACK_CLAUDE_BIN: FAKE_CLAUDE,
      DOUBTSTACK_GH_BIN: FAKE_GH,
      DOUBTSTACK_IDLE_MS: String(10 * 60 * 1000),
      ...extraEnv,
    },
  });

  const reassembler = createChunkReassembler();
  let buf = Buffer.alloc(0);
  let reqSeq = 0;
  const waiting = new Map();
  const events = [];
  const listeners = new Set();

  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const raw = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      const parsed = JSON.parse(raw);
      const msg = reassembler.push(parsed);
      if (!msg) continue;
      if (msg.req && waiting.has(msg.req)) {
        const w = waiting.get(msg.req);
        waiting.delete(msg.req);
        if (msg.type === 'error') {
          const e = new Error(msg.message || 'Helper error');
          e.code = msg.code;
          w.reject(e);
        } else {
          w.resolve(msg);
        }
        continue;
      }
      events.push(msg);
      for (const fn of [...listeners]) fn(msg);
    }
  });

  function post(type, payload = {}) {
    for (const json of encodeMessages({ type, ...payload })) {
      child.stdin.write(frameJson(json));
    }
  }

  function call(type, payload = {}) {
    return new Promise((resolve, reject) => {
      const req = ++reqSeq;
      waiting.set(req, { resolve, reject });
      post(type, { req, ...payload });
    });
  }

  function waitEvent(pred, timeoutMs = 8000) {
    const existing = events.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(onMsg);
        reject(new Error(`Timed out waiting for event (seen ${events.length} events)`));
      }, timeoutMs);
      function onMsg(m) {
        if (pred(m)) {
          clearTimeout(timer);
          listeners.delete(onMsg);
          resolve(m);
        }
      }
      listeners.add(onMsg);
    });
  }

  async function closeGracefully() {
    try { child.stdin.end(); } catch {}
    await Promise.race([
      new Promise((r) => child.once('exit', r)),
      new Promise((r) => setTimeout(() => { try { child.kill('SIGTERM'); } catch {} r(); }, 1200)),
    ]);
  }

  await call('hello');
  return { child, post, call, waitEvent, events, closeGracefully };
}

test('Library attachments: snapshots vs large-file links, read-only folders, T3 confirmation, stable handles, and attach-time privacy', async () => {
  const tmpDir = await makeTempDir();
  const lessonDir = path.join(tmpDir, 'lesson-public');
  const localFolder = path.join(tmpDir, 'project-repo');
  await fs.mkdir(lessonDir, { recursive: true });
  await fs.mkdir(localFolder, { recursive: true });

  const smallFile = path.join(tmpDir, 'notes.md');
  const largeFile = path.join(tmpDir, 'big-dataset.txt');
  const secretFile = path.join(localFolder, '.env.local');
  await fs.writeFile(smallFile, 'Small snapshot notes content.', 'utf8');
  await fs.writeFile(largeFile, 'L'.repeat(2048), 'utf8');
  await fs.writeFile(secretFile, 'API_KEY=super-secret', 'utf8');

  const lesson = {
    v: 2,
    id: 'lesson-public',
    title: 'Public Docs',
    source: { kind: 'webpage', url: 'https://developer.mozilla.org/en-US/docs/Web', title: 'MDN' },
    library: [],
  };

  // Public web page alone classifies as public.
  assert.equal(classifyLessonPrivacy(lesson), 'public');

  // Public GitHub repo keeps Lesson public.
  const ghPublic = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'github', repo: 'acme/demo-repo', title: 'Demo Repo', private: false },
  });
  assert.equal(ghPublic.handle, '@repo-1');
  assert.equal(lesson.privacy, 'public');

  // Secret file is refused at attach time.
  await assert.rejects(
    attachLibraryItem({ lesson, lessonDir, item: { kind: 'file', sourcePath: secretFile } }),
    (e) => e.code === 'SECRET_FILE_DENIED',
  );
  assert.equal(lesson.privacy, 'public');

  // T3 project folder requires explicit student confirmation before attaching.
  await assert.rejects(
    attachLibraryItem({
      lesson,
      lessonDir,
      item: { kind: 'folder', path: localFolder, origin: 't3', title: 'T3 Project' },
    }),
    (e) => e.code === 'CONFIRMATION_REQUIRED',
  );
  assert.equal(lesson.privacy, 'public');

  // Confirmed T3 folder attaches read-only in-place and flips privacy to private at attach time.
  const folderItem = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'folder', path: localFolder, origin: 't3', confirmedByStudent: true, title: 'T3 Project' },
  });
  assert.equal(folderItem.handle, '@folder-1');
  assert.equal(folderItem.storage, 'in-place');
  assert.equal(folderItem.readOnly, true);
  assert.equal(lesson.privacy, 'private');

  // Small file is snapshotted into <lessonDir>/files/.
  const f1 = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'file', sourcePath: smallFile, title: 'Reading Notes' },
    largeFileThresholdBytes: 512,
  });
  assert.equal(f1.handle, '@file-1');
  assert.equal(f1.storage, 'snapshot');
  assert.ok(f1.path.startsWith('files/'), f1.path);
  assert.equal(await fs.readFile(path.join(lessonDir, f1.path), 'utf8'), 'Small snapshot notes content.');

  // Large file above threshold is linked by path instead of copied.
  const f2 = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'file', sourcePath: largeFile, title: 'Large Dataset' },
    largeFileThresholdBytes: 512,
  });
  assert.equal(f2.handle, '@file-2');
  assert.equal(f2.storage, 'linked');
  assert.equal(f2.path, path.resolve(largeFile));

  // Removing @file-1 never renumbers @file-2 and next file becomes @file-3.
  removeLibraryItem(lesson, '@file-1');
  const f3 = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'file', content: 'Inline memo', name: 'memo.txt', title: 'Inline Memo' },
  });
  assert.equal(f3.handle, '@file-3');

  // Pictures, other Chats, other Lessons, and connectors all get stable numbered handles.
  const pic = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'picture', title: 'Attention diagram', dataBase64: Buffer.from('pngbytes').toString('base64') },
  });
  const chat = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'chat', title: 'Prior Claude thread', content: 'User: hi\nAssistant: hello', citations: ['https://cited.example/paper'] },
  });
  const otherLesson = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'lesson', targetLessonId: 'other-lesson-1', title: 'Hash Tables' },
  });
  const conn = await attachLibraryItem({
    lesson,
    lessonDir,
    item: { kind: 'connector', connectorId: 'google-drive', title: 'Google Drive' },
  });
  assert.equal(pic.handle, '@pic-1');
  assert.equal(chat.handle, '@chat-1');
  assert.equal(otherLesson.handle, '@lesson-1');
  assert.equal(conn.handle, '@conn-1');

  // Private Sources (AI Chat, email, Google Doc, local PDF, T3) classify as private even with empty library.
  for (const src of [
    { kind: 'chat', url: 'https://claude.ai/chat/123' },
    { kind: 'email', url: 'https://mail.google.com/mail/u/0/#inbox/1' },
    { kind: 'gdoc', url: 'https://docs.google.com/document/d/abc/edit' },
    { kind: 'pdf', local: true, url: 'file:///home/student/paper.pdf' },
    { kind: 't3', url: 'https://t3.local/thread/9' },
  ]) {
    assert.equal(classifyLessonPrivacy({ source: src, library: [] }), 'private', `Expected private for ${src.kind}`);
  }

  // Secret path matcher covers every required secret pattern.
  for (const p of [
    '/repo/.env',
    '/repo/.env.production',
    '/repo/certs/server.pem',
    '/repo/certs/tls.key',
    '/home/user/.ssh/id_rsa',
    '/home/user/.ssh/id_ed25519.pub',
    '/home/user/.ssh/config',
    '/home/user/.aws/credentials',
    '/home/user/.config/gh/hosts.yml',
    '/home/user/.git-credentials',
    '/home/user/.netrc',
    '/home/user/.npmrc',
  ]) {
    assert.equal(isSecretPath(p), true, `Expected secret path: ${p}`);
  }

  // Tool policy embeds explicit secret denies globally AND under every readable root.
  const policy = buildToolPolicySettings({
    privacy: 'private',
    lessonDir,
    readableFolders: [localFolder],
    readableLessonDirs: [path.join(tmpDir, 'other-lesson-1')],
  });
  assert.ok(policy.permissions.allow.includes('WebSearch'));
  assert.ok(!policy.permissions.allow.includes('WebFetch'));
  assert.ok(policy.permissions.allow.includes(`Read(${path.resolve(localFolder)}/**)`));
  assert.ok(policy.permissions.deny.includes(`Write(${path.resolve(localFolder)}/**)`));
  assert.ok(policy.permissions.deny.includes(`Read(${path.resolve(localFolder)}/**/.env)`));
  assert.ok(policy.permissions.deny.includes(`Read(${path.resolve(localFolder)}/**/.config/gh/**)`));
  assert.ok(policy.permissions.deny.includes(`Read(${path.resolve(tmpDir, 'other-lesson-1')}/**/.npmrc)`));
});

test('Helper-executed read-only gh: fixed read-only actions succeed, mutating/injection blocked, Tutor never receives GitHub tokens', async () => {
  const tmpDir = await makeTempDir('ds-v2-gh-');
  const ghLog = path.join(tmpDir, 'gh.log');

  // Direct unit checks on fixed read-only argv builder & env stripping.
  assert.throws(() => buildReadOnlyGhArgs({ action: 'prCreate', repo: 'acme/demo-repo' }), (e) => e.code === 'GH_ACTION_FORBIDDEN');
  assert.throws(() => buildReadOnlyGhArgs({ action: 'api', repo: 'acme/demo-repo' }), (e) => e.code === 'GH_ACTION_FORBIDDEN');
  assert.throws(() => buildReadOnlyGhArgs({ action: 'readFile', repo: 'acme/demo-repo', filePath: '../.env' }), (e) => e.code === 'GH_INVALID_ARG');
  assert.throws(() => buildReadOnlyGhArgs({ action: 'readFile', repo: '--evil/repo', filePath: 'README.md' }), (e) => e.code === 'GH_INVALID_ARG');
  const stripped = stripGitHubTokensFromEnv({ GH_TOKEN: 'secret-1', GITHUB_TOKEN: 'secret-2', PATH: '/usr/bin' });
  assert.equal(stripped.GH_TOKEN, undefined);
  assert.equal(stripped.GITHUB_TOKEN, undefined);
  assert.equal(stripped.PATH, '/usr/bin');

  // Run via real helper process with GH_TOKEN injected into helper env and fake-gh binary configured.
  const helper = await startHelper(tmpDir, {
    GH_TOKEN: 'ghp_helper_only_secret_token',
    GITHUB_TOKEN: 'ghp_helper_only_secret_token_2',
    FAKE_GH_LOG: ghLog,
  });
  try {
    const fileRes = await helper.call('github.read', { action: 'readFile', repo: 'acme/demo-repo', filePath: 'src/index.js', ref: 'main' });
    assert.equal(fileRes.ok, true);
    assert.ok(fileRes.content.includes('export const answer = 42;'), fileRes.content);
    assert.ok(fileRes.content.includes('ref=main'), fileRes.content);

    const dirRes = await helper.call('github.read', { action: 'listDir', repo: 'acme/demo-repo', dirPath: 'src' });
    assert.equal(dirRes.data[0].name, 'index.js');

    const repoRes = await helper.call('github.read', { action: 'repoView', repo: 'acme/demo-repo' });
    assert.equal(repoRes.data.name, 'demo-repo');

    const prRes = await helper.call('github.read', { action: 'prView', repo: 'acme/demo-repo', number: 12 });
    assert.equal(prRes.data.title, 'Add read-only cache lookup');

    const issueRes = await helper.call('github.read', { action: 'issueView', repo: 'acme/demo-repo', number: 7 });
    assert.equal(issueRes.data.title, 'Clarify hash collision behavior');

    const searchRes = await helper.call('github.read', { action: 'searchCode', repo: 'acme/demo-repo', query: 'answer' });
    assert.equal(searchRes.data[0].path, 'src/index.js');

    // Mutating command rejected by helper before spawning gh.
    await assert.rejects(
      helper.call('github.read', { action: 'deleteRepo', repo: 'acme/demo-repo' }),
      (e) => e.code === 'GH_ACTION_FORBIDDEN',
    );

    // Verify Tutor CLI process NEVER receives GH_TOKEN / GITHUB_TOKEN and NEVER receives --add-dir.
    const url = 'https://docs.example/public-page';
    const { id } = await helper.call('lesson.newId', { source: { url, title: 'Public Page' } });
    const lesson = {
      v: 2, id, title: 'Public Page', source: { kind: 'webpage', url, title: 'Public Page' }, counter: 1,
      doubts: [{ id: 'd1', uid: 'u1', parent: null, seq: 1, anchor: { quote: 'Hello.' }, turns: [{ id: 't1', attempt: 1, q: '[ECHO_BLOCKS]', a: '', st: 'pending' }] }],
    };
    await helper.call('lesson.save', { lesson });
    await helper.call('library.attach', { lessonId: id, item: { kind: 'github', repo: 'acme/demo-repo', title: 'Demo Repo', private: false } });

    helper.post('ask', {
      lessonId: id, doubtId: 'd1', turnId: 't1', attempt: 1,
      question: '[ECHO_BLOCKS] Check @repo-1', source: lesson.source, anchor: lesson.doubts[0].anchor, history: [],
    });
    const done = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't1');
    const info = JSON.parse(done.text);
    assert.equal(info.hasGhToken, false, 'Tutor CLI must NEVER inherit GH_TOKEN or GITHUB_TOKEN');
    assert.ok(!info.args.includes('--add-dir'), `Must never pass --add-dir: ${info.args.join(' ')}`);

    // Also confirm direct runReadOnlyGitHub works with fake-gh.
    const direct = await runReadOnlyGitHub({ action: 'readFile', repo: 'acme/demo-repo', filePath: 'README.md' }, { ghPath: FAKE_GH });
    assert.ok(direct.content.includes('# Demo Repo'));
  } finally {
    await helper.closeGracefully();
  }
});

test('Cross-Lesson reading Setting (same-Topic first vs off), compact @ index, secret denies, and read-only folder enforcement', async () => {
  const tmpDir = await makeTempDir('ds-v2-cross-');
  const attachedFolder = path.join(tmpDir, 'student-code');
  await fs.mkdir(attachedFolder, { recursive: true });
  await fs.writeFile(path.join(attachedFolder, 'app.js'), 'export const visible = true;\n', 'utf8');
  await fs.writeFile(path.join(attachedFolder, '.env'), 'SECRET=do-not-read\n', 'utf8');

  const helper = await startHelper(tmpDir);
  try {
    const { topic: topicML } = await helper.call('topics.create', { name: 'Machine learning' });
    const { topic: topicDB } = await helper.call('topics.create', { name: 'Databases' });
    const { topic: topicMath } = await helper.call('topics.create', { name: 'Math' });
    // Create 3 saved Lessons: current (topic-ml), sibling same-Topic (topic-ml), other-Topic (topic-db), plus an explicitly attached Lesson.
    const mkLesson = async (id, title, topicId, url, note) => {
      const l = {
        v: 2, id, title, topicId,
        source: { kind: 'webpage', url, title },
        counter: 1,
        doubts: [{ id: 'd1', uid: `u-${id}`, parent: null, seq: 1, anchor: { quote: note }, turns: [{ id: `t-${id}`, attempt: 1, q: 'Note?', a: note, st: 'done' }] }],
      };
      await helper.call('lesson.save', { lesson: l, sourceText: `Source text for ${title}: ${note}` });
      return l;
    };

    const otherTopic = await mkLesson('lesson-other-topic', 'B-Trees Overview', topicDB.id, 'https://db.example/btrees', 'B-tree note');
    const sameTopic = await mkLesson('lesson-same-topic', 'Attention Math', topicML.id, 'https://ml.example/attention', 'Attention note');
    const attachedLesson = await mkLesson('lesson-explicit', 'Linear Algebra Ref', topicMath.id, 'https://math.example/linalg', 'Matrix note');
    const mainLesson = await mkLesson('lesson-main', 'Transformers Deep Dive', topicML.id, 'https://ml.example/transformers', 'Main text');

    // Attach local folder + single file + explicit Lesson to mainLesson.
    await helper.call('library.attach', {
      lessonId: mainLesson.id,
      item: { kind: 'folder', path: attachedFolder, title: 'Student Code' },
    });
    const secretMarker = 'UNIQUE_FILE_BODY_NOT_PRE_DUMPED';
    await helper.call('library.attach', {
      lessonId: mainLesson.id,
      item: { kind: 'file', name: 'guide.txt', title: 'Study Guide', content: secretMarker },
    });
    await helper.call('library.attach', {
      lessonId: mainLesson.id,
      item: { kind: 'lesson', targetLessonId: attachedLesson.id, title: attachedLesson.title, topicId: attachedLesson.topicId },
    });

    // Verify sortCrossLessons puts same-Topic first.
    const { lessons: allListed } = await helper.call('lesson.list', { limit: 20 });
    const sorted = sortCrossLessons(allListed, mainLesson);
    assert.equal(sorted[0].id, sameTopic.id, 'Same-Topic Lesson must be listed first');

    // 1) Cross-Lesson reading ON (default): compact index lists handles + titles without dumping file body,
    //    lists same-Topic Lesson before other-Topic Lesson, and never uses --add-dir.
    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-idx-on', attempt: 1,
      question: '[ECHO_BLOCKS] Compare with @file-1 and @folder-1',
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
      crossLessonReading: true,
    });
    const idxOnDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-idx-on');
    const idxOn = JSON.parse(idxOnDone.text);
    const tailOn = idxOn.blocks[idxOn.blocks.length - 1].text;
    assert.ok(tailOn.includes('@folder-1 (folder): Student Code'), tailOn);
    assert.ok(tailOn.includes('@file-1 (file): Study Guide'), tailOn);
    assert.ok(tailOn.includes('[referenced in question]'), tailOn);
    assert.ok(!tailOn.includes(secretMarker), 'Library file contents must NOT be pre-dumped into prompt');
    assert.ok(tailOn.indexOf(sameTopic.id) > 0 && tailOn.indexOf(otherTopic.id) > 0, 'Both Lessons listed when Setting is on');
    assert.ok(tailOn.indexOf(sameTopic.id) < tailOn.indexOf(otherTopic.id), 'Same-Topic Lesson must appear BEFORE other-Topic Lesson');
    assert.ok(!idxOn.args.includes('--add-dir'), 'Never pass --add-dir');
    assert.ok(idxOn.settings.permissions.deny.some((r) => r.includes(path.resolve(attachedFolder)) && r.includes('.env')));

    // 2) Cross-Lesson read succeeds when ON and is logged in the per-Turn trace.
    const sameTopicJson = path.join(tmpDir, sameTopic.id, 'lesson.json');
    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-read-on', attempt: 1,
      question: `[READ_TOOL:${sameTopicJson}]`,
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
      crossLessonReading: true,
    });
    const readOnDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-read-on');
    assert.ok(readOnDone.text.includes('Read allowed:'), readOnDone.text);
    assert.ok(readOnDone.traceFile, 'Done event must include traceFile');
    const { trace: readOnTrace } = await helper.call('trace.get', { lessonId: mainLesson.id, traceFile: readOnDone.traceFile });
    assert.equal(readOnTrace.crossLessonReads.length, 1);
    assert.equal(readOnTrace.crossLessonReads[0].lessonId, sameTopic.id);

    // 3) Cross-Lesson reading OFF: only explicitly attached/referenced Lesson is listed; reading unattached Lesson is denied.
    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-idx-off', attempt: 1,
      question: '[ECHO_BLOCKS] Check @lesson-1 only',
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
      crossLessonReading: false,
    });
    const idxOffDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-idx-off');
    const idxOff = JSON.parse(idxOffDone.text);
    const tailOff = idxOff.blocks[idxOff.blocks.length - 1].text;
    assert.ok(tailOff.includes(attachedLesson.id), 'Explicitly attached Lesson remains readable');
    assert.ok(!tailOff.includes(sameTopic.id), 'Unattached same-Topic Lesson must NOT be listed when cross-Lesson reading is off');
    assert.ok(!tailOff.includes(otherTopic.id), 'Unattached other-Topic Lesson must NOT be listed when cross-Lesson reading is off');

    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-read-off', attempt: 1,
      question: `[READ_TOOL:${sameTopicJson}]`,
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
      crossLessonReading: false,
    });
    const readOffDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-read-off');
    assert.ok(readOffDone.text.includes('Read denied:'), readOffDone.text);

    // 4) Secret file read inside attached folder is denied; normal file inside attached folder is allowed;
    //    Write inside attached folder is denied; Write inside scratch/ is allowed and logged.
    const envPath = path.join(attachedFolder, '.env');
    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-secret-deny', attempt: 1,
      question: `[READ_TOOL:${envPath}]`,
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
    });
    const secretDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-secret-deny');
    assert.ok(secretDone.text.includes('Read denied:'), secretDone.text);

    const appJsPath = path.join(attachedFolder, 'app.js');
    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-folder-read', attempt: 1,
      question: `[READ_TOOL:${appJsPath}]`,
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
    });
    const appDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-folder-read');
    assert.ok(appDone.text.includes('export const visible = true;'), appDone.text);

    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-folder-write-deny', attempt: 1,
      question: `[SCRATCH_WRITE:${appJsPath}]`,
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
    });
    const writeDenyDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-folder-write-deny');
    assert.ok(writeDenyDone.text.includes('Write denied:'), writeDenyDone.text);

    helper.post('ask', {
      lessonId: mainLesson.id, doubtId: 'd1', turnId: 't-scratch-ok', attempt: 1,
      question: '[THINK:Preparing scratch file][SCRATCH_WRITE:scratch/derivation.txt]',
      source: mainLesson.source, anchor: mainLesson.doubts[0].anchor, history: [],
    });
    const scratchDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-scratch-ok');
    assert.ok(scratchDone.text.includes('Write allowed:'), scratchDone.text);
    const { trace: scratchTrace } = await helper.call('trace.get', { lessonId: mainLesson.id, traceFile: scratchDone.traceFile });
    assert.equal(scratchTrace.thinking, 'Preparing scratch file');
    assert.ok(scratchTrace.scratchWrites.some((w) => w.path === 'scratch/derivation.txt'));
  } finally {
    await helper.closeGracefully();
  }
});

test('Smart WebFetch gating: public auto-allows; private auto-allows question/WebSearch/Chat-citation URLs and prompts for unknown URLs; never changes mid-Turn', async () => {
  const tmpDir = await makeTempDir('ds-v2-privacy-');
  const helper = await startHelper(tmpDir);
  try {
    // A) Public Lesson (public web page + public GitHub repo)
    const pubUrl = 'https://docs.python.org/3/library/collections.html';
    const { id: pubId } = await helper.call('lesson.newId', { source: { url: pubUrl, title: 'Python Docs' } });
    const pubLesson = {
      v: 2, id: pubId, title: 'Python Docs',
      source: { kind: 'webpage', url: pubUrl, title: 'Python Docs' },
      counter: 1,
      doubts: [{ id: 'd1', uid: 'u-pub', parent: null, seq: 1, anchor: { quote: 'deque' }, turns: [] }],
    };
    await helper.call('lesson.save', { lesson: pubLesson });
    const ghAttach = await helper.call('library.attach', {
      lessonId: pubId,
      item: { kind: 'github', repo: 'acme/demo-repo', title: 'Demo Repo', private: false },
    });
    assert.equal(ghAttach.privacy, 'public');

    // WebFetch opens WITHOUT asking in a public Lesson.
    helper.post('ask', {
      lessonId: pubId, doubtId: 'd1', turnId: 't-pub-wf', attempt: 1,
      question: '[PERM:https://arbitrary-reference.example/article]',
      source: pubLesson.source, anchor: pubLesson.doubts[0].anchor, history: [],
    });
    const pubDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-pub-wf');
    assert.ok(pubDone.text.includes('Allowed fetch of https://arbitrary-reference.example/article'), pubDone.text);
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-pub-wf').length, 0);

    // Mid-Turn stability: start a slow Turn in public Lesson, attach a private file mid-Turn -> Turn keeps public behavior!
    helper.post('ask', {
      lessonId: pubId, doubtId: 'd1', turnId: 't-midturn', attempt: 1,
      question: '[SLOW:120][PERM:https://still-public.example/doc]',
      source: pubLesson.source, anchor: pubLesson.doubts[0].anchor, history: [],
    });
    await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'start' && m.turnId === 't-midturn');
    const privFlip = await helper.call('library.attach', {
      lessonId: pubId,
      item: { kind: 'file', name: 'private-note.txt', content: 'Private note' },
    });
    assert.equal(privFlip.privacy, 'private');
    const midDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-midturn');
    assert.ok(midDone.text.includes('Allowed fetch of https://still-public.example/doc'));
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-midturn').length, 0);

    // Next Turn now sees the Lesson as private and prompts for an unknown URL.
    helper.post('ask', {
      lessonId: pubId, doubtId: 'd1', turnId: 't-now-priv', attempt: 1,
      question: '[PERM:https://unknown-after-attach.example/page]',
      source: pubLesson.source, anchor: pubLesson.doubts[0].anchor, history: [],
    });
    const nowPrivPerm = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'permission' && m.turnId === 't-now-priv');
    assert.equal(nowPrivPerm.tool, 'WebFetch');
    helper.post('permission.reply', { lessonId: pubId, doubtId: 'd1', turnId: 't-now-priv', requestId: nowPrivPerm.requestId, allow: false });
    const nowPrivDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-now-priv');
    assert.ok(nowPrivDone.text.includes('Denied fetch'));
    const { trace: deniedTrace } = await helper.call('trace.get', { lessonId: pubId, traceFile: nowPrivDone.traceFile });
    assert.ok(deniedTrace.blockedNetwork.some((b) => b.url === 'https://unknown-after-attach.example/page'));

    // B) Private Lesson (AI Chat Source with captured web-search citations)
    const chatUrl = 'https://claude.ai/chat/abc-123';
    const { id: privId } = await helper.call('lesson.newId', { source: { url: chatUrl, title: 'Private AI Chat' } });
    const privLesson = {
      v: 2, id: privId, title: 'Private AI Chat',
      source: {
        kind: 'chat',
        url: chatUrl,
        title: 'Private AI Chat',
        citations: ['https://cited-in-chat.example/paper'],
      },
      counter: 1,
      doubts: [{ id: 'd1', uid: 'u-priv', parent: null, seq: 1, anchor: { quote: 'Explain KV cache.' }, turns: [] }],
    };
    await helper.call('lesson.save', { lesson: privLesson });

    // 1) WebSearch runs without asking in private Lesson.
    helper.post('ask', {
      lessonId: privId, doubtId: 'd1', turnId: 't-priv-ws', attempt: 1,
      question: '[WEBSEARCH:KV cache quantization]',
      source: privLesson.source, anchor: privLesson.doubts[0].anchor, history: [],
    });
    const wsDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-priv-ws');
    assert.ok(wsDone.text.includes('WebSearch ran automatically'));
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-priv-ws').length, 0);

    // 2) Private Lesson auto-allows URL mentioned in the student's question.
    helper.post('ask', {
      lessonId: privId, doubtId: 'd1', turnId: 't-priv-qurl', attempt: 1,
      question: 'Please check https://student-link.example/guide [PERM:https://student-link.example/guide]',
      source: privLesson.source, anchor: privLesson.doubts[0].anchor, history: [],
    });
    const qUrlDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-priv-qurl');
    assert.ok(qUrlDone.text.includes('Allowed fetch of https://student-link.example/guide'));
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-priv-qurl').length, 0);

    // 3) Private Lesson auto-allows URL from captured Chat web-search citations.
    helper.post('ask', {
      lessonId: privId, doubtId: 'd1', turnId: 't-priv-cite', attempt: 1,
      question: '[PERM:https://cited-in-chat.example/paper]',
      source: privLesson.source, anchor: privLesson.doubts[0].anchor, history: [],
    });
    const citeDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-priv-cite');
    assert.ok(citeDone.text.includes('Allowed fetch of https://cited-in-chat.example/paper'));
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-priv-cite').length, 0);

    // 4) Private Lesson auto-allows URL returned by Tutor's WebSearch in the same Turn.
    helper.post('ask', {
      lessonId: privId, doubtId: 'd1', turnId: 't-priv-ws-hit', attempt: 1,
      question: '[SEARCH_AND_FETCH:flash attention|https://search-hit.example/paper|https://search-hit.example/paper]',
      source: privLesson.source, anchor: privLesson.doubts[0].anchor, history: [],
    });
    const wsHitDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-priv-ws-hit');
    assert.ok(wsHitDone.text.includes('Search+Fetch allowed for https://search-hit.example/paper'));
    assert.equal(helper.events.filter((e) => e.ev === 'permission' && e.turnId === 't-priv-ws-hit').length, 0);

    // 5) Private Lesson prompts when Tutor tries to WebFetch a URL NOT in WebSearch results / question / citations.
    helper.post('ask', {
      lessonId: privId, doubtId: 'd1', turnId: 't-priv-ws-miss', attempt: 1,
      question: '[SEARCH_AND_FETCH:flash attention|https://search-hit.example/paper|https://unlisted.example/secret-exfil]',
      source: privLesson.source, anchor: privLesson.doubts[0].anchor, history: [],
    });
    const missPerm = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'permission' && m.turnId === 't-priv-ws-miss');
    assert.equal(missPerm.input.url, 'https://unlisted.example/secret-exfil');
    helper.post('permission.reply', { lessonId: privId, doubtId: 'd1', turnId: 't-priv-ws-miss', requestId: missPerm.requestId, allow: true });
    const missDone = await helper.waitEvent((m) => m.type === 'ev' && m.ev === 'done' && m.turnId === 't-priv-ws-miss');
    assert.ok(missDone.text.includes('Search+Fetch allowed for https://unlisted.example/secret-exfil'));
  } finally {
    await helper.closeGracefully();
  }
});

test('Panel UI (offline headless Chromium): @ picker with handles + titles and zero thumbnails, cross-Lesson toggle, and "What I did" trace drawer', async () => {
  const dataDir = await makeTempDir('ds-v2-panel-t10-');
  const server = await startFixtureServer();
  const pw = await loadPlaywrightCore();
  const executablePath = findHeadlessChromium();
  const browser = await pw.chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1000, height: 860 } });

  const sandbox = {
    globalThis: null, console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto, URL,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fsSync.readFileSync(path.join(EXT_DIR, 'source-url.js'), 'utf8'), sandbox, { filename: 'source-url.js' });
  vm.runInNewContext(fsSync.readFileSync(path.join(EXT_DIR, 'coordinator.js'), 'utf8'), sandbox, { filename: 'coordinator.js' });
  const { DSSourceUrl, DSCoordinator } = sandbox;

  const helperPorts = [];
  let savedSettings = null;
  const activeTabId = 1;
  const panelPages = new Set();
  const pageErrors = [];
  const PANEL_ORIGIN_URL = 'chrome-extension://hjldkmglnhlbpblgfmcfpeaebjpcdooi/panel.html';

  const coordinator = DSCoordinator.createCoordinator({
    sourceUrl: DSSourceUrl,
    connectNative: () => {
      const port = spawnHelperPort({ dataDir });
      helperPorts.push(port);
      return port;
    },
    getLastError: () => 'Helper exited',
    isPanelSender: (sender) => !sender?.tab && typeof sender?.url === 'string' && sender.url.startsWith(PANEL_ORIGIN_URL),
    getActiveTabId: () => activeTabId,
    sendToTab: () => {},
    sendToPanels: (msg) => {
      for (const p of panelPages) {
        if (!p.isClosed()) p.evaluate((m) => { globalThis.__dsDeliver?.(m); }, msg).catch(() => {});
      }
    },
    loadSettings: async () => savedSettings,
    saveSettings: async (s) => { savedSettings = { ...s }; },
  });

  try {
    await coordinator.init();
    await waitUntil(() => coordinator.state.helper?.helperVersion === 2, { label: 'helper hello' });

    const pageUrl = `${server.baseUrl}/pages/article.html`;
    coordinator.setTabInfo(activeTabId, { url: pageUrl, title: 'Article Page', windowId: 1 });

    // Create a Lesson on disk and attach picture + file items so library is populated.
    const { id: lessonId } = await (async () => {
      const r = await coordinator.handleMessage({
        type: 'panel.captureWholeSource', tabId: activeTabId, surface: 'panel',
      }, { url: PANEL_ORIGIN_URL });
      assert.equal(r.ok, true);
      const askR = await coordinator.handleMessage({
        type: 'panel.askDraft', tabId: activeTabId, question: 'Warmup question?',
      }, { url: PANEL_ORIGIN_URL });
      assert.equal(askR.ok, true);
      return { id: askR.lessonId };
    })();

    await waitUntil(() => {
      const l = coordinator.cache.get(lessonId);
      return l?.doubts?.[0]?.turns?.[0]?.st === 'done';
    }, { label: 'warmup turn done' });

    const picRes = await coordinator.handleMessage({
      type: 'panel.attachLibraryItem',
      lessonId,
      item: { kind: 'picture', title: 'Architecture diagram', dataBase64: Buffer.from('fake-png').toString('base64') },
    }, { url: PANEL_ORIGIN_URL });
    assert.equal(picRes.ok, true);
    assert.equal(picRes.item.handle, '@pic-1');

    const fileRes = await coordinator.handleMessage({
      type: 'panel.attachLibraryItem',
      lessonId,
      item: { kind: 'file', name: 'cache-notes.md', title: 'Cache notes', content: 'LRU cache details' },
    }, { url: PANEL_ORIGIN_URL });
    assert.equal(fileRes.ok, true);
    assert.equal(fileRes.item.handle, '@file-1');

    // Open real panel.html in Playwright Chromium.
    const panel = await context.newPage();
    panelPages.add(panel);
    panel.on('pageerror', (err) => pageErrors.push(err.message));

    await panel.exposeBinding('__dsPanelSend', async (_src, msg) => (
      coordinator.handleMessage(msg, { url: PANEL_ORIGIN_URL })
    ));

    await panel.addInitScript(({ tabUrl, tabTitle }) => {
      const listeners = [];
      globalThis.__dsDeliver = (msg) => {
        for (const fn of listeners) {
          try { fn(msg, {}, () => {}); } catch {}
        }
      };
      globalThis.chrome = {
        runtime: {
          sendMessage: (msg) => globalThis.__dsPanelSend(msg),
          onMessage: { addListener: (fn) => listeners.push(fn) },
        },
        tabs: {
          query: async () => [{ id: 1, url: tabUrl, title: tabTitle, windowId: 1 }],
          get: async () => ({ id: 1, url: tabUrl, title: tabTitle, windowId: 1 }),
          onActivated: { addListener: () => {} },
          onUpdated: { addListener: () => {} },
        },
      };
    }, { tabUrl: pageUrl, tabTitle: 'Article Page' });

    await panel.goto(`${server.baseUrl}/ext/panel.html`, { waitUntil: 'domcontentloaded' });
    await panel.waitForSelector('#lesson-privacy-badge[data-lesson-privacy="private"]');

    // 1) Cross-Lesson reading Setting is checked by default and toggleable.
    await panel.click('#settings-toggle');
    assert.equal(await panel.isChecked('#subagents-toggle'), false);
    await panel.check('#subagents-toggle');
    await waitUntil(() => coordinator.state.settings.subagents === true, { label: 'subagents enabled' });
    assert.equal(await panel.isChecked('#cross-lesson-reading-toggle'), true, 'Cross-Lesson reading must be on by default');
    await panel.uncheck('#cross-lesson-reading-toggle');
    await waitUntil(() => coordinator.state.settings.crossLessonReading === false, { label: 'setting off' });
    await panel.check('#cross-lesson-reading-toggle');
    await waitUntil(() => coordinator.state.settings.crossLessonReading === true, { label: 'setting on' });
    await panel.click('#settings-toggle');

    // 2) Library drawer lists handles + titles with zero thumbnails.
    await panel.click('#library-toggle');
    await panel.waitForSelector('[data-library-drawer="1"]:not([hidden])');
    const drawerThumbs = await panel.locator('[data-library-drawer="1"] img, [data-library-drawer="1"] canvas, [data-library-drawer="1"] svg').count();
    assert.equal(drawerThumbs, 0, 'Library drawer must not render thumbnails');
    const drawerText = await panel.locator('[data-library-drawer="1"]').textContent();
    assert.ok(drawerText.includes('@pic-1') && drawerText.includes('Architecture diagram'));
    assert.ok(drawerText.includes('@file-1') && drawerText.includes('Cache notes'));

    assert.equal(await panel.locator('[data-connector-toggle]').count(), 5);
    assert.equal(await panel.isChecked('[data-connector-toggle="gmail"]'), false);
    await panel.check('[data-connector-toggle="gmail"]');
    await waitUntil(() => coordinator.cache.get(lessonId)?.connectors?.includes('gmail'), { label: 'Gmail enabled' });

    // 3) @ picker in Follow-up input lists handles + titles with ZERO thumbnails and inserts handle on click.
    const followupTa = panel.locator('textarea[data-input-key^="followup:"]').first();
    await followupTa.click();
    await followupTa.type('Check @');
    const followupPicker = panel.locator('[data-at-picker="1"]:not([hidden])').first();
    await followupPicker.waitFor({ state: 'visible' });
    const pickerThumbs = await followupPicker.locator('img, canvas, svg').count();
    assert.equal(pickerThumbs, 0, '@ picker must have ZERO thumbnails');
    const pickerText = await followupPicker.textContent();
    assert.ok(pickerText.includes('@pic-1') && pickerText.includes('Architecture diagram'), pickerText);
    assert.ok(pickerText.includes('@file-1') && pickerText.includes('Cache notes'), pickerText);
    await followupPicker.locator('[data-at-handle="@file-1"]').dispatchEvent('mousedown');
    assert.equal(await followupTa.inputValue(), 'Check @file-1 ');

    // 4) @ picker in Doubt draft input inserts handle via keyboard Enter without submitting prematurely,
    //    then submits [TRACE_DEMO:https://blocked-ext.example/secret] to test panel Allow/Deny + "What I did" trace drawer!
    await coordinator.handleMessage({
      type: 'panel.captureWholeSource', tabId: activeTabId, surface: 'panel',
    }, { url: PANEL_ORIGIN_URL });
    const draftTa = panel.locator('#draft-section textarea[data-input-key^="draft:"]');
    await draftTa.waitFor({ state: 'visible' });
    await draftTa.click();
    await draftTa.type('Explain @pic');
    const draftPicker = panel.locator('#draft-section [data-at-picker="1"]:not([hidden])');
    await draftPicker.waitFor({ state: 'visible' });
    assert.equal(await draftPicker.locator('img, canvas, svg').count(), 0, 'Draft @ picker must have ZERO thumbnails');
    await draftTa.press('Enter');
    assert.equal(await draftTa.inputValue(), 'Explain @pic-1 ');

    await draftTa.type('[TRACE_DEMO:https://blocked-ext.example/secret]');
    await draftTa.press('Enter');

    // Extension-owned approval card appears for the unknown URL in this private Lesson.
    const approvalCard = panel.locator('#approvals-section .approval-card').first();
    await approvalCard.waitFor({ state: 'visible' });
    assert.ok((await approvalCard.textContent()).includes('https://blocked-ext.example/secret'));
    await approvalCard.locator('[data-action="deny-approval"]').click();

    // Wait for the new trace-demo Turn to finish, then open "What I did".
    await waitUntil(async () => {
      const txt = await panel.locator('#doubts-section').textContent();
      return txt && txt.includes('Trace demo finished (denied https://blocked-ext.example/secret)');
    }, { label: 'trace demo turn done' });

    const demoCard = panel.locator('#doubts-section .card', { hasText: 'Trace demo finished' }).first();
    await demoCard.locator('[data-action="toggle-trace"]').click();
    const traceDrawer = demoCard.locator('[data-trace-drawer="1"]');
    await traceDrawer.waitFor({ state: 'visible' });
    await waitUntil(async () => {
      const t = await traceDrawer.textContent();
      return t && t.includes('Context sent') && t.includes('Checking scratch notes');
    }, { label: 'trace drawer loaded' });

    const traceText = await traceDrawer.textContent();
    assert.ok(traceText.includes('Context sent'), traceText);
    assert.ok(traceText.includes('Thinking') && traceText.includes('Checking scratch notes'), traceText);
    assert.ok(traceText.includes('Tool calls'), traceText);
    assert.ok(traceText.includes('Allow/Deny decisions') && traceText.includes('DENY WebFetch'), traceText);
    assert.ok(traceText.includes('scratch/ writes') && traceText.includes('scratch/work.txt'), traceText);
    assert.ok(traceText.includes('Blocked network calls') && traceText.includes('https://blocked-ext.example/secret'), traceText);
    assert.ok(traceText.includes('Refs: @pic-1'), traceText);

    // Child approvals remain panel-only after the parent's initial result.
    const targetDoubt = coordinator.cache.get(lessonId).doubts[0];
    const childAsk = await coordinator.handleMessage({ type: 'panel.askFollowup', lessonId, doubtId: targetDoubt.id, question: '[BACKGROUND_AGENT]' }, { url: PANEL_ORIGIN_URL });
    assert.equal(childAsk.ok, true);
    await approvalCard.waitFor({ state: 'visible' });
    assert.match(await approvalCard.textContent(), /gmail_read_message/);
    const pending = [...coordinator.pendingApprovals.values()][0];
    const forged = await coordinator.handleMessage({ type: 'permission.reply', requestId: pending.requestId, allow: true }, { tab: { id: activeTabId }, url: pageUrl });
    assert.equal(forged.rejected, true);
    await approvalCard.locator('[data-action="allow-approval"]').click();
    await waitUntil(() => targetDoubt.turns.at(-1)?.st === 'done', { label: 'child finished' });
    const childCard = panel.locator('#doubts-section .card').filter({ hasText: 'Parent answer.' }).first();
    await childCard.locator('[data-action="toggle-trace"]').last().click();
    const nested = childCard.locator('[data-trace-tool-id="agent-call"] [data-trace-tool-id="child-read"]');
    await nested.waitFor({ state: 'visible' });
    assert.match(await nested.textContent(), /ALLOW.*panel/);
    assert.ok(!(await nested.textContent()).includes('PRIVATE_MAIL_BODY'));

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  } finally {
    for (const p of helperPorts) p.disconnect();
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
