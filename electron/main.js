import { app, BrowserWindow, Menu, dialog, shell, safeStorage } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import { ipcMain } from 'electron';
import databaseModule from './database.cjs';
import syncModule from './sync-service.cjs';

const { openDatabase } = databaseModule;
const { createSyncService } = syncModule;
const require = createRequire(import.meta.url);
const packageMetadata = require('../package.json');
const workstationRole = ['admin', 'sales'].includes(packageMetadata.soummamWorkstationRole) ? packageMetadata.soummamWorkstationRole : 'combined';
const adminStorageKeys = new Set([
  'soummam-language',
  'soummam-nomenclature-v1',
  'soummam-suppliers-v1',
  'soummam-purchase-invoices-v1',
  'soummam-stock-lots-v1',
  'soummam-stock-movements-v1',
  'soummam-stock-counts-v1',
  'soummam-supplier-returns-v1',
  'soummam-supplier-payments-v1',
  'soummam-replica-sales-customers-v1',
  'soummam-replica-sales-orders-v1',
  'soummam-replica-sales-invoices-v1',
  'soummam-replica-sales-payments-v1',
  'soummam-replica-sales-credit-notes-v1',
  'soummam-replica-sales-credit-applications-v1',
  'soummam-replica-sales-returns-v1',
  'soummam-replica-sales-cash-ledger-v1',
  'soummam-replica-sales-cash-sessions-v1'
]);
const salesStorageKeys = new Set([
  'soummam-language',
  'soummam-sales-customers-v1',
  'soummam-sales-orders-v1',
  'soummam-sales-vehicles-v1',
  'soummam-sales-drivers-v1',
  'soummam-sales-invoices-v1',
  'soummam-sales-payments-v1',
  'soummam-sales-credit-notes-v1',
  'soummam-sales-credit-applications-v1',
  'soummam-sales-returns-v1',
  'soummam-sales-cash-ledger-v1',
  'soummam-sales-cash-sessions-v1',
  'soummam-delivery-routes-v1',
  'soummam-surveillance-config-v1',
  'soummam-surveillance-events-v1',
  'soummam-whatsapp-history-v1',
  'soummam-shared-catalog-v1',
  'soummam-shared-stock-v1'
]);
function filterStorageForWorkstation(data) {
  if (workstationRole === 'combined') return data;
  const allowed = workstationRole === 'admin' ? adminStorageKeys : salesStorageKeys;
  return Object.fromEntries(Object.entries(data).filter(([key]) => allowed.has(key)));
}
if (app.isPackaged && workstationRole !== 'combined') {
  const profileName = workstationRole === 'admin' ? 'Soummam-Gestion-Administration' : 'Soummam-Gestion-Ventes';
  app.setPath('userData', path.join(app.getPath('appData'), profileName));
}
let database;
let syncService;
let syncTimer;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow;

function assertTrustedRenderer(event) {
  const url = event.senderFrame?.url || event.sender.getURL();
  const trusted = app.isPackaged ? url.startsWith('file://') : /^http:\/\/127\.0\.0\.1:5173\//.test(url);
  if (!trusted) throw new Error('Untrusted renderer origin');
}

async function backupData() {
  if (!mainWindow) return;
  try {
    const data = Object.fromEntries(database.storage.all().map(row => [row.storage_key, row.storage_value]));
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Sauvegarder les données — Soummam Gestion',
      defaultPath: `Soummam-Gestion-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Sauvegarde Soummam', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return;
    const backup = {
      format: 'soummam-gestion-backup',
      version: 1,
      createdAt: new Date().toISOString(),
      application: app.getName(),
      data
    };
    await fs.writeFile(result.filePath, JSON.stringify(backup, null, 2), 'utf8');
    await dialog.showMessageBox(mainWindow, { type: 'info', message: 'Sauvegarde terminée.', detail: result.filePath });
  } catch (error) {
    await dialog.showMessageBox(mainWindow, { type: 'error', message: 'Échec de la sauvegarde.', detail: String(error) });
  }
}

async function createAutomaticBackup() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const data = Object.fromEntries(database.storage.all().map(row => [row.storage_key, row.storage_value]));
    if (!data || Object.keys(data).length === 0) return;
    const backupDir = path.join(app.getPath('userData'), 'backups');
    await fs.mkdir(backupDir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const filePath = path.join(backupDir, `Soummam-Gestion-auto-${day}.json`);
    try {
      await fs.access(filePath);
      return;
    } catch {
      // No backup exists for this day yet.
    }
    const backup = {
      format: 'soummam-gestion-backup',
      version: 1,
      createdAt: new Date().toISOString(),
      application: app.getName(),
      automatic: true,
      data
    };
    await fs.writeFile(filePath, JSON.stringify(backup), { encoding: 'utf8', flag: 'wx' });
    const files = (await fs.readdir(backupDir))
      .filter(name => /^Soummam-Gestion-auto-\\d{4}-\\d{2}-\\d{2}\\.json$/.test(name))
      .sort()
      .reverse();
    for (const oldFile of files.slice(30)) {
      await fs.unlink(path.join(backupDir, oldFile)).catch(() => {});
    }
  } catch (error) {
    console.error('Automatic Soummam backup failed:', error);
  }
}

async function restoreData() {
  if (!mainWindow) return;
  const choice = await dialog.showOpenDialog(mainWindow, {
    title: 'Restaurer une sauvegarde',
    properties: ['openFile'],
    filters: [{ name: 'Sauvegarde Soummam', extensions: ['json'] }]
  });
  if (choice.canceled || !choice.filePaths[0]) return;
  try {
    const raw = await fs.readFile(choice.filePaths[0], 'utf8');
    const backup = JSON.parse(raw);
    if (backup?.format !== 'soummam-gestion-backup' || backup?.version !== 1 || !backup.data || typeof backup.data !== 'object' || Array.isArray(backup.data)) {
      throw new Error('Fichier de sauvegarde non reconnu ou format incompatible.');
    }
    const confirmation = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Annuler', 'Restaurer'],
      defaultId: 0,
      cancelId: 0,
      message: 'Remplacer les données locales par cette sauvegarde ?',
      detail: 'Les données actuellement présentes sur ce poste seront remplacées. Faites une sauvegarde avant de continuer.'
    });
    if (confirmation.response !== 1) return;
    const safeData = {};
    for (const [key, value] of Object.entries(backup.data)) {
      if (typeof key !== 'string' || typeof value !== 'string') continue;
      safeData[key] = value;
    }
    database.storage.replaceAll(filterStorageForWorkstation(safeData));
    await dialog.showMessageBox(mainWindow, { type: 'info', message: 'Restauration terminée.', detail: 'Le programme va recharger les données restaurées.' });
    mainWindow.webContents.reload();
  } catch (error) {
    await dialog.showMessageBox(mainWindow, { type: 'error', message: 'Impossible de restaurer cette sauvegarde.', detail: String(error) });
  }
}

function installMenu() {
  const diagnostics = app.isPackaged ? [] : [{ label: 'Outils de diagnostic', accelerator: 'Ctrl+Shift+I', click: () => mainWindow?.webContents.openDevTools({ mode: 'detach' }) }];
  const template = [
    {
      label: 'Fichier',
      submenu: [
        { label: 'Sauvegarder les données…', accelerator: 'Ctrl+Shift+S', click: backupData },
        { label: 'Restaurer une sauvegarde…', accelerator: 'Ctrl+Shift+R', click: restoreData },
        { type: 'separator' },
        { role: 'quit', label: 'Quitter' }
      ]
    },
    { label: 'Édition', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Affichage', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, ...diagnostics] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: false,
    backgroundColor: '#f4f7f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank') return { action: 'allow' };
    if (/^https:\/\/(web\.whatsapp\.com|wa\.me)\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const trusted = app.isPackaged ? url.startsWith('file://') : /^http:\/\/127\.0\.0\.1:5173\//.test(url);
    if (!trusted) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[Soummam] did-fail-load:', { errorCode, errorDescription, validatedURL });
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Soummam] render-process-gone:', details);
  });
  mainWindow.webContents.on('console-message', (_event, details) => {
    if (details.level >= 2) console.error('[Soummam renderer]', details.message, 'line:', details.lineNumber);
  });
  mainWindow.webContents.once('did-finish-load', () => {
    createAutomaticBackup();
  });
  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (!app.isPackaged) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  app.setAppUserModelId(workstationRole === 'admin' ? 'dz.houari.soummamgestion.admin' : workstationRole === 'sales' ? 'dz.houari.soummamgestion.sales' : 'dz.houari.soummamgestion');
  database = openDatabase(app.getPath('userData'));
  if (workstationRole === 'admin' || workstationRole === 'sales') database.setWorkstationRole(workstationRole);
  syncService = createSyncService({
    database, safeStorage, displayName: app.getName(),
    onProjectionApplied: ({ targetKey, value }) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.webContents.send('soummam:sync:projection-updated', { targetKey, value });
    }
  });
  await syncService.start().catch(error => console.error('[SOUMMAM sync] start failed:', error));
  void syncService.syncNow().catch(error => console.error('[SOUMMAM sync] initial delivery failed:', error));
  syncTimer = setInterval(async () => {
    try {
      if (!syncService.status().listening) await syncService.start();
      await syncService.syncNow();
    } catch (error) { console.error('[SOUMMAM sync] retry failed:', error); }
  }, 20000);
  ipcMain.handle('soummam:database-status', event => { assertTrustedRenderer(event); return database.getStatus(); });
  ipcMain.handle('soummam:catalogue:migrate-legacy', event => { assertTrustedRenderer(event); return database.inventory.migrateLegacyCatalog(); });
  ipcMain.handle('soummam:suppliers:migrate-legacy', event => { assertTrustedRenderer(event); return database.inventory.suppliers.migrateLegacy(); });
  ipcMain.handle('soummam:suppliers:list', event => { assertTrustedRenderer(event); return database.inventory.suppliers.list(); });
  ipcMain.handle('soummam:suppliers:save', (event, items) => {
    assertTrustedRenderer(event);
    if (!Array.isArray(items) || items.length > 5000) throw new TypeError('Invalid supplier list');
    return database.inventory.suppliers.save(items);
  });
  ipcMain.handle('soummam:catalogue:list', event => { assertTrustedRenderer(event); return database.inventory.catalogItems(); });
  ipcMain.handle('soummam:catalogue:save', (event, items) => {
    assertTrustedRenderer(event);
    if (!Array.isArray(items) || items.length > 10000) throw new TypeError('Invalid product catalogue');
    return database.inventory.saveCatalog(items);
  });
  ipcMain.handle('soummam:inventory:migrate-legacy-lots', event => { assertTrustedRenderer(event); return database.inventory.migrateLegacyLots(); });
  ipcMain.handle('soummam:inventory:balances', event => { assertTrustedRenderer(event); return database.inventory.balances(); });
  ipcMain.handle('soummam:inventory:lots', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 5000)) throw new TypeError('Invalid inventory lot limit');
    return database.inventory.lots(limit);
  });
  ipcMain.handle('soummam:inventory:movements', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) throw new TypeError('Invalid inventory movement limit');
    return database.inventory.movements(limit);
  });
  ipcMain.handle('soummam:inventory:upsert-item', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.code !== 'string' || typeof args.name !== 'string' ||
        args.code.length > 80 || args.name.length > 200 || (args.unit !== undefined && (typeof args.unit !== 'string' || args.unit.length > 40))) throw new TypeError('Invalid inventory item');
    return database.inventory.upsertItem(args);
  });
  ipcMain.handle('soummam:inventory:receive', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.documentNumber !== 'string' || args.documentNumber.length > 80 ||
        !Array.isArray(args.lines) || args.lines.length < 1 || args.lines.length > 500) throw new TypeError('Invalid inventory receipt');
    return database.inventory.receive(args);
  });
  ipcMain.handle('soummam:inventory:adjust-stock', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.documentNumber !== 'string' || args.documentNumber.length > 80 || typeof args.code !== 'string' || args.code.length > 80 || !Number.isFinite(Number(args.physicalQuantity)) || Number(args.physicalQuantity) < 0) throw new TypeError('Invalid stocktake adjustment');
    return database.inventory.adjustStock(args);
  });
  ipcMain.handle('soummam:inventory:inspect-customer-return', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.returnId !== 'string' || args.returnId.length > 100 ||
        typeof args.returnNumber !== 'string' || args.returnNumber.length > 100 || !Array.isArray(args.lines) || args.lines.length < 1 || args.lines.length > 500) throw new TypeError('Invalid customer return inspection');
    return database.inventory.inspectCustomerReturn(args);
  });
  ipcMain.handle('soummam:inventory:customer-return-inspections', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) throw new TypeError('Invalid customer return inspection limit');
    return database.inventory.customerReturnInspections(limit);
  });
  ipcMain.handle('soummam:inventory:stocktakes', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) throw new TypeError('Invalid stocktake limit');
    return database.inventory.stocktakes(limit);
  });
  ipcMain.handle('soummam:inventory:return-supplier', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.documentNumber !== 'string' || args.documentNumber.length > 80 ||
        typeof args.invoiceNumber !== 'string' || typeof args.supplierName !== 'string' || typeof args.externalDocument !== 'string' ||
        !Array.isArray(args.lines) || args.lines.length < 1 || args.lines.length > 500) throw new TypeError('Invalid supplier return');
    return database.inventory.returnToSupplier(args);
  });
  ipcMain.handle('soummam:inventory:supplier-returns', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) throw new TypeError('Invalid supplier return limit');
    return database.inventory.supplierReturns(limit);
  });
  ipcMain.handle('soummam:suppliers:payments:migrate-legacy', event => { assertTrustedRenderer(event); return database.inventory.supplierPayments.migrateLegacy(); });
  ipcMain.handle('soummam:suppliers:payments:list', (event, limit) => {
    assertTrustedRenderer(event);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 5000)) throw new TypeError('Invalid supplier payment limit');
    return database.inventory.supplierPayments.list(limit);
  });
  ipcMain.handle('soummam:suppliers:payments:record', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object') throw new TypeError('Invalid supplier payment');
    return database.inventory.supplierPayments.record(args);
  });
  ipcMain.handle('soummam:inventory:issue', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.documentNumber !== 'string' || args.documentNumber.length > 80 ||
        !Array.isArray(args.lines) || args.lines.length < 1 || args.lines.length > 500) throw new TypeError('Invalid inventory issue');
    return database.inventory.issue(args);
  });
  ipcMain.handle('soummam:cash:current-session', event => { assertTrustedRenderer(event); return database.cash.currentSession(); });
  ipcMain.handle('soummam:cash:open-session', (event,args) => { assertTrustedRenderer(event); return database.cash.openSession(args); });
  ipcMain.handle('soummam:cash:list-entries', (event,limit) => { assertTrustedRenderer(event); return database.cash.listEntries(limit); });
  ipcMain.handle('soummam:cash:record-collection', (event,args) => { assertTrustedRenderer(event); return database.cash.recordCollection(args); });
  ipcMain.handle('soummam:cash:correct-collection', (event,args) => { assertTrustedRenderer(event); return database.cash.correctCollection(args); });
  ipcMain.handle('soummam:cash:reverse-collection', (event,args) => { assertTrustedRenderer(event); return database.cash.reverseCollection(args); });
  ipcMain.handle('soummam:cash:close-session', (event,args) => { assertTrustedRenderer(event); return database.cash.closeSession(args); });
  ipcMain.handle('soummam:sales:create-return', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || (typeof args.invoiceId !== 'string' && typeof args.invoiceId !== 'number') ||
        !Array.isArray(args.lines) || args.lines.length < 1 || args.lines.length > 500) throw new TypeError('Invalid customer return');
    return database.sales.createReturn(args);
  });
  ipcMain.handle('soummam:sync:status', event => { assertTrustedRenderer(event); return syncService.status(); });
  ipcMain.handle('soummam:sync:create-code', event => { assertTrustedRenderer(event); return syncService.createPairingCode(); });
  ipcMain.handle('soummam:sync:pair', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args !== 'object' || typeof args.remoteUrl !== 'string' || typeof args.code !== 'string' || args.remoteUrl.length > 300 || args.code.length > 100) throw new TypeError('Invalid pairing request');
    return syncService.pairWithPeer(args);
  });
  ipcMain.handle('soummam:sync:now', event => { assertTrustedRenderer(event); return syncService.syncNow(); });
  ipcMain.handle('soummam:sync:conflicts', event => { assertTrustedRenderer(event); return database.sync.conflicts(); });
  ipcMain.handle('soummam:sync:resolve-conflict', (event, args) => {
    assertTrustedRenderer(event);
    if (!args || typeof args.conflictId !== 'string' || args.conflictId.length > 80 ||
        args.action !== 'retry') throw new TypeError('Invalid conflict action');
    return database.sync.retryConflict(args.conflictId);
  });
  ipcMain.handle('soummam:storage:all', event => { assertTrustedRenderer(event); return database.storage.all(); });
  ipcMain.handle('soummam:storage:seed-if-empty', (event, entries) => {
    assertTrustedRenderer(event);
    if (!entries || typeof entries !== 'object' || Array.isArray(entries) || Object.keys(entries).length > 5000) throw new TypeError('Invalid legacy storage snapshot');
    for (const [key, value] of Object.entries(entries)) {
      if (typeof key !== 'string' || !key || key.length > 240 || typeof value !== 'string' || value.length > 10_000_000) throw new TypeError('Invalid legacy storage entry');
    }
    return database.storage.seedIfEmpty(filterStorageForWorkstation(entries));
  });
  ipcMain.on('soummam:storage:set-sync', (event, key, value) => {
    assertTrustedRenderer(event);
    if (typeof key !== 'string' || !key || key.length > 240 || typeof value !== 'string' || value.length > 10_000_000) throw new TypeError('Invalid local storage entry');
    database.storage.set(key, value);
    event.returnValue = true;
  });
  ipcMain.on('soummam:storage:remove-sync', (event, key) => {
    assertTrustedRenderer(event);
    if (typeof key !== 'string' || !key || key.length > 240) throw new TypeError('Invalid local storage key');
    database.storage.remove(key);
    event.returnValue = true;
  });
  ipcMain.on('soummam:storage:clear-sync', event => { assertTrustedRenderer(event); database.storage.clear(); event.returnValue = true; });
  installMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => { if (syncTimer) clearInterval(syncTimer); if (syncService) syncService.close(); if (database) database.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
