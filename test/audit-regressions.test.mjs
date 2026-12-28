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
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const rawLoaderSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'loader.js'), 'utf8');
  const pinnedLoaderSrc = rawLoaderSrc.replace(
    "var OTA_PUBLIC_KEY_PEM = '';",
    'var OTA_PUBLIC_KEY_PEM = ' + JSON.stringify(publicKeyPem) + ';'
  );
  const signMeta = (meta) => {
    const h = meta.sha256 || {};
    const payload = [meta.version || '', meta.minLoaderVersion || '', h['app.js'] || '', h['styles.css'] || ''].join('\n');
    return Object.assign({}, meta, { signature: crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64') });
  };
  const makeSandbox = ({ remoteMeta, throwCode = null, loaderSrc = pinnedLoaderSrc }) => {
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
      Buffer,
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

  // Unpinned default loader stays notify-only and never writes
  const body = 'x'.repeat(600);
  const sUnpinned = makeSandbox({
    loaderSrc: rawLoaderSrc,
    remoteMeta: { version: '1.0.8', sha256: { 'app.js': sha256(body), 'styles.css': sha256(body) } },
  });
  await sUnpinned.updater.checkAndApplyUpdates();
  assert.equal(sUnpinned.updater.getStatus().state, 'available');
  assert.equal(sUnpinned.files.has('/ext/client/app.js'), false);

  const sMissing = makeSandbox({ remoteMeta: signMeta({ version: '1.0.8' }) });
  await sMissing.updater.checkAndApplyUpdates();
  assert.equal(sMissing.updater.getStatus().state, 'error');
  assert.equal(sMissing.files.has('/ext/client/app.js'), false);

  const sReadOnly = makeSandbox({
    remoteMeta: signMeta({ version: '1.0.8', sha256: { 'app.js': sha256(body), 'styles.css': sha256(body) } }),
    throwCode: 'EACCES',
  });
  await sReadOnly.updater.checkAndApplyUpdates();
  assert.equal(sReadOnly.updater.getStatus().state, 'error');
  assert.match(sReadOnly.updater.getStatus().message, /read-only/i);
});

test('aeft.jsx cleans up Render Queue on setup error, uses native Render Queue by default with opt-in AME, and skips failed marker counts', () => {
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

  // 2. Native rq.render() is always used even when canQueueInAME reports true (avoids AE 5027 :: 12 without AME)
  let usedQueueInAME = false;
  let usedSyncRender = false;
  let appliedTemplates = [];
  const ctxNative = vm.createContext({
    CompItem, RQItemStatus, File: FakeFile,
    app: {
      project: {
        activeItem: comp,
        renderQueue: {
          rendering: false, numItems: 0, canQueueInAME: true,
          items: {
            add: () => ({
              removed: false, remove() { this.removed = true; },
              applyTemplate(t) { appliedTemplates.push('rq:' + t); },
              outputModule: () => ({
                templates: ['H.264 - Match Render Settings - 15 Mbps'],
                file: new FakeFile('C:/tmp/default.mov'),
                applyTemplate(t) { appliedTemplates.push('om:' + t); },
              }),
            }),
          },
          queueInAME() { usedQueueInAME = true; },
          render() { usedSyncRender = true; },
        },
      },
    },
  });
  vm.runInContext(commonSrc, ctxNative);
  vm.runInContext(aeftSrc, ctxNative);
  const resNative = JSON.parse(vm.runInContext('__ccOk(__ccAeftRenderComp("C:/tmp/a.mp4", false, "", "crewcut"))', ctxNative));
  assert.equal(usedQueueInAME, false);
  assert.equal(usedSyncRender, true);
  assert.equal(resNative.data.status, 'complete');
  assert.ok(appliedTemplates.includes('rq:Best Settings'));
  assert.ok(appliedTemplates.includes('om:H.264 - Match Render Settings - 15 Mbps'));

  // 2b. user mode preserves the user's AE Render Queue / Output Module templates and extension
  appliedTemplates = [];
  usedSyncRender = false;
  const resUser = JSON.parse(vm.runInContext('__ccOk(__ccAeftRenderComp("C:/tmp/b.mp4", false, "", "user", "ae"))', ctxNative));
  assert.equal(usedQueueInAME, false);
  assert.equal(usedSyncRender, true);
  assert.deepEqual(appliedTemplates, []);
  assert.equal(resUser.data.outputPath, 'C:/tmp/b.mov');
  assert.equal(resUser.data.template, 'user-default');

  // 2c. explicit ame mode uses queueInAME when supported, and throws when unavailable
  usedQueueInAME = false;
  usedSyncRender = false;
  const resAme = JSON.parse(vm.runInContext('__ccOk(__ccAeftRenderComp("C:/tmp/c.mp4", false, "", "crewcut", "ame"))', ctxNative));
  assert.equal(usedQueueInAME, true);
  assert.equal(usedSyncRender, false);
  assert.equal(resAme.data.status, 'rendering');
  assert.equal(resAme.data.mode, 'ame');

  const ctxNoAme = vm.createContext({
    CompItem, RQItemStatus, File: FakeFile,
    app: { project: { activeItem: comp, renderQueue: { rendering: false, numItems: 0, canQueueInAME: false, items: { add: () => { throw new Error('should not queue'); } } } } },
  });
  vm.runInContext(commonSrc, ctxNoAme);
  vm.runInContext(aeftSrc, ctxNoAme);
  assert.throws(() => vm.runInContext('__ccAeftRenderComp("C:/tmp/d.mp4", false, "", "crewcut", "ame")', ctxNoAme), /Media Encoder is not available/);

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
  assert.deepEqual(syncRes.data.syncedIds, []);

  // 4. Invalid/empty/negative/non-finite/bool/object timecodes must be rejected without coercing "" to 0
  const placedTimes = [];
  const compTcCheck = Object.assign(new CompItem(), {
    id: 3, name: 'TC', duration: 20, frameRate: 24,
    markerProperty: {
      numKeys: 0,
      setValueAtTime(t) { placedTimes.push(t); },
    },
  });
  const ctxTc = vm.createContext({
    CompItem,
    MarkerValue: function (c) { this.comment = c; this.chapter = ''; },
    app: { beginUndoGroup() {}, endUndoGroup() {}, project: { activeItem: compTcCheck } },
  });
  vm.runInContext(commonSrc, ctxTc);
  vm.runInContext(aeftSrc, ctxTc);
  const badRes = JSON.parse(vm.runInContext(
    '__ccOk(__ccAeftSyncMarkers([' +
      '{ id: "b1", timecodeSeconds: "", text: "empty" },' +
      '{ id: "b2", timecodeSeconds: "   ", text: "ws" },' +
      '{ id: "b3", timecodeSeconds: -1, text: "neg" },' +
      '{ id: "b4", timecodeSeconds: NaN, text: "nan" },' +
      '{ id: "b5", timecodeSeconds: Infinity, text: "inf" },' +
      '{ id: "b6", timecodeSeconds: true, text: "bool" },' +
      '{ id: "b7", timecodeSeconds: null, text: "null" },' +
      '{ id: "b8", timecodeSeconds: {}, text: "obj" },' +
      '{ id: "b9", timecodeSeconds: [], text: "arr" },' +
      '{ id: "ok0", timecodeSeconds: 0, text: "zero" },' +
      '{ id: "ok5", timecodeSeconds: "5.5", text: "strnum" }' +
    ']))',
    ctxTc
  ));
  assert.deepEqual(badRes.data, { added: 2, skipped: 0, skippedGeneral: 9, syncedIds: ['ok0', 'ok5'] });
  assert.deepEqual(placedTimes, [0, 5.5]);

  // 5. AE Lossless fallback uses .avi on Windows and .mov on macOS (never .mp4)
  for (const [osStr, expectedExt] of [['Windows 10/64 10.0', '.avi'], ['Macintosh OS 14.0', '.mov']]) {
    let writtenPath = '';
    const ctxLossless = vm.createContext({
      $: { os: osStr },
      CompItem,
      RQItemStatus,
      File: function (p) { this.fsName = p; this.exists = true; this.length = 2048; this.parent = { exists: true, create() {} }; },
      app: {
        project: {
          activeItem: comp,
          renderQueue: {
            rendering: false, numItems: 0,
            items: {
              add: () => ({
                removed: false, remove() { this.removed = true; }, applyTemplate() {},
                outputModule: () => ({
                  templates: ['Lossless'],
                  get file() { return new FakeFile(writtenPath); },
                  set file(f) { writtenPath = f.fsName; },
                  applyTemplate() {},
                }),
              }),
            },
            render() {},
          },
        },
      },
    });
    vm.runInContext(commonSrc, ctxLossless);
    vm.runInContext(aeftSrc, ctxLossless);
    const resLossless = JSON.parse(vm.runInContext('__ccOk(__ccAeftRenderComp("C:/tmp/cut.mp4", false))', ctxLossless));
    assert.equal(resLossless.data.template, 'Lossless');
    assert.equal(resLossless.data.outputPath, 'C:/tmp/cut' + expectedExt);
    assert.equal(writtenPath, 'C:/tmp/cut' + expectedExt);
  }
});

test('ppro.jsx ignores unrelated AME errors, requires both bindings, reports cancel limitation, and uses longer fallback polls', () => {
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

  const presetPath = 'C:/Adobe/Premiere/MediaIO/systempresets/Match Source - High bitrate.epr';
  vm.runInContext(`__ccPproStartRender("C:/tmp/out.mp4", false, "", "${presetPath}")`, ctx);
  // Unrelated AME failure must NOT fail CrewCut's job-1
  listeners.onEncoderJobError('someone-else-99', 'Unrelated failure');
  assert.equal(JSON.parse(vm.runInContext('__ccOk(__ccPproGetRenderStatus("job-1"))', ctx)).data.status, 'rendering');

  // Second render succeeds cleanly with explicit presetPathArg (no host-side scan required)
  vm.runInContext(`__ccPproStartRender("C:/tmp/out.mp4", false, "", "${presetPath}")`, ctx);
  assert.equal(scanCount, 0);

  // Audit #13: empty presetPathArg throws instead of running a duplicate host-side scan
  assert.throws(() => vm.runInContext('__ccPproStartRender("C:/tmp/out.mp4", false, "", "")', ctx), /preset/i);
  assert.equal(scanCount, 0);

  // Audit #4: cancel clearly reports AME cannot be stopped from ExtendScript
  const cancelRes = JSON.parse(vm.runInContext('__ccOk(__ccPproCancelRender("job-1"))', ctx));
  assert.equal(cancelRes.data.status, 'cancelled');
  assert.equal(cancelRes.data.ameStopSupported, false);
  assert.match(cancelRes.data.message, /Media Encoder/i);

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
  vm.runInContext(`__ccPproStartRender("C:/tmp/out.mp4", false, "", "${presetPath}")`, ctxHalfBind);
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
    // Calling again hits the cached preset path even if another lookup path is passed
    const foundCached = await ctx.CrewCutCep.findH264PresetAsync(path.join(tmpDir, 'nonexistent'));
    assert.equal(foundCached, presetFile);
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
    '__ccOk(__ccPproSyncMarkers([' +
      '{ id: "g1", timecodeSeconds: null, text: "Overall note" },' +
      '{ id: "g2", timecodeSeconds: "", text: "Empty string" },' +
      '{ id: "g3", timecodeSeconds: -2, text: "Negative" },' +
      '{ id: "g4", timecodeSeconds: NaN, text: "Not a number" },' +
      '{ id: "t1", timecodeSeconds: 5, author: "Zoe", text: "Cut", imageUrls: ["https://x/1.png", "https://x/2.png"] }' +
    ']))',
    pproCtx
  ));
  assert.deepEqual(res.data, { added: 1, skipped: 0, skippedGeneral: 4, syncedIds: ['t1'] });
  assert.equal(created.length, 1);
  assert.match(created[0].comments, /2 images attached in Review/);
});

function createAppHarness({ apiClient = {}, cep = {}, uploader = {}, runInit = false, setTimeoutImpl = () => 0, hook = '' } = {}) {
  const Api = require('../client/lib/api.js');
  const Format = require('../client/lib/format.js');
  const appSrc = fs.readFileSync(path.join(repoRoot, 'client', 'app.js'), 'utf8');
  const elements = new Map();
  const makeEl = (tag = 'DIV') => {
    const attrs = new Map();
    const classes = new Set();
    return {
      tagName: tag,
      value: '',
      textContent: '',
      innerHTML: '',
      checked: false,
      hidden: false,
      disabled: false,
      title: '',
      type: '',
      options: [],
      children: [],
      listeners: {},
      style: { setProperty() {} },
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c);
            return true;
          }
          if (force) classes.add(c);
          else classes.delete(c);
          return !!force;
        },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      addEventListener(evt, fn) { (this.listeners[evt] = this.listeners[evt] || []).push(fn); },
      async trigger(evt, evObj = {}) {
        const list = this.listeners[evt] || [];
        let out;
        for (const fn of list) out = await fn(evObj);
        return out;
      },
      append(...nodes) { this.children.push(...nodes); this.options.push(...nodes); },
      appendChild(node) { this.children.push(node); this.options.push(node); return node; },
      contains() { return false; },
      focus() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
  };
  const doc = {
    body: makeEl('BODY'),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl('DIV'));
      return elements.get(id);
    },
    createElement(tag) { return makeEl(String(tag || 'DIV').toUpperCase()); },
    createTextNode(t) { return { textContent: t }; },
    querySelector() { return makeEl('DIV'); },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const defaultCep = Object.assign({
    loadConfig: () => ({ apiKey: 'cc_live_0123456789abcdef', apiBaseUrl: 'https://example.supabase.co/functions/v1', appOrigin: 'https://app.crewcut.in', betaNoticeSeen: true }),
    saveConfig: (c) => Object.assign({}, c),
    getHostEnvironment: () => ({ inCep: true, host: 'PPRO', hostLabel: 'Premiere Pro', appVersion: '25.0' }),
    getHostContext: async () => ({ inCep: true, host: 'PPRO', hostLabel: 'Premiere Pro', appVersion: '25.0', hasProject: false, items: [] }),
    deleteFileSafe: () => true,
    openExternalUrl() {},
    copyText: async () => true,
  }, cep);

  const ctx = {
    URL,
    Set,
    Promise,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Error,
    RegExp,
    JSON,
    setTimeout: setTimeoutImpl,
    clearTimeout() {},
    document: doc,
    window: { addEventListener() {}, localStorage: { getItem: () => 'true', setItem() {} } },
    localStorage: { getItem: () => 'true', setItem() {} },
    CrewCutFormat: Format,
    CrewCutApi: {
      DEFAULT_APP_ORIGIN: 'https://app.crewcut.in',
      CrewCutApiError: Api.CrewCutApiError,
      createApiClient: () => apiClient,
    },
    CrewCutCep: defaultCep,
    CrewCutUploader: uploader,
  };
  vm.createContext(ctx);
  const replacement = `${hook}\n${runInit ? '  init();' : '  bindEvents();'}`;
  vm.runInContext(appSrc.replace('  init();', replacement), ctx);
  return { ctx, elements, el: (id) => doc.getElementById(id) };
}

test('Audit #15: connectAndLoadContext routes workspace storage safely and avoids zero-limit lockout', async () => {
  const Format = require('../client/lib/format.js');
  const GB = Format.BYTES_PER_GB;
  let nextContext = null;

  const h = createAppHarness({
    apiClient: {
      getContext: async () => nextContext,
      getComments: async () => ({ comments: [] }),
      getEncodingProgress: async () => ({ progress: {} }),
    },
    hook: `
      root.__test = {
        connect: connectAndLoadContext,
        remaining: function () { return quotaRemainingBytes; },
      };
    `,
  });

  // 1. Positive workspace.storageLimitBytes takes precedence over user quota
  nextContext = {
    user: { email: 'ed@crewcut.in', plan: 'plus', storageUsedBytes: 2 * GB, storageLimitBytes: 75 * GB },
    workspace: { id: 'ws-1', name: 'Studio Team', role: 'owner', plan: 'studio', storageUsedBytes: 10 * GB, storageLimitBytes: 150 * GB },
    folders: [],
    recentVideos: [],
  };
  await h.ctx.__test.connect({ apiKey: 'cc_live_0123456789abcdef', appOrigin: 'https://app.crewcut.in' });
  assert.equal(h.el('user-plan-badge').textContent, 'Studio');
  assert.equal(h.el('storage-numbers').textContent, '10 GB / 150 GB');
  assert.equal(h.ctx.__test.remaining(), 140 * GB);

  // 2. workspace.storageLimitBytes === 0 falls back to positive user.storageLimitBytes (no lockout)
  nextContext = {
    user: { email: 'ed@crewcut.in', plan: 'plus', storageUsedBytes: 5 * GB, storageLimitBytes: 75 * GB },
    workspace: { id: 'ws-2', name: 'Zero Limit WS', role: 'member', plan: 'plus', storageUsedBytes: 0, storageLimitBytes: 0 },
    folders: [],
    recentVideos: [],
  };
  await h.ctx.__test.connect({ apiKey: 'cc_live_0123456789abcdef', appOrigin: 'https://app.crewcut.in' });
  assert.equal(h.el('storage-numbers').textContent, '5 GB / 75 GB');
  assert.equal(h.ctx.__test.remaining(), 70 * GB);

  // 3. When both workspace and user report storageLimitBytes === 0, remainingBytes is null (not 0 lockout)
  nextContext = {
    user: { email: 'ed@crewcut.in', plan: 'plus', storageUsedBytes: 0, storageLimitBytes: 0 },
    workspace: { id: 'ws-3', name: 'Unknown Quota WS', role: 'member', plan: 'plus', storageUsedBytes: 0, storageLimitBytes: 0 },
    folders: [],
    recentVideos: [],
  };
  await h.ctx.__test.connect({ apiKey: 'cc_live_0123456789abcdef', appOrigin: 'https://app.crewcut.in' });
  assert.equal(h.ctx.__test.remaining(), null);

  // 4. Missing workspace falls back cleanly to user quota
  nextContext = {
    user: { email: 'ed@crewcut.in', plan: 'starter', storageUsedBytes: 1 * GB, storageLimitBytes: 25 * GB },
    workspace: null,
    folders: [],
    recentVideos: [],
  };
  await h.ctx.__test.connect({ apiKey: 'cc_live_0123456789abcdef', appOrigin: 'https://app.crewcut.in' });
  assert.equal(h.el('user-plan-badge').textContent, 'Starter');
  assert.equal(h.el('storage-numbers').textContent, '1 GB / 25 GB');
  assert.equal(h.ctx.__test.remaining(), 24 * GB);
});

test('Audit #15: delete confirmation keeps cut listed and displays error when deleteVideo returns success:false', async () => {
  let deleteResult = { success: false, message: 'Permission denied' };
  const h = createAppHarness({
    apiClient: {
      deleteVideo: async () => deleteResult,
      getComments: async () => ({ comments: [] }),
    },
    hook: `
      root.__test = {
        setState: function (videos, offset) {
          recentVideos = videos.slice();
          selectedCutId = videos[0] ? videos[0].id : '';
          nextVideosOffset = offset;
          renderCutSelector(recentVideos);
        },
        getVideos: function () { return recentVideos.slice(); },
        getOffset: function () { return nextVideosOffset; },
      };
    `,
  });

  h.ctx.__test.setState([{ id: 'v1', title: 'Cut 1', duration_s: 12 }, { id: 'v2', title: 'Cut 2', duration_s: 20 }], 50);
  h.el('feedback-delete-confirm').hidden = false;

  await h.el('btn-feedback-delete-confirm').trigger('click');
  assert.deepEqual(h.ctx.__test.getVideos().map((v) => v.id), ['v1', 'v2']);
  assert.equal(h.ctx.__test.getOffset(), 50);
  assert.equal(h.el('feedback-error').hidden, false);
  assert.equal(h.el('feedback-error').textContent, 'Permission denied');
  assert.equal(h.el('btn-feedback-delete-confirm').disabled, false);

  // Fallback message when server returns { success: false } without message
  deleteResult = { success: false };
  await h.el('btn-feedback-delete-confirm').trigger('click');
  assert.deepEqual(h.ctx.__test.getVideos().map((v) => v.id), ['v1', 'v2']);
  assert.equal(h.el('feedback-error').hidden, false);
  assert.match(h.el('feedback-error').textContent, /permission|could not be deleted/i);
});

test('Audit #5, #8, #12: cepBridge handles read-only files, retries failed host script load, and times out uploadFileStream', async () => {
  const { EventEmitter } = require('node:events');
  const formatSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'format.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'api.js'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'cepBridge.js'), 'utf8');

  const loadBridge = (nodeReq, cepRuntime = null) => {
    const fakeWindow = {
      __adobe_cep__: cepRuntime || { getSystemPath: () => '/ext' },
      cep_node: { require: nodeReq },
    };
    const ctx = vm.createContext({
      window: fakeWindow,
      URL, Promise, AbortController, Buffer, setTimeout, clearTimeout,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    });
    vm.runInContext(formatSrc, ctx);
    vm.runInContext(apiSrc, ctx);
    vm.runInContext(bridgeSrc, ctx);
    return ctx.CrewCutCep;
  };

  // Audit #5: isFileUnlockedAsync
  const makeUnlockBridge = ({ platform, openErrCode, mode, readErrCode = null }) => {
    const nodeReq = (mod) => {
      if (mod === 'os') return { platform: () => platform };
      if (mod === 'fs') {
        return {
          open(p, flags, cb) {
            if (flags === 'r+') {
              if (openErrCode) return cb(Object.assign(new Error(openErrCode), { code: openErrCode }));
              return cb(null, 1);
            }
            if (readErrCode) return cb(Object.assign(new Error(readErrCode), { code: readErrCode }));
            return cb(null, 2);
          },
          stat(p, cb) { cb(null, { mode }); },
          close(fd, cb) { cb(null); },
        };
      }
      throw new Error('unexpected ' + mod);
    };
    return loadBridge(nodeReq);
  };

  // Read-only file on Windows & macOS resolves true (does not stall forever)
  assert.equal(await makeUnlockBridge({ platform: 'win32', openErrCode: 'EACCES', mode: 0o100444 }).isFileUnlockedAsync('/a.mov'), true);
  assert.equal(await makeUnlockBridge({ platform: 'win32', openErrCode: 'EPERM', mode: 0o100444 }).isFileUnlockedAsync('/a.mov'), true);
  assert.equal(await makeUnlockBridge({ platform: 'darwin', openErrCode: 'EACCES', mode: 0o100444 }).isFileUnlockedAsync('/a.mov'), true);
  // Windows writable file with EPERM/EACCES is still locked
  assert.equal(await makeUnlockBridge({ platform: 'win32', openErrCode: 'EPERM', mode: 0o100644 }).isFileUnlockedAsync('/a.mov'), false);
  assert.equal(await makeUnlockBridge({ platform: 'win32', openErrCode: 'EACCES', mode: 0o100644 }).isFileUnlockedAsync('/a.mov'), false);
  // EBUSY/EAGAIN/ENOENT stay locked
  assert.equal(await makeUnlockBridge({ platform: 'darwin', openErrCode: 'EBUSY', mode: 0o100644 }).isFileUnlockedAsync('/a.mov'), false);
  assert.equal(await makeUnlockBridge({ platform: 'darwin', openErrCode: 'EAGAIN', mode: 0o100644 }).isFileUnlockedAsync('/a.mov'), false);
  assert.equal(await makeUnlockBridge({ platform: 'darwin', openErrCode: 'ENOENT', mode: 0o100644 }).isFileUnlockedAsync('/a.mov'), false);

  // Audit #8: ensureHostScriptsLoaded clears cached rejection so retry succeeds
  let readCalls = 0;
  let hostReady = false;
  const retryCep = {
    getHostEnvironment: () => JSON.stringify({ appName: 'PPRO', appVersion: '25.0' }),
    getSystemPath: () => '/ext',
    evalScript(script, cb) {
      if (script.includes("? 'READY' : 'MISSING'")) return cb(hostReady ? 'READY' : 'MISSING');
      if (script.includes('ccGetHostContext()')) return cb(JSON.stringify({ ok: true, data: { host: 'PPRO', hasProject: false, items: [] } }));
      hostReady = true;
      cb('undefined');
    },
  };
  const retryBridge = loadBridge((mod) => {
    if (mod === 'path') return path.posix;
    if (mod === 'fs') {
      return {
        existsSync: () => true,
        readFileSync() {
          readCalls++;
          if (readCalls === 1) throw new Error('transient read error');
          return '/* ok */';
        },
      };
    }
    throw new Error('unexpected ' + mod);
  }, retryCep);
  await assert.rejects(() => retryBridge.getHostContext(), /transient read error/);
  const secondCtx = await retryBridge.getHostContext();
  assert.equal(secondCtx.host, 'PPRO');
  assert.equal(hostReady, true);

  // Audit #12: uploadFileStream times out cleanly and destroys stream + request
  let streamDestroyed = false;
  let reqDestroyed = false;
  let timeoutHandler = null;
  const uploadBridge = loadBridge((mod) => {
    if (mod === 'fs') {
      return {
        createReadStream() {
          const s = new EventEmitter();
          s.pipe = () => s;
          s.destroy = () => { streamDestroyed = true; };
          return s;
        },
      };
    }
    if (mod === 'https') {
      return {
        request() {
          const req = new EventEmitter();
          req.setTimeout = (ms, cb) => {
            if (ms > 0 && typeof cb === 'function') timeoutHandler = cb;
          };
          req.destroy = () => { reqDestroyed = true; };
          return req;
        },
      };
    }
    throw new Error('unexpected ' + mod);
  });
  const upPromise = uploadBridge.uploadFileStream({
    url: 'https://upload.example/file',
    filePath: '/tmp/project.prproj',
    sizeBytes: 100,
    timeoutMs: 25,
  });
  assert.equal(typeof timeoutHandler, 'function');
  timeoutHandler();
  await assert.rejects(upPromise, (err) => err && err.code === 'ETIMEDOUT' && /timed out/i.test(err.message));
  assert.equal(streamDestroyed, true);
  assert.equal(reqDestroyed, true);
  await assert.rejects(
    () => uploadBridge.uploadFileStream({ url: 'file:///etc/passwd', filePath: '/tmp/a', sizeBytes: 1 }),
    /protocol/i
  );
});

test('Audit #1: handleUnlink resets workspace state and empty renderCutSelector hides btnLoadMoreCuts', async () => {
  const h = createAppHarness({
    hook: `
      root.__test = {
        seed: function () {
          recentVideos = [{ id: 'v1', title: 'Cut 1', duration_s: 10 }];
          hasMoreVideos = true;
          nextVideosOffset = 50;
          foldersList = [{ id: 'f1', name: 'Client' }];
          selectedCutId = 'v1';
          currentComments = [{ id: 'c1', text: 'Note', timecodeSeconds: 2 }];
          encodingProgressMap = { v1: 40 };
          lastUploadResult = { videoId: 'v1', reviewUrl: 'https://app.crewcut.in/review/tok' };
          syncedCommentIds.add('c1');
          renderCutSelector(recentVideos);
        },
        renderEmpty: function () {
          hasMoreVideos = false;
          renderCutSelector([]);
        },
        snapshot: function () {
          return {
            recentLen: recentVideos.length,
            hasMoreVideos: hasMoreVideos,
            nextVideosOffset: nextVideosOffset,
            foldersLen: foldersList.length,
            selectedCutId: selectedCutId,
            commentsLen: currentComments.length,
            progressKeys: Object.keys(encodingProgressMap).length,
            lastUploadResult: lastUploadResult,
            syncedSize: syncedCommentIds.size,
          };
        },
      };
    `,
  });

  h.ctx.__test.seed();
  h.el('upload-result-card').hidden = false;
  h.el('btn-load-more-cuts').hidden = false;
  h.el('feedback-delete-confirm').hidden = false;

  await h.el('btn-unlink').trigger('click');
  assert.deepEqual({ ...h.ctx.__test.snapshot() }, {
    recentLen: 0,
    hasMoreVideos: false,
    nextVideosOffset: null,
    foldersLen: 0,
    selectedCutId: '',
    commentsLen: 0,
    progressKeys: 0,
    lastUploadResult: null,
    syncedSize: 0,
  });
  assert.equal(h.el('upload-result-card').hidden, true);
  assert.equal(h.el('btn-load-more-cuts').hidden, true);
  assert.equal(h.el('feedback-delete-confirm').hidden, true);

  // Also ensure empty renderCutSelector directly hides btnLoadMoreCuts
  h.el('btn-load-more-cuts').hidden = false;
  h.ctx.__test.renderEmpty();
  assert.equal(h.el('btn-load-more-cuts').hidden, true);
});

test('Audit #2: stale comment and project-file responses do not overwrite newer selections', async () => {
  const commentResolvers = {};
  const fileResolvers = {};
  const h = createAppHarness({
    apiClient: {
      getComments: ({ videoId }) => new Promise((r) => { commentResolvers[videoId] = r; }),
      listFiles: ({ projectId }) => new Promise((r) => { fileResolvers[projectId] = r; }),
    },
    hook: `
      root.__test = {
        selectCut: function (id) {
          recentVideos = [{ id: 'v1', title: 'Cut 1' }, { id: 'v2', title: 'Cut 2' }];
          selectedCutId = id;
          return loadCommentsForSelectedCut();
        },
        selectFolder: function (id) {
          foldersList = [{ id: 'p1', name: 'Proj 1' }, { id: 'p2', name: 'Proj 2' }];
          el.uploadFolderSelect.value = id;
          return loadProjectFilesForSelectedFolder();
        },
        commentIds: function () { return currentComments.map(function (c) { return c.id; }); },
      };
    `,
  });

  const c1 = h.ctx.__test.selectCut('v1');
  const c2 = h.ctx.__test.selectCut('v2');
  commentResolvers.v2({ comments: [{ id: 'new-c2', text: 'Fresh', timecodeSeconds: 3 }] });
  await c2;
  assert.deepEqual(h.ctx.__test.commentIds(), ['new-c2']);
  commentResolvers.v1({ comments: [{ id: 'stale-c1', text: 'Stale', timecodeSeconds: 1 }] });
  await c1;
  assert.deepEqual(h.ctx.__test.commentIds(), ['new-c2']);

  const f1 = h.ctx.__test.selectFolder('p1');
  const f2 = h.ctx.__test.selectFolder('p2');
  fileResolvers.p2({ files: [{ id: 'file-2', name: 'proj2.prproj', size_bytes: 512 }] });
  await f2;
  const renderedNames = () => h.el('project-files-list').children.map((row) => row.children[0].children[0].textContent);
  assert.deepEqual(renderedNames(), ['proj2.prproj']);
  fileResolvers.p1({ files: [{ id: 'file-1', name: 'stale1.prproj', size_bytes: 256 }] });
  await f1;
  assert.deepEqual(renderedNames(), ['proj2.prproj']);
});

test('Audit #3 (app): btnSyncMarkers marks only host syncedIds and guards legacy fallback', async () => {
  let hostResp = { ok: true, data: { added: 1, skipped: 0, skippedGeneral: 2, syncedIds: ['c1'] } };
  const h = createAppHarness({
    cep: {
      syncMarkers: async () => hostResp,
    },
    hook: `
      root.__test = {
        seed: function () {
          recentVideos = [{ id: 'v1', title: 'Cut 1' }];
          selectedCutId = 'v1';
          currentComments = [
            { id: 'c1', text: 'Good', timecodeSeconds: 2 },
            { id: 'c2', text: 'Failed setValueAtTime', timecodeSeconds: 4 },
            { id: 'c3', text: 'Empty tc', timecodeSeconds: '' },
          ];
          syncedCommentIds.clear();
        },
        synced: function () { return Array.from(syncedCommentIds); },
      };
    `,
  });

  h.ctx.__test.seed();
  await h.el('btn-sync-markers').trigger('click');
  assert.deepEqual(h.ctx.__test.synced(), ['c1']);

  // Legacy host response without syncedIds and with added=0, skipped=0 marks nothing
  h.ctx.__test.seed();
  hostResp = { ok: true, data: { added: 0, skipped: 0, skippedGeneral: 1 } };
  await h.el('btn-sync-markers').trigger('click');
  assert.deepEqual(h.ctx.__test.synced(), []);
  assert.match(h.el('sync-status-line').textContent, /no markers were synced/i);
});

test('Audit #4 (app): Premiere cancel warns about AME and skips deleting locked temp file', async () => {
  const deleted = [];
  let unlocked = false;
  const h = createAppHarness({
    cep: {
      cancelHostRender: async () => ({
        ok: true,
        data: { status: 'cancelled', ameStopSupported: false, message: 'Cancel manually in Adobe Media Encoder.' },
      }),
      isFileUnlockedAsync: async () => unlocked,
      statFileAsync: async () => ({ exists: true, sizeBytes: 1024 }),
      deleteFileSafe: (p) => { deleted.push(p); return true; },
    },
    hook: `
      root.__test = {
        arm: function () {
          currentHost = { inCep: true, hasProject: true, host: 'PPRO' };
          activeTransfer = { renderJobId: 'job-1', renderMode: '', tempPath: '/tmp/ppro.mp4', cancelled: false, tusHandle: null };
        },
      };
    `,
  });

  h.ctx.__test.arm();
  await h.el('btn-upload-cancel').trigger('click');
  assert.deepEqual(deleted, []);
  assert.equal(h.el('upload-error').hidden, false);
  assert.match(h.el('upload-error').textContent, /Media Encoder/i);
  assert.match(h.el('upload-error').textContent, /not deleted/i);

  unlocked = true;
  h.ctx.__test.arm();
  await h.el('btn-upload-cancel').trigger('click');
  assert.deepEqual(deleted, ['/tmp/ppro.mp4']);
});

test('Audit #5 & #11 (app): AE mode=ame stops on missing/stalled output and preserves real .avi path', async () => {
  let fakeNow = 0;
  const origDateNow = Date.now;
  const makeDate = function (...args) { return new origDateNow(...args); };
  const makeAeHarness = ({ startOutputPath = '/tmp/ae.avi', statImpl }) => {
    fakeNow = 0;
    const h = createAppHarness({
      setTimeoutImpl: (fn) => { fakeNow += 1000; fn(); return 0; },
      cep: {
        getTempRenderPath: () => '/tmp/ae.mp4',
        startHostRender: async () => ({ ok: true, data: { jobId: 'ae-ame-1', status: 'rendering', mode: 'ame', outputPath: startOutputPath } }),
        statFileAsync: statImpl,
        isFileUnlockedAsync: async () => false,
      },
      hook: `
        currentHost = { inCep: true, hasProject: true, host: 'AEFT' };
        root.__test = { render: renderFromHost };
      `,
    });
    h.ctx.Date = Object.assign(makeDate, { now: () => fakeNow });
    return h;
  };

  // Missing file times out with actionable AME error
  const hMissing = makeAeHarness({ statImpl: async () => ({ exists: false, sizeBytes: 0 }) });
  await assert.rejects(
    () => hMissing.ctx.__test.render('AE Cut', false, 'comp-1', 'Comp 1'),
    /Media Encoder|missing|output/i
  );

  // Stalled growing file times out instead of hanging forever
  const hStalled = makeAeHarness({ statImpl: async () => ({ exists: true, sizeBytes: 2048 }) });
  await assert.rejects(
    () => hStalled.ctx.__test.render('AE Cut', false, 'comp-1', 'Comp 1'),
    /Media Encoder|locked|read-only|stalled/i
  );

  // Immediate complete AE Lossless render preserves .avi outputPath
  const hAvi = createAppHarness({
    cep: {
      getTempRenderPath: () => '/tmp/ae.mp4',
      startHostRender: async () => ({ ok: true, data: { jobId: 'ae-1', status: 'complete', outputPath: '/tmp/ae.avi' } }),
    },
    hook: `
      currentHost = { inCep: true, hasProject: true, host: 'AEFT' };
      root.__test = { render: renderFromHost };
    `,
  });
  assert.equal(await hAvi.ctx.__test.render('AE Cut', false, 'comp-1', 'Comp 1'), '/tmp/ae.avi');
});

test('Audit #12 (app): btnUploadProjectFile recomputes disabled state in finally and surfaces timeout error', async () => {
  let uploadBehavior = async () => {
    throw Object.assign(new Error('File upload timed out after 500 ms.'), { code: 'ETIMEDOUT' });
  };
  const h = createAppHarness({
    apiClient: {
      signProjectFileUpload: async () => ({ mode: 'direct', uploadUrl: 'https://upload.example/p', method: 'PUT' }),
      completeProjectFileUpload: async () => ({ success: true }),
      listFiles: async () => ({ files: [] }),
      getContext: async () => ({ user: { email: 'ed@crewcut.in', plan: 'plus', storageUsedBytes: 0, storageLimitBytes: 10000 } }),
    },
    cep: {
      pickFileDialog: () => ({ path: '/tmp/proj.prproj', name: 'proj.prproj', sizeBytes: 100 }),
      uploadFileStream: (...args) => uploadBehavior(...args),
    },
    hook: `
      root.__test = {
        setFolders: function (list, selected) {
          foldersList = list.slice();
          el.uploadFolderSelect.value = selected;
        },
        clearFolder: function () { el.uploadFolderSelect.value = ''; },
      };
    `,
  });

  h.ctx.__test.setFolders([{ id: 'p1', name: 'Client' }], 'p1');
  await h.el('btn-upload-project-file').trigger('click');
  assert.equal(h.el('btn-upload-project-file').disabled, false);
  assert.equal(h.el('project-files-error').hidden, false);
  assert.match(h.el('project-files-error').textContent, /timed out/i);

  // If folder was cleared before upload finished, finally must keep button disabled
  uploadBehavior = async () => {
    h.ctx.__test.clearFolder();
    return { success: true };
  };
  await h.el('btn-upload-project-file').trigger('click');
  assert.equal(h.el('btn-upload-project-file').disabled, true);
});

test('Audit #17: deleting a cut decrements nextVideosOffset without going negative', async () => {
  const h = createAppHarness({
    apiClient: {
      deleteVideo: async () => ({ success: true }),
      getComments: async () => ({ comments: [] }),
      getContext: async () => ({ user: { email: 'ed@crewcut.in', plan: 'plus', storageUsedBytes: 0, storageLimitBytes: 1000 } }),
    },
    hook: `
      root.__test = {
        setState: function (videos, offset) {
          recentVideos = videos.slice();
          selectedCutId = videos[0] ? videos[0].id : '';
          nextVideosOffset = offset;
          renderCutSelector(recentVideos);
        },
        getOffset: function () { return nextVideosOffset; },
        getVideoIds: function () { return recentVideos.map(function (v) { return v.id; }); },
      };
    `,
  });

  h.ctx.__test.setState([{ id: 'v1', title: 'Cut 1' }, { id: 'v2', title: 'Cut 2' }], 50);
  await h.el('btn-feedback-delete-confirm').trigger('click');
  assert.deepEqual(h.ctx.__test.getVideoIds(), ['v2']);
  assert.equal(h.ctx.__test.getOffset(), 49);

  // Never goes below 0
  h.ctx.__test.setState([{ id: 'v3', title: 'Cut 3' }], 0);
  await h.el('btn-feedback-delete-confirm').trigger('click');
  assert.equal(h.ctx.__test.getOffset(), 0);

  // Remains null when pagination offset is null
  h.ctx.__test.setState([{ id: 'v4', title: 'Cut 4' }], null);
  await h.el('btn-feedback-delete-confirm').trigger('click');
  assert.equal(h.ctx.__test.getOffset(), null);
});

test('Follow-up hardening: normalizeBaseUrl, computeQuotaStats, migrateAppUrl, and loader rollback/toast', async () => {
  const Format = require('../client/lib/format.js');
  const Api = require('../client/lib/api.js');

  assert.equal(Format.computeQuotaStats(100, 0).remainingBytes, null);
  assert.equal(Format.normalizeBaseUrl('https://app.crewcut.in/', ''), 'https://app.crewcut.in');
  assert.equal(Format.normalizeBaseUrl('http://localhost:5173/', ''), 'http://localhost:5173');
  assert.throws(() => Format.normalizeBaseUrl('http://evil.example/api', ''), /https/i);
  assert.throws(() => Format.normalizeBaseUrl('javascript:alert(1)', ''), /url|http/i);

  assert.equal(Api.migrateAppUrl('javascript:alert(1)'), '');
  assert.equal(Api.migrateAppUrl('file:///etc/passwd'), '');
  assert.equal(Api.migrateAppUrl('https://beta.crewcut.in/review/tok'), 'https://app.crewcut.in/review/tok');

  // loader.js: mid-loop rename failure rolls back already-renamed files and toast action is a <button type="button">
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const loaderSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'loader.js'), 'utf8')
    .replace("var OTA_PUBLIC_KEY_PEM = '';", 'var OTA_PUBLIC_KEY_PEM = ' + JSON.stringify(publicKeyPem) + ';');
  const appBody = 'a'.repeat(600);
  const cssBody = 'b'.repeat(600);
  const signedUpdateMeta = {
    version: '1.0.9',
    sha256: { 'app.js': sha256(appBody), 'styles.css': sha256(cssBody) },
    signature: crypto.sign(
      null,
      Buffer.from(['1.0.9', '', sha256(appBody), sha256(cssBody)].join('\n'), 'utf8'),
      privateKey
    ).toString('base64'),
  };
  const files = new Map([
    ['/ext/client/version.json', JSON.stringify({ version: '1.0.8' })],
    ['/ext/client/app.js', 'OLD_APP'],
    ['/ext/client/styles.css', 'OLD_CSS'],
  ]);
  const toasts = [];
  let renameCount = 0;
  const makeNode = (tag) => {
    const attrs = {};
    return {
      tag, attrs, type: '', style: {}, textContent: '', children: [],
      setAttribute(k, v) { attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener() {},
    };
  };
  const makeCtx = (failOnRename) => {
    const ctx = {
      Buffer,
      setTimeout: () => 0,
      clearTimeout() {},
      fetch: async (url) => ({
        ok: true,
        json: async () => signedUpdateMeta,
        text: async () => (url.includes('/app.js') ? appBody : cssBody),
      }),
      document: {
        createElement: makeNode,
        createTextNode: (t) => ({ textContent: t }),
        body: { appendChild: (n) => toasts.push(n) },
      },
      window: { addEventListener() {}, location: { reload() {} } },
      CrewCutCep: {
        getCepRuntime: () => ({ getSystemPath: () => '/ext' }),
        getNodeRequire: () => (mod) => {
          if (mod === 'crypto') return crypto;
          if (mod === 'path') return path.posix;
          if (mod === 'fs') {
            return {
              readFileSync: (p) => { if (!files.has(p)) throw new Error('ENOENT'); return files.get(p); },
              writeFileSync: (p, v) => files.set(p, v),
              renameSync(from, to) {
                renameCount++;
                if (failOnRename && renameCount === 2) throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
                files.set(to, files.get(from));
                files.delete(from);
              },
              unlinkSync: (p) => files.delete(p),
            };
          }
          throw new Error('unexpected ' + mod);
        },
        toFsPath: (p) => p,
      },
    };
    vm.runInNewContext(loaderSrc, ctx);
    return ctx.CrewCutUpdater;
  };

  const uRollback = makeCtx(true);
  await uRollback.checkAndApplyUpdates();
  assert.equal(uRollback.getStatus().state, 'error');
  assert.equal(files.get('/ext/client/app.js'), 'OLD_APP');
  assert.equal(files.get('/ext/client/styles.css'), 'OLD_CSS');
  assert.equal(JSON.parse(files.get('/ext/client/version.json')).version, '1.0.8');

  renameCount = 0;
  const uOk = makeCtx(false);
  const p1 = uOk.checkAndApplyUpdates();
  const p2 = uOk.checkAndApplyUpdates();
  assert.equal(p1, p2);
  await p1;
  assert.equal(uOk.getStatus().state, 'updated');
  const reloadBtn = toasts[0].children.find((c) => c.tag === 'button');
  assert.ok(reloadBtn);
  assert.equal(reloadBtn.type, 'button');
});

test('Ponytail audit fixes: upload URL scheme, pickFileDialog URL decode, CSP, installers', async () => {
  const { EventEmitter } = require('node:events');
  const urlMod = require('node:url');
  const formatSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'format.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'api.js'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'client', 'lib', 'cepBridge.js'), 'utf8');

  const requestedUrls = [];
  const statPaths = [];
  const fakeWindow = {
    __adobe_cep__: { getSystemPath: () => '/ext' },
    cep: {
      fs: {
        showOpenDialog: () => ({ err: 0, data: ['file:///C:/Projects/Cut%20%231%3Fv2.prproj'] }),
      },
    },
    cep_node: {
      require: (mod) => {
        if (mod === 'url') return urlMod;
        if (mod === 'path') return path.win32;
        if (mod === 'fs') {
          return {
            statSync: (p) => { statPaths.push(p); return { isFile: () => true, size: 128 }; },
            createReadStream: () => {
              const s = new EventEmitter();
              s.pipe = () => s;
              s.destroy = () => {};
              return s;
            },
          };
        }
        if (mod === 'http' || mod === 'https') {
          return {
            request: (opts, cb) => {
              requestedUrls.push(`${opts.protocol}//${opts.hostname}${opts.port ? ':' + opts.port : ''}${opts.path}`);
              const req = new EventEmitter();
              req.setTimeout = () => {};
              req.destroy = () => {};
              queueMicrotask(() => {
                const res = new EventEmitter();
                res.statusCode = 200;
                cb(res);
                res.emit('data', Buffer.from('{"success":true}'));
                res.emit('end');
              });
              return req;
            },
          };
        }
        throw new Error('unexpected ' + mod);
      },
    },
  };
  const ctx = vm.createContext({
    window: fakeWindow,
    URL, Promise, AbortController, Buffer, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  vm.runInContext(formatSrc, ctx);
  vm.runInContext(apiSrc, ctx);
  vm.runInContext(bridgeSrc, ctx);

  // Non-loopback http:// and file:// rejected before opening stream or sending API key
  await assert.rejects(
    () => ctx.CrewCutCep.uploadFileStream({ url: 'http://evil.example/upload', filePath: '/tmp/a', sizeBytes: 1, apiKey: 'cc_live_secret' }),
    /protocol|https/i
  );
  await assert.rejects(
    () => ctx.CrewCutCep.uploadFileStream({ url: 'file:///etc/passwd', filePath: '/tmp/a', sizeBytes: 1 }),
    /protocol|https/i
  );
  assert.equal(requestedUrls.length, 0);

  // Loopback http:// and https:// allowed
  await ctx.CrewCutCep.uploadFileStream({ url: 'http://localhost:8080/up', filePath: '/tmp/a', sizeBytes: 1 });
  await ctx.CrewCutCep.uploadFileStream({ url: 'http://127.0.0.1:8080/up', filePath: '/tmp/a', sizeBytes: 1 });
  await ctx.CrewCutCep.uploadFileStream({ url: 'http://[::1]:8080/up', filePath: '/tmp/a', sizeBytes: 1 });
  await ctx.CrewCutCep.uploadFileStream({ url: 'https://upload.crewcut.in/up', filePath: '/tmp/a', sizeBytes: 1 });
  assert.equal(requestedUrls.length, 4);

  // pickFileDialog passes url module so %23 / %3F / %20 decode cleanly
  const picked = ctx.CrewCutCep.pickFileDialog('Pick');
  assert.ok(picked);
  assert.equal(statPaths[0], 'C:\\Projects\\Cut #1?v2.prproj');

  // UNC file URL decodes via node url.fileURLToPath
  assert.equal(
    ctx.CrewCutCep.toFsPath('file://server/share/My%20Cut%20%232.prproj', urlMod),
    process.platform === 'win32' ? '\\\\server\\share\\My Cut #2.prproj' : '//server/share/My Cut #2.prproj'
  );

  // CSP meta tag in index.html & installers omit .debug and check errors
  const html = fs.readFileSync(path.join(repoRoot, 'client', 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /script-src 'self'/);

  const installBat = fs.readFileSync(path.join(repoRoot, 'install.bat'), 'utf8');
  assert.doesNotMatch(installBat, /\.debug/);
  assert.match(installBat, /goto :fail/);
  assert.match(installBat, /exit \/b 1/);

  const installPs1 = fs.readFileSync(path.join(repoRoot, 'scripts', 'install-dev.ps1'), 'utf8');
  assert.doesNotMatch(installPs1, /foreach \(\$rel in @\([^)]*'\.debug'/);
});

test('Ponytail audit fixes: PPRO string In/Out + independent bind tracking, AE marker merge', () => {
  const commonSrc = fs.readFileSync(path.join(repoRoot, 'host', 'common.jsx'), 'utf8');
  const pproSrc = fs.readFileSync(path.join(repoRoot, 'host', 'ppro.jsx'), 'utf8');
  const aeftSrc = fs.readFileSync(path.join(repoRoot, 'host', 'aeft.jsx'), 'utf8');

  // PPRO parses string getInPoint()/getOutPoint() and ignores unset -400000
  const bindCounts = { onEncoderJobComplete: 0, onEncoderJobError: 0 };
  let failErrorBind = true;
  function FakeFile(p) { this.fsName = p; this.exists = true; this.length = 10; this.parent = { exists: true, create() {} }; }
  const pproCtx = vm.createContext({
    File: FakeFile,
    app: {
      version: '24.0',
      encoder: {
        ENCODE_IN_TO_OUT: 1, ENCODE_ENTIRE: 0, launchEncoder() {},
        bind: (evt) => {
          bindCounts[evt]++;
          if (evt === 'onEncoderJobError' && failErrorBind) throw new Error('err bind fail');
        },
        encodeSequence: () => 'job-x',
        startBatch() {},
      },
      project: {
        name: 'Proj.prproj',
        activeSequence: {
          sequenceID: 's1', name: 'Seq Str', zeroPoint: '0', end: String(254016000000 * 60),
          getInPoint: () => '4.5',
          getOutPoint: () => '18.25',
        },
        sequences: {
          numSequences: 2,
          0: {
            sequenceID: 's1', name: 'Seq Str', zeroPoint: '0', end: String(254016000000 * 60),
            getInPoint: () => '4.5',
            getOutPoint: () => '18.25',
          },
          1: {
            sequenceID: 's2', name: 'Seq Unset', zeroPoint: '0', end: String(254016000000 * 60),
            getInPointAsTime: () => ({ seconds: -400000 }),
            getOutPointAsTime: () => ({ seconds: -400000 }),
            getInPoint: () => '-400000',
            getOutPoint: () => '-400000',
          },
        },
      },
    },
  });
  vm.runInContext(commonSrc, pproCtx);
  vm.runInContext(pproSrc, pproCtx);
  const pproInfo = JSON.parse(vm.runInContext('__ccOk(__ccPproGetContext())', pproCtx));
  assert.equal(pproInfo.data.items[0].hasWorkRange, true);
  assert.equal(pproInfo.data.items[0].rangeStartSeconds, 4.5);
  assert.equal(pproInfo.data.items[0].rangeEndSeconds, 18.25);
  assert.equal(pproInfo.data.items[1].hasWorkRange, false);

  // Calling startRender twice when error bind fails once must NOT double-bind onEncoderJobComplete
  vm.runInContext('__ccPproStartRender("C:/tmp/a.mp4", false, "", "C:/p.epr")', pproCtx);
  failErrorBind = false;
  vm.runInContext('__ccPproStartRender("C:/tmp/b.mp4", false, "", "C:/p.epr")', pproCtx);
  assert.equal(bindCounts.onEncoderJobComplete, 1);
  assert.equal(bindCounts.onEncoderJobError, 2);

  // AE merges comments sharing a timestamp (< 0.001s) without overwriting or duplicating [cc:<id>]
  assert.doesNotMatch(aeftSrc, /_CC_Markers/);
  const keys = [];
  function CompItem() {}
  function MarkerValue(c) { this.comment = c; this.chapter = ''; }
  const comp = Object.assign(new CompItem(), {
    id: 1, name: 'C', duration: 20, frameRate: 24,
    markerProperty: {
      get numKeys() { return keys.length; },
      nearestKeyIndex(t) {
        let best = 1;
        let bestDiff = Infinity;
        for (let i = 0; i < keys.length; i++) {
          const d = Math.abs(keys[i].time - t);
          if (d < bestDiff) { bestDiff = d; best = i + 1; }
        }
        return best;
      },
      keyTime: (idx) => keys[idx - 1].time,
      keyValue: (idx) => keys[idx - 1].value,
      setValueAtTime(t, mv) {
        const idx = keys.findIndex((k) => Math.abs(k.time - t) < 0.0001);
        if (idx >= 0) keys[idx] = { time: t, value: mv };
        else keys.push({ time: t, value: mv });
      },
    },
  });
  const aeftCtx = vm.createContext({
    CompItem, MarkerValue,
    app: { beginUndoGroup() {}, endUndoGroup() {}, project: { activeItem: comp } },
  });
  vm.runInContext(commonSrc, aeftCtx);
  vm.runInContext(aeftSrc, aeftCtx);
  const res = JSON.parse(vm.runInContext(
    '__ccOk(__ccAeftSyncMarkers([' +
      '{ id: "m1", timecodeSeconds: 5.0, author: "Ava", text: "First note" },' +
      '{ id: "m2", timecodeSeconds: 5.0004, author: "Ben", text: "Second note" },' +
      '{ id: "m2", timecodeSeconds: 5.0004, author: "Ben", text: "Duplicate" }' +
    ']))',
    aeftCtx
  ));
  assert.equal(keys.length, 1);
  assert.match(keys[0].value.comment, /First note\n\[cc:m1\]/);
  assert.match(keys[0].value.comment, /Second note\n\[cc:m2\]/);
  assert.equal((keys[0].value.comment.match(/\[cc:m2\]/g) || []).length, 1);
  assert.equal(res.data.added, 2);
  assert.equal(res.data.skipped, 1);
});

test('Ponytail audit fixes: voiceNoteUrl scheme check, unlink cancels upload & blocks post-unlink state, PPRO timeouts, 0-byte file, busy checkboxes', async () => {
  // 1. voiceNoteUrl rejects non-https (non-loopback) schemes before new Audio()
  const audioCreated = [];
  const hVoice = createAppHarness({
    hook: `
      root.__test = {
        render: renderComments,
        safe: safeAvatarUrl,
      };
    `,
  });
  hVoice.ctx.Audio = function (u) {
    audioCreated.push(u);
    this.paused = true;
    this.addEventListener = () => {};
    this.play = async () => {};
    this.pause = () => {};
  };
  hVoice.ctx.__test.render([
    { id: 'c1', text: 'bad js', timecodeSeconds: 1, voiceNoteUrl: 'javascript:alert(1)' },
    { id: 'c2', text: 'bad http', timecodeSeconds: 2, voiceNoteUrl: 'http://evil.example/voice.mp3' },
    { id: 'c3', text: 'ok https', timecodeSeconds: 3, voiceNoteUrl: 'https://cdn.crewcut.in/voice.mp3' },
  ]);
  assert.equal(hVoice.ctx.__test.safe('http://127.0.0.1:4000/a.mp3'), 'http://127.0.0.1:4000/a.mp3');
  assert.equal(hVoice.ctx.__test.safe('http://evil.example/a.mp3'), '');
  // Only c3 should render a voice player button
  const playButtons = [];
  const walk = (n) => {
    if (!n) return;
    if (n.className === 'voice-play-btn') playButtons.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(hVoice.el('comments-list'));
  assert.equal(playButtons.length, 1);
  await playButtons[0].trigger('click');
  assert.deepEqual(audioCreated, ['https://cdn.crewcut.in/voice.mp3']);

  // 2. handleUnlink cancels activeTransfer, bumps sessionSeq, and stops stale startUploadFlow / connectAndLoadContext
  let tusCancelled = false;
  let resolveTus;
  let resolveConnect;
  const savedConfigs = [];
  const hUnlink = createAppHarness({
    apiClient: {
      getContext: () => new Promise((r) => { resolveConnect = r; }),
      getComments: async () => ({ comments: [] }),
    },
    cep: {
      saveConfig: (c) => { savedConfigs.push(c); return c; },
      getTempRenderPath: () => '/tmp/u.mp4',
      startHostRender: async () => ({ ok: true, data: { status: 'complete', outputPath: '/tmp/u.mp4' } }),
      statFile: () => ({ name: 'u.mp4', sizeBytes: 100 }),
    },
    uploader: {
      startSignedTusUpload: () => ({
        cancel: async () => { tusCancelled = true; },
        isPaused: () => false,
        promise: new Promise((r) => { resolveTus = r; }),
      }),
    },
    hook: `
      currentHost = { inCep: true, hasProject: true, host: 'AEFT', activeItem: { id: 'c1', name: 'Comp', durationSeconds: 5, hasWorkRange: true } };
      hostItems = [currentHost.activeItem];
      selectedHostItemId = 'c1';
      root.__test = {
        start: startUploadFlow,
        connect: connectAndLoadContext,
        updateReady: updateUploadReadyState,
        setBusy: function (b) { activeTransfer = b ? { cancelled: false } : null; updateUploadReadyState(); },
        getLastResult: function () { return lastUploadResult; },
      };
    `,
  });

  // updateUploadReadyState disables uploadAllowDownload & uploadWorkArea while busy
  hUnlink.ctx.__test.setBusy(true);
  assert.equal(hUnlink.el('upload-allow-download').disabled, true);
  assert.equal(hUnlink.el('upload-work-area').disabled, true);
  hUnlink.ctx.__test.setBusy(false);
  assert.equal(hUnlink.el('upload-allow-download').disabled, false);
  assert.equal(hUnlink.el('upload-work-area').disabled, false);

  const uploadPromise = hUnlink.ctx.__test.start();
  await new Promise((r) => setImmediate(r));
  await hUnlink.el('btn-unlink').trigger('click');
  assert.equal(tusCancelled, true);
  resolveTus({ videoId: 'v-stale', title: 'Stale', reviewUrl: 'https://app.crewcut.in/r/stale' });
  await uploadPromise;
  assert.equal(hUnlink.ctx.__test.getLastResult(), null);
  assert.equal(hUnlink.el('upload-result-card').hidden, true);

  const connectPromise = hUnlink.ctx.__test.connect({ apiKey: 'cc_live_stale', appOrigin: 'https://app.crewcut.in' });
  const savesBefore = savedConfigs.length;
  await hUnlink.el('btn-unlink').trigger('click');
  resolveConnect({ user: { email: 'stale@crewcut.in' }, folders: [], recentVideos: [] });
  await connectPromise;
  // Unlink saved apiKey:'', stale connect must NOT save cc_live_stale afterward
  assert.equal(savedConfigs.length, savesBefore + 1);
  assert.equal(savedConfigs[savedConfigs.length - 1].apiKey, '');

  // 3. PPRO render polling times out when output file is missing
  let fakeNow = 0;
  const origNow = Date.now;
  const makeDate = function (...args) { return new origNow(...args); };
  const hPproTimeout = createAppHarness({
    setTimeoutImpl: (fn) => { fakeNow += 1000; fn(); return 0; },
    cep: {
      getTempRenderPath: () => '/tmp/ppro.mp4',
      findH264PresetAsync: async () => 'C:/p.epr',
      startHostRender: async () => ({ ok: true, data: { jobId: 'j1', status: 'rendering', outputPath: '/tmp/ppro.mp4' } }),
      statFileAsync: async () => ({ exists: false, sizeBytes: 0 }),
      getHostRenderStatus: async () => ({ ok: true, data: { status: 'rendering', fileSize: 0 } }),
    },
    hook: `
      currentHost = { inCep: true, hasProject: true, host: 'PPRO' };
      root.__test = { render: renderFromHost };
    `,
  });
  hPproTimeout.ctx.Date = Object.assign(makeDate, { now: () => fakeNow });
  await assert.rejects(() => hPproTimeout.ctx.__test.render('Cut', false, 's1', 'Seq'), /timed out/i);

  // 4. 0-byte companion project file rejected before calling signProjectFileUpload
  let signCalled = false;
  const hZero = createAppHarness({
    apiClient: {
      signProjectFileUpload: async () => { signCalled = true; return {}; },
    },
    cep: {
      pickFileDialog: () => ({ path: '/tmp/empty.prproj', name: 'empty.prproj', sizeBytes: 0 }),
    },
    hook: `
      foldersList = [{ id: 'p1', name: 'Proj' }];
      el.uploadFolderSelect.value = 'p1';
    `,
  });
  await hZero.el('btn-upload-project-file').trigger('click');
  assert.equal(signCalled, false);
  assert.match(hZero.el('project-files-error').textContent, /empty/i);
});
