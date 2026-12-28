/**
 * CrewCut Cloud Update Checker (OTA)
 * Checks GitHub Pages for a newer version.json.
 * Silent self-rewrite is disabled unless a pinned Ed25519 public key is
 * configured in OTA_PUBLIC_KEY_PEM; otherwise users are prompted to download
 * the signed installer.
 */
(function (root) {
  var LOCAL_VERSION = '1.0.13';
  var REMOTE_BASE = 'https://crewcutindia.github.io/crewcut-plugin/client';
  var OTA_PUBLIC_KEY_PEM = '';
  var CHECK_TIMEOUT_MS = 2500;
  var SEMVER_RE = /^\d+\.\d+\.\d+$/;
  var statusListeners = [];
  var statusState = {
    state: 'idle',
    version: LOCAL_VERSION,
    loaderVersion: LOCAL_VERSION,
    remoteVersion: '',
    changelog: '',
    message: 'Ready',
  };

  function getCepBridge() {
    return root.CrewCutCep || null;
  }

  function getNodeRequire() {
    var cep = getCepBridge();
    return cep && typeof cep.getNodeRequire === 'function' ? cep.getNodeRequire() : null;
  }

  function getExtensionRoot() {
    var cep = getCepBridge();
    var runtime = cep && typeof cep.getCepRuntime === 'function' ? cep.getCepRuntime() : null;
    if (!runtime) return null;
    try {
      var nodeReq = getNodeRequire();
      var urlMod = null;
      if (nodeReq) {
        try { urlMod = nodeReq('url'); } catch (_) {}
      }
      return cep.toFsPath(runtime.getSystemPath('extension'), urlMod);
    } catch (_) {
      return null;
    }
  }

  function compareVersions(a, b) {
    if (!SEMVER_RE.test(a) || !SEMVER_RE.test(b)) return 0;
    var pa = a.split('.').map(Number);
    var pb = b.split('.').map(Number);
    for (var i = 0; i < 3; i++) {
      if (pa[i] > pb[i]) return 1;
      if (pa[i] < pb[i]) return -1;
    }
    return 0;
  }

  function readLocalMeta() {
    var cep = getCepBridge();
    if (cep && typeof cep.readLocalMeta === 'function') {
      try {
        var hostMeta = cep.readLocalMeta();
        if (hostMeta && typeof hostMeta === 'object') return hostMeta;
      } catch (_) {}
    }
    var nodeReq = getNodeRequire();
    var extRoot = getExtensionRoot();
    if (!nodeReq || !extRoot) return null;
    try {
      var fs = nodeReq('fs');
      var path = nodeReq('path');
      var raw = fs.readFileSync(path.join(extRoot, 'client', 'version.json'), 'utf8');
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function initLocalStatus() {
    var localMeta = readLocalMeta();
    if (localMeta && typeof localMeta.version === 'string' && SEMVER_RE.test(localMeta.version)) {
      statusState.version = localMeta.version;
    }
    if (localMeta && typeof localMeta.changelog === 'string') {
      statusState.changelog = localMeta.changelog;
    }
  }

  function setStatus(patch) {
    statusState = Object.assign({}, statusState, patch || {});
    statusListeners.slice().forEach(function (fn) {
      try { fn(statusState); } catch (_) {}
    });
  }

  function fetchWithTimeout(url, timeoutMs, parseMode) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    var options = {
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: '*/*' },
    };
    var reqPromise = (async function () {
      if (controller) options.signal = controller.signal;
      var res = await fetch(url, options);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (parseMode === 'json') return res.json();
      if (parseMode === 'text') return res.text();
      return res;
    })();
    var raced;
    if (controller) {
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
      raced = reqPromise;
    } else {
      // CSXS 9 / Chromium 61 lacks AbortController; race against a timer so OTA checks cannot hang.
      var timeoutPromise = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          var err = new Error('Request timed out.');
          err.name = 'AbortError';
          reject(err);
        }, timeoutMs);
      });
      reqPromise.catch(function () {});
      raced = Promise.race([reqPromise, timeoutPromise]);
    }
    return raced.then(
      function (result) {
        if (timer) clearTimeout(timer);
        return result;
      },
      function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      }
    );
  }

  function verifySha256(content, expectedHex, nodeReq) {
    if (!expectedHex) return false;
    try {
      var crypto = nodeReq('crypto');
      var actual = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      return actual.toLowerCase() === String(expectedHex).trim().toLowerCase();
    } catch (_) {
      return false;
    }
  }

  function buildSignedPayload(remoteMeta) {
    var hashes = remoteMeta && remoteMeta.sha256 && typeof remoteMeta.sha256 === 'object' ? remoteMeta.sha256 : {};
    return [
      String(remoteMeta.version || ''),
      String(remoteMeta.minLoaderVersion || ''),
      String(hashes['app.js'] || '').trim().toLowerCase(),
      String(hashes['styles.css'] || '').trim().toLowerCase(),
    ].join('\n');
  }

  function verifyEd25519Signature(payload, sigBase64, publicKeyPem, nodeReq) {
    if (!publicKeyPem || !sigBase64 || typeof sigBase64 !== 'string') return false;
    try {
      var crypto = nodeReq('crypto');
      if (typeof crypto.verify !== 'function') return false;
      var Buf = typeof Buffer !== 'undefined' ? Buffer : nodeReq('buffer').Buffer;
      var data = Buf.from(payload, 'utf8');
      var sig = Buf.from(sigBase64.trim(), 'base64');
      if (!sig.length) return false;
      return Boolean(crypto.verify(null, data, publicKeyPem, sig));
    } catch (_) {
      return false;
    }
  }

  function writeFilesAtomic(fs, entries) {
    if (typeof fs.renameSync !== 'function') {
      entries.forEach(function (entry) { fs.writeFileSync(entry.path, entry.content, 'utf8'); });
      return;
    }
    var staged = [];
    var renamed = [];
    try {
      entries.forEach(function (entry) {
        var prevContent;
        var hadOriginal = false;
        if (typeof fs.readFileSync === 'function') {
          try {
            prevContent = fs.readFileSync(entry.path, 'utf8');
            if (typeof prevContent === 'string') hadOriginal = true;
          } catch (_) {
            hadOriginal = false;
          }
        }
        var tmpPath = entry.path + '.tmp';
        fs.writeFileSync(tmpPath, entry.content, 'utf8');
        staged.push({
          tmpPath: tmpPath,
          path: entry.path,
          hadOriginal: hadOriginal,
          prevContent: prevContent,
        });
      });
      staged.forEach(function (entry) {
        fs.renameSync(entry.tmpPath, entry.path);
        renamed.push(entry);
      });
    } catch (err) {
      for (var i = renamed.length - 1; i >= 0; i--) {
        var done = renamed[i];
        try {
          if (done.hadOriginal) {
            fs.writeFileSync(done.path, done.prevContent, 'utf8');
          } else if (typeof fs.unlinkSync === 'function') {
            fs.unlinkSync(done.path);
          }
        } catch (_) {}
      }
      if (typeof fs.unlinkSync === 'function') {
        staged.forEach(function (entry) {
          try { fs.unlinkSync(entry.tmpPath); } catch (_) {}
        });
      }
      throw err;
    }
  }

  function showUpdateToast(messageText, actionLabel, onAction) {
    var toast = document.createElement('div');
    toast.className = 'update-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = messageText;
    if (actionLabel && typeof onAction === 'function') {
      toast.appendChild(document.createTextNode(' · '));
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.style.background = 'none';
      btn.style.border = '0';
      btn.style.padding = '0';
      btn.style.color = 'inherit';
      btn.style.font = 'inherit';
      btn.style.textDecoration = 'underline';
      btn.style.cursor = 'pointer';
      btn.textContent = actionLabel;
      btn.addEventListener('click', onAction);
      toast.appendChild(btn);
    }
    document.body.appendChild(toast);
    setTimeout(function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 6000);
  }

  var updateInFlightPromise = null;

  function checkAndApplyUpdates() {
    if (updateInFlightPromise) return updateInFlightPromise;
    updateInFlightPromise = runUpdateCheck().then(
      function (result) {
        updateInFlightPromise = null;
        return result;
      },
      function (err) {
        updateInFlightPromise = null;
        throw err;
      }
    );
    return updateInFlightPromise;
  }

  async function runUpdateCheck() {
    initLocalStatus();
    setStatus({ state: 'checking', message: 'Checking updates...' });

    try {
      var remoteMeta = await fetchWithTimeout(REMOTE_BASE + '/version.json?_t=' + Date.now(), CHECK_TIMEOUT_MS, 'json');
      if (!remoteMeta || typeof remoteMeta.version !== 'string' || !SEMVER_RE.test(remoteMeta.version)) {
        setStatus({ state: 'current', message: 'Up to date' });
        return;
      }

      var currentVersion = statusState.version;
      var remoteChangelog = typeof remoteMeta.changelog === 'string' ? remoteMeta.changelog : statusState.changelog;
      if (compareVersions(remoteMeta.version, currentVersion) <= 0) {
        setStatus({
          state: 'current',
          remoteVersion: remoteMeta.version,
          changelog: remoteChangelog,
          message: 'Up to date',
        });
        return;
      }

      if (
        typeof remoteMeta.minLoaderVersion === 'string' &&
        SEMVER_RE.test(remoteMeta.minLoaderVersion) &&
        compareVersions(remoteMeta.minLoaderVersion, LOCAL_VERSION) > 0
      ) {
        var reinstallMsg = 'v' + remoteMeta.version + ' needs reinstall';
        setStatus({
          state: 'reinstall',
          remoteVersion: remoteMeta.version,
          changelog: remoteChangelog,
          message: reinstallMsg,
        });
        showUpdateToast('CrewCut v' + remoteMeta.version + ' requires reinstalling the latest package');
        return;
      }

      var pinnedKey = typeof OTA_PUBLIC_KEY_PEM === 'string' ? OTA_PUBLIC_KEY_PEM.trim() : '';
      var nodeReq = getNodeRequire();
      var extRoot = getExtensionRoot();
      if (!pinnedKey) {
        setStatus({
          state: 'available',
          remoteVersion: remoteMeta.version,
          changelog: remoteChangelog,
          message: 'v' + remoteMeta.version + ' available',
        });
        showUpdateToast('CrewCut v' + remoteMeta.version + ' is available — download the latest signed installer');
        return;
      }

      if (!nodeReq || !extRoot) {
        setStatus({
          state: 'available',
          remoteVersion: remoteMeta.version,
          changelog: remoteChangelog,
          message: 'v' + remoteMeta.version + ' available',
        });
        return;
      }

      var fs = nodeReq('fs');
      var path = nodeReq('path');
      var newJs = await fetchWithTimeout(REMOTE_BASE + '/app.js?_t=' + Date.now(), 5000, 'text');
      var newCss = await fetchWithTimeout(REMOTE_BASE + '/styles.css?_t=' + Date.now(), 5000, 'text');

      var hashes = remoteMeta.sha256 && typeof remoteMeta.sha256 === 'object' ? remoteMeta.sha256 : {};
      var validContent =
        newJs && newJs.length > 500 &&
        newCss && newCss.length > 500 &&
        verifySha256(newJs, hashes['app.js'], nodeReq) &&
        verifySha256(newCss, hashes['styles.css'], nodeReq) &&
        verifyEd25519Signature(buildSignedPayload(remoteMeta), remoteMeta.signature, pinnedKey, nodeReq);

      if (!validContent) {
        setStatus({ state: 'error', remoteVersion: remoteMeta.version, message: 'Update check failed' });
        return;
      }

      var clientDir = path.join(extRoot, 'client');
      writeFilesAtomic(fs, [
        { path: path.join(clientDir, 'app.js'), content: newJs },
        { path: path.join(clientDir, 'styles.css'), content: newCss },
        { path: path.join(clientDir, 'version.json'), content: JSON.stringify(remoteMeta, null, 2) },
      ]);

      setStatus({
        state: 'updated',
        version: remoteMeta.version,
        remoteVersion: remoteMeta.version,
        changelog: remoteChangelog,
        message: 'Updated to v' + remoteMeta.version + ' · Reload',
      });
      showUpdateToast('CrewCut updated to v' + remoteMeta.version, 'Click to reload', function () {
        window.location.reload();
      });
    } catch (err) {
      var code = err && err.code;
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        setStatus({ state: 'error', message: 'Update failed (read-only)' });
      } else {
        setStatus({ state: 'offline', message: 'Offline · local v' + statusState.version });
      }
    }
  }

  initLocalStatus();

  root.CrewCutUpdater = {
    version: LOCAL_VERSION,
    getStatus: function () { return Object.assign({}, statusState); },
    onStatus: function (fn) {
      if (typeof fn !== 'function') return function () {};
      statusListeners.push(fn);
      fn(Object.assign({}, statusState));
      return function () {
        var idx = statusListeners.indexOf(fn);
        if (idx >= 0) statusListeners.splice(idx, 1);
      };
    },
    checkAndApplyUpdates: checkAndApplyUpdates,
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('DOMContentLoaded', function () {
      setTimeout(checkAndApplyUpdates, 1500);
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
