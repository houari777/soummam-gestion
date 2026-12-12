// Phase 4: data protection — encrypted backups, structural restore
// validation, corrupt-value write protection helpers and audit archiving.
//
// Backup formats
// --------------
// Manual export (owner, password chosen by the owner, never stored):
//   { format: 'soummam-gestion-encrypted-backup', version: 1, createdAt,
//     application, encryption: { algorithm: 'AES-256-GCM',
//       kdf: 'PBKDF2-HMAC-SHA256', iterations: 600000,
//       salt: <base64 32 bytes>, iv: <base64 12 bytes> },
//     ciphertext: <base64> }
//   The header fields above are bound as AES-GCM additional data, so any
//   tampering with them fails decryption exactly like a wrong password.
//   Plaintext is the payload below. Extension: .soummam-backup
//
// Payload (inside the encryption, and the legacy plain file shape):
//   { format: 'soummam-gestion-backup', version: 2, createdAt,
//     application, data: { <localStorage key>: <string>, ... },
//     integrity: { algorithm: 'SHA-256', digest: <hex of canonical data> } }
//   Legacy plain exports are version 1 without integrity; they remain
//   restorable by the owner after the same structural validation, with an
//   explicit unencrypted warning.
//
// Automatic daily backups are wrapped by the Electron main process with
// safeStorage (DPAPI on Windows) when available:
//   { format: 'soummam-gestion-device-backup', version: 1, ...,
//     encryption: { algorithm: 'Electron safeStorage' }, ciphertext: <base64> }
//   That protects the file copied on its own; it does not protect against
//   someone signed in to the same Windows account. When safeStorage is
//   unavailable the daily file stays plain JSON with restrictive file
//   permissions and the UI/README say so — it is never labelled encrypted.
//
// This module is pure (WebCrypto is available in the renderer and in
// Node >= 19) so every rule is unit-tested with node:test. The Electron
// main process imports the same constants/validation for its file and
// safeStorage work; package.json ships this file and access.js with it.

import { AUDIT_KEY, KEY_CAPABILITY, ROLES, USERS_KEY } from './access.js';

export const BACKUP_FORMAT = 'soummam-gestion-backup';
export const ENCRYPTED_BACKUP_FORMAT = 'soummam-gestion-encrypted-backup';
export const DEVICE_BACKUP_FORMAT = 'soummam-gestion-device-backup';
export const BACKUP_VERSION = 2;
export const ENCRYPTED_BACKUP_VERSION = 1;
export const BACKUP_EXTENSION = 'soummam-backup';
export const MIN_BACKUP_PASSWORD_LENGTH = 10;
export const BACKUP_PBKDF2_ITERATIONS = 600000;
const MIN_ACCEPTED_ITERATIONS = 100000;
const MAX_ACCEPTED_ITERATIONS = 2000000;
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const MAX_KEYS = 64;
const MAX_VALUE_CHARS = 32 * 1024 * 1024;
const MAX_TOTAL_CHARS = 48 * 1024 * 1024;

export const AUDIT_ARCHIVE_KEY = 'soummam-audit-archive-v1';
export const AUDIT_ACTIVE_LIMIT = 2000;
export const LANGUAGE_KEY = 'soummam-language';

// Storage keys whose value is a plain object rather than a collection.
const OBJECT_KEYS = new Set([
  'soummam-invoice-settings-v1',
  'soummam-surveillance-config-v1',
  'soummam-sync-state-v1',
  'soummam-split-migration-v1',
  'soummam-admin-settings-v1',
]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(String(base64 || ''));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

function isBase64(value, expectedBytes = null) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  try {
    const bytes = base64ToBytes(value);
    return expectedBytes === null || bytes.length === expectedBytes;
  } catch {
    return false;
  }
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Canonical serialization of the data map for the integrity digest. */
export function canonicalData(data) {
  const sorted = {};
  for (const key of Object.keys(data || {}).sort()) sorted[key] = data[key];
  return JSON.stringify(sorted);
}

// ------------------------------------------------------- key schema ------

export function isQuarantineKey(key) {
  if (typeof key !== 'string') return false;
  const match = key.match(/^(.+)\.corrupt(?:\.\d{4}-\d{2}-\d{2}T[\d-]+Z)?$/);
  if (!match) return false;
  return isKnownStorageKey(match[1]);
}

export function isKnownStorageKey(key) {
  return key === LANGUAGE_KEY
    || key === AUDIT_ARCHIVE_KEY
    || Object.prototype.hasOwnProperty.call(KEY_CAPABILITY, key);
}

function hasDangerousKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 12) return false;
  for (const [key, child] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (hasDangerousKey(child, depth + 1)) return true;
  }
  return false;
}

function validateUsers(users, errors, warnings) {
  if (!Array.isArray(users)) return;
  if (users.length === 0) {
    warnings.push('no-users');
    return;
  }
  const usernames = new Set();
  let activeOwners = 0;
  users.forEach((user, index) => {
    const at = `${USERS_KEY}[${index}]`;
    if (!isPlainObject(user)) { errors.push(`${at}: not-an-object`); return; }
    if (typeof user.username !== 'string' || !user.username.trim()) errors.push(`${at}: missing-username`);
    else {
      const normalized = user.username.trim().toLowerCase();
      if (usernames.has(normalized)) errors.push(`${at}: duplicate-username`);
      usernames.add(normalized);
    }
    if (!ROLES.includes(user.role)) errors.push(`${at}: invalid-role`);
    if (user.active !== undefined && typeof user.active !== 'boolean') errors.push(`${at}: invalid-active`);
    const credential = user.credential;
    if (!isPlainObject(credential)
      || credential.algo !== 'PBKDF2-SHA256'
      || !Number.isInteger(credential.iterations)
      || credential.iterations < 10000
      || credential.iterations > MAX_ACCEPTED_ITERATIONS
      || !isBase64(credential.salt)
      || !isBase64(credential.hash)) {
      errors.push(`${at}: invalid-credential`);
    }
    if (user.role === 'owner' && user.active !== false) activeOwners += 1;
  });
  if (activeOwners === 0) errors.push(`${USERS_KEY}: no-active-owner`);
}

function validateAuditEntries(entries, key, errors) {
  if (!Array.isArray(entries)) return;
  entries.forEach((entry, index) => {
    if (!isPlainObject(entry)) { errors.push(`${key}[${index}]: not-an-object`); return; }
    if (typeof entry.action !== 'string' || !entry.action) errors.push(`${key}[${index}]: missing-action`);
    if (typeof entry.at !== 'string' || Number.isNaN(Date.parse(entry.at))) errors.push(`${key}[${index}]: invalid-at`);
    if (entry.details !== undefined && !isPlainObject(entry.details)) errors.push(`${key}[${index}]: invalid-details`);
  });
}

/**
 * Validate one stored raw value against its key's expected shape.
 * Returns { ok, reason? }. Used both for restore validation and for
 * refusing to overwrite a corrupt local value on first save.
 */
export function validateStoredValue(key, raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true };
  if (typeof raw !== 'string') return { ok: false, reason: 'not-a-string' };
  if (key === LANGUAGE_KEY) {
    return ['ar', 'fr'].includes(raw) ? { ok: true } : { ok: false, reason: 'invalid-language' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'invalid-json' };
  }
  if (parsed === null) return { ok: true };
  if (hasDangerousKey(parsed)) return { ok: false, reason: 'dangerous-key' };
  if (isQuarantineKey(key)) {
    return isPlainObject(parsed) && typeof parsed.raw === 'string'
      ? { ok: true }
      : { ok: false, reason: 'invalid-quarantine' };
  }
  if (OBJECT_KEYS.has(key)) {
    return isPlainObject(parsed) ? { ok: true } : { ok: false, reason: 'expected-object' };
  }
  if (!Array.isArray(parsed) || !parsed.every(isPlainObject)) {
    return { ok: false, reason: 'expected-collection' };
  }
  return { ok: true, parsed };
}

/**
 * Structural validation of a backup's data map, before anything is wiped.
 * Unknown keys are rejected: a foreign or future file must never silently
 * replace this poste's data. Returns { ok, errors, warnings, summary }.
 */
export function validateBackupData(data) {
  const errors = [];
  const warnings = [];
  const summary = {};
  if (!isPlainObject(data)) {
    return { ok: false, errors: ['data: not-an-object'], warnings, summary };
  }
  const keys = Object.keys(data);
  if (keys.length === 0) errors.push('data: empty');
  if (keys.length > MAX_KEYS) errors.push('data: too-many-keys');
  let totalChars = 0;
  let businessKeys = 0;
  for (const key of keys) {
    const value = data[key];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      errors.push(`${key}: dangerous-key`);
      continue;
    }
    if (!isKnownStorageKey(key) && !isQuarantineKey(key)) {
      errors.push(`${key}: unknown-key`);
      continue;
    }
    if (typeof value !== 'string') { errors.push(`${key}: not-a-string`); continue; }
    totalChars += value.length;
    if (value.length > MAX_VALUE_CHARS) { errors.push(`${key}: too-large`); continue; }
    if (isQuarantineKey(key)) warnings.push(`${key}: quarantine-included`);
    else if (key !== LANGUAGE_KEY) businessKeys += 1;
    const result = validateStoredValue(key, value);
    if (!result.ok) { errors.push(`${key}: ${result.reason}`); continue; }
    if (Array.isArray(result.parsed)) summary[key] = result.parsed.length;
    if (key === USERS_KEY && result.parsed) validateUsers(result.parsed, errors, warnings);
    if ((key === AUDIT_KEY || key === AUDIT_ARCHIVE_KEY) && result.parsed) {
      validateAuditEntries(result.parsed, key, errors);
    }
  }
  if (totalChars > MAX_TOTAL_CHARS) errors.push('data: too-large');
  if (businessKeys === 0) errors.push('data: no-business-keys');
  if (!Object.prototype.hasOwnProperty.call(data, USERS_KEY)) warnings.push('no-users');
  return { ok: errors.length === 0, errors, warnings, summary };
}

/**
 * Keep only restorable entries for a new backup: known keys with valid
 * shapes, the language, and quarantine copies. Unknown keys (foreign
 * localStorage entries) and corrupt known values are excluded and
 * reported, so a backup we create can always pass restore validation;
 * the corrupt raw payload itself survives in its .corrupt copy.
 */
export function filterBackupData(data) {
  const kept = {};
  const excluded = [];
  for (const [key, value] of Object.entries(data || {})) {
    if (!isKnownStorageKey(key) && !isQuarantineKey(key)) {
      excluded.push({ key, reason: 'unknown-key' });
      continue;
    }
    if (typeof value !== 'string' || !validateStoredValue(key, value).ok) {
      excluded.push({ key, reason: 'corrupt-value' });
      continue;
    }
    kept[key] = value;
  }
  return { data: kept, excluded };
}

// ------------------------------------------------------------ payload ----

export async function buildBackupPayload(data, { createdAt, application = 'Soummam Gestion', automatic = false } = {}) {
  const payload = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: createdAt || new Date().toISOString(),
    application,
    ...(automatic ? { automatic: true } : {}),
    data,
    integrity: { algorithm: 'SHA-256', digest: await sha256Hex(canonicalData(data)) },
  };
  return payload;
}

/**
 * Validate a decrypted/plain payload object (format, version, integrity
 * digest when present, then the full structural data validation).
 */
export async function validateBackupPayload(payload) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(payload)) return { ok: false, errors: ['payload: not-an-object'], warnings, summary: {} };
  if (payload.format !== BACKUP_FORMAT) errors.push('payload: unknown-format');
  if (![1, BACKUP_VERSION].includes(payload.version)) errors.push('payload: unsupported-version');
  if (payload.version === 1) warnings.push('legacy-plain-backup');
  if (payload.integrity !== undefined) {
    if (!isPlainObject(payload.integrity)
      || payload.integrity.algorithm !== 'SHA-256'
      || typeof payload.integrity.digest !== 'string') {
      errors.push('payload: invalid-integrity');
    } else if (isPlainObject(payload.data)) {
      const digest = await sha256Hex(canonicalData(payload.data));
      if (digest !== payload.integrity.digest.toLowerCase()) errors.push('payload: integrity-mismatch');
    }
  } else if (payload.version === BACKUP_VERSION) {
    warnings.push('no-integrity-digest');
  }
  const dataResult = validateBackupData(payload.data);
  errors.push(...dataResult.errors);
  warnings.push(...dataResult.warnings);
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: dataResult.summary,
    createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : null,
    version: payload.version,
  };
}

// ---------------------------------------------------------- encryption ---

function headerAad(envelope) {
  return encoder.encode(JSON.stringify({
    format: envelope.format,
    version: envelope.version,
    createdAt: envelope.createdAt,
    application: envelope.application,
    encryption: {
      algorithm: envelope.encryption.algorithm,
      kdf: envelope.encryption.kdf,
      iterations: envelope.encryption.iterations,
      salt: envelope.encryption.salt,
      iv: envelope.encryption.iv,
    },
  }));
}

async function deriveBackupKey(password, salt, iterations) {
  const material = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveKey'],
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function backupError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Encrypt a payload object into the documented envelope. Password is used
 *  once here and never stored anywhere by this module. */
export async function encryptBackupPayload(payload, password, { iterations = BACKUP_PBKDF2_ITERATIONS } = {}) {
  if (String(password ?? '').length < MIN_BACKUP_PASSWORD_LENGTH) {
    throw backupError('weak-backup-password', `Backup password must be at least ${MIN_BACKUP_PASSWORD_LENGTH} characters.`);
  }
  const envelope = {
    format: ENCRYPTED_BACKUP_FORMAT,
    version: ENCRYPTED_BACKUP_VERSION,
    createdAt: payload.createdAt || new Date().toISOString(),
    application: payload.application || 'Soummam Gestion',
    encryption: {
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2-HMAC-SHA256',
      iterations,
      salt: bytesToBase64(randomBytes(32)),
      iv: bytesToBase64(randomBytes(12)),
    },
    ciphertext: '',
  };
  const key = await deriveBackupKey(password, base64ToBytes(envelope.encryption.salt), iterations);
  const cipher = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(envelope.encryption.iv),
      additionalData: headerAad(envelope),
    },
    key,
    encoder.encode(JSON.stringify(payload)),
  );
  envelope.ciphertext = bytesToBase64(new Uint8Array(cipher));
  return envelope;
}

export function validateEncryptedEnvelope(envelope) {
  const errors = [];
  if (!isPlainObject(envelope)) return { ok: false, errors: ['envelope: not-an-object'] };
  if (envelope.format !== ENCRYPTED_BACKUP_FORMAT) errors.push('envelope: unknown-format');
  if (envelope.version !== ENCRYPTED_BACKUP_VERSION) errors.push('envelope: unsupported-version');
  const enc = envelope.encryption;
  if (!isPlainObject(enc)) {
    errors.push('envelope: missing-encryption');
  } else {
    if (enc.algorithm !== 'AES-256-GCM') errors.push('envelope: unsupported-algorithm');
    if (enc.kdf !== 'PBKDF2-HMAC-SHA256') errors.push('envelope: unsupported-kdf');
    if (!Number.isInteger(enc.iterations)
      || enc.iterations < MIN_ACCEPTED_ITERATIONS
      || enc.iterations > MAX_ACCEPTED_ITERATIONS) errors.push('envelope: invalid-iterations');
    if (!isBase64(enc.salt, 32)) errors.push('envelope: invalid-salt');
    if (!isBase64(enc.iv, 12)) errors.push('envelope: invalid-iv');
  }
  if (!isBase64(envelope.ciphertext)) errors.push('envelope: invalid-ciphertext');
  else if (envelope.ciphertext.length > MAX_BACKUP_BYTES) errors.push('envelope: too-large');
  return { ok: errors.length === 0, errors };
}

/**
 * Decrypt an envelope. Wrong password and tampering are indistinguishable
 * by design (AES-GCM authentication) and reported as one error code.
 * Returns the validated payload; throws before anything is touched.
 */
export async function decryptBackupEnvelope(envelope, password) {
  const check = validateEncryptedEnvelope(envelope);
  if (!check.ok) throw backupError('invalid-backup-file', check.errors.join(', '));
  const key = await deriveBackupKey(
    password,
    base64ToBytes(envelope.encryption.salt),
    envelope.encryption.iterations,
  );
  let plain;
  try {
    plain = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(envelope.encryption.iv),
        additionalData: headerAad(envelope),
      },
      key,
      base64ToBytes(envelope.ciphertext),
    );
  } catch {
    throw backupError('wrong-password-or-tampered', 'Wrong backup password or the file was modified.');
  }
  let payload;
  try {
    payload = JSON.parse(decoder.decode(plain));
  } catch {
    throw backupError('invalid-backup-file', 'Decrypted backup payload is not valid JSON.');
  }
  const validation = await validateBackupPayload(payload);
  if (!validation.ok) {
    throw backupError('invalid-backup-data', validation.errors.join(', '));
  }
  return { payload, validation };
}

/**
 * Classify a picked backup file's text without touching current data.
 * kind: 'encrypted' (needs password) | 'plain' (legacy, validated here) |
 * 'device' (safeStorage-wrapped, main process must unwrap) .
 * Throws backupError('invalid-backup-file' | 'invalid-backup-data').
 */
export async function inspectBackupText(rawText) {
  if (typeof rawText !== 'string' || rawText.length > MAX_BACKUP_BYTES) {
    throw backupError('invalid-backup-file', 'Backup file is missing or too large.');
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw backupError('invalid-backup-file', 'Backup file is not valid JSON.');
  }
  if (!isPlainObject(parsed)) throw backupError('invalid-backup-file', 'Backup file is not recognized.');
  if (parsed.format === ENCRYPTED_BACKUP_FORMAT) {
    const check = validateEncryptedEnvelope(parsed);
    if (!check.ok) throw backupError('invalid-backup-file', check.errors.join(', '));
    return { kind: 'encrypted', envelope: parsed, createdAt: parsed.createdAt || null, warnings: [] };
  }
  if (parsed.format === DEVICE_BACKUP_FORMAT) {
    if (parsed.version !== 1 || !isBase64(parsed.ciphertext)) {
      throw backupError('invalid-backup-file', 'Device backup envelope is not recognized.');
    }
    return { kind: 'device', envelope: parsed, createdAt: parsed.createdAt || null, warnings: [] };
  }
  if (parsed.format === BACKUP_FORMAT) {
    const validation = await validateBackupPayload(parsed);
    if (!validation.ok) throw backupError('invalid-backup-data', validation.errors.join(', '));
    return {
      kind: 'plain',
      payload: parsed,
      validation,
      createdAt: validation.createdAt,
      warnings: ['unencrypted-backup', ...validation.warnings],
    };
  }
  throw backupError('invalid-backup-file', 'Backup file format is not recognized.');
}

// ---------------------------------------------- safety snapshot/restore --

/** Snapshot every key of a storage-like object into a plain data map. */
export function snapshotStorage(storage) {
  const data = {};
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key !== undefined) data[key] = storage.getItem(key);
    }
    return data;
  }
  if (storage.map instanceof Map) {
    for (const [key, value] of storage.map.entries()) data[key] = value;
  }
  return data;
}

/**
 * Replace a storage's contents with already-validated backup data.
 * The previous contents are snapshotted first and returned as the safety
 * snapshot; if any write fails mid-restore, the previous contents are put
 * back and the error is rethrown. Callers must validate (and persist a
 * safety backup file) before calling this.
 */
export function applyRestoreToStorage(storage, data) {
  const safety = snapshotStorage(storage);
  // SQLite-backed storage replaces the whole database in one transaction;
  // a failure leaves the current database untouched.
  if (typeof storage.replaceAll === 'function') {
    storage.replaceAll(data);
    return safety;
  }
  const keysOf = () => Object.keys(snapshotStorage(storage));
  try {
    for (const key of keysOf()) storage.removeItem(key);
    for (const [key, value] of Object.entries(data)) storage.setItem(key, value);
  } catch (error) {
    try {
      for (const key of keysOf()) storage.removeItem(key);
      for (const [key, value] of Object.entries(safety)) storage.setItem(key, value);
    } catch { /* best-effort rollback; safety file on disk is the fallback */ }
    throw error;
  }
  return safety;
}

// ------------------------------------------------------- audit archive ---

/**
 * Append an audit entry keeping the active log bounded: entries beyond
 * AUDIT_ACTIVE_LIMIT (oldest first — the log is newest-first) move to the
 * archive list instead of being dropped. The archive is included in
 * backups and can be exported/pruned explicitly by the owner in the UI,
 * so nothing is ever lost silently.
 */
export function appendAuditWithArchive(entries, entry, archive = [], limit = AUDIT_ACTIVE_LIMIT) {
  const next = [entry, ...(Array.isArray(entries) ? entries : [])];
  const currentArchive = Array.isArray(archive) ? archive : [];
  if (next.length <= limit) return { entries: next, archive: currentArchive, archived: 0 };
  const overflow = next.slice(limit);
  return {
    entries: next.slice(0, limit),
    archive: [...overflow, ...currentArchive],
    archived: overflow.length,
  };
}
