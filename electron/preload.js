'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.invoke('app:info'),
  pickVideos: () => ipcRenderer.invoke('media:pick'),
  ingest: (paths) => ipcRenderer.invoke('media:ingest', paths),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },
  exists: (target) => ipcRenderer.invoke('fs:exists', target),
  fileUrl: (target) => ipcRenderer.invoke('file:url', target),
  exportRun: (payload) => ipcRenderer.invoke('export:run', payload),
  exportCancel: () => ipcRenderer.invoke('export:cancel'),
  reveal: (target) => ipcRenderer.invoke('shell:reveal', target),
  onExportProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('export:progress', handler);
    return () => ipcRenderer.removeListener('export:progress', handler);
  },
});
