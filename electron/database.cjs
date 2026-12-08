'use strict';

const Database = require('better-sqlite3');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_VERSION = 1;

function openDatabase(userDataPath) {
  fs.mkdirSync(userDataPath, { recursive: true });
  const filePath = path.join(userDataPath, 'soummam-local.sqlite');
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_kv_store (
      storage_key TEXT PRIMARY KEY,
      storage_value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      event_id TEXT PRIMARY KEY,
      actor_id TEXT,
      action TEXT NOT NULL,
      aggregate_type TEXT,
      aggregate_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_log_occurred_at ON audit_log(occurred_at);
    CREATE TABLE IF NOT EXISTS sync_outbox (
      event_id TEXT PRIMARY KEY,
      origin_device_id TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      sequence_no INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'queued'
        CHECK(delivery_status IN ('queued','sent','acknowledged','rejected','needs_review')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      UNIQUE(origin_device_id, sequence_no)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_sequence ON sync_outbox(delivery_status, sequence_no);
    CREATE TABLE IF NOT EXISTS sync_inbox (
      event_id TEXT PRIMARY KEY,
      origin_device_id TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      sequence_no INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      applied_at TEXT,
      processing_status TEXT NOT NULL DEFAULT 'received'
        CHECK(processing_status IN ('received','applied','rejected','needs_review')),
      rejection_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sync_inbox_status ON sync_inbox(processing_status, received_at);
    CREATE TABLE IF NOT EXISTS sync_peers (
      peer_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      paired_at TEXT NOT NULL,
      last_seen_at TEXT,
      status TEXT NOT NULL DEFAULT 'paired'
        CHECK(status IN ('paired','paused','revoked'))
    );
    CREATE TABLE IF NOT EXISTS sync_conflicts (
      conflict_id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      local_snapshot_json TEXT,
      incoming_payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
        CHECK(status IN ('open','resolved','dismissed')),
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
  `);

  const current = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version || 0;
  if (current < SCHEMA_VERSION) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(SCHEMA_VERSION, now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('database_id', crypto.randomUUID(), now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('device_id', crypto.randomUUID(), now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('workstation_role', 'unconfigured', now);
  }

  const getMeta = db.prepare('SELECT value FROM app_meta WHERE key = ?');
  const readAllStorage = db.prepare('SELECT storage_key, storage_value FROM app_kv_store ORDER BY storage_key');
  const writeStorage = db.prepare('INSERT INTO app_kv_store(storage_key, storage_value, updated_at) VALUES (?, ?, ?) ON CONFLICT(storage_key) DO UPDATE SET storage_value = excluded.storage_value, updated_at = excluded.updated_at');
  const removeStorage = db.prepare('DELETE FROM app_kv_store WHERE storage_key = ?');
  const clearStorage = db.prepare('DELETE FROM app_kv_store');
  return {
    db,
    close: () => db.close(),
    storage: {
      all: () => readAllStorage.all(),
      seedIfEmpty: entries => db.transaction(() => {
        if (db.prepare('SELECT COUNT(*) AS count FROM app_kv_store').get().count > 0) return false;
        const now = new Date().toISOString();
        for (const [key, value] of Object.entries(entries)) writeStorage.run(key, value, now);
        return true;
      })(),
      set: (key, value) => writeStorage.run(key, value, new Date().toISOString()),
      replaceAll: entries => db.transaction(() => {
        clearStorage.run();
        const now = new Date().toISOString();
        for (const [key, value] of Object.entries(entries)) writeStorage.run(key, value, now);
      })(),
      remove: key => removeStorage.run(key),
      clear: () => clearStorage.run()
    },
    setWorkstationRole: role => {
      if (!['admin','sales'].includes(role)) throw new Error('Invalid workstation role');
      db.prepare('INSERT INTO app_meta(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run('workstation_role', role, new Date().toISOString());
      return role;
    },
    getStatus: () => ({
      engine: 'sqlite',
      connected: db.open,
      schemaVersion: SCHEMA_VERSION,
      workstationRole: getMeta.get('workstation_role')?.value || 'unconfigured',
      pendingEvents: db.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE delivery_status IN ('queued','sent')").get().count,
      openConflicts: db.prepare("SELECT COUNT(*) AS count FROM sync_conflicts WHERE status = 'open'").get().count
    })
  };
}

module.exports = { openDatabase, SCHEMA_VERSION };
