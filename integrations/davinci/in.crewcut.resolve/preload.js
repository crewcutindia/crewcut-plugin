'use strict';

const { contextBridge, ipcRenderer } = require('electron/renderer');

const tusListeners = new Map();

ipcRenderer.on('crewcut:tus-event', (_event, payload) => {
  if (!payload || !payload.id) return;
  const handlers = tusListeners.get(payload.id);
  if (!handlers) return;
  if (payload.type === 'phase' && typeof handlers.onPhase === 'function') {
    handlers.onPhase(payload.phase, payload.info);
  } else if (payload.type === 'progress' && typeof handlers.onProgress === 'function') {
    handlers.onProgress(payload.progress);
  }
});

function nextTransferId() {
  return 'tus-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

const resolveBridge = {
  getCepRuntime: () => null,
  getNodeRequire: () => null,
  getHostEnvironment: () => ipcRenderer.sendSync('crewcut:getHostEnvironment'),
  evalScript: () => Promise.resolve({ ok: false, error: 'ExtendScript is not used in DaVinci Resolve.', code: 'NO_CEP_HOST' }),
  getHostContext: () => ipcRenderer.invoke('crewcut:getHostContext'),
  toFsPath: (rawPath) => String(rawPath || '').trim(),
  loadConfig: () => ipcRenderer.sendSync('crewcut:loadConfig'),
  saveConfig: (nextConfig) => ipcRenderer.sendSync('crewcut:saveConfig', nextConfig),
  readLocalMeta: () => ipcRenderer.sendSync('crewcut:readLocalMeta'),
  openExternalUrl: (url) => ipcRenderer.invoke('crewcut:openExternalUrl', url),
  copyText: (text) => ipcRenderer.invoke('crewcut:copyText', text),
  pickFileDialog: (title) => ipcRenderer.sendSync('crewcut:pickFileDialog', title),
  uploadFileStream: (opts) => ipcRenderer.invoke('crewcut:uploadFileStream', {
    url: opts && opts.url,
    method: opts && opts.method,
    apiKey: opts && opts.apiKey,
    contentType: opts && opts.contentType,
    filePath: opts && opts.filePath,
    sizeBytes: opts && opts.sizeBytes,
    timeoutMs: opts && opts.timeoutMs,
  }),
  getTempRenderPath: (title, ext) => ipcRenderer.sendSync('crewcut:getTempRenderPath', title, ext),
  statFile: (filePath) => ipcRenderer.sendSync('crewcut:statFile', filePath),
  statFileAsync: (filePath) => ipcRenderer.invoke('crewcut:statFileAsync', filePath),
  isFileUnlockedAsync: (filePath) => ipcRenderer.invoke('crewcut:isFileUnlockedAsync', filePath),
  findH264PresetAsync: () => Promise.resolve(''),
  deleteFileSafe: (filePath) => ipcRenderer.sendSync('crewcut:deleteFileSafe', filePath),
  createNodeReadStream: () => null,
  getNodeTus: () => null,
  startHostRender: (outputPath, workAreaOnly, targetId, _presetPath, renderSettingsMode) =>
    ipcRenderer.invoke(
      'crewcut:startHostRender',
      outputPath,
      Boolean(workAreaOnly),
      String(targetId || ''),
      String(renderSettingsMode || 'crewcut')
    ),
  getHostRenderStatus: (jobId) => ipcRenderer.invoke('crewcut:getHostRenderStatus', String(jobId || '')),
  cancelHostRender: (jobId) => ipcRenderer.invoke('crewcut:cancelHostRender', String(jobId || '')),
  seekPlayhead: (seconds, targetId) => ipcRenderer.invoke('crewcut:seekPlayhead', Number(seconds || 0), String(targetId || '')),
  syncMarkers: (comments, targetId) => ipcRenderer.invoke('crewcut:syncMarkers', Array.isArray(comments) ? comments : [], String(targetId || '')),
  startNativeTusUpload: (opts, onPhase, onProgress) => {
    const id = nextTransferId();
    let paused = false;
    tusListeners.set(id, { onPhase, onProgress });
    const promise = ipcRenderer
      .invoke('crewcut:tus-start', {
        id,
        endpoint: opts.endpoint,
        authHeaders: opts.authHeaders,
        filePath: opts.filePath,
        fileName: opts.fileName,
        mimeType: opts.mimeType,
        sizeBytes: opts.sizeBytes,
        title: opts.title,
      })
      .finally(() => {
        tusListeners.delete(id);
      });
    return {
      promise,
      isPaused: () => paused,
      pause: () => {
        paused = true;
        return ipcRenderer.sendSync('crewcut:tus-control', id, 'pause');
      },
      resume: () => {
        paused = false;
        return ipcRenderer.sendSync('crewcut:tus-control', id, 'resume');
      },
      cancel: () => {
        return ipcRenderer.invoke('crewcut:tus-cancel', id);
      },
    };
  },
};

contextBridge.exposeInMainWorld('CrewCutResolve', resolveBridge);
