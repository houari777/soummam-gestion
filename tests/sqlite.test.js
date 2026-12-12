// SQLite storage tests (feature/sqlite-storage).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SqliteStore, databaseFileName, openSqliteStore } from '../electron/sqlite-store.js';
import { createSqliteStorage } from '../src/lib/sqlite-storage.js';
import { applyEvents, collectChanges, emptySyncState } from '../src/lib/sync.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sqlite-'));
}

function openStore(post = 'purchasing', dir = tempDir()) {
  return { store: openSqliteStore({ userDataDir: dir, post }), dir };
}

function bridgeFor(store) {
  const wrap = (fn) => {
    try { return fn(); } catch (error) { return { ok: false, error: error.code || error.message }; }
  };
  return {
    status: () => wrap(() => ({ ok: true, ...store.status() })),
    snapshot: () => wrap(() => ({ ok: true, data: store.snapshotRaw() })),
    writeMany: (entries) => wrap(() => store.writeRawMany(entries)),
    replaceAll: (data) => wrap(() => store.replaceAllRaw(data)),
    importLegacy: (data) => wrap(() => store.importLegacyRaw(data)),
  };
}

function fakeLegacy(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('schema: entity tables, meta identity, WAL and integrity', () => {
  const { store, dir } = openStore();
  const tables = store.db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'",
  ).all().map((row) => row.name);
  for (const expected of ['meta', 'settings', 'quarantine', 'products', 'suppliers',
    'purchase_invoices', 'stock_lots', 'customers', 'sales_invoices', 'users',
    'audit_log', 'audit_archive', 'sync_outbox', 'sync_conflicts', 'delivery_routes']) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }
  assert.equal(store.db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(store.db.pragma('foreign_keys', { simple: true }), 1);
  assert.equal(store.integrityCheck().ok, true);
  assert.equal(store.status().post, 'purchasing');
  assert.equal(store.status().fileName, 'soummam-purchasing.sqlite');
  assert.ok(fs.existsSync(path.join(dir, databaseFileName('purchasing'))));
  store.close();
});

test('CRUD round-trip with indexed extracted columns and position order', () => {
  const { store } = openStore();
  store.writeRawMany([
    ['soummam-nomenclature-v1', JSON.stringify([
      { id: 'p2', code: 'B', name: 'Second', referencePrice: 20 },
      { id: 'p1', code: 'A', name: 'First', referencePrice: 10 },
    ])],
    ['soummam-invoice-settings-v1', JSON.stringify({ tva: 19 })],
    ['soummam-language', 'ar'],
  ]);
  const products = JSON.parse(store.getRaw('soummam-nomenclature-v1'));
  assert.deepEqual(products.map((p) => p.id), ['p2', 'p1']);
  const row = store.db.prepare('SELECT ref_code FROM products WHERE id = ?').get('p1');
  assert.equal(row.ref_code, 'A');
  assert.deepEqual(JSON.parse(store.getRaw('soummam-invoice-settings-v1')), { tva: 19 });
  assert.equal(store.getRaw('soummam-language'), 'ar');
  // Explicit empty collection reads back as [], missing stays null.
  store.writeRawMany([['soummam-suppliers-v1', '[]']]);
  assert.equal(store.getRaw('soummam-suppliers-v1'), '[]');
  assert.equal(store.getRaw('soummam-sales-customers-v1'), null);
  store.close();
});

test('multi-key write is atomic: invalid entry rolls everything back', () => {
  const { store } = openStore();
  store.writeRawMany([['soummam-suppliers-v1', JSON.stringify([{ id: 's1', name: 'Keep' }])]]);
  assert.throws(() => store.writeRawMany([
    ['soummam-suppliers-v1', JSON.stringify([{ id: 's2', name: 'Lost' }])],
    ['soummam-nomenclature-v1', 'not-json'],
  ]));
  assert.deepEqual(JSON.parse(store.getRaw('soummam-suppliers-v1')), [{ id: 's1', name: 'Keep' }]);
  assert.equal(store.getRaw('soummam-nomenclature-v1'), null);
  // Unknown keys and SQL-injection-shaped keys are refused, never executed.
  assert.throws(() => store.writeRawMany([['products; DROP TABLE products', '[]']]));
  assert.equal(store.integrityCheck().ok, true);
  store.close();
});

test('legacy localStorage import: validated, quarantined, idempotent', () => {
  const { store } = openStore('sales');
  const report = store.importLegacyRaw({
    'soummam-sales-customers-v1': JSON.stringify([{ id: 'c1', name: 'Client' }]),
    'soummam-sales-invoices-v1': '{corrupt',
    'soummam-language': 'fr',
    'foreign-key': 'x',
  });
  assert.equal(report.alreadyMigrated, false);
  assert.ok(report.imported.includes('soummam-sales-customers-v1'));
  assert.deepEqual(report.quarantined, ['soummam-sales-invoices-v1']);
  assert.equal(store.getRaw('soummam-sales-invoices-v1'), null);
  const quarantine = JSON.parse(store.getRaw('soummam-sales-invoices-v1.corrupt'));
  assert.equal(quarantine.raw, '{corrupt');
  const again = store.importLegacyRaw({
    'soummam-sales-customers-v1': JSON.stringify([{ id: 'c2', name: 'Overwrite attempt' }]),
  });
  assert.equal(again.alreadyMigrated, true);
  assert.deepEqual(JSON.parse(store.getRaw('soummam-sales-customers-v1')), [{ id: 'c1', name: 'Client' }]);
  store.close();
});

test('renderer facade migrates scoped legacy keys and writes through to SQLite', () => {
  const { store } = openStore('purchasing');
  const legacy = fakeLegacy({
    'soummam-purchasing-suppliers-v1': JSON.stringify([{ id: 's1', name: 'Scoped' }]),
    'soummam-nomenclature-v1': JSON.stringify([{ id: 'p1', code: 'A' }]),
  });
  const storage = createSqliteStorage(bridgeFor(store), legacy, 'purchasing');
  assert.deepEqual(JSON.parse(storage.getItem('soummam-suppliers-v1')), [{ id: 's1', name: 'Scoped' }]);
  assert.deepEqual(JSON.parse(storage.getItem('soummam-nomenclature-v1')), [{ id: 'p1', code: 'A' }]);
  // Legacy source untouched.
  assert.ok(legacy.map.has('soummam-purchasing-suppliers-v1'));
  storage.setItem('soummam-theme', 'dark');
  assert.equal(store.getRaw('soummam-theme'), 'dark');
  assert.equal(storage.transact([
    ['soummam-suppliers-v1', JSON.stringify([{ id: 's2' }])],
    ['soummam-nomenclature-v1', 'broken'],
  ]), false);
  assert.deepEqual(JSON.parse(storage.getItem('soummam-suppliers-v1')), [{ id: 's1', name: 'Scoped' }]);
  store.close();
});

test('replace-all restore is atomic and rejects foreign/corrupt data', () => {
  const { store } = openStore();
  store.writeRawMany([['soummam-suppliers-v1', JSON.stringify([{ id: 'old' }])]]);
  assert.throws(() => store.replaceAllRaw({ 'soummam-suppliers-v1': '{bad' }));
  assert.deepEqual(JSON.parse(store.getRaw('soummam-suppliers-v1')), [{ id: 'old' }]);
  assert.throws(() => store.replaceAllRaw({ 'unknown-key': '[]' }));
  store.replaceAllRaw({
    'soummam-suppliers-v1': JSON.stringify([{ id: 'new' }]),
    'soummam-users-v1': JSON.stringify([{ id: 'u1', username: 'owner', role: 'owner' }]),
  });
  assert.deepEqual(JSON.parse(store.getRaw('soummam-suppliers-v1')), [{ id: 'new' }]);
  assert.equal(store.getRaw('soummam-nomenclature-v1'), null);
  store.close();
});

test('wrong-post and corrupt database files are refused', () => {
  const dir = tempDir();
  const purchasing = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
  purchasing.close();
  assert.throws(
    () => new SqliteStore({ filePath: path.join(dir, databaseFileName('purchasing')), post: 'sales' }),
    /belongs to purchasing/,
  );
  const corruptPath = path.join(dir, 'corrupt.sqlite');
  fs.writeFileSync(corruptPath, 'this is not a sqlite database at all');
  assert.throws(() => new SqliteStore({ filePath: corruptPath, post: 'sales' }));
});

test('the two programs keep separate database files and data', () => {
  const dir = tempDir();
  const purchasing = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
  const sales = openSqliteStore({ userDataDir: dir, post: 'sales' });
  purchasing.writeRawMany([['soummam-users-v1', JSON.stringify([{ id: 'owner-p' }])]]);
  sales.writeRawMany([['soummam-users-v1', JSON.stringify([{ id: 'owner-s' }])]]);
  assert.deepEqual(JSON.parse(purchasing.getRaw('soummam-users-v1')), [{ id: 'owner-p' }]);
  assert.deepEqual(JSON.parse(sales.getRaw('soummam-users-v1')), [{ id: 'owner-s' }]);
  assert.ok(fs.existsSync(path.join(dir, 'soummam-purchasing.sqlite')));
  assert.ok(fs.existsSync(path.join(dir, 'soummam-sales.sqlite')));
  purchasing.close();
  sales.close();
});

test('VACUUM INTO produces a consistent standalone copy', () => {
  const { store, dir } = openStore();
  store.writeRawMany([['soummam-suppliers-v1', JSON.stringify([{ id: 's1', name: 'Copy me' }])]]);
  const destination = path.join(dir, 'copy.sqlite');
  store.vacuumInto(destination);
  const copy = new Database(destination, { readonly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n, 1);
  assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok');
  copy.close();
  assert.throws(() => store.vacuumInto(destination), /Refusing to overwrite/);
  store.close();
});

test('sync events apply over SQLite without duplication', () => {
  const dir = tempDir();
  const purchasing = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
  const sales = openSqliteStore({ userDataDir: dir, post: 'sales' });
  purchasing.writeRawMany([
    ['soummam-nomenclature-v1', JSON.stringify([{ id: 'p1', code: 'MILK1', name: 'Lait 1L' }])],
    ['soummam-stock-lots-v1', JSON.stringify([
      { id: 'lot-a', code: 'MILK1', expiry: '2027-01-10', receivedAt: '2026-12-01', remaining: 10 },
    ])],
  ]);
  const purchasingData = {
    'soummam-nomenclature-v1': JSON.parse(purchasing.getRaw('soummam-nomenclature-v1')),
    'soummam-stock-lots-v1': JSON.parse(purchasing.getRaw('soummam-stock-lots-v1')),
  };
  let counter = 0;
  const collected = collectChanges({
    post: 'purchasing', data: purchasingData, state: emptySyncState('dev-p'),
    outbox: [], conflicts: [], now: '2026-12-12T00:00:00.000Z',
    makeId: () => `evt-sqlite-${++counter}`,
  });
  const events = collected.outbox.filter((event) => !event.ackedAt);
  assert.ok(events.length >= 2);
  const applyToSales = () => applyEvents({
    post: 'sales',
    data: {
      'soummam-nomenclature-v1': JSON.parse(sales.getRaw('soummam-nomenclature-v1') || '[]'),
      'soummam-stock-lots-v1': JSON.parse(sales.getRaw('soummam-stock-lots-v1') || '[]'),
    },
    state: JSON.parse(sales.getRaw('soummam-sync-state-v1') || 'null') || emptySyncState('dev-s'),
    conflicts: [],
    events,
    now: '2026-12-12T00:01:00.000Z',
    today: '2026-12-12',
  });
  const first = applyToSales();
  sales.writeRawMany([
    ['soummam-nomenclature-v1', JSON.stringify(first.data['soummam-nomenclature-v1'])],
    ['soummam-stock-lots-v1', JSON.stringify(first.data['soummam-stock-lots-v1'])],
    ['soummam-sync-state-v1', JSON.stringify(first.state)],
  ]);
  // Re-applying the same events (retry after a dropped connection) must
  // not duplicate records in the SQLite mirror.
  const second = applyToSales();
  sales.writeRawMany([
    ['soummam-nomenclature-v1', JSON.stringify(second.data['soummam-nomenclature-v1'])],
    ['soummam-stock-lots-v1', JSON.stringify(second.data['soummam-stock-lots-v1'])],
    ['soummam-sync-state-v1', JSON.stringify(second.state)],
  ]);
  assert.equal(JSON.parse(sales.getRaw('soummam-nomenclature-v1')).length, 1);
  assert.equal(JSON.parse(sales.getRaw('soummam-stock-lots-v1')).length, 1);
  purchasing.close();
  sales.close();
});
