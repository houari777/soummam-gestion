import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import {
  BACKUP_FORMAT, DEVICE_BACKUP_FORMAT, ENCRYPTED_BACKUP_FORMAT,
  MAX_BACKUP_BYTES, buildBackupPayload, filterBackupData,
} from '../src/lib/phase4.js';
import { newId, todayAlgiers } from '../src/lib/phase5.js';
import { getPostConfig, resolvePost, setCurrentPost } from '../src/lib/post.js';
import {
  DEFAULT_SYNC_PORT, createSyncServer, hashPairingCode, isPrivateIpv4,
  lanAddresses, listenOnLan, syncRequest,
} from './sync-server.js';
import { openSqliteStore } from './sqlite-store.js';

// Which split program is this? Build-time electron/post-config.json (written
// by scripts/dist-post.mjs), or SOUMMAM_POST in development.
function detectPost() {
  if (process.env.SOUMMAM_POST) return resolvePost(process.env.SOUMMAM_POST);
  try {
    const raw = fsSync.readFileSync(path.join(__dirname, 'post-config.json'), 'utf8');
    return resolvePost(JSON.parse(raw)?.post);
  } catch {
    return 'purchasing';
  }
}
const POST = detectPost();
setCurrentPost(POST);
const POST_CONFIG = getPostConfig(POST);
const BACKUP_SLUG = POST === 'purchasing' ? 'Soummam-Achats-Stock' : 'Soummam-Ventes-Distribution';
app.setName(POST_CONFIG.productName);
{
  const userData = path.join(app.getPath('appData'), POST_CONFIG.userDataDir);
  // One-time profile migration: if this split program has no local storage
  // yet but the unified Soummam Gestion profile exists, copy its Chromium
  // local storage so the renderer can migrate the legacy keys into this
  // post's namespace. Legacy profile is left untouched.
  try {
    const targetStorage = path.join(userData, 'Local Storage');
    if (!fsSync.existsSync(targetStorage)) {
      for (const legacyName of ['soummam-gestion', 'Soummam Gestion']) {
        const legacyStorage = path.join(app.getPath('appData'), legacyName, 'Local Storage');
        if (legacyName !== POST_CONFIG.userDataDir && fsSync.existsSync(legacyStorage)) {
          fsSync.mkdirSync(userData, { recursive: true });
          fsSync.cpSync(legacyStorage, targetStorage, { recursive: true });
          break;
        }
      }
    }
  } catch (error) {
    console.error('[Soummam] legacy profile copy failed:', error);
  }
  app.setPath('userData', userData);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow;
// Role reported by the renderer after local sign-in. Backup/restore menu
// actions are owner-only; this is application-level protection on this
// poste, not a boundary against someone with access to its files.
let sessionRole = null;
let sessionUsername = null;
const KNOWN_ROLES = new Set(['owner', 'purchases', 'sales', 'viewer']);

// Audit entries from the main process go straight into the SQLite
// database (one transaction with archive overflow), never localStorage.
let store = null;

async function appendAuditInRenderer(action, details = {}, entity = 'backup') {
  if (!store) return;
  const entry = {
    id: newId('audit-'),
    at: new Date().toISOString(),
    actorId: null,
    actorUsername: sessionUsername || 'system',
    actorRole: sessionRole || 'system',
    action,
    entity,
    entityId: null,
    reason: null,
    details,
  };
  try {
    const parse = (raw) => {
      if (!raw) return [];
      const value = JSON.parse(raw);
      if (!Array.isArray(value)) throw new Error('audit-not-a-collection');
      return value;
    };
    let entries = [entry, ...parse(store.getRaw('soummam-audit-log-v1'))];
    let archive = parse(store.getRaw('soummam-audit-archive-v1'));
    const batch = [];
    if (entries.length > 2000) {
      archive = [...entries.slice(2000), ...archive];
      entries = entries.slice(0, 2000);
      batch.push(['soummam-audit-archive-v1', JSON.stringify(archive)]);
    }
    batch.push(['soummam-audit-log-v1', JSON.stringify(entries)]);
    store.writeRawMany(batch);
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
  if (!store) return;
  try {
    const data = store.snapshotRaw();
    if (!data || Object.keys(data).length === 0) return;
    const dir = await ensureBackupDirectory();
    const day = todayAlgiers();
    const protectedPath = path.join(dir, `${BACKUP_SLUG}-auto-${day}.soummam-backup`);
    const plainPath = path.join(dir, `${BACKUP_SLUG}-auto-${day}.json`);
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
    await pruneBackups(/^Soummam-(?:Achats-Stock|Ventes-Distribution|Gestion)-auto-\d{4}-\d{2}-\d{2}\.(json|soummam-backup)$/, 30);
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
    const defaultName = path.basename(String(payload?.fileName || `${BACKUP_SLUG}-backup.soummam-backup`));
    const result = await dialog.showSaveDialog(mainWindow, {
      title: `Sauvegarder les données chiffrées — ${POST_CONFIG.productName}`,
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
      const fileName = `${BACKUP_SLUG}-pre-restore-${stamp}.soummam-backup`;
      await writeFileAtomic(path.join(dir, fileName), protectWithDevice(contents));
      await pruneBackups(/^Soummam-(?:Achats-Stock|Ventes-Distribution|Gestion)-pre-restore-.*\.(json|soummam-backup)$/, 10);
      return { ok: true, fileName, protection: 'safeStorage' };
    }
    const fileName = `${BACKUP_SLUG}-pre-restore-${stamp}.json`;
    await writeFileAtomic(path.join(dir, fileName), contents);
    await pruneBackups(/^Soummam-(?:Achats-Stock|Ventes-Distribution|Gestion)-pre-restore-.*\.(json|soummam-backup)$/, 10);
    return { ok: true, fileName, protection: 'plain-restricted-permissions' };
  });
}

// ------------------------------------------------------- PDF reports ---
// Real PDF export: the renderer builds a script-free, fully escaped
// report document (src/lib/export.js buildReportHtml) and sends the
// HTML here. This process re-checks the sender and the signed-in
// session — report export is the 'export.sensitive' capability, which
// only the owner role holds (src/lib/access.js) — validates the HTML
// (size cap, no scripts/frames/forms/external resources), asks where
// to save, then renders it in a hidden window with JavaScript disabled
// and writes printToPDF output atomically. Success is audited here;
// the renderer audits its browser print fallback itself.
const MAX_PDF_HTML_CHARS = 2000000;
let pdfExportInFlight = false;

function registerExportIpc() {
  ipcMain.handle('soummam:export-pdf', async (event, payload) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) {
      return { ok: false, error: 'unknown-sender' };
    }
    if (sessionRole !== 'owner') return { ok: false, error: 'export-not-allowed' };
    const html = payload?.html;
    if (typeof html !== 'string' || !html.trimStart().toLowerCase().startsWith('<!doctype html')) {
      return { ok: false, error: 'invalid-html' };
    }
    if (html.length > MAX_PDF_HTML_CHARS) return { ok: false, error: 'report-too-large' };
    if (/<\s*(script|iframe|object|embed|form|base|link)\b/i.test(html)
      || /javascript\s*:/i.test(html)
      || /\son\w+\s*=/i.test(html)
      || /(?:src|href)\s*=\s*["']\s*(?:https?:|file:|\/\/)/i.test(html)
      || /http-equiv\s*=\s*["']?\s*refresh/i.test(html)) {
      return { ok: false, error: 'unsafe-html' };
    }
    if (pdfExportInFlight) return { ok: false, error: 'export-in-progress' };

    const reportKind = /^[a-z][a-z-]{0,39}$/.test(String(payload?.reportKind || ''))
      ? String(payload.reportKind)
      : 'report';
    let defaultName = path.basename(String(payload?.fileName || 'soummam-rapport.pdf'))
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
      .slice(0, 120) || 'soummam-rapport.pdf';
    if (!defaultName.toLowerCase().endsWith('.pdf')) defaultName += '.pdf';

    const choice = await dialog.showSaveDialog(mainWindow, {
      title: `Exporter le rapport PDF — ${POST_CONFIG.productName}`,
      defaultPath: defaultName,
      filters: [{ name: 'Document PDF', extensions: ['pdf'] }],
    });
    if (choice.canceled || !choice.filePath) return { ok: false, canceled: true };
    const filePath = choice.filePath.toLowerCase().endsWith('.pdf')
      ? choice.filePath
      : `${choice.filePath}.pdf`;

    pdfExportInFlight = true;
    const printWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
        webSecurity: true,
      },
    });
    try {
      const dataUrl = `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
      await printWindow.loadURL(dataUrl);
      const pdf = await printWindow.webContents.printToPDF({
        landscape: payload?.orientation === 'landscape',
        printBackground: true,
        pageSize: 'A4',
        preferCSSPageSize: true,
        margins: { marginType: 'none' },
      });
      if (!pdf?.length) return { ok: false, error: 'pdf-generation-failed' };
      await writeFileAtomic(filePath, pdf);
      const fileName = path.basename(filePath);
      await appendAuditInRenderer('export.sensitive', {
        format: 'pdf', reportKind, fileName, bytes: pdf.length,
      }, 'report');
      return { ok: true, fileName, bytes: pdf.length };
    } catch (error) {
      console.error('[Soummam] PDF export failed:', error);
      return { ok: false, error: 'pdf-generation-failed' };
    } finally {
      pdfExportInFlight = false;
      if (!printWindow.isDestroyed()) printWindow.destroy();
    }
  });
}

// --------------------------------------------------------- LAN sync -----
// Purchasing hosts the sync server, sales connects as client. Pairing code:
// server stores only a scrypt hash; client stores it encrypted with
// safeStorage (DPAPI on Windows) or, when the vault is unavailable, in
// memory for this launch only. Configuration is owner-only; running a sync
// requires a signed-in session. The code itself is never logged or audited.
let syncConfig = { host: '', port: DEFAULT_SYNC_PORT, pairingHash: null, clientCodeEncrypted: null };
let syncClientCodeMemory = null;
let syncServerHandle = null;
let syncServerError = null;

function syncConfigPath() {
  return path.join(app.getPath('userData'), 'sync-config.json');
}

function loadSyncConfig() {
  try {
    const parsed = JSON.parse(fsSync.readFileSync(syncConfigPath(), 'utf8'));
    if (parsed && typeof parsed === 'object') {
      syncConfig = {
        host: typeof parsed.host === 'string' ? parsed.host : '',
        port: Number.isInteger(parsed.port) ? parsed.port : DEFAULT_SYNC_PORT,
        pairingHash: typeof parsed.pairingHash === 'string' ? parsed.pairingHash : null,
        clientCodeEncrypted: typeof parsed.clientCodeEncrypted === 'string' ? parsed.clientCodeEncrypted : null,
      };
    }
  } catch { /* first run: defaults */ }
  return syncConfig;
}

async function saveSyncConfig() {
  await fs.mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
  await writeFileAtomic(syncConfigPath(), JSON.stringify(syncConfig, null, 2));
}

function clientPairingCode() {
  if (syncClientCodeMemory) return syncClientCodeMemory;
  if (syncConfig.clientCodeEncrypted && safeStorageAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(syncConfig.clientCodeEncrypted, 'base64'));
    } catch {
      return null;
    }
  }
  return null;
}

function syncPaired() {
  return POST === 'purchasing' ? Boolean(syncConfig.pairingHash) : Boolean(clientPairingCode());
}

async function callRendererSync(method, argument) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw Object.assign(new Error('renderer-unavailable'), { status: 503 });
  }
  const result = await mainWindow.webContents.executeJavaScript(
    `window.__soummamSync ? window.__soummamSync[${JSON.stringify(method)}](${JSON.stringify(argument ?? null)}) : null`,
  );
  if (result === null || result === undefined) {
    throw Object.assign(new Error('renderer-unavailable'), { status: 503 });
  }
  return result;
}

async function startSyncServerIfNeeded() {
  loadSyncConfig();
  if (POST !== 'purchasing' || !syncConfig.pairingHash) return;
  if (syncServerHandle) {
    await syncServerHandle.close().catch(() => {});
    syncServerHandle = null;
  }
  const server = createSyncServer({
    getPairingHash: () => syncConfig.pairingHash,
    handlers: {
      health: async () => ({ post: POST, ...(await callRendererSync('health')) }),
      push: async (events) => callRendererSync('push', events),
      pull: async (cursor) => callRendererSync('pull', cursor),
    },
  });
  try {
    syncServerHandle = await listenOnLan(server, syncConfig.port || DEFAULT_SYNC_PORT);
    syncServerError = null;
    console.log('[Soummam] sync server listening on', syncServerHandle.addresses.join(', '), syncServerHandle.port);
  } catch (error) {
    syncServerError = String(error.code || error.message || error);
    console.error('[Soummam] sync server failed:', error);
  }
}

function syncStatus() {
  loadSyncConfig();
  return {
    post: POST,
    productName: POST_CONFIG.productName,
    role: POST_CONFIG.syncRole,
    host: syncConfig.host || '',
    port: syncConfig.port || DEFAULT_SYNC_PORT,
    paired: syncPaired(),
    credentialStored: POST === 'purchasing'
      ? (syncConfig.pairingHash ? 'scrypt-hash' : null)
      : (syncConfig.clientCodeEncrypted ? 'safeStorage' : (syncClientCodeMemory ? 'memory' : null)),
    serverRunning: Boolean(syncServerHandle),
    serverError: syncServerError,
    serverAddresses: POST === 'purchasing'
      ? lanAddresses().filter((address) => address !== '127.0.0.1')
      : [],
  };
}

function registerSyncIpc() {
  ipcMain.handle('soummam:sync-status', async (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return null;
    return syncStatus();
  });

  ipcMain.handle('soummam:sync-configure', async (event, payload) => {
    if (!ownerIpc(event)) return { ok: false, error: 'owner-only' };
    loadSyncConfig();
    const port = Number(payload?.port) || DEFAULT_SYNC_PORT;
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      return { ok: false, error: 'invalid-port' };
    }
    const host = String(payload?.host || '').trim();
    if (POST === 'sales' && host && !isPrivateIpv4(host) && host !== 'localhost') {
      return { ok: false, error: 'host-not-private' };
    }
    const code = typeof payload?.pairingCode === 'string' ? payload.pairingCode : '';
    if (code && code.length < 8) return { ok: false, error: 'pairing-code-too-short' };
    if (POST === 'purchasing') {
      if (!code && !syncConfig.pairingHash) return { ok: false, error: 'pairing-required' };
      if (code) syncConfig.pairingHash = hashPairingCode(code);
    } else {
      if (!host) return { ok: false, error: 'host-required' };
      if (!code && !clientPairingCode()) return { ok: false, error: 'pairing-required' };
      if (code) {
        if (safeStorageAvailable()) {
          syncConfig.clientCodeEncrypted = safeStorage.encryptString(code).toString('base64');
          syncClientCodeMemory = null;
        } else {
          syncConfig.clientCodeEncrypted = null;
          syncClientCodeMemory = code;
        }
      }
      syncConfig.host = host;
    }
    syncConfig.port = port;
    await saveSyncConfig();
    await appendAuditInRenderer('sync.configured', {
      role: POST_CONFIG.syncRole, port, pairingChanged: Boolean(code),
    }, 'sync');
    if (POST === 'purchasing') await startSyncServerIfNeeded();
    return { ok: true, status: syncStatus() };
  });

  ipcMain.handle('soummam:sync-test', async (event) => {
    if (!ownerIpc(event)) return { ok: false, error: 'owner-only' };
    if (POST !== 'sales') return { ok: false, error: 'server-post' };
    loadSyncConfig();
    try {
      const result = await syncRequest({
        host: syncConfig.host, port: syncConfig.port, path: '/sync/health',
        pairingCode: clientPairingCode(), post: POST,
      });
      return { ok: true, post: result.post };
    } catch (error) {
      return { ok: false, error: String(error.code || error.message || error) };
    }
  });

  // Client transport for the renderer sync flow. Any signed-in role may run
  // a sync; only the owner may change configuration (above).
  ipcMain.handle('soummam:sync-request', async (event, payload) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || !sessionRole) {
      throw Object.assign(new Error('not-signed-in'), { code: 'not-signed-in' });
    }
    if (POST !== 'sales') throw Object.assign(new Error('server-post'), { code: 'server-post' });
    const requestPath = String(payload?.path || '');
    if (!/^\/sync\/(health|push|pull(\?since=\d+)?)$/.test(requestPath)) {
      throw Object.assign(new Error('invalid-path'), { code: 'invalid-path' });
    }
    loadSyncConfig();
    return syncRequest({
      host: syncConfig.host,
      port: syncConfig.port,
      path: requestPath,
      method: payload?.method === 'POST' ? 'POST' : 'GET',
      pairingCode: clientPairingCode(),
      post: POST,
      body: payload?.body,
    });
  });
}



// -------------------------------------------------------- SQLite store ---
// The database file lives in this program's userData directory and is
// opened only here. Renderer access is the narrow synchronous bridge in
// preload.cjs; every payload is sender-checked and validated again by
// the store (known keys, shapes, size limits) before any transaction.
function registerStorageIpc() {
  const guard = (event) => Boolean(mainWindow) && event.sender === mainWindow.webContents && Boolean(store);
  const reply = (event, fn) => {
    if (!guard(event)) { event.returnValue = { ok: false, error: 'storage-unavailable' }; return; }
    try {
      event.returnValue = fn();
    } catch (error) {
      console.error('[Soummam] storage operation failed:', error);
      event.returnValue = { ok: false, error: String(error.code || error.message || error) };
    }
  };
  ipcMain.on('soummam:storage-status', (event) => reply(event, () => ({ ok: true, ...store.status() })));
  ipcMain.on('soummam:storage-snapshot', (event) => reply(event, () => ({ ok: true, data: store.snapshotRaw() })));
  ipcMain.on('soummam:storage-write-many', (event, entries) => reply(event, () => store.writeRawMany(entries)));
  ipcMain.on('soummam:storage-replace-all', (event, data) => {
    // Whole-database restore stays owner-only, like every backup action.
    if (!ownerIpc(event)) { event.returnValue = { ok: false, error: 'owner-only' }; return; }
    reply(event, () => store.replaceAllRaw(data));
  });
  ipcMain.on('soummam:storage-import-legacy', (event, data) => reply(event, () => store.importLegacyRaw(data)));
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
    mainWindow.loadFile(path.join(__dirname, '..', `dist-${POST}`, 'index.html'));
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  app.setAppUserModelId(POST_CONFIG.appId);
  try {
    store = openSqliteStore({ userDataDir: app.getPath('userData'), post: POST });
    console.log('[Soummam] SQLite database:', store.filePath);
  } catch (error) {
    console.error('[Soummam] cannot open SQLite database:', error);
    dialog.showErrorBox(
      POST_CONFIG.productName,
      `Impossible d'ouvrir la base de données SQLite.\n${String(error.message || error)}\n\nAucune donnée n'a été modifiée. Restaurez une sauvegarde ou contactez le support.`,
    );
    app.quit();
    return;
  }
  registerStorageIpc();
  ipcMain.on('soummam:session-role', (event, payload) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    sessionRole = KNOWN_ROLES.has(payload?.role) ? payload.role : null;
    sessionUsername = typeof payload?.username === 'string'
      ? payload.username.slice(0, 64)
      : null;
    installMenu();
  });
  registerBackupIpc();
  registerExportIpc();
  registerSyncIpc();
  startSyncServerIfNeeded();
  // Guard every window, including print windows opened by the renderer.
  app.on('web-contents-created', (_event, contents) => guardNavigation(contents));
  installMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => {
  if (syncServerHandle) syncServerHandle.close().catch(() => {});
  if (store) {
    try { store.close(); } catch (error) { console.error('[Soummam] database close failed:', error); }
    store = null;
  }
});
