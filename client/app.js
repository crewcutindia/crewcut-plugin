(function (root) {
  var Format = root.CrewCutFormat;
  var Api = root.CrewCutApi;
  var Cep = root.CrewCutCep;
  var Uploader = root.CrewCutUploader;

  var APP_VERSION = '1.0.7';
  var FEEDBACK_FORM_URL = 'https://tally.so/r/0VQBBB';
  var BETA_NOTICE_STORAGE_KEY = 'crewcut_plugin_beta_notice_seen_v1';

  // Existing OTA installations only receive app.js and styles.css, not lib updates.
  function migrateAppUrl(value) {
    if (typeof value !== 'string') return value;
    try {
      var url = new URL(value);
      if (url.origin === 'https://beta.crewcut.in') {
        url.hostname = 'app.crewcut.in';
        return url.href;
      }
    } catch (_) {}
    return value;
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
    apiBaseInput: document.getElementById('api-base-input'),
    appOriginInput: document.getElementById('app-origin-input'),

    restrictedPlanBadge: document.getElementById('restricted-plan-badge'),
    btnComparePlans: document.getElementById('btn-compare-plans'),
    btnSwitchKey: document.getElementById('btn-switch-key'),

    userAvatar: document.getElementById('user-avatar'),
    userEmail: document.getElementById('user-email'),
    userVerifiedBadge: document.getElementById('user-verified-badge'),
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

    recentCount: document.getElementById('recent-count'),
    feedbackCutSelect: document.getElementById('feedback-cut-select'),
    btnRefreshComments: document.getElementById('btn-refresh-comments'),
    btnFeedbackCopy: document.getElementById('btn-feedback-copy'),
    btnFeedbackOpen: document.getElementById('btn-feedback-open'),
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
    betaNotice: document.getElementById('beta-notice'),
  };

  var config = Cep.loadConfig();
  config.appOrigin = appOrigin(config.appOrigin);
  var keyTouched = false;
  var announceTimer = null;

  var currentHost = null;
  var hostItems = [];
  var selectedHostItemId = '';
  var lastDetectedHostActiveId = '';
  var titleEditedManually = false;
  var quotaRemainingBytes = Infinity;
  var recentVideos = [];
  var selectedCutId = '';
  var currentComments = [];
  var syncedCommentIds = new Set();
  var lastUploadResult = null;
  var activeTransfer = null;
  var currentActiveAudio = null;
  var currentActiveAudioBtn = null;
  var activeStatusText = '';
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
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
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

  function renderUserIdentity(user) {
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
      var planId = String((user && user.plan) || '').toLowerCase().trim();
      var verified = user && typeof user.isVerified === 'boolean'
        ? user.isVerified
        : (planId === 'starter' || planId === 'plus' || planId === 'studio');
      el.userVerifiedBadge.hidden = !verified;
    }
  }

  function makeClient() {
    return Api.createApiClient({
      apiBaseUrl: config.apiBaseUrl,
      apiKey: config.apiKey,
    });
  }

  function announce(message) {
    clearTimeout(announceTimer);
    el.announcer.textContent = '';
    announceTimer = setTimeout(function () {
      el.announcer.textContent = message;
    }, 50);
  }

  function stopActiveAudio() {
    if (!currentActiveAudio) return;
    currentActiveAudio.pause();
    currentActiveAudio.currentTime = 0;
    if (currentActiveAudioBtn) {
      currentActiveAudioBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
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

    var text = activeStatusText || updaterStatus.message || 'Ready';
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
    quotaRemainingBytes = stats.remainingBytes;
    el.storageNumbers.textContent = Format.formatBytes(stats.usedBytes) + ' / ' + Format.formatBytes(stats.limitBytes);
    el.storagePercent.textContent = stats.usedPercent + '%';
    el.storageRemaining.textContent = Format.formatBytes(stats.remainingBytes) + ' available';
    el.storageTrack.setAttribute('aria-valuenow', String(stats.usedPercent));
    el.storageFill.style.width = (stats.usedBytes > 0 ? Math.max(2, stats.usedPercent) : 0) + '%';
    el.storageFill.classList.toggle('is-warning', stats.status === 'warning');
    el.storageFill.classList.toggle('is-critical', stats.status === 'critical');
  }

  function renderFolders(folders) {
    var prev = el.uploadFolderSelect.value;
    el.uploadFolderSelect.innerHTML = '';
    var rootOpt = document.createElement('option');
    rootOpt.value = '';
    rootOpt.textContent = 'All Videos (Root)';
    el.uploadFolderSelect.appendChild(rootOpt);

    (folders || []).forEach(function (folder) {
      var opt = document.createElement('option');
      opt.value = folder.id;
      opt.textContent = folder.name;
      el.uploadFolderSelect.appendChild(opt);
    });

    if (Array.from(el.uploadFolderSelect.options).some(function (o) { return o.value === prev; })) {
      el.uploadFolderSelect.value = prev;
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
      var ago = Format.timeAgo(video.created_at);
      var suffix = [Format.formatTimecode(video.duration_s), status];
      if (ago) suffix.push(ago);
      opt.textContent = (video.title || 'Untitled Cut') + ' (' + suffix.join(' · ') + ')';
      el.feedbackCutSelect.appendChild(opt);
    });

    el.feedbackCutSelect.value = selectedCutId;
    updateFeedbackControls();
  }

  function updateFeedbackControls() {
    var cut = getSelectedCut();
    el.btnFeedbackCopy.disabled = !cut;
    el.btnFeedbackOpen.disabled = !cut;
    el.btnSyncMarkers.disabled = !cut || currentComments.length === 0;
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

    currentComments.forEach(function (comment, idx) {
      var card = document.createElement('article');
      card.className = 'comment-card' + (comment.isReply ? ' is-reply' : '');
      card.style.animationDelay = (idx * 35) + 'ms';

      var head = document.createElement('div');
      head.className = 'row-between';

      var author = document.createElement('span');
      author.className = 'comment-author';
      author.textContent = comment.author || 'Client';

      var tcBtn = document.createElement('button');
      tcBtn.type = 'button';
      tcBtn.className = 'timecode-btn';
      var tcLabel = Format.formatTimecode(comment.timecodeSeconds);
      tcBtn.textContent = tcLabel;
      tcBtn.setAttribute('aria-label', 'Jump playhead to ' + tcLabel);
      tcBtn.addEventListener('click', async function () {
        setFeedbackError('');
        var activeItem = getSelectedHostItem();
        var res = await Cep.seekPlayhead(comment.timecodeSeconds, activeItem ? activeItem.id : '');
        if (!res || !res.ok) {
          setFeedbackError((res && res.error) || 'Could not seek host playhead.');
          return;
        }
        announce('Playhead moved to ' + tcLabel);
      });

      head.append(author, tcBtn);

      var body = null;
      if (comment.text && comment.text.trim()) {
        body = document.createElement('p');
        body.className = 'comment-body';
        body.textContent = comment.text;
      }

      var voiceUrl = comment.voiceNoteUrl || comment.voice_note_url;
      var voiceCard = null;
      if (voiceUrl) {
        voiceCard = document.createElement('div');
        voiceCard.className = 'voice-note-player';

        var playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'voice-play-btn';
        playBtn.setAttribute('aria-label', 'Play voice note');
        playBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';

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
          audio.addEventListener('ended', function () {
            playBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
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
            player.play().then(function () {
              playBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
              currentActiveAudio = player;
              currentActiveAudioBtn = playBtn;
            }).catch(function (e) {
              setFeedbackError('Audio playback failed: ' + (e && e.message));
            });
          } else {
            stopActiveAudio();
          }
        });

        voiceCard.append(playBtn, track, timeLabel);
      }

      var foot = document.createElement('div');
      foot.className = 'comment-foot';

      var leftTag = document.createElement('span');
      var tags = [];
      if (voiceUrl) tags.push('🎙️ Voice note');
      if (comment.isReply) tags.push('Reply');
      if (syncedCommentIds.has(comment.id)) tags.push('Synced');
      leftTag.textContent = tags.join(' · ');

      var ago = document.createElement('span');
      ago.className = 'mono';
      ago.textContent = Format.timeAgo(comment.createdAt);

      foot.append(leftTag, ago);
      card.appendChild(head);
      if (body) card.appendChild(body);
      if (voiceCard) card.appendChild(voiceCard);
      card.appendChild(foot);
      el.commentsList.appendChild(card);
    });
  }

  async function loadCommentsForSelectedCut() {
    var cut = getSelectedCut();
    setFeedbackError('');
    el.syncStatusLine.hidden = true;
    el.syncStatusLine.textContent = '';

    if (!cut) {
      renderComments([]);
      return;
    }

    el.btnRefreshComments.disabled = true;
    try {
      var res = await makeClient().getComments({ videoId: cut.id });
      renderComments(res.comments || []);
    } catch (err) {
      setFeedbackError((err && err.message) || 'Failed to load comments.');
    } finally {
      el.btnRefreshComments.disabled = false;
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
    el.btnStartUpload.disabled = busy || !hostReady;
  }

  function applySelectedHostItem(item, shouldSetDefaultRange) {
    if (!item) {
      el.uploadWorkArea.checked = false;
      el.uploadWorkArea.disabled = true;
      el.uploadWorkAreaText.textContent = 'Render Work Area / In-Out range only';
      updateUploadReadyState();
      return;
    }

    var projPrefix = currentHost && currentHost.projectName ? currentHost.projectName + ' · ' : '';
    el.hostSourceName.textContent = projPrefix + item.name;

    var metaParts = [
      item.kind === 'composition' ? 'Comp' : 'Sequence',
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
      emptyOpt.textContent = host.host === 'AEFT' ? 'No compositions found in project' : 'No sequences found in project';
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
      el.hostSourceMeta.textContent = 'Open a ' + host.hostLabel + ' project to select a sequence or composition.';
      selectedHostItemId = '';
      renderHostItemsDropdown(host);
      applySelectedHostItem(null, true);
      return;
    }

    if (hostItems.length === 0 || !host.activeItem) {
      el.hostSourceName.textContent = host.host === 'AEFT' ? 'No composition in project' : 'No sequence in project';
      el.hostSourceMeta.textContent = host.host === 'AEFT'
        ? 'Create or open a composition in After Effects, then click Refresh host.'
        : 'Create or open a sequence in Premiere Pro, then click Refresh host.';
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

  async function renderFromHost(title, workAreaOnly, targetId, itemName) {
    var tempPath = Cep.getTempRenderPath(title, '.mp4');
    if (!tempPath) {
      throw new Error('Temporary render path unavailable outside CEP Node runtime.');
    }

    var state = {
      tempPath: tempPath,
      renderJobId: null,
      cancelled: false,
      tusHandle: null,
    };
    activeTransfer = state;
    updateUploadReadyState();

    showProgressUI(
      'Rendering ' + (itemName || 'cut') + '...',
      null,
      currentHost.host === 'AEFT' ? 'Rendering composition in After Effects...' : 'Queued in Adobe Media Encoder...',
      false,
      false
    );

    var startRes = await Cep.startHostRender(tempPath, workAreaOnly, targetId);
    if (!startRes || !startRes.ok) {
      throw new Error((startRes && startRes.error) || 'Host render failed.');
    }

    var jobData = startRes.data || {};
    state.renderJobId = jobData.jobId || null;
    if (jobData.outputPath) {
      state.tempPath = jobData.outputPath;
    }

    if (jobData.status === 'complete') {
      return state.tempPath;
    }

    while (!state.cancelled) {
      await waitMs(750);
      if (state.cancelled) {
        throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
      }
      var statusRes = await Cep.getHostRenderStatus(state.renderJobId);
      if (!statusRes || !statusRes.ok) {
        throw new Error((statusRes && statusRes.error) || 'Failed checking Adobe Media Encoder progress.');
      }
      var st = statusRes.data || {};
      if (st.outputPath) {
        state.tempPath = st.outputPath;
      }
      if (st.status === 'complete') {
        return state.tempPath;
      }
      if (st.status === 'cancelled') {
        throw Object.assign(new Error('Render cancelled.'), { code: 'CANCELLED' });
      }
      if (st.status === 'error') {
        throw new Error(st.error || 'Adobe Media Encoder reported an export error.');
      }
      if (st.fileSize > 0) {
        el.uploadProgressMeta.textContent = 'Encoding · ' + Format.formatBytes(st.fileSize) + ' written';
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

    var rawTitle = el.uploadTitleInput.value.trim();
    var folderId = el.uploadFolderSelect.value || null;
    var client = makeClient();
    var renderedTempPath = null;

    try {
      var workAreaOnly = Boolean(el.uploadWorkArea.checked && item.hasWorkRange);
      var hostTitle = rawTitle || item.name || 'Untitled Cut';
      var estDuration = workAreaOnly
        ? Math.max(0, Number(item.rangeEndSeconds || 0) - Number(item.rangeStartSeconds || 0))
        : Number(item.durationSeconds || 0);

      renderedTempPath = await renderFromHost(hostTitle, workAreaOnly, item.id, item.name);
      if (activeTransfer && activeTransfer.cancelled) {
        Cep.deleteFileSafe(renderedTempPath);
        return;
      }

      var fileInfo = Cep.statFile(renderedTempPath);
      if (!fileInfo) {
        throw new Error('Rendered video file could not be read from disk.');
      }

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
        estimatedDurationSeconds: estDuration,
        remainingBytes: quotaRemainingBytes,
        onPhase: function (phase, info) {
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
          showProgressUI(
            'Uploading to CrewCut...',
            prog.percent,
            Format.formatBytes(prog.bytesUploaded) + ' / ' + Format.formatBytes(prog.bytesTotal),
            true,
            false
          );
        },
      });

      if (activeTransfer) {
        activeTransfer.tusHandle = tusHandle;
      }

      var result = await tusHandle.promise;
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
        renderStorage(freshCtx.user);
        renderFolders(freshCtx.folders);
        renderCutSelector(freshCtx.recentVideos || recentVideos);
      } catch (_) {}
    } catch (err) {
      hideProgressUI();
      var tempToDelete = renderedTempPath || (activeTransfer && activeTransfer.tempPath);
      if (tempToDelete) {
        Cep.deleteFileSafe(tempToDelete);
      }
      if (!err || err.code !== 'CANCELLED') {
        setUploadError((err && err.message) || 'Upload failed.');
      } else {
        announce('Upload cancelled.');
      }
    } finally {
      activeTransfer = null;
      updateUploadReadyState();
    }
  }

  async function resolveReviewUrlForCut(cut) {
    if (!cut) return null;
    if (cut.reviewUrl) return migrateAppUrl(cut.reviewUrl);
    var res = await makeClient().getOrCreateReviewLink(cut.id);
    cut.reviewUrl = migrateAppUrl(res.reviewUrl);
    cut.reviewToken = res.reviewToken;
    return cut.reviewUrl;
  }

  async function connectAndLoadContext(candidateConfig) {
    candidateConfig.appOrigin = appOrigin(candidateConfig.appOrigin);
    var client = Api.createApiClient({
      apiBaseUrl: candidateConfig.apiBaseUrl,
      apiKey: candidateConfig.apiKey,
    });

    var data = await client.getContext();
    config = Cep.saveConfig(candidateConfig);

    renderUserIdentity(data.user);
    el.userPlanBadge.textContent = Format.formatPlanName(data.user && data.user.plan);
    renderStorage(data.user);
    renderFolders(data.folders);
    renderCutSelector(data.recentVideos);
    showView('workspace');
    await refreshHostInfo();
    if (selectedCutId) {
      await loadCommentsForSelectedCut();
    }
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

      var nextConfig = {
        apiKey: el.apiKeyInput.value.trim(),
        apiBaseUrl: Format.normalizeBaseUrl(el.apiBaseInput.value, config.apiBaseUrl),
        appOrigin: appOrigin(el.appOriginInput.value || config.appOrigin),
        betaNoticeSeen: config.betaNoticeSeen,
      };

      el.btnLinkAccount.disabled = true;
      el.btnLinkAccount.textContent = 'Linking...';
      setActivityStatus('Linking account...');

      try {
        await connectAndLoadContext(nextConfig);
      } catch (err) {
        if (err instanceof Api.CrewCutApiError && err.code === 'PLAN_RESTRICTED') {
          config = Cep.saveConfig(nextConfig);
          el.restrictedPlanBadge.textContent = Format.formatPlanName(err.planId);
          showView('restricted');
        } else {
          setAuthServerError((err && err.message) || 'Could not link your CrewCut account.');
        }
      } finally {
        el.btnLinkAccount.disabled = false;
        el.btnLinkAccount.textContent = 'Link Account';
        setActivityStatus('');
      }
    });

    el.btnOpenKeysPage.addEventListener('click', function () {
      var origin = appOrigin(el.appOriginInput.value || config.appOrigin);
      Cep.openExternalUrl(origin + '/account#integrations');
    });

    el.btnComparePlans.addEventListener('click', function () {
      Cep.openExternalUrl(config.appOrigin + '/billing/pricing');
    });

    function handleUnlink() {
      config = Cep.saveConfig(Object.assign({}, config, { apiKey: '' }));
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
      activeTransfer.cancelled = true;
      if (activeTransfer.renderJobId && !activeTransfer.tusHandle) {
        await Cep.cancelHostRender(activeTransfer.renderJobId);
      }
      if (activeTransfer.tusHandle) {
        await activeTransfer.tusHandle.cancel();
      }
      if (activeTransfer.tempPath) {
        Cep.deleteFileSafe(activeTransfer.tempPath);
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
      loadCommentsForSelectedCut();
    });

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
        currentComments.forEach(function (c) { syncedCommentIds.add(c.id); });
        var added = Number(data.added || 0);
        var skipped = Number(data.skipped || 0);
        var summary = added > 0
          ? ('Added ' + added + (added === 1 ? ' marker' : ' markers') + (skipped > 0 ? ' (' + skipped + ' already synced)' : ''))
          : ('All ' + skipped + (skipped === 1 ? ' marker' : ' markers') + ' already synced');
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
    document.addEventListener('pointermove', function (e) {
      var cards = document.querySelectorAll('.surface-card, .comment-card, .recessed-box');
      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        var rect = card.getBoundingClientRect();
        var x = e.clientX - rect.left;
        var y = e.clientY - rect.top;
        if (x >= -40 && x <= rect.width + 40 && y >= -40 && y <= rect.height + 40) {
          card.style.setProperty('--mouse-x', x + 'px');
          card.style.setProperty('--mouse-y', y + 'px');
        }
      }
    }, { passive: true });
  }

  function initClickSparks() {
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest('button, .btn, .timecode-btn, .tab-btn');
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
      var versionLine = document.createElement('p');
      versionLine.className = 'settings-version muted-copy';
      versionLine.appendChild(document.createTextNode('Version '));
      var versionValue = document.createElement('span');
      versionValue.id = 'settings-version';
      versionValue.className = 'mono tabular-nums';
      versionValue.textContent = APP_VERSION;
      versionLine.appendChild(versionValue);

      settingsPanel.append(settingsHeading, feedbackButton, versionLine);
      settingsRoot.append(settingsButton, settingsPanel);
      topbarActions.appendChild(settingsRoot);
      el.settingsRoot = settingsRoot;
      el.btnSettings = settingsButton;
      el.settingsPanel = settingsPanel;
      el.btnFeedbackForm = feedbackButton;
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
      betaCopy.textContent = 'The Adobe Premiere Pro and After Effects plugin is in beta. We’re still building it, so some parts may be incomplete or change over time. Use Settings → Give feedback to tell us what you need.';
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

    var apiHint = document.getElementById('api-key-hint');
    if (apiHint && /Plus or Studio/i.test(apiHint.textContent || '')) {
      apiHint.textContent = 'Starts with ';
      var code = document.createElement('code');
      code.className = 'mono';
      code.textContent = 'cc_live_';
      apiHint.appendChild(code);
      apiHint.appendChild(document.createTextNode(' · Starter, Plus, or Studio plan'));
    }
    var restrictedHeading = document.getElementById('restricted-heading');
    if (restrictedHeading && /Plus or Studio/i.test(restrictedHeading.textContent || '')) {
      restrictedHeading.textContent = 'Paid plan required';
    }
    var restrictedCopy = document.getElementById('restricted-copy');
    if (restrictedCopy && /Plus \(75 GB\) and Studio/i.test(restrictedCopy.textContent || '')) {
      restrictedCopy.textContent = 'The Adobe Premiere Pro and After Effects plugin is included on Starter (25 GB), Plus (75 GB), and Studio (150 GB) plans.';
    }
    if (el.btnComparePlans && /Plus & Studio/i.test(el.btnComparePlans.textContent || '')) {
      el.btnComparePlans.textContent = 'Compare plans';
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
  }

  async function init() {
    applyOtaUiPatches();
    var env = Cep.getHostEnvironment();
    el.hostBadge.textContent = env.hostLabel;
    el.apiBaseInput.value = config.apiBaseUrl;
    el.appOriginInput.value = config.appOrigin;

    bindTabs();
    bindEvents();
    bindSpotlightEffect();
    initClickSparks();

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
