(function (root) {
  var Format = root.CrewCutFormat;
  var Api = root.CrewCutApi;
  var Cep = root.CrewCutCep;
  var Uploader = root.CrewCutUploader;

  var APP_VERSION = '1.0.13';
  var REINSTALL_MSG = 'Older plugin libraries detected. Reinstall the latest CrewCut package from crewcut.in/downloads.';
  var REQUIRED_API_METHODS = [
    'replyComment',
    'deleteComment',
    'deleteVideo',
    'getEncodingProgress',
    'listFiles',
    'getFileDownloadUrl',
    'signProjectFileUpload',
    'completeProjectFileUpload',
  ];
  var FEEDBACK_FORM_URL = 'https://tally.so/r/0VQBBB';
  var BETA_NOTICE_STORAGE_KEY = 'crewcut_plugin_beta_notice_seen_v1';

  // Existing OTA installations only receive app.js and styles.css, not lib updates.
  function migrateAppUrl(value) {
    if (Api && typeof Api.migrateAppUrl === 'function') {
      return Api.migrateAppUrl(value);
    }
    if (typeof value !== 'string') return '';
    var trimmed = value.trim();
    if (!trimmed) return '';
    try {
      var url = new URL(trimmed);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return '';
      }
      if (url.origin === 'https://beta.crewcut.in') {
        url.hostname = 'app.crewcut.in';
        return url.href;
      }
      return value;
    } catch (_) {
      return '';
    }
  }

  function appOrigin(value) {
    return Format.normalizeBaseUrl(migrateAppUrl(value), 'https://app.crewcut.in');
  }

  var el = {
    hostBadge: document.getElementById('host-badge'),
    headerActions: document.getElementById('header-actions'),
    btnRefreshAll: document.getElementById('btn-refresh-all'),
    btnUnlink: document.getElementById('btn-unlink'),

    viewAuth: document.getElementById('view-auth'),
    viewRestricted: document.getElementById('view-restricted'),
    viewWorkspace: document.getElementById('view-workspace'),

    authForm: document.getElementById('auth-form'),
    apiKeyInput: document.getElementById('api-key-input'),
    apiKeyError: document.getElementById('api-key-error'),
    btnToggleKey: document.getElementById('btn-toggle-key'),
    authServerError: document.getElementById('auth-server-error'),
    btnLinkAccount: document.getElementById('btn-link-account'),
    btnOpenKeysPage: document.getElementById('btn-open-keys-page'),

    restrictedPlanBadge: document.getElementById('restricted-plan-badge'),
    btnComparePlans: document.getElementById('btn-compare-plans'),
    btnSwitchKey: document.getElementById('btn-switch-key'),

    userAvatar: document.getElementById('user-avatar'),
    userEmail: document.getElementById('user-email'),
    userVerifiedBadge: document.getElementById('user-verified-badge'),
    workspaceName: document.getElementById('workspace-name'),
    userPlanBadge: document.getElementById('user-plan-badge'),
    storageNumbers: document.getElementById('storage-numbers'),
    storageTrack: document.getElementById('storage-track'),
    storageFill: document.getElementById('storage-fill'),
    storageRemaining: document.getElementById('storage-remaining'),
    storagePercent: document.getElementById('storage-percent'),

    tabUpload: document.getElementById('tab-upload'),
    tabFeedback: document.getElementById('tab-feedback'),
    panelUpload: document.getElementById('panel-upload'),
    panelFeedback: document.getElementById('panel-feedback'),

    btnRefreshHost: document.getElementById('btn-refresh-host'),
    hostItemSelect: document.getElementById('host-item-select'),
    hostSourceName: document.getElementById('host-source-name'),
    hostSourceMeta: document.getElementById('host-source-meta'),
    uploadWorkArea: document.getElementById('upload-work-area'),
    uploadWorkAreaText: document.getElementById('upload-work-area-text'),

    uploadTitleInput: document.getElementById('upload-title-input'),
    uploadFolderSelect: document.getElementById('upload-folder-select'),
    uploadInstantPlayback: document.getElementById('upload-instant-playback'),
    uploadAllowDownload: document.getElementById('upload-allow-download'),
    uploadError: document.getElementById('upload-error'),
    btnStartUpload: document.getElementById('btn-start-upload'),
    uploadProgressCard: document.getElementById('upload-progress-card'),
    uploadStageLabel: document.getElementById('upload-stage-label'),
    uploadPercentLabel: document.getElementById('upload-percent-label'),
    uploadProgressBar: document.getElementById('upload-progress-bar'),
    uploadProgressMeta: document.getElementById('upload-progress-meta'),
    btnUploadPause: document.getElementById('btn-upload-pause'),
    btnUploadCancel: document.getElementById('btn-upload-cancel'),

    uploadResultCard: document.getElementById('upload-result-card'),
    resultCutTitle: document.getElementById('result-cut-title'),
    resultReviewUrl: document.getElementById('result-review-url'),
    btnResultCopy: document.getElementById('btn-result-copy'),
    btnResultOpen: document.getElementById('btn-result-open'),
    btnResultFeedback: document.getElementById('btn-result-feedback'),
    btnRefreshFiles: document.getElementById('btn-refresh-files'),
    btnUploadProjectFile: document.getElementById('btn-upload-project-file'),
    projectFilesList: document.getElementById('project-files-list'),
    projectFilesError: document.getElementById('project-files-error'),

    recentCount: document.getElementById('recent-count'),
    feedbackCutSelect: document.getElementById('feedback-cut-select'),
    btnLoadMoreCuts: document.getElementById('btn-load-more-cuts'),
    btnRefreshComments: document.getElementById('btn-refresh-comments'),
    btnFeedbackCopy: document.getElementById('btn-feedback-copy'),
    btnFeedbackOpen: document.getElementById('btn-feedback-open'),
    btnFeedbackDelete: document.getElementById('btn-feedback-delete'),
    feedbackDeleteConfirm: document.getElementById('feedback-delete-confirm'),
    btnFeedbackDeleteCancel: document.getElementById('btn-feedback-delete-cancel'),
    btnFeedbackDeleteConfirm: document.getElementById('btn-feedback-delete-confirm'),
    btnSyncMarkers: document.getElementById('btn-sync-markers'),
    syncStatusLine: document.getElementById('sync-status-line'),
    feedbackError: document.getElementById('feedback-error'),
    commentsCount: document.getElementById('comments-count'),
    commentsList: document.getElementById('comments-list'),

    announcer: document.getElementById('sr-announcer'),
    btnVersionInfo: document.getElementById('btn-version-info'),
    runtimeStatus: document.getElementById('runtime-status'),
    statusDetails: document.getElementById('status-details'),
    settingsRoot: document.getElementById('plugin-settings'),
    btnSettings: document.getElementById('btn-settings'),
    settingsPanel: document.getElementById('settings-panel'),
    btnFeedbackForm: document.getElementById('btn-feedback-form'),
    settingsVersion: document.getElementById('settings-version'),
    settingsShowRenderPrompt: document.getElementById('settings-show-render-prompt'),
    betaNotice: document.getElementById('beta-notice'),
    renderSettingsDialog: document.getElementById('render-settings-dialog'),
    renderSettingsForm: document.getElementById('render-settings-form'),
    renderModeCrewCut: document.getElementById('render-mode-crewcut'),
    renderModeUser: document.getElementById('render-mode-user'),
    renderModeCrewCutHint: document.getElementById('render-mode-crewcut-hint'),
    renderModeUserHint: document.getElementById('render-mode-user-hint'),
    renderEngineFieldset: document.getElementById('render-engine-fieldset'),
    renderEngineAe: document.getElementById('render-engine-ae'),
    renderEngineAme: document.getElementById('render-engine-ame'),
    renderEngineError: document.getElementById('render-engine-error'),
    renderDontShowAgain: document.getElementById('render-dont-show-again'),
    renderDontShowHint: document.getElementById('render-dont-show-hint'),
    btnRenderSettingsCancel: document.getElementById('btn-render-settings-cancel'),
    btnRenderSettingsConfirm: document.getElementById('btn-render-settings-confirm'),
  };

  var config = Cep.loadConfig();
  config.appOrigin = appOrigin(config.appOrigin);
  config.renderSettingsMode = config.renderSettingsMode === 'user' ? 'user' : 'crewcut';
  config.renderEngine = config.renderEngine === 'ame' ? 'ame' : 'ae';
  config.hideRenderPrompt = Boolean(config.hideRenderPrompt);
  var RENDER_PROMPT_HIDDEN_KEY = 'crewcut_hide_render_prompt_v1';
  var RENDER_SETTINGS_MODE_KEY = 'crewcut_render_settings_mode_v1';
  var RENDER_ENGINE_KEY = 'crewcut_render_engine_v1';
  var AME_MISSING_ERROR = 'Adobe Media Encoder is not installed on this computer. Install it from Creative Cloud, or select After Effects (built-in) to render directly.';
  var keyTouched = false;
  var announceTimer = null;

  var currentHost = null;
  var hostItems = [];
  var selectedHostItemId = '';
  var lastDetectedHostActiveId = '';
  var titleEditedManually = false;
  var quotaRemainingBytes = Infinity;
  var recentVideos = [];
  var foldersList = [];
  var hasMoreVideos = false;
  var nextVideosOffset = null;
  var encodingProgressMap = {};
  var selectedCutId = '';
  var currentComments = [];
  var syncedCommentIds = new Set();
  var lastSyncedContextKey = '';
  var commentsRequestSeq = 0;
  var projectFilesRequestSeq = 0;
  var sessionSeq = 0;
  var lastUploadResult = null;
  var activeTransfer = null;
  var currentActiveAudio = null;
  var currentActiveAudioBtn = null;
  var activeStatusText = '';
  var outdatedLibs = false;
  var updaterStatus = {
    state: 'idle',
    version: APP_VERSION,
    loaderVersion: APP_VERSION,
    remoteVersion: '',
    changelog: '',
    message: 'Ready',
  };

  function displayUsername(user) {
    var name = user && typeof user.name === 'string' ? user.name.trim() : '';
    if (name) return name;
    var email = user && typeof user.email === 'string' ? user.email.trim() : '';
    if (email) return email.split('@')[0];
    return 'Creator';
  }

  function displayInitials(name, email) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    var initials = parts.map(function (p) { return p.charAt(0); }).slice(0, 2).join('');
    if (!initials && email) initials = String(email).charAt(0);
    return (initials || 'C').toUpperCase();
  }

  function safeAvatarUrl(raw) {
    if (typeof raw !== 'string') return '';
    var trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      var parsed = new URL(trimmed);
      var host = String(parsed.hostname || '').toLowerCase();
      if (parsed.protocol === 'https:') return parsed.href;
      if (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1')) {
        return parsed.href;
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  function createVerifiedBadgeElement() {
    var badge = document.createElement('span');
    badge.id = 'user-verified-badge';
    badge.className = 'verified-badge';
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', 'Verified user');
    badge.title = 'Verified user';
    badge.hidden = true;
    badge.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path fill="#0095F6" d="M12 0.8l2.7 1.5 3.1-.2 1.5 2.7 2.7 1.5-.2 3.1 1.5 2.7-1.5 2.7.2 3.1-2.7 1.5-1.5 2.7-3.1-.2-2.7 1.5-2.7-1.5-3.1.2-1.5-2.7-2.7-1.5.2-3.1L.7 12l1.5-2.7L2 6.2l2.7-1.5 1.5-2.7 3.1.2z"/>' +
      '<path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m7.5 12.2 3 3 6-6.2"/>' +
      '</svg>';
    return badge;
  }

  function renderUserIdentity(user, workspace) {
    var username = displayUsername(user);
    var email = user && user.email ? String(user.email) : '';
    var initials = displayInitials(username, email);
    el.userEmail.textContent = username;
    el.userEmail.title = email || username;

    if (el.userAvatar) {
      el.userAvatar.textContent = '';
      var avatarSrc = safeAvatarUrl(user && user.avatarUrl);
      if (avatarSrc) {
        var img = document.createElement('img');
        img.src = avatarSrc;
        img.alt = username;
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', function () {
          el.userAvatar.textContent = initials;
        });
        el.userAvatar.appendChild(img);
      } else {
        el.userAvatar.textContent = initials;
      }
    }

    if (el.userVerifiedBadge) {
      var planId = String((workspace && workspace.plan) || (user && user.plan) || '').toLowerCase().trim();
      var verified = user && typeof user.isVerified === 'boolean'
        ? user.isVerified
        : (planId === 'starter' || planId === 'plus' || planId === 'studio');
      el.userVerifiedBadge.hidden = !verified;
    }

    if (el.workspaceName) {
      var wsName = workspace && typeof workspace.name === 'string' ? workspace.name.trim() : '';
      var wsRole = workspace && typeof workspace.role === 'string' ? workspace.role.trim() : '';
      if (wsName) {
        var roleLabel = wsRole ? (wsRole.charAt(0).toUpperCase() + wsRole.slice(1)) : '';
        el.workspaceName.textContent = roleLabel ? (wsName + ' · ' + roleLabel) : wsName;
        el.workspaceName.title = roleLabel ? (wsName + ' (' + roleLabel + ')') : wsName;
        el.workspaceName.hidden = false;
      } else {
        el.workspaceName.textContent = '';
        el.workspaceName.title = '';
        el.workspaceName.hidden = true;
      }
    }
  }

  function makeClient() {
    return Api.createApiClient({
      apiBaseUrl: config.apiBaseUrl,
      apiKey: config.apiKey,
    });
  }

  function hasOutdatedLibraries() {
    var probe = makeClient();
    for (var i = 0; i < REQUIRED_API_METHODS.length; i++) {
      if (!probe || typeof probe[REQUIRED_API_METHODS[i]] !== 'function') return true;
    }
    return false;
  }

  function formatClientError(err, fallback) {
    var msg = (err && err.message) || fallback;
    if (outdatedLibs || /is not a function/.test(msg)) return REINSTALL_MSG;
    return msg;
  }

  function announce(message) {
    clearTimeout(announceTimer);
    el.announcer.textContent = '';
    announceTimer = setTimeout(function () {
      el.announcer.textContent = message;
    }, 50);
  }

  function selectStorageSource(payload) {
    if (!payload) return null;
    var ws = payload.workspace;
    if (ws && typeof ws.storageLimitBytes === 'number' && Number.isFinite(ws.storageLimitBytes) && ws.storageLimitBytes > 0) {
      return ws;
    }
    var usr = payload.user;
    if (usr && typeof usr.storageLimitBytes === 'number' && Number.isFinite(usr.storageLimitBytes) && usr.storageLimitBytes > 0) {
      return usr;
    }
    return ws || usr || null;
  }

  function isValidSyncTimecode(value) {
    if (value === null || value === undefined || typeof value === 'boolean') return false;
    if (typeof value === 'string' && value.trim() === '') return false;
    var num = Number(value);
    return Number.isFinite(num) && num >= 0;
  }

  function stopActiveAudio() {
    if (!currentActiveAudio) return;
    currentActiveAudio.pause();
    currentActiveAudio.currentTime = 0;
    if (currentActiveAudioBtn) {
      currentActiveAudioBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
      currentActiveAudioBtn.setAttribute('aria-label', 'Play voice note');
    }
    currentActiveAudio = null;
    currentActiveAudioBtn = null;
  }

  function renderVersionBar() {
    if (!el.btnVersionInfo || !el.runtimeStatus) return;
    if (el.settingsVersion) el.settingsVersion.textContent = updaterStatus.version || APP_VERSION;
    var hostTag = currentHost && currentHost.inCep
      ? (currentHost.host + (currentHost.appVersion ? ' ' + String(currentHost.appVersion).split('.').slice(0, 2).join('.') : ''))
      : 'Preview';
    el.btnVersionInfo.textContent = 'v' + (updaterStatus.version || APP_VERSION) + ' · ' + hostTag;

    var text = activeStatusText || (outdatedLibs ? 'Reinstall latest package' : '') || updaterStatus.message || 'Ready';
    el.runtimeStatus.textContent = text;
    var canReload = !activeStatusText && updaterStatus.state === 'updated';
    el.runtimeStatus.classList.toggle('is-actionable', canReload);

    if (el.statusDetails && !el.statusDetails.hidden) {
      el.statusDetails.innerHTML = '';
      var rows = [
        ['Plugin', 'v' + (updaterStatus.version || APP_VERSION)],
        ['Loader', 'v' + (updaterStatus.loaderVersion || APP_VERSION)],
        ['Host', (currentHost && currentHost.hostLabel ? currentHost.hostLabel : 'Browser Preview') + (currentHost && currentHost.appVersion ? ' ' + currentHost.appVersion : '')],
        ['Update', updaterStatus.message || 'Ready'],
      ];
      rows.forEach(function (pair) {
        var row = document.createElement('div');
        row.className = 'status-detail-row';
        var k = document.createElement('span');
        k.className = 'status-detail-key';
        k.textContent = pair[0];
        var v = document.createElement('span');
        v.className = 'status-detail-val mono tabular-nums';
        v.textContent = pair[1];
        row.append(k, v);
        el.statusDetails.appendChild(row);
      });
      if (updaterStatus.changelog) {
        var note = document.createElement('div');
        note.className = 'status-detail-note';
        note.textContent = updaterStatus.changelog;
        el.statusDetails.appendChild(note);
      }
    }
  }

  function setActivityStatus(text) {
    activeStatusText = text ? String(text) : '';
    renderVersionBar();
  }

  function showView(name) {
    if (name !== 'workspace') {
      stopActiveAudio();
    }
    el.viewAuth.hidden = name !== 'auth';
    el.viewRestricted.hidden = name !== 'restricted';
    el.viewWorkspace.hidden = name !== 'workspace';
    el.headerActions.hidden = name === 'auth';
  }

  function setKeyFieldValidity(showError) {
    var value = el.apiKeyInput.value.trim();
    var valid = Format.validateApiKeyFormat(value);
    var invalidNow = showError && !valid;

    el.apiKeyInput.classList.toggle('user-invalid-fallback', invalidNow);
    el.apiKeyInput.setAttribute('aria-invalid', invalidNow ? 'true' : 'false');
    el.apiKeyError.hidden = !invalidNow;
    el.apiKeyInput.setAttribute(
      'aria-describedby',
      invalidNow ? 'api-key-hint api-key-error' : 'api-key-hint'
    );
    if (invalidNow) {
      announce('Enter a valid CrewCut API key starting with cc_live_.');
    }
    return valid;
  }

  function setAuthServerError(message) {
    if (!message) {
      el.authServerError.hidden = true;
      el.authServerError.textContent = '';
      return;
    }
    el.authServerError.hidden = false;
    el.authServerError.textContent = message;
    announce(message);
  }

  function setUploadError(message) {
    if (!message) {
      el.uploadError.hidden = true;
      el.uploadError.textContent = '';
      return;
    }
    el.uploadError.hidden = false;
    el.uploadError.textContent = message;
    announce(message);
  }

  function setFeedbackError(message) {
    if (!message) {
      el.feedbackError.hidden = true;
      el.feedbackError.textContent = '';
      return;
    }
    el.feedbackError.hidden = false;
    el.feedbackError.textContent = message;
    announce(message);
  }

  function renderStorage(user) {
    var stats = Format.computeQuotaStats(user && user.storageUsedBytes, user && user.storageLimitBytes);
    quotaRemainingBytes = stats.limitBytes > 0 ? stats.remainingBytes : null;
    el.storageNumbers.textContent = stats.limitBytes > 0
      ? Format.formatBytes(stats.usedBytes) + ' / ' + Format.formatBytes(stats.limitBytes)
      : Format.formatBytes(stats.usedBytes);
    el.storagePercent.textContent = stats.limitBytes > 0 ? (stats.usedPercent + '%') : '—';
    el.storageRemaining.textContent = stats.limitBytes > 0
      ? (Format.formatBytes(stats.remainingBytes) + ' available')
      : 'Storage limit unavailable';
    el.storageTrack.setAttribute('aria-valuenow', String(stats.usedPercent));
    el.storageFill.style.width = (stats.usedBytes > 0 && stats.limitBytes > 0 ? Math.max(2, stats.usedPercent) : 0) + '%';
    el.storageFill.classList.toggle('is-warning', stats.status === 'warning');
    el.storageFill.classList.toggle('is-critical', stats.status === 'critical');
  }

  function getFolderPathLabel(folder, byId) {
    var parts = [folder.name || 'Untitled Folder'];
    var seen = {};
    seen[folder.id] = true;
    var parentId = folder.parent_id;
    while (parentId && byId[parentId] && !seen[parentId]) {
      seen[parentId] = true;
      parts.unshift(byId[parentId].name || 'Folder');
      parentId = byId[parentId].parent_id;
    }
    return parts.join(' / ');
  }

  function resolveRootProjectId(folderId) {
    if (!folderId) return '';
    var byId = {};
    foldersList.forEach(function (f) { byId[f.id] = f; });
    var curr = byId[folderId];
    var seen = {};
    while (curr && curr.parent_id && byId[curr.parent_id] && !seen[curr.id]) {
      seen[curr.id] = true;
      curr = byId[curr.parent_id];
    }
    return curr ? curr.id : folderId;
  }

  function renderFolders(folders) {
    foldersList = Array.isArray(folders) ? folders.slice() : [];
    var byId = {};
    foldersList.forEach(function (f) { byId[f.id] = f; });

    var prev = el.uploadFolderSelect.value;
    el.uploadFolderSelect.innerHTML = '';
    var rootOpt = document.createElement('option');
    rootOpt.value = '';
    rootOpt.textContent = 'All Videos (Root)';
    el.uploadFolderSelect.appendChild(rootOpt);

    foldersList
      .map(function (folder) { return { folder: folder, label: getFolderPathLabel(folder, byId) }; })
      .sort(function (a, b) { return a.label.localeCompare(b.label); })
      .forEach(function (entry) {
        var opt = document.createElement('option');
        opt.value = entry.folder.id;
        opt.textContent = entry.label;
        el.uploadFolderSelect.appendChild(opt);
      });

    if (Array.from(el.uploadFolderSelect.options).some(function (o) { return o.value === prev; })) {
      el.uploadFolderSelect.value = prev;
    }
    loadProjectFilesForSelectedFolder();
  }

  function setProjectFilesError(message) {
    if (!el.projectFilesError) return;
    if (!message) {
      el.projectFilesError.hidden = true;
      el.projectFilesError.textContent = '';
      return;
    }
    el.projectFilesError.hidden = false;
    el.projectFilesError.textContent = message;
    announce(message);
  }

  async function loadProjectFilesForSelectedFolder() {
    if (!el.projectFilesList) return;
    var reqId = ++projectFilesRequestSeq;
    setProjectFilesError('');
    var folderId = el.uploadFolderSelect.value || '';
    var projectId = resolveRootProjectId(folderId);
    if (el.btnUploadProjectFile) el.btnUploadProjectFile.disabled = !projectId;
    if (el.btnRefreshFiles) el.btnRefreshFiles.disabled = !projectId;
    if (!projectId || !config.apiKey) {
      el.projectFilesList.innerHTML = '';
      var hint = document.createElement('div');
      hint.className = 'field-hint';
      hint.textContent = 'Select a CrewCut folder above to manage companion project files.';
      el.projectFilesList.appendChild(hint);
      return;
    }
    try {
      var res = await makeClient().listFiles({
        projectId: projectId,
        folderId: folderId && folderId !== projectId ? folderId : null,
      });
      if (reqId !== projectFilesRequestSeq || (el.uploadFolderSelect.value || '') !== folderId) return;
      var files = (res && res.files) || [];
      el.projectFilesList.innerHTML = '';
      if (files.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'field-hint';
        empty.textContent = 'No project files in this folder yet.';
        el.projectFilesList.appendChild(empty);
        return;
      }
      files.forEach(function (file) {
        var row = document.createElement('div');
        row.className = 'project-file-row';
        var meta = document.createElement('div');
        meta.className = 'project-file-meta';
        var name = document.createElement('span');
        name.className = 'project-file-name';
        name.textContent = file.name || 'file';
        var size = document.createElement('span');
        size.className = 'mono muted-copy';
        size.textContent = Format.formatBytes(file.size_bytes || 0);
        meta.append(name, size);
        var dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn btn-ghost-sm';
        dlBtn.textContent = 'Open';
        dlBtn.addEventListener('click', async function () {
          setProjectFilesError('');
          try {
            var signed = await makeClient().getFileDownloadUrl(file.id);
            if (signed && signed.downloadUrl) Cep.openExternalUrl(signed.downloadUrl);
          } catch (err) {
            setProjectFilesError(formatClientError(err, 'Could not open file.'));
          }
        });
        row.append(meta, dlBtn);
        el.projectFilesList.appendChild(row);
      });
    } catch (err) {
      if (reqId !== projectFilesRequestSeq || (el.uploadFolderSelect.value || '') !== folderId) return;
      setProjectFilesError(formatClientError(err, 'Could not load project files.'));
    }
  }

  function getSelectedHostItem() {
    for (var i = 0; i < hostItems.length; i++) {
      if (hostItems[i].id === selectedHostItemId) return hostItems[i];
    }
    if (currentHost && currentHost.activeItem) return currentHost.activeItem;
    return null;
  }

  function getSelectedCut() {
    var id = selectedCutId || el.feedbackCutSelect.value;
    for (var i = 0; i < recentVideos.length; i++) {
      if (recentVideos[i].id === id) return recentVideos[i];
    }
    return null;
  }

  function renderCutSelector(videos) {
    recentVideos = Array.isArray(videos) ? videos.slice() : [];
    el.recentCount.textContent = String(recentVideos.length);
    el.feedbackCutSelect.innerHTML = '';

    if (recentVideos.length === 0) {
      var emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = 'No uploaded cuts yet';
      el.feedbackCutSelect.appendChild(emptyOpt);
      selectedCutId = '';
      if (el.btnLoadMoreCuts) el.btnLoadMoreCuts.hidden = !hasMoreVideos;
      updateFeedbackControls();
      renderComments([]);
      return;
    }

    var keepExisting = recentVideos.some(function (v) { return v.id === selectedCutId; });
    if (!keepExisting) {
      selectedCutId = recentVideos[0].id;
    }

    recentVideos.forEach(function (video) {
      var opt = document.createElement('option');
      opt.value = video.id;
      var status = String(video.status || 'ready');
      var pct = encodingProgressMap[video.id];
      var statusLabel = status === 'processing' && typeof pct === 'number' ? ('processing ' + pct + '%') : status;
      var ago = Format.timeAgo(video.created_at);
      var suffix = [Format.formatTimecode(video.duration_s), statusLabel];
      if (video.reviewLinkStatus === 'disabled') suffix.push('link disabled');
      else if (video.reviewLinkStatus === 'expired') suffix.push('link expired');
      if (ago) suffix.push(ago);
      opt.textContent = (video.title || 'Untitled Cut') + ' (' + suffix.join(' · ') + ')';
      el.feedbackCutSelect.appendChild(opt);
    });

    el.feedbackCutSelect.value = selectedCutId;
    if (el.btnLoadMoreCuts) el.btnLoadMoreCuts.hidden = !hasMoreVideos;
    updateFeedbackControls();
  }

  async function refreshEncodingProgress() {
    var processingIds = recentVideos
      .filter(function (v) { return v && v.status === 'processing' && v.id; })
      .map(function (v) { return v.id; });
    if (processingIds.length === 0 || !config.apiKey) return;
    try {
      var client = makeClient();
      if (typeof client.getEncodingProgress !== 'function') return;
      var res = await client.getEncodingProgress(processingIds.slice(0, 100));
      if (res && res.progress && typeof res.progress === 'object') {
        Object.keys(res.progress).forEach(function (vid) {
          encodingProgressMap[vid] = Math.round(Number(res.progress[vid]) || 0);
        });
        renderCutSelector(recentVideos);
      }
    } catch (_) {}
  }

  function updateFeedbackControls() {
    var cut = getSelectedCut();
    var linkBlocked = cut && (cut.reviewLinkStatus === 'disabled' || cut.reviewLinkStatus === 'expired');
    el.btnFeedbackCopy.disabled = !cut || linkBlocked;
    el.btnFeedbackOpen.disabled = !cut || linkBlocked;
    if (el.btnFeedbackDelete) el.btnFeedbackDelete.disabled = !cut;
    var hasSyncable = currentComments.some(function (c) { return c.timecodeSeconds !== null && c.timecodeSeconds !== undefined; });
    el.btnSyncMarkers.disabled = !cut || !hasSyncable;
  }

  function appendCommentCard(comment, idx) {
    var card = document.createElement('article');
    card.className = 'comment-card' + (comment.isReply ? ' is-reply' : '');
    card.style.animationDelay = (idx * 35) + 'ms';

    var head = document.createElement('div');
    head.className = 'row-between';

    var author = document.createElement('span');
    author.className = 'comment-author';
    author.textContent = comment.author || 'Client';

    var hasTimestamp = comment.timecodeSeconds !== null && comment.timecodeSeconds !== undefined;
    var tcNode;
    if (hasTimestamp) {
      tcNode = document.createElement('button');
      tcNode.type = 'button';
      tcNode.className = 'timecode-btn';
      var tcLabel = Format.formatTimecode(comment.timecodeSeconds);
      tcNode.textContent = tcLabel;
      tcNode.setAttribute('aria-label', 'Jump playhead to ' + tcLabel);
      tcNode.addEventListener('click', async function () {
        setFeedbackError('');
        var activeItem = getSelectedHostItem();
        var res = await Cep.seekPlayhead(comment.timecodeSeconds, activeItem ? activeItem.id : '');
        if (!res || !res.ok) {
          setFeedbackError((res && res.error) || 'Could not seek host playhead.');
          return;
        }
        announce('Playhead moved to ' + tcLabel);
      });
    } else {
      tcNode = document.createElement('span');
      tcNode.className = 'timecode-badge';
      tcNode.textContent = 'General';
    }

    head.append(author, tcNode);

    var body = null;
    if (comment.text && comment.text.trim()) {
      body = document.createElement('p');
      body.className = 'comment-body';
      body.textContent = comment.text;
    }

    var images = Array.isArray(comment.imageUrls) ? comment.imageUrls.filter(safeAvatarUrl) : [];
    var imagesWrap = null;
    if (images.length > 0) {
      imagesWrap = document.createElement('div');
      imagesWrap.className = 'comment-images';
      images.forEach(function (imgUrl, imgIdx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'comment-img-btn';
        btn.setAttribute('aria-label', 'Open attached image ' + (imgIdx + 1));
        var img = document.createElement('img');
        img.src = imgUrl;
        img.alt = 'Comment attachment ' + (imgIdx + 1);
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', function () {
          btn.textContent = 'Expired';
          btn.title = 'Image link expired — click Refresh';
        });
        btn.addEventListener('click', function () {
          Cep.openExternalUrl(imgUrl);
        });
        btn.appendChild(img);
        imagesWrap.appendChild(btn);
      });
    }

    var voiceUrl = safeAvatarUrl(comment.voiceNoteUrl || comment.voice_note_url);
    var voiceCard = null;
    if (voiceUrl) {
      voiceCard = document.createElement('div');
      voiceCard.className = 'voice-note-player';

      var playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'voice-play-btn';
      playBtn.setAttribute('aria-label', 'Play voice note');
      playBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

      var track = document.createElement('div');
      track.className = 'voice-track';
      var fill = document.createElement('div');
      fill.className = 'voice-fill';
      track.appendChild(fill);

      var timeLabel = document.createElement('span');
      timeLabel.className = 'mono tabular-nums voice-time';
      timeLabel.textContent = 'Voice note';

      var audio = null;
      function ensureAudio() {
        if (audio) return audio;
        audio = new Audio(voiceUrl);
        audio.addEventListener('loadedmetadata', function () {
          if (audio.duration && !isNaN(audio.duration)) {
            timeLabel.textContent = Format.formatTimecode(audio.duration);
          }
        });
        audio.addEventListener('timeupdate', function () {
          if (audio.duration && !isNaN(audio.duration)) {
            var pct = (audio.currentTime / audio.duration) * 100;
            fill.style.width = pct + '%';
            timeLabel.textContent = Format.formatTimecode(audio.currentTime) + ' / ' + Format.formatTimecode(audio.duration);
          }
        });
        audio.addEventListener('error', function () {
          timeLabel.textContent = 'Expired · Refresh';
        });
        audio.addEventListener('ended', function () {
          playBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
          playBtn.setAttribute('aria-label', 'Play voice note');
          fill.style.width = '0%';
          if (audio.duration && !isNaN(audio.duration)) {
            timeLabel.textContent = Format.formatTimecode(audio.duration);
          }
          if (currentActiveAudio === audio) {
            currentActiveAudio = null;
            currentActiveAudioBtn = null;
          }
        });
        return audio;
      }

      track.addEventListener('click', function (e) {
        if (!audio || !audio.duration || isNaN(audio.duration)) return;
        var rect = track.getBoundingClientRect();
        var pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        audio.currentTime = pct * audio.duration;
        fill.style.width = (pct * 100) + '%';
      });

      playBtn.addEventListener('click', function () {
        var player = ensureAudio();
        if (currentActiveAudio && currentActiveAudio !== player) {
          stopActiveAudio();
        }

        if (player.paused) {
          currentActiveAudio = player;
          currentActiveAudioBtn = playBtn;
          player.play().then(function () {
            if (currentActiveAudio !== player) {
              player.pause();
              player.currentTime = 0;
              return;
            }
            playBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
            playBtn.setAttribute('aria-label', 'Pause voice note');
          }).catch(function (e) {
            if (currentActiveAudio === player) {
              currentActiveAudio = null;
              currentActiveAudioBtn = null;
            }
            setFeedbackError('Audio expired or failed to play. Click Refresh to retry. ' + ((e && e.message) || ''));
          });
        } else {
          stopActiveAudio();
        }
      });

      voiceCard.append(playBtn, track, timeLabel);
    }

    var replyForm = document.createElement('form');
    replyForm.className = 'comment-reply-form';
    replyForm.hidden = true;
    var replyInput = document.createElement('input');
    replyInput.type = 'text';
    replyInput.className = 'text-input';
    replyInput.placeholder = 'Write a reply...';
    replyInput.setAttribute('aria-label', 'Write a reply');
    var replyRow = document.createElement('div');
    replyRow.className = 'inline-actions';
    var replySend = document.createElement('button');
    replySend.type = 'submit';
    replySend.className = 'btn btn-ghost-sm';
    replySend.textContent = 'Send reply';
    var replyCancel = document.createElement('button');
    replyCancel.type = 'button';
    replyCancel.className = 'btn btn-ghost-sm';
    replyCancel.textContent = 'Cancel';
    replyCancel.addEventListener('click', function () { replyForm.hidden = true; });
    replyRow.append(replySend, replyCancel);
    replyForm.append(replyInput, replyRow);
    replyForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var text = replyInput.value.trim();
      if (!text) return;
      replySend.disabled = true;
      setFeedbackError('');
      try {
        await makeClient().replyComment({ commentId: comment.id, replyText: text });
        replyInput.value = '';
        replyForm.hidden = true;
        await loadCommentsForSelectedCut();
      } catch (err) {
        setFeedbackError(formatClientError(err, 'Could not post reply.'));
      } finally {
        replySend.disabled = false;
      }
    });

    var foot = document.createElement('div');
    foot.className = 'comment-foot';

    var leftTag = document.createElement('span');
    var tags = [];
    if (voiceUrl) tags.push('Voice note');
    if (images.length > 0) tags.push(images.length + (images.length === 1 ? ' image' : ' images'));
    if (comment.isReply) tags.push('Reply');
    if (syncedCommentIds.has(comment.id)) tags.push('Synced');
    leftTag.textContent = tags.join(' · ');

    var rightActions = document.createElement('div');
    rightActions.className = 'comment-actions';

    if (comment.id && !comment.isReply) {
      var replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'comment-link-btn';
      replyBtn.textContent = 'Reply';
      replyBtn.addEventListener('click', function () {
        replyForm.hidden = !replyForm.hidden;
        if (!replyForm.hidden) replyInput.focus();
      });
      rightActions.appendChild(replyBtn);
    }

    if (comment.id) {
      var armedDelete = false;
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'comment-link-btn';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async function () {
        if (!armedDelete) {
          armedDelete = true;
          delBtn.textContent = 'Confirm';
          setTimeout(function () {
            armedDelete = false;
            delBtn.textContent = 'Delete';
          }, 4000);
          return;
        }
        delBtn.disabled = true;
        setFeedbackError('');
        try {
          await makeClient().deleteComment(comment.id);
          await loadCommentsForSelectedCut();
        } catch (err) {
          setFeedbackError(formatClientError(err, 'Could not delete comment.'));
          delBtn.disabled = false;
        }
      });
      rightActions.appendChild(delBtn);
    }

    var ago = document.createElement('span');
    ago.className = 'mono';
    ago.textContent = Format.timeAgo(comment.createdAt);
    rightActions.appendChild(ago);

    foot.append(leftTag, rightActions);
    card.appendChild(head);
    if (body) card.appendChild(body);
    if (imagesWrap) card.appendChild(imagesWrap);
    if (voiceCard) card.appendChild(voiceCard);
    card.appendChild(replyForm);
    card.appendChild(foot);
    el.commentsList.appendChild(card);
  }

  function renderComments(comments) {
    stopActiveAudio();

    currentComments = Array.isArray(comments) ? comments : [];
    el.commentsCount.textContent = currentComments.length + (currentComments.length === 1 ? ' comment' : ' comments');
    el.commentsList.innerHTML = '';
    updateFeedbackControls();

    if (currentComments.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = recentVideos.length === 0
        ? 'Render and upload a cut to collect client feedback.'
        : 'No comments on this cut yet.';
      el.commentsList.appendChild(empty);
      return;
    }

    var repliesByParent = {};
    var topLevel = [];
    currentComments.forEach(function (c) {
      if (c.parentId) {
        if (!repliesByParent[c.parentId]) repliesByParent[c.parentId] = [];
        repliesByParent[c.parentId].push(c);
      } else {
        topLevel.push(c);
      }
    });

    var idx = 0;
    var rendered = {};
    topLevel.forEach(function (comment) {
      rendered[comment.id] = true;
      appendCommentCard(comment, idx++);
      var children = repliesByParent[comment.id] || [];
      children.forEach(function (reply) {
        rendered[reply.id] = true;
        appendCommentCard(Object.assign({}, reply, { isReply: true }), idx++);
      });
    });
    currentComments.forEach(function (c) {
      if (!rendered[c.id]) appendCommentCard(c, idx++);
    });
  }

  async function loadCommentsForSelectedCut() {
    var reqId = ++commentsRequestSeq;
    var cut = getSelectedCut();
    setFeedbackError('');
    el.syncStatusLine.hidden = true;
    el.syncStatusLine.textContent = '';

    if (!cut) {
      el.btnRefreshComments.disabled = false;
      renderComments([]);
      return;
    }

    var requestedCutId = cut.id;
    el.btnRefreshComments.disabled = true;
    try {
      var res = await makeClient().getComments({ videoId: requestedCutId });
      if (reqId !== commentsRequestSeq || (selectedCutId && selectedCutId !== requestedCutId)) return;
      renderComments(res.comments || []);
    } catch (err) {
      if (reqId !== commentsRequestSeq || (selectedCutId && selectedCutId !== requestedCutId)) return;
      setFeedbackError((err && err.message) || 'Failed to load comments.');
    } finally {
      if (reqId === commentsRequestSeq) {
        el.btnRefreshComments.disabled = false;
      }
    }
  }

  function updateAutoTitle(candidate) {
    if (titleEditedManually) return;
    el.uploadTitleInput.value = candidate ? String(candidate) : '';
  }

  function updateUploadReadyState() {
    var busy = Boolean(activeTransfer);
    var selectedItem = getSelectedHostItem();
    var hostReady = Boolean(currentHost && currentHost.inCep && currentHost.hasProject && selectedItem);

    el.btnRefreshHost.disabled = busy;
    el.hostItemSelect.disabled = busy || !currentHost || !currentHost.inCep || hostItems.length === 0;
    el.uploadTitleInput.disabled = busy;
    el.uploadFolderSelect.disabled = busy;
    el.uploadInstantPlayback.disabled = busy;
    if (el.uploadAllowDownload) el.uploadAllowDownload.disabled = busy;
    el.uploadWorkArea.disabled = busy || !selectedItem || !selectedItem.hasWorkRange;
    el.btnStartUpload.disabled = busy || !hostReady;
  }

  function applySelectedHostItem(item, shouldSetDefaultRange) {
    var syncContextKey = (currentHost && currentHost.projectName ? currentHost.projectName : '') + '::' + (item && item.id ? item.id : '');
    if (syncContextKey !== lastSyncedContextKey) {
      lastSyncedContextKey = syncContextKey;
      syncedCommentIds.clear();
    }
    if (!item) {
      el.uploadWorkArea.checked = false;
      el.uploadWorkArea.disabled = true;
      el.uploadWorkAreaText.textContent = 'Render Work Area / In-Out range only';
      updateUploadReadyState();
      return;
    }

    var projPrefix = currentHost && currentHost.projectName ? currentHost.projectName + ' · ' : '';
    el.hostSourceName.textContent = projPrefix + item.name;

    var isResolve = currentHost && currentHost.host === 'RESOLVE';
    var itemKindLabel = item.kind === 'composition' ? 'Comp' : (isResolve ? 'Timeline' : 'Sequence');
    var metaParts = [
      itemKindLabel,
      Format.formatTimecode(item.durationSeconds),
    ];
    if (item.width && item.height) {
      metaParts.push(item.width + 'x' + item.height);
    }
    if (item.frameRate) {
      metaParts.push(Math.round(item.frameRate * 100) / 100 + ' fps');
    }
    if (item.hasWorkRange) {
      metaParts.push(
        'Selected ' + Format.formatTimecode(item.rangeStartSeconds) + '–' + Format.formatTimecode(item.rangeEndSeconds)
      );
      el.uploadWorkArea.disabled = false;
      if (shouldSetDefaultRange) {
        el.uploadWorkArea.checked = Boolean(item.hasCustomWorkRange);
      }
      el.uploadWorkAreaText.textContent = item.kind === 'composition'
        ? 'Render Work Area (' + Format.formatTimecode(item.rangeStartSeconds) + '–' + Format.formatTimecode(item.rangeEndSeconds) + ')'
        : 'Render In/Out range (' + Format.formatTimecode(item.rangeStartSeconds) + '–' + Format.formatTimecode(item.rangeEndSeconds) + ')';
    } else {
      el.uploadWorkArea.checked = false;
      el.uploadWorkArea.disabled = true;
      el.uploadWorkAreaText.textContent = item.kind === 'composition' ? 'Render Work Area only' : 'Render In/Out range only';
    }

    el.hostSourceMeta.textContent = metaParts.join(' · ');
    updateAutoTitle(item.name);
    updateUploadReadyState();
  }

  function renderHostItemsDropdown(host) {
    el.hostItemSelect.innerHTML = '';

    if (!host || !host.inCep) {
      var prevOpt = document.createElement('option');
      prevOpt.value = '';
      prevOpt.textContent = 'Open inside Premiere Pro or After Effects';
      el.hostItemSelect.appendChild(prevOpt);
      return;
    }

    if (hostItems.length === 0) {
      var emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = host.host === 'AEFT'
        ? 'No compositions found in project'
        : (host.host === 'RESOLVE' ? 'No timelines found in project' : 'No sequences found in project');
      el.hostItemSelect.appendChild(emptyOpt);
      return;
    }

    hostItems.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name + ' (' + Format.formatTimecode(item.durationSeconds) + ')';
      el.hostItemSelect.appendChild(opt);
    });

    el.hostItemSelect.value = selectedHostItemId;
  }

  async function refreshHostInfo() {
    setActivityStatus('Detecting host...');
    var host = await Cep.getHostContext();
    currentHost = host;
    el.hostBadge.textContent = host.hostLabel || 'Browser Preview';
    setActivityStatus('');
    hostItems = Array.isArray(host.items) ? host.items.slice() : [];
    if (host.activeItem && !hostItems.some(function (it) { return it.id === host.activeItem.id; })) {
      hostItems.unshift(host.activeItem);
    }

    if (!host.inCep) {
      el.hostSourceName.textContent = 'Standalone browser preview';
      el.hostSourceMeta.textContent = 'Open inside Premiere Pro or After Effects to render sequences and comps.';
      selectedHostItemId = '';
      renderHostItemsDropdown(host);
      applySelectedHostItem(null, true);
      return;
    }

    if (host.hostError) {
      el.hostSourceName.textContent = 'Host connection issue';
      el.hostSourceMeta.textContent = host.hostError;
      selectedHostItemId = '';
      renderHostItemsDropdown(host);
      applySelectedHostItem(null, true);
      return;
    }

    if (!host.hasProject) {
      el.hostSourceName.textContent = 'No project open';
      el.hostSourceMeta.textContent = 'Open a ' + host.hostLabel + ' project to select a ' + (host.host === 'RESOLVE' ? 'timeline' : 'sequence or composition') + '.';
      selectedHostItemId = '';
      renderHostItemsDropdown(host);
      applySelectedHostItem(null, true);
      return;
    }

    if (hostItems.length === 0 || !host.activeItem) {
      el.hostSourceName.textContent = host.host === 'AEFT'
        ? 'No composition in project'
        : (host.host === 'RESOLVE' ? 'No timeline in project' : 'No sequence in project');
      el.hostSourceMeta.textContent = host.host === 'AEFT'
        ? 'Create or open a composition in After Effects, then click Refresh host.'
        : (host.host === 'RESOLVE'
          ? 'Create or open a timeline in DaVinci Resolve, then click Refresh host.'
          : 'Create or open a sequence in Premiere Pro, then click Refresh host.');
      selectedHostItemId = '';
      renderHostItemsDropdown(host);
      applySelectedHostItem(null, true);
      return;
    }

    var detectedId = host.activeItem.id;
    var stillExists = hostItems.some(function (it) { return it.id === selectedHostItemId; });
    var switchedActiveInHost = detectedId && detectedId !== lastDetectedHostActiveId;
    var shouldResetRange = !stillExists || switchedActiveInHost;

    if (switchedActiveInHost || !stillExists) {
      selectedHostItemId = detectedId || hostItems[0].id;
    }
    lastDetectedHostActiveId = detectedId;

    renderHostItemsDropdown(host);
    applySelectedHostItem(getSelectedHostItem(), shouldResetRange);
  }

  function showProgressUI(stageText, percentOrNull, metaText, canPause, paused) {
    el.uploadProgressCard.hidden = false;
    el.uploadProgressCard.classList.add('aurora-border');
    el.uploadStageLabel.textContent = stageText;
    el.uploadStageLabel.classList.add('shiny-text');
    if (percentOrNull === null || percentOrNull === undefined) {
      el.uploadProgressBar.removeAttribute('value');
      el.uploadPercentLabel.textContent = '...';
    } else {
      el.uploadProgressBar.value = percentOrNull;
      el.uploadPercentLabel.textContent = percentOrNull + '%';
    }
    el.uploadProgressMeta.textContent = metaText || '';
    el.btnUploadPause.hidden = !canPause;
    el.btnUploadPause.textContent = paused ? 'Resume' : 'Pause';
    setActivityStatus(percentOrNull !== null && percentOrNull !== undefined ? (stageText.replace(/\.\.\.$/, '') + ' ' + percentOrNull + '%') : stageText);
  }

  function hideProgressUI() {
    el.uploadProgressCard.hidden = true;
    el.uploadProgressCard.classList.remove('aurora-border');
    el.uploadProgressBar.removeAttribute('value');
    el.uploadStageLabel.classList.remove('shiny-text');
    el.btnUploadPause.hidden = true;
    setActivityStatus('');
  }

  function waitMs(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function cleanupTempRenderIfSafe(filePath, checkUnlock) {
    if (!filePath) return false;
    if (checkUnlock) {
      if (typeof Cep.isFileUnlockedAsync !== 'function') {
        return false;
      }
      var unlocked = await Cep.isFileUnlockedAsync(filePath);
      if (!unlocked) {
        return false;
      }
    }
    return Boolean(Cep.deleteFileSafe(filePath));
  }

  function getHostKey() {
    var code = (currentHost && currentHost.host) || (Cep.getHostEnvironment ? (Cep.getHostEnvironment() || {}).host : '') || 'DEFAULT';
    return String(code).toUpperCase();
  }

  function getHostRenderPrefs() {
    var hostKey = getHostKey();
    var map = config.renderPrefsByHost && typeof config.renderPrefsByHost === 'object' ? config.renderPrefsByHost : null;
    var entry = map && map[hostKey] && typeof map[hostKey] === 'object' ? map[hostKey] : null;
    var modeSource = entry ? entry.renderSettingsMode : config.renderSettingsMode;
    var engineSource = entry ? entry.renderEngine : config.renderEngine;
    var hideSource = entry ? entry.hideRenderPrompt : config.hideRenderPrompt;
    return {
      mode: modeSource === 'user' ? 'user' : 'crewcut',
      engine: engineSource === 'ame' ? 'ame' : 'ae',
      hidePrompt: Boolean(hideSource),
    };
  }

  function persistRenderPrefs(mode, hidePrompt, engine) {
    var hostKey = getHostKey();
    var currentPrefs = getHostRenderPrefs();
    var nextMode = mode === 'user' ? 'user' : 'crewcut';
    var nextEngine = engine === 'ame' ? 'ame' : (engine === 'ae' ? 'ae' : currentPrefs.engine);
    var nextHide = Boolean(hidePrompt);
    var nextMap = Object.assign({}, config.renderPrefsByHost && typeof config.renderPrefsByHost === 'object' ? config.renderPrefsByHost : {});
    nextMap[hostKey] = {
      renderSettingsMode: nextMode,
      renderEngine: nextEngine,
      hideRenderPrompt: nextHide,
    };
    config.renderPrefsByHost = nextMap;
    try {
      if (root.localStorage) {
        root.localStorage.setItem(RENDER_SETTINGS_MODE_KEY + ':' + hostKey, nextMode);
        root.localStorage.setItem(RENDER_ENGINE_KEY + ':' + hostKey, nextEngine);
        root.localStorage.setItem(RENDER_PROMPT_HIDDEN_KEY + ':' + hostKey, nextHide ? 'true' : 'false');
      }
    } catch (_) {}
    try {
      config = Cep.saveConfig(Object.assign({}, config, { renderPrefsByHost: nextMap }));
    } catch (_) {}
    if (el.settingsShowRenderPrompt) {
      el.settingsShowRenderPrompt.checked = !nextHide;
    }
  }

  function setRenderEngineError(message) {
    if (!el.renderEngineError) return;
    if (!message) {
      el.renderEngineError.hidden = true;
      el.renderEngineError.textContent = '';
      return;
    }
    el.renderEngineError.hidden = false;
    el.renderEngineError.textContent = message;
    announce(message);
  }

  function updateRenderDontShowHint() {
    if (!el.renderDontShowHint || !el.renderDontShowAgain) return;
    el.renderDontShowHint.textContent = el.renderDontShowAgain.checked
      ? 'This dialog will stay hidden. You can ask to show it again anytime in Settings.'
      : 'You can turn this dialog off or back on anytime in Settings.';
  }

  function promptRenderSettings() {
    var prefs = getHostRenderPrefs();
    var savedEngine = prefs.engine;
    var savedMode = prefs.mode;
    if (prefs.hidePrompt) {
      return Promise.resolve({ mode: savedMode, engine: savedEngine });
    }
    var dlg = el.renderSettingsDialog;
    if (!dlg || typeof dlg.showModal !== 'function') {
      return Promise.resolve({ mode: savedMode, engine: savedEngine });
    }
    var hostCode = currentHost && currentHost.host ? currentHost.host : '';
    var isAeft = hostCode === 'AEFT';
    if (el.renderModeCrewCutHint) {
      el.renderModeCrewCutHint.textContent = isAeft
        ? 'Best Settings + H.264 MP4 tuned for client review.'
        : (hostCode === 'RESOLVE'
          ? 'H.264 MP4 configured automatically for client review.'
          : 'H.264 MP4 preset tuned for client review.');
    }
    if (el.renderModeUserHint) {
      el.renderModeUserHint.textContent = isAeft
        ? 'Keep your After Effects default Render Queue template.'
        : (hostCode === 'RESOLVE'
          ? 'Keep your current Deliver page format, codec, and bitrate.'
          : 'Pick your own Premiere / Media Encoder .epr preset file.');
    }
    if (el.renderModeCrewCut && el.renderModeUser) {
      var useUser = savedMode === 'user';
      el.renderModeCrewCut.checked = !useUser;
      el.renderModeUser.checked = useUser;
    }
    if (el.renderEngineFieldset) {
      el.renderEngineFieldset.hidden = !isAeft;
    }
    if (el.renderEngineAe && el.renderEngineAme) {
      var useAme = isAeft && savedEngine === 'ame';
      el.renderEngineAe.checked = !useAme;
      el.renderEngineAme.checked = useAme;
    }
    setRenderEngineError('');
    if (el.renderDontShowAgain) {
      el.renderDontShowAgain.checked = false;
      updateRenderDontShowHint();
    }

    return new Promise(function (resolve) {
      dlg.returnValue = '';
      var lastAction = '';
      var form = el.renderSettingsForm;
      var checkingAme = false;

      var onCancelClick = function () { lastAction = 'cancel'; };
      var onConfirmClick = function () { lastAction = 'confirm'; };
      var onSubmit = async function (e) {
        var action = (e && e.submitter && e.submitter.value) || lastAction || 'confirm';
        lastAction = '';
        if (action !== 'confirm') {
          return;
        }
        if (isAeft && el.renderEngineAme && el.renderEngineAme.checked && typeof Cep.isMediaEncoderInstalledAsync === 'function') {
          e.preventDefault();
          if (checkingAme) return;
          checkingAme = true;
          setRenderEngineError('');
          if (el.btnRenderSettingsConfirm) el.btnRenderSettingsConfirm.disabled = true;
          try {
            var installed = await Cep.isMediaEncoderInstalledAsync(currentHost && currentHost.appPath ? currentHost.appPath : '');
            if (installed === false) {
              setRenderEngineError(AME_MISSING_ERROR);
              return;
            }
            dlg.close('confirm');
          } finally {
            checkingAme = false;
            if (el.btnRenderSettingsConfirm) el.btnRenderSettingsConfirm.disabled = false;
          }
        }
      };

      var onClose = function () {
        dlg.removeEventListener('close', onClose);
        if (form) form.removeEventListener('submit', onSubmit);
        if (el.btnRenderSettingsCancel) el.btnRenderSettingsCancel.removeEventListener('click', onCancelClick);
        if (el.btnRenderSettingsConfirm) el.btnRenderSettingsConfirm.removeEventListener('click', onConfirmClick);
        var val = dlg.returnValue;
        // Reset returnValue so a stale value cannot leak on the next Esc/dismiss.
        dlg.returnValue = '';
        if (val !== 'confirm') {
          resolve(null);
          return;
        }
        var chosenMode = el.renderModeUser && el.renderModeUser.checked ? 'user' : 'crewcut';
        var chosenEngine = isAeft && el.renderEngineAme && el.renderEngineAme.checked ? 'ame' : 'ae';
        var hideNext = Boolean(el.renderDontShowAgain && el.renderDontShowAgain.checked);
        persistRenderPrefs(chosenMode, hideNext, chosenEngine);
        resolve({ mode: chosenMode, engine: chosenEngine });
      };

      if (el.btnRenderSettingsCancel) el.btnRenderSettingsCancel.addEventListener('click', onCancelClick);
      if (el.btnRenderSettingsConfirm) el.btnRenderSettingsConfirm.addEventListener('click', onConfirmClick);
      if (form) form.addEventListener('submit', onSubmit);
      dlg.addEventListener('close', onClose);
      dlg.showModal();
    });
  }

  async function renderFromHost(title, workAreaOnly, targetId, itemName, renderSettingsMode, renderEngine) {
    var mode = renderSettingsMode === 'user' ? 'user' : 'crewcut';
    var engine = renderEngine === 'ame' ? 'ame' : 'ae';
    var tempPath = Cep.getTempRenderPath(title, '.mp4');
    if (!tempPath) {
      throw new Error('Temporary render path unavailable outside CEP Node runtime.');
    }

    var state = {
      tempPath: tempPath,
      renderJobId: null,
      renderMode: '',
      ameStopUnsupported: false,
      cancelled: false,
      tusHandle: null,
    };
    activeTransfer = state;
    updateUploadReadyState();

    showProgressUI(
      'Rendering ' + (itemName || 'cut') + '...',
      null,
      currentHost.host === 'AEFT'
        ? (engine === 'ame' ? 'Queued in Adobe Media Encoder...' : 'Rendering natively in After Effects...')
        : (currentHost.host === 'RESOLVE' ? 'Queued in DaVinci Resolve...' : 'Queued in Adobe Media Encoder...'),
      false,
      false
    );

    var presetPath = '';
    if (currentHost.host === 'PPRO') {
      if (mode === 'user' && typeof Cep.pickFileDialog === 'function') {
        var pickedPreset = Cep.pickFileDialog('Select your Premiere / Media Encoder .epr preset');
        if (!pickedPreset || !pickedPreset.path) {
          throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
        }
        if (!/\.epr$/i.test(String(pickedPreset.name || pickedPreset.path))) {
          throw new Error('Please select an Adobe Media Encoder preset file (.epr).');
        }
        presetPath = pickedPreset.path;
      } else if (typeof Cep.findH264PresetAsync === 'function') {
        presetPath = await Cep.findH264PresetAsync(currentHost.appPath || '');
      }
      if (state.cancelled) {
        throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
      }
    }

    var startRes = await Cep.startHostRender(tempPath, workAreaOnly, targetId, presetPath, mode, engine);
    if (!startRes || !startRes.ok) {
      throw new Error((startRes && startRes.error) || 'Host render failed.');
    }

    var jobData = startRes.data || {};
    state.renderJobId = jobData.jobId || null;
    state.renderMode = jobData.mode || '';
    if (jobData.outputPath && String(jobData.outputPath).trim()) {
      state.tempPath = String(jobData.outputPath).trim();
    }

    if (state.cancelled) {
      if (state.renderJobId && state.renderMode !== 'ame' && typeof Cep.cancelHostRender === 'function') {
        var earlyCancelRes = await Cep.cancelHostRender(state.renderJobId);
        if (
          (earlyCancelRes && earlyCancelRes.data && earlyCancelRes.data.ameStopSupported === false) ||
          (currentHost && currentHost.host === 'PPRO')
        ) {
          state.ameStopUnsupported = true;
        }
      } else if (state.renderMode === 'ame') {
        state.ameStopUnsupported = true;
      }
      throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
    }

    if (jobData.status === 'complete') {
      return state.tempPath;
    }

    var lastSize = -1;
    var stableCount = 0;
    var ameStartTime = Date.now();
    var lastProgressAt = ameStartTime;
    var sawOutputFile = false;
    var missingPolls = 0;
    var stalledPolls = 0;
    var unlockWaitPolls = 0;
    var AME_MISSING_TIMEOUT_MS = 120000;
    var AME_STALL_TIMEOUT_MS = 180000;
    var AME_MISSING_MAX_POLLS = 120;
    var AME_STALL_MAX_POLLS = 180;
    var AME_UNLOCK_MAX_POLLS = 30;

    while (!state.cancelled) {
      await waitMs(state.renderMode === 'ame' ? 1000 : 1200);
      if (state.cancelled) {
        throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
      }

      if (typeof Cep.statFileAsync === 'function' && state.renderMode !== 'resolve') {
        var asyncInfo = await Cep.statFileAsync(state.tempPath);
        if (asyncInfo && asyncInfo.sizeBytes > 0) {
          sawOutputFile = true;
          missingPolls = 0;
          el.uploadProgressMeta.textContent = 'Encoding · ' + Format.formatBytes(asyncInfo.sizeBytes) + ' written';
          if (asyncInfo.sizeBytes === lastSize) {
            stableCount++;
            stalledPolls++;
            if (state.renderMode === 'ame' && stableCount >= 10) {
              var unlocked = typeof Cep.isFileUnlockedAsync !== 'function' || await Cep.isFileUnlockedAsync(state.tempPath);
              if (unlocked) {
                return state.tempPath;
              }
              unlockWaitPolls++;
              if (unlockWaitPolls >= AME_UNLOCK_MAX_POLLS || (Date.now() - lastProgressAt >= AME_STALL_TIMEOUT_MS)) {
                state.ameStopUnsupported = true;
                throw new Error('Adobe Media Encoder output file stayed locked or read-only. Check Adobe Media Encoder, then try again.');
              }
            }
          } else {
            lastSize = asyncInfo.sizeBytes;
            stableCount = 1;
            stalledPolls = 0;
            unlockWaitPolls = 0;
            lastProgressAt = Date.now();
          }
        } else if (!sawOutputFile) {
          missingPolls++;
          if (missingPolls >= AME_MISSING_MAX_POLLS || (Date.now() - ameStartTime >= AME_MISSING_TIMEOUT_MS)) {
            state.ameStopUnsupported = true;
            throw new Error('Timed out waiting for Adobe Media Encoder to create the output file. Check whether the job failed or was cancelled in Adobe Media Encoder.');
          }
        } else {
          stalledPolls++;
          if (stalledPolls >= 15 || (Date.now() - lastProgressAt >= AME_STALL_TIMEOUT_MS)) {
            state.ameStopUnsupported = true;
            throw new Error('Adobe Media Encoder output file disappeared before export finished. Check Adobe Media Encoder and try again.');
          }
        }
      } else if (state.renderMode === 'ame') {
        missingPolls++;
        if (missingPolls >= AME_MISSING_MAX_POLLS || (Date.now() - ameStartTime >= AME_MISSING_TIMEOUT_MS)) {
          state.ameStopUnsupported = true;
          throw new Error('Timed out waiting for Adobe Media Encoder output file. Check Adobe Media Encoder and try again.');
        }
      }

      if (sawOutputFile && (stalledPolls >= AME_STALL_MAX_POLLS || (Date.now() - lastProgressAt >= AME_STALL_TIMEOUT_MS))) {
        state.ameStopUnsupported = true;
        throw new Error('Adobe Media Encoder export stalled before finishing. Check Adobe Media Encoder and try again.');
      }

      if (state.renderMode === 'ame') {
        continue;
      }

      var statusRes = await Cep.getHostRenderStatus(state.renderJobId);
      if (!statusRes || !statusRes.ok) {
        throw new Error((statusRes && statusRes.error) || 'Failed checking Adobe Media Encoder progress.');
      }
      var st = statusRes.data || {};
      if (st.outputPath && String(st.outputPath).trim()) {
        state.tempPath = String(st.outputPath).trim();
      }
      if (st.status === 'complete') {
        if (typeof Cep.isFileUnlockedAsync === 'function') {
          var ready = await Cep.isFileUnlockedAsync(state.tempPath);
          if (!ready) {
            unlockWaitPolls++;
            if (unlockWaitPolls >= AME_UNLOCK_MAX_POLLS || (Date.now() - lastProgressAt >= AME_STALL_TIMEOUT_MS)) {
              state.ameStopUnsupported = true;
              throw new Error('Adobe Media Encoder output file stayed locked or read-only. Check Adobe Media Encoder, then try again.');
            }
            continue;
          }
        }
        return state.tempPath;
      }
      if (st.status === 'cancelled') {
        throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
      }
      if (st.status === 'error') {
        throw new Error(st.error || (state.renderMode === 'resolve' ? 'DaVinci Resolve reported a render error.' : 'Adobe Media Encoder reported an export error.'));
      }
      if (typeof st.percent === 'number' && Number.isFinite(st.percent)) {
        var metaMsg = st.fileSize > 0
          ? 'Encoding · ' + Format.formatBytes(st.fileSize) + ' written'
          : (state.renderMode === 'resolve' ? 'Rendering in DaVinci Resolve...' : 'Encoding...');
        showProgressUI('Rendering ' + (itemName || 'cut') + '...', Math.max(0, Math.min(100, Math.round(st.percent))), metaMsg, false, false);
      }
      if (st.fileSize > 0) {
        sawOutputFile = true;
        missingPolls = 0;
        if (st.fileSize !== lastSize) {
          lastSize = st.fileSize;
          stalledPolls = 0;
          lastProgressAt = Date.now();
        }
        el.uploadProgressMeta.textContent = 'Encoding · ' + Format.formatBytes(st.fileSize) + ' written';
      } else if (state.renderMode !== 'resolve' && typeof Cep.statFileAsync !== 'function' && !sawOutputFile) {
        missingPolls++;
        if (missingPolls >= AME_MISSING_MAX_POLLS || (Date.now() - ameStartTime >= AME_MISSING_TIMEOUT_MS)) {
          state.ameStopUnsupported = true;
          throw new Error('Timed out waiting for Adobe Media Encoder output file. Check Adobe Media Encoder and try again.');
        }
      }
    }

    throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
  }

  async function startUploadFlow() {
    if (activeTransfer) return;

    setUploadError('');
    el.uploadResultCard.hidden = true;

    var item = getSelectedHostItem();
    if (!currentHost || !currentHost.inCep || !currentHost.hasProject || !item) {
      setUploadError('Open a project and select a composition or sequence before rendering.');
      return;
    }

    var renderChoice = await promptRenderSettings();
    if (!renderChoice) {
      return;
    }
    if (
      typeof Cep.isMediaEncoderInstalledAsync === 'function' &&
      (currentHost.host === 'PPRO' || (currentHost.host === 'AEFT' && renderChoice.engine === 'ame'))
    ) {
      var ameInstalled = await Cep.isMediaEncoderInstalledAsync(currentHost.appPath || '');
      if (ameInstalled === false) {
        setUploadError(
          currentHost.host === 'PPRO'
            ? 'Adobe Media Encoder is not installed on this computer. Install it from Creative Cloud to render from Premiere Pro.'
            : (AME_MISSING_ERROR + (getHostRenderPrefs().hidePrompt ? ' Turn on "Ask before rendering" in Settings to switch back to After Effects (built-in).' : ''))
        );
        return;
      }
    }

    var rawTitle = el.uploadTitleInput.value.trim();
    var folderId = el.uploadFolderSelect.value || null;
    var client = makeClient();
    var renderedTempPath = null;
    var mySessionSeq = sessionSeq;
    var myTransfer = null;

    try {
      var workAreaOnly = Boolean(el.uploadWorkArea.checked && item.hasWorkRange);
      var hostTitle = rawTitle || item.name || 'Untitled Cut';
      var estDuration = workAreaOnly
        ? Math.max(0, Number(item.rangeEndSeconds || 0) - Number(item.rangeStartSeconds || 0))
        : Number(item.durationSeconds || 0);

      renderedTempPath = await renderFromHost(hostTitle, workAreaOnly, item.id, item.name, renderChoice.mode, renderChoice.engine);
      myTransfer = activeTransfer;
      if (mySessionSeq !== sessionSeq || (myTransfer && myTransfer.cancelled)) {
        await cleanupTempRenderIfSafe(
          renderedTempPath,
          Boolean(myTransfer && (myTransfer.ameStopUnsupported || myTransfer.renderMode === 'ame'))
        );
        return;
      }

      var fileInfo = Cep.statFile(renderedTempPath);
      if (!fileInfo) {
        throw new Error('Rendered video file could not be read from disk.');
      }

      var videoTrack = { '@type': 'Video' };
      if (item.width) videoTrack.Width = Number(item.width);
      if (item.height) videoTrack.Height = Number(item.height);
      if (item.frameRate) videoTrack.FrameRate = Number(item.frameRate);
      if (estDuration > 0) videoTrack.Duration = Number(estDuration);
      var originalMetadata = {
        filename: fileInfo.name,
        mimeType: Uploader && typeof Uploader.detectMimeType === 'function' ? Uploader.detectMimeType(fileInfo.name) : 'video/mp4',
        modifiedAt: new Date().toISOString(),
        tracks: Object.keys(videoTrack).length > 1 ? [videoTrack] : [],
      };

      var tusHandle = Uploader.startSignedTusUpload({
        api: client,
        cep: Cep,
        filePath: renderedTempPath,
        fileName: fileInfo.name,
        sizeBytes: fileInfo.sizeBytes,
        isTempFile: true,
        title: hostTitle,
        folderId: folderId,
        instantPlayback: Boolean(el.uploadInstantPlayback && el.uploadInstantPlayback.checked),
        allowDownload: Boolean(el.uploadAllowDownload && el.uploadAllowDownload.checked),
        estimatedDurationSeconds: estDuration,
        originalMetadata: originalMetadata,
        remainingBytes: quotaRemainingBytes,
        onPhase: function (phase, info) {
          if (mySessionSeq !== sessionSeq) return;
          var meta = info && info.sizeBytes ? Format.formatBytes(info.sizeBytes) : el.uploadProgressMeta.textContent;
          if (phase === 'signing') {
            showProgressUI('Signing upload...', null, meta, false, false);
          } else if (phase === 'uploading') {
            var currentVal = el.uploadProgressBar.hasAttribute('value') ? Number(el.uploadProgressBar.value || 0) : 0;
            showProgressUI('Uploading to CrewCut...', currentVal, meta, true, false);
          } else if (phase === 'paused') {
            var pausedVal = el.uploadProgressBar.hasAttribute('value') ? Number(el.uploadProgressBar.value || 0) : 0;
            showProgressUI('Upload paused', pausedVal, el.uploadProgressMeta.textContent || meta, true, true);
          } else if (phase === 'finalizing') {
            showProgressUI('Finalizing cut...', null, 'Preparing stream & review link...', false, false);
          }
        },
        onProgress: function (prog) {
          if (mySessionSeq !== sessionSeq) return;
          showProgressUI(
            'Uploading to CrewCut...',
            prog.percent,
            Format.formatBytes(prog.bytesUploaded) + ' / ' + Format.formatBytes(prog.bytesTotal),
            true,
            false
          );
        },
      });

      if (activeTransfer && mySessionSeq === sessionSeq) {
        activeTransfer.tusHandle = tusHandle;
      }

      var result = await tusHandle.promise;
      if (mySessionSeq !== sessionSeq) {
        return;
      }
      result.reviewUrl = migrateAppUrl(result.reviewUrl);
      lastUploadResult = result;
      hideProgressUI();
      el.resultCutTitle.textContent = result.title || 'Cut uploaded';
      el.resultReviewUrl.textContent = result.reviewUrl || '';
      el.uploadResultCard.hidden = false;
      announce('Upload complete. Review link ready for ' + (result.title || 'cut'));

      recentVideos.unshift({
        id: result.videoId,
        title: result.title,
        duration_s: estDuration || 0,
        size_bytes: result.sizeBytes,
        status: 'processing',
        created_at: new Date().toISOString(),
        folder_id: folderId,
        reviewToken: result.reviewToken,
        reviewUrl: result.reviewUrl,
      });
      selectedCutId = result.videoId;
      renderCutSelector(recentVideos);

      try {
        var freshCtx = await client.getContext();
        if (mySessionSeq !== sessionSeq) return;
        hasMoreVideos = Boolean(freshCtx.hasMoreVideos);
        nextVideosOffset = typeof freshCtx.nextOffset === 'number' ? freshCtx.nextOffset : null;
        renderStorage(selectStorageSource(freshCtx));
        renderFolders(freshCtx.folders);
        renderCutSelector(freshCtx.recentVideos || recentVideos);
        refreshEncodingProgress();
      } catch (_) {}
    } catch (err) {
      var transferRef = myTransfer || activeTransfer;
      var isAmeProtected = Boolean(transferRef && (transferRef.ameStopUnsupported || transferRef.renderMode === 'ame'));
      var tempToDelete = renderedTempPath || (transferRef && transferRef.tempPath);
      if (tempToDelete) {
        await cleanupTempRenderIfSafe(tempToDelete, isAmeProtected);
      }
      if (mySessionSeq !== sessionSeq) return;
      hideProgressUI();
      if (!err || err.code !== 'CANCELLED') {
        setUploadError((err && err.message) || 'Upload failed.');
      } else if (!isAmeProtected) {
        announce('Upload cancelled.');
      }
    } finally {
      if (mySessionSeq === sessionSeq) {
        activeTransfer = null;
        updateUploadReadyState();
      }
    }
  }

  async function resolveReviewUrlForCut(cut) {
    if (!cut) return null;
    if (cut.reviewLinkStatus === 'disabled') {
      throw new Error('This review link is disabled. Re-enable it on the CrewCut web app.');
    }
    if (cut.reviewLinkStatus === 'expired') {
      throw new Error('This review link has expired.');
    }
    if (cut.reviewUrl) return migrateAppUrl(cut.reviewUrl);
    var res = await makeClient().getOrCreateReviewLink(cut.id);
    cut.reviewLinkStatus = res.reviewLinkStatus || 'active';
    cut.reviewUrl = migrateAppUrl(res.reviewUrl);
    cut.reviewToken = res.reviewToken;
    return cut.reviewUrl;
  }

  async function connectAndLoadContext(candidateConfig) {
    var mySessionSeq = sessionSeq;
    candidateConfig.appOrigin = appOrigin(candidateConfig.appOrigin);
    var client = Api.createApiClient({
      apiBaseUrl: candidateConfig.apiBaseUrl,
      apiKey: candidateConfig.apiKey,
    });

    var data = await client.getContext();
    if (mySessionSeq !== sessionSeq) return;
    config = Cep.saveConfig(candidateConfig);
    hasMoreVideos = Boolean(data.hasMoreVideos);
    nextVideosOffset = typeof data.nextOffset === 'number' ? data.nextOffset : null;

    var workspace = data.workspace || null;
    var planSource = (workspace && workspace.plan) || (data.user && data.user.plan);
    var storageSource = selectStorageSource(data);

    renderUserIdentity(data.user, workspace);
    el.userPlanBadge.textContent = Format.formatPlanName(planSource);
    renderStorage(storageSource);
    renderFolders(data.folders);
    renderCutSelector(data.recentVideos);
    showView('workspace');
    await refreshHostInfo();
    if (mySessionSeq !== sessionSeq) return;
    if (selectedCutId) {
      await loadCommentsForSelectedCut();
      if (mySessionSeq !== sessionSeq) return;
    }
    refreshEncodingProgress();
  }

  function selectTab(targetTab) {
    var tabs = [el.tabUpload, el.tabFeedback];
    var panels = [el.panelUpload, el.panelFeedback];

    tabs.forEach(function (tab, idx) {
      var selected = tab === targetTab;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.setAttribute('tabindex', selected ? '0' : '-1');
      panels[idx].hidden = !selected;
    });

    if (targetTab === el.tabFeedback && selectedCutId && currentComments.length === 0) {
      loadCommentsForSelectedCut();
    }
  }

  function bindTabs() {
    var tabs = [el.tabUpload, el.tabFeedback];
    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () { selectTab(tab); });
      tab.addEventListener('keydown', function (e) {
        var nextIdx = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx !== null) {
          e.preventDefault();
          tabs[nextIdx].focus();
          selectTab(tabs[nextIdx]);
        }
      });
    });
  }

  function bindEvents() {
    el.btnToggleKey.addEventListener('click', function () {
      var show = el.apiKeyInput.type === 'password';
      el.apiKeyInput.type = show ? 'text' : 'password';
      el.btnToggleKey.setAttribute('aria-pressed', String(show));
      el.btnToggleKey.setAttribute('aria-label', show ? 'Hide API key' : 'Show API key');
    });

    el.apiKeyInput.addEventListener('blur', function () {
      if (el.apiKeyInput.value.trim().length > 0) {
        keyTouched = true;
        setKeyFieldValidity(true);
      }
    });

    el.apiKeyInput.addEventListener('input', function () {
      setAuthServerError('');
      if (keyTouched) {
        setKeyFieldValidity(true);
      }
    });

    el.authForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      keyTouched = true;
      setAuthServerError('');

      if (!setKeyFieldValidity(true)) {
        el.apiKeyInput.focus();
        return;
      }

      var nextConfig = null;

      el.btnLinkAccount.disabled = true;
      el.btnLinkAccount.textContent = 'Linking...';
      setActivityStatus('Linking workspace...');

      try {
        nextConfig = {
          apiKey: el.apiKeyInput.value.trim(),
          apiBaseUrl: Format.normalizeBaseUrl(config.apiBaseUrl, Api.DEFAULT_API_BASE_URL),
          appOrigin: appOrigin(config.appOrigin),
          betaNoticeSeen: config.betaNoticeSeen,
        };
        await connectAndLoadContext(nextConfig);
      } catch (err) {
        if (err instanceof Api.CrewCutApiError && err.code === 'PLAN_RESTRICTED' && nextConfig) {
          config = Cep.saveConfig(nextConfig);
          el.restrictedPlanBadge.textContent = Format.formatPlanName(err.planId);
          showView('restricted');
        } else {
          setAuthServerError((err && err.message) || 'Could not link your CrewCut workspace.');
        }
      } finally {
        el.btnLinkAccount.disabled = false;
        el.btnLinkAccount.textContent = 'Link Workspace';
        setActivityStatus('');
      }
    });

    el.btnOpenKeysPage.addEventListener('click', function () {
      setAuthServerError('');
      try {
        var origin = appOrigin(config.appOrigin);
        Cep.openExternalUrl(origin + '/workspace#integrations');
      } catch (err) {
        setAuthServerError((err && err.message) || 'Could not open Workspace Settings.');
      }
    });

    el.btnComparePlans.addEventListener('click', function () {
      Cep.openExternalUrl(config.appOrigin + '/billing/pricing');
    });

    function handleUnlink() {
      sessionSeq++;
      commentsRequestSeq++;
      projectFilesRequestSeq++;
      if (activeTransfer) {
        var transferToCancel = activeTransfer;
        transferToCancel.cancelled = true;
        if (transferToCancel.tusHandle && typeof transferToCancel.tusHandle.cancel === 'function') {
          Promise.resolve(transferToCancel.tusHandle.cancel()).catch(function () {});
        } else if (transferToCancel.renderJobId && transferToCancel.renderMode !== 'ame' && typeof Cep.cancelHostRender === 'function') {
          Promise.resolve(Cep.cancelHostRender(transferToCancel.renderJobId)).catch(function () {});
        }
        activeTransfer = null;
        hideProgressUI();
      }
      stopActiveAudio();
      config = Cep.saveConfig(Object.assign({}, config, { apiKey: '' }));
      recentVideos = [];
      hasMoreVideos = false;
      nextVideosOffset = null;
      foldersList = [];
      selectedCutId = '';
      currentComments = [];
      encodingProgressMap = {};
      lastUploadResult = null;
      syncedCommentIds.clear();
      lastSyncedContextKey = '';
      quotaRemainingBytes = Infinity;
      if (el.uploadResultCard) el.uploadResultCard.hidden = true;
      if (el.resultCutTitle) el.resultCutTitle.textContent = 'Cut uploaded';
      if (el.resultReviewUrl) el.resultReviewUrl.textContent = '';
      if (el.btnLoadMoreCuts) el.btnLoadMoreCuts.hidden = true;
      if (el.feedbackDeleteConfirm) el.feedbackDeleteConfirm.hidden = true;
      if (el.btnFeedbackDelete) el.btnFeedbackDelete.setAttribute('aria-expanded', 'false');
      if (el.syncStatusLine) {
        el.syncStatusLine.hidden = true;
        el.syncStatusLine.textContent = '';
      }
      setUploadError('');
      setFeedbackError('');
      setProjectFilesError('');
      renderFolders([]);
      renderCutSelector([]);
      el.apiKeyInput.value = '';
      keyTouched = false;
      setKeyFieldValidity(false);
      setAuthServerError('');
      showView('auth');
      el.apiKeyInput.focus();
    }

    el.btnSwitchKey.addEventListener('click', handleUnlink);
    el.btnUnlink.addEventListener('click', handleUnlink);

    el.btnRefreshAll.addEventListener('click', async function () {
      if (!config.apiKey) {
        await refreshHostInfo();
        return;
      }
      el.btnRefreshAll.disabled = true;
      try {
        await connectAndLoadContext(config);
        announce('Workspace refreshed');
      } catch (err) {
        if (err instanceof Api.CrewCutApiError && err.code === 'PLAN_RESTRICTED') {
          el.restrictedPlanBadge.textContent = Format.formatPlanName(err.planId);
          showView('restricted');
        } else if (err instanceof Api.CrewCutApiError && err.code === 'UNAUTHORIZED') {
          setAuthServerError(err.message);
          showView('auth');
        } else {
          announce((err && err.message) || 'Refresh failed');
        }
      } finally {
        el.btnRefreshAll.disabled = false;
      }
    });

    el.btnRefreshHost.addEventListener('click', function () {
      refreshHostInfo();
    });

    el.hostItemSelect.addEventListener('change', function () {
      selectedHostItemId = el.hostItemSelect.value;
      titleEditedManually = false;
      applySelectedHostItem(getSelectedHostItem(), true);
    });

    el.uploadTitleInput.addEventListener('input', function () {
      titleEditedManually = el.uploadTitleInput.value.trim().length > 0;
    });

    el.btnStartUpload.addEventListener('click', startUploadFlow);

    el.btnUploadPause.addEventListener('click', function () {
      if (!activeTransfer || !activeTransfer.tusHandle) return;
      if (activeTransfer.tusHandle.isPaused()) {
        activeTransfer.tusHandle.resume();
      } else {
        activeTransfer.tusHandle.pause();
      }
    });

    el.btnUploadCancel.addEventListener('click', async function () {
      if (!activeTransfer) return;
      var transfer = activeTransfer;
      transfer.cancelled = true;
      var ameStopUnsupported = false;
      var ameCancelMessage = '';
      if (transfer.renderJobId && !transfer.tusHandle) {
        if (transfer.renderMode === 'ame') {
          ameStopUnsupported = true;
          transfer.ameStopUnsupported = true;
          ameCancelMessage = 'Stopped waiting. If Adobe Media Encoder is still encoding, cancel the job inside Adobe Media Encoder.';
          setUploadError(ameCancelMessage);
        } else {
          var cancelRes = await Cep.cancelHostRender(transfer.renderJobId);
          var cancelData = cancelRes && cancelRes.data ? cancelRes.data : null;
          if (
            (cancelData && cancelData.ameStopSupported === false) ||
            (currentHost && currentHost.host === 'PPRO')
          ) {
            ameStopUnsupported = true;
            transfer.ameStopUnsupported = true;
            ameCancelMessage = (cancelData && cancelData.message) ||
              'Stopped waiting. Cancel the active job inside Adobe Media Encoder to stop encoding.';
            setUploadError(ameCancelMessage);
          }
        }
      }
      if (transfer.tusHandle) {
        await transfer.tusHandle.cancel();
      }
      if (transfer.tempPath && !transfer.tusHandle) {
        var protectAme = ameStopUnsupported || transfer.ameStopUnsupported;
        var deleted = await cleanupTempRenderIfSafe(transfer.tempPath, protectAme);
        if (protectAme && !deleted && typeof Cep.statFileAsync === 'function') {
          var stillThere = await Cep.statFileAsync(transfer.tempPath);
          if (stillThere && stillThere.exists) {
            setUploadError(ameCancelMessage + ' Temp file is still in use and was not deleted.');
          }
        }
      }
    });

    el.btnResultCopy.addEventListener('click', async function () {
      if (!lastUploadResult || !lastUploadResult.reviewUrl) return;
      var ok = await Cep.copyText(lastUploadResult.reviewUrl);
      el.btnResultCopy.textContent = ok ? 'Copied' : 'Copy Failed';
      setTimeout(function () { el.btnResultCopy.textContent = 'Copy Link'; }, 1800);
    });

    el.btnResultOpen.addEventListener('click', function () {
      if (lastUploadResult && lastUploadResult.reviewUrl) {
        Cep.openExternalUrl(lastUploadResult.reviewUrl);
      }
    });

    el.btnResultFeedback.addEventListener('click', async function () {
      if (lastUploadResult && lastUploadResult.videoId) {
        selectedCutId = lastUploadResult.videoId;
        el.feedbackCutSelect.value = selectedCutId;
      }
      selectTab(el.tabFeedback);
      await loadCommentsForSelectedCut();
    });

    el.feedbackCutSelect.addEventListener('change', function () {
      selectedCutId = el.feedbackCutSelect.value;
      if (el.feedbackDeleteConfirm) el.feedbackDeleteConfirm.hidden = true;
      if (el.btnFeedbackDelete) el.btnFeedbackDelete.setAttribute('aria-expanded', 'false');
      loadCommentsForSelectedCut();
    });

    if (el.btnLoadMoreCuts) {
      el.btnLoadMoreCuts.addEventListener('click', async function () {
        if (!hasMoreVideos || nextVideosOffset === null) return;
        el.btnLoadMoreCuts.disabled = true;
        try {
          var page = await makeClient().getContext({ limit: 50, offset: nextVideosOffset });
          var existingIds = {};
          recentVideos.forEach(function (v) { existingIds[v.id] = true; });
          (page.recentVideos || []).forEach(function (v) {
            if (!existingIds[v.id]) recentVideos.push(v);
          });
          hasMoreVideos = Boolean(page.hasMoreVideos);
          nextVideosOffset = typeof page.nextOffset === 'number' ? page.nextOffset : null;
          renderCutSelector(recentVideos);
          refreshEncodingProgress();
        } catch (err) {
          setFeedbackError((err && err.message) || 'Could not load more cuts.');
        } finally {
          el.btnLoadMoreCuts.disabled = false;
        }
      });
    }

    if (el.btnFeedbackDelete && el.feedbackDeleteConfirm) {
      el.btnFeedbackDelete.addEventListener('click', function () {
        if (!getSelectedCut()) return;
        el.feedbackDeleteConfirm.hidden = false;
        el.btnFeedbackDelete.setAttribute('aria-expanded', 'true');
        announce('Delete this cut permanently? Choose Confirm to delete or Cancel.');
        if (el.btnFeedbackDeleteCancel && typeof el.btnFeedbackDeleteCancel.focus === 'function') {
          el.btnFeedbackDeleteCancel.focus();
        }
      });
      if (el.btnFeedbackDeleteCancel) {
        el.btnFeedbackDeleteCancel.addEventListener('click', function () {
          el.feedbackDeleteConfirm.hidden = true;
          el.btnFeedbackDelete.setAttribute('aria-expanded', 'false');
          if (typeof el.btnFeedbackDelete.focus === 'function') el.btnFeedbackDelete.focus();
        });
      }
      if (el.btnFeedbackDeleteConfirm) {
        el.btnFeedbackDeleteConfirm.addEventListener('click', async function () {
          var cut = getSelectedCut();
          if (!cut) return;
          el.btnFeedbackDeleteConfirm.disabled = true;
          setFeedbackError('');
          try {
            var delRes = await makeClient().deleteVideo(cut.id);
            if (delRes && delRes.success === false) {
              throw new Error(delRes.message || 'You do not have permission to delete this cut, or it could not be deleted.');
            }
            el.feedbackDeleteConfirm.hidden = true;
            el.btnFeedbackDelete.setAttribute('aria-expanded', 'false');
            recentVideos = recentVideos.filter(function (v) { return v.id !== cut.id; });
            if (typeof nextVideosOffset === 'number' && nextVideosOffset > 0) {
              nextVideosOffset = Math.max(0, nextVideosOffset - 1);
            }
            selectedCutId = recentVideos.length ? recentVideos[0].id : '';
            renderCutSelector(recentVideos);
            await loadCommentsForSelectedCut();
            try {
              var refreshed = await makeClient().getContext();
              renderStorage(selectStorageSource(refreshed));
            } catch (_) {}
          } catch (err) {
            setFeedbackError(formatClientError(err, 'Could not delete cut.'));
          } finally {
            el.btnFeedbackDeleteConfirm.disabled = false;
          }
        });
      }
    }

    if (el.uploadFolderSelect) {
      el.uploadFolderSelect.addEventListener('change', loadProjectFilesForSelectedFolder);
    }
    if (el.btnRefreshFiles) {
      el.btnRefreshFiles.addEventListener('click', loadProjectFilesForSelectedFolder);
    }
    if (el.btnUploadProjectFile) {
      el.btnUploadProjectFile.addEventListener('click', async function () {
        setProjectFilesError('');
        var folderId = el.uploadFolderSelect.value || '';
        var projectId = resolveRootProjectId(folderId);
        if (!projectId) {
          setProjectFilesError('Select a CrewCut folder first.');
          return;
        }
        var picked = Cep.pickFileDialog && Cep.pickFileDialog('Select companion project file');
        if (!picked) return;
        if (!Number.isFinite(Number(picked.sizeBytes)) || Number(picked.sizeBytes) <= 0) {
          setProjectFilesError('The selected file is empty.');
          return;
        }
        if (Number.isFinite(quotaRemainingBytes) && picked.sizeBytes > quotaRemainingBytes) {
          setProjectFilesError('File exceeds remaining storage quota.');
          return;
        }
        el.btnUploadProjectFile.disabled = true;
        el.btnUploadProjectFile.textContent = 'Uploading...';
        try {
          var client = makeClient();
          var signed = await client.signProjectFileUpload({
            projectId: projectId,
            folderId: folderId && folderId !== projectId ? folderId : null,
            filename: picked.name,
            sizeBytes: picked.sizeBytes,
            contentType: 'application/octet-stream',
          });
          var isDirect = signed && signed.mode === 'direct';
          await Cep.uploadFileStream({
            url: signed.uploadUrl,
            method: signed.method || (isDirect ? 'PUT' : 'POST'),
            apiKey: isDirect ? '' : config.apiKey,
            contentType: signed.contentType || 'application/octet-stream',
            filePath: picked.path,
            sizeBytes: picked.sizeBytes,
          });
          if (isDirect) {
            await client.completeProjectFileUpload(signed.uploadToken);
          }
          await loadProjectFilesForSelectedFolder();
          try {
            var refreshed = await client.getContext();
            renderStorage(selectStorageSource(refreshed));
          } catch (_) {}
        } catch (err) {
          var isTimeout = err && (err.code === 'UPLOAD_TIMEOUT' || err.code === 'ETIMEDOUT' || /timed?\s*out/i.test(String(err.message || '')));
          setProjectFilesError(
            isTimeout
              ? 'Companion file upload timed out. Check your connection and try again.'
              : formatClientError(err, 'Project file upload failed.')
          );
        } finally {
          el.btnUploadProjectFile.disabled = !resolveRootProjectId(el.uploadFolderSelect.value);
          el.btnUploadProjectFile.textContent = 'Upload file';
        }
      });
    }

    el.btnRefreshComments.addEventListener('click', loadCommentsForSelectedCut);

    el.btnFeedbackCopy.addEventListener('click', async function () {
      var cut = getSelectedCut();
      if (!cut) return;
      el.btnFeedbackCopy.disabled = true;
      try {
        var url = await resolveReviewUrlForCut(cut);
        var ok = await Cep.copyText(url);
        el.btnFeedbackCopy.textContent = ok ? 'Copied' : 'Failed';
        announce(ok ? ('Copied review link for ' + cut.title) : 'Could not copy review link');
        setTimeout(function () { el.btnFeedbackCopy.textContent = 'Copy Link'; }, 1800);
      } catch (err) {
        setFeedbackError((err && err.message) || 'Could not copy review link.');
      } finally {
        updateFeedbackControls();
      }
    });

    el.btnFeedbackOpen.addEventListener('click', async function () {
      var cut = getSelectedCut();
      if (!cut) return;
      el.btnFeedbackOpen.disabled = true;
      try {
        var url = await resolveReviewUrlForCut(cut);
        if (url) Cep.openExternalUrl(url);
      } catch (err) {
        setFeedbackError((err && err.message) || 'Could not open review link.');
      } finally {
        updateFeedbackControls();
      }
    });

    el.btnSyncMarkers.addEventListener('click', async function () {
      if (currentComments.length === 0) return;
      setFeedbackError('');
      el.btnSyncMarkers.disabled = true;
      el.btnSyncMarkers.textContent = 'Syncing...';
      setActivityStatus('Syncing markers...');

      try {
        var activeItem = getSelectedHostItem();
        var res = await Cep.syncMarkers(currentComments, activeItem ? activeItem.id : '');
        if (!res || !res.ok) {
          setFeedbackError((res && res.error) || 'Failed to sync markers.');
          return;
        }
        var data = res.data || {};
        var added = Number(data.added || 0);
        var skipped = Number(data.skipped || 0);
        var skippedGeneral = Number(data.skippedGeneral || 0);
        if (Array.isArray(data.syncedIds)) {
          data.syncedIds.forEach(function (id) {
            if (id !== null && id !== undefined && String(id) !== '') {
              syncedCommentIds.add(String(id));
            }
          });
        } else if (added > 0 || skipped > 0) {
          currentComments.forEach(function (c) {
            if (c && c.id && isValidSyncTimecode(c.timecodeSeconds)) {
              syncedCommentIds.add(String(c.id));
            }
          });
        }
        var summary;
        if (added > 0) {
          summary = 'Added ' + added + (added === 1 ? ' marker' : ' markers') + (skipped > 0 ? ' (' + skipped + ' already synced)' : '');
        } else if (skipped > 0) {
          summary = 'All ' + skipped + (skipped === 1 ? ' timestamped marker' : ' timestamped markers') + ' already synced';
        } else {
          summary = 'No markers were synced';
        }
        if (skippedGeneral > 0) {
          summary += ' · ' + skippedGeneral + ' general skipped';
        }
        el.syncStatusLine.textContent = summary;
        el.syncStatusLine.hidden = false;
        announce(summary);
        renderComments(currentComments);
      } finally {
        el.btnSyncMarkers.textContent = 'Sync Markers';
        setActivityStatus('');
        updateFeedbackControls();
      }
    });

    if (el.btnVersionInfo && el.statusDetails) {
      el.btnVersionInfo.addEventListener('click', function () {
        var nextHidden = !el.statusDetails.hidden;
        el.statusDetails.hidden = nextHidden;
        el.btnVersionInfo.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
        renderVersionBar();
      });
    }

    if (el.btnSettings && el.settingsPanel) {
      var closeSettings = function (restoreFocus) {
        el.settingsPanel.hidden = true;
        el.btnSettings.setAttribute('aria-expanded', 'false');
        if (restoreFocus) el.btnSettings.focus();
      };

      el.btnSettings.addEventListener('click', function () {
        var isOpening = el.settingsPanel.hidden;
        el.settingsPanel.hidden = !isOpening;
        el.btnSettings.setAttribute('aria-expanded', isOpening ? 'true' : 'false');
      });
      el.settingsPanel.addEventListener('click', function (event) {
        event.stopPropagation();
      });
      document.addEventListener('pointerdown', function (event) {
        if (el.settingsPanel && !el.settingsPanel.hidden && !el.settingsRoot.contains(event.target)) {
          closeSettings(false);
        }
      });
      document.addEventListener('focusin', function (event) {
        if (el.settingsPanel && !el.settingsPanel.hidden && !el.settingsRoot.contains(event.target)) {
          closeSettings(false);
        }
      });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !el.settingsPanel.hidden) {
          event.preventDefault();
          closeSettings(true);
        }
      });
      if (el.btnFeedbackForm) {
        el.btnFeedbackForm.addEventListener('click', function () {
          closeSettings(false);
          Cep.openExternalUrl(FEEDBACK_FORM_URL);
        });
      }
      if (el.settingsShowRenderPrompt) {
        el.settingsShowRenderPrompt.checked = !getHostRenderPrefs().hidePrompt;
        el.settingsShowRenderPrompt.addEventListener('change', function () {
          var prefs = getHostRenderPrefs();
          persistRenderPrefs(prefs.mode, !el.settingsShowRenderPrompt.checked, prefs.engine);
        });
      }
    }

    if (el.renderDontShowAgain) {
      el.renderDontShowAgain.addEventListener('change', updateRenderDontShowHint);
    }
    if (el.renderEngineAe) {
      el.renderEngineAe.addEventListener('change', function () {
        if (el.renderEngineAe.checked) setRenderEngineError('');
      });
    }
    if (el.renderEngineAme) {
      el.renderEngineAme.addEventListener('change', function () {
        if (el.renderEngineAme.checked) setRenderEngineError('');
      });
    }

    if (el.betaNotice) {
      el.betaNotice.addEventListener('close', function () {
        config.betaNoticeSeen = true;
        try {
          root.localStorage.setItem(BETA_NOTICE_STORAGE_KEY, 'true');
        } catch (_) {}
        try {
          config = Cep.saveConfig(Object.assign({}, config, { betaNoticeSeen: true }));
        } catch (_) {}
      });
    }

    if (el.runtimeStatus) {
      el.runtimeStatus.addEventListener('click', function () {
        if (!activeStatusText && updaterStatus.state === 'updated' && root.location && typeof root.location.reload === 'function') {
          root.location.reload();
        }
      });
    }
  }

  function bindSpotlightEffect() {
    var rafId = 0;
    var pendingEvent = null;
    document.addEventListener('pointermove', function (e) {
      pendingEvent = e;
      if (rafId) return;
      rafId = (root.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); })(function () {
        rafId = 0;
        var ev = pendingEvent;
        pendingEvent = null;
        if (!ev || !ev.target || typeof ev.target.closest !== 'function') return;
        var card = ev.target.closest('.surface-card, .comment-card, .recessed-box');
        if (!card) return;
        var rect = card.getBoundingClientRect();
        card.style.setProperty('--mouse-x', (ev.clientX - rect.left) + 'px');
        card.style.setProperty('--mouse-y', (ev.clientY - rect.top) + 'px');
      });
    }, { passive: true });
  }

  function initClickSparks() {
    document.addEventListener('click', function (e) {
      if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var btn = e.target && typeof e.target.closest === 'function' && e.target.closest('button, .btn, .timecode-btn, .tab-btn');
      if (!btn || btn.disabled) return;

      var box = document.createElement('div');
      box.className = 'cc-spark-container';
      box.style.left = e.clientX + 'px';
      box.style.top = e.clientY + 'px';

      for (var i = 0; i < 8; i++) {
        var p = document.createElement('span');
        p.className = 'cc-spark-particle';
        var rad = (i / 8) * 2 * Math.PI;
        var dist = 14 + Math.random() * 12;
        p.style.setProperty('--tx', Math.cos(rad) * dist + 'px');
        p.style.setProperty('--ty', Math.sin(rad) * dist + 'px');
        box.appendChild(p);
      }

      document.body.appendChild(box);
      setTimeout(function () {
        if (box.parentNode) box.parentNode.removeChild(box);
      }, 420);
    });
  }

  // Keep existing OTA installs (which only pull app.js/styles.css) aligned with current UI copy and controls.
  function applyOtaUiPatches() {
    var shell = document.querySelector && document.querySelector('.panel-shell');
    var topbar = shell && shell.querySelector('.topbar');
    var topbarActions = topbar && topbar.querySelector('.topbar-actions');
    if (topbar && !topbarActions) {
      topbarActions = document.createElement('div');
      topbarActions.className = 'topbar-actions';
      var headerActions = topbar.querySelector('.header-actions');
      if (headerActions) {
        topbar.insertBefore(topbarActions, headerActions);
        topbarActions.appendChild(headerActions);
      } else {
        topbar.appendChild(topbarActions);
      }
    }

    if (!el.btnSettings && topbarActions) {
      var settingsRoot = document.createElement('div');
      settingsRoot.id = 'plugin-settings';
      settingsRoot.className = 'plugin-settings';
      var settingsButton = document.createElement('button');
      settingsButton.type = 'button';
      settingsButton.id = 'btn-settings';
      settingsButton.className = 'icon-btn';
      settingsButton.setAttribute('aria-label', 'Settings');
      settingsButton.setAttribute('aria-expanded', 'false');
      settingsButton.setAttribute('aria-controls', 'settings-panel');
      settingsButton.title = 'Settings';
      settingsButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.09a2 2 0 0 1 1 1.73v.5a2 2 0 0 1-1 1.73l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.73l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';

      var settingsPanel = document.createElement('section');
      settingsPanel.id = 'settings-panel';
      settingsPanel.className = 'settings-panel';
      settingsPanel.setAttribute('aria-labelledby', 'settings-heading');
      settingsPanel.hidden = true;
      var settingsHeading = document.createElement('h2');
      settingsHeading.id = 'settings-heading';
      settingsHeading.className = 'settings-heading';
      settingsHeading.textContent = 'Settings';
      var feedbackButton = document.createElement('button');
      feedbackButton.type = 'button';
      feedbackButton.id = 'btn-feedback-form';
      feedbackButton.className = 'settings-action';
      feedbackButton.textContent = 'Give feedback';
      var promptToggleWrap = document.createElement('label');
      promptToggleWrap.className = 'checkbox-label settings-toggle-row';
      var promptToggleInput = document.createElement('input');
      promptToggleInput.type = 'checkbox';
      promptToggleInput.id = 'settings-show-render-prompt';
      promptToggleInput.className = 'checkbox-input';
      promptToggleInput.checked = !getHostRenderPrefs().hidePrompt;
      var promptToggleText = document.createElement('span');
      promptToggleText.className = 'checkbox-text';
      promptToggleText.textContent = 'Ask before rendering';
      promptToggleWrap.append(promptToggleInput, promptToggleText);
      var versionLine = document.createElement('p');
      versionLine.className = 'settings-version muted-copy';
      versionLine.appendChild(document.createTextNode('Version '));
      var versionValue = document.createElement('span');
      versionValue.id = 'settings-version';
      versionValue.className = 'mono tabular-nums';
      versionValue.textContent = APP_VERSION;
      versionLine.appendChild(versionValue);

      settingsPanel.append(settingsHeading, feedbackButton, promptToggleWrap, versionLine);
      settingsRoot.append(settingsButton, settingsPanel);
      topbarActions.appendChild(settingsRoot);
      el.settingsRoot = settingsRoot;
      el.btnSettings = settingsButton;
      el.settingsPanel = settingsPanel;
      el.btnFeedbackForm = feedbackButton;
      el.settingsShowRenderPrompt = promptToggleInput;
      el.settingsVersion = versionValue;
    }

    if (!el.betaNotice && shell) {
      var betaDialog = document.createElement('dialog');
      betaDialog.id = 'beta-notice';
      betaDialog.className = 'beta-notice';
      betaDialog.setAttribute('aria-labelledby', 'beta-notice-title');
      betaDialog.setAttribute('aria-describedby', 'beta-notice-copy');
      var betaHeading = document.createElement('h1');
      betaHeading.id = 'beta-notice-title';
      betaHeading.className = 'beta-notice-title';
      betaHeading.textContent = 'CrewCut is in beta';
      var betaCopy = document.createElement('p');
      betaCopy.id = 'beta-notice-copy';
      betaCopy.className = 'muted-copy beta-notice-copy';
      betaCopy.textContent = 'The Adobe Premiere Pro and After Effects plugin is in beta. You may run into bugs or rough edges while we improve it. Use Settings → Give feedback to report issues.';
      var betaForm = document.createElement('form');
      betaForm.method = 'dialog';
      betaForm.className = 'beta-notice-actions';
      var betaContinue = document.createElement('button');
      betaContinue.type = 'submit';
      betaContinue.value = 'continue';
      betaContinue.className = 'btn btn-primary';
      betaContinue.autofocus = true;
      betaContinue.textContent = 'Continue';
      betaForm.appendChild(betaContinue);
      betaDialog.append(betaHeading, betaCopy, betaForm);
      document.body.appendChild(betaDialog);
      el.betaNotice = betaDialog;
    }

    var authHeading = document.getElementById('auth-heading');
    if (authHeading && /CrewCut account/i.test(authHeading.textContent || '')) {
      authHeading.textContent = 'Link your CrewCut workspace';
    }
    var authCopy = document.getElementById('auth-card-copy') || (document.querySelector && document.querySelector('#view-auth .muted-copy'));
    if (authCopy && /Account Settings/i.test(authCopy.textContent || '')) {
      authCopy.textContent = 'Generate a workspace API key in Workspace Settings, then paste it here to connect your edit suite.';
    }
    if (el.btnLinkAccount && /^Link Account$/i.test((el.btnLinkAccount.textContent || '').trim())) {
      el.btnLinkAccount.textContent = 'Link Workspace';
    }
    var apiHint = document.getElementById('api-key-hint');
    if (apiHint && /Plus or Studio/i.test(apiHint.textContent || '')) {
      apiHint.textContent = 'Starts with ';
      var code = document.createElement('code');
      code.className = 'mono';
      code.textContent = 'cc_live_';
      apiHint.appendChild(code);
      apiHint.appendChild(document.createTextNode(' · Paid workspace plan (Starter, Plus, or Studio)'));
    }
    var restrictedHeading = document.getElementById('restricted-heading');
    if (restrictedHeading && /Plus or Studio/i.test(restrictedHeading.textContent || '')) {
      restrictedHeading.textContent = 'Paid plan required';
    }
    var hostEnvForCopy = Cep.getHostEnvironment ? Cep.getHostEnvironment() : null;
    var isResolveHost = Boolean(hostEnvForCopy && hostEnvForCopy.host === 'RESOLVE');
    var pluginHostPhrase = isResolveHost ? 'DaVinci Resolve Studio' : 'Adobe Premiere Pro and After Effects';

    var betaCopyNode = document.getElementById('beta-notice-copy');
    if (betaCopyNode && isResolveHost) {
      betaCopyNode.textContent = 'The DaVinci Resolve Studio plugin is in beta. You may run into bugs or rough edges while we improve it. Use Settings → Give feedback to report issues.';
    }

    var restrictedCopy = document.getElementById('restricted-copy');
    if (restrictedCopy && (isResolveHost || /Plus \(75 GB\) and Studio/i.test(restrictedCopy.textContent || ''))) {
      restrictedCopy.textContent = 'The ' + pluginHostPhrase + ' plugin is included on Starter (25 GB), Plus (75 GB), and Studio (150 GB) workspace plans.';
    }
    if (el.btnComparePlans && /Plus & Studio/i.test(el.btnComparePlans.textContent || '')) {
      el.btnComparePlans.textContent = 'Compare plans';
    }
    var uploadSectionTitle = document.querySelector && document.querySelector('#panel-upload .section-title');
    if (uploadSectionTitle && isResolveHost) {
      uploadSectionTitle.textContent = 'Timeline';
    }
    if (el.btnStartUpload && isResolveHost) {
      el.btnStartUpload.textContent = 'Render & Upload Timeline';
    }

    var legacyKeyMask = document.getElementById('user-key-mask');
    if (legacyKeyMask && legacyKeyMask.parentNode) {
      legacyKeyMask.parentNode.removeChild(legacyKeyMask);
    }

    if (el.userEmail && (!el.userAvatar || !el.userVerifiedBadge)) {
      var meta = el.userEmail.parentNode;
      if (meta && meta.classList && meta.classList.contains('identity-meta')) {
        if (!el.userAvatar) {
          var avatar = document.createElement('div');
          avatar.id = 'user-avatar';
          avatar.className = 'user-avatar';
          avatar.setAttribute('aria-hidden', 'true');
          avatar.textContent = 'C';
          meta.insertBefore(avatar, el.userEmail);
          el.userAvatar = avatar;
        }
        if (!el.userVerifiedBadge) {
          var nameRow = document.createElement('div');
          nameRow.className = 'user-name-row';
          meta.insertBefore(nameRow, el.userEmail);
          nameRow.appendChild(el.userEmail);
          var badge = createVerifiedBadgeElement();
          nameRow.appendChild(badge);
          el.userVerifiedBadge = badge;
        }
      }
    }

    if (el.userEmail && !el.workspaceName && el.userEmail.parentNode) {
      var nameRowNode = el.userEmail.parentNode;
      var wsEl = document.createElement('div');
      wsEl.id = 'workspace-name';
      wsEl.className = 'workspace-meta';
      wsEl.hidden = true;
      if (nameRowNode.classList && nameRowNode.classList.contains('user-name-row') && nameRowNode.parentNode) {
        var identityParent = nameRowNode.parentNode;
        if (identityParent.classList && identityParent.classList.contains('identity-text')) {
          identityParent.appendChild(wsEl);
        } else {
          var textWrap = document.createElement('div');
          textWrap.className = 'identity-text';
          identityParent.insertBefore(textWrap, nameRowNode);
          textWrap.appendChild(nameRowNode);
          textWrap.appendChild(wsEl);
        }
        el.workspaceName = wsEl;
      }
    }

    if (!el.btnVersionInfo || !el.runtimeStatus || !el.statusDetails) {
      var shell = document.querySelector && document.querySelector('.panel-shell');
      if (shell) {
        var details = document.createElement('div');
        details.id = 'status-details';
        details.className = 'status-details';
        details.hidden = true;
        var footer = document.createElement('footer');
        footer.className = 'panel-footer';
        var verBtn = document.createElement('button');
        verBtn.type = 'button';
        verBtn.id = 'btn-version-info';
        verBtn.className = 'footer-version mono tabular-nums';
        verBtn.setAttribute('aria-expanded', 'false');
        verBtn.setAttribute('aria-controls', 'status-details');
        verBtn.title = 'Show version and update details';
        verBtn.textContent = 'v' + APP_VERSION;
        var statusSpan = document.createElement('span');
        statusSpan.id = 'runtime-status';
        statusSpan.className = 'footer-status';
        statusSpan.setAttribute('role', 'status');
        statusSpan.setAttribute('aria-live', 'polite');
        statusSpan.textContent = 'Ready';
        footer.appendChild(verBtn);
        footer.appendChild(statusSpan);
        shell.appendChild(details);
        shell.appendChild(footer);
        el.statusDetails = details;
        el.btnVersionInfo = verBtn;
        el.runtimeStatus = statusSpan;
      }
    }

    var legacyAdvanced = document.querySelector && document.querySelector('.advanced-settings');
    if (legacyAdvanced) {
      legacyAdvanced.hidden = true;
      if (typeof legacyAdvanced.removeAttribute === 'function') {
        legacyAdvanced.removeAttribute('open');
      }
      if (legacyAdvanced.style) {
        legacyAdvanced.style.display = 'none';
      }
    }
  }

  async function init() {
    applyOtaUiPatches();
    var env = Cep.getHostEnvironment();
    el.hostBadge.textContent = env.hostLabel;

    bindTabs();
    bindEvents();
    bindSpotlightEffect();
    initClickSparks();

    outdatedLibs = hasOutdatedLibraries();

    if (root.CrewCutUpdater && typeof root.CrewCutUpdater.onStatus === 'function') {
      root.CrewCutUpdater.onStatus(function (next) {
        updaterStatus = next;
        renderVersionBar();
      });
    } else {
      renderVersionBar();
    }

    var betaNoticeSeen = !!config.betaNoticeSeen;
    if (!betaNoticeSeen) {
      try {
        betaNoticeSeen = root.localStorage.getItem(BETA_NOTICE_STORAGE_KEY) === 'true';
      } catch (_) {}
    }
    if (!betaNoticeSeen && el.betaNotice && typeof el.betaNotice.showModal === 'function') {
      el.betaNotice.showModal();
    }

    if (!config.apiKey) {
      showView('auth');
      await refreshHostInfo();
      return;
    }

    el.apiKeyInput.value = config.apiKey;
    try {
      await connectAndLoadContext(config);
    } catch (err) {
      if (err instanceof Api.CrewCutApiError && err.code === 'PLAN_RESTRICTED') {
        el.restrictedPlanBadge.textContent = Format.formatPlanName(err.planId);
        showView('restricted');
      } else {
        setAuthServerError((err && err.message) || 'Saved API key could not be verified.');
        showView('auth');
      }
    }
  }

  init();
})(typeof globalThis !== 'undefined' ? globalThis : window);
