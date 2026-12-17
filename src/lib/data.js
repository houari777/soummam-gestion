// Single data layer for every collection in Soummam Gestion (SQLite-backed).
//
// Design rules (Phase 2):
// - Existing storage keys are unchanged; new keys are additive only.
// - A corrupt value is NEVER silently replaced by an empty fallback: the raw
//   payload is quarantined under `<key>.corrupt` for inspection, an issue is
//   recorded (and broadcast) so the UI can warn the user, and only then is
//   the fallback returned so the module keeps working instead of crashing.
// - Multi-key writes are all-or-nothing: previous values are snapshotted and
//   restored (rollback) if any write fails, so no half-saved state remains.
//
// The storage backend is injectable so this can be unit-tested with node:test.
//
// Phase 4: a corrupt stored value is never overwritten by a later save:
// writes to a key whose current raw value fails validation are refused
// (the quarantined copy and the alert remain) until a healthy backup is
// restored. The audit log is bounded: overflow moves to the audit archive
// key in the same atomic batch instead of growing without limit.
//
// Phase 3: writes to known business keys are refused unless the signed-in
// actor's role allows them (see lib/access.js), and every accepted business
// write appends an audit entry in the same all-or-nothing batch. Auth and
// audit internals use the explicit system path; nothing else may.
import { AUDIT_KEY, USERS_KEY, canWriteKey, getCurrentActor, isBusinessKey } from './access.js';
import { buildAuditEntry } from './phase3.js';
import {
  AUDIT_ARCHIVE_KEY, appendAuditWithArchive, isKnownStorageKey,
  isQuarantineKey, validateStoredValue,
} from './phase4.js';
import { createScopedStorage, getCurrentPost, migrateLegacyStorage } from './post.js';
import { createSqliteStorage } from './sqlite-storage.js';

const issues = [];
const issueListeners = new Set();
const denialListeners = new Set();
let lastPermissionDenial = null;

export function getLastPermissionDenial() {
  return lastPermissionDenial;
}

export function onPermissionDenied(listener) {
  denialListeners.add(listener);
  return () => denialListeners.delete(listener);
}

function recordDenial(denial) {
  lastPermissionDenial = denial;
  for (const listener of denialListeners) {
    try { listener(denial); } catch { /* a broken listener must not break writes */ }
  }
  try {
    globalThis.dispatchEvent?.(new CustomEvent('soummam-permission-denied', { detail: denial }));
  } catch { /* non-browser environment */ }
}

export function getDataIssues() {
  return [...issues];
}

export function clearDataIssues() {
  issues.length = 0;
}

export function onDataIssue(listener) {
  issueListeners.add(listener);
  return () => issueListeners.delete(listener);
}

function recordIssue(issue) {
  if (!issues.some((i) => i.key === issue.key && i.raw === issue.raw)) {
    issues.push(issue);
  }
  for (const listener of issueListeners) {
    try { listener(issue); } catch { /* a broken listener must not break reads */ }
  }
  try {
    globalThis.dispatchEvent?.(new CustomEvent('soummam-data-corrupt', { detail: issue }));
  } catch { /* non-browser environment */ }
}

let scopedDefault = null;
let scopedDefaultPost = null;
/**
 * Default storage is this program's own SQLite database, owned by the
 * Electron main process and reached through the preload bridge. On first
 * run the legacy localStorage namespace is imported once (validated,
 * non-destructive). Outside Electron (browser development only) the
 * scoped localStorage namespace remains as a development fallback;
 * packaged programs always use SQLite and fail loudly if it cannot open.
 */
export function getScopedStorage() {
  const post = getCurrentPost();
  if (!scopedDefault || scopedDefaultPost !== post) {
    const bridge = globalThis.soummamDesktop?.storage;
    if (bridge) {
      scopedDefault = createSqliteStorage(bridge, globalThis.localStorage, post);
      const report = scopedDefault.migrationReport;
      if (report?.quarantined?.length) {
        for (const key of report.quarantined) {
          recordIssue({ key, raw: null, reason: 'legacy-corrupt-quarantined', quarantineKey: `${key}.corrupt`, detectedAt: new Date().toISOString() });
        }
      }
    } else {
      if (globalThis.localStorage) migrateLegacyStorage(globalThis.localStorage, post);
      scopedDefault = createScopedStorage(globalThis.localStorage, post);
    }
    scopedDefaultPost = post;
  }
  return scopedDefault;
}

function defaultStorage() {
  return getScopedStorage();
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate the parsed shape against the fallback's shape.
 * Collections in this app are arrays of record objects; settings are plain
 * objects. Anything else is treated as corruption, not as empty data.
 */
export function validateShape(value, fallback) {
  if (Array.isArray(fallback)) {
    if (!Array.isArray(value)) return false;
    return value.every((item) => isPlainObject(item));
  }
  if (isPlainObject(fallback)) return isPlainObject(value);
  return true;
}

function quarantine(storage, key, raw) {
  const baseKey = `${key}.corrupt`;
  try {
    const existing = storage.getItem(baseKey);
    if (existing) {
      try {
        if (JSON.parse(existing)?.raw === raw) return baseKey;
      } catch { /* fall through and keep both copies */ }
      const stamped = `${baseKey}.${new Date().toISOString().replace(/[:.]/g, '-')}`;
      storage.setItem(stamped, JSON.stringify({ key, detectedAt: new Date().toISOString(), raw }));
      return stamped;
    }
    storage.setItem(baseKey, JSON.stringify({ key, detectedAt: new Date().toISOString(), raw }));
    return baseKey;
  } catch {
    return null; // quarantine is best-effort; the issue is still reported
  }
}

/**
 * Read and shape-validate a JSON value.
 * Returns { value, ok, corrupt, quarantineKey }.
 * Missing key -> fallback, ok. Corrupt key -> fallback, ok=false, raw kept.
 */
export function readResult(key, fallback, storage = defaultStorage()) {
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return { value: fallback, ok: false, corrupt: false, quarantineKey: null };
  }
  if (raw === null || raw === undefined || raw === '') {
    return { value: fallback, ok: true, corrupt: false, quarantineKey: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const quarantineKey = quarantine(storage, key, raw);
    recordIssue({ key, raw, reason: 'invalid-json', quarantineKey, detectedAt: new Date().toISOString() });
    return { value: fallback, ok: false, corrupt: true, quarantineKey };
  }
  if (parsed === null || parsed === undefined) {
    return { value: fallback, ok: true, corrupt: false, quarantineKey: null };
  }
  if (!validateShape(parsed, fallback)) {
    const quarantineKey = quarantine(storage, key, raw);
    recordIssue({ key, raw, reason: 'invalid-shape', quarantineKey, detectedAt: new Date().toISOString() });
    return { value: fallback, ok: false, corrupt: true, quarantineKey };
  }
  return { value: parsed, ok: true, corrupt: false, quarantineKey: null };
}

/** Convenience read used by modules: validated value or fallback. */
export function readData(key, fallback, storage = defaultStorage()) {
  return readResult(key, fallback, storage).value;
}

export function readArray(key, storage = defaultStorage()) {
  return readData(key, [], storage);
}

export function readObject(key, fallback = {}, storage = defaultStorage()) {
  return readData(key, fallback, storage);
}

function rawWriteMany(entries, storage) {
  let serialized;
  try {
    serialized = entries.map(([key, value]) => [key, JSON.stringify(value)]);
  } catch {
    return false;
  }
  // SQLite-backed storage: the whole batch is one database transaction.
  if (typeof storage.transact === 'function') {
    try { return storage.transact(serialized); } catch { return false; }
  }
  const previous = serialized.map(([key]) => {
    try { return [key, storage.getItem(key)]; } catch { return [key, null]; }
  });
  try {
    for (const [key, raw] of serialized) storage.setItem(key, raw);
    return true;
  } catch {
    for (const [key, raw] of [...previous].reverse()) {
      try {
        if (raw === null || raw === undefined) storage.removeItem(key);
        else storage.setItem(key, raw);
      } catch { /* best-effort rollback */ }
    }
    return false;
  }
}

function countOf(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

/**
 * Guard + audit wrapper shared by writeData/writeMany.
 * - Known business keys require a signed-in actor whose role may write
 *   them; refusal is recorded and broadcast, and nothing is written.
 * - Accepted business writes append one audit entry (actor, keys, record
 *   counts before/after) inside the same atomic batch. If the audit log
 *   itself is corrupt, the write is refused rather than losing the trail.
 * - options.system is reserved for auth/audit internals.
 * - options.audit may carry { action, entity, entityId, reason, details }
 *   to record a richer explicit event instead of the generic data.write.
 */
function corruptEntry(entries, storage) {
  for (const [key] of entries) {
    if (isQuarantineKey(key) || !isKnownStorageKey(key)) continue;
    let raw = null;
    try { raw = storage.getItem(key); } catch { raw = null; }
    if (raw === null || raw === undefined || raw === '') continue;
    const result = validateStoredValue(key, raw);
    if (!result.ok) return { key, raw, reason: result.reason };
  }
  return null;
}

function refuseCorruptOverwrite(entries, storage, options = {}) {
  if (options.allowCorruptOverwrite) return false;
  const corrupt = corruptEntry(entries, storage);
  if (!corrupt) return false;
  recordIssue({
    key: corrupt.key,
    raw: corrupt.raw,
    reason: corrupt.reason,
    quarantineKey: quarantine(storage, corrupt.key, corrupt.raw),
    detectedAt: new Date().toISOString(),
  });
  const actor = getCurrentActor();
  recordDenial({
    key: corrupt.key,
    actorUsername: actor?.username || null,
    actorRole: actor?.role || null,
    reason: 'corrupt-data',
    at: new Date().toISOString(),
  });
  return true;
}

function notifyDataWritten(entries) {
  try {
    globalThis.dispatchEvent?.(new CustomEvent('soummam-data-written', {
      detail: { keys: entries.map(([key]) => key) },
    }));
  } catch { /* non-browser environment */ }
}

function guardedWrite(entries, storage, options = {}) {
  if (refuseCorruptOverwrite(entries, storage, options)) return false;
  const businessEntries = entries.filter(([key]) => isBusinessKey(key));
  if (options.system || businessEntries.length === 0) {
    const ok = rawWriteMany(entries, storage); if (ok) notifyDataWritten(entries); return ok;
  }
  const actor = getCurrentActor();
  const post = getCurrentPost();
  const mirrorKeys = new Set(['soummam-nomenclature-v1', 'soummam-stock-lots-v1']);
  const postForbidden = storage === scopedDefault ? businessEntries.find(([key]) => (
    (post === 'sales' && mirrorKeys.has(key))
    || (post === 'sales' && ['soummam-suppliers-v1','soummam-purchase-invoices-v1','soummam-stock-movements-v1','soummam-stock-counts-v1','soummam-supplier-returns-v1','soummam-price-history-v1','soummam-supplier-payments-v1','soummam-admin-pending-imports-v1','soummam-admin-settings-v1','soummam-invoice-images-v1'].includes(key))
    || (post === 'purchasing' && key.startsWith('soummam-sales-'))
    || (post === 'purchasing' && ['soummam-delivery-routes-v1','soummam-receipt-vouchers-v1','soummam-cash-sessions-v1','soummam-cash-expenses-v1','soummam-vehicle-changes-v1','soummam-whatsapp-analyses-v1','soummam-activity-log-v1','soummam-truck-loads-v1'].includes(key))
  )) : null;
  const forbidden = postForbidden || businessEntries.find(([key]) => !canWriteKey(actor?.role, key));
  if (forbidden) {
    recordDenial({
      key: forbidden[0],
      actorUsername: actor?.username || null,
      actorRole: actor?.role || null,
      at: new Date().toISOString(),
    });
    return false;
  }
  const auditable = businessEntries.filter(
    ([key]) => key !== AUDIT_KEY && key !== USERS_KEY && key !== AUDIT_ARCHIVE_KEY,
  );
  if (!auditable.length) { const ok = rawWriteMany(entries, storage); if (ok) notifyDataWritten(entries); return ok; }

  const auditResult = readResult(AUDIT_KEY, [], storage);
  if (!auditResult.ok) {
    recordDenial({
      key: AUDIT_KEY,
      actorUsername: actor?.username || null,
      actorRole: actor?.role || null,
      reason: 'audit-corrupt',
      at: new Date().toISOString(),
    });
    return false;
  }
  const counts = {};
  for (const [key, value] of auditable) {
    let before = null;
    try { before = countOf(storage.getItem(key)); } catch { before = null; }
    counts[key] = { before, after: Array.isArray(value) ? value.length : null };
  }
  const archiveResult = readResult(AUDIT_ARCHIVE_KEY, [], storage);
  if (!archiveResult.ok) {
    recordDenial({
      key: AUDIT_ARCHIVE_KEY,
      actorUsername: actor?.username || null,
      actorRole: actor?.role || null,
      reason: 'audit-corrupt',
      at: new Date().toISOString(),
    });
    return false;
  }
  const explicit = options.audit || {};
  const entry = buildAuditEntry({
    actor,
    action: explicit.action || 'data.write',
    entity: explicit.entity || auditable.map(([key]) => key).join(','),
    entityId: explicit.entityId,
    reason: explicit.reason,
    details: { ...(explicit.details || {}), keys: auditable.map(([key]) => key), counts },
  });
  const archived = appendAuditWithArchive(auditResult.value, entry, archiveResult.value);
  const batch = [...entries, [AUDIT_KEY, archived.entries]];
  if (archived.archived > 0) batch.push([AUDIT_ARCHIVE_KEY, archived.archive]);
  const ok = rawWriteMany(batch, storage); if (ok) notifyDataWritten(entries); return ok;
}

/** Write one JSON value. Returns true only when the write actually landed. */
export function writeData(key, value, storage = defaultStorage(), options = {}) {
  return guardedWrite([[key, value]], storage, options);
}

/**
 * All-or-nothing multi-key write.
 * entries: [[key, value], ...]. On any failure every key is restored to its
 * previous raw value (or removed if it did not exist) and false is returned.
 */
export function writeMany(entries, storage = defaultStorage(), options = {}) {
  return guardedWrite(entries, storage, options);
}

/**
 * System write for auth/audit internals only (user records, login attempt
 * counters, explicit audit events). Business modules must use
 * writeData/writeMany so role checks and auto-audit apply.
 */
export function writeSystemData(key, value, storage = defaultStorage()) {
  if (refuseCorruptOverwrite([[key, value]], storage)) return false;
  return rawWriteMany([[key, value]], storage);
}

/** Append one explicit audit event (auth, users, cancellation, backup). */
export function recordAudit(event, storage = defaultStorage()) {
  const auditResult = readResult(AUDIT_KEY, [], storage);
  if (!auditResult.ok) return false;
  const archiveResult = readResult(AUDIT_ARCHIVE_KEY, [], storage);
  if (!archiveResult.ok) return false;
  const entry = buildAuditEntry({ actor: getCurrentActor(), ...event });
  const archived = appendAuditWithArchive(auditResult.value, entry, archiveResult.value);
  const batch = [[AUDIT_KEY, archived.entries]];
  if (archived.archived > 0) batch.push([AUDIT_ARCHIVE_KEY, archived.archive]);
  return rawWriteMany(batch, storage);
}
