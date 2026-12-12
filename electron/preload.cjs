const { contextBridge, ipcRenderer } = require('electron');

// Minimal bridge: app info, telling the main process which role is signed
// in (so the File menu can restrict backup/restore to the owner), and the
// narrow owner-only backup file operations. The main process re-checks the
// owner session on every backup channel; no general data or filesystem
// access is exposed to the renderer through this bridge. The backup
// password never crosses this bridge: encryption happens in the renderer
// and only the encrypted envelope is handed over for saving.
contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: '0.1.0',
  setSessionRole: (role, username) => {
    ipcRenderer.send('soummam:session-role', { role: role || null, username: username || null });
  },
  backup: Object.freeze({
    status: () => ipcRenderer.invoke('soummam:backup-status'),
    saveExport: (payload) => ipcRenderer.invoke('soummam:backup-save-export', payload),
    pickRestore: () => ipcRenderer.invoke('soummam:backup-pick-restore'),
    writeSafety: (payload) => ipcRenderer.invoke('soummam:backup-write-safety', payload),
    onAction: (listener) => {
      const handler = (_event, action) => listener(action);
      ipcRenderer.on('soummam:backup-action', handler);
      return () => ipcRenderer.removeListener('soummam:backup-action', handler);
    },
  }),
  // SQLite storage owned by the main process. Synchronous IPC keeps the
  // renderer's synchronous data-layer API; payloads are validated and
  // size-limited in the main process, and no SQL or file path crosses.
  storage: Object.freeze({
    status: () => ipcRenderer.sendSync('soummam:storage-status'),
    snapshot: () => ipcRenderer.sendSync('soummam:storage-snapshot'),
    writeMany: (entries) => ipcRenderer.sendSync('soummam:storage-write-many', entries),
    replaceAll: (data) => ipcRenderer.sendSync('soummam:storage-replace-all', data),
    importLegacy: (data) => ipcRenderer.sendSync('soummam:storage-import-legacy', data),
  }),
  // PDF report export: the renderer sends escaped, script-free report
  // HTML; the main process re-checks the owner session, shows the save
  // dialog and renders printToPDF with JavaScript disabled.
  exportPdf: Object.freeze({
    save: (payload) => ipcRenderer.invoke('soummam:export-pdf', payload),
  }),
  sync: Object.freeze({
    status: () => ipcRenderer.invoke('soummam:sync-status'),
    configure: (payload) => ipcRenderer.invoke('soummam:sync-configure', payload),
    test: () => ipcRenderer.invoke('soummam:sync-test'),
    request: (payload) => ipcRenderer.invoke('soummam:sync-request', payload),
  }),
}));
