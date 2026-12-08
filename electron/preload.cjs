const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: '0.1.0',
  getDatabaseStatus: () => ipcRenderer.invoke('soummam:database-status'),
  storage: Object.freeze({
    all: () => ipcRenderer.invoke('soummam:storage:all'),
    seedIfEmpty: entries => ipcRenderer.invoke('soummam:storage:seed-if-empty', entries),
    set: (key, value) => ipcRenderer.invoke('soummam:storage:set', key, value),
    replaceAll: entries => ipcRenderer.invoke('soummam:storage:replace-all', entries),
    remove: key => ipcRenderer.invoke('soummam:storage:remove', key),
    clear: () => ipcRenderer.invoke('soummam:storage:clear')
  }),
  setWorkstationRole: role => ipcRenderer.invoke('soummam:workstation:set-role', role)
}));
