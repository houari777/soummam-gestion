const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: '0.1.0',
  getDatabaseStatus: () => ipcRenderer.invoke('soummam:database-status'),
  sync: Object.freeze({
    status: () => ipcRenderer.invoke('soummam:sync:status'),
    createPairingCode: () => ipcRenderer.invoke('soummam:sync:create-code'),
    pair: args => ipcRenderer.invoke('soummam:sync:pair', args),
    syncNow: () => ipcRenderer.invoke('soummam:sync:now'),
    conflicts: () => ipcRenderer.invoke('soummam:sync:conflicts'),
    resolveConflict: (conflictId, action) => ipcRenderer.invoke('soummam:sync:resolve-conflict', { conflictId, action }),
    onProjectionUpdated: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('soummam:sync:projection-updated', listener);
      return () => ipcRenderer.removeListener('soummam:sync:projection-updated', listener);
    }
  }),
  storage: Object.freeze({
    all: () => ipcRenderer.invoke('soummam:storage:all'),
    seedIfEmpty: entries => ipcRenderer.invoke('soummam:storage:seed-if-empty', entries),
    set: (key, value) => ipcRenderer.sendSync('soummam:storage:set-sync', key, value),
    remove: key => ipcRenderer.sendSync('soummam:storage:remove-sync', key),
    clear: () => ipcRenderer.sendSync('soummam:storage:clear-sync')
  })
}));
