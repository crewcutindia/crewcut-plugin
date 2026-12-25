import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const app = fs.readFileSync(new URL('../client/app.js', import.meta.url), 'utf8');
const betaLink = 'https://beta.crewcut.in/review/abc123xyz?download=1#notes';
const appLink = betaLink.replace('beta.', 'app.');

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function buildSignedPayload(meta) {
  const hashes = meta && meta.sha256 && typeof meta.sha256 === 'object' ? meta.sha256 : {};
  return [
    String(meta.version || ''),
    String(meta.minLoaderVersion || ''),
    String(hashes['app.js'] || '').trim().toLowerCase(),
    String(hashes['styles.css'] || '').trim().toLowerCase(),
  ].join('\n');
}

function generateOtaKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey,
  };
}

function signMeta(meta, privateKey) {
  const payload = Buffer.from(buildSignedPayload(meta), 'utf8');
  return Object.assign({}, meta, {
    signature: crypto.sign(null, payload, privateKey).toString('base64'),
  });
}

function createUpdaterSandbox({ remoteMeta, localVersion = '1.0.3', appText, cssText, publicKeyPem = '' }) {
  const files = new Map([
    ['/extension/client/version.json', JSON.stringify({ version: localVersion, changelog: 'Initial' })],
  ]);
  const toasts = [];
  let reloadHandler = null;
  const nodeReq = (name) => {
    if (name === 'crypto') return crypto;
    if (name === 'path') return path.posix;
    if (name === 'fs') {
      return {
        readFileSync: (p) => {
          if (!files.has(p)) throw new Error('ENOENT');
          return files.get(p);
        },
        writeFileSync: (p, contents) => files.set(p, contents),
        renameSync: (from, to) => {
          files.set(to, files.get(from));
          files.delete(from);
        },
        unlinkSync: (p) => files.delete(p),
      };
    }
    throw new Error('Unexpected module: ' + name);
  };
  const makeNode = (tag) => ({
    tag,
    style: {},
    textContent: '',
    children: [],
    setAttribute() {},
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener(evt, handler) {
      if (evt === 'click') reloadHandler = handler;
    },
  });
  const context = {
    Buffer,
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: async (url) => ({
      ok: true,
      json: async () => remoteMeta,
      text: async () => (url.includes('/app.js') ? appText : cssText),
    }),
    document: {
      createElement: makeNode,
      createTextNode: (t) => ({ textContent: t }),
      body: { appendChild: (el) => toasts.push(el) },
    },
    window: {
      addEventListener() {},
      location: { reload() {} },
    },
    CrewCutCep: {
      getCepRuntime: () => ({ getSystemPath: () => '/extension' }),
      getNodeRequire: () => nodeReq,
      toFsPath: (p) => p,
    },
  };
  let loader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8');
  if (publicKeyPem) {
    loader = loader.replace(
      "var OTA_PUBLIC_KEY_PEM = '';",
      'var OTA_PUBLIC_KEY_PEM = ' + JSON.stringify(publicKeyPem) + ';'
    );
  }
  vm.runInNewContext(loader, context);
  return {
    files,
    toasts,
    getReload: () => reloadHandler,
    updater: context.CrewCutUpdater,
  };
}

test('OTA app migrates settings, existing links, username display, UI patches, and render cleanup', async () => {
  const elements = new Map();
  const deleted = [];
  const makeElement = (overrides = {}) => Object.assign({
    value: '', textContent: '', checked: false, hidden: true, options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    removeAttribute() {}, setAttribute() {}, addEventListener() {},
    append(...children) { this.options.push(...children); },
    appendChild(child) { this.options.push(child); },
  }, overrides);
  elements.set('auth-heading', makeElement({ textContent: 'Link your CrewCut account' }));
  elements.set('auth-card-copy', makeElement({ textContent: 'Generate an API key in Account Settings, then paste it here to connect your edit suite.' }));
  elements.set('btn-link-account', makeElement({ textContent: 'Link Account' }));
  elements.set('api-key-hint', makeElement({ textContent: 'Starts with cc_live_ · Plus or Studio plan' }));
  elements.set('restricted-heading', makeElement({ textContent: 'Plus or Studio required' }));
  elements.set('restricted-copy', makeElement({ textContent: 'Included on Plus (75 GB) and Studio (150 GB) plans.' }));
  elements.set('btn-compare-plans', makeElement({ textContent: 'Compare Plus & Studio' }));

  const context = {
    URL, Set, setTimeout: () => 0, clearTimeout() {},
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      },
      createElement: () => makeElement(),
      createTextNode: (t) => ({ textContent: t }),
    },
    CrewCutFormat: require('../client/lib/format.js'),
    // Old installed libraries return beta URLs and have no migration helper.
    CrewCutApi: {
      DEFAULT_APP_ORIGIN: 'https://beta.crewcut.in',
      createApiClient: () => ({
        getOrCreateReviewLink: async () => ({ reviewUrl: betaLink, reviewToken: 'abc123xyz' }),
        getContext: async () => { throw new Error('Offline refresh'); },
      }),
    },
    CrewCutCep: {
      loadConfig: () => ({ appOrigin: 'https://beta.crewcut.in/', apiKey: 'existing-key' }),
      getTempRenderPath: () => '/tmp/cut.mp4',
      startHostRender: async () => ({ ok: true, data: { status: 'complete' } }),
      statFile: () => ({ name: 'cut.mp4', sizeBytes: 100 }),
      deleteFileSafe: (p) => deleted.push(p),
    },
    CrewCutUploader: {
      startSignedTusUpload: () => ({ promise: Promise.resolve({ reviewUrl: betaLink, videoId: 'v1', title: 'Cut' }) }),
    },
  };
  vm.createContext(context);
  vm.runInContext(app.replace('  init();', `
    root.testFlows = {
      config: config,
      resolve: resolveReviewUrlForCut,
      upload: startUploadFlow,
      username: displayUsername,
      identity: renderUserIdentity,
      patchUi: applyOtaUiPatches,
      result: function () { return lastUploadResult; }
    };
    currentHost = { inCep: true, hasProject: true, host: 'AEFT' };
    hostItems = [{ id: 'comp1', name: 'Cut', durationSeconds: 10 }];
    selectedHostItemId = 'comp1';
  `), context);

  // Username formatting avoids exposing full email in header
  assert.equal(context.testFlows.username({ name: 'ishantyu123456', email: 'ishantyu123456@gmail.com' }), 'ishantyu123456');
  assert.equal(context.testFlows.username({ email: 'editor@crewcut.in' }), 'editor');
  assert.equal(context.testFlows.username({}), 'Creator');

  // Profile avatar, verified blue tick, and removed masked API key
  const html = fs.readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="user-key-mask"/);
  assert.match(html, /id="user-avatar"/);
  assert.match(html, /id="user-verified-badge"/);
  assert.match(html, /#0095F6/);

  context.testFlows.identity({
    name: 'ishh_yeahh',
    email: 'ishantyu123456@gmail.com',
    avatarUrl: 'https://lh3.googleusercontent.com/a/avatar.png',
    isVerified: true,
    plan: 'studio',
  }, {
    id: 'ws-1',
    name: 'Neon Frame Studio',
    role: 'admin',
    plan: 'studio',
  });
  assert.equal(elements.get('user-email').textContent, 'ishh_yeahh');
  assert.equal(elements.get('user-verified-badge').hidden, false);
  assert.equal(elements.get('workspace-name').hidden, false);
  assert.equal(elements.get('workspace-name').textContent, 'Neon Frame Studio · Admin');
  assert.equal(elements.get('user-avatar').options[0].src, 'https://lh3.googleusercontent.com/a/avatar.png');
  assert.equal(elements.get('user-avatar').options[0].referrerPolicy, 'no-referrer');

  context.testFlows.identity({ name: 'Jane Doe', avatarUrl: 'javascript:alert(1)', isVerified: false, plan: 'free' });
  assert.equal(elements.get('user-avatar').textContent, 'JD');
  assert.equal(elements.get('user-verified-badge').hidden, true);
  assert.equal(elements.get('workspace-name').hidden, true);
  assert.equal(elements.get('workspace-name').textContent, '');

  // Legacy HTML copy patched in place by OTA app.js
  context.testFlows.patchUi();
  assert.equal(elements.get('auth-heading').textContent, 'Link your CrewCut workspace');
  assert.match(elements.get('auth-card-copy').textContent, /Workspace Settings/);
  assert.equal(elements.get('btn-link-account').textContent, 'Link Workspace');
  assert.match(elements.get('api-key-hint').textContent || '', /Starts with/);
  assert.equal(elements.get('restricted-heading').textContent, 'Paid plan required');
  assert.match(elements.get('restricted-copy').textContent, /Starter \(25 GB\), Plus \(75 GB\), and Studio \(150 GB\) workspace plans/);
  assert.equal(elements.get('btn-compare-plans').textContent, 'Compare plans');
  assert.match(html, /id="workspace-name"/);
  assert.match(app, /\/workspace#integrations/);
  assert.doesNotMatch(app, /\/account#integrations/);

  assert.equal(context.testFlows.config.appOrigin, 'https://app.crewcut.in');
  assert.equal(await context.testFlows.resolve({ reviewUrl: betaLink }), appLink);
  assert.equal(await context.testFlows.resolve({ id: 'v1' }), appLink);
  assert.equal(await context.testFlows.resolve({ reviewUrl: 'https://custom.example/review/token' }), 'https://custom.example/review/token');
  await context.testFlows.upload();
  assert.equal(elements.get('upload-error').textContent, '');
  assert.equal(elements.get('result-review-url').textContent, appLink);
  assert.equal(context.testFlows.result().reviewUrl, appLink);

  // Failed render must still clean up activeTransfer.tempPath
  context.CrewCutCep.startHostRender = async () => ({ ok: false, error: 'AME crashed' });
  await context.testFlows.upload();
  assert.deepEqual(deleted, ['/tmp/cut.mp4']);
});

test('OTA updater blocks unsigned self-rewrites by default and verifies Ed25519 signatures when pinned', async () => {
  const metadata = JSON.parse(fs.readFileSync(new URL('../client/version.json', import.meta.url), 'utf8'));
  const css = fs.readFileSync(new URL('../client/styles.css', import.meta.url), 'utf8');
  assert.equal(metadata.sha256['app.js'], sha256(app));
  assert.equal(metadata.sha256['styles.css'], sha256(css));

  // 0. Default unpinned loader NEVER writes unsigned remote files; notifies user to download signed installer
  const sUnpinned = createUpdaterSandbox({ remoteMeta: metadata, localVersion: '1.0.4', appText: app, cssText: css });
  await sUnpinned.updater.checkAndApplyUpdates();
  assert.equal(sUnpinned.updater.getStatus().state, 'available');
  assert.equal(sUnpinned.files.has('/extension/client/app.js'), false);
  assert.equal(sUnpinned.files.has('/extension/client/styles.css'), false);
  assert.equal(JSON.parse(sUnpinned.files.get('/extension/client/version.json')).version, '1.0.4');
  assert.match(sUnpinned.toasts[0].textContent, /signed installer/i);

  const { publicKeyPem, privateKey } = generateOtaKeypair();
  const signedMeta = signMeta(metadata, privateKey);

  // 1. Pinned loader rejects unsigned remote metadata without writing files
  const sUnsigned = createUpdaterSandbox({
    remoteMeta: metadata,
    localVersion: '1.0.4',
    appText: app,
    cssText: css,
    publicKeyPem,
  });
  await sUnsigned.updater.checkAndApplyUpdates();
  assert.equal(sUnsigned.updater.getStatus().state, 'error');
  assert.equal(sUnsigned.files.has('/extension/client/app.js'), false);

  // 2. Pinned loader rejects tampered Ed25519 signature without writing files
  const sBadSig = createUpdaterSandbox({
    remoteMeta: Object.assign({}, signedMeta, { signature: Buffer.from('bad-signature').toString('base64') }),
    localVersion: '1.0.4',
    appText: app,
    cssText: css,
    publicKeyPem,
  });
  await sBadSig.updater.checkAndApplyUpdates();
  assert.equal(sBadSig.updater.getStatus().state, 'error');
  assert.equal(sBadSig.files.has('/extension/client/app.js'), false);

  // 3. Pinned loader upgrades 1.0.4 -> current atomically when Ed25519 signature & hashes match
  const s1 = createUpdaterSandbox({
    remoteMeta: signedMeta,
    localVersion: '1.0.4',
    appText: app,
    cssText: css,
    publicKeyPem,
  });
  await s1.updater.checkAndApplyUpdates();
  assert.equal(s1.files.get('/extension/client/app.js'), app);
  assert.equal(JSON.parse(s1.files.get('/extension/client/version.json')).version, metadata.version);
  assert.equal(s1.updater.getStatus().state, 'updated');
  assert.equal(typeof s1.getReload(), 'function');
  assert.equal(s1.toasts[0].innerHTML, undefined);
  assert.match(s1.toasts[0].textContent, new RegExp(metadata.version.replace(/\./g, '\\.')));

  // 4. Subsequent check sees local version.json and does NOT re-download or spam toast
  await s1.updater.checkAndApplyUpdates();
  assert.equal(s1.updater.getStatus().state, 'current');
  assert.equal(s1.toasts.length, 1);

  // 5. Rejects mismatched SHA-256 without overwriting local files
  const badHash = signMeta(Object.assign({}, metadata, {
    version: '9.9.9',
    sha256: { 'app.js': '0'.repeat(64), 'styles.css': sha256(css) },
  }), privateKey);
  const s2 = createUpdaterSandbox({
    remoteMeta: badHash,
    localVersion: metadata.version,
    appText: app,
    cssText: css,
    publicKeyPem,
  });
  await s2.updater.checkAndApplyUpdates();
  assert.equal(s2.updater.getStatus().state, 'error');
  assert.equal(s2.files.has('/extension/client/app.js'), false);

  // 6. Prompts reinstall when minLoaderVersion exceeds current loader
  const needsReinstall = signMeta(Object.assign({}, metadata, { version: '1.1.0', minLoaderVersion: '1.1.0' }), privateKey);
  const s3 = createUpdaterSandbox({
    remoteMeta: needsReinstall,
    localVersion: metadata.version,
    appText: app,
    cssText: css,
    publicKeyPem,
  });
  await s3.updater.checkAndApplyUpdates();
  assert.equal(s3.updater.getStatus().state, 'reinstall');
  assert.equal(s3.files.has('/extension/client/app.js'), false);
  assert.match(s3.toasts[0].textContent, /requires reinstalling/);
});

test('stuck hybrid 1.0.5/1.0.8 OTA install gets reinstall prompt and friendly library-mismatch error', async () => {
  const metadata = JSON.parse(fs.readFileSync(new URL('../client/version.json', import.meta.url), 'utf8'));

  // 1. Simulate a 1.0.5 loader whose local version.json was overwritten to 1.0.8 pre-gate
  const files = new Map([
    ['/extension/client/version.json', JSON.stringify({ version: '1.0.8', changelog: 'Pre-gate' })],
  ]);
  const toasts = [];
  const legacyLoader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8')
    .replace("var LOCAL_VERSION = '1.0.8';", "var LOCAL_VERSION = '1.0.5';");
  const nodeReq = (name) => {
    if (name === 'path') return path.posix;
    if (name === 'fs') return { readFileSync: (p) => files.get(p) };
    throw new Error('Unexpected module: ' + name);
  };
  const loaderCtx = {
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: async () => ({ ok: true, json: async () => metadata }),
    document: {
      createElement: () => ({ style: {}, textContent: '', setAttribute() {}, appendChild() {}, addEventListener() {} }),
      createTextNode: (t) => ({ textContent: t }),
      body: { appendChild: (el) => toasts.push(el) },
    },
    window: { addEventListener() {}, location: { reload() {} } },
    CrewCutCep: { getCepRuntime: () => ({ getSystemPath: () => '/extension' }), getNodeRequire: () => nodeReq, toFsPath: (p) => p },
  };
  vm.runInNewContext(legacyLoader, loaderCtx);
  await loaderCtx.CrewCutUpdater.checkAndApplyUpdates();
  assert.equal(loaderCtx.CrewCutUpdater.getStatus().state, 'reinstall');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].textContent, /requires reinstalling/);

  // 2. If app.js ever loads alongside an older api.js missing deleteComment, report a reinstall error
  const elements = new Map();
  const makeEl = (tag) => ({
    tagName: tag || 'DIV', value: '', textContent: '', innerHTML: '', checked: false, hidden: false, disabled: false,
    style: {}, options: [], children: [], listeners: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, removeAttribute() {},
    addEventListener(evt, fn) { (this.listeners[evt] = this.listeners[evt] || []).push(fn); },
    append(...c) { this.children.push(...c); this.options.push(...c); },
    appendChild(c) { this.children.push(c); this.options.push(c); return c; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    focus() {},
  });
  const doc = {
    body: makeEl('BODY'),
    getElementById(id) { if (!elements.has(id)) elements.set(id, makeEl('DIV')); return elements.get(id); },
    createElement(tag) { return makeEl(tag.toUpperCase()); },
    createTextNode: (t) => ({ textContent: t }),
    querySelector() { return makeEl('DIV'); },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const appCtx = {
    URL, Set, Promise, setTimeout: () => 0, clearTimeout() {},
    document: doc,
    window: { addEventListener() {}, localStorage: { getItem: () => 'true', setItem() {} } },
    localStorage: { getItem: () => 'true', setItem() {} },
    CrewCutFormat: require('../client/lib/format.js'),
    CrewCutApi: {
      createApiClient: () => ({
        getContext: async () => ({ user: { email: 'test@crewcut.in', plan: 'plus' }, folders: [], recentVideos: [{ id: 'v1', title: 'Cut 1', reviewToken: 'tok1' }] }),
        getComments: async () => ({ comments: [{ id: 'c1', text: 'Hi', authorName: 'jiggs.dev', timecodeSeconds: 0, createdAt: new Date().toISOString() }] }),
      }),
    },
    CrewCutCep: {
      loadConfig: () => ({ apiKey: 'cc_live_0123456789abcdef', apiBaseUrl: 'https://example.supabase.co/functions/v1', appOrigin: 'https://app.crewcut.in', betaNoticeSeen: true }),
      saveConfig: (c) => c,
      getHostEnvironment: () => ({ inCep: true, host: 'AEFT', hostLabel: 'After Effects', appVersion: '24.4x47' }),
      getHostContext: async () => ({ inCep: true, host: 'AEFT', hostLabel: 'After Effects', appVersion: '24.4x47', hasProject: false, items: [] }),
    },
    CrewCutUploader: { createUploader: () => ({}) },
  };
  vm.runInNewContext(
    app.replace('  init();', '  root.__t = { setCut: function(c){ recentVideos=[c]; selectedCutId=c.id; }, load: loadCommentsForSelectedCut, mismatch: hasOutdatedLibraries }; init();'),
    appCtx
  );
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  assert.equal(appCtx.__t.mismatch(), true);
  assert.equal(elements.get('runtime-status').textContent, 'Reinstall latest package');
  appCtx.__t.setCut({ id: 'v1', title: 'Cut 1', reviewToken: 'tok1' });
  await appCtx.__t.load();
  const findBtn = (node, text) => {
    if (!node) return null;
    if (node.tagName === 'BUTTON' && node.textContent === text) return node;
    for (const c of node.children || []) { const r = findBtn(c, text); if (r) return r; }
    return null;
  };
  const delBtn = findBtn(elements.get('comments-list'), 'Delete');
  await delBtn.listeners.click[0]();
  await delBtn.listeners.click[0]();
  assert.match(elements.get('feedback-error').textContent, /Reinstall the latest CrewCut package/);
  assert.doesNotMatch(elements.get('feedback-error').textContent, /is not a function/);
});

test('loader.js rejects HTTP redirects via redirect: error', async () => {
  const loader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8');
  let seenOptions = null;
  const context = {
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: async (_url, options) => {
      seenOptions = options;
      throw new TypeError('redirect blocked');
    },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(loader, context);
  await context.CrewCutUpdater.checkAndApplyUpdates();
  assert.equal(seenOptions.redirect, 'error');
});

test('api.js sends redirect: error on API-key requests and sign-ota-manifest.mjs produces verifiable Ed25519 signature', async () => {
  const apiMod = require('../client/lib/api.js');
  let seenInit = null;
  const client = apiMod.createApiClient({
    apiKey: 'cc_live_0123456789abcdef',
    apiBaseUrl: 'https://example.supabase.co/functions/v1',
    fetchImpl: async (_url, init) => {
      seenInit = init;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await client.getContext();
  assert.equal(seenInit.redirect, 'error');

  // Interrupted-update rollback: rename fails on version.json after app.js was replaced -> original app.js restored.
  const { publicKeyPem, privateKey } = generateOtaKeypair();
  const os = await import('node:os');
  const { execFileSync } = await import('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ota-test-'));
  try {
    const keyPath = path.join(tmpDir, 'key.pem');
    const clientDir = path.join(tmpDir, 'client');
    fs.mkdirSync(clientDir);
    const appText = '/* app bundle ' + 'x'.repeat(600) + ' */';
    const cssText = '/* css bundle ' + 'y'.repeat(600) + ' */';
    fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), 'utf8');
    fs.writeFileSync(path.join(clientDir, 'app.js'), appText, 'utf8');
    fs.writeFileSync(path.join(clientDir, 'styles.css'), cssText, 'utf8');
    fs.writeFileSync(path.join(clientDir, 'version.json'), JSON.stringify({ version: '1.2.0', minLoaderVersion: '1.0.8' }), 'utf8');

    execFileSync(process.execPath, [path.resolve('scripts/sign-ota-manifest.mjs'), clientDir], {
      env: Object.assign({}, process.env, { CREWCUT_OTA_PRIVATE_KEY_FILE: keyPath }),
    });
    const signedMeta = JSON.parse(fs.readFileSync(path.join(clientDir, 'version.json'), 'utf8'));
    assert.ok(signedMeta.signature);

    const sb = createUpdaterSandbox({ remoteMeta: signedMeta, localVersion: '1.0.8', appText, cssText, publicKeyPem });
    await sb.updater.checkAndApplyUpdates();
    assert.equal(sb.updater.getStatus().state, 'updated');

    // Simulate crash/failure renaming version.json mid-update; app.js must revert to original content.
    const origApp = '/* original app */';
    const rollbackFiles = new Map([
      ['/extension/client/version.json', JSON.stringify({ version: '1.0.8' })],
      ['/extension/client/app.js', origApp],
      ['/extension/client/styles.css', '/* original css */'],
    ]);
    let renameCount = 0;
    const rbNodeReq = (name) => {
      if (name === 'crypto') return crypto;
      if (name === 'path') return path.posix;
      if (name === 'fs') {
        return {
          readFileSync: (p) => { if (!rollbackFiles.has(p)) throw new Error('ENOENT'); return rollbackFiles.get(p); },
          writeFileSync: (p, c) => rollbackFiles.set(p, c),
          renameSync: (from, to) => {
            renameCount += 1;
            if (renameCount === 3) throw Object.assign(new Error('EPERM: simulated crash'), { code: 'EPERM' });
            rollbackFiles.set(to, rollbackFiles.get(from));
            rollbackFiles.delete(from);
          },
          unlinkSync: (p) => rollbackFiles.delete(p),
        };
      }
      throw new Error('Unexpected module: ' + name);
    };
    const rbCtx = {
      Buffer, setTimeout: () => 0, clearTimeout() {},
      fetch: async (url) => ({ ok: true, json: async () => signedMeta, text: async () => (url.includes('/app.js') ? appText : cssText) }),
      document: { createElement: () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} }), createTextNode: (t) => ({ textContent: t }), body: { appendChild() {} } },
      window: { addEventListener() {}, location: { reload() {} } },
      CrewCutCep: { getCepRuntime: () => ({ getSystemPath: () => '/extension' }), getNodeRequire: () => rbNodeReq, toFsPath: (p) => p },
    };
    const pinnedLoader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8')
      .replace("var OTA_PUBLIC_KEY_PEM = '';", 'var OTA_PUBLIC_KEY_PEM = ' + JSON.stringify(publicKeyPem) + ';');
    vm.runInNewContext(pinnedLoader, rbCtx);
    await rbCtx.CrewCutUpdater.checkAndApplyUpdates();
    assert.equal(rollbackFiles.get('/extension/client/app.js'), origApp);
    assert.equal(rbCtx.CrewCutUpdater.getStatus().state, 'error');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
