import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const app = fs.readFileSync(new URL('../client/app.js', import.meta.url), 'utf8');
const betaLink = 'https://beta.crewcut.in/review/abc123xyz?download=1#notes';
const appLink = betaLink.replace('beta.', 'app.');

test('OTA app migrates settings, existing links and uploaded links with legacy libraries', async () => {
  const elements = new Map();
  const makeElement = () => ({
    value: '', textContent: '', checked: false, options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    removeAttribute() {}, setAttribute() {}, addEventListener() {},
    appendChild(child) { this.options.push(child); },
  });
  const context = {
    URL, Set, setTimeout: () => 0, clearTimeout() {},
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      },
      createElement: makeElement,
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
      deleteFileSafe() {},
    },
    CrewCutUploader: {
      startSignedTusUpload: () => ({ promise: Promise.resolve({ reviewUrl: betaLink, videoId: 'v1', title: 'Cut' }) }),
    },
  };
  vm.createContext(context);
  // Expose actual flow functions in the test sandbox instead of starting the UI.
  vm.runInContext(app.replace('  init();', `
    root.testFlows = { config: config, resolve: resolveReviewUrlForCut, upload: startUploadFlow,
      result: function () { return lastUploadResult; } };
    currentHost = { inCep: true, hasProject: true, host: 'AEFT' };
    hostItems = [{ id: 'comp1', name: 'Cut', durationSeconds: 10 }];
    selectedHostItemId = 'comp1';
  `), context);
  assert.equal(context.testFlows.config.appOrigin, 'https://app.crewcut.in');
  assert.equal(await context.testFlows.resolve({ reviewUrl: betaLink }), appLink);
  assert.equal(await context.testFlows.resolve({ id: 'v1' }), appLink);
  assert.equal(await context.testFlows.resolve({ reviewUrl: 'https://custom.example/review/token' }), 'https://custom.example/review/token');
  await context.testFlows.upload();
  assert.equal(elements.get('upload-error').textContent, '');
  assert.equal(elements.get('result-review-url').textContent, appLink);
  assert.equal(context.testFlows.result().reviewUrl, appLink);
});

test('1.0.2 updater downloads the released app and prompts reload', async () => {
  const writes = new Map();
  const metadata = fs.readFileSync(new URL('../client/version.json', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../client/styles.css', import.meta.url), 'utf8');
  let reload;
  const context = {
    setTimeout: () => 0, clearTimeout() {},
    fetch: async (url) => ({
      ok: true,
      json: async () => JSON.parse(metadata),
      text: async () => url.includes('/app.js') ? app : css,
    }),
    document: {
      createElement: () => ({ style: {}, addEventListener: (_, handler) => { reload = handler; } }),
      body: { appendChild() {} },
    },
    window: {
      addEventListener() {}, location: { reload() {} },
      __adobe_cep__: { getSystemPath: () => '/extension' },
      require: (name) => name === 'fs' ? { writeFileSync: (path, contents) => writes.set(path, contents) } : require('node:path').posix,
    },
  };
  const loader = fs.readFileSync(new URL('../client/lib/loader.js', import.meta.url), 'utf8');
  vm.runInNewContext(loader.replace("var LOCAL_VERSION = '1.0.3'", "var LOCAL_VERSION = '1.0.2'"), context);
  await context.CrewCutUpdater.checkAndApplyUpdates();
  assert.equal(writes.get('/extension/client/app.js'), app);
  assert.equal(JSON.parse(writes.get('/extension/client/version.json')).version, '1.0.3');
  assert.equal(typeof reload, 'function');
});
