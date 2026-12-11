import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import {
  BACKUP_FORMAT, DEVICE_BACKUP_FORMAT, ENCRYPTED_BACKUP_FORMAT,
  MAX_BACKUP_BYTES, buildBackupPayload, filterBackupData,
} from '../src/lib/phase4.js';
import { newId, todayAlgiers } from '../src/lib/phase5.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow;
// Role reported by the renderer after local sign-in. Backup/restore menu
// actions are owner-only; this is application-level protection on this
// poste, not a boundary against someone with access to its files.
let sessionRole = null;
let sessionUsername = null;
const KNOWN_ROLES = new Set(['owner', 'purchases', 'sales', 'viewer']);

async function appendAuditInRenderer(action, details = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const entry = {
    id: newId('audit-'),
    at: new Date().toISOString(),
    actorId: null,
    actorUsername: sessionUsername || 'system',
    actorRole: sessionRole || 'system',
    action,
    entity: 'backup',
    entityId: null,
    reason: null,
    details,
  };
  try {
    await mainWindow.webContents.executeJavaScript(`
      (() => {
        const key = 'soummam-audit-log-v1';
        const raw = localStorage.getItem(key);
        let entries = [];
        if (raw) {
          try { entries = JSON.parse(raw); } catch { return false; }
          if (!Array.isArray(entries)) return false;
        }
        entries.unshift(${JSON.stringify(entry)});
        const archiveKey = 'soummam-audit-archive-v1';
        let archive = [];
        const rawArchive = localStorage.getItem(archiveKey);
        if (rawArchive) {
          try { archive = JSON.parse(rawArchive); } catch { return false; }
          if (!Array.isArray(archive)) return false;
        }
        if (entries.length > 2000) {
          archive = [...entries.slice(2000), ...archive];
          entries = entries.slice(0, 2000);
          localStorage.setItem(archiveKey, JSON.stringify(archive));
        }
        localStorage.setItem(key, JSON.stringify(entries));
        return true;
      })()
    `);
  } catch (error) {
    console.error('[Soummam] audit append failed:', error);
  }
}

async function requireOwner(actionLabel) {
  if (sessionRole === 'owner') return true;
  if (mainWindow) {
    await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      message: 'Action réservée au propriétaire.',
      detail: `${actionLabel} nécessite une session propriétaire. Connectez-vous avec le compte propriétaire, puis réessayez.`,
    });
  }
  return false;
}

const exportScript = `() => {
  const data = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    data[key] = localStorage.getItem(key);
  }
  return data;
}`;

// ------------------------------------------------------------- backups ---
// Phase 4. Manual export/restore live in the owner-only backup centre in
// the renderer (password dialog, AES-256-GCM encryption and structural
// validation in src/lib/phase4.js). This process only: shows file dialogs,
// reads/writes the chosen files atomically with restrictive permissions,
// wraps automatic daily backups and pre-restore safety snapshots with
// safeStorage (DPAPI on Windows) when available, and refuses every backup
// operation unless the signed-in session is the owner.
//
// safeStorage limits, stated in the UI/README too: it protects a backup
// file copied on its own; it does not protect against someone signed in
// to the same Windows account, and device backups restore only on the
// same device/account. Without safeStorage, automatic/safety files stay
// plain JSON with mode 0600 and are never labelled encrypted.

function safeStorageAvailable() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function backupDirectory() {
  return path.join(app.getPath('userData'), 'backups');
}

async function ensureBackupDirectory() {
  const dir = backupDirectory();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => {});
  return dir;
}

async function writeFileAtomic(filePath, contents) {
  const dir = path.dirname(filePath);
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`,
  );
  await fs.writeFile(tempPath, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => {});
    throw error;
  }
  await fs.chmod(filePath, 0o600).catch(() => {});
}

function protectWithDevice(payloadText, createdAt) {
  return JSON.stringify({
    format: DEVICE_BACKUP_FORMAT,
    version: 1,
    createdAt: createdAt || new Date().toISOString(),
    application: app.getName(),
    encryption: { algorithm: 'Electron safeStorage' },
    ciphertext: safeStorage.encryptString(payloadText).toString('base64'),
  }, null, 2);
}

async function pruneBackups(pattern, keep) {
  const dir = backupDirectory();
  const files = (await fs.readdir(dir).catch(() => []))
    .filter((name) => pattern.test(name))
    .sort()
    .reverse();
  for (const oldFile of files.slice(keep)) {
    await fs.unlink(path.join(dir, oldFile)).catch(() => {});
  }
}

async function createAutomaticBackup() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const data = await mainWindow.webContents.executeJavaScript(`(${exportScript})()`);
    if (!data || Object.keys(data).length === 0) return;
    const dir = await ensureBackupDirectory();
    const day = todayAlgiers();
    const protectedPath = path.join(dir, `Soummam-Gestion-auto-${day}.soummam-backup`);
    const plainPath = path.join(dir, `Soummam-Gestion-auto-${day}.json`);
    const exists = async (filePath) => fs.access(filePath).then(() => true, () => false);
    if (await exists(protectedPath)) return;
    const { data: restorableData } = filterBackupData(data);
    if (Object.keys(restorableData).length === 0) return;
    const payload = await buildBackupPayload(restorableData, {
      application: app.getName(),
      automatic: true,
    });
    if (safeStorageAvailable()) {
      await writeFileAtomic(protectedPath, protectWithDevice(JSON.stringify(payload), payload.createdAt));
      // Upgrade path: today's plain file from an older build is removed
      // only after its protected replacement is safely on disk.
      if (await exists(plainPath)) await fs.unlink(plainPath).catch(() => {});
    } else {
      if (await exists(plainPath)) return;
      console.warn('[Soummam] safeStorage unavailable: automatic backup is plain JSON with restrictive permissions.');
      await writeFileAtomic(plainPath, JSON.stringify(payload));
    }
    await pruneBackups(/^Soummam-Gestion-auto-\d{4}-\d{2}-\d{2}\.(json|soummam-backup)$/, 30);
  } catch (error) {
    console.error('Automatic Soummam backup failed:', error);
  }
}

function openBackupCentre(action) {
  return async () => {
    if (!mainWindow) return;
    if (!(await requireOwner(action === 'export' ? 'La sauvegarde manuelle' : 'La restauration'))) return;
    mainWindow.webContents.send('soummam:backup-action', action);
  };
}

function ownerIpc(event) {
  return Boolean(mainWindow)
    && event.sender === mainWindow.webContents
    && sessionRole === 'owner';
}

function registerBackupIpc() {
  ipcMain.handle('soummam:backup-status', async (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return null;
    const available = safeStorageAvailable();
    return {
      safeStorageAvailable: available,
      automaticProtection: available ? 'safeStorage' : 'plain',
      platform: process.platform,
    };
  });

  // The renderer encrypts; main only refuses anything that is not the
  // documented encrypted envelope, then writes the chosen file atomically.
  ipcMain.handle('soummam:backup-save-export', async (event, payload) => {
    if (!ownerIpc(event)) return { ok: false, error: 'owner-only' };
    const contents = payload?.contents;
    if (typeof contents !== 'string' || contents.length > MAX_BACKUP_BYTES) {
      return { ok: false, error: 'invalid-contents' };
    }
    try {
      const parsed = JSON.parse(contents);
      if (parsed?.format !== ENCRYPTED_BACKUP_FORMAT || parsed?.version !== 1) {
        return { ok: false, error: 'not-encrypted-backup' };
      }
    } catch {
      return { ok: false, error: 'invalid-contents' };
    }
    const defaultName = path.basename(String(payload?.fileName || 'Soummam-Gestion-backup.soummam-backup'));
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Sauvegarder les données chiffrées — Soummam Gestion',
      defaultPath: defaultName,
      filters: [{ name: 'Sauvegarde chiffrée Soummam', extensions: ['soummam-backup'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await writeFileAtomic(result.filePath, contents);
    return { ok: true, fileName: path.basename(result.filePath) };
  });

  // Pick + read only. Validation/decryption happen in the renderer before
  // anything is replaced; device backups are unwrapped here because only
  // the main process can use safeStorage.
  ipcMain.handle('soummam:backup-pick-restore', async (event) => {
    if (!ownerIpc(event)) return { ok: false, error: 'owner-only' };
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: 'Restaurer une sauvegarde',
      properties: ['openFile'],
      filters: [{ name: 'Sauvegarde Soummam', extensions: ['soummam-backup', 'json'] }],
    });
    if (choice.canceled || !choice.filePaths[0]) return { ok: false, canceled: true };
    const filePath = choice.filePaths[0];
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_BACKUP_BYTES) return { ok: false, error: 'file-too-large' };
    const raw = await fs.readFile(filePath, 'utf8');
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* renderer reports it */ }
    if (parsed?.format === DEVICE_BACKUP_FORMAT) {
      if (!safeStorageAvailable()) return { ok: false, error: 'device-backup-unavailable' };
      try {
        const contents = safeStorage.decryptString(Buffer.from(String(parsed.ciphertext || ''), 'base64'));
        return { ok: true, fileName: path.basename(filePath), contents, deviceUnwrapped: true };
      } catch {
        return { ok: false, error: 'device-backup-unreadable' };
      }
    }
    return { ok: true, fileName: path.basename(filePath), contents: raw, deviceUnwrapped: false };
  });

  // Pre-restore safety snapshot of the current data, written before the
  // renderer replaces anything. Protected with safeStorage when
  // available; otherwise plain JSON with restrictive permissions, and the
  // protection actually used is reported back for the audit entry.
  ipcMain.handle('soummam:backup-write-safety', async (event, payload) => {
    if (!ownerIpc(event)) return { ok: false, error: 'owner-only' };
    const contents = payload?.contents;
    if (typeof contents !== 'string' || contents.length > MAX_BACKUP_BYTES) {
      return { ok: false, error: 'invalid-contents' };
    }
    try {
      const parsed = JSON.parse(contents);
      if (parsed?.format !== BACKUP_FORMAT) return { ok: false, error: 'not-backup-payload' };
    } catch {
      return { ok: false, error: 'invalid-contents' };
    }
    const dir = await ensureBackupDirectory();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (safeStorageAvailable()) {
      const fileName = `Soummam-Gestion-pre-restore-${stamp}.soummam-backup`;
      await writeFileAtomic(path.join(dir, fileName), protectWithDevice(contents));
      await pruneBackups(/^Soummam-Gestion-pre-restore-.*\.(json|soummam-backup)$/, 10);
      return { ok: true, fileName, protection: 'safeStorage' };
    }
    const fileName = `Soummam-Gestion-pre-restore-${stamp}.json`;
    await writeFileAtomic(path.join(dir, fileName), contents);
    await pruneBackups(/^Soummam-Gestion-pre-restore-.*\.(json|soummam-backup)$/, 10);
    return { ok: true, fileName, protection: 'plain-restricted-permissions' };
  });
}

function installMenu() {
  const template = [
    {
      label: 'Fichier',
      submenu: [
        {
          label: sessionRole === 'owner' ? 'Sauvegarde chiffrée…' : 'Sauvegarde chiffrée… (propriétaire)',
          accelerator: 'Ctrl+Shift+S',
          enabled: sessionRole === 'owner',
          click: openBackupCentre('export'),
        },
        {
          label: sessionRole === 'owner' ? 'Restaurer une sauvegarde…' : 'Restaurer une sauvegarde… (propriétaire)',
          accelerator: 'Ctrl+Shift+R',
          enabled: sessionRole === 'owner',
          click: openBackupCentre('restore'),
        },
        { type: 'separator' },
        { role: 'quit', label: 'Quitter' }
      ]
    },
    { label: 'Édition', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'Affichage',
      submenu: [
        { role: 'reload' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'resetZoom' },
        // DevTools are a development-only diagnostic: never expose them in
        // the packaged app, where they would allow editing local data.
        ...(app.isPackaged
          ? []
          : [
              { type: 'separator' },
              { label: 'Outils de diagnostic', accelerator: 'Ctrl+Shift+I', click: () => mainWindow?.webContents.openDevTools({ mode: 'detach' }) },
            ]),
      ],
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      shell.openExternal(url).catch((error) => console.error('[Soummam] openExternal failed:', error));
    }
  } catch {
    // Ignore malformed URLs instead of navigating to them.
  }
}

function isAppUrl(url) {
  if (url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return true;
    // Vite development server only; never in the packaged app.
    return !app.isPackaged && parsed.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function guardNavigation(webContents) {
  // Print views use window.open('', '_blank') + document.write; allow that
  // blank window with the same locked-down preferences, but send every real
  // external link (WhatsApp, DVR, ...) to the system browser.
  webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    openExternal(url);
    return { action: 'deny' };
  });
  const blockExternalNavigation = (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  };
  webContents.on('will-navigate', blockExternalNavigation);
  webContents.on('will-redirect', blockExternalNavigation);
  webContents.on('will-attach-webview', (event) => event.preventDefault());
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
    // DevTools only in development, and only on explicit request.
    if (!app.isPackaged && process.env.SOUMMAM_OPEN_DEVTOOLS === '1') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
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

app.whenReady().then(() => {
  app.setAppUserModelId('dz.houari.soummamgestion');
  ipcMain.on('soummam:session-role', (event, payload) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    sessionRole = KNOWN_ROLES.has(payload?.role) ? payload.role : null;
    sessionUsername = typeof payload?.username === 'string'
      ? payload.username.slice(0, 64)
      : null;
    installMenu();
  });
  registerBackupIpc();
  // Guard every window, including print windows opened by the renderer.
  app.on('web-contents-created', (_event, contents) => guardNavigation(contents));
  installMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
