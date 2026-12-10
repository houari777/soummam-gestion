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
    retryConflict: conflictId => ipcRenderer.invoke('soummam:sync:resolve-conflict', { conflictId, action: 'retry' }),
    onProjectionUpdated: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('soummam:sync:projection-updated', listener);
      return () => ipcRenderer.removeListener('soummam:sync:projection-updated', listener);
    }
  }),
  catalogue: Object.freeze({ migrateLegacy: () => ipcRenderer.invoke('soummam:catalogue:migrate-legacy'), list: () => ipcRenderer.invoke('soummam:catalogue:list'), save: items => ipcRenderer.invoke('soummam:catalogue:save', items) }),
  suppliers: Object.freeze({ migrateLegacy: () => ipcRenderer.invoke('soummam:suppliers:migrate-legacy'), list: () => ipcRenderer.invoke('soummam:suppliers:list'), save: items => ipcRenderer.invoke('soummam:suppliers:save', items) }),
  supplierPayments: Object.freeze({
    migrateLegacy: () => ipcRenderer.invoke('soummam:suppliers:payments:migrate-legacy'),
    list: limit => ipcRenderer.invoke('soummam:suppliers:payments:list', limit),
    record: args => ipcRenderer.invoke('soummam:suppliers:payments:record', args)
  }),
  sales: Object.freeze({ createReturn: args => ipcRenderer.invoke('soummam:sales:create-return', args) }),
  cash: Object.freeze({
    currentSession: () => ipcRenderer.invoke('soummam:cash:current-session'),
    openSession: args => ipcRenderer.invoke('soummam:cash:open-session',args),
    listEntries: limit => ipcRenderer.invoke('soummam:cash:list-entries',limit),
    recordCollection: args => ipcRenderer.invoke('soummam:cash:record-collection',args),
    correctCollection: args => ipcRenderer.invoke('soummam:cash:correct-collection',args),
    reverseCollection: args => ipcRenderer.invoke('soummam:cash:reverse-collection',args),
    closeSession: args => ipcRenderer.invoke('soummam:cash:close-session',args)
  }),
  inventory: Object.freeze({
    migrateLegacyLots: () => ipcRenderer.invoke('soummam:inventory:migrate-legacy-lots'),
    balances: () => ipcRenderer.invoke('soummam:inventory:balances'),
    lots: limit => ipcRenderer.invoke('soummam:inventory:lots', limit),
    movements: limit => ipcRenderer.invoke('soummam:inventory:movements', limit),
    upsertItem: args => ipcRenderer.invoke('soummam:inventory:upsert-item', args),
    receive: args => ipcRenderer.invoke('soummam:inventory:receive', args),
    issue: args => ipcRenderer.invoke('soummam:inventory:issue', args),
    adjustStock: args => ipcRenderer.invoke('soummam:inventory:adjust-stock', args),
    returnToSupplier: args => ipcRenderer.invoke('soummam:inventory:return-supplier', args),
    supplierReturns: limit => ipcRenderer.invoke('soummam:inventory:supplier-returns', limit),
    inspectCustomerReturn: args => ipcRenderer.invoke('soummam:inventory:inspect-customer-return', args),
    customerReturnInspections: limit => ipcRenderer.invoke('soummam:inventory:customer-return-inspections', limit),
    stocktakes: limit => ipcRenderer.invoke('soummam:inventory:stocktakes', limit)
  }),
  storage: Object.freeze({
    all: () => ipcRenderer.invoke('soummam:storage:all'),
    seedIfEmpty: entries => ipcRenderer.invoke('soummam:storage:seed-if-empty', entries),
    set: (key, value) => ipcRenderer.sendSync('soummam:storage:set-sync', key, value),
    remove: key => ipcRenderer.sendSync('soummam:storage:remove-sync', key),
    clear: () => ipcRenderer.sendSync('soummam:storage:clear-sync')
  })
}));
