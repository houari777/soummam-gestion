import { app, BrowserWindow, Menu, dialog, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
const APP_NAME = 'Soummam Gestion';
// Matches only the automatic daily backups created by createAutomaticBackup().
const AUTO_BACKUP_PATTERN = /^Soummam-Gestion-auto-\d{4}-\d{2}-\d{2}\.json$/;
let mainWindow;

const exportScript = `() => {
  const data = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    data[key] = localStorage.getItem(key);
  }
  return data;
}`;

function backupDir() {
  return path.join(app.getPath('userData'), 'backups');
}

async function readLocalData() {
  return mainWindow.webContents.executeJavaScript(`(${exportScript})()`);
}

function buildBackup(data, automatic) {
  return {
    format: 'soummam-gestion-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    application: app.getName(),
    ...(automatic ? { automatic: true } : {}),
    data
  };
}

async function backupData() {
  if (!mainWindow) return;
  try {
    const data = await readLocalData();
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Sauvegarder les données — Soummam Gestion',
      defaultPath: `Soummam-Gestion-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Sauvegarde Soummam', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return;
    await fs.writeFile(result.filePath, JSON.stringify(buildBackup(data, false), null, 2), 'utf8');
    await dialog.showMessageBox(mainWindow, { type: 'info', message: 'Sauvegarde terminée.', detail: result.filePath });
  } catch (error) {
    await dialog.showMessageBox(mainWindow, { type: 'error', message: 'Échec de la sauvegarde.', detail: String(error) });
  }
}

async function pruneAutomaticBackups() {
  const names = (await fs.readdir(backupDir())).filter(name => AUTO_BACKUP_PATTERN.test(name)).sort().reverse();
  for (const oldFile of names.slice(30)) {
    await fs.unlink(path.join(backupDir(), oldFile)).catch(() => {});
  }
}

async function createAutomaticBackup() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const data = await readLocalData();
    if (!data || Object.keys(data).length === 0) return;
    await fs.mkdir(backupDir(), { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const filePath = path.join(backupDir(), `Soummam-Gestion-auto-${day}.json`);
    try {
      await fs.access(filePath);
      return; // Today's backup already exists.
    } catch {
      // No backup for today yet.
    }
    await fs.writeFile(filePath, JSON.stringify(buildBackup(data, true)), { encoding: 'utf8', flag: 'wx' });
    await pruneAutomaticBackups();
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
      detail: 'Une copie de l’état actuel sera créée automatiquement dans le dossier « backups » avant la restauration.'
    });
    if (confirmation.response !== 1) return;

    // Keep a copy of the current state before touching anything.
    const current = await readLocalData();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await fs.mkdir(backupDir(), { recursive: true });
    await fs.writeFile(path.join(backupDir(), `Soummam-Gestion-avant-restauration-${stamp}.json`), JSON.stringify(buildBackup(current, false), null, 2), 'utf8');

    const safeData = {};
    for (const [key, value] of Object.entries(backup.data)) {
      if (typeof key !== 'string' || typeof value !== 'string') continue;
      safeData[key] = value;
    }
    const serialized = JSON.stringify(safeData);
    // Replace all keys; if any write fails, put the previous state back.
    const result = await mainWindow.webContents.executeJavaScript(`
      (() => {
        const restored = JSON.parse(${JSON.stringify(serialized)});
        const previous = {};
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          previous[key] = localStorage.getItem(key);
        }
        try {
          for (const key of Object.keys(localStorage)) localStorage.removeItem(key);
          for (const [key, value] of Object.entries(restored)) localStorage.setItem(key, value);
          return true;
        } catch (error) {
          for (const key of Object.keys(localStorage)) localStorage.removeItem(key);
          for (const [key, value] of Object.entries(previous)) localStorage.setItem(key, value);
          return String(error);
        }
      })()
    `);
    if (result !== true) throw new Error('Restauration annulée, l’état précédent a été rétabli : ' + result);

    await dialog.showMessageBox(mainWindow, { type: 'info', message: 'Restauration terminée.', detail: 'Le programme va recharger les données restaurées.' });
    mainWindow.webContents.reload();
  } catch (error) {
    await dialog.showMessageBox(mainWindow, { type: 'error', message: 'Impossible de restaurer cette sauvegarde.', detail: String(error) });
  }
}

function installMenu() {
  const viewItems = [
    { role: 'reload' },
    { role: 'togglefullscreen' },
    { type: 'separator' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { role: 'resetZoom' }
  ];
  // Developer tools are available only during development, never in the installed app.
  if (!app.isPackaged) {
    viewItems.push({ type: 'separator' }, { label: 'Outils de diagnostic', accelerator: 'Ctrl+Shift+I', click: () => mainWindow?.webContents.openDevTools({ mode: 'detach' }) });
  }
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
    { label: 'Affichage', submenu: viewItems }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isAllowedNavigation(url) {
  return url.startsWith('file://') || (!app.isPackaged && url.startsWith(DEV_URL));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: false,
    title: APP_NAME,
    backgroundColor: '#f4f7f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Links to web pages open in the default browser, never inside the app window.
  // Blank windows are kept because the print pages are created that way.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url === '') return { action: 'allow' };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });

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

  if (!app.isPackaged) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  app.setAppUserModelId('dz.houari.soummamgestion');
  installMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
