(function (root) {
  var Format = root.CrewCutFormat || (typeof require === 'function' ? require('./format.js') : null);

  var DEFAULT_API_BASE_URL = 'https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1';
  var DEFAULT_APP_ORIGIN = 'https://app.crewcut.in';

  function migrateAppUrl(value) {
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

  /* ES5-compatible error subclass – CEF/Chromium <55 (CC 2017–2018) does
     not support `class ... extends Error`. Using prototype chain instead. */
  function CrewCutApiError(message, opts) {
    var o = opts || {};
    // Call Error as a plain function so the stack trace is set correctly
    var base = new Error(message);
    this.message = base.message;
    this.stack = base.stack;
    this.name = 'CrewCutApiError';
    this.status = o.status || 0;
    this.code = o.code || 'API_ERROR';
    this.planId = o.planId || null;
    this.details = o.details || null;
  }
  CrewCutApiError.prototype = Object.create(Error.prototype);
  CrewCutApiError.prototype.constructor = CrewCutApiError;

  function createApiClient(options) {
    var opts = options || {};
    var baseUrl = Format.normalizeBaseUrl(opts.apiBaseUrl, DEFAULT_API_BASE_URL);
    var trimmedKey = String(opts.apiKey || '').trim();
    var fetchImpl = opts.fetchImpl || root.fetch;
    var timeoutMs = opts.timeoutMs || 15000;

    async function callFunction(fnName, optsArg) {
      var o = optsArg || {};
      if (!trimmedKey) {
        throw new CrewCutApiError('CrewCut API key is required.', {
          status: 401,
          code: 'UNAUTHORIZED',
        });
      }
      if (typeof fetchImpl !== 'function') {
        throw new CrewCutApiError('Fetch API unavailable in this runtime.', {
          code: 'NETWORK_ERROR',
        });
      }

      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = null;

      var headers = { 'x-crewcut-api-key': trimmedKey };
      var fetchInit = {
        method: o.method || 'POST',
        headers: headers,
        redirect: 'error',
        signal: controller ? controller.signal : undefined,
      };
      if (fetchInit.method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        fetchInit.body = JSON.stringify(o.body || {});
      }

      var res;
      var data = null;
      try {
        var requestPromise = (async function () {
          var response = await fetchImpl(baseUrl + '/' + fnName + (o.query || ''), fetchInit);
          var jsonData = await response.json().catch(function () { return null; });
          return { res: response, data: jsonData };
        })();
        if (controller) {
          timer = setTimeout(function () { controller.abort(); }, timeoutMs);
          var outcome = await requestPromise;
          res = outcome.res;
          data = outcome.data;
        } else {
          // CSXS 9 / Chromium 61 lacks AbortController; race against a timer so calls cannot hang.
          var timeoutPromise = new Promise(function (_, reject) {
            timer = setTimeout(function () {
              var abortErr = new Error('Request timed out.');
              abortErr.name = 'AbortError';
              reject(abortErr);
            }, timeoutMs);
          });
          requestPromise.catch(function () {});
          var raced = await Promise.race([requestPromise, timeoutPromise]);
          res = raced.res;
          data = raced.data;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new CrewCutApiError('Request timed out contacting CrewCut.', {
            code: 'TIMEOUT',
          });
        }
        throw new CrewCutApiError((err && err.message) || 'Network error contacting CrewCut.', {
          code: 'NETWORK_ERROR',
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (!res.ok) {
        var serverMsg = (data && (data.error || data.message)) || ('HTTP ' + res.status);
        if (res.status === 401) {
          throw new CrewCutApiError(serverMsg, { status: 401, code: 'UNAUTHORIZED', details: data });
        }
        if (res.status === 403 && data && data.nlePluginRestricted) {
          throw new CrewCutApiError(serverMsg, {
            status: 403,
            code: 'PLAN_RESTRICTED',
            planId: data.planId || null,
            details: data,
          });
        }
        if (res.status === 403 && data && data.quotaExceeded) {
          throw new CrewCutApiError(serverMsg, {
            status: 403,
            code: 'QUOTA_EXCEEDED',
            details: data,
          });
        }
        if (res.status === 404) {
          throw new CrewCutApiError(serverMsg, { status: 404, code: 'NOT_FOUND', details: data });
        }
        throw new CrewCutApiError(serverMsg, { status: res.status, code: 'SERVER_ERROR', details: data });
      }

      // Older backend deployments can still return links on the retired beta origin.
      if (data) {
        if (data.reviewUrl) data.reviewUrl = migrateAppUrl(data.reviewUrl);
        if (Array.isArray(data.recentVideos)) {
          data.recentVideos.forEach(function (video) {
            if (video && video.reviewUrl) video.reviewUrl = migrateAppUrl(video.reviewUrl);
          });
        }
      }
      return data;
    }

    function postFunction(fnName, payload) {
      return callFunction(fnName, { method: 'POST', body: payload });
    }

    return {
      getContext: function (params) {
        var p = params || {};
        var payload = { action: 'get-context' };
        if (p.limit !== undefined) payload.limit = p.limit;
        if (p.offset !== undefined) payload.offset = p.offset;
        return postFunction('nle-plugin', payload);
      },
      getOrCreateReviewLink: function (videoId) {
        return postFunction('nle-plugin', { action: 'get-or-create-review-link', videoId: videoId });
      },
      getComments: function (params) {
        var p = params || {};
        return postFunction('nle-plugin', {
          action: 'get-comments',
          videoId: p.videoId,
          reviewToken: p.reviewToken,
        });
      },
      replyComment: function (params) {
        var p = params || {};
        return postFunction('nle-plugin', {
          action: 'reply-comment',
          commentId: p.commentId,
          replyText: p.replyText,
        });
      },
      deleteComment: function (commentId) {
        return postFunction('nle-plugin', {
          action: 'delete-comment',
          commentId: commentId,
        });
      },
      deleteVideo: function (videoId) {
        return postFunction('video-delete', { videoId: videoId });
      },
      getEncodingProgress: function (videoIds) {
        return postFunction('video-encoding-progress', { videoIds: videoIds });
      },
      listFiles: function (params) {
        var p = params || {};
        var qs = '?action=list&projectId=' + encodeURIComponent(String(p.projectId || ''));
        if (p.folderId) qs += '&folderId=' + encodeURIComponent(String(p.folderId));
        return callFunction('file-storage', { method: 'GET', query: qs });
      },
      getFileDownloadUrl: function (fileId) {
        var qs = '?action=signed-url&json=true&fileId=' + encodeURIComponent(String(fileId || ''));
        return callFunction('file-storage', { method: 'GET', query: qs });
      },
      signProjectFileUpload: function (params) {
        var p = params || {};
        return callFunction('file-storage', {
          method: 'POST',
          query: '?action=upload-sign',
          body: {
            projectId: String(p.projectId || ''),
            folderId: p.folderId || null,
            filename: String(p.filename || 'untitled_asset'),
            sizeBytes: Number(p.sizeBytes || 0),
            contentType: String(p.contentType || 'application/octet-stream'),
          },
        });
      },
      completeProjectFileUpload: function (uploadToken) {
        return callFunction('file-storage', {
          method: 'POST',
          query: '?action=upload-complete',
          body: { uploadToken: String(uploadToken || '') },
        });
      },
      markUploaded: function (params) {
        var p = params || {};
        return postFunction('nle-plugin', {
          action: 'mark-uploaded',
          videoId: p.videoId,
          sizeBytes: p.sizeBytes,
        });
      },
      signUpload: function (params) {
        var p = params || {};
        var payload = {
          title: String(p.title || 'Untitled Cut'),
          sizeBytes: Number(p.sizeBytes || 0),
          folderId: p.folderId || null,
          instantPlayback: Boolean(p.instantPlayback),
          allowDownload: Boolean(p.allowDownload),
          estimatedDurationSeconds: Math.max(0, Math.round(Number(p.estimatedDurationSeconds) || 0)),
        };
        if (p.originalMetadata) payload.originalMetadata = p.originalMetadata;
        return postFunction('upload-sign', payload);
      },
    };
  }

  var exported = {
    DEFAULT_API_BASE_URL: DEFAULT_API_BASE_URL,
    DEFAULT_APP_ORIGIN: DEFAULT_APP_ORIGIN,
    migrateAppUrl: migrateAppUrl,
    CrewCutApiError: CrewCutApiError,
    createApiClient: createApiClient,
  };

  root.CrewCutApi = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
