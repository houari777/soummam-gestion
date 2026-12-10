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
  assert.equal(status.schemaVersion, 12);
  assert.equal(status.workstationRole, 'unconfigured');
  assert.equal(status.pendingEvents, 0);
  assert.equal(status.openConflicts, 0);

  const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
  for (const table of ['app_kv_store','app_meta','audit_log','sync_outbox','sync_inbox','sync_peers','sync_conflicts']) {
    assert.ok(tables.includes(table), 'missing table: ' + table);
  }
  const documentColumns = store.db.prepare('PRAGMA table_info(inventory_documents)').all().map(row => row.name);
  assert.ok(documentColumns.includes('allocation_policy'));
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


test('Admin outbox publishes a safe catalogue projection without purchase prices', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-outbox-catalogue-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.storage.set('soummam-nomenclature-v1', JSON.stringify([{
    id: 1, code: 'A1', barcode: '123', name: 'Produit', unit: 'Carton',
    referencePrice: 120, lastPrice: 80, supplier: 'Supplier Secret'
  }]));
  const [event] = store.sync.pending();
  assert.equal(event.aggregateType, 'soummam-nomenclature-v1');
  assert.equal(event.payload.targetKey, 'soummam-shared-catalog-v1');
  const product = JSON.parse(event.payload.value)[0];
  assert.equal(product.name, 'Produit');
  assert.equal('referencePrice' in product, false);
  assert.equal('lastPrice' in product, false);
  assert.equal('supplier' in product, false);
  assert.equal(store.getStatus().pendingEvents, 1);
});

test('Admin stock outbox publishes quantities only and excludes purchase costs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-outbox-stock-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.storage.set('soummam-stock-lots-v1', JSON.stringify([
    { code: 'A1', remaining: 5, unitPrice: 70 },
    { code: 'A1', remaining: 3, unitPrice: 90 },
    { code: 'B2', remaining: 0, unitPrice: 10 }
  ]));
  const event = store.sync.pending()[0];
  assert.equal(event.payload.targetKey, 'soummam-shared-stock-v1');
  assert.deepEqual(JSON.parse(event.payload.value), [{ code: 'A1', available: 8 }]);
});

test('Sales snapshots replicate only to the Admin management projection', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sales-outbox-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-invoices-v1', JSON.stringify([{ id: 'INV-1', total: 500 }]));
  const event = store.sync.pending()[0];
  assert.equal(event.payload.targetKey, 'soummam-replica-sales-invoices-v1');
  assert.deepEqual(JSON.parse(event.payload.value), [{ id: 'INV-1', total: 500 }]);
});

test('Incoming projection is applied once, validates sequence and rejects unauthorized keys', t => {
  const adminDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sync-source-'));
  const salesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sync-target-'));
  const admin = openDatabase(adminDir);
  const sales = openDatabase(salesDir);
  t.after(() => {
    admin.close(); sales.close();
    fs.rmSync(adminDir, { recursive: true, force: true });
    fs.rmSync(salesDir, { recursive: true, force: true });
  });
  admin.setWorkstationRole('admin');
  sales.setWorkstationRole('sales');
  admin.storage.set('soummam-nomenclature-v1', JSON.stringify([{ id: 1, code: 'A1', name: 'Produit' }]));
  const event = admin.sync.pending()[0];
  const peerId = admin.sync.deviceId();
  assert.deepEqual(sales.sync.applyIncomingEvent(event, peerId), { duplicate: false, status: 'applied', targetKey: 'soummam-shared-catalog-v1', value: event.payload.value });
  assert.deepEqual(JSON.parse(sales.storage.all().find(x => x.storage_key === 'soummam-shared-catalog-v1').storage_value), [
    { id: 1, code: 'A1', barcode: '', name: 'Produit', format: '', pack: '', unit: 'Carton', salePrice: null }
  ]);
  assert.deepEqual(sales.sync.applyIncomingEvent(event, peerId), { duplicate: true, status: 'applied' });
  assert.equal(sales.getStatus().pendingEvents, 0);
  const unauthorized = { ...event, eventId: 'other-event', sequence: 2, payload: { targetKey: 'soummam-sales-invoices-v1', value: '[]' } };
  const crypto = require('node:crypto');
  unauthorized.payloadSha256 = crypto.createHash('sha256').update(JSON.stringify(unauthorized.payload)).digest('hex');
  assert.throws(() => sales.sync.applyIncomingEvent(unauthorized, peerId), /not authorized/);
});

test('Syncable writes roll back when their projection cannot be validated', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sync-rollback-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  assert.throws(() => store.storage.set('soummam-nomenclature-v1', '{broken'), /valid JSON/);
  assert.equal(store.storage.all().length, 0);
  assert.equal(store.getStatus().pendingEvents, 0);
});


test('paired peer credentials are hash-verified and revocable by status', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-peer-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const crypto = require('node:crypto');
  const token = 'random-long-pairing-token';
  store.sync.savePeer({
    peerId: '12345678-1234-1234-1234-123456789abc',
    displayName: 'Sales workstation',
    secretHash: crypto.createHash('sha256').update(token).digest('hex'),
    secretCiphertext: Buffer.from('encrypted').toString('base64'),
    remoteUrl: 'http://192.168.1.20:43821'
  });
  assert.equal(store.sync.authenticatePeer('12345678-1234-1234-1234-123456789abc', token), true);
  assert.equal(store.sync.authenticatePeer('12345678-1234-1234-1234-123456789abc', 'wrong-token'), false);
  assert.equal(store.sync.peers()[0].display_name, 'Sales workstation');
});

test('an authenticated sender cannot redirect a valid event to another allowed projection', t => {
  const adminDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-source-map-'));
  const salesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-target-map-'));
  const admin = openDatabase(adminDir);
  const sales = openDatabase(salesDir);
  t.after(() => {
    admin.close(); sales.close();
    fs.rmSync(adminDir, { recursive: true, force: true });
    fs.rmSync(salesDir, { recursive: true, force: true });
  });
  admin.setWorkstationRole('admin');
  sales.setWorkstationRole('sales');
  admin.storage.set('soummam-nomenclature-v1', JSON.stringify([{ code: 'A1', name: 'Item' }]));
  const event = admin.sync.pending()[0];
  const forged = { ...event, payload: { ...event.payload, targetKey: 'soummam-shared-stock-v1' } };
  const crypto = require('node:crypto');
  forged.payloadSha256 = crypto.createHash('sha256').update(JSON.stringify(forged.payload)).digest('hex');
  assert.throws(() => sales.sync.applyIncomingEvent(forged, admin.sync.deviceId()), /not authorized/);
});


test('peer-rejected outbox events are held for explicit review and counted', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-sync-review-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-orders-v1', JSON.stringify([{ id: 'ORDER-1' }]));
  const [event] = store.sync.pending();
  assert.equal(store.sync.markNeedsReview(event.eventId, 'Sequence gap'), true);
  assert.equal(store.sync.pending().length, 0);
  assert.equal(store.getStatus().openConflicts, 1);
  assert.equal(store.db.prepare('SELECT delivery_status FROM sync_outbox WHERE event_id=?').get(event.eventId).delivery_status, 'needs_review');
});


test('conflict review lists safe metadata and can retry an event transactionally', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-conflict-retry-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-orders-v1', JSON.stringify([{ id: 'ORDER-RETRY' }]));
  const [event] = store.sync.pending();
  store.sync.markNeedsReview(event.eventId, 'Sequence gap');
  const [conflict] = store.sync.conflicts();
  assert.equal(conflict.eventId, event.eventId);
  assert.equal(conflict.aggregateId, 'soummam-sales-orders-v1');
  assert.equal(conflict.payload.value.includes('ORDER-RETRY'), true);
  assert.equal(store.sync.retryConflict(conflict.conflictId), true);
  assert.equal(store.sync.conflicts().length, 0);
  assert.equal(store.sync.pending()[0].eventId, event.eventId);
  assert.equal(store.sync.retryConflict(conflict.conflictId), false);
});



test('normalized inventory receipts and FEFO issues are atomic and auditable', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-inventory-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({ code: 'MILK-1L', name: 'Milk 1L', unit: 'Carton' });
  store.inventory.receive({
    documentNumber: 'REC-001', documentDate: '2026-12-01', actorId: 'admin-1',
    lines: [
      { code: 'MILK-1L', lotNumber: 'LOT-LATE', expiryDate: '2027-06-30', quantity: 10, unitCostMinor: 12500 },
      { code: 'MILK-1L', lotNumber: 'LOT-EARLY', expiryDate: '2027-01-15', quantity: 5, unitCostMinor: 12000 }
    ]
  });
  assert.equal(store.inventory.balances()[0].available, 15);
  const retryReceipt = store.inventory.receive({ documentNumber: 'REC-001', documentDate: '2026-12-01', lines: [{ code: 'MILK-1L', lotNumber: 'SHOULD-NOT-DUPLICATE', quantity: 99, unitCostMinor: 1 }] });
  assert.equal(retryReceipt.alreadyReceived, true);
  assert.equal(store.inventory.balances()[0].available, 15);
  const issued = store.inventory.issue({
    documentNumber: 'ISS-001', documentDate: '2026-12-08', reason: 'Customer order SO-77', actorId: 'admin-1',
    lines: [{ code: 'MILK-1L', quantity: 7 }]
  });
  assert.equal(issued.allocations.length, 2);
  assert.equal(issued.allocations[0].lotNumber, 'LOT-EARLY');
  assert.equal(issued.allocations[0].quantity, 5);
  assert.equal(issued.allocations[1].lotNumber, 'LOT-LATE');
  assert.equal(issued.allocations[1].quantity, 2);
  assert.equal(store.inventory.balances()[0].available, 8);
  assert.equal(store.inventory.movements().length, 4);
  assert.equal(store.inventory.movements(20).find(row => row.documentNumber === 'ISS-001').allocationPolicy, 'FEFO');
  const movementId = store.db.prepare('SELECT movement_id FROM inventory_movements WHERE document_id=? LIMIT 1').get(issued.documentId).movement_id;
  assert.throws(() => store.db.prepare('UPDATE inventory_movements SET quantity=99 WHERE movement_id=?').run(movementId), /Inventory movements are immutable/);
});


test('legacy stock lots migrate once into normalized SQLite and remain preserved', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-legacy-inventory-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  const legacy = [
    { id: 'old-1', code: 'A1', name: 'Article A', quantity: 10, remaining: 7, unit: 'Carton', unitPrice: 125.5, lot: 'L-1', expiry: '2027-02-01', receivedAt: '2026-11-01T10:00:00.000Z' },
    { id: 'old-2', code: 'A1', name: 'Article A', quantity: 5, remaining: 5, unit: 'Carton', unitPrice: 130, lot: 'L-2', expiry: '', receivedAt: '2026-11-02T10:00:00.000Z' }
  ];
  const raw = JSON.stringify(legacy);
  store.storage.set('soummam-stock-lots-v1', raw);
  const result = store.inventory.migrateLegacyLots();
  assert.deepEqual(result, { migrated: true, imported: 2, sourceCount: 2, legacyPreserved: true });
  assert.equal(store.inventory.balances()[0].available, 12);
  assert.equal(store.inventory.movements().length, 2);
  assert.equal(store.storage.all().find(x => x.storage_key === 'soummam-stock-lots-v1').storage_value, raw);
  assert.deepEqual(store.inventory.migrateLegacyLots(), { migrated: false, alreadyMigrated: true, imported: 0 });
  assert.equal(store.inventory.balances()[0].available, 12);
});

test('legacy stock migration is disabled on Sales workstation', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-legacy-sales-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('sales');
  store.storage.set('soummam-stock-lots-v1', JSON.stringify([{ id: 'x', code: 'A', quantity: 1, remaining: 1 }]));
  assert.deepEqual(store.inventory.migrateLegacyLots(), { skipped: true, reason: 'not-admin' });
  assert.equal(store.inventory.balances().length, 0);
});

test('inventory issue rejects insufficient stock without partial deductions or documents', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-inventory-rollback-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({ code: 'WATER', name: 'Water' });
  store.inventory.receive({ documentNumber: 'REC-ROLLBACK', lines: [
    { code: 'WATER', lotNumber: 'W-1', quantity: 3, unitCostMinor: 0 },
    { code: 'WATER', lotNumber: 'W-2', quantity: 2, unitCostMinor: 0 }
  ]});
  assert.throws(() => store.inventory.issue({ documentNumber: 'ISS-ROLLBACK', lines: [
    { code: 'WATER', quantity: 4 },
    { code: 'WATER', quantity: 2 }
  ]}), /Insufficient stock/);
  assert.equal(store.inventory.balances()[0].available, 5);
  assert.equal(store.inventory.movements().length, 2);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM inventory_documents WHERE document_number='ISS-ROLLBACK'").get().count, 0);
});

test('physical stocktake adjustments are atomic, idempotent and recorded in immutable ledger', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-stocktake-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({ code: 'COUNT-ITEM', name: 'Count Item' });
  store.inventory.receive({ documentNumber: 'COUNT-REC', documentDate: '2026-12-01', lines: [
    { code: 'COUNT-ITEM', lotNumber: 'EARLY', expiryDate: '2027-01-01', quantity: 5, unitCostMinor: 1000 },
    { code: 'COUNT-ITEM', lotNumber: 'LATE', expiryDate: '2027-06-01', quantity: 5, unitCostMinor: 1200 }
  ]});
  const shortage = store.inventory.adjustStock({ documentNumber: 'COUNT-001', documentDate: '2026-12-08', code: 'COUNT-ITEM', physicalQuantity: 7, reason: 'Physical count', notes: 'two missing' });
  assert.equal(shortage.bookQuantity, 10);
  assert.equal(shortage.physicalQuantity, 7);
  assert.equal(shortage.difference, -3);
  assert.equal(store.inventory.balances()[0].available, 7);
  assert.deepEqual(store.inventory.stocktakes()[0], {
    id: store.inventory.stocktakes()[0].id, document: 'COUNT-001', code: 'COUNT-ITEM', name: 'Count Item',
    bookQuantity: 10, physicalQuantity: 7, difference: -3, reason: 'Physical count', notes: 'two missing', date: '2026-12-08'
  });
  const retry = store.inventory.adjustStock({ documentNumber: 'COUNT-001', code: 'COUNT-ITEM', physicalQuantity: 99 });
  assert.equal(retry.alreadyApplied, true);
  assert.equal(store.inventory.balances()[0].available, 7);
  const surplus = store.inventory.adjustStock({ documentNumber: 'COUNT-002', documentDate: '2026-12-08', code: 'COUNT-ITEM', physicalQuantity: 9, reason: 'Count surplus' });
  assert.equal(surplus.difference, 2);
  assert.equal(store.inventory.balances()[0].available, 9);
  assert.equal(store.inventory.movements().filter(x => x.movementType === 'ADJUSTMENT_OUT').length, 1);
  assert.equal(store.inventory.movements().filter(x => x.movementType === 'ADJUSTMENT_IN').length, 1);
  const movement = store.db.prepare("SELECT movement_id FROM inventory_movements WHERE movement_type='ADJUSTMENT_OUT'").get();
  assert.throws(() => store.db.prepare('DELETE FROM inventory_movements WHERE movement_id=?').run(movement.movement_id), /Inventory movements are immutable/);
});

test('inventory write operations are restricted to the Administration workstation', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-inventory-role-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('sales');
  assert.throws(() => store.inventory.upsertItem({ code: 'X', name: 'Item' }), /Administration workstation/);
  assert.throws(() => store.inventory.receive({ documentNumber: 'R', lines: [] }), /Only Administration/);
  assert.throws(() => store.inventory.issue({ documentNumber: 'I', lines: [] }), /Only Administration/);
  assert.throws(() => store.inventory.adjustStock({ documentNumber: 'C', code: 'X', physicalQuantity: 0 }), /Only Administration/);
});


test('normalized product catalogue migrates legacy prices and preserves private commercial fields', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-catalogue-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  const legacy=[{id:'P-1',code:'A1',barcode:'123',name:'Product A',format:'1L',pack:'12',unit:'Carton',referencePrice:120,salePrice:150,lastPrice:80,supplier:'Supplier Private'}];
  store.storage.set('soummam-nomenclature-v1',JSON.stringify(legacy));
  assert.deepEqual(store.inventory.migrateLegacyCatalog(),{migrated:true,imported:1,sourceCount:1,legacyPreserved:true});
  assert.deepEqual(store.inventory.migrateLegacyCatalog(),{migrated:false,alreadyMigrated:true,imported:0});
  const item=store.inventory.catalogItems()[0];
  assert.equal(item.code,'A1'); assert.equal(item.referencePriceMinor,12000);
  assert.equal(item.salePriceMinor,15000); assert.equal(item.lastPurchasePriceMinor,8000);
  assert.equal(item.supplier,'Supplier Private');
  const saved=store.inventory.saveCatalog([{...legacy[0],salePrice:160}]);
  assert.equal(saved[0].salePriceMinor,16000);
  const event=store.sync.pending().at(-1);
  const projected=JSON.parse(event.payload.value)[0];
  assert.equal(projected.salePrice,160);
  assert.equal('referencePrice' in projected,false);
  assert.equal('lastPrice' in projected,false);
  assert.equal('supplier' in projected,false);
});

test('product catalogue writes are restricted to Administration and reject duplicate codes', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-catalogue-role-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  assert.throws(()=>store.inventory.saveCatalog([{code:'A',name:'Item'}]),/Only Administration/);
  assert.throws(()=>store.inventory.catalogItems(),/only on Administration/);
  assert.throws(()=>store.inventory.lots(),/only on Administration/);
  assert.throws(()=>store.inventory.movements(),/only on Administration/);
  store.setWorkstationRole('admin');
  assert.throws(()=>store.inventory.saveCatalog([{code:'A',name:'One'},{code:'a',name:'Two'}]),/Duplicate product code/);
  assert.equal(store.inventory.catalogItems().length,0);
});


test('supplier receipt updates private last purchase cost without leaking it to sales projection', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-receipt-cost-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.saveCatalog([{code:'MILK',name:'Milk',referencePrice:100,salePrice:130,lastPrice:75,supplier:'Old Supplier'}]);
  store.inventory.receive({documentNumber:'SUP-REC-001',sourceReference:'New Supplier',lines:[
    {code:'MILK',quantity:4,unitCostMinor:8250,lotNumber:'MILK-LOT-1'}
  ]});
  const product=store.inventory.catalogItems()[0];
  assert.equal(product.lastPurchasePriceMinor,8250);
  assert.equal(product.supplier,'New Supplier');
  const lot=store.inventory.lots()[0];
  assert.equal(lot.code,'MILK');
  assert.equal(lot.quantity,4);
  assert.equal(lot.remaining,4);
  assert.equal(lot.unitPrice,82.5);
  assert.equal(lot.supplier,'New Supplier');
  const catalogueEvent=store.sync.pending().findLast(event=>event.payload.targetKey==='soummam-shared-catalog-v1');
  assert.ok(catalogueEvent);
  const publicProduct=JSON.parse(catalogueEvent.payload.value)[0];
  assert.equal(publicProduct.salePrice,130);
  assert.equal('lastPrice' in publicProduct,false);
  assert.equal('supplier' in publicProduct,false);
  assert.equal('lastPurchasePriceMinor' in publicProduct,false);
});


test('supplier records migrate from legacy storage once and remain private to Administration', t => {
  const adminDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-suppliers-admin-'));
  const salesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-suppliers-sales-'));
  const admin = openDatabase(adminDir);
  const sales = openDatabase(salesDir);
  t.after(() => { admin.close(); sales.close(); fs.rmSync(adminDir,{recursive:true,force:true}); fs.rmSync(salesDir,{recursive:true,force:true}); });
  admin.setWorkstationRole('admin');
  sales.setWorkstationRole('sales');
  const legacy = [{id:101,name:'Fournisseur A',phone:'0550000000',address:'Bechar',taxId:'NIF-1'}];
  const raw = JSON.stringify(legacy);
  admin.storage.set('soummam-suppliers-v1', raw);
  assert.deepEqual(admin.inventory.suppliers.migrateLegacy(), {migrated:true,imported:1,sourceCount:1,legacyPreserved:true});
  assert.equal(admin.inventory.suppliers.list()[0].name, 'Fournisseur A');
  assert.equal(admin.storage.all().find(x=>x.storage_key==='soummam-suppliers-v1').storage_value, raw);
  assert.deepEqual(admin.inventory.suppliers.migrateLegacy(), {migrated:false,alreadyMigrated:true,imported:0});
  assert.throws(() => sales.inventory.suppliers.list(), /only on Administration/);
  assert.deepEqual(sales.inventory.suppliers.migrateLegacy(), {skipped:true,reason:'not-admin'});
});

test('supplier snapshot save validates names, updates rows and soft-deletes without erasing history', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-suppliers-save-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  store.setWorkstationRole('admin');
  assert.deepEqual(store.inventory.suppliers.save([{id:'s-1',name:'Supplier One',phone:'0555',taxId:'NIF'}]), {saved:1});
  assert.equal(store.inventory.suppliers.list()[0].taxId, 'NIF');
  assert.throws(() => store.inventory.suppliers.save([{id:'s-2',name:'  ' }]), /Supplier name is required/);
  assert.throws(() => store.inventory.suppliers.save([{id:'s-2',name:'Duplicate'},{id:'s-3',name:'duplicate'}]), /Duplicate supplier name/);
  assert.deepEqual(store.inventory.suppliers.save([]), {saved:0});
  assert.equal(store.inventory.suppliers.list()[0].active, 0);
});


test('supplier returns atomically decrement original lots, create immutable ledger rows and are idempotent', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-supplier-return-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({code:'OIL-1L',name:'Oil 1L',unit:'Bottle'});
  const receipt=store.inventory.receive({documentNumber:'PUR-RET-001',documentDate:'2026-12-01',sourceReference:'Supplier A',lines:[
    {code:'OIL-1L',lotNumber:'LOT-A',expiryDate:'2027-12-31',quantity:10,unitCostMinor:2500}
  ]});
  const lotId=receipt.lines[0].lotId;
  const args={documentNumber:'SUP-RET-BR-001',documentDate:'2026-12-08',invoiceNumber:'FA-001',supplierId:'supplier-1',supplierName:'Supplier A',reason:'Damaged',externalDocument:'BR-001',notes:'Box damaged',lines:[{lotId,quantity:3}]};
  const result=store.inventory.returnToSupplier(args);
  assert.equal(result.alreadyReturned,undefined);
  assert.equal(result.totalMinor,7500);
  assert.equal(store.inventory.lots(10)[0].remaining,7);
  assert.equal(store.inventory.movements(20).filter(m=>m.movementType==='RETURN').length,1);
  const history=store.inventory.supplierReturns(10);
  assert.equal(history.length,1);
  assert.equal(history[0].supplierName,'Supplier A');
  assert.equal(history[0].invoiceNumber,'FA-001');
  assert.equal(history[0].allocations[0].quantity,3);
  const retry=store.inventory.returnToSupplier({...args,lines:[{lotId,quantity:99}]});
  assert.equal(retry.alreadyReturned,true);
  assert.equal(store.inventory.lots(10)[0].remaining,7);
  assert.throws(()=>store.db.prepare('UPDATE inventory_movements SET quantity=1 WHERE movement_type=\'RETURN\'').run(),/immutable/);
});

test('supplier return overdraw and invalid lines roll back without partial stock changes', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-supplier-return-rollback-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({code:'RICE-1',name:'Rice',unit:'Bag'});
  const receipt=store.inventory.receive({documentNumber:'PUR-RET-002',sourceReference:'Supplier B',lines:[
    {code:'RICE-1',lotNumber:'LOT-B',quantity:4,unitCostMinor:1000}
  ]});
  const lotId=receipt.lines[0].lotId;
  const args={documentNumber:'SUP-RET-BR-002',invoiceNumber:'FA-002',supplierName:'Supplier B',externalDocument:'BR-002',lines:[{lotId,quantity:3},{lotId:'missing-lot',quantity:1}]};
  assert.throws(()=>store.inventory.returnToSupplier(args),/Unknown inventory lot/);
  assert.equal(store.inventory.lots(10)[0].remaining,4);
  assert.equal(store.inventory.supplierReturns(10).length,0);
  assert.throws(()=>store.inventory.returnToSupplier({...args,documentNumber:'SUP-RET-BR-003',lines:[{lotId,quantity:5}]}),/exceeds remaining stock/);
  assert.equal(store.inventory.lots(10)[0].remaining,4);
});

test('customer returns and credit notes commit atomically on Sales SQLite and synchronize', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-customer-return-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-invoices-v1',JSON.stringify([{id:'INV-1',number:'FA-001',customerId:'C-1',total:300,lines:[
    {code:'A',name:'Article A',quantity:2,price:100},{code:'B',name:'Article B',quantity:1,price:100}
  ]}]));
  store.storage.set('soummam-sales-returns-v1','[]'); store.storage.set('soummam-sales-credit-notes-v1','[]');
  const result=store.sales.createReturn({invoiceId:'INV-1',date:'2026-12-08',reason:'Damaged',notes:'Inspection required',lines:[{lineIndex:0,quantity:1,condition:'Endommagé'}]});
  assert.equal(result.return.invoiceNumber,'FA-001'); assert.equal(result.return.total,100);
  assert.equal(result.return.stockDisposition,'pending_inspection'); assert.equal(result.credit.returnId,result.return.id);
  const stored=Object.fromEntries(store.storage.all().map(x=>[x.storage_key,JSON.parse(x.storage_value)]));
  assert.equal(stored['soummam-sales-returns-v1'][0].id,result.return.id);
  assert.equal(stored['soummam-sales-credit-notes-v1'][0].returnId,result.return.id);
  const pending=store.sync.pending();
  assert.equal(pending.some(e=>e.aggregateType==='soummam-sales-returns-v1'),true);
  assert.equal(pending.some(e=>e.aggregateType==='soummam-sales-credit-notes-v1'),true);
  const retry=store.sales.createReturn({invoiceId:'INV-1',lines:[{lineIndex:0,quantity:1}]});
  assert.equal(retry.return.total,100); assert.equal(retry.return.lines[0].returnedQty,1);
  assert.throws(()=>store.sales.createReturn({invoiceId:'INV-1',lines:[{lineIndex:0,quantity:1.01}]}),/unreturned sold quantity/);
  assert.throws(()=>store.sales.createReturn({invoiceId:'INV-1',lines:[{lineIndex:1,quantity:0.5},{lineIndex:1,quantity:0.5}]}),/Duplicate invoice line/);
});

test('customer credit applications synchronize from Sales to Administration without becoming payments', t => {
  const salesDir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-credit-application-sales-'));
  const adminDir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-credit-application-admin-'));
  const sales=openDatabase(salesDir),admin=openDatabase(adminDir);
  t.after(()=>{sales.close();admin.close();fs.rmSync(salesDir,{recursive:true,force:true});fs.rmSync(adminDir,{recursive:true,force:true});});
  sales.setWorkstationRole('sales');admin.setWorkstationRole('admin');
  const applications=[{id:'APP-1',creditNoteId:'AV-1',creditNumber:'AV-001',sourceInvoiceId:'INV-1',targetInvoiceId:'INV-2',targetInvoiceNumber:'FA-002',customerId:'C-1',amount:75,date:'2026-12-08',reference:'SET-001'}];
  sales.storage.set('soummam-sales-credit-applications-v1',JSON.stringify(applications));
  const event=sales.sync.pending().find(e=>e.aggregateType==='soummam-sales-credit-applications-v1');
  assert.ok(event);
  assert.equal(event.payload.targetKey,'soummam-replica-sales-credit-applications-v1');
  const applied=admin.sync.applyIncomingEvent(event,sales.sync.deviceId());
  assert.equal(applied.status,'applied');
  const stored=JSON.parse(admin.storage.all().find(x=>x.storage_key==='soummam-replica-sales-credit-applications-v1').storage_value);
  assert.equal(stored[0].amount,75);
  assert.equal(sales.sync.pending().some(e=>e.aggregateType==='soummam-sales-payments-v1'),false);
});

test('customer return creation is restricted to Sales workstation and rejects unknown invoices', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-customer-return-role-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  assert.throws(()=>store.sales.createReturn({invoiceId:'x',lines:[{lineIndex:0,quantity:1}]}),/Sales workstation/);
  store.setWorkstationRole('sales');
  assert.throws(()=>store.sales.createReturn({invoiceId:'missing',lines:[{lineIndex:0,quantity:1}]}),/invoice was not found/);
});

test('sales workstation cannot create or inspect supplier returns', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-sales-return-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  assert.throws(()=>store.inventory.supplierReturns(10),/only on Administration/);
  assert.throws(()=>store.inventory.returnToSupplier({}),/Only Administration/);
});


test('Administration inspection returns accepted goods to inventory and records rejected goods without stock entry', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-customer-return-inspection-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({code:'ITEM-1',name:'Returned item',unit:'Bottle'});
  store.storage.set('soummam-replica-sales-returns-v1',JSON.stringify([{id:'ret-1',number:'RET-001',lines:[
    {lineIndex:3,code:'ITEM-1',name:'Returned item',quantity:3,condition:'Damaged'}
  ]}]));
  const result=store.inventory.inspectCustomerReturn({returnId:'ret-1',returnNumber:'RET-001',documentDate:'2026-12-08',
    lines:[{lineIndex:0,acceptedQuantity:2,rejectedQuantity:1,unitCostMinor:1250,lotNumber:'CR-RET-001-0',expiryDate:'2027-12-31'}]});
  assert.equal(result.acceptedQuantity,2);
  assert.equal(result.rejectedQuantity,1);
  assert.equal(result.documentNumber,'CR-RET-001');
  assert.equal(store.inventory.balances()[0].available,2);
  const movement=store.inventory.movements(20).find(row=>row.documentType==='RECEIPT');
  assert.equal(movement.movementType,'IN');
  assert.equal(movement.quantity,2);
  assert.equal(movement.unitCostMinor,1250);
  assert.equal(store.inventory.customerReturnInspections(10)[0].details[0].rejectedQuantity,1);
  const stockEvent=store.sync.pending().find(event=>event.aggregateType==='soummam-stock-lots-v1');
  assert.ok(stockEvent);
  assert.equal(stockEvent.payload.targetKey,'soummam-shared-stock-v1');
  const publicStock=JSON.parse(stockEvent.payload.value);
  assert.equal(publicStock[0].available,2);
  assert.equal('unitPrice' in publicStock[0],false);
  assert.equal('supplier' in publicStock[0],false);
  const retry=store.inventory.inspectCustomerReturn({returnId:'ret-1',returnNumber:'RET-001',lines:[{lineIndex:0,acceptedQuantity:3,rejectedQuantity:0,unitCostMinor:1250}]});
  assert.equal(retry.alreadyInspected,true);
  assert.equal(store.inventory.balances()[0].available,2);
});

test('Customer return inspection validates every line and rolls back stock on invalid or unknown products', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-customer-return-inspection-rollback-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({code:'ITEM-2',name:'Known item'});
  store.storage.set('soummam-replica-sales-returns-v1',JSON.stringify([{id:'ret-2',number:'RET-002',lines:[
    {lineIndex:0,code:'ITEM-2',name:'Known item',quantity:2},{lineIndex:1,code:'MISSING',name:'Missing',quantity:1}
  ]}]));
  assert.throws(()=>store.inventory.inspectCustomerReturn({returnId:'ret-2',returnNumber:'RET-002',lines:[
    {lineIndex:0,acceptedQuantity:1,rejectedQuantity:1,unitCostMinor:100,lotNumber:'LOT-1'},
    {lineIndex:1,acceptedQuantity:1,rejectedQuantity:0,unitCostMinor:100,lotNumber:'LOT-2'}
  ]}),/Unknown active inventory item/);
  assert.equal(store.inventory.balances()[0].available,0);
  assert.equal(store.inventory.customerReturnInspections(10).length,0);
  assert.throws(()=>store.inventory.inspectCustomerReturn({returnId:'ret-2',returnNumber:'RET-002',lines:[
    {lineIndex:0,acceptedQuantity:1,rejectedQuantity:0,unitCostMinor:100,lotNumber:'LOT-1'},
    {lineIndex:1,acceptedQuantity:1,rejectedQuantity:0,unitCostMinor:100,lotNumber:'LOT-2'}
  ]}),/must equal the returned quantity/);
});

test('Only Administration can inspect synchronized customer returns', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-customer-return-inspection-role-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  assert.throws(()=>store.inventory.inspectCustomerReturn({}),/Only Administration/);
  assert.throws(()=>store.inventory.customerReturnInspections(10),/only on Administration/);
});


test('supplier payments are stored in immutable SQLite ledger with invoice balance and idempotency checks', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-supplier-payments-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  store.inventory.suppliers.save([{id:'SUP-1',name:'Supplier One'}]);
  store.storage.set('soummam-purchase-invoices-v1',JSON.stringify([
    {id:'PUR-1',number:'FA-SUP-001',supplierId:'SUP-1',status:'Réceptionnée',total:100}
  ]));
  const first=store.inventory.supplierPayments.record({
    requestId:'PAY-REQ-1',supplierId:'SUP-1',invoiceId:'PUR-1',amount:60,
    date:'2026-12-08',method:'Virement',reference:'TR-001'
  });
  assert.equal(first.alreadyRecorded,false);
  assert.equal(first.payments.length,1);
  assert.equal(first.payments[0].amount,60);
  const retry=store.inventory.supplierPayments.record({
    requestId:'PAY-REQ-1',supplierId:'SUP-1',invoiceId:'PUR-1',amount:99,
    date:'2026-12-08',method:'Virement',reference:'TR-001'
  });
  assert.equal(retry.alreadyRecorded,true);
  assert.equal(retry.payments.length,1);
  assert.throws(()=>store.inventory.supplierPayments.record({
    requestId:'PAY-REQ-2',supplierId:'SUP-1',invoiceId:'PUR-1',amount:40.01,
    date:'2026-12-08',method:'Virement'
  }),/exceeds the outstanding/);
  const second=store.inventory.supplierPayments.record({
    requestId:'PAY-REQ-2',supplierId:'SUP-1',invoiceId:'PUR-1',amount:40,
    date:'2026-12-08',method:'Chèque',reference:'CH-002'
  });
  assert.equal(second.payments.length,2);
  assert.equal(second.payments.reduce((sum,row)=>sum+row.amount,0),100);
  assert.throws(()=>store.db.prepare("UPDATE supplier_payment_entries SET amount_minor=1").run(),/immutable/);
  assert.throws(()=>store.db.prepare("DELETE FROM supplier_payment_entries").run(),/immutable/);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='supplier_payment.recorded'").get().n,2);
});

test('legacy supplier payments migrate once and remain restricted to Administration', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-supplier-payments-legacy-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('admin');
  const legacy=[{id:'OLD-PAY-1',supplierId:'SUP-OLD',supplierName:'Old Supplier',invoiceId:'OLD-INV',invoiceNumber:'OLD-001',amount:12.5,date:'2026-11-30',method:'Espèces',reference:'OLD-REF'}];
  store.storage.set('soummam-supplier-payments-v1',JSON.stringify(legacy));
  assert.deepEqual(store.inventory.supplierPayments.migrateLegacy(),{migrated:true,imported:1,sourceCount:1,legacyPreserved:true});
  assert.equal(store.inventory.supplierPayments.list()[0].amount,12.5);
  assert.deepEqual(store.inventory.supplierPayments.migrateLegacy(),{migrated:false,alreadyMigrated:true,imported:0});
  store.setWorkstationRole('sales');
  assert.throws(()=>store.inventory.supplierPayments.list(),/only on Administration/);
  assert.throws(()=>store.inventory.supplierPayments.record({}),/Only Administration/);
});


test('Sales cash register enforces sessions, invoice limits, immutable collections, reversal and close variance', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-cash-ledger-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-invoices-v1',JSON.stringify([
    {id:'INV-1',number:'FAC-001',customerId:'CUS-1',total:100,date:'2026-12-08'}
  ]));
  store.storage.set('soummam-sales-payments-v1','[]');
  store.storage.set('soummam-sales-credit-notes-v1','[]');
  assert.throws(()=>store.cash.recordCollection({requestId:'COL-BEFORE-OPEN',invoiceId:'INV-1',amount:1,date:'2026-12-08',method:'Espèces'}),/Open the cash register/);
  const session=store.cash.openSession({requestId:'OPEN-1',openingAmount:20,actorId:'cashier'});
  assert.ok(session.id);
  assert.equal(session.openingMinor,2000);
  const openSessionEvent=store.sync.pending().find(event=>event.aggregateType==='soummam-sales-cash-sessions-v1');
  assert.ok(openSessionEvent);
  assert.equal(openSessionEvent.payload.targetKey,'soummam-replica-sales-cash-sessions-v1');
  assert.equal(JSON.parse(openSessionEvent.payload.value)[0].openingMinor,2000);
  assert.equal(store.cash.openSession({requestId:'OPEN-2',openingAmount:99}).alreadyOpen,true);
  const first=store.cash.recordCollection({requestId:'COL-1',invoiceId:'INV-1',amount:60,date:'2026-12-08',method:'Espèces'});
  assert.equal(first.alreadyRecorded,false);
  assert.equal(first.payments[0].amount,60);
  const retry=store.cash.recordCollection({requestId:'COL-1',invoiceId:'INV-1',amount:99,date:'2026-12-08',method:'Espèces'});
  assert.equal(retry.alreadyRecorded,true);
  assert.equal(retry.payments.length,1);
  assert.throws(()=>store.cash.recordCollection({requestId:'COL-2',invoiceId:'INV-1',amount:40.01,date:'2026-12-08',method:'Espèces'}),/exceeds the outstanding/);
  const reversed=store.cash.reverseCollection({requestId:'REV-1',entryId:first.entryId,reason:'رد المبلغ نقداً للزبون',cashReturned:true});
  assert.equal(reversed.alreadyRefunded,false);
  assert.equal(reversed.payments.length,0);
  assert.throws(()=>store.cash.reverseCollection({requestId:'REV-2',entryId:first.entryId,reason:'duplicate reversal',cashReturned:true}),/already reversed or corrected/);
  const cashEvent=store.sync.pending().find(event=>event.aggregateType==='soummam-sales-cash-ledger-v1');
  assert.ok(cashEvent);
  assert.equal(cashEvent.payload.targetKey,'soummam-replica-sales-cash-ledger-v1');
  const close=store.cash.closeSession({countedAmount:20,actorId:'cashier',note:'end shift'});
  assert.equal(close.expectedMinor,2000);
  assert.equal(close.countedMinor,2000);
  assert.equal(close.differenceMinor,0);
  const closedSessions=JSON.parse(store.db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-cash-sessions-v1'").get().storage_value);
  assert.equal(closedSessions[0].countedMinor,2000);
  assert.equal(closedSessions[0].expectedMinor,2000);
  assert.equal(store.cash.currentSession(),null);
  assert.throws(()=>store.db.prepare("UPDATE cash_entries SET notes='changed'").run(),/immutable/);
  assert.throws(()=>store.db.prepare("DELETE FROM cash_entries").run(),/immutable/);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='cash.collection.reversed'").get().n,1);
});

test('Sales cash register refuses over-collection after credit application and restricts cash APIs to Sales', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-cash-credit-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-invoices-v1',JSON.stringify([{id:'INV-2',number:'FAC-002',customerId:'CUS-2',total:100}]));
  store.storage.set('soummam-sales-payments-v1','[]');
  store.storage.set('soummam-sales-credit-notes-v1','[]');
  store.storage.set('soummam-sales-credit-applications-v1',JSON.stringify([{targetInvoiceId:'INV-2',amount:30}]));
  store.cash.openSession({requestId:'OPEN-2',openingAmount:0});
  assert.throws(()=>store.cash.recordCollection({requestId:'COL-X',invoiceId:'INV-2',amount:70.01,date:'2026-12-08',method:'Virement'}),/exceeds the outstanding/);
  store.setWorkstationRole('admin');
  assert.throws(()=>store.cash.currentSession(),/only on Sales/);
  assert.throws(()=>store.cash.listEntries(),/only on Sales/);
});

test('Cash payment correction preserves physical cash while cash refunds require confirmed cash return', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soummam-cash-correction-'));
  const store=openDatabase(dir);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  store.setWorkstationRole('sales');
  store.storage.set('soummam-sales-invoices-v1',JSON.stringify([{id:'INV-CORR',number:'FAC-CORR',customerId:'CUS-CORR',total:100}]));
  store.storage.set('soummam-sales-payments-v1','[]');
  store.storage.set('soummam-sales-credit-notes-v1','[]');
  const session=store.cash.openSession({requestId:'OPEN-CORR',openingAmount:10});
  const collection=store.cash.recordCollection({requestId:'COL-CORR',invoiceId:'INV-CORR',amount:25,date:'2026-12-08',method:'Espèces'});
  assert.throws(()=>store.cash.reverseCollection({requestId:'REFUND-NO-CONFIRM',entryId:collection.entryId,reason:'not physically returned'}),/physically returned/);
  const correction=store.cash.correctCollection({requestId:'CORR-1',entryId:collection.entryId,reason:'تحصيل أُدخل بالخطأ ولم يُستلم نقداً'});
  assert.equal(correction.alreadyCorrected,false);
  assert.equal(correction.payments.length,0);
  const correctionEntry=correction.entries.find(e=>e.type==='CORRECTION');
  assert.ok(correctionEntry);
  assert.equal(correctionEntry.amount,25);
  assert.equal(correction.entries.filter(e=>e.type==='REVERSAL').length,0);
  assert.throws(()=>store.cash.correctCollection({requestId:'CORR-2',entryId:collection.entryId,reason:'duplicate correction'}),/already reversed or corrected/);
  const close=store.cash.closeSession({countedAmount:35,actorId:'cashier'});
  assert.equal(close.expectedMinor,3500);
  assert.equal(close.countedMinor,3500);
  assert.equal(close.differenceMinor,0);
  assert.throws(()=>store.db.prepare("UPDATE cash_payment_corrections SET notes='changed'").run(),/immutable/);
  assert.throws(()=>store.db.prepare("DELETE FROM cash_payment_corrections").run(),/immutable/);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='cash.collection.corrected'").get().n,1);
  assert.equal(session.openingMinor,1000);
});


test('inventory issue honors FIFO as well as FEFO lot allocation', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-inventory-policy-'));
  const store = openDatabase(dir);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.setWorkstationRole('admin');
  store.inventory.upsertItem({ code: 'YOG-1', name: 'Yogurt', unit: 'Carton' });
  store.inventory.receive({ documentNumber: 'REC-OLD', documentDate: '2026-11-01', lines: [
    { code: 'YOG-1', lotNumber: 'LOT-OLD', expiryDate: '2027-06-30', quantity: 5, unitCostMinor: 1000 }
  ]});
  store.inventory.receive({ documentNumber: 'REC-NEW', documentDate: '2026-12-01', lines: [
    { code: 'YOG-1', lotNumber: 'LOT-NEW', expiryDate: '2027-01-15', quantity: 5, unitCostMinor: 1000 }
  ]});
  const fifo = store.inventory.issue({ documentNumber: 'ISS-FIFO', documentDate: '2026-12-08', policy: 'FIFO', lines: [
    { code: 'YOG-1', quantity: 3 }
  ]});
  assert.equal(fifo.allocations[0].lotNumber, 'LOT-OLD');
  assert.equal(store.inventory.movements(20).find(row => row.documentNumber === 'ISS-FIFO').allocationPolicy, 'FIFO');
  const fefo = store.inventory.issue({ documentNumber: 'ISS-FEFO', documentDate: '2026-12-08', policy: 'FEFO', lines: [
    { code: 'YOG-1', quantity: 3 }
  ]});
  assert.equal(fefo.allocations[0].lotNumber, 'LOT-NEW');
  assert.throws(() => store.inventory.issue({ documentNumber: 'ISS-BAD', policy: 'LIFO', lines: [
    { code: 'YOG-1', quantity: 1 }
  ]}), /policy must be FEFO or FIFO/);
});
