import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(import.meta.dirname, '..');

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

test('api.js and cepBridge.js do not depend on globalThis (CSXS 9 / Chromium 61)', async () => {
  const formatSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'format.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'api.js'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'cepBridge.js'), 'utf8');

  const store = {};
  const ctx = vm.createContext({
    URL,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    localStorage: {
      getItem: (k) => store[k] || null,
      setItem: (k, v) => { store[k] = v; },
    },
  });
  ctx.window = ctx;
  // Simulate Chromium 61 (CSXS 9.0) where globalThis is absent
  Object.defineProperty(ctx, 'globalThis', { value: undefined });
  vm.runInContext(formatSrc, ctx);
  vm.runInContext(apiSrc, ctx);
  vm.runInContext(bridgeSrc, ctx);

  const client = ctx.CrewCutApi.createApiClient({ apiKey: 'cc_live_0123456789abcdef' });
  const res = await client.getContext();
  assert.equal(res.ok, true);

  ctx.CrewCutCep.saveConfig({ apiKey: 'cc_live_0123456789abcdef', betaNoticeSeen: true });
  assert.equal(ctx.CrewCutCep.loadConfig().betaNoticeSeen, true);
});

test('loader.js fails closed when sha256 is missing and reports EACCES clearly', async () => {
  const loaderSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'loader.js'), 'utf8');
  const makeSandbox = ({ remoteMeta, throwCode = null }) => {
    const files = new Map([
      ['/ext/client/version.json', JSON.stringify({ version: '1.0.5' })],
    ]);
    const nodeReq = (name) => {
      if (name === 'crypto') return crypto;
      if (name === 'path') return path.posix;
      if (name === 'fs') {
        return {
          readFileSync: (p) => files.get(p),
          writeFileSync: (p, v) => {
            if (throwCode) throw Object.assign(new Error(throwCode), { code: throwCode });
            files.set(p, v);
          },
          renameSync: (a, b) => { files.set(b, files.get(a)); files.delete(a); },
          unlinkSync: (p) => files.delete(p),
        };
      }
      throw new Error('unexpected ' + name);
    };
    const body = 'x'.repeat(600);
    const context = {
      setTimeout: () => 0,
      clearTimeout() {},
      fetch: async (url) => ({
        ok: true,
        json: async () => remoteMeta,
        text: async () => body,
      }),
      document: {
        createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
        createTextNode: (t) => ({ textContent: t }),
        body: { appendChild() {} },
      },
      window: { addEventListener() {}, location: { reload() {} } },
      CrewCutCep: {
        getCepRuntime: () => ({ getSystemPath: () => '/ext' }),
        getNodeRequire: () => nodeReq,
        toFsPath: (p) => p,
      },
    };
    vm.runInNewContext(loaderSrc, context);
    return { updater: context.CrewCutUpdater, files };
  };

  const sMissing = makeSandbox({ remoteMeta: { version: '1.0.8' } });
  await sMissing.updater.checkAndApplyUpdates();
  assert.equal(sMissing.updater.getStatus().state, 'error');
  assert.equal(sMissing.files.has('/ext/client/app.js'), false);

  const body = 'x'.repeat(600);
  const sReadOnly = makeSandbox({
    remoteMeta: { version: '1.0.8', sha256: { 'app.js': sha256(body), 'styles.css': sha256(body) } },
    throwCode: 'EACCES',
  });
  await sReadOnly.updater.checkAndApplyUpdates();
  assert.equal(sReadOnly.updater.getStatus().state, 'error');
  assert.match(sReadOnly.updater.getStatus().message, /read-only/i);
});

test('aeft.jsx cleans up Render Queue on setup error, queues in AME when available, and skips failed marker counts', () => {
  const commonSrc = fs.readFileSync(path.join(repoRoot, 'host', 'common.jsx'), 'utf8');
  const aeftSrc = fs.readFileSync(path.join(repoRoot, 'host', 'aeft.jsx'), 'utf8');

  function CompItem() {}
  const comp = Object.assign(new CompItem(), {
    id: 1, name: 'Main', duration: 10, workAreaStart: 0, workAreaDuration: 10, frameRate: 24,
  });
  const RQItemStatus = { QUEUED: 3015, DONE: 3019 };

  // 1. Setup error (om.applyTemplate throws) must remove rqItem and restore pre-existing queued items
  const preExisting = { status: RQItemStatus.QUEUED, render: true };
  let addedItem = null;
  function FakeFile(p) { this.fsName = p; this.exists = true; this.length = 1024; this.parent = { exists: true, create() {} }; }
  const ctxErr = vm.createContext({
    CompItem, RQItemStatus, File: FakeFile,
    app: {
      project: {
        activeItem: comp,
        renderQueue: {
          rendering: false, numItems: 1, item: () => preExisting,
          items: {
            add: () => {
              addedItem = {
                removed: false, remove() { this.removed = true; }, applyTemplate() {},
                outputModule: () => ({
                  templates: ['H.264 - Match Render Settings - 15 Mbps'],
                  applyTemplate() { throw new Error('Bad template'); },
                }),
              };
              return addedItem;
            },
          },
          render() {},
        },
      },
    },
  });
  vm.runInContext(commonSrc, ctxErr);
  vm.runInContext(aeftSrc, ctxErr);
  assert.throws(() => vm.runInContext('__ccAeftRenderComp("C:/tmp/a.mp4", false)', ctxErr), /Could not apply/);
  assert.equal(preExisting.render, true);
  assert.equal(addedItem.removed, true);

  // 2. Non-blocking queueInAME is used instead of synchronous rq.render() when supported
  let usedQueueInAME = false;
  let usedSyncRender = false;
  const ctxAme = vm.createContext({
    CompItem, RQItemStatus, File: FakeFile,
    app: {
      project: {
        activeItem: comp,
        renderQueue: {
          rendering: false, numItems: 0, canQueueInAME: true,
          items: {
            add: () => ({
              removed: false, remove() { this.removed = true; }, applyTemplate() {},
              outputModule: () => ({ templates: ['H.264 - Match Render Settings - 15 Mbps'], file: null, applyTemplate() {} }),
            }),
          },
          queueInAME(startNow) { usedQueueInAME = startNow === true; },
          render() { usedSyncRender = true; },
        },
      },
    },
  });
  vm.runInContext(commonSrc, ctxAme);
  vm.runInContext(aeftSrc, ctxAme);
  const resAme = JSON.parse(vm.runInContext('__ccOk(__ccAeftRenderComp("C:/tmp/a.mp4", false))', ctxAme));
  assert.equal(usedQueueInAME, true);
  assert.equal(usedSyncRender, false);
  assert.equal(resAme.data.status, 'rendering');
  assert.equal(resAme.data.mode, 'ame');

  // 3. Failed marker setValueAtTime must not be counted as added
  const compBadMarker = Object.assign(new CompItem(), {
    id: 2, name: 'M', duration: 10, frameRate: 24,
    markerProperty: { numKeys: 0, setValueAtTime() { throw new Error('boom'); } },
  });
  const ctxMarker = vm.createContext({
    CompItem,
    MarkerValue: function (c) { this.comment = c; this.chapter = ''; },
    app: { beginUndoGroup() {}, endUndoGroup() {}, project: { activeItem: compBadMarker } },
  });
  vm.runInContext(commonSrc, ctxMarker);
  vm.runInContext(aeftSrc, ctxMarker);
  const syncRes = JSON.parse(vm.runInContext(
    '__ccOk(__ccAeftSyncMarkers([{ id: "m1", timecodeSeconds: 10, text: "hi", voice_note_url: "https://x/a.mp3" }]))',
    ctxMarker
  ));
  assert.equal(syncRes.data.added, 0);
});

test('ppro.jsx ignores unrelated AME errors, requires both bindings, caches presets, and uses longer fallback polls', () => {
  const commonSrc = fs.readFileSync(path.join(repoRoot, 'host', 'common.jsx'), 'utf8');
  const pproSrc = fs.readFileSync(path.join(repoRoot, 'host', 'ppro.jsx'), 'utf8');

  let scanCount = 0;
  function FakeFolder(p) {
    this.fsName = p;
    this.exists = p.indexOf('MediaIO/systempresets') !== -1;
    this.parent = p === 'C:/Adobe/Premiere' ? new FakeFolder('C:/Adobe') : null;
    this.getFiles = () => {
      scanCount++;
      return p.indexOf('MediaIO/systempresets') !== -1
        ? [new FakeFile('C:/Adobe/Premiere/MediaIO/systempresets/Match Source - High bitrate.epr')]
        : [];
    };
  }
  function FakeFile(p) {
    this.fsName = p;
    this.name = p.split('/').pop();
    this.exists = p.endsWith('.epr') || p.endsWith('out.mp4');
    this.length = 2048;
    this.parent = { exists: true, create() {} };
  }

  const listeners = {};
  let nextJob = 1;
  const ctx = vm.createContext({
    Folder: FakeFolder, File: FakeFile,
    app: {
      path: 'C:/Adobe/Premiere/Adobe Premiere Pro.exe',
      encoder: {
        ENCODE_IN_TO_OUT: 1, ENCODE_ENTIRE: 0, launchEncoder() {},
        bind: (evt, fn) => { listeners[evt] = fn; },
        encodeSequence: () => 'job-' + (nextJob++),
        startBatch() {},
      },
      project: { name: 'P.prproj', activeSequence: { name: 'S1' } },
    },
  });
  vm.runInContext(commonSrc, ctx);
  vm.runInContext(pproSrc, ctx);

  vm.runInContext('__ccPproStartRender("C:/tmp/out.mp4", false)', ctx);
  const firstScanCount = scanCount;
  // Unrelated AME failure must NOT fail CrewCut's job-1
  listeners.onEncoderJobError('someone-else-99', 'Unrelated failure');
  assert.equal(JSON.parse(vm.runInContext('__ccOk(__ccPproGetRenderStatus("job-1"))', ctx)).data.status, 'rendering');

  // Second render reuses cached preset without rescanning folders
  vm.runInContext('__ccPproStartRender("C:/tmp/out.mp4", false)', ctx);
  assert.equal(scanCount, firstScanCount);

  // If onEncoderJobError fails to bind, fallback polling stays active instead of hanging forever
  const ctxHalfBind = vm.createContext({
    Folder: FakeFolder, File: FakeFile,
    app: {
      path: 'C:/Adobe/Premiere/Adobe Premiere Pro.exe',
      encoder: {
        ENCODE_IN_TO_OUT: 1, ENCODE_ENTIRE: 0, launchEncoder() {},
        bind: (evt) => { if (evt === 'onEncoderJobError') throw new Error('no error bind'); },
        encodeSequence: () => 'job-hb',
        startBatch() {},
      },
      project: { name: 'P.prproj', activeSequence: { name: 'S1' } },
    },
  });
  vm.runInContext(commonSrc, ctxHalfBind);
  vm.runInContext(pproSrc, ctxHalfBind);
  vm.runInContext('__ccPproStartRender("C:/tmp/out.mp4", false)', ctxHalfBind);
  // 4 identical polls must NOT prematurely mark complete (must require >= 12)
  for (let i = 0; i < 4; i++) {
    assert.equal(JSON.parse(vm.runInContext('__ccOk(__ccPproGetRenderStatus("job-hb"))', ctxHalfBind)).data.status, 'rendering');
  }
});

test('app.js cancels an in-flight startHostRender job and clears syncedCommentIds when switching items', async () => {
  const appSrc = fs.readFileSync(path.join(repoRoot, 'client', 'app.js'), 'utf8');
  const elements = new Map();
  const makeEl = () => ({
    value: '', textContent: '', checked: false, hidden: true, disabled: false,
    options: [], style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    hasAttribute: () => false, setAttribute() {}, removeAttribute() {},
    addEventListener() {}, append() {}, appendChild() {},
  });
  const cancelledJobs = [];
  let resolveStart;
  const ctx = {
    URL, Set, Promise, setTimeout: () => 0, clearTimeout() {},
    document: {
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, makeEl()); return elements.get(id); },
      createElement: makeEl,
      createTextNode: (t) => ({ textContent: t }),
    },
    CrewCutFormat: require('../client/lib/format.js'),
    CrewCutApi: { DEFAULT_APP_ORIGIN: 'https://app.crewcut.in', createApiClient: () => ({}) },
    CrewCutCep: {
      loadConfig: () => ({ apiKey: 'k', appOrigin: 'https://app.crewcut.in' }),
      getTempRenderPath: () => '/tmp/r.mp4',
      startHostRender: () => new Promise((r) => { resolveStart = r; }),
      cancelHostRender: async (id) => { cancelledJobs.push(id); return { ok: true }; },
      deleteFileSafe() {},
    },
    CrewCutUploader: {},
  };
  vm.createContext(ctx);
  vm.runInContext(appSrc.replace('  init();', `
    currentHost = { inCep: true, hasProject: true, host: 'PPRO' };
    root.testApi = {
      render: renderFromHost,
      cancel: function () { if (activeTransfer) activeTransfer.cancelled = true; },
      synced: syncedCommentIds,
      applyItem: applySelectedHostItem,
    };
  `), ctx);

  const p = ctx.testApi.render('Cut', false, 'seq-1', 'Seq 1');
  ctx.testApi.cancel();
  resolveStart({ ok: true, data: { jobId: 'job-cancel', status: 'rendering', outputPath: '/tmp/r.mp4' } });
  await assert.rejects(p, (err) => err && err.code === 'CANCELLED');
  assert.deepEqual(cancelledJobs, ['job-cancel']);

  ctx.testApi.synced.add('c1');
  ctx.testApi.applyItem({ id: 'seq-2', name: 'Seq 2', durationSeconds: 5 }, true);
  assert.equal(ctx.testApi.synced.size, 0);
});

test('app.js watches AE mode=ame via async fs stats without polling ExtendScript', async () => {
  const appSrc = fs.readFileSync(path.join(repoRoot, 'client', 'app.js'), 'utf8');
  const elements = new Map();
  const makeEl = () => ({
    value: '', textContent: '', checked: false, hidden: true, disabled: false,
    options: [], style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    hasAttribute: () => false, setAttribute() {}, removeAttribute() {},
    addEventListener() {}, append() {}, appendChild() {},
  });
  let statusPolls = 0;
  let statPolls = 0;
  const ctx = {
    URL, Set, Promise, setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {},
    document: {
      getElementById: (id) => { if (!elements.has(id)) elements.set(id, makeEl()); return elements.get(id); },
      createElement: makeEl,
      createTextNode: (t) => ({ textContent: t }),
    },
    CrewCutFormat: require('../client/lib/format.js'),
    CrewCutApi: { DEFAULT_APP_ORIGIN: 'https://app.crewcut.in', createApiClient: () => ({}) },
    CrewCutCep: {
      loadConfig: () => ({ apiKey: 'k', appOrigin: 'https://app.crewcut.in' }),
      getTempRenderPath: () => '/tmp/ae.mp4',
      startHostRender: async () => ({ ok: true, data: { jobId: 'ae-ame-1', status: 'rendering', mode: 'ame', outputPath: '/tmp/ae.mp4' } }),
      getHostRenderStatus: async () => { statusPolls++; return { ok: true, data: { status: 'rendering' } }; },
      statFileAsync: async () => { statPolls++; return { exists: true, sizeBytes: 4096 }; },
      isFileUnlockedAsync: async () => true,
      deleteFileSafe() {},
    },
    CrewCutUploader: {},
  };
  vm.createContext(ctx);
  vm.runInContext(appSrc.replace('  init();', `
    currentHost = { inCep: true, hasProject: true, host: 'AEFT' };
    root.testRender = renderFromHost;
  `), ctx);

  const out = await ctx.testRender('AE Cut', false, 'comp-1', 'Comp 1');
  assert.equal(out, '/tmp/ae.mp4');
  assert.equal(statusPolls, 0);
  assert.equal(statPolls, 10);
});

test('cepBridge.js writes config.json atomically and finds presets asynchronously', async () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-bridge-'));
  try {
    const presetDir = path.join(tmpDir, 'MediaIO', 'systempresets');
    fs.mkdirSync(presetDir, { recursive: true });
    const presetFile = path.join(presetDir, 'Match Source - High bitrate.epr');
    fs.writeFileSync(presetFile, 'preset');

    const formatSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'format.js'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'api.js'), 'utf8');
    const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'cepBridge.js'), 'utf8');
    const fakeWindow = {
      __adobe_cep__: { getSystemPath: () => tmpDir },
      cep_node: { require },
    };
    const ctx = vm.createContext({
      window: fakeWindow,
      URL, Promise, AbortController, setTimeout, clearTimeout,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    });
    vm.runInContext(formatSrc, ctx);
    vm.runInContext(apiSrc, ctx);
    vm.runInContext(bridgeSrc, ctx);

    ctx.CrewCutCep.saveConfig({ apiKey: 'cc_live_0123456789abcdef', betaNoticeSeen: true });
    const cfgPath = path.join(tmpDir, 'CrewCut', 'config.json');
    assert.equal(fs.existsSync(cfgPath), true);
    assert.equal(fs.existsSync(cfgPath + '.tmp'), false);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).betaNoticeSeen, true);

    const found = await ctx.CrewCutCep.findH264PresetAsync(tmpDir);
    assert.equal(found, presetFile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('api.js supports replies, deletes, encoding progress, companion files, allowDownload, and general marker skip', async () => {
  const Api = require('../client/lib/api.js');
  const calls = [];
  const client = Api.createApiClient({
    apiBaseUrl: 'https://example.supabase.co/functions/v1',
    apiKey: 'cc_live_0123456789abcdef',
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    },
  });

  await client.getContext({ limit: 50, offset: 50 });
  await client.replyComment({ commentId: 'c1', replyText: 'On it' });
  await client.deleteComment('c1');
  await client.deleteVideo('v1');
  await client.getEncodingProgress(['v1']);
  await client.listFiles({ projectId: 'p1', folderId: 'f1' });
  await client.getFileDownloadUrl('file-1');
  await client.signUpload({
    title: 'Cut',
    sizeBytes: 123,
    allowDownload: true,
    instantPlayback: true,
    originalMetadata: { filename: 'cut.mp4', mimeType: 'video/mp4', tracks: [] },
  });

  assert.deepEqual(calls[0].body, { action: 'get-context', limit: 50, offset: 50 });
  assert.deepEqual(calls[1].body, { action: 'reply-comment', commentId: 'c1', replyText: 'On it' });
  assert.deepEqual(calls[2].body, { action: 'delete-comment', commentId: 'c1' });
  assert.match(calls[3].url, /\/video-delete$/);
  assert.match(calls[4].url, /\/video-encoding-progress$/);
  assert.match(calls[5].url, /\/file-storage\?action=list&projectId=p1&folderId=f1$/);
  assert.equal(calls[5].method, 'GET');
  assert.match(calls[6].url, /\/file-storage\?action=signed-url&json=true&fileId=file-1$/);
  assert.equal('isPremium' in calls[7].body, false);
  assert.equal(calls[7].body.allowDownload, true);
  assert.equal(calls[7].body.originalMetadata.filename, 'cut.mp4');

  // Verify PPRO skips general comments (timecodeSeconds: null) instead of placing them at 0:00
  const commonSrc = fs.readFileSync(path.join(repoRoot, 'host', 'common.jsx'), 'utf8');
  const pproSrc = fs.readFileSync(path.join(repoRoot, 'host', 'ppro.jsx'), 'utf8');
  const created = [];
  const pproCtx = vm.createContext({
    app: {
      project: {
        activeSequence: {
          sequenceID: 's1',
          zeroPoint: '0',
          end: String(254016000000 * 30),
          markers: {
            getFirstMarker: () => null,
            getNextMarker: () => null,
            createMarker: (sec) => { const m = { sec, name: '', comments: '' }; created.push(m); return m; },
          },
        },
      },
    },
  });
  vm.runInContext(commonSrc, pproCtx);
  vm.runInContext(pproSrc, pproCtx);
  const res = JSON.parse(vm.runInContext(
    '__ccOk(__ccPproSyncMarkers([{ id: "g1", timecodeSeconds: null, text: "Overall note" }, { id: "t1", timecodeSeconds: 5, author: "Zoe", text: "Cut", imageUrls: ["https://x/1.png", "https://x/2.png"] }]))',
    pproCtx
  ));
  assert.deepEqual(res.data, { added: 1, skipped: 0, skippedGeneral: 1 });
  assert.equal(created.length, 1);
  assert.match(created[0].comments, /2 images attached in Review/);
});
