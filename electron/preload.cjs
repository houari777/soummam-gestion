const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: '0.1.0',
  getDatabaseStatus: () => ipcRenderer.invoke('soummam:database-status'),
  storage: Object.freeze({
    all: () => ipcRenderer.invoke('soummam:storage:all'),
    seedIfEmpty: entries => ipcRenderer.invoke('soummam:storage:seed-if-empty', entries),
    set: (key, value) => ipcRenderer.sendSync('soummam:storage:set-sync', key, value),
    replaceAll: entries => ipcRenderer.invoke('soummam:storage:replace-all', entries),
    remove: key => ipcRenderer.sendSync('soummam:storage:remove-sync', key),
    clear: () => ipcRenderer.sendSync('soummam:storage:clear-sync')
  }),
  setWorkstationRole: role => ipcRenderer.invoke('soummam:workstation:set-role', role)
}));
