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

function createUpdaterSandbox({ remoteMeta, localVersion = '1.0.3', appText, cssText }) {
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
  const loader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8');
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

test('OTA updater applies newer valid update atomically, avoids loops, checks sha256 and reinstall gate', async () => {
  const metadata = JSON.parse(fs.readFileSync(new URL('../client/version.json', import.meta.url), 'utf8'));
  const css = fs.readFileSync(new URL('../client/styles.css', import.meta.url), 'utf8');
  assert.equal(metadata.sha256['app.js'], sha256(app));
  assert.equal(metadata.sha256['styles.css'], sha256(css));

  // 1. Upgrades 1.0.4 -> 1.0.5 atomically with safe textContent toast
  const s1 = createUpdaterSandbox({ remoteMeta: metadata, localVersion: '1.0.4', appText: app, cssText: css });
  await s1.updater.checkAndApplyUpdates();
  assert.equal(s1.files.get('/extension/client/app.js'), app);
  assert.equal(JSON.parse(s1.files.get('/extension/client/version.json')).version, metadata.version);
  assert.equal(s1.updater.getStatus().state, 'updated');
  assert.equal(typeof s1.getReload(), 'function');
  assert.equal(s1.toasts[0].innerHTML, undefined);
  assert.match(s1.toasts[0].textContent, new RegExp(metadata.version.replace(/\./g, '\\.')));

  // 2. Subsequent check sees local version.json 1.0.5 and does NOT re-download or spam toast
  await s1.updater.checkAndApplyUpdates();
  assert.equal(s1.updater.getStatus().state, 'current');
  assert.equal(s1.toasts.length, 1);

  // 3. Rejects mismatched SHA-256 without overwriting local files
  const badHash = Object.assign({}, metadata, {
    version: '9.9.9',
    sha256: { 'app.js': '0'.repeat(64), 'styles.css': sha256(css) },
  });
  const s2 = createUpdaterSandbox({ remoteMeta: badHash, localVersion: metadata.version, appText: app, cssText: css });
  await s2.updater.checkAndApplyUpdates();
  assert.equal(s2.updater.getStatus().state, 'error');
  assert.equal(s2.files.has('/extension/client/app.js'), false);

  // 4. Prompts reinstall when minLoaderVersion exceeds current loader
  const needsReinstall = Object.assign({}, metadata, { version: '1.1.0', minLoaderVersion: '1.1.0' });
  const s3 = createUpdaterSandbox({ remoteMeta: needsReinstall, localVersion: metadata.version, appText: app, cssText: css });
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
