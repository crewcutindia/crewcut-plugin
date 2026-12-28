import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const helpers = require('../integrations/davinci/in.crewcut.resolve/resolveHelpers.js');
const Uploader = require('../client/lib/uploader.js');

test('resolveHelpers selects MP4/MOV formats and H.264 codec variants safely', () => {
  const formats = { MP4: 'mp4', QuickTime: 'mov', AVI: 'avi' };
  assert.deepEqual(helpers.pickResolveFormatKey(formats, 'mp4'), { key: 'MP4', ext: '.mp4' });
  assert.deepEqual(helpers.pickResolveFormatKey(formats, 'mov'), { key: 'QuickTime', ext: '.mov' });
  assert.equal(helpers.pickResolveFormatKey(formats, 'webm'), null);

  assert.equal(
    helpers.pickResolveCodecValue({ 'H.264 NVIDIA': 'H264_NVIDIA', 'H.264': 'H264', 'H.265': 'H265' }),
    'H264'
  );
  assert.equal(
    helpers.pickResolveCodecValue({ 'H.264 AMD': 'H264_AMD', 'H.265': 'H265' }),
    'H264_AMD'
  );
  assert.equal(helpers.pickResolveCodecValue({}), '');
});

test('resolveHelpers handles timecodes, drop-frame, mark in/out, URLs, and rendered file lookup', () => {
  assert.equal(helpers.parseFrameRate('23.976 fps'), 23.976);
  assert.equal(helpers.parseFrameRate('invalid'), 24);
  assert.deepEqual(helpers.nominalRate(29.97), { nominal: 30, dropFrames: 2 });

  const start = helpers.timecodeToFrames('01:00:00:00', 24, 0);
  assert.equal(helpers.framesToTimecode(start.frames + 131, 24, 0, false), '01:00:05:11');
  assert.equal(helpers.parseTimecodeSeconds(null), null);
  assert.equal(helpers.parseTimecodeSeconds(-2), null);
  assert.equal(helpers.parseTimecodeSeconds(true), null);
  assert.equal(helpers.parseTimecodeSeconds(0), 0);

  assert.deepEqual(
    helpers.normalizeMarkInOut({ video: { in: 48, out: 168 }, audio: {} }, 86400, 86880),
    { hasWorkRange: true, hasCustomWorkRange: true, markInFrame: 86448, markOutFrame: 86568 }
  );
  assert.deepEqual(
    helpers.normalizeMarkInOut({ video: {}, audio: {} }, 86400, 86400),
    { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null }
  );

  assert.equal(helpers.isSafeHttpUrl('https://video.bunnycdn.com/tusupload', true), true);
  assert.equal(helpers.isSafeHttpUrl('http://127.0.0.1:8080/tus', true), true);
  assert.equal(helpers.isSafeHttpUrl('http://evil.example/tus', true), false);
  assert.equal(helpers.isSafeHttpUrl('file:///etc/passwd', false), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-resolve-helper-'));
  try {
    const outFile = path.join(tmpDir, 'Cut-123.mp4');
    fs.writeFileSync(outFile, 'mp4');
    assert.equal(helpers.findRenderedFile(fs, path, tmpDir, 'Cut-123', '.mp4'), outFile);
    assert.equal(helpers.findRenderedFile(fs, path, tmpDir, 'Cut-123', '.mov'), outFile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('uploader delegates to startNativeTusUpload when Electron preload owns Node streams', async () => {
  const events = [];
  let cleaned = false;
  let paused = false;
  let resumed = false;
  const api = {
    signUpload: async () => ({
      videoId: 'v-res-1',
      providerVideoId: 'p1',
      reviewToken: 'tok123456',
      reviewUrl: 'https://app.crewcut.in/review/tok123456',
      tusEndpoint: 'https://video.bunnycdn.com/tusupload',
      authHeaders: { LibraryId: '1' },
    }),
    markUploaded: async (params) => {
      events.push(['markUploaded', params.videoId, params.sizeBytes]);
      return { success: true };
    },
  };
  const cep = {
    statFile: () => ({ path: 'C:/tmp/cut.mp4', name: 'cut.mp4', sizeBytes: 1024 }),
    deleteFileSafe: () => {
      cleaned = true;
      return true;
    },
    startNativeTusUpload: (opts, onPhase, onProgress) => {
      events.push(['nativeStart', opts.endpoint, opts.sizeBytes]);
      return {
        promise: Promise.resolve().then(() => {
          onProgress({ bytesUploaded: 1024, bytesTotal: 1024, percent: 100 });
          return { ok: true };
        }),
        pause: () => {
          paused = true;
          onPhase('paused', { title: opts.title });
          return true;
        },
        resume: () => {
          resumed = true;
          onPhase('uploading', { title: opts.title });
          return true;
        },
        cancel: async () => {},
      };
    },
  };

  const phases = [];
  const pcts = [];
  const handle = Uploader.startSignedTusUpload({
    api,
    cep,
    filePath: 'C:/tmp/cut.mp4',
    isTempFile: true,
    title: 'Resolve Cut',
    remainingBytes: 4096,
    onPhase: (p) => phases.push(p),
    onProgress: (prog) => pcts.push(prog.percent),
  });
  const res = await handle.promise;
  assert.equal(res.videoId, 'v-res-1');
  assert.equal(cleaned, true);
  assert.deepEqual(pcts, [100]);
  assert.deepEqual(phases, ['signing', 'uploading', 'finalizing', 'done']);
  assert.deepEqual(events[0], ['nativeStart', 'https://video.bunnycdn.com/tusupload', 1024]);
  assert.deepEqual(events[1], ['markUploaded', 'v-res-1', 1024]);
  assert.equal(paused, false);
  assert.equal(resumed, false);
});

test('Resolve Electron manifest and preload stay sandboxed without nodeIntegration', () => {
  const base = path.resolve('integrations/davinci/in.crewcut.resolve');
  const manifest = fs.readFileSync(path.join(base, 'manifest.xml'), 'utf8');
  const mainJs = fs.readFileSync(path.join(base, 'main.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(base, 'preload.js'), 'utf8');

  assert.match(manifest, /<Id>in\.crewcut\.resolve<\/Id>/);
  assert.match(manifest, /<Name>CrewCut<\/Name>/);
  assert.match(manifest, /<FilePath>main\.js<\/FilePath>/);
  assert.match(mainJs, /contextIsolation:\s*true/);
  assert.match(mainJs, /nodeIntegration:\s*false/);
  assert.match(mainJs, /sandbox:\s*true/);
  assert.doesNotMatch(mainJs, /ReplaceExistingFilesInPlace/, 'Single-clip renders reject ReplaceExistingFilesInPlace in Resolve 21');
  assert.match(mainJs, /useUserSettings/);
  assert.match(preloadJs, /contextBridge\.exposeInMainWorld\('CrewCutResolve'/);
});

test('Render settings dialog and Settings toggle exist without manual modal ARIA overrides', () => {
  const html = fs.readFileSync(path.resolve('client/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.resolve('client/app.js'), 'utf8');
  assert.match(html, /<dialog id="render-settings-dialog"/);
  assert.doesNotMatch(html, /id="render-settings-dialog"[^>]*role="dialog"/);
  assert.doesNotMatch(html, /id="render-settings-dialog"[^>]*aria-modal=/);
  assert.match(html, /id="render-mode-crewcut"/);
  assert.match(html, /id="render-mode-user"/);
  assert.match(html, /id="render-dont-show-again"/);
  assert.match(html, /id="render-engine-fieldset"/);
  assert.match(html, /id="render-engine-ae"/);
  assert.match(html, /id="render-engine-ame"/);
  assert.match(html, /id="render-engine-error"/);
  assert.match(appJs, /settings-show-render-prompt/);
  assert.match(appJs, /isMediaEncoderInstalledAsync/);
  assert.match(appJs, /dlg\.returnValue = ''/);
  assert.match(appJs, /e\.preventDefault\(\)/);
});

test('isMediaEncoderInstalledAsync detects AME presence and absence on Windows', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ame-check-'));
  const origProgramFiles = process.env.ProgramFiles;
  const origProgramFilesX86 = process.env['ProgramFiles(x86)'];
  try {
    const cepBridge = require('../client/lib/cepBridge.js');
    // Note: in plain Node (without window.__adobe_cep__), cepBridge returns null; verify via fake Adobe root in CEP-mode vm.
    const fakeAdobeRoot = path.join(tmpDir, 'Adobe');
    const fakeHostApp = path.join(fakeAdobeRoot, 'Adobe After Effects 2026');
    fs.mkdirSync(fakeHostApp, { recursive: true });

    const vmMod = await import('node:vm');
    const bridgeSrc = fs.readFileSync(path.resolve('client/lib/cepBridge.js'), 'utf8');
    const makeCtx = () => {
      const ctx = {
        window: {
          cep_node: { require: (m) => (m === 'fs' ? fs : m === 'path' ? path : m === 'os' ? { platform: () => 'win32', homedir: () => tmpDir } : require(m)) },
        },
        process: { platform: 'win32', env: { ProgramFiles: tmpDir } },
        URL,
        Promise,
      };
      ctx.globalThis = ctx;
      vmMod.runInNewContext(bridgeSrc, ctx);
      return ctx.CrewCutCep;
    };

    const bridge = makeCtx();
    assert.equal(await bridge.isMediaEncoderInstalledAsync(fakeHostApp), false);

    const ameDir = path.join(fakeAdobeRoot, 'Adobe Media Encoder 2026');
    fs.mkdirSync(ameDir, { recursive: true });
    fs.writeFileSync(path.join(ameDir, 'Adobe Media Encoder.exe'), '');
    assert.equal(await bridge.isMediaEncoderInstalledAsync(fakeHostApp), true);
    assert.ok(cepBridge);
  } finally {
    process.env.ProgramFiles = origProgramFiles;
    process.env['ProgramFiles(x86)'] = origProgramFilesX86;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isMediaEncoderInstalledAsync finds sibling AME from AE Support Files on a custom drive', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ame-custom-'));
  try {
    const emptyPf = path.join(tmpDir, 'EmptyProgramFiles');
    const customAdobeRoot = path.join(tmpDir, 'CustomDrive', 'Adobe');
    const aeSupportFiles = path.join(customAdobeRoot, 'Adobe After Effects 2026', 'Support Files');
    const ameDir = path.join(customAdobeRoot, 'Adobe Media Encoder 2026');
    fs.mkdirSync(emptyPf, { recursive: true });
    fs.mkdirSync(aeSupportFiles, { recursive: true });
    fs.mkdirSync(ameDir, { recursive: true });
    fs.writeFileSync(path.join(ameDir, 'Adobe Media Encoder.exe'), '');

    const vmMod = await import('node:vm');
    const bridgeSrc = fs.readFileSync(path.resolve('client/lib/cepBridge.js'), 'utf8');
    const ctx = {
      window: {
        cep_node: { require: (m) => (m === 'fs' ? fs : m === 'path' ? path : m === 'os' ? { platform: () => 'win32', homedir: () => tmpDir } : require(m)) },
      },
      process: { platform: 'win32', env: { ProgramFiles: emptyPf } },
      URL,
      Promise,
    };
    ctx.globalThis = ctx;
    vmMod.runInNewContext(bridgeSrc, ctx);

    assert.equal(await ctx.CrewCutCep.isMediaEncoderInstalledAsync(aeSupportFiles), true);

    const aeftJsx = fs.readFileSync(path.resolve('host/aeft.jsx'), 'utf8');
    assert.match(aeftJsx, /function __ccAeftAppPath\(\)/);
    assert.match(aeftJsx, /appPath:\s*appPath/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('renderPrefsByHost isolates AEFT, PPRO, and RESOLVE prefs and main.js guards StopRendering and URLs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-prefs-'));
  try {
    const store = new Map();
    const vmMod = await import('node:vm');
    const bridgeSrc = fs.readFileSync(path.resolve('client/lib/cepBridge.js'), 'utf8');
    const ctx = {
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
      },
      window: {
        __adobe_cep__: { getSystemPath: () => tmpDir },
        cep_node: { require: (m) => (m === 'fs' ? fs : m === 'path' ? path : m === 'os' ? { platform: () => 'win32', homedir: () => tmpDir } : require(m)) },
      },
      process: { platform: 'win32', env: { APPDATA: tmpDir }, pid: 4242 },
      CrewCutFormat: require('../client/lib/format.js'),
      CrewCutApi: require('../client/lib/api.js'),
      URL,
      Promise,
    };
    ctx.globalThis = ctx;
    vmMod.runInNewContext(bridgeSrc, ctx);

    const saved = ctx.CrewCutCep.saveConfig({
      apiKey: 'cc_live_testkey',
      renderPrefsByHost: {
        aeft: { renderSettingsMode: 'user', renderEngine: 'ame', hideRenderPrompt: true },
        ppro: { renderSettingsMode: 'crewcut', renderEngine: 'invalid', hideRenderPrompt: false },
        RESOLVE: { renderSettingsMode: 'user', renderEngine: 'ae', hideRenderPrompt: false },
      },
    });
    assert.deepEqual({ ...saved.renderPrefsByHost.AEFT }, { renderSettingsMode: 'user', renderEngine: 'ame', hideRenderPrompt: true });
    assert.deepEqual({ ...saved.renderPrefsByHost.PPRO }, { renderSettingsMode: 'crewcut', renderEngine: 'ae', hideRenderPrompt: false });
    assert.deepEqual({ ...saved.renderPrefsByHost.RESOLVE }, { renderSettingsMode: 'user', renderEngine: 'ae', hideRenderPrompt: false });

    const updatedAeft = ctx.CrewCutCep.saveConfig({
      ...saved,
      renderPrefsByHost: {
        ...saved.renderPrefsByHost,
        AEFT: { renderSettingsMode: 'crewcut', renderEngine: 'ae', hideRenderPrompt: false },
      },
    });
    const reloaded = ctx.CrewCutCep.loadConfig();
    assert.deepEqual({ ...reloaded.renderPrefsByHost.AEFT }, { ...updatedAeft.renderPrefsByHost.AEFT });
    assert.deepEqual({ ...reloaded.renderPrefsByHost.PPRO }, { renderSettingsMode: 'crewcut', renderEngine: 'ae', hideRenderPrompt: false });
    assert.deepEqual({ ...reloaded.renderPrefsByHost.RESOLVE }, { renderSettingsMode: 'user', renderEngine: 'ae', hideRenderPrompt: false });

    const mainJs = fs.readFileSync(path.resolve('integrations/davinci/in.crewcut.resolve/main.js'), 'utf8');
    assert.match(mainJs, /function normalizeRenderPrefsByHost\(/);
    assert.match(mainJs, /renderPrefsByHost:\s*normalizeRenderPrefsByHost\(/);
    assert.match(mainJs, /GetRenderJobStatus\(key\)/);
    assert.match(mainJs, /jobState === 'rendering' && typeof project\.StopRendering === 'function'/);
    assert.doesNotMatch(mainJs, /parsedUrl\.hostname !== '127\.0\.0\.1'/);

    const appJs = fs.readFileSync(path.resolve('client/app.js'), 'utf8');
    assert.match(appJs, /\/\\\.epr\$\/i\.test\(/);
    assert.match(appJs, /function getHostKey\(\)/);

    const loaderJs = fs.readFileSync(path.resolve('client/lib/loader.js'), 'utf8');
    const localMeta = JSON.parse(fs.readFileSync(path.resolve('client/version.json'), 'utf8'));
    assert.match(loaderJs, new RegExp("var LOCAL_VERSION = '" + localMeta.version.replace(/\./g, '\\.') + "';"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
