'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../electron/database.cjs');

test('creates an independent SQLite database and initializes sync ledgers', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-db-'));
  const store = openDatabase(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const status = store.getStatus();
  assert.equal(status.engine, 'sqlite');
  assert.equal(status.connected, true);
  assert.equal(status.schemaVersion, 1);
  assert.equal(status.workstationRole, 'unconfigured');
  assert.equal(status.pendingEvents, 0);
  assert.equal(status.openConflicts, 0);

  const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  for (const table of ['app_kv_store','app_meta','audit_log','sync_outbox','sync_inbox','sync_peers','sync_conflicts']) {
    assert.ok(tables.includes(table), 'missing table: ' + table);
  }
});

test('outbox prevents duplicate origin sequence numbers', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-db-'));
  const store = openDatabase(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const insert = store.db.prepare(`
    INSERT INTO sync_outbox(
      event_id, origin_device_id, aggregate_type, aggregate_id, event_type,
      schema_version, sequence_no, payload_json, payload_sha256, occurred_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const row = ['event-1','device-a','customer','customer-1','customer.updated',1,1,'{}','checksum','2026-12-08T00:00:00.000Z'];
  insert.run(...row);
  assert.throws(() => insert.run('event-2',...row.slice(1)), /UNIQUE constraint failed/);
});

test('SQLite storage survives closing and reopening the workstation database', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-storage-'));
  const first = openDatabase(dir);
  first.storage.set('soummam-nomenclature-v1', JSON.stringify([{ id: 'p-1', name: 'Test product' }]));
  first.close();

  const second = openDatabase(dir);
  t.after(() => {
    second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const rows = second.storage.all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].storage_key, 'soummam-nomenclature-v1');
  assert.deepEqual(JSON.parse(rows[0].storage_value), [{ id: 'p-1', name: 'Test product' }]);
});

test('workstation role accepts only admin or sales', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-role-'));
  const store = openDatabase(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(store.setWorkstationRole('admin'), 'admin');
  assert.equal(store.getStatus().workstationRole, 'admin');
  assert.equal(store.setWorkstationRole('sales'), 'sales');
  assert.equal(store.getStatus().workstationRole, 'sales');
  assert.throws(() => store.setWorkstationRole('shared'), /Invalid workstation role/);
});

test('Admin and Sales installations keep separate local databases', t => {
  const adminDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-admin-'));
  const salesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sales-'));
  const admin = openDatabase(adminDir);
  const sales = openDatabase(salesDir);
  t.after(() => {
    admin.close();
    sales.close();
    fs.rmSync(adminDir, { recursive: true, force: true });
    fs.rmSync(salesDir, { recursive: true, force: true });
  });

  admin.setWorkstationRole('admin');
  sales.setWorkstationRole('sales');
  admin.storage.set('soummam-test', 'admin-only');
  sales.storage.set('soummam-test', 'sales-only');

  const adminId = admin.db.prepare("SELECT value FROM app_meta WHERE key='database_id'").get().value;
  const salesId = sales.db.prepare("SELECT value FROM app_meta WHERE key='database_id'").get().value;
  assert.notEqual(adminId, salesId);
  assert.equal(admin.storage.all()[0].storage_value, 'admin-only');
  assert.equal(sales.storage.all()[0].storage_value, 'sales-only');
  assert.equal(admin.getStatus().workstationRole, 'admin');
  assert.equal(sales.getStatus().workstationRole, 'sales');
});

test('legacy migration seeds all browser keys atomically and never overwrites SQLite data', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-migrate-'));
  const store = openDatabase(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(store.storage.seedIfEmpty({ alpha: '1', beta: '2' }), true);
  assert.equal(store.storage.seedIfEmpty({ gamma: '3' }), false);
  assert.deepEqual(store.storage.all().map(x => [x.storage_key, x.storage_value]), [['alpha', '1'], ['beta', '2']]);
});

test('restore replacement is atomic and removes keys absent from the backup', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-restore-'));
  const store = openDatabase(dir);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  store.storage.set('old-key', 'old');
  store.storage.replaceAll({ 'restored-key': 'restored' });
  assert.deepEqual(store.storage.all().map(x => [x.storage_key, x.storage_value]), [['restored-key', 'restored']]);
});
