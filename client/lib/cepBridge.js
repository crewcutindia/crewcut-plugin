(function (root) {
  if (root.CrewCutResolve) {
    root.CrewCutCep = root.CrewCutResolve;
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = root.CrewCutResolve;
    }
    return;
  }

  var Format = root.CrewCutFormat || (typeof require === 'function' ? require('./format.js') : null);
  var Api = root.CrewCutApi || (typeof require === 'function' ? require('./api.js') : null);

  var BROWSER_STORAGE_KEY = 'crewcut_nle_config_v1';

  function getCepRuntime() {
    return typeof window !== 'undefined' && window.__adobe_cep__ ? window.__adobe_cep__ : null;
  }

  function getNodeRequire() {
    if (typeof window === 'undefined') return null;
    if (window.cep_node && typeof window.cep_node.require === 'function') {
      return window.cep_node.require;
    }
    if (typeof window.require === 'function') {
      return window.require;
    }
    return null;
  }

  function toFsPath(rawPath, urlMod) {
    if (typeof rawPath !== 'string') return '';
    var trimmed = rawPath.trim();
    if (!trimmed) return '';
    if (/^file:\/\//i.test(trimmed)) {
      if (urlMod && typeof urlMod.fileURLToPath === 'function') {
        try {
          return urlMod.fileURLToPath(trimmed);
        } catch (_) {}
      }
      var stripped = trimmed.replace(/^file:\/\//i, '').replace(/^\/([a-zA-Z]:)/, '$1');
      try {
        return decodeURI(stripped);
      } catch (_) {
        return stripped;
      }
    }
    return trimmed;
  }

  function getConfigFilePath() {
    var cep = getCepRuntime();
    var nodeReq = getNodeRequire();
    if (!cep || !nodeReq) return null;
    try {
      var path = nodeReq('path');
      var os = nodeReq('os');
      var urlMod = null;
      try {
        urlMod = nodeReq('url');
      } catch (_) {}
      var userData = toFsPath(cep.getSystemPath('userData'), urlMod) || os.homedir();
      return path.join(userData, 'CrewCut', 'config.json');
    } catch (_) {
      return null;
    }
  }

  function getHostEnvironment() {
    var cep = getCepRuntime();
    if (!cep) {
      return {
        inCep: false,
        host: 'BROWSER',
        hostLabel: 'Browser Preview',
        appVersion: '',
      };
    }
    try {
      var raw = cep.getHostEnvironment();
      var parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      var appName = String((parsed && parsed.appName) || '').toUpperCase();
      var host = appName.indexOf('AEFT') !== -1 ? 'AEFT' : appName.indexOf('PPRO') !== -1 ? 'PPRO' : appName || 'CEP';
      var hostLabel =
        host === 'AEFT' ? 'After Effects' : host === 'PPRO' ? 'Premiere Pro' : 'Adobe Host';
      return {
        inCep: true,
        host: host,
        hostLabel: hostLabel,
        appVersion: String((parsed && parsed.appVersion) || ''),
      };
    } catch (_) {
      return {
        inCep: true,
        host: 'CEP',
        hostLabel: 'Adobe Host',
        appVersion: '',
      };
    }
  }

  function rawEval(cep, script) {
    return new Promise(function (resolve) {
      try {
        cep.evalScript(script, function (rawResult) {
          resolve(rawResult);
        });
      } catch (err) {
        resolve('EvalScript error.');
      }
    });
  }

  var hostLoadPromise = null;

  function ensureHostScriptsLoaded() {
    var cep = getCepRuntime();
    if (!cep) return Promise.resolve(false);
    if (hostLoadPromise) return hostLoadPromise;

    hostLoadPromise = (async function () {
      var probe = await rawEval(
        cep,
        "(typeof __ccOk === 'function' && typeof __ccAeftGetContext === 'function' && typeof __ccPproGetContext === 'function' && typeof ccGetHostContext === 'function') ? 'READY' : 'MISSING'"
      );
      if (probe === 'READY') {
        return true;
      }

      var nodeReq = getNodeRequire();
      if (!nodeReq) {
        hostLoadPromise = null;
        return false;
      }

      var fs = nodeReq('fs');
      var path = nodeReq('path');
      var urlMod = null;
      try {
        urlMod = nodeReq('url');
      } catch (_) {}

      var extRoot = toFsPath(cep.getSystemPath('extension'), urlMod);
      if (!extRoot) {
        hostLoadPromise = null;
        return false;
      }

      var jsxFiles = ['common.jsx', 'ppro.jsx', 'aeft.jsx', 'index.jsx'];
      for (var i = 0; i < jsxFiles.length; i++) {
        var fullPath = path.join(extRoot, 'host', jsxFiles[i]);
        if (fs.existsSync(fullPath)) {
          var code = fs.readFileSync(fullPath, 'utf8');
          await rawEval(cep, code);
        }
      }

      var after = await rawEval(
        cep,
        "(typeof __ccOk === 'function' && typeof ccGetHostContext === 'function') ? 'READY' : 'MISSING'"
      );
      if (after !== 'READY') {
        hostLoadPromise = null;
        return false;
      }
      return true;
    })().catch(function (err) {
      hostLoadPromise = null;
      throw err;
    });

    return hostLoadPromise;
  }

  async function evalScript(script) {
    var cep = getCepRuntime();
    if (!cep) {
      return {
        ok: false,
        error: 'Standalone browser preview — ExtendScript host is unavailable.',
        code: 'NO_CEP_HOST',
      };
    }

    await ensureHostScriptsLoaded();

    try {
      var rawResult = await rawEval(cep, script);
      if (
        rawResult === 'EvalScript error.' ||
        rawResult === undefined ||
        rawResult === null ||
        rawResult === '' ||
        rawResult === 'undefined'
      ) {
        return {
          ok: false,
          error: 'ExtendScript evaluation returned an empty or failed response (' + String(rawResult) + ').',
          code: 'EVALSCRIPT_ERROR',
        };
      }
      try {
        return JSON.parse(String(rawResult));
      } catch (_) {
        return {
          ok: false,
          error: 'Unexpected ExtendScript output: ' + String(rawResult).slice(0, 120),
          code: 'EVALSCRIPT_INVALID',
        };
      }
    } catch (err) {
      return {
        ok: false,
        error: (err && err.message) || 'Failed to invoke ExtendScript.',
        code: 'EVALSCRIPT_EXCEPTION',
      };
    }
  }

  async function getHostContext() {
    var env = getHostEnvironment();
    if (!env.inCep) {
      return {
        inCep: false,
        host: 'BROWSER',
        hostLabel: 'Browser Preview',
        appVersion: '',
        hasProject: false,
        hasActiveItem: false,
        activeItem: null,
        items: [],
      };
    }

    var res = await evalScript('ccGetHostContext()');
    if (!res || !res.ok || !res.data || typeof res.data !== 'object') {
      return {
        inCep: true,
        host: env.host,
        hostLabel: env.hostLabel,
        appVersion: env.appVersion,
        hasProject: false,
        hasActiveItem: false,
        activeItem: null,
        items: [],
        hostError: (res && res.error) || 'Could not inspect host timeline.',
      };
    }

    return Object.assign({ inCep: true }, res.data);
  }

  function escapeJsArg(value) {
    return JSON.stringify(value)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function sanitizeFilename(title) {
    var cleaned = String(title || 'crewcut-export')
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.slice(0, 72) || 'crewcut-export';
  }

  function getTempRenderPath(title, ext) {
    var nodeReq = getNodeRequire();
    if (!nodeReq) return null;
    var fs = nodeReq('fs');
    var os = nodeReq('os');
    var path = nodeReq('path');
    var dir = path.join(os.tmpdir(), 'crewcut-renders');
    fs.mkdirSync(dir, { recursive: true });
    var suffix = ext && ext.charAt(0) === '.' ? ext : '.' + (ext || 'mp4');
    return path.join(dir, sanitizeFilename(title) + '-' + Date.now() + suffix);
  }

  function statFile(filePath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq || !filePath) return null;
    try {
      var fs = nodeReq('fs');
      var path = nodeReq('path');
      var st = fs.statSync(filePath);
      if (!st || !st.isFile()) return null;
      return {
        path: filePath,
        name: path.basename(filePath),
        sizeBytes: Number(st.size || 0),
      };
    } catch (_) {
      return null;
    }
  }

  function deleteFileSafe(filePath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq || !filePath) return false;
    try {
      var fs = nodeReq('fs');
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function createNodeReadStream(filePath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq || !filePath) return null;
    var fs = nodeReq('fs');
    return fs.createReadStream(filePath);
  }

  function getNodeTus() {
    var nodeReq = getNodeRequire();
    if (!nodeReq) return null;
    try {
      return nodeReq('tus-js-client');
    } catch (_) {
      return null;
    }
  }

  function statFileAsync(filePath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq || !filePath) return Promise.resolve({ exists: false, sizeBytes: 0 });
    return new Promise(function (resolve) {
      try {
        var fs = nodeReq('fs');
        fs.stat(filePath, function (err, st) {
          if (err || !st || !st.isFile()) {
            resolve({ exists: false, sizeBytes: 0 });
            return;
          }
          resolve({ exists: true, sizeBytes: Number(st.size || 0) });
        });
      } catch (_) {
        resolve({ exists: false, sizeBytes: 0 });
      }
    });
  }

  function isFileUnlockedAsync(filePath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq || !filePath) return Promise.resolve(true);
    return new Promise(function (resolve) {
      try {
        var fs = nodeReq('fs');
        var isWindows = false;
        try {
          var osMod = nodeReq('os');
          if (osMod && typeof osMod.platform === 'function') {
            isWindows = osMod.platform() === 'win32';
          }
        } catch (_) {
          isWindows = typeof process !== 'undefined' && process && process.platform === 'win32';
        }

        function checkReadOnlyOrAcl() {
          fs.stat(filePath, function (statErr, st) {
            if (statErr || !st) {
              resolve(false);
              return;
            }
            var isReadOnly = (st.mode & 0o222) === 0;
            // On Windows, writable-mode files can still fail 'r+' with EPERM/EACCES under active writer locks.
            if (!isReadOnly && isWindows) {
              resolve(false);
              return;
            }
            // Read-only files (or POSIX ACL/ownership EACCES/EPERM) should not stall polling if readable.
            fs.open(filePath, 'r', function (readErr, readFd) {
              if (readErr) {
                resolve(
                  readErr.code !== 'EBUSY' &&
                  readErr.code !== 'EAGAIN' &&
                  readErr.code !== 'EACCES' &&
                  readErr.code !== 'EPERM' &&
                  readErr.code !== 'ENOENT'
                );
                return;
              }
              fs.close(readFd, function () {
                resolve(true);
              });
            });
          });
        }

        fs.open(filePath, 'r+', function (err, fd) {
          if (!err) {
            fs.close(fd, function () {
              resolve(true);
            });
            return;
          }
          if (err.code === 'EBUSY' || err.code === 'EAGAIN' || err.code === 'ENOENT') {
            resolve(false);
            return;
          }
          if (err.code === 'EACCES' || err.code === 'EPERM') {
            checkReadOnlyOrAcl();
            return;
          }
          resolve(true);
        });
      } catch (_) {
        resolve(true);
      }
    });
  }

  function readDirAsync(fs, dirPath) {
    return new Promise(function (resolve) {
      fs.readdir(dirPath, function (err, names) {
        if (err || !Array.isArray(names)) {
          resolve([]);
          return;
        }
        resolve(names);
      });
    });
  }

  function lstatAsync(fs, entryPath) {
    return new Promise(function (resolve) {
      fs.lstat(entryPath, function (err, st) {
        resolve(err ? null : st);
      });
    });
  }

  async function scanPresetDirAsync(fs, path, dirPath, depth, onlyCrewCut) {
    if (!dirPath || depth > 3) return '';
    var names = await readDirAsync(fs, dirPath);
    var subDirs = [];
    var fallback = '';
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var full = path.join(dirPath, name);
      var st = await lstatAsync(fs, full);
      if (!st) continue;
      if (st.isDirectory()) {
        subDirs.push(full);
        continue;
      }
      if (!st.isFile()) continue;
      var lower = String(name || '').toLowerCase();
      if (lower.slice(-4) !== '.epr') continue;
      if (lower.indexOf('crewcut') !== -1) return full;
      if (onlyCrewCut) continue;
      if (lower.indexOf('match source - high bitrate') !== -1) return full;
      if (
        !fallback &&
        (lower.indexOf('25mbps') !== -1 ||
          lower.indexOf('25 mbps') !== -1 ||
          lower.indexOf('match source') !== -1 ||
          lower.indexOf('youtube 1080p') !== -1 ||
          lower.indexOf('h.264') !== -1 ||
          lower.indexOf('h264') !== -1)
      ) {
        fallback = full;
      }
    }
    if (fallback) return fallback;
    for (var j = 0; j < subDirs.length; j++) {
      var nested = await scanPresetDirAsync(fs, path, subDirs[j], depth + 1, onlyCrewCut);
      if (nested) return nested;
    }
    return '';
  }

  var cachedPresetPath = '';

  // Single source of truth for async H.264 preset discovery (do not duplicate in host JSX).
  async function findH264PresetAsync(appPath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq) return '';
    var fs = nodeReq('fs');
    var os = nodeReq('os');
    var path = nodeReq('path');
    if (cachedPresetPath) {
      var cachedStat = await lstatAsync(fs, cachedPresetPath);
      if (cachedStat && cachedStat.isFile()) return cachedPresetPath;
      cachedPresetPath = '';
    }

    var userCandidates = [];
    var sysCandidates = [];
    var docsAdobe = path.join(os.homedir(), 'Documents', 'Adobe');
    var docNames = await readDirAsync(fs, docsAdobe);
    for (var i = 0; i < docNames.length; i++) {
      var lower = String(docNames[i] || '').toLowerCase();
      if (lower.indexOf('media encoder') !== -1 || lower.indexOf('premiere') !== -1) {
        userCandidates.push(path.join(docsAdobe, docNames[i], 'Presets'));
      }
    }
    for (var u = 0; u < userCandidates.length; u++) {
      var custom = await scanPresetDirAsync(fs, path, userCandidates[u], 0, true);
      if (custom) {
        cachedPresetPath = custom;
        return custom;
      }
    }

    if (appPath) {
      sysCandidates.push(path.join(appPath, 'MediaIO', 'systempresets'));
      var adobeRoot = path.dirname(appPath);
      sysCandidates.push(path.join(adobeRoot, 'MediaIO', 'systempresets'));
      var siblings = await readDirAsync(fs, adobeRoot);
      for (var s = 0; s < siblings.length; s++) {
        if (String(siblings[s] || '').toLowerCase().indexOf('media encoder') !== -1) {
          sysCandidates.push(path.join(adobeRoot, siblings[s], 'MediaIO', 'systempresets'));
        }
      }
    }
    for (var k = 0; k < sysCandidates.length; k++) {
      var match = await scanPresetDirAsync(fs, path, sysCandidates[k], 0, false);
      if (match) {
        cachedPresetPath = match;
        return match;
      }
    }
    return '';
  }

  function normalizeRenderSettingsMode(raw) {
    return raw === 'user' ? 'user' : 'crewcut';
  }

  function normalizeRenderEngine(raw) {
    return raw === 'ame' ? 'ame' : 'ae';
  }

  function normalizeRenderPrefsByHost(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    var keys = Object.keys(raw);
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i] || '').toUpperCase();
      var entry = raw[keys[i]];
      if (!k || !entry || typeof entry !== 'object') continue;
      out[k] = {
        renderSettingsMode: normalizeRenderSettingsMode(entry.renderSettingsMode),
        renderEngine: normalizeRenderEngine(entry.renderEngine),
        hideRenderPrompt: !!entry.hideRenderPrompt,
      };
    }
    return out;
  }

  function isMediaEncoderInstalledAsync(appPath) {
    var nodeReq = getNodeRequire();
    if (!nodeReq) return Promise.resolve(null);
    return (async function () {
      try {
        var fs = nodeReq('fs');
        var path = nodeReq('path');
        var os = nodeReq('os');
        var platform = (os && typeof os.platform === 'function')
          ? os.platform()
          : (typeof process !== 'undefined' && process ? process.platform : '');
        var roots = [];
        function addRoot(dir) {
          if (dir && roots.indexOf(dir) === -1) roots.push(dir);
        }
        if (appPath) {
          var appParent = path.dirname(String(appPath));
          addRoot(appParent);
          // AE Windows/macOS appPath often points inside Support Files or .app/Contents.
          addRoot(path.dirname(appParent));
        }
        if (platform === 'darwin') {
          addRoot('/Applications');
        } else if (platform === 'win32') {
          var env = (typeof process !== 'undefined' && process && process.env) ? process.env : {};
          if (env.ProgramFiles) addRoot(path.join(env.ProgramFiles, 'Adobe'));
          if (env['ProgramFiles(x86)']) addRoot(path.join(env['ProgramFiles(x86)'], 'Adobe'));
          addRoot('C:\\Program Files\\Adobe');
        }
        for (var i = 0; i < roots.length; i++) {
          var rootDir = roots[i];
          var names = await readDirAsync(fs, rootDir);
          for (var j = 0; j < names.length; j++) {
            var name = String(names[j] || '');
            var lower = name.toLowerCase();
            if (lower.indexOf('adobe media encoder') !== 0) continue;
            var full = path.join(rootDir, name);
            var st = await lstatAsync(fs, full);
            if (!st || !st.isDirectory()) continue;
            if (platform === 'darwin') {
              if (lower.slice(-4) === '.app') return true;
              var inner = await readDirAsync(fs, full);
              for (var k = 0; k < inner.length; k++) {
                var innerLower = String(inner[k] || '').toLowerCase();
                if (innerLower.indexOf('adobe media encoder') !== -1 && innerLower.slice(-4) === '.app') {
                  return true;
                }
              }
            } else if (platform === 'win32') {
              var exeStat = await lstatAsync(fs, path.join(full, 'Adobe Media Encoder.exe'));
              if (exeStat && exeStat.isFile()) return true;
            }
          }
        }
        return false;
      } catch (_) {
        return null;
      }
    })();
  }

  function startHostRender(outputPath, workAreaOnly, targetId, presetPath, renderSettingsMode, renderEngine) {
    return evalScript(
      'ccStartRender(' +
        escapeJsArg(outputPath) + ', ' +
        Boolean(workAreaOnly) + ', ' +
        escapeJsArg(String(targetId || '')) + ', ' +
        escapeJsArg(String(presetPath || '')) + ', ' +
        escapeJsArg(String(renderSettingsMode || 'crewcut')) + ', ' +
        escapeJsArg(String(renderEngine || 'ae')) + ')'
    );
  }

  function getHostRenderStatus(jobId) {
    return evalScript('ccGetRenderStatus(' + escapeJsArg(String(jobId || '')) + ')');
  }

  function cancelHostRender(jobId) {
    return evalScript('ccCancelRender(' + escapeJsArg(String(jobId || '')) + ')');
  }

  function seekPlayhead(seconds, targetId) {
    return evalScript('ccSeekPlayhead(' + Number(seconds || 0) + ', ' + escapeJsArg(String(targetId || '')) + ')');
  }

  function syncMarkers(comments, targetId) {
    var list = Array.isArray(comments) ? comments : [];
    return evalScript('ccSyncMarkers(' + escapeJsArg(list) + ', ' + escapeJsArg(String(targetId || '')) + ')');
  }

  function loadConfig() {
    var defaults = {
      apiKey: '',
      apiBaseUrl: Api.DEFAULT_API_BASE_URL,
      appOrigin: Api.DEFAULT_APP_ORIGIN,
      betaNoticeSeen: false,
      renderSettingsMode: 'crewcut',
      renderEngine: 'ae',
      hideRenderPrompt: false,
      renderPrefsByHost: {},
    };

    var filePath = getConfigFilePath();
    var nodeReq = getNodeRequire();
    if (filePath && nodeReq) {
      try {
        var fs = nodeReq('fs');
        if (fs.existsSync(filePath)) {
          var parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          return {
            apiKey: String((parsed && parsed.apiKey) || ''),
            apiBaseUrl: Format.normalizeBaseUrl(parsed && parsed.apiBaseUrl, Api.DEFAULT_API_BASE_URL),
            appOrigin: Format.normalizeBaseUrl(Api.migrateAppUrl(parsed && parsed.appOrigin), Api.DEFAULT_APP_ORIGIN),
            betaNoticeSeen: !!(parsed && parsed.betaNoticeSeen),
            renderSettingsMode: normalizeRenderSettingsMode(parsed && parsed.renderSettingsMode),
            renderEngine: normalizeRenderEngine(parsed && parsed.renderEngine),
            hideRenderPrompt: !!(parsed && parsed.hideRenderPrompt),
            renderPrefsByHost: normalizeRenderPrefsByHost(parsed && parsed.renderPrefsByHost),
          };
        }
      } catch (_) {}
      return defaults;
    }

    try {
      var saved = root.localStorage && root.localStorage.getItem(BROWSER_STORAGE_KEY);
      if (!saved) return defaults;
      var parsedLocal = JSON.parse(saved);
      return {
        apiKey: String((parsedLocal && parsedLocal.apiKey) || ''),
        apiBaseUrl: Format.normalizeBaseUrl(parsedLocal && parsedLocal.apiBaseUrl, Api.DEFAULT_API_BASE_URL),
        appOrigin: Format.normalizeBaseUrl(Api.migrateAppUrl(parsedLocal && parsedLocal.appOrigin), Api.DEFAULT_APP_ORIGIN),
        betaNoticeSeen: !!(parsedLocal && parsedLocal.betaNoticeSeen),
        renderSettingsMode: normalizeRenderSettingsMode(parsedLocal && parsedLocal.renderSettingsMode),
        renderEngine: normalizeRenderEngine(parsedLocal && parsedLocal.renderEngine),
        hideRenderPrompt: !!(parsedLocal && parsedLocal.hideRenderPrompt),
        renderPrefsByHost: normalizeRenderPrefsByHost(parsedLocal && parsedLocal.renderPrefsByHost),
      };
    } catch (_) {
      return defaults;
    }
  }

  function saveConfig(nextConfig) {
    var cfg = nextConfig || {};
    var payload = {
      apiKey: String(cfg.apiKey || '').trim(),
      apiBaseUrl: Format.normalizeBaseUrl(cfg.apiBaseUrl, Api.DEFAULT_API_BASE_URL),
      appOrigin: Format.normalizeBaseUrl(Api.migrateAppUrl(cfg.appOrigin), Api.DEFAULT_APP_ORIGIN),
      betaNoticeSeen: !!cfg.betaNoticeSeen,
      renderSettingsMode: normalizeRenderSettingsMode(cfg.renderSettingsMode),
      renderEngine: normalizeRenderEngine(cfg.renderEngine),
      hideRenderPrompt: !!cfg.hideRenderPrompt,
      renderPrefsByHost: normalizeRenderPrefsByHost(cfg.renderPrefsByHost),
    };

    var filePath = getConfigFilePath();
    var nodeReq = getNodeRequire();
    if (filePath && nodeReq) {
      var fs = nodeReq('fs');
      var path = nodeReq('path');
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      var pid = typeof process !== 'undefined' && process && process.pid ? process.pid : '0';
      var tmpPath = filePath + '.' + pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.tmp';
      try {
        fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, filePath);
      } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch (_) {}
        throw err;
      }
      return payload;
    }

    try {
      if (root.localStorage) {
        root.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(payload));
      }
    } catch (_) {}
    return payload;
  }

  function openExternalUrl(url) {
    if (!url) return;
    var parsed;
    try {
      parsed = new URL(String(url));
    } catch (_) {
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    var safeUrl = parsed.href;
    if (typeof window !== 'undefined' && window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
      window.cep.util.openURLInDefaultBrowser(safeUrl);
      return;
    }
    if (typeof window !== 'undefined' && window.open) {
      window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
  }

  async function copyText(text) {
    if (!text) return false;
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    if (typeof document !== 'undefined') {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      ta.remove();
      return ok;
    }
    return false;
  }

  function pickFileDialog(title) {
    if (typeof window === 'undefined' || !window.cep || !window.cep.fs || !window.cep.fs.showOpenDialog) {
      return null;
    }
    var res = window.cep.fs.showOpenDialog(false, false, title || 'Select project file', '', []);
    if (!res || res.err !== 0 || !res.data || !res.data.length) return null;
    var nodeReq = getNodeRequire();
    var urlMod = null;
    if (nodeReq) {
      try { urlMod = nodeReq('url'); } catch (_) {}
    }
    var pickedPath = toFsPath(res.data[0], urlMod);
    return statFile(pickedPath);
  }

  function isLoopbackHost(hostname) {
    var host = String(hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  }

  var DEFAULT_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

  function uploadFileStream(opts) {
    var o = opts || {};
    var nodeReq = getNodeRequire();
    if (!nodeReq || !o.filePath || !o.url) {
      return Promise.reject(new Error('File upload is unavailable outside CEP Node runtime.'));
    }
    var parsedUrl;
    try {
      parsedUrl = new URL(o.url);
    } catch (_) {
      return Promise.reject(new Error('Invalid upload URL.'));
    }
    if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLoopbackHost(parsedUrl.hostname))) {
      return Promise.reject(new Error('Unsupported upload URL protocol: ' + parsedUrl.protocol + ' (use https:// or loopback http://).'));
    }
    var timeoutMs = Number(o.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      timeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS;
    }
    return new Promise(function (resolve, reject) {
      var fs = nodeReq('fs');
      var mod = parsedUrl.protocol === 'http:' ? nodeReq('http') : nodeReq('https');
      var headers = {
        'Content-Type': o.contentType || 'application/octet-stream',
        'Content-Length': String(o.sizeBytes || 0),
      };
      // Never forward the user's CrewCut API key to the external Bunny upload gateway.
      if (o.apiKey && String(o.apiKey).trim()) {
        headers['x-crewcut-api-key'] = String(o.apiKey).trim();
      }

      var settled = false;
      var stream = null;
      var req = null;

      function cleanupResources(destroyReq) {
        if (o.signal && typeof o.signal.removeEventListener === 'function') {
          o.signal.removeEventListener('abort', onAbort);
        }
        if (stream && typeof stream.destroy === 'function') {
          try { stream.destroy(); } catch (_) {}
        }
        stream = null;
        if (req && typeof req.setTimeout === 'function') {
          try { req.setTimeout(0); } catch (_) {}
        }
        if (destroyReq && req && typeof req.destroy === 'function') {
          try { req.destroy(); } catch (_) {}
        }
      }

      function fail(err) {
        if (settled) return;
        settled = true;
        cleanupResources(true);
        reject(err instanceof Error ? err : new Error(String(err || 'Upload failed.')));
      }

      function succeed(value) {
        if (settled) return;
        settled = true;
        cleanupResources(false);
        resolve(value);
      }

      function onAbort() {
        fail(Object.assign(new Error('File upload aborted.'), { code: 'ABORT_ERR' }));
      }

      if (o.signal && o.signal.aborted) {
        onAbort();
        return;
      }

      req = mod.request(
        {
          protocol: parsedUrl.protocol,
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === 'http:' ? 80 : 443),
          path: parsedUrl.pathname + parsedUrl.search,
          method: o.method || 'PUT',
          headers: headers,
        },
        function (res) {
          var chunks = [];
          res.on('data', function (chunk) { chunks.push(chunk); });
          res.on('error', fail);
          res.on('aborted', function () {
            fail(new Error('Upload response was aborted.'));
          });
          res.on('end', function () {
            var raw = Buffer.concat(chunks).toString('utf8');
            var body = null;
            try { body = JSON.parse(raw); } catch (_) {}
            if (res.statusCode >= 200 && res.statusCode < 300) {
              succeed(body || { success: true });
            } else {
              fail(new Error((body && body.error) || ('Upload failed (HTTP ' + res.statusCode + ')')));
            }
          });
          res.on('close', function () {
            if (!settled) {
              fail(new Error('Upload connection closed before completion.'));
            }
          });
        }
      );

      if (typeof req.setTimeout === 'function') {
        req.setTimeout(timeoutMs, function () {
          fail(Object.assign(new Error('File upload timed out after ' + timeoutMs + ' ms.'), { code: 'ETIMEDOUT' }));
        });
      }
      req.on('error', fail);
      req.on('abort', function () {
        fail(Object.assign(new Error('File upload aborted.'), { code: 'ABORT_ERR' }));
      });
      if (o.signal && typeof o.signal.addEventListener === 'function') {
        o.signal.addEventListener('abort', onAbort, { once: true });
      }

      try {
        stream = fs.createReadStream(o.filePath);
      } catch (err) {
        fail(err);
        return;
      }
      stream.on('error', fail);
      stream.pipe(req);
    });
  }

  var exported = {
    getCepRuntime: getCepRuntime,
    getNodeRequire: getNodeRequire,
    getHostEnvironment: getHostEnvironment,
    evalScript: evalScript,
    getHostContext: getHostContext,
    toFsPath: toFsPath,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    openExternalUrl: openExternalUrl,
    copyText: copyText,
    pickFileDialog: pickFileDialog,
    uploadFileStream: uploadFileStream,
    getTempRenderPath: getTempRenderPath,
    statFile: statFile,
    statFileAsync: statFileAsync,
    isFileUnlockedAsync: isFileUnlockedAsync,
    findH264PresetAsync: findH264PresetAsync,
    isMediaEncoderInstalledAsync: isMediaEncoderInstalledAsync,
    deleteFileSafe: deleteFileSafe,
    createNodeReadStream: createNodeReadStream,
    getNodeTus: getNodeTus,
    startHostRender: startHostRender,
    getHostRenderStatus: getHostRenderStatus,
    cancelHostRender: cancelHostRender,
    seekPlayhead: seekPlayhead,
    syncMarkers: syncMarkers,
  };

  root.CrewCutCep = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
