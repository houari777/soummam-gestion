// SQLite storage layer for Soummam Gestion (feature/sqlite-storage).
//
// One real SQLite database file per split program, opened only by the
// Electron main process:
//   purchasing -> <userData>/soummam-purchasing.sqlite
//   sales      -> <userData>/soummam-sales.sqlite
// The renderer reaches it through a narrow synchronous IPC bridge
// (preload.cjs) so the existing synchronous data-layer API keeps working;
// it never touches the database file directly.
//
// Engine: better-sqlite3 (synchronous, transactional). Version 12.x is
// pinned because it supports both Node 20 (Electron 34's runtime, ABI
// 132, for which upstream publishes Windows x64 prebuilds) and current
// Node for tests; 13.x requires Node >= 22 and would not load in
// Electron 34. The native module is asarUnpack-ed in the installer.
//
// Schema design, stated honestly: entity tables (one per business
// collection) with a primary key, stable position, indexed extracted
// columns (reference code, status, date, party, amount) and the full
// record as JSON in data_json. The renderer logic works on whole
// collections, so records stay JSON documents; SQLite is nevertheless
// the single source of truth, every multi-collection write is one
// transaction, and critical fields are queryable/indexed. Settings and
// UI preferences live in a settings table, corrupt payloads in a
// quarantine table, schema/post identity in meta. No foreign keys are
// declared between entity tables: records reference each other by id
// inside JSON and sync mirrors may arrive before their referents, so
// referential checks stay in the business layer where they already are.

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { isKnownStorageKey, isQuarantineKey, validateStoredValue } from '../src/lib/phase4.js';

export const SCHEMA_VERSION = 1;
export const MAX_IPC_ENTRIES = 64;
export const MAX_IPC_CHARS = 48 * 1024 * 1024;

// Logical storage key -> entity table. Every business collection has its
// own table; nothing business-shaped is stored as one opaque blob.
export const COLLECTION_TABLES = {
  'soummam-nomenclature-v1': 'products',
  'soummam-suppliers-v1': 'suppliers',
  'soummam-purchase-invoices-v1': 'purchase_invoices',
  'soummam-stock-lots-v1': 'stock_lots',
  'soummam-stock-movements-v1': 'stock_movements',
  'soummam-stock-counts-v1': 'stock_counts',
  'soummam-supplier-returns-v1': 'supplier_returns',
  'soummam-sales-customers-v1': 'customers',
  'soummam-sales-orders-v1': 'sales_orders',
  'soummam-sales-invoices-v1': 'sales_invoices',
  'soummam-sales-payments-v1': 'sales_payments',
  'soummam-sales-credit-notes-v1': 'credit_notes',
  'soummam-sales-returns-v1': 'sales_returns',
  'soummam-sales-drivers-v1': 'drivers',
  'soummam-sales-vehicles-v1': 'vehicles',
  'soummam-delivery-routes-v1': 'delivery_routes',
  'soummam-whatsapp-history-v1': 'whatsapp_history',
  'soummam-surveillance-events-v1': 'surveillance_events',
  'soummam-users-v1': 'users',
  'soummam-audit-log-v1': 'audit_log',
  'soummam-audit-archive-v1': 'audit_archive',
  'soummam-sync-outbox-v1': 'sync_outbox',
  'soummam-sync-conflicts-v1': 'sync_conflicts',
  'soummam-price-history-v1': 'price_history',
  'soummam-supplier-payments-v1': 'supplier_payments',
  'soummam-admin-pending-imports-v1': 'admin_pending_imports',
  'soummam-exchange-log-v1': 'exchange_log',
  'soummam-backup-log-v1': 'backup_log',
  'soummam-receipt-vouchers-v1': 'receipt_vouchers',
  'soummam-cash-sessions-v1': 'cash_sessions',
  'soummam-cash-expenses-v1': 'cash_expenses',
  'soummam-vehicle-changes-v1': 'vehicle_changes',
  'soummam-whatsapp-analyses-v1': 'whatsapp_analyses',
  'soummam-activity-log-v1': 'activity_log',
  'soummam-expenses-v1': 'expenses',
  'soummam-truck-loads-v1': 'truck_loads',
  'soummam-invoice-images-v1': 'invoice_images',
};

// Object-shaped keys stored in the settings table as JSON.
export const OBJECT_SETTING_KEYS = new Set([
  'soummam-invoice-settings-v1',
  'soummam-surveillance-config-v1',
  'soummam-sync-state-v1',
  'soummam-split-migration-v1',
  'soummam-admin-settings-v1',
]);

// Plain-string preferences, also in settings (never localStorage).
export const PREFERENCE_KEYS = new Set([
  'soummam-language',
  'soummam-theme',
  'soummam-sidebar-collapsed',
]);

export function databaseFileName(post) {
  return post === 'sales' ? 'soummam-sales.sqlite' : 'soummam-purchasing.sqlite';
}

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function firstString(record, fields) {
  for (const field of fields) {
    const value = record?.[field];
    if (typeof value === 'string' && value) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function firstNumber(record, fields) {
  for (const field of fields) {
    const value = Number(record?.[field]);
    if (record?.[field] !== undefined && record?.[field] !== null && Number.isFinite(value)) return value;
  }
  return null;
}

function extractedColumns(record) {
  return {
    ref_code: firstString(record, ['code', 'barcode', 'number', 'username', 'reference']),
    status: firstString(record, ['status', 'state']),
    event_date: firstString(record, ['date', 'createdAt', 'at', 'expiry', 'dueDate']),
    party_id: firstString(record, ['customerId', 'supplierId', 'driverId', 'vehicleId', 'productId']),
    amount: firstNumber(record, ['total', 'amount', 'balance', 'quantity']),
  };
}

export class SqliteStore {
  constructor({ filePath, post }) {
    if (!['purchasing', 'sales'].includes(post)) {
      throw storeError('invalid-post', `Unknown post: ${post}`);
    }
    this.post = post;
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    this.db = new Database(filePath);
    try {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = NORMAL');
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('busy_timeout = 5000');
      this.#createSchema();
      this.#checkIdentity();
      const integrity = this.integrityCheck();
      if (!integrity.ok) {
        throw storeError('database-corrupt', `SQLite integrity check failed: ${integrity.result}`);
      }
    } catch (error) {
      try { this.db.close(); } catch { /* already closed */ }
      throw error;
    }
    try { fs.chmodSync(filePath, 0o600); } catch { /* Windows ACLs differ */ }
  }

  #createSchema() {
    const statements = [
      `CREATE TABLE IF NOT EXISTS meta (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL
       )`,
      `CREATE TABLE IF NOT EXISTS settings (
         key TEXT PRIMARY KEY,
         value_json TEXT,
         value_text TEXT,
         updated_at TEXT NOT NULL
       )`,
      `CREATE TABLE IF NOT EXISTS quarantine (
         key TEXT PRIMARY KEY,
         raw TEXT NOT NULL,
         detected_at TEXT NOT NULL
       )`,
    ];
    for (const table of Object.values(COLLECTION_TABLES)) {
      statements.push(`CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY,
        position INTEGER NOT NULL,
        ref_code TEXT,
        status TEXT,
        event_date TEXT,
        party_id TEXT,
        amount REAL,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      statements.push(`CREATE INDEX IF NOT EXISTS idx_${table}_position ON ${table}(position)`);
      statements.push(`CREATE INDEX IF NOT EXISTS idx_${table}_ref ON ${table}(ref_code)`);
      statements.push(`CREATE INDEX IF NOT EXISTS idx_${table}_status ON ${table}(status)`);
      statements.push(`CREATE INDEX IF NOT EXISTS idx_${table}_date ON ${table}(event_date)`);
      statements.push(`CREATE INDEX IF NOT EXISTS idx_${table}_party ON ${table}(party_id)`);
    }
    this.db.transaction(() => {
      for (const statement of statements) this.db.prepare(statement).run();
    })();
  }

  #metaGet(key) {
    return this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  }

  #metaSet(key, value) {
    this.db.prepare(
      'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, String(value));
  }

  #checkIdentity() {
    const existingPost = this.#metaGet('post');
    if (existingPost && existingPost !== this.post) {
      throw storeError(
        'wrong-post-database',
        `Database belongs to ${existingPost}, not ${this.post}; refusing to open it here.`,
      );
    }
    const version = Number(this.#metaGet('schema_version') || 0);
    if (version > SCHEMA_VERSION) {
      throw storeError('schema-too-new', `Database schema ${version} is newer than supported ${SCHEMA_VERSION}.`);
    }
    this.db.transaction(() => {
      if (!existingPost) this.#metaSet('post', this.post);
      if (version < SCHEMA_VERSION) this.#metaSet('schema_version', SCHEMA_VERSION);
      if (!this.#metaGet('created_at')) this.#metaSet('created_at', new Date().toISOString());
    })();
  }

  integrityCheck() {
    const row = this.db.pragma('integrity_check', { simple: true });
    return { ok: row === 'ok', result: String(row) };
  }

  status() {
    const counts = {};
    for (const [key, table] of Object.entries(COLLECTION_TABLES)) {
      counts[key] = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    }
    return {
      post: this.post,
      fileName: path.basename(this.filePath),
      schemaVersion: Number(this.#metaGet('schema_version') || SCHEMA_VERSION),
      legacyMigratedAt: this.#metaGet('legacy_migrated_at'),
      counts,
    };
  }

  // ------------------------------------------------------------ reading --

  getRaw(key) {
    const table = COLLECTION_TABLES[key];
    if (table) {
      const rows = this.db.prepare(`SELECT data_json FROM ${table} ORDER BY position`).all();
      if (!rows.length && !this.#collectionTouched(key)) return null;
      return JSON.stringify(rows.map((row) => JSON.parse(row.data_json)));
    }
    if (OBJECT_SETTING_KEYS.has(key)) {
      const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
      return row ? row.value_json : null;
    }
    if (PREFERENCE_KEYS.has(key)) {
      const row = this.db.prepare('SELECT value_text FROM settings WHERE key = ?').get(key);
      return row ? row.value_text : null;
    }
    if (isQuarantineKey(key)) {
      const row = this.db.prepare('SELECT raw, detected_at FROM quarantine WHERE key = ?').get(key);
      return row ? JSON.stringify({ key: key.replace(/\.corrupt.*$/, ''), detectedAt: row.detected_at, raw: row.raw }) : null;
    }
    return null;
  }

  // A collection that was explicitly written as [] must read back as []
  // rather than "missing", matching localStorage semantics.
  #collectionTouched(key) {
    return this.#metaGet(`touched:${key}`) === '1';
  }

  snapshotRaw() {
    const data = {};
    for (const key of Object.keys(COLLECTION_TABLES)) {
      const raw = this.getRaw(key);
      if (raw !== null) data[key] = raw;
    }
    for (const key of [...OBJECT_SETTING_KEYS, ...PREFERENCE_KEYS]) {
      const raw = this.getRaw(key);
      if (raw !== null) data[key] = raw;
    }
    for (const row of this.db.prepare('SELECT key FROM quarantine ORDER BY key').all()) {
      data[row.key] = this.getRaw(row.key);
    }
    return data;
  }

  // ------------------------------------------------------------ writing --

  #validateEntry(key, raw) {
    if (typeof key !== 'string' || !key) throw storeError('invalid-key', 'Storage key must be a non-empty string.');
    if (raw !== null && typeof raw !== 'string') throw storeError('invalid-value', `${key}: value must be a string.`);
    if (raw !== null && raw.length > MAX_IPC_CHARS) throw storeError('value-too-large', `${key}: value too large.`);
    const known = COLLECTION_TABLES[key] || OBJECT_SETTING_KEYS.has(key)
      || PREFERENCE_KEYS.has(key) || isQuarantineKey(key);
    if (!known) throw storeError('unknown-key', `${key}: unknown storage key refused.`);
    if (raw !== null && !PREFERENCE_KEYS.has(key)) {
      const result = validateStoredValue(key, raw);
      if (!result.ok) throw storeError('invalid-value', `${key}: ${result.reason}`);
    }
  }

  #writeEntry(key, raw, now) {
    const table = COLLECTION_TABLES[key];
    if (table) {
      this.db.prepare(`DELETE FROM ${table}`).run();
      if (raw === null) {
        this.db.prepare('DELETE FROM meta WHERE key = ?').run(`touched:${key}`);
        return;
      }
      const records = JSON.parse(raw);
      const insert = this.db.prepare(
        `INSERT INTO ${table}(id, position, ref_code, status, event_date, party_id, amount, data_json, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const seen = new Set();
      records.forEach((record, index) => {
        let id = typeof record.id === 'string' && record.id ? record.id : `row-${index}`;
        if (seen.has(id)) id = `${id}#${index}`;
        seen.add(id);
        const columns = extractedColumns(record);
        insert.run(
          id, index, columns.ref_code, columns.status, columns.event_date,
          columns.party_id, columns.amount, JSON.stringify(record), now,
        );
      });
      this.#metaSet(`touched:${key}`, '1');
      return;
    }
    if (OBJECT_SETTING_KEYS.has(key) || PREFERENCE_KEYS.has(key)) {
      if (raw === null) {
        this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
      } else if (OBJECT_SETTING_KEYS.has(key)) {
        this.db.prepare(
          `INSERT INTO settings(key, value_json, value_text, updated_at) VALUES(?, ?, NULL, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, value_text = NULL, updated_at = excluded.updated_at`,
        ).run(key, raw, now);
      } else {
        this.db.prepare(
          `INSERT INTO settings(key, value_json, value_text, updated_at) VALUES(?, NULL, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = NULL, value_text = excluded.value_text, updated_at = excluded.updated_at`,
        ).run(key, raw, now);
      }
      return;
    }
    // Quarantine entry: raw here is the JSON wrapper the data layer stores.
    if (raw === null) {
      this.db.prepare('DELETE FROM quarantine WHERE key = ?').run(key);
    } else {
      let inner = raw;
      let detectedAt = now;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.raw === 'string') {
          inner = parsed.raw;
          if (typeof parsed.detectedAt === 'string') detectedAt = parsed.detectedAt;
        }
      } catch { /* keep raw as-is */ }
      this.db.prepare(
        `INSERT INTO quarantine(key, raw, detected_at) VALUES(?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET raw = excluded.raw, detected_at = excluded.detected_at`,
      ).run(key, inner, detectedAt);
    }
  }

  /**
   * Atomic multi-key write. entries: [[key, rawStringOrNull], ...].
   * Every entry is validated before the transaction starts; any failure
   * inside rolls the whole batch back.
   */
  writeRawMany(entries) {
    if (!Array.isArray(entries) || entries.length > MAX_IPC_ENTRIES) {
      throw storeError('invalid-entries', 'Too many entries in one write.');
    }
    let total = 0;
    for (const [key, raw] of entries) {
      this.#validateEntry(key, raw);
      total += raw ? raw.length : 0;
      if (total > MAX_IPC_CHARS) throw storeError('value-too-large', 'Write payload too large.');
    }
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const [key, raw] of entries) this.#writeEntry(key, raw, now);
    })();
    return { ok: true, written: entries.map(([key]) => key) };
  }

  /**
   * Replace the whole database content with validated backup data, in one
   * transaction. UI preferences survive a restore unless the backup
   * carries its own language. Throws before touching anything when the
   * data is structurally invalid.
   */
  replaceAllRaw(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw storeError('invalid-data', 'Restore data must be an object.');
    }
    const entries = Object.entries(data);
    if (entries.length > MAX_IPC_ENTRIES) throw storeError('invalid-data', 'Too many keys in restore data.');
    for (const [key, raw] of entries) {
      if (!isKnownStorageKey(key) && !isQuarantineKey(key)) {
        throw storeError('unknown-key', `${key}: unknown storage key refused.`);
      }
      this.#validateEntry(key, raw);
    }
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const table of Object.values(COLLECTION_TABLES)) this.db.prepare(`DELETE FROM ${table}`).run();
      this.db.prepare("DELETE FROM meta WHERE key LIKE 'touched:%'").run();
      this.db.prepare('DELETE FROM quarantine').run();
      this.db.prepare(
        `DELETE FROM settings WHERE key IN (${[...OBJECT_SETTING_KEYS].map(() => '?').join(',')})`,
      ).run(...OBJECT_SETTING_KEYS);
      for (const [key, raw] of entries) this.#writeEntry(key, raw, now);
    })();
    return { ok: true, restored: entries.map(([key]) => key) };
  }

  /**
   * One-time migration from the localStorage era. `data` is the logical
   * key map the renderer collected (scoped keys already unscoped, legacy
   * unified keys as fallback). Valid values are imported only into empty
   * collections/settings so a retry or an existing database is never
   * overwritten; corrupt values are quarantined and reported, never
   * silently dropped. The marker is set in the same transaction, and
   * the localStorage source is left untouched by the caller.
   */
  importLegacyRaw(data) {
    if (this.#metaGet('legacy_migrated_at')) {
      return { ok: true, alreadyMigrated: true, imported: [], quarantined: [], skipped: [] };
    }
    const imported = [];
    const quarantined = [];
    const skipped = [];
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const [key, raw] of Object.entries(data || {})) {
        if (typeof raw !== 'string' || raw === '') { skipped.push(key); continue; }
        const known = COLLECTION_TABLES[key] || OBJECT_SETTING_KEYS.has(key)
          || PREFERENCE_KEYS.has(key) || isQuarantineKey(key);
        if (!known) { skipped.push(key); continue; }
        if (!PREFERENCE_KEYS.has(key) && !validateStoredValue(key, raw).ok) {
          const quarantineKey = isQuarantineKey(key) ? key : `${key}.corrupt`;
          this.#writeEntry(quarantineKey, JSON.stringify({ key, detectedAt: now, raw }), now);
          quarantined.push(key);
          continue;
        }
        const existing = this.getRaw(key);
        const existingEmpty = existing === null || existing === '[]' || existing === '{}';
        if (!existingEmpty) { skipped.push(key); continue; }
        this.#writeEntry(key, raw, now);
        imported.push(key);
      }
      this.#metaSet('legacy_migrated_at', now);
      this.#metaSet('legacy_imported_keys', JSON.stringify(imported));
    })();
    return { ok: true, alreadyMigrated: false, imported, quarantined, skipped };
  }

  /** Consistent online copy of the database file (VACUUM INTO). */
  vacuumInto(destinationPath) {
    const resolved = path.resolve(destinationPath);
    if (fs.existsSync(resolved)) {
      throw storeError('destination-exists', `Refusing to overwrite ${resolved}.`);
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
    this.db.prepare('VACUUM INTO ?').run(resolved);
    try { fs.chmodSync(resolved, 0o600); } catch { /* Windows ACLs differ */ }
    return { ok: true, fileName: path.basename(resolved) };
  }

  checkpoint() {
    try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* closing anyway */ }
  }

  close() {
    this.checkpoint();
    this.db.close();
  }
}

export function openSqliteStore({ userDataDir, post }) {
  return new SqliteStore({
    filePath: path.join(userDataDir, databaseFileName(post)),
    post,
  });
}
