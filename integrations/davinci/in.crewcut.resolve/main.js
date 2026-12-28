'use strict';

const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const tus = require('tus-js-client');
const helpers = require('./resolveHelpers.js');

let WorkflowIntegration = null;
try {
  WorkflowIntegration = require('./WorkflowIntegration.node');
} catch (err) {
  console.error('CrewCut: failed to load WorkflowIntegration.node:', err && err.message);
}

const PLUGIN_ID = 'in.crewcut.resolve';
const DEFAULT_API_BASE_URL = 'https://sobbjbnalljbqifzcqcf.supabase.co/functions/v1';
const DEFAULT_APP_ORIGIN = 'https://app.crewcut.in';
const CHUNK_SIZE_BYTES = 5 * 1024 * 1024;
const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000, 20000];
const DEFAULT_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

let mainWindow = null;
let resolveObj = null;
let resolveInitPromise = null;
const renderJobs = new Map();
const activeTusUploads = new Map();

function normalizeBaseUrl(raw, fallback) {
  const val = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : fallback;
  return helpers.isSafeHttpUrl(val, true) ? val : fallback;
}

function migrateAppUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (u.origin === 'https://beta.crewcut.in') {
      u.hostname = 'app.crewcut.in';
      return u.href;
    }
    return value.trim();
  } catch (_) {
    return '';
  }
}

function configPath() {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || os.homedir(), 'CrewCut', 'config.json');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'CrewCut', 'config.json');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'CrewCut', 'config.json');
}

function normalizeRenderSettingsMode(raw) {
  return raw === 'user' ? 'user' : 'crewcut';
}

function normalizeRenderEngine(raw) {
  return raw === 'ame' ? 'ame' : 'ae';
}

function normalizeRenderPrefsByHost(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.keys(raw).forEach((key) => {
    const k = String(key || '').toUpperCase();
    const entry = raw[key];
    if (!k || !entry || typeof entry !== 'object') return;
    out[k] = {
      renderSettingsMode: normalizeRenderSettingsMode(entry.renderSettingsMode),
      renderEngine: normalizeRenderEngine(entry.renderEngine),
      hideRenderPrompt: Boolean(entry.hideRenderPrompt),
    };
  });
  return out;
}

function loadConfig() {
  const defaults = {
    apiKey: '',
    apiBaseUrl: DEFAULT_API_BASE_URL,
    appOrigin: DEFAULT_APP_ORIGIN,
    betaNoticeSeen: false,
    renderSettingsMode: 'crewcut',
    renderEngine: 'ae',
    hideRenderPrompt: false,
    renderPrefsByHost: {},
  };
  try {
    const fp = configPath();
    if (!fs.existsSync(fp)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return {
      apiKey: String((parsed && parsed.apiKey) || ''),
      apiBaseUrl: normalizeBaseUrl(parsed && parsed.apiBaseUrl, DEFAULT_API_BASE_URL),
      appOrigin: normalizeBaseUrl(migrateAppUrl(parsed && parsed.appOrigin), DEFAULT_APP_ORIGIN),
      betaNoticeSeen: Boolean(parsed && parsed.betaNoticeSeen),
      renderSettingsMode: normalizeRenderSettingsMode(parsed && parsed.renderSettingsMode),
      renderEngine: normalizeRenderEngine(parsed && parsed.renderEngine),
      hideRenderPrompt: Boolean(parsed && parsed.hideRenderPrompt),
      renderPrefsByHost: normalizeRenderPrefsByHost(parsed && parsed.renderPrefsByHost),
    };
  } catch (_) {
    return defaults;
  }
}

function saveConfig(nextConfig) {
  const cfg = nextConfig || {};
  const payload = {
    apiKey: String(cfg.apiKey || '').trim(),
    apiBaseUrl: normalizeBaseUrl(cfg.apiBaseUrl, DEFAULT_API_BASE_URL),
    appOrigin: normalizeBaseUrl(migrateAppUrl(cfg.appOrigin), DEFAULT_APP_ORIGIN),
    betaNoticeSeen: Boolean(cfg.betaNoticeSeen),
    renderSettingsMode: normalizeRenderSettingsMode(cfg.renderSettingsMode),
    renderEngine: normalizeRenderEngine(cfg.renderEngine),
    hideRenderPrompt: Boolean(cfg.hideRenderPrompt),
    renderPrefsByHost: normalizeRenderPrefsByHost(cfg.renderPrefsByHost),
  };
  const fp = configPath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmpPath = fp + '.' + process.pid + '-' + Date.now() + '.tmp';
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, fp);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch (_) {}
    throw err;
  }
  return payload;
}

async function getResolve() {
  if (resolveObj) return resolveObj;
  if (!WorkflowIntegration) return null;
  if (resolveInitPromise) return resolveInitPromise;
  resolveInitPromise = (async () => {
    try {
      const ok = typeof WorkflowIntegration.Initialize === 'function'
        ? await WorkflowIntegration.Initialize(PLUGIN_ID)
        : (typeof WorkflowIntegration.InitializePromise === 'function'
          ? await WorkflowIntegration.InitializePromise(PLUGIN_ID)
          : false);
      if (!ok) return null;
      const obj = typeof WorkflowIntegration.GetResolve === 'function'
        ? await WorkflowIntegration.GetResolve()
        : (typeof WorkflowIntegration.GetResolvePromise === 'function'
          ? await WorkflowIntegration.GetResolvePromise()
          : null);
      if (!obj) return null;
      resolveObj = obj;
      return obj;
    } catch (err) {
      console.error('CrewCut: Resolve init failed:', err && err.message);
      return null;
    } finally {
      if (!resolveObj) resolveInitPromise = null;
    }
  })();
  return resolveInitPromise;
}

function cleanupResolve() {
  try {
    if (WorkflowIntegration && typeof WorkflowIntegration.CleanUp === 'function') {
      WorkflowIntegration.CleanUp();
    }
  } catch (_) {}
  resolveObj = null;
  resolveInitPromise = null;
}

async function getCurrentProject() {
  const resolve = await getResolve();
  if (!resolve) return null;
  const pm = await resolve.GetProjectManager();
  if (!pm) return null;
  return await pm.GetCurrentProject();
}

async function listTimelines(project) {
  const out = [];
  const count = Number(await project.GetTimelineCount()) || 0;
  for (let i = 1; i <= count; i++) {
    const tl = await project.GetTimelineByIndex(i);
    if (tl) out.push(tl);
  }
  return out;
}

async function getTimelineId(tl, fallbackName) {
  try {
    if (typeof tl.GetUniqueId === 'function') {
      const uid = await tl.GetUniqueId();
      if (uid) return String(uid);
    }
  } catch (_) {}
  return String(fallbackName || 'timeline');
}

async function serializeTimeline(tl) {
  const name = String((await tl.GetName()) || 'Untitled Timeline');
  const id = await getTimelineId(tl, name);
  const fps = helpers.parseFrameRate(await tl.GetSetting('timelineFrameRate'));
  const width = Number(await tl.GetSetting('timelineResolutionWidth')) || 0;
  const height = Number(await tl.GetSetting('timelineResolutionHeight')) || 0;
  const startFrame = Number(await tl.GetStartFrame());
  const endFrame = Number(await tl.GetEndFrame());
  const durFrames = Number.isFinite(startFrame) && Number.isFinite(endFrame) ? Math.max(0, endFrame - startFrame) : 0;
  const durationSeconds = Math.round((durFrames / fps) * 100) / 100;

  let playheadSeconds = 0;
  try {
    const { nominal, dropFrames } = helpers.nominalRate(fps);
    const startTc = helpers.timecodeToFrames(await tl.GetStartTimecode(), nominal, dropFrames);
    const curTc = helpers.timecodeToFrames(await tl.GetCurrentTimecode(), nominal, dropFrames);
    playheadSeconds = Math.round((Math.max(0, curTc.frames - startTc.frames) / fps) * 100) / 100;
  } catch (_) {}

  let markInfo = { hasWorkRange: false, hasCustomWorkRange: false, markInFrame: null, markOutFrame: null };
  try {
    if (typeof tl.GetMarkInOut === 'function') {
      const marks = await tl.GetMarkInOut();
      markInfo = helpers.normalizeMarkInOut(marks, startFrame, endFrame);
    }
  } catch (_) {}

  const rangeStartSeconds = markInfo.hasWorkRange
    ? Math.round((Math.max(0, markInfo.markInFrame - startFrame) / fps) * 100) / 100
    : 0;
  const rangeEndSeconds = markInfo.hasWorkRange
    ? Math.round((Math.max(0, markInfo.markOutFrame - startFrame) / fps) * 100) / 100
    : durationSeconds;

  return {
    kind: 'sequence',
    id,
    name,
    durationSeconds,
    playheadSeconds,
    hasWorkRange: markInfo.hasWorkRange,
    hasCustomWorkRange: markInfo.hasCustomWorkRange,
    rangeStartSeconds,
    rangeEndSeconds,
    frameRate: fps,
    width,
    height,
    startFrame: Number.isFinite(startFrame) ? startFrame : 0,
    endFrame: Number.isFinite(endFrame) ? endFrame : 0,
    markInFrame: markInfo.markInFrame,
    markOutFrame: markInfo.markOutFrame,
  };
}

async function findTimeline(project, targetId) {
  const timelines = await listTimelines(project);
  if (targetId) {
    for (let i = 0; i < timelines.length; i++) {
      const name = String((await timelines[i].GetName()) || '');
      const id = await getTimelineId(timelines[i], name);
      if (id === String(targetId) || name === String(targetId)) {
        return timelines[i];
      }
    }
  }
  const active = await project.GetCurrentTimeline();
  if (active) return active;
  return timelines.length > 0 ? timelines[0] : null;
}

async function getHostVersion() {
  try {
    const resolve = await getResolve();
    if (resolve && typeof resolve.GetVersionString === 'function') {
      const ver = await resolve.GetVersionString();
      if (ver) return String(ver);
    }
  } catch (_) {}
  return '';
}

async function getHostContext() {
  const resolve = await getResolve();
  if (!resolve) {
    return {
      inCep: true,
      host: 'RESOLVE',
      hostLabel: 'DaVinci Resolve',
      appVersion: '',
      hasProject: false,
      hasActiveItem: false,
      activeItem: null,
      items: [],
      hostError: 'Could not connect to DaVinci Resolve Studio. Workflow integrations require Resolve Studio.',
    };
  }
  const appVersion = await getHostVersion();
  const project = await getCurrentProject();
  if (!project) {
    return {
      inCep: true,
      host: 'RESOLVE',
      hostLabel: 'DaVinci Resolve',
      appVersion,
      hasProject: false,
      hasActiveItem: false,
      activeItem: null,
      items: [],
    };
  }
  const projectName = String((await project.GetName()) || 'Untitled Project');
  const timelines = await listTimelines(project);
  const items = [];
  for (let i = 0; i < timelines.length; i++) {
    items.push(await serializeTimeline(timelines[i]));
  }
  const activeTl = await project.GetCurrentTimeline();
  const activeItem = activeTl ? await serializeTimeline(activeTl) : (items.length > 0 ? items[0] : null);
  return {
    inCep: true,
    host: 'RESOLVE',
    hostLabel: 'DaVinci Resolve',
    appVersion,
    hasProject: true,
    projectName,
    hasActiveItem: Boolean(activeItem),
    activeItem,
    items,
  };
}

async function configureRenderCodec(project) {
  const formats = await project.GetRenderFormats();
  const candidates = ['mp4', 'mov'];
  for (let i = 0; i < candidates.length; i++) {
    const pickedFmt = helpers.pickResolveFormatKey(formats, candidates[i]);
    if (!pickedFmt) continue;
    let codecs = {};
    try {
      codecs = (await project.GetRenderCodecs(pickedFmt.key)) || {};
    } catch (_) {
      codecs = {};
    }
    if (Object.keys(codecs).length === 0) {
      try {
        codecs = (await project.GetRenderCodecs(candidates[i])) || {};
      } catch (_) {}
    }
    const codec = helpers.pickResolveCodecValue(codecs);
    if (!codec) continue;
    try {
      const ok = await project.SetCurrentRenderFormatAndCodec(pickedFmt.key, codec);
      if (ok) return { format: pickedFmt.key, codec, ext: pickedFmt.ext };
    } catch (_) {}
    try {
      const ok2 = await project.SetCurrentRenderFormatAndCodec(candidates[i], codec);
      if (ok2) return { format: candidates[i], codec, ext: pickedFmt.ext };
    } catch (_) {}
  }

  const presetNames = ['H.264 Master', 'YouTube - 1080p', 'Vimeo - 1080p'];
  for (let p = 0; p < presetNames.length; p++) {
    try {
      if (await project.LoadRenderPreset(presetNames[p])) {
        return { format: 'preset', codec: presetNames[p], ext: '.mp4' };
      }
    } catch (_) {}
  }
  return null;
}

async function startHostRender(outputPath, workAreaOnly, targetId, renderSettingsMode) {
  const useUserSettings = String(renderSettingsMode || 'crewcut') === 'user';
  const resolve = await getResolve();
  if (!resolve) return { ok: false, error: 'DaVinci Resolve Studio connection is unavailable.' };
  const project = await getCurrentProject();
  if (!project) return { ok: false, error: 'Open a DaVinci Resolve project before rendering.' };
  const timeline = await findTimeline(project, targetId);
  if (!timeline) return { ok: false, error: 'Open or create a timeline in DaVinci Resolve before rendering.' };

  if (typeof project.IsRenderingInProgress === 'function' && await project.IsRenderingInProgress()) {
    return { ok: false, error: 'Wait for the active DaVinci Resolve render to finish first.' };
  }

  const info = await serializeTimeline(timeline);
  if (!info.endFrame || info.endFrame <= info.startFrame) {
    return { ok: false, error: 'This timeline is empty. Add at least one clip before rendering.' };
  }

  if (typeof project.SetCurrentTimeline === 'function') {
    await project.SetCurrentTimeline(timeline);
  }

  let pickedCodec = { format: 'user', codec: 'user-deliver-settings', ext: '' };
  if (!useUserSettings) {
    pickedCodec = await configureRenderCodec(project);
    if (!pickedCodec) {
      return { ok: false, error: 'Could not configure an H.264 MP4/MOV render format in DaVinci Resolve.' };
    }
  }

  const targetDir = path.dirname(outputPath);
  const customName = path.basename(outputPath, path.extname(outputPath));
  fs.mkdirSync(targetDir, { recursive: true });

  const settings = {
    TargetDir: targetDir,
    CustomName: customName,
    ExportVideo: true,
    ExportAudio: true,
  };
  if (workAreaOnly && info.hasWorkRange && info.markInFrame !== null && info.markOutFrame !== null) {
    settings.SelectAllFrames = false;
    settings.MarkIn = info.markInFrame;
    settings.MarkOut = info.markOutFrame;
  } else {
    settings.SelectAllFrames = true;
  }

  const settingsOk = await project.SetRenderSettings(settings);
  if (!settingsOk) {
    return { ok: false, error: 'DaVinci Resolve rejected the render settings.' };
  }

  const jobId = await project.AddRenderJob();
  if (!jobId) {
    return { ok: false, error: 'DaVinci Resolve failed to add the render job.' };
  }

  let started = false;
  try {
    started = await project.StartRendering(jobId);
  } catch (_) {
    started = false;
  }
  if (!started) {
    try {
      started = await project.StartRendering([jobId]);
    } catch (_) {
      started = false;
    }
  }
  if (!started) {
    try { await project.DeleteRenderJob(jobId); } catch (_) {}
    return { ok: false, error: 'DaVinci Resolve failed to start rendering.' };
  }

  const expectedPath = path.join(targetDir, customName + (pickedCodec.ext || '.mp4'));
  renderJobs.set(String(jobId), {
    jobId: String(jobId),
    targetDir,
    customName,
    ext: pickedCodec.ext || '.mp4',
    expectedPath,
    cancelled: false,
  });

  return {
    ok: true,
    data: {
      jobId: String(jobId),
      status: 'rendering',
      mode: 'resolve',
      outputPath: expectedPath,
      codec: pickedCodec.codec,
    },
  };
}

async function getHostRenderStatus(jobId) {
  const key = String(jobId || '');
  const meta = renderJobs.get(key);
  if (!meta) return { ok: false, error: 'Unknown DaVinci Resolve render job: ' + key };
  if (meta.cancelled) {
    return { ok: true, data: { jobId: key, status: 'cancelled', outputPath: meta.expectedPath, error: '' } };
  }
  const project = await getCurrentProject();
  if (!project) return { ok: false, error: 'DaVinci Resolve project is no longer open.' };

  const statusObj = (await project.GetRenderJobStatus(key)) || {};
  const rawState = String(statusObj.JobStatus || '').toLowerCase();
  const pct = Number(statusObj.CompletionPercentage);
  const foundPath = helpers.findRenderedFile(fs, path, meta.targetDir, meta.customName, meta.ext) || meta.expectedPath;
  let fileSize = 0;
  try {
    if (fs.existsSync(foundPath)) fileSize = Number(fs.statSync(foundPath).size || 0);
  } catch (_) {}

  if (rawState === 'complete') {
    try { await project.DeleteRenderJob(key); } catch (_) {}
    renderJobs.delete(key);
    if (!fs.existsSync(foundPath) || fileSize <= 0) {
      return { ok: true, data: { jobId: key, status: 'error', outputPath: foundPath, error: 'Resolve finished without producing an output file.' } };
    }
    return { ok: true, data: { jobId: key, status: 'complete', percent: 100, outputPath: foundPath, fileExists: true, fileSize } };
  }

  if (rawState === 'failed' || rawState === 'cancelled') {
    try { await project.DeleteRenderJob(key); } catch (_) {}
    renderJobs.delete(key);
    return {
      ok: true,
      data: {
        jobId: key,
        status: rawState === 'cancelled' ? 'cancelled' : 'error',
        outputPath: foundPath,
        error: String(statusObj.Error || 'DaVinci Resolve render failed.'),
      },
    };
  }

  return {
    ok: true,
    data: {
      jobId: key,
      status: 'rendering',
      percent: Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : null,
      outputPath: foundPath,
      fileExists: fileSize > 0,
      fileSize,
    },
  };
}

async function cancelHostRender(jobId) {
  const key = String(jobId || '');
  const meta = renderJobs.get(key);
  if (meta) meta.cancelled = true;
  renderJobs.delete(key);
  const project = await getCurrentProject();
  if (project) {
    try {
      const statusObj = typeof project.GetRenderJobStatus === 'function'
        ? (await project.GetRenderJobStatus(key)) || {}
        : {};
      const jobState = String(statusObj.JobStatus || '').toLowerCase();
      if (jobState === 'rendering' && typeof project.StopRendering === 'function') {
        await project.StopRendering();
      }
    } catch (_) {}
    try { await project.DeleteRenderJob(key); } catch (_) {}
  }
  return { ok: true, data: { jobId: key, status: 'cancelled' } };
}

async function seekPlayhead(seconds, targetId) {
  const project = await getCurrentProject();
  if (!project) return { ok: false, error: 'Open a DaVinci Resolve project first.' };
  const timeline = await findTimeline(project, targetId);
  if (!timeline) return { ok: false, error: 'Open a timeline in DaVinci Resolve first.' };
  const reqS = helpers.parseTimecodeSeconds(seconds);
  if (reqS === null) return { ok: false, error: 'This is a general comment with no valid timestamp.' };

  if (typeof project.SetCurrentTimeline === 'function') {
    await project.SetCurrentTimeline(timeline);
  }
  const fps = helpers.parseFrameRate(await timeline.GetSetting('timelineFrameRate'));
  const { nominal, dropFrames } = helpers.nominalRate(fps);
  const startInfo = helpers.timecodeToFrames(await timeline.GetStartTimecode(), nominal, dropFrames);
  const targetTc = helpers.framesToTimecode(startInfo.frames + Math.round(reqS * fps), nominal, dropFrames, startInfo.useDrop);
  const ok = await timeline.SetCurrentTimecode(targetTc);
  if (!ok) return { ok: false, error: 'Resolve could not move the playhead to ' + targetTc + '.' };
  return { ok: true, data: { seekSeconds: Math.round(reqS * 1000) / 1000, timecode: targetTc } };
}

async function syncMarkers(comments, targetId) {
  const project = await getCurrentProject();
  if (!project) return { ok: false, error: 'Open a DaVinci Resolve project first.' };
  const timeline = await findTimeline(project, targetId);
  if (!timeline) return { ok: false, error: 'Open a timeline in DaVinci Resolve first.' };

  const fps = helpers.parseFrameRate(await timeline.GetSetting('timelineFrameRate'));
  const existing = new Set();
  const currentMarkers = (await timeline.GetMarkers()) || {};
  Object.values(currentMarkers).forEach((m) => {
    if (!m || typeof m !== 'object') return;
    const customData = String(m.customData || '');
    if (customData.indexOf('crewcut:') === 0) existing.add(customData);
    const note = String(m.note || '');
    const match = note.match(/\[cc:([^\]]+)\]/);
    if (match && match[1]) existing.add('crewcut:' + match[1]);
  });

  let added = 0;
  let skipped = 0;
  let skippedGeneral = 0;
  let failed = 0;
  const syncedIds = [];

  for (let i = 0; i < comments.length; i++) {
    const c = comments[i];
    if (!c) continue;
    const id = String(c.id || '').trim();
    if (!id) continue;
    const customData = 'crewcut:' + id;
    if (existing.has(customData)) {
      skipped++;
      syncedIds.push(id);
      continue;
    }
    const seconds = helpers.parseTimecodeSeconds(c.timecodeSeconds);
    if (seconds === null) {
      skippedGeneral++;
      continue;
    }
    const frameId = Math.round(seconds * fps);
    const author = String(c.author || c.authorName || 'Client').trim();
    const hasVoice = Boolean(c.voiceNoteUrl || c.voice_note_url);
    const imageUrls = Array.isArray(c.imageUrls) ? c.imageUrls : [];
    let body = String(c.text || c.body || '').trim();
    if (hasVoice) body = (body ? body + '\n' : '') + '[Voice Note in Review]';
    if (imageUrls.length > 0) {
      body = (body ? body + '\n' : '') + '[' + imageUrls.length + (imageUrls.length === 1 ? ' image' : ' images') + ' attached in Review]';
    }
    const note = body.slice(0, 1500) + (body ? '\n' : '') + '[cc:' + id + ']';
    const label = ('CrewCut: ' + author + (hasVoice ? ' [Voice]' : '')).slice(0, 80);
    const ok = await timeline.AddMarker(frameId, 'Cyan', label, note, 1, customData);
    if (ok) {
      added++;
      existing.add(customData);
      syncedIds.push(id);
    } else {
      failed++;
    }
  }

  return { ok: true, data: { added, skipped, skippedGeneral, failed, syncedIds } };
}

function statFileSync(filePath) {
  if (!filePath) return null;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return null;
    return { path: filePath, name: path.basename(filePath), sizeBytes: Number(st.size || 0) };
  } catch (_) {
    return null;
  }
}

function isFileUnlockedAsync(filePath) {
  return new Promise((resolve) => {
    fs.open(filePath, 'r+', (err, fd) => {
      if (!err) {
        fs.close(fd, () => resolve(true));
        return;
      }
      if (err.code === 'EBUSY' || err.code === 'EAGAIN' || err.code === 'ENOENT') {
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
}

function uploadFileStream(opts) {
  const o = opts || {};
  if (!o.filePath || !o.url || !helpers.isSafeHttpUrl(o.url, true)) {
    return Promise.reject(new Error('Invalid upload URL or file path.'));
  }
  const parsedUrl = new URL(o.url);
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : DEFAULT_UPLOAD_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const mod = parsedUrl.protocol === 'http:' ? http : https;
    const headers = {
      'Content-Type': o.contentType || 'application/octet-stream',
      'Content-Length': String(o.sizeBytes || 0),
    };
    if (o.apiKey && String(o.apiKey).trim()) {
      headers['x-crewcut-api-key'] = String(o.apiKey).trim();
    }
    let settled = false;
    let stream = null;
    let req = null;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (stream) { try { stream.destroy(); } catch (_) {} }
      if (err) {
        if (req) { try { req.destroy(); } catch (_) {} }
        reject(err);
      } else {
        resolve(val);
      }
    };
    req = mod.request({
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'http:' ? 80 : 443),
      path: parsedUrl.pathname + parsedUrl.search,
      method: o.method || 'PUT',
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', (e) => finish(e));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try { body = JSON.parse(raw); } catch (_) {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          finish(null, body || { success: true });
        } else {
          finish(new Error((body && body.error) || ('Upload failed (HTTP ' + res.statusCode + ')')));
        }
      });
    });
    req.setTimeout(timeoutMs, () => finish(new Error('File upload timed out.')));
    req.on('error', (e) => finish(e));
    stream = fs.createReadStream(o.filePath);
    stream.on('error', (e) => finish(e));
    stream.pipe(req);
  });
}

function sendTusEvent(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crewcut:tus-event', payload);
  }
}

function startNativeTusUpload(opts) {
  const o = opts || {};
  if (!o.filePath || !o.endpoint || !helpers.isSafeHttpUrl(o.endpoint, true)) {
    return Promise.reject(new Error('Invalid TUS upload endpoint or file path.'));
  }
  return new Promise((resolve, reject) => {
    let stream = null;
    let settled = false;
    try {
      stream = fs.createReadStream(o.filePath);
    } catch (err) {
      reject(err);
      return;
    }
    const upload = new tus.Upload(stream, {
      endpoint: o.endpoint,
      chunkSize: CHUNK_SIZE_BYTES,
      retryDelays: RETRY_DELAYS,
      uploadSize: o.sizeBytes,
      storeFingerprintForResuming: false,
      removeFingerprintOnSuccess: true,
      headers: o.authHeaders || {},
      metadata: {
        filename: o.fileName || path.basename(o.filePath),
        filetype: o.mimeType || 'video/mp4',
      },
      onError: (err) => {
        if (settled) return;
        settled = true;
        activeTusUploads.delete(o.id);
        try { stream.destroy(); } catch (_) {}
        reject(err || new Error('TUS upload failed.'));
      },
      onProgress: (bytesUploaded, bytesTotal) => {
        const total = bytesTotal || o.sizeBytes || 0;
        const percent = total > 0 ? Math.min(100, Math.round((bytesUploaded / total) * 100)) : 0;
        sendTusEvent({ id: o.id, type: 'progress', progress: { bytesUploaded, bytesTotal: total, percent } });
      },
      onSuccess: () => {
        if (settled) return;
        settled = true;
        activeTusUploads.delete(o.id);
        try { stream.destroy(); } catch (_) {}
        resolve({ ok: true });
      },
    });
    activeTusUploads.set(o.id, {
      upload,
      stream,
      title: o.title || '',
      cancel: async () => {
        if (settled) return;
        settled = true;
        activeTusUploads.delete(o.id);
        try { await upload.abort(false); } catch (_) {}
        try { stream.destroy(); } catch (_) {}
        const cancelErr = new Error('Upload cancelled.');
        cancelErr.code = 'CANCELLED';
        reject(cancelErr);
      },
    });
    upload.start();
  });
}

function registerIpc() {
  ipcMain.on('crewcut:getHostEnvironment', (event) => {
    event.returnValue = {
      inCep: true,
      host: 'RESOLVE',
      hostLabel: 'DaVinci Resolve',
      appVersion: '',
    };
  });
  ipcMain.on('crewcut:loadConfig', (event) => { event.returnValue = loadConfig(); });
  ipcMain.on('crewcut:saveConfig', (event, nextConfig) => { event.returnValue = saveConfig(nextConfig); });
  ipcMain.on('crewcut:readLocalMeta', (event) => {
    try {
      const raw = fs.readFileSync(path.join(__dirname, 'client', 'version.json'), 'utf8');
      const parsed = JSON.parse(raw);
      event.returnValue = parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      event.returnValue = null;
    }
  });
  ipcMain.on('crewcut:getTempRenderPath', (event, title, ext) => {
    const dir = path.join(os.tmpdir(), 'crewcut-renders');
    fs.mkdirSync(dir, { recursive: true });
    const suffix = ext && ext.charAt(0) === '.' ? ext : '.' + (ext || 'mp4');
    event.returnValue = path.join(dir, helpers.sanitizeFilename(title) + '-' + Date.now() + suffix);
  });
  ipcMain.on('crewcut:statFile', (event, fp) => { event.returnValue = statFileSync(fp); });
  ipcMain.on('crewcut:deleteFileSafe', (event, fp) => {
    try {
      if (fp && fs.existsSync(fp)) {
        fs.unlinkSync(fp);
        event.returnValue = true;
        return;
      }
    } catch (_) {}
    event.returnValue = false;
  });
  ipcMain.on('crewcut:pickFileDialog', (event, title) => {
    const picked = dialog.showOpenDialogSync(mainWindow, {
      title: title || 'Select project file',
      properties: ['openFile'],
    });
    event.returnValue = picked && picked.length > 0 ? statFileSync(picked[0]) : null;
  });
  ipcMain.on('crewcut:tus-control', (event, id, action) => {
    const entry = activeTusUploads.get(id);
    if (!entry) {
      event.returnValue = false;
      return;
    }
    if (action === 'pause') {
      entry.upload.abort(false);
      sendTusEvent({ id, type: 'phase', phase: 'paused', info: { title: entry.title } });
      event.returnValue = true;
      return;
    }
    if (action === 'resume') {
      sendTusEvent({ id, type: 'phase', phase: 'uploading', info: { title: entry.title } });
      entry.upload.start();
      event.returnValue = true;
      return;
    }
    event.returnValue = false;
  });

  ipcMain.handle('crewcut:tus-start', (_e, opts) => startNativeTusUpload(opts));
  ipcMain.handle('crewcut:tus-cancel', async (_e, id) => {
    const entry = activeTusUploads.get(id);
    if (entry) await entry.cancel();
  });
  ipcMain.handle('crewcut:statFileAsync', async (_e, fp) => {
    const info = statFileSync(fp);
    return info ? { exists: true, sizeBytes: info.sizeBytes } : { exists: false, sizeBytes: 0 };
  });
  ipcMain.handle('crewcut:isFileUnlockedAsync', (_e, fp) => isFileUnlockedAsync(fp));
  ipcMain.handle('crewcut:openExternalUrl', (_e, url) => {
    if (helpers.isSafeHttpUrl(url, false)) return shell.openExternal(url.trim());
    return undefined;
  });
  ipcMain.handle('crewcut:copyText', (_e, text) => {
    if (!text) return false;
    clipboard.writeText(String(text));
    return true;
  });
  ipcMain.handle('crewcut:uploadFileStream', (_e, opts) => uploadFileStream(opts));
  ipcMain.handle('crewcut:getHostContext', () => getHostContext());
  ipcMain.handle('crewcut:startHostRender', (_e, outputPath, workAreaOnly, targetId, renderSettingsMode) =>
    startHostRender(outputPath, workAreaOnly, targetId, renderSettingsMode)
  );
  ipcMain.handle('crewcut:getHostRenderStatus', (_e, jobId) => getHostRenderStatus(jobId));
  ipcMain.handle('crewcut:cancelHostRender', (_e, jobId) => cancelHostRender(jobId));
  ipcMain.handle('crewcut:seekPlayhead', (_e, seconds, targetId) => seekPlayhead(seconds, targetId));
  ipcMain.handle('crewcut:syncMarkers', (_e, comments, targetId) => syncMarkers(comments, targetId));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 440,
    height: 780,
    minWidth: 320,
    minHeight: 500,
    backgroundColor: '#111113',
    title: 'CrewCut',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (helpers.isSafeHttpUrl(url, false)) shell.openExternal(url.trim());
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!String(url || '').startsWith('file://')) {
      event.preventDefault();
      if (helpers.isSafeHttpUrl(url, false)) shell.openExternal(url.trim());
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });
  mainWindow.loadFile(path.join(__dirname, 'client', 'index.html'));
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
});

app.on('before-quit', () => {
  activeTusUploads.forEach((entry) => {
    try { entry.stream.destroy(); } catch (_) {}
  });
  activeTusUploads.clear();
  cleanupResolve();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
