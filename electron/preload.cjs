const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: '0.1.0',
  getDatabaseStatus: () => ipcRenderer.invoke('soummam:database-status')
}));
