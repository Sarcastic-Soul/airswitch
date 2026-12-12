// Sandboxed preload, bundled by esbuild into dist/preload.cjs.
// 1. The SmartSpectra bridge (exposes window.__smartspectraBridge for the renderer SDK).
// 2. A small window.airswitch API for config and session logs.
require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('airswitch', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  speak: (text) => ipcRenderer.invoke('speak', String(text)),
  keepAwake: (on) => ipcRenderer.invoke('keep-awake', !!on),
  log: {
    open: () => ipcRenderer.invoke('log:open'),
    append: (id, text) => ipcRenderer.send('log:append', id, text),
    close: (id) => ipcRenderer.invoke('log:close', id),
  },
});
