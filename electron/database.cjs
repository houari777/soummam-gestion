'use strict';

const Database = require('better-sqlite3');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_VERSION = 12;
const EVENT_SCHEMA_VERSION = 1;

const ADMIN_OUTBOUND = new Map([
  ['soummam-nomenclature-v1', 'catalogue.snapshot'],
  ['soummam-stock-lots-v1', 'stock-availability.snapshot']
]);
const SALES_OUTBOUND = new Map([
  ['soummam-sales-customers-v1', 'sales-customers.snapshot'],
  ['soummam-sales-orders-v1', 'sales-orders.snapshot'],
  ['soummam-sales-invoices-v1', 'sales-invoices.snapshot'],
  ['soummam-sales-payments-v1', 'sales-payments.snapshot'],
  ['soummam-sales-credit-notes-v1', 'sales-credit-notes.snapshot'],
  ['soummam-sales-credit-applications-v1', 'sales-credit-applications.snapshot'],
  ['soummam-sales-returns-v1', 'sales-returns.snapshot'],
  ['soummam-sales-cash-ledger-v1', 'sales-cash-ledger.snapshot'],
  ['soummam-sales-cash-sessions-v1', 'sales-cash-sessions.snapshot']
]);
const SALES_INBOUND = new Set(['soummam-shared-catalog-v1', 'soummam-shared-stock-v1']);
const INBOUND_SOURCE_TARGET = new Map([
  ['soummam-nomenclature-v1', 'soummam-shared-catalog-v1'],
  ['soummam-stock-lots-v1', 'soummam-shared-stock-v1'],
  ['soummam-sales-customers-v1', 'soummam-replica-sales-customers-v1'],
  ['soummam-sales-orders-v1', 'soummam-replica-sales-orders-v1'],
  ['soummam-sales-invoices-v1', 'soummam-replica-sales-invoices-v1'],
  ['soummam-sales-payments-v1', 'soummam-replica-sales-payments-v1'],
  ['soummam-sales-credit-notes-v1', 'soummam-replica-sales-credit-notes-v1'],
  ['soummam-sales-credit-applications-v1', 'soummam-replica-sales-credit-applications-v1'],
  ['soummam-sales-returns-v1', 'soummam-replica-sales-returns-v1'],
  ['soummam-sales-cash-ledger-v1', 'soummam-replica-sales-cash-ledger-v1'],
  ['soummam-sales-cash-sessions-v1', 'soummam-replica-sales-cash-sessions-v1']
]);
const ADMIN_INBOUND = new Set([
  'soummam-replica-sales-customers-v1',
  'soummam-replica-sales-orders-v1',
  'soummam-replica-sales-invoices-v1',
  'soummam-replica-sales-payments-v1',
  'soummam-replica-sales-credit-notes-v1',
  'soummam-replica-sales-credit-applications-v1',
  'soummam-replica-sales-returns-v1',
  'soummam-replica-sales-cash-ledger-v1',
  'soummam-replica-sales-cash-sessions-v1'
]);

function safeJsonArray(value, label) {
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error(label + ' payload is not valid JSON'); }
  if (!Array.isArray(parsed)) throw new Error(label + ' payload must be an array');
  return parsed;
}

function buildProjection(role, sourceKey, rawValue) {
  if (rawValue === null) return { targetKey: null, value: null };
  const parsed = safeJsonArray(rawValue, sourceKey);
  if (role === 'admin' && sourceKey === 'soummam-nomenclature-v1') {
    // Never replicate purchase prices, supplier references or cost-bearing fields.
    const products = parsed.map(item => ({
      id: item.id, code: String(item.code || ''), barcode: String(item.barcode || ''),
      name: String(item.name || ''), format: String(item.format || ''),
      pack: String(item.pack || ''), unit: String(item.unit || 'Carton'),
      salePrice: Number.isFinite(Number(item.salePrice)) && Number(item.salePrice) > 0 ? Number(item.salePrice) : null
    })).filter(item => item.code && item.name);
    return { targetKey: 'soummam-shared-catalog-v1', value: JSON.stringify(products) };
  }
  if (role === 'admin' && sourceKey === 'soummam-stock-lots-v1') {
    const totals = new Map();
    for (const lot of parsed) {
      const code = String(lot.code || '');
      const remaining = Number(lot.remaining);
      const today = new Date().toISOString().slice(0, 10);
      if (!code || !Number.isFinite(remaining) || remaining <= 0 || (lot.expiry && String(lot.expiry) < today)) continue;
      totals.set(code, (totals.get(code) || 0) + remaining);
    }
    return {
      targetKey: 'soummam-shared-stock-v1',
      value: JSON.stringify([...totals].map(([code, available]) => ({ code, available })))
    };
  }
  if (role === 'sales') {
    const suffix = {
      'soummam-sales-customers-v1': 'customers',
      'soummam-sales-orders-v1': 'orders',
      'soummam-sales-invoices-v1': 'invoices',
      'soummam-sales-payments-v1': 'payments',
      'soummam-sales-credit-notes-v1': 'credit-notes',
      'soummam-sales-credit-applications-v1': 'credit-applications',
      'soummam-sales-returns-v1': 'returns',
      'soummam-sales-cash-ledger-v1': 'cash-ledger',
      'soummam-sales-cash-sessions-v1': 'cash-sessions'
    }[sourceKey];
    return { targetKey: 'soummam-replica-sales-' + suffix + '-v1', value: rawValue };
  }
  return null;
}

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
    CREATE TABLE IF NOT EXISTS inventory_items (
      item_id TEXT PRIMARY KEY,
      code TEXT NOT NULL COLLATE NOCASE UNIQUE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'Carton',
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_documents (
      document_id TEXT PRIMARY KEY,
      document_type TEXT NOT NULL CHECK(document_type IN ('RECEIPT','ISSUE','ADJUSTMENT','RETURN')),
      document_number TEXT NOT NULL,
      document_date TEXT NOT NULL,
      allocation_policy TEXT CHECK(allocation_policy IS NULL OR allocation_policy IN ('FEFO','FIFO')),
      source_reference TEXT,
      notes TEXT,
      actor_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(document_type, document_number)
    );
    CREATE TABLE IF NOT EXISTS inventory_lots (
      lot_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES inventory_items(item_id),
      lot_number TEXT NOT NULL,
      expiry_date TEXT,
      received_date TEXT NOT NULL,
      unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor >= 0),
      received_quantity REAL NOT NULL CHECK(received_quantity > 0),
      remaining_quantity REAL NOT NULL CHECK(remaining_quantity >= 0 AND remaining_quantity <= received_quantity),
      document_id TEXT NOT NULL REFERENCES inventory_documents(document_id),
      created_at TEXT NOT NULL,
      UNIQUE(item_id, lot_number, document_id)
    );
    CREATE INDEX IF NOT EXISTS idx_inventory_lots_fefo ON inventory_lots(item_id, expiry_date, received_date);
    CREATE TABLE IF NOT EXISTS inventory_movements (
      movement_id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES inventory_documents(document_id),
      lot_id TEXT NOT NULL REFERENCES inventory_lots(lot_id),
      item_id TEXT NOT NULL REFERENCES inventory_items(item_id),
      movement_type TEXT NOT NULL CHECK(movement_type IN ('IN','OUT','ADJUSTMENT_IN','ADJUSTMENT_OUT','RETURN')),
      quantity REAL NOT NULL CHECK(quantity > 0),
      unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor >= 0),
      occurred_at TEXT NOT NULL,
      actor_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_inventory_movements_item_date ON inventory_movements(item_id, occurred_at);
    CREATE TABLE IF NOT EXISTS inventory_suppliers (
      supplier_id TEXT PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      tax_id TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_supplier_returns (
      return_id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE REFERENCES inventory_documents(document_id),
      invoice_number TEXT NOT NULL,
      supplier_id TEXT,
      supplier_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      external_document TEXT NOT NULL,
      total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_supplier_return_lines (
      return_line_id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL REFERENCES inventory_supplier_returns(return_id),
      lot_id TEXT NOT NULL REFERENCES inventory_lots(lot_id),
      item_id TEXT NOT NULL REFERENCES inventory_items(item_id),
      code_snapshot TEXT NOT NULL,
      name_snapshot TEXT NOT NULL,
      lot_snapshot TEXT NOT NULL,
      expiry_snapshot TEXT,
      quantity REAL NOT NULL CHECK(quantity > 0),
      unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor >= 0)
    );
    CREATE INDEX IF NOT EXISTS idx_supplier_returns_created ON inventory_supplier_returns(created_at);
    CREATE TABLE IF NOT EXISTS customer_return_inspections (
      inspection_id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL UNIQUE,
      return_number TEXT NOT NULL,
      document_id TEXT REFERENCES inventory_documents(document_id),
      accepted_quantity REAL NOT NULL CHECK(accepted_quantity >= 0),
      rejected_quantity REAL NOT NULL CHECK(rejected_quantity >= 0),
      details_json TEXT NOT NULL,
      inspected_at TEXT NOT NULL,
      actor_id TEXT
    );
    CREATE TABLE IF NOT EXISTS supplier_payment_entries (
      payment_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      supplier_id TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      invoice_number TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cash_sessions (
      session_id TEXT PRIMARY KEY,
      opened_at TEXT NOT NULL,
      opened_by TEXT,
      opening_minor INTEGER NOT NULL CHECK(opening_minor >= 0),
      closed_at TEXT,
      closed_by TEXT,
      counted_minor INTEGER CHECK(counted_minor IS NULL OR counted_minor >= 0),
      expected_minor INTEGER CHECK(expected_minor IS NULL OR expected_minor >= 0),
      closing_note TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_one_open_session
      ON cash_sessions((1)) WHERE closed_at IS NULL;
    CREATE TABLE IF NOT EXISTS cash_entries (
      entry_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      session_id TEXT NOT NULL REFERENCES cash_sessions(session_id),
      entry_type TEXT NOT NULL CHECK(entry_type IN ('COLLECTION','REVERSAL')),
      invoice_id TEXT NOT NULL,
      invoice_number TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      payment_method TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      reverses_entry_id TEXT UNIQUE REFERENCES cash_entries(entry_id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cash_entries_session_date ON cash_entries(session_id,entry_date,created_at);
    CREATE TRIGGER IF NOT EXISTS cash_entries_no_update
      BEFORE UPDATE ON cash_entries BEGIN SELECT RAISE(ABORT, 'Cash entries are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS cash_entries_no_delete
      BEFORE DELETE ON cash_entries BEGIN SELECT RAISE(ABORT, 'Cash entries are immutable'); END;
    CREATE TABLE IF NOT EXISTS cash_payment_corrections (
      correction_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      original_entry_id TEXT NOT NULL UNIQUE REFERENCES cash_entries(entry_id),
      session_id TEXT REFERENCES cash_sessions(session_id),
      invoice_id TEXT NOT NULL,
      invoice_number TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      payment_method TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cash_corrections_date ON cash_payment_corrections(entry_date,created_at);
    CREATE TRIGGER IF NOT EXISTS cash_payment_corrections_no_update
      BEFORE UPDATE ON cash_payment_corrections BEGIN SELECT RAISE(ABORT, 'Cash corrections are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS cash_payment_corrections_no_delete
      BEFORE DELETE ON cash_payment_corrections BEGIN SELECT RAISE(ABORT, 'Cash corrections are immutable'); END;
    CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier_date
      ON supplier_payment_entries(supplier_id,payment_date,created_at);
    CREATE TRIGGER IF NOT EXISTS supplier_payment_entries_no_update
      BEFORE UPDATE ON supplier_payment_entries BEGIN SELECT RAISE(ABORT, 'Supplier payments are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS supplier_payment_entries_no_delete
      BEFORE DELETE ON supplier_payment_entries BEGIN SELECT RAISE(ABORT, 'Supplier payments are immutable'); END;
    CREATE INDEX IF NOT EXISTS idx_customer_return_inspections_date ON customer_return_inspections(inspected_at);
    CREATE TABLE IF NOT EXISTS inventory_stocktakes (
      stocktake_id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL UNIQUE REFERENCES inventory_documents(document_id),
      item_id TEXT NOT NULL REFERENCES inventory_items(item_id),
      book_quantity REAL NOT NULL,
      physical_quantity REAL NOT NULL CHECK(physical_quantity >= 0),
      difference REAL NOT NULL,
      reason TEXT NOT NULL,
      notes TEXT,
      counted_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS inventory_movements_no_update
      BEFORE UPDATE ON inventory_movements BEGIN SELECT RAISE(ABORT, 'Inventory movements are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS inventory_movements_no_delete
      BEFORE DELETE ON inventory_movements BEGIN SELECT RAISE(ABORT, 'Inventory movements are immutable'); END;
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

  const peerColumns = new Set(db.prepare('PRAGMA table_info(sync_peers)').all().map(column => column.name));
  if (!peerColumns.has('remote_url')) db.exec('ALTER TABLE sync_peers ADD COLUMN remote_url TEXT');
  if (!peerColumns.has('secret_ciphertext')) db.exec('ALTER TABLE sync_peers ADD COLUMN secret_ciphertext TEXT');

  const documentColumns = new Set(db.prepare('PRAGMA table_info(inventory_documents)').all().map(column => column.name));
  if (!documentColumns.has('allocation_policy')) db.exec('ALTER TABLE inventory_documents ADD COLUMN allocation_policy TEXT CHECK(allocation_policy IS NULL OR allocation_policy IN (\'FEFO\',\'FIFO\'))');

  const itemColumns = new Set(db.prepare('PRAGMA table_info(inventory_items)').all().map(column => column.name));
  for (const [column, definition] of [
    ['barcode', 'TEXT NOT NULL DEFAULT \'\''],
    ['format', 'TEXT NOT NULL DEFAULT \'\''],
    ['pack', 'TEXT NOT NULL DEFAULT \'\''],
    ['reference_price_minor', 'INTEGER NOT NULL DEFAULT 0 CHECK(reference_price_minor >= 0)'],
    ['sale_price_minor', 'INTEGER NOT NULL DEFAULT 0 CHECK(sale_price_minor >= 0)'],
    ['last_purchase_price_minor', 'INTEGER NOT NULL DEFAULT 0 CHECK(last_purchase_price_minor >= 0)'],
    ['preferred_supplier', 'TEXT NOT NULL DEFAULT \'\'']
  ]) {
    if (!itemColumns.has(column)) db.exec('ALTER TABLE inventory_items ADD COLUMN ' + column + ' ' + definition);
  }

  const current = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version || 0;
  if (current < SCHEMA_VERSION) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(SCHEMA_VERSION, now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('database_id', crypto.randomUUID(), now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('device_id', crypto.randomUUID(), now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('workstation_role', 'unconfigured', now);
    db.prepare('INSERT OR IGNORE INTO app_meta(key, value, updated_at) VALUES (?, ?, ?)').run('sync_sequence', '0', now);
  }

  const inventory = {
    suppliers: {
      migrateLegacy: () => {
        if (getMeta.get('workstation_role')?.value !== 'admin') return { skipped: true, reason: 'not-admin' };
        const marker = 'legacy_suppliers_v1_migrated';
        if (getMeta.get(marker)) return { migrated: false, alreadyMigrated: true, imported: 0 };
        const legacy = db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-suppliers-v1'").get();
        const rows = legacy ? safeJsonArray(legacy.storage_value, 'soummam-suppliers-v1') : [];
        const now = new Date().toISOString();
        const imported = db.transaction(() => {
          let count = 0;
          const insert = db.prepare(`INSERT OR IGNORE INTO inventory_suppliers(supplier_id,name,phone,address,tax_id,active,created_at,updated_at)
            VALUES(?,?,?,?,?,1,?,?)`);
          for (const row of rows) {
            const name = String(row?.name || '').trim();
            if (!name || name.length > 160) continue;
            const id = String(row.id || crypto.randomUUID()).slice(0, 80);
            const result = insert.run(id,name,String(row.phone || '').slice(0,40),String(row.address || '').slice(0,240),String(row.taxId || '').slice(0,80),now,now);
            if (result.changes) count++;
          }
          db.prepare('INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?)').run(marker,String(count),now);
          insertAudit.run(crypto.randomUUID(),null,'suppliers.legacy_migration.completed','supplier',null,JSON.stringify({imported:count,sourceCount:rows.length}),now);
          return count;
        })();
        return { migrated: true, imported, sourceCount: rows.length, legacyPreserved: true };
      },
      list: () => {
        if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Supplier records are available only on Administration');
        return db.prepare('SELECT supplier_id AS id,name,phone,address,tax_id AS taxId,active FROM inventory_suppliers ORDER BY name').all();
      },
      save: items => {
        if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can manage suppliers');
        if (!Array.isArray(items) || items.length > 5000) throw new TypeError('Invalid supplier list');
        const normalized = items.map(row => {
          const name=String(row?.name||'').trim();
          if (!name || name.length>160) throw new TypeError('Supplier name is required and must be at most 160 characters');
          return {id:String(row.id||crypto.randomUUID()).slice(0,80),name,phone:String(row.phone||'').trim().slice(0,40),
            address:String(row.address||'').trim().slice(0,240),taxId:String(row.taxId||'').trim().slice(0,80)};
        });
        const names = new Set();
        for (const row of normalized) { const key=row.name.toLocaleLowerCase(); if(names.has(key)) throw new Error('Duplicate supplier name: '+row.name); names.add(key); }
        const now=new Date().toISOString();
        return db.transaction(() => {
          const upsert=db.prepare(`INSERT INTO inventory_suppliers(supplier_id,name,phone,address,tax_id,active,created_at,updated_at)
            VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(supplier_id) DO UPDATE SET name=excluded.name,phone=excluded.phone,address=excluded.address,tax_id=excluded.tax_id,active=1,updated_at=excluded.updated_at`);
          const ids=new Set(normalized.map(x=>x.id));
          for(const row of normalized) upsert.run(row.id,row.name,row.phone,row.address,row.taxId,now,now);
          const deactivate=db.prepare('UPDATE inventory_suppliers SET active=0,updated_at=? WHERE supplier_id=?');
          for(const old of db.prepare('SELECT supplier_id FROM inventory_suppliers WHERE active=1').all()) if(!ids.has(old.supplier_id)) deactivate.run(now,old.supplier_id);
          insertAudit.run(crypto.randomUUID(),null,'suppliers.snapshot.saved','supplier',null,JSON.stringify({count:normalized.length}),now);
          return {saved:normalized.length};
        })();
      }
    },
    catalogItems: () => { if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Private catalogue fields are available only on Administration'); return db.prepare(`SELECT item_id AS id,code,barcode,name,format,pack,unit,
      reference_price_minor AS referencePriceMinor,sale_price_minor AS salePriceMinor,
      last_purchase_price_minor AS lastPurchasePriceMinor,preferred_supplier AS supplier,active
      FROM inventory_items ORDER BY code`).all(); },
    saveCatalog: items => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can manage the product catalogue');
      if (!Array.isArray(items) || items.length > 10000) throw new TypeError('Invalid product catalogue');
      const normalized = items.map(item => {
        const code=String(item.code||'').trim(), name=String(item.name||'').trim(), unit=String(item.unit||'Carton').trim();
        const minor=value=>{ const n=Number(value||0); if(!Number.isFinite(n)||n<0||n>100000000000) throw new TypeError('Invalid product price'); return Math.round(n*100); };
        if(!code||code.length>80||!name||name.length>200||!unit||unit.length>40) throw new TypeError('Invalid product catalogue item');
        return {id:String(item.id||crypto.randomUUID()),code,barcode:String(item.barcode||'').slice(0,100),name,
          format:String(item.format||'').slice(0,120),pack:String(item.pack||'').slice(0,120),unit,
          referencePriceMinor:minor(item.referencePrice),salePriceMinor:minor(item.salePrice),
          lastPurchasePriceMinor:minor(item.lastPrice),supplier:String(item.supplier||'').slice(0,200)};
      });
      const seen=new Set(); for(const item of normalized){const key=item.code.toLowerCase();if(seen.has(key))throw new Error('Duplicate product code: '+item.code);seen.add(key);}
      const now=new Date().toISOString();
      const save=db.transaction(()=>{
        const upsert=db.prepare(`INSERT INTO inventory_items(item_id,code,name,unit,barcode,format,pack,reference_price_minor,sale_price_minor,last_purchase_price_minor,preferred_supplier,created_at,updated_at)
          VALUES(@id,@code,@name,@unit,@barcode,@format,@pack,@referencePriceMinor,@salePriceMinor,@lastPurchasePriceMinor,@supplier,@now,@now)
          ON CONFLICT(code) DO UPDATE SET name=excluded.name,unit=excluded.unit,barcode=excluded.barcode,format=excluded.format,pack=excluded.pack,
          reference_price_minor=excluded.reference_price_minor,sale_price_minor=excluded.sale_price_minor,
          last_purchase_price_minor=excluded.last_purchase_price_minor,preferred_supplier=excluded.preferred_supplier,active=1,updated_at=excluded.updated_at`);
        for(const item of normalized) upsert.run({...item,now});
        const keep=new Set(normalized.map(x=>x.code.toLowerCase()));
        const existing=db.prepare('SELECT code FROM inventory_items').all();
        const deactivate=db.prepare('UPDATE inventory_items SET active=0,updated_at=? WHERE code=?');
        for(const row of existing) if(!keep.has(row.code.toLowerCase())) deactivate.run(now,row.code);
        const legacyValue=JSON.stringify(normalized.map(x=>({id:x.id,code:x.code,barcode:x.barcode,name:x.name,format:x.format,pack:x.pack,unit:x.unit,
          referencePrice:x.referencePriceMinor/100,salePrice:x.salePriceMinor/100,lastPrice:x.lastPurchasePriceMinor/100,supplier:x.supplier})));
        writeStorage.run('soummam-nomenclature-v1',legacyValue,now);
        appendOutboxForStorage('soummam-nomenclature-v1',legacyValue,now);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'catalogue.saved','inventory_catalogue',null,JSON.stringify({count:normalized.length}),now);
      });
      save();
      return inventory.catalogItems();
    },
    migrateLegacyCatalog: () => {
      if(getMeta.get('workstation_role')?.value!=='admin') return {skipped:true,reason:'not-admin'};
      const marker='legacy_catalogue_v1_migrated';
      if(getMeta.get(marker)) return {migrated:false,alreadyMigrated:true,imported:0};
      const legacy=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-nomenclature-v1'").get();
      const rows=legacy?safeJsonArray(legacy.storage_value,'soummam-nomenclature-v1'):[];
      const now=new Date().toISOString();
      const migrate=db.transaction(()=>{
        for(const item of rows){
          const code=String(item?.code||'').trim(),name=String(item?.name||'').trim();
          if(!code||!name) continue;
          const price=value=>{const n=Number(value||0);return Number.isFinite(n)&&n>=0?Math.round(n*100):0;};
          db.prepare(`INSERT INTO inventory_items(item_id,code,name,unit,barcode,format,pack,reference_price_minor,sale_price_minor,last_purchase_price_minor,preferred_supplier,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name,unit=excluded.unit,barcode=excluded.barcode,format=excluded.format,pack=excluded.pack,
            reference_price_minor=excluded.reference_price_minor,sale_price_minor=excluded.sale_price_minor,last_purchase_price_minor=excluded.last_purchase_price_minor,
            preferred_supplier=excluded.preferred_supplier,active=1,updated_at=excluded.updated_at`)
            .run(String(item.id||crypto.randomUUID()),code,name,String(item.unit||'Carton'),String(item.barcode||''),String(item.format||''),String(item.pack||''),
              price(item.referencePrice),price(item.salePrice),price(item.lastPrice),String(item.supplier||''),now,now);
        }
        db.prepare('INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?)').run(marker,String(rows.length),now);
        insertAudit.run(crypto.randomUUID(),null,'catalogue.legacy_migration.completed','inventory_catalogue',null,JSON.stringify({sourceCount:rows.length}),now);
      });
      migrate();
      return {migrated:true,imported:rows.filter(x=>String(x?.code||'').trim()&&String(x?.name||'').trim()).length,sourceCount:rows.length,legacyPreserved:true};
    },
    upsertItem: ({ code, name, unit = 'Carton', itemId = crypto.randomUUID() }) => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Inventory master data is managed on the Administration workstation');
      const normalizedCode = String(code || '').trim();
      const normalizedName = String(name || '').trim();
      const normalizedUnit = String(unit || 'Carton').trim();
      if (!normalizedCode || normalizedCode.length > 80 || !normalizedName || normalizedName.length > 200 || !normalizedUnit || normalizedUnit.length > 40) throw new TypeError('Invalid inventory item');
      const now = new Date().toISOString();
      db.prepare(`INSERT INTO inventory_items(item_id,code,name,unit,created_at,updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET name=excluded.name, unit=excluded.unit, active=1, updated_at=excluded.updated_at`)
        .run(String(itemId), normalizedCode, normalizedName, normalizedUnit, now, now);
      return db.prepare('SELECT item_id AS itemId, code, name, unit, active FROM inventory_items WHERE code=?').get(normalizedCode);
    },
    receive: ({ documentNumber, documentDate = new Date().toISOString().slice(0,10), sourceReference = '', notes = '', actorId = null, lines }) => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can receive stock');
      if (!String(documentNumber || '').trim() || !Array.isArray(lines) || !lines.length || lines.length > 500) throw new TypeError('Receipt number and lines are required');
      const now = new Date().toISOString();
      const create = db.transaction(() => {
        const normalizedDocumentNumber = String(documentNumber).trim();
        const existingDocument = db.prepare("SELECT document_id FROM inventory_documents WHERE document_type='RECEIPT' AND document_number=?").get(normalizedDocumentNumber);
        if (existingDocument) return { documentId: existingDocument.document_id, documentNumber: normalizedDocumentNumber, alreadyReceived: true, allocations: [] };
        const documentId = crypto.randomUUID();
        db.prepare(`INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,source_reference,notes,actor_id,created_at)
          VALUES(?,'RECEIPT',?,?,?,?,?,?)`).run(documentId,normalizedDocumentNumber,String(documentDate),String(sourceReference),String(notes),actorId,now);
        const result = [];
        for (const line of lines) {
          const code = String(line.code || '').trim();
          const quantity = Number(line.quantity);
          const cost = Number(line.unitCostMinor);
          const lotNumber = String(line.lotNumber || '').trim();
          const item = db.prepare('SELECT item_id FROM inventory_items WHERE code=? AND active=1').get(code);
          if (!item || !lotNumber || !Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(cost) || cost < 0) throw new Error('Invalid receipt line for item ' + code);
          db.prepare('UPDATE inventory_items SET last_purchase_price_minor=?, preferred_supplier=?, updated_at=? WHERE item_id=?')
            .run(cost,String(sourceReference).slice(0,200),now,item.item_id);
          const lotId = crypto.randomUUID();
          db.prepare(`INSERT INTO inventory_lots(lot_id,item_id,lot_number,expiry_date,received_date,unit_cost_minor,received_quantity,remaining_quantity,document_id,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)`).run(lotId,item.item_id,lotNumber,line.expiryDate || null,String(documentDate),cost,quantity,quantity,documentId,now);
          db.prepare(`INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id)
            VALUES(?,?,?,?,'IN',?,?,?,?)`).run(crypto.randomUUID(),documentId,lotId,item.item_id,quantity,cost,now,actorId);
          result.push({ lotId, code, quantity });
        }
        publishNormalizedStock(now);
        insertAudit.run(crypto.randomUUID(),actorId,'inventory.receipt.created','inventory_document',documentId,JSON.stringify({documentNumber,lines:result}),now);
        return { documentId, documentNumber, lines: result };
      });
      return create();
    },
    issue: ({ documentNumber, documentDate = new Date().toISOString().slice(0,10), reason = '', policy = 'FEFO', actorId = null, lines }) => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can issue stock');
      if (!String(documentNumber || '').trim() || !Array.isArray(lines) || !lines.length || lines.length > 500) throw new TypeError('Issue number and lines are required');
      const allocationPolicy = String(policy || 'FEFO').toUpperCase();
      if (!['FEFO','FIFO'].includes(allocationPolicy)) throw new TypeError('Issue policy must be FEFO or FIFO');
      const now = new Date().toISOString();
      const create = db.transaction(() => {
        const documentId = crypto.randomUUID();
        db.prepare(`INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,allocation_policy,source_reference,notes,actor_id,created_at)
          VALUES(?,'ISSUE',?,?,?,NULL,?,?,?)`).run(documentId,String(documentNumber).trim(),String(documentDate),allocationPolicy,String(reason),actorId,now);
        const allocations = [];
        for (const line of lines) {
          const code = String(line.code || '').trim();
          const requested = Number(line.quantity);
          if (!Number.isFinite(requested) || requested <= 0) throw new Error('Invalid issue quantity for item ' + code);
          const item = db.prepare('SELECT item_id FROM inventory_items WHERE code=? AND active=1').get(code);
          if (!item) throw new Error('Unknown inventory item ' + code);
          const lots = db.prepare(`SELECT lot_id, lot_number, expiry_date, remaining_quantity, unit_cost_minor FROM inventory_lots
            WHERE item_id=? AND remaining_quantity>0 AND (expiry_date IS NULL OR expiry_date>=?)
            ORDER BY ${allocationPolicy === 'FIFO' ? 'received_date, created_at, CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date' : 'CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date, received_date, created_at'}`).all(item.item_id,String(documentDate));
          const available = lots.reduce((sum,lot)=>sum+lot.remaining_quantity,0);
          if (requested > available + 1e-9) throw new Error('Insufficient stock for ' + code + ': available ' + available);
          let left = requested;
          for (const lot of lots) {
            if (left <= 1e-9) break;
            const take = Math.min(left,lot.remaining_quantity);
            db.prepare('UPDATE inventory_lots SET remaining_quantity=remaining_quantity-? WHERE lot_id=?').run(take,lot.lot_id);
            db.prepare(`INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id)
              VALUES(?,?,?,?,'OUT',?,?,?,?)`).run(crypto.randomUUID(),documentId,lot.lot_id,item.item_id,take,lot.unit_cost_minor,now,actorId);
            allocations.push({code,lotId:lot.lot_id,lotNumber:lot.lot_number,quantity:take,unitCostMinor:lot.unit_cost_minor});
            left -= take;
          }
        }
        publishNormalizedStock(now);
        insertAudit.run(crypto.randomUUID(),actorId,'inventory.issue.created','inventory_document',documentId,JSON.stringify({documentNumber,allocations}),now);
        return { documentId, documentNumber, allocations };
      });
      return create();
    },
    returnToSupplier: ({ documentNumber, documentDate = new Date().toISOString().slice(0,10), invoiceNumber, supplierId = null, supplierName, reason = '', externalDocument, notes = '', actorId = null, lines }) => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can return stock to suppliers');
      const docNo=String(documentNumber||'').trim();
      const supplier=String(supplierName||'').trim();
      const invoice=String(invoiceNumber||'').trim();
      const external=String(externalDocument||'').trim();
      if(!docNo||!supplier||!invoice||!external||!Array.isArray(lines)||!lines.length||lines.length>500) throw new TypeError('Return number, invoice, supplier, external document and lines are required');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const existing=db.prepare("SELECT document_id FROM inventory_documents WHERE document_type='RETURN' AND document_number=?").get(docNo);
        if(existing) return {documentId:existing.document_id,documentNumber:docNo,alreadyReturned:true};
        const normalized=lines.map(line=>({lotId:String(line.lotId||''),quantity:Number(line.quantity)}));
        if(normalized.some(x=>!x.lotId||!Number.isFinite(x.quantity)||x.quantity<=0)) throw new TypeError('Invalid supplier return allocation');
        const duplicateLots=new Set();
        for(const line of normalized){if(duplicateLots.has(line.lotId)) throw new Error('Duplicate lot in supplier return');duplicateLots.add(line.lotId);}
        const documentId=crypto.randomUUID(),returnId=crypto.randomUUID();
        db.prepare("INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,source_reference,notes,actor_id,created_at) VALUES(?,'RETURN',?,?,?,?,?,?)")
          .run(documentId,docNo,String(documentDate),supplier,String(reason)+' · '+String(notes),actorId,now);
        const header=db.prepare('INSERT INTO inventory_supplier_returns(return_id,document_id,invoice_number,supplier_id,supplier_name,reason,external_document,total_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
        const lineInsert=db.prepare('INSERT INTO inventory_supplier_return_lines(return_line_id,return_id,lot_id,item_id,code_snapshot,name_snapshot,lot_snapshot,expiry_snapshot,quantity,unit_cost_minor) VALUES(?,?,?,?,?,?,?,?,?,?)');
        header.run(returnId,documentId,invoice,String(supplierId||''),supplier,String(reason),external,0,now);
        let totalMinor=0;const allocations=[];
        for(const line of normalized){
          const lot=db.prepare(`SELECT l.lot_id,l.item_id,l.lot_number,l.expiry_date,l.remaining_quantity,l.unit_cost_minor,i.code,i.name
            FROM inventory_lots l JOIN inventory_items i ON i.item_id=l.item_id WHERE l.lot_id=?`).get(line.lotId);
          if(!lot) throw new Error('Unknown inventory lot '+line.lotId);
          if(line.quantity>lot.remaining_quantity+1e-9) throw new Error('Return quantity exceeds remaining stock for '+lot.code+' / '+lot.lot_number);
          db.prepare('UPDATE inventory_lots SET remaining_quantity=remaining_quantity-? WHERE lot_id=?').run(line.quantity,lot.lot_id);
          db.prepare("INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id) VALUES(?,?,?,?,'RETURN',?,?,?,?)")
            .run(crypto.randomUUID(),documentId,lot.lot_id,lot.item_id,line.quantity,lot.unit_cost_minor,now,actorId);
          lineInsert.run(crypto.randomUUID(),returnId,lot.lot_id,lot.item_id,lot.code,lot.name,lot.lot_number,lot.expiry_date,line.quantity,lot.unit_cost_minor);
          totalMinor+=Math.round(line.quantity*lot.unit_cost_minor);
          allocations.push({lotId:lot.lot_id,code:lot.code,lotNumber:lot.lot_number,quantity:line.quantity,unitCostMinor:lot.unit_cost_minor});
        }
        db.prepare('UPDATE inventory_supplier_returns SET total_minor=? WHERE return_id=?').run(totalMinor,returnId);
        publishNormalizedStock(now);
        insertAudit.run(crypto.randomUUID(),actorId,'inventory.supplier_return.created','inventory_document',documentId,JSON.stringify({documentNumber:docNo,invoiceNumber:invoice,supplierName:supplier,externalDocument:external,allocations,totalMinor}),now);
        return {documentId,returnId,documentNumber:docNo,totalMinor,allocations};
      })();
    },
    supplierReturns: (limit=200) => {
      if(getMeta.get('workstation_role')?.value!=='admin') throw new Error('Supplier return records are available only on Administration');
      return db.prepare(`SELECT r.return_id AS id,d.document_number AS number,d.document_date AS date,r.invoice_number AS invoiceNumber,r.supplier_id AS supplierId,r.supplier_name AS supplierName,r.reason,r.external_document AS externalDocument,r.total_minor AS totalMinor,r.created_at AS createdAt,
        (SELECT json_group_array(json_object('lotId',l.lot_id,'code',l.code_snapshot,'name',l.name_snapshot,'lot',l.lot_snapshot,'expiry',l.expiry_snapshot,'quantity',l.quantity,'unitCostMinor',l.unit_cost_minor)) FROM inventory_supplier_return_lines l WHERE l.return_id=r.return_id) AS linesJson
        FROM inventory_supplier_returns r JOIN inventory_documents d ON d.document_id=r.document_id ORDER BY r.created_at DESC LIMIT ?`).all(Math.max(1,Math.min(1000,Number(limit)||200))).map(row=>({...row,total:Number(row.totalMinor||0)/100,allocations:JSON.parse(row.linesJson||'[]').map(x=>({...x,unitPrice:Number(x.unitCostMinor||0)/100})),status:'Enregistré'}));
    },
    supplierPayments: {
      migrateLegacy: () => {
        if(getMeta.get('workstation_role')?.value!=='admin') return {skipped:true,reason:'not-admin'};
        const marker='legacy_supplier_payments_v1_migrated';
        if(getMeta.get(marker)) return {migrated:false,alreadyMigrated:true,imported:0};
        const raw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-supplier-payments-v1'").get()?.storage_value;
        const rows=raw?safeJsonArray(raw,'soummam-supplier-payments-v1'):[];
        const now=new Date().toISOString();
        const result=db.transaction(()=>{
          const insert=db.prepare(`INSERT OR IGNORE INTO supplier_payment_entries
            (payment_id,idempotency_key,supplier_id,supplier_name,invoice_id,invoice_number,amount_minor,payment_date,method,reference,notes,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
          let imported=0;
          for(const row of rows){
            const amount=Number(row.amount),supplierId=String(row.supplierId||''),invoiceId=String(row.invoiceId||'');
            if(!supplierId||!invoiceId||!Number.isFinite(amount)||amount<=0) continue;
            const id=String(row.id||crypto.randomUUID()).slice(0,100);
            const saved=insert.run(id,'legacy:'+id,supplierId,String(row.supplierName||'').slice(0,160),invoiceId,
              String(row.invoiceNumber||'').slice(0,100),Math.round(amount*100),String(row.date||now.slice(0,10)),
              String(row.method||'Autre').slice(0,40),String(row.reference||'').slice(0,120),
              String(row.notes||'').slice(0,1000),String(row.createdAt||now));
            imported+=saved.changes;
          }
          db.prepare('INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?)').run(marker,String(imported),now);
          insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'supplier_payments.legacy_migration.completed','supplier_payment',null,JSON.stringify({imported,sourceCount:rows.length}),now);
          return imported;
        })();
        return {migrated:true,imported:result,sourceCount:rows.length,legacyPreserved:true};
      },
      list: (limit=2000) => {
        if(getMeta.get('workstation_role')?.value!=='admin') throw new Error('Supplier payments are available only on Administration');
        return db.prepare(`SELECT payment_id AS id,supplier_id AS supplierId,supplier_name AS supplierName,
          invoice_id AS invoiceId,invoice_number AS invoiceNumber,amount_minor AS amountMinor,
          payment_date AS date,method,reference,notes,created_at AS createdAt
          FROM supplier_payment_entries ORDER BY payment_date DESC,created_at DESC LIMIT ?`)
          .all(Math.max(1,Math.min(5000,Number(limit)||2000))).map(row=>({...row,amount:Number(row.amountMinor)/100}));
      },
      record: args => {
        if(getMeta.get('workstation_role')?.value!=='admin') throw new Error('Only Administration can record supplier payments');
        if(!args||typeof args!=='object') throw new TypeError('Supplier payment data is required');
        const supplierId=String(args.supplierId||'').trim(),invoiceId=String(args.invoiceId||'').trim();
        const amount=Number(args.amount),date=String(args.date||'').slice(0,10),method=String(args.method||'').trim();
        const requestId=String(args.requestId||'').trim();
        if(!supplierId||!invoiceId||!requestId||requestId.length>120||!Number.isFinite(amount)||amount<=0||
          !/^\d{4}-\d{2}-\d{2}$/.test(date)||!method||method.length>40) throw new TypeError('Invalid supplier payment details');
        const amountMinor=Math.round(amount*100);
        if(!Number.isSafeInteger(amountMinor)||amountMinor<=0) throw new TypeError('Invalid supplier payment amount');
        const now=new Date().toISOString();
        return db.transaction(()=>{
          const duplicate=db.prepare('SELECT payment_id AS id FROM supplier_payment_entries WHERE idempotency_key=?').get(requestId);
          if(duplicate) return {alreadyRecorded:true,paymentId:duplicate.id,payments:inventory.supplierPayments.list(5000)};
          const raw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-purchase-invoices-v1'").get()?.storage_value;
          const invoices=raw?safeJsonArray(raw,'soummam-purchase-invoices-v1'):[];
          const invoice=invoices.find(row=>String(row.id)===invoiceId&&String(row.supplierId)===supplierId&&row.status==='Réceptionnée');
          if(!invoice) throw new Error('Received supplier invoice was not found');
          const supplier=db.prepare('SELECT name FROM inventory_suppliers WHERE supplier_id=?').get(supplierId);
          if(!supplier) throw new Error('Supplier was not found');
          const returned=db.prepare('SELECT COALESCE(SUM(total_minor),0) AS total FROM inventory_supplier_returns WHERE supplier_id=? AND invoice_number=?').get(supplierId,String(invoice.number||'')).total;
          const paid=db.prepare('SELECT COALESCE(SUM(amount_minor),0) AS total FROM supplier_payment_entries WHERE invoice_id=?').get(invoiceId).total;
          const invoiceMinor=Math.round(Number(invoice.total||0)*100);
          if(!Number.isSafeInteger(invoiceMinor)||invoiceMinor<0) throw new Error('Supplier invoice total is invalid');
          const due=Math.max(0,invoiceMinor-returned-paid);
          if(amountMinor>due) throw new Error('Supplier payment exceeds the outstanding invoice balance');
          const paymentId=crypto.randomUUID();
          db.prepare(`INSERT INTO supplier_payment_entries
            (payment_id,idempotency_key,supplier_id,supplier_name,invoice_id,invoice_number,amount_minor,payment_date,method,reference,notes,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(paymentId,requestId,supplierId,supplier.name,invoiceId,String(invoice.number||''),
              amountMinor,date,method,String(args.reference||'').slice(0,120),String(args.notes||'').slice(0,1000),now);
          const payments=inventory.supplierPayments.list(5000);
          writeStorage.run('soummam-supplier-payments-v1',JSON.stringify(payments),now);
          insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'supplier_payment.recorded','supplier_payment',paymentId,
            JSON.stringify({supplierId,invoiceId,amountMinor,date,method,reference:String(args.reference||'').slice(0,120)}),now);
          return {alreadyRecorded:false,paymentId,payments};
        })();
      }
    },
    adjustStock: ({ documentNumber, documentDate = new Date().toISOString().slice(0,10), code, physicalQuantity, reason = '', notes = '', actorId = null }) => {
      if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Only Administration can adjust stock');
      const normalizedCode = String(code || '').trim();
      const physical = Number(physicalQuantity);
      if (!normalizedCode || !String(documentNumber || '').trim() || !Number.isFinite(physical) || physical < 0) throw new TypeError('Invalid stocktake data');
      const now = new Date().toISOString();
      return db.transaction(() => {
        const existing = db.prepare("SELECT document_id FROM inventory_documents WHERE document_type='ADJUSTMENT' AND document_number=?").get(String(documentNumber).trim());
        if (existing) return { documentId: existing.document_id, documentNumber: String(documentNumber).trim(), alreadyApplied: true };
        const item = db.prepare('SELECT item_id FROM inventory_items WHERE code=? AND active=1').get(normalizedCode);
        if (!item) throw new Error('Unknown inventory item ' + normalizedCode);
        const lots = db.prepare("SELECT lot_id,lot_number,expiry_date,remaining_quantity,unit_cost_minor FROM inventory_lots WHERE item_id=? AND remaining_quantity>0 AND (expiry_date IS NULL OR expiry_date>=?) ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END,expiry_date,received_date,created_at").all(item.item_id,String(documentDate));
        const book = lots.reduce((sum, lot) => sum + lot.remaining_quantity, 0);
        const difference = physical - book;
        if (Math.abs(difference) < 1e-9) throw new Error('Physical count matches book stock; no adjustment is required');
        const documentId = crypto.randomUUID();
        const docNo = String(documentNumber).trim();
        db.prepare("INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,source_reference,notes,actor_id,created_at) VALUES(?,'ADJUSTMENT',?,?,?, ?,?,?)")
          .run(documentId,docNo,String(documentDate),'PHYSICAL_STOCKTAKE',String(reason)+' · '+String(notes),actorId,now);
        if (difference > 0) {
          const lotId = crypto.randomUUID();
          db.prepare("INSERT INTO inventory_lots(lot_id,item_id,lot_number,expiry_date,received_date,unit_cost_minor,received_quantity,remaining_quantity,document_id,created_at) VALUES(?,?,?,NULL,?,0,?,?,?,?)")
            .run(lotId,item.item_id,'COUNT-'+docNo,String(documentDate),difference,difference,documentId,now);
          db.prepare("INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id) VALUES(?,?,?,?,'ADJUSTMENT_IN',?,0,?,?)")
            .run(crypto.randomUUID(),documentId,lotId,item.item_id,difference,now,actorId);
        } else {
          let remaining = -difference;
          for (const lot of lots) {
            if (remaining <= 1e-9) break;
            const take = Math.min(remaining,lot.remaining_quantity);
            db.prepare('UPDATE inventory_lots SET remaining_quantity=remaining_quantity-? WHERE lot_id=?').run(take,lot.lot_id);
            db.prepare("INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id) VALUES(?,?,?,?,'ADJUSTMENT_OUT',?,?,?,?)")
              .run(crypto.randomUUID(),documentId,lot.lot_id,item.item_id,take,lot.unit_cost_minor,now,actorId);
            remaining -= take;
          }
          if (remaining > 1e-8) throw new Error('Adjustment exceeds available stock');
        }
        db.prepare('INSERT INTO inventory_stocktakes(stocktake_id,document_id,item_id,book_quantity,physical_quantity,difference,reason,notes,counted_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(crypto.randomUUID(),documentId,item.item_id,book,physical,difference,String(reason),String(notes),String(documentDate),now);
        publishNormalizedStock(now);
        insertAudit.run(crypto.randomUUID(),actorId,'inventory.stocktake.adjusted','inventory_document',documentId,JSON.stringify({code:normalizedCode,book,physical,difference,reason}),now);
        return { documentId, documentNumber: docNo, code: normalizedCode, bookQuantity: book, physicalQuantity: physical, difference };
      })();
    },
    inspectCustomerReturn: ({ returnId, returnNumber, documentDate = new Date().toISOString().slice(0,10), notes = '', actorId = null, lines }) => {
      if(getMeta.get('workstation_role')?.value!=='admin') throw new Error('Only Administration can inspect customer returns');
      const id=String(returnId||'').trim(), number=String(returnNumber||'').trim();
      if(!id||!number||!Array.isArray(lines)||!lines.length||lines.length>500) throw new TypeError('Customer return and inspection lines are required');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const existing=db.prepare('SELECT inspection_id AS inspectionId,return_number AS returnNumber,document_id AS documentId,accepted_quantity AS acceptedQuantity,rejected_quantity AS rejectedQuantity,details_json AS detailsJson,inspected_at AS inspectedAt FROM customer_return_inspections WHERE return_id=?').get(id);
        if(existing) return {...existing,details:JSON.parse(existing.detailsJson),alreadyInspected:true};
        const raw=db.prepare('SELECT storage_value FROM app_kv_store WHERE storage_key=?').get('soummam-replica-sales-returns-v1')?.storage_value;
        const returns=raw?safeJsonArray(raw,'soummam-replica-sales-returns-v1'):[];
        const record=returns.find(row=>String(row.id)===id&&String(row.number)===number);
        if(!record||!Array.isArray(record.lines)||!record.lines.length) throw new Error('Synchronized customer return was not found');
        const seen=new Set();
        const normalized=lines.map(line=>{
          const lineIndex=Number(line.lineIndex),accepted=Number(line.acceptedQuantity),rejected=Number(line.rejectedQuantity);
          if(!Number.isInteger(lineIndex)||lineIndex<0||lineIndex>=record.lines.length||!Number.isFinite(accepted)||accepted<0||!Number.isFinite(rejected)||rejected<0) throw new TypeError('Invalid customer return inspection line');
          if(seen.has(lineIndex)) throw new Error('Duplicate customer return inspection line');
          seen.add(lineIndex);
          const original=record.lines[lineIndex],returned=Number(original.quantity);
          if(!Number.isFinite(returned)||returned<=0||Math.abs(accepted+rejected-returned)>1e-8) throw new Error('Accepted and rejected quantities must equal the returned quantity for '+String(original.code||''));
          const cost=Number(line.unitCostMinor);
          if(accepted>0&&(!Number.isSafeInteger(cost)||cost<0)) throw new TypeError('A valid inventory cost in minor units is required for accepted items');
          const expiry=line.expiryDate?String(line.expiryDate):null;
          if(expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new TypeError('Expiry date must use YYYY-MM-DD');
          return {lineIndex,invoiceLineIndex:Number(original.lineIndex??lineIndex),code:String(original.code||'').trim(),name:String(original.name||'').trim(),returnedQuantity:returned,
            acceptedQuantity:accepted,rejectedQuantity:rejected,unitCostMinor:accepted>0?cost:0,
            lotNumber:String(line.lotNumber||('CR-'+number+'-'+lineIndex)).slice(0,120),expiryDate:expiry,
            condition:String(original.condition||'').slice(0,80)};
        });
        if(seen.size!==record.lines.length) throw new Error('Every returned invoice line must be inspected');
        const acceptedLines=normalized.filter(line=>line.acceptedQuantity>0);
        const rejectedQuantity=normalized.reduce((sum,line)=>sum+line.rejectedQuantity,0);
        const acceptedQuantity=normalized.reduce((sum,line)=>sum+line.acceptedQuantity,0);
        let documentId=null,documentNumber=null;
        if(acceptedLines.length){
          documentNumber=('CR-'+number).replace(/[^A-Za-z0-9._-]/g,'-').slice(0,80);
          documentId=crypto.randomUUID();
          db.prepare("INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,source_reference,notes,actor_id,created_at) VALUES(?,'RECEIPT',?,?,?,?,?,?)")
            .run(documentId,documentNumber,String(documentDate),'Customer return '+number,String(notes||'Customer return inspection'),actorId,now);
          for(const line of acceptedLines){
            const item=db.prepare('SELECT item_id FROM inventory_items WHERE code=? AND active=1').get(line.code);
            if(!item) throw new Error('Unknown active inventory item '+line.code);
            db.prepare('INSERT INTO inventory_lots(lot_id,item_id,lot_number,expiry_date,received_date,unit_cost_minor,received_quantity,remaining_quantity,document_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
              .run(crypto.randomUUID(),item.item_id,line.lotNumber,line.expiryDate,String(documentDate),line.unitCostMinor,line.acceptedQuantity,line.acceptedQuantity,documentId,now);
            const lot=db.prepare('SELECT lot_id FROM inventory_lots WHERE item_id=? AND lot_number=? AND document_id=?').get(item.item_id,line.lotNumber,documentId);
            db.prepare("INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at,actor_id) VALUES(?,?,?,?,'IN',?,?,?,?)")
              .run(crypto.randomUUID(),documentId,lot.lot_id,item.item_id,line.acceptedQuantity,line.unitCostMinor,now,actorId);
          }
        }
        const inspectionId=crypto.randomUUID(),detailsJson=JSON.stringify(normalized);
        db.prepare('INSERT INTO customer_return_inspections(inspection_id,return_id,return_number,document_id,accepted_quantity,rejected_quantity,details_json,inspected_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(inspectionId,id,number,documentId,acceptedQuantity,rejectedQuantity,detailsJson,now,actorId);
        if(acceptedQuantity>0) publishNormalizedStock(now);
        insertAudit.run(crypto.randomUUID(),actorId,'sales.customer_return.inspected','customer_return',id,
          JSON.stringify({returnNumber:number,documentNumber,acceptedQuantity,rejectedQuantity,lines:normalized}),now);
        return {inspectionId,returnId:id,returnNumber:number,documentId,documentNumber,acceptedQuantity,rejectedQuantity,details:normalized,inspectedAt:now,alreadyInspected:false};
      })();
    },
    customerReturnInspections: (limit=200) => {
      if(getMeta.get('workstation_role')?.value!=='admin') throw new Error('Customer return inspection history is available only on Administration');
      return db.prepare('SELECT inspection_id AS inspectionId,return_id AS returnId,return_number AS returnNumber,document_id AS documentId,accepted_quantity AS acceptedQuantity,rejected_quantity AS rejectedQuantity,details_json AS detailsJson,inspected_at AS inspectedAt FROM customer_return_inspections ORDER BY inspected_at DESC LIMIT ?')
        .all(Math.max(1,Math.min(1000,Number(limit)||200))).map(row=>({...row,details:JSON.parse(row.detailsJson)}));
    },
    stocktakes: (limit=200) => db.prepare(`SELECT s.stocktake_id AS id,d.document_number AS document,c.code,c.name,s.book_quantity AS bookQuantity,s.physical_quantity AS physicalQuantity,s.difference,s.reason,s.notes,s.counted_at AS date FROM inventory_stocktakes s JOIN inventory_documents d ON d.document_id=s.document_id JOIN inventory_items c ON c.item_id=s.item_id ORDER BY s.created_at DESC LIMIT ?`).all(Math.max(1,Math.min(1000,Number(limit)||200))),
    migrateLegacyLots: () => {
      if (getMeta.get('workstation_role')?.value !== 'admin') return { skipped: true, reason: 'not-admin' };
      const marker = 'legacy_inventory_lots_v1_migrated';
      if (getMeta.get(marker)) return { migrated: false, alreadyMigrated: true, imported: 0 };
      const legacy = db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-stock-lots-v1'").get();
      let lots = [];
      if (legacy) {
        lots = safeJsonArray(legacy.storage_value, 'soummam-stock-lots-v1');
      }
      const now = new Date().toISOString();
      const migrate = db.transaction(() => {
        let imported = 0;
        const itemByCode = new Map();
        for (const [index, lot] of lots.entries()) {
          const code = String(lot?.code || '').trim();
          const name = String(lot?.name || code).trim();
          const received = Number(lot?.quantity);
          const remaining = Number(lot?.remaining);
          if (!code || !Number.isFinite(received) || received <= 0 || !Number.isFinite(remaining) || remaining < 0 || remaining > received) continue;
          let item = itemByCode.get(code.toLowerCase());
          if (!item) {
            item = db.prepare('SELECT item_id FROM inventory_items WHERE code=?').get(code);
            if (!item) {
              const itemId = crypto.randomUUID();
              db.prepare('INSERT INTO inventory_items(item_id,code,name,unit,created_at,updated_at) VALUES(?,?,?,?,?,?)')
                .run(itemId,code,name,String(lot.unit || 'Carton'),now,now);
              item = { item_id: itemId };
            }
            itemByCode.set(code.toLowerCase(), item);
          }
          const legacyId = String(lot.id ?? index);
          const lotId = crypto.createHash('sha256').update('soummam-legacy-lot:' + legacyId).digest('hex');
          const documentId = crypto.createHash('sha256').update('soummam-legacy-receipt:' + legacyId).digest('hex');
          const documentNumber = 'LEGACY-' + crypto.createHash('sha256').update(legacyId).digest('hex').slice(0,24);
          const existing = db.prepare('SELECT lot_id FROM inventory_lots WHERE lot_id=?').get(lotId);
          if (existing) continue;
          db.prepare("INSERT INTO inventory_documents(document_id,document_type,document_number,document_date,source_reference,notes,created_at) VALUES(?,'RECEIPT',?,?,?,?,?)")
            .run(documentId,documentNumber,String(lot.receivedAt || now).slice(0,10),'legacy-localStorage','Imported from legacy localStorage',now);
          const unitCostMinor = Math.max(0,Math.round(Number(lot.unitPrice || 0) * 100));
          db.prepare('INSERT INTO inventory_lots(lot_id,item_id,lot_number,expiry_date,received_date,unit_cost_minor,received_quantity,remaining_quantity,document_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
            .run(lotId,item.item_id,String(lot.lot || ('LEGACY-' + legacyId)).slice(0,120),lot.expiry || null,String(lot.receivedAt || now).slice(0,10),unitCostMinor,received,remaining,documentId,now);
          db.prepare("INSERT INTO inventory_movements(movement_id,document_id,lot_id,item_id,movement_type,quantity,unit_cost_minor,occurred_at) VALUES(? ,?, ?,?,'IN',?,?,?)")
            .run(crypto.randomUUID(),documentId,lotId,item.item_id,received,unitCostMinor,now);
          imported++;
        }
        db.prepare('INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?)').run(marker,String(imported),now);
        insertAudit.run(crypto.randomUUID(),null,'inventory.legacy_migration.completed','inventory',null,JSON.stringify({imported,sourceCount:lots.length}),now);
        return imported;
      });
      const imported = migrate();
      return { migrated: true, imported, sourceCount: lots.length, legacyPreserved: true };
    },
    lots: (limit=1000) => { if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Purchase lot details are available only on Administration'); return db.prepare(`SELECT l.lot_id AS id,i.code,i.name,i.unit,l.lot_number AS lot,l.expiry_date AS expiry,
      l.received_quantity AS quantity,l.remaining_quantity AS remaining,l.unit_cost_minor/100.0 AS unitPrice,
      d.document_number AS invoiceNumber,d.source_reference AS supplier,l.received_date AS receivedAt
      FROM inventory_lots l JOIN inventory_items i ON i.item_id=l.item_id
      JOIN inventory_documents d ON d.document_id=l.document_id
      ORDER BY l.received_date DESC,l.created_at DESC LIMIT ?`).all(Math.max(1,Math.min(5000,Number(limit)||1000))); },
    balances: () => db.prepare(`SELECT i.code,i.name,i.unit,COALESCE(SUM(CASE WHEN l.expiry_date IS NULL OR l.expiry_date>=date('now') THEN l.remaining_quantity ELSE 0 END),0) AS available
      FROM inventory_items i LEFT JOIN inventory_lots l ON l.item_id=i.item_id AND l.remaining_quantity>0
      WHERE i.active=1 GROUP BY i.item_id ORDER BY i.code`).all(),
    movements: (limit=200) => { if (getMeta.get('workstation_role')?.value !== 'admin') throw new Error('Inventory cost movements are available only on Administration'); return db.prepare(`SELECT m.movement_id AS movementId,d.document_type AS documentType,d.document_number AS documentNumber,d.document_date AS documentDate,d.notes AS reason,d.allocation_policy AS allocationPolicy,
      i.code,i.name,l.lot_number AS lotNumber,l.expiry_date AS expiryDate,m.movement_type AS movementType,m.quantity,m.unit_cost_minor AS unitCostMinor,m.occurred_at AS occurredAt,m.actor_id AS actorId
      FROM inventory_movements m JOIN inventory_documents d ON d.document_id=m.document_id
      JOIN inventory_items i ON i.item_id=m.item_id JOIN inventory_lots l ON l.lot_id=m.lot_id
      ORDER BY m.occurred_at DESC LIMIT ?`).all(Math.max(1,Math.min(1000,Number(limit)||200))); }
  };

  const getMeta = db.prepare('SELECT value FROM app_meta WHERE key = ?');
  const readAllStorage = db.prepare('SELECT storage_key, storage_value FROM app_kv_store ORDER BY storage_key');
  const writeStorage = db.prepare('INSERT INTO app_kv_store(storage_key, storage_value, updated_at) VALUES (?, ?, ?) ON CONFLICT(storage_key) DO UPDATE SET storage_value = excluded.storage_value, updated_at = excluded.updated_at');
  const removeStorage = db.prepare('DELETE FROM app_kv_store WHERE storage_key = ?');
  const clearStorage = db.prepare('DELETE FROM app_kv_store');
  const insertOutbox = db.prepare(`
    INSERT INTO sync_outbox(event_id, origin_device_id, aggregate_type, aggregate_id, event_type,
      schema_version, sequence_no, payload_json, payload_sha256, occurred_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAudit = db.prepare(`
    INSERT INTO audit_log(event_id, actor_id, action, aggregate_type, aggregate_id, details_json, occurred_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  function appendOutboxForStorage(key, value, now = new Date().toISOString()) {
    const role = getMeta.get('workstation_role')?.value;
    const mapping = role === 'admin' ? ADMIN_OUTBOUND : role === 'sales' ? SALES_OUTBOUND : null;
    if (!mapping?.has(key)) return null;
    const projection = buildProjection(role, key, value);
    if (!projection) return null;
    const deviceId = getMeta.get('device_id')?.value;
    const nextSequence = Number(getMeta.get('sync_sequence')?.value || 0) + 1;
    db.prepare('UPDATE app_meta SET value = ?, updated_at = ? WHERE key = ?').run(String(nextSequence), now, 'sync_sequence');
    const event = {
      eventId: crypto.randomUUID(), originDeviceId: deviceId,
      aggregateType: key, aggregateId: key, eventType: 'storage.snapshot',
      schemaVersion: EVENT_SCHEMA_VERSION, sequence: nextSequence,
      occurredAt: now, payload: projection
    };
    const payloadJson = JSON.stringify(event.payload);
    const checksum = crypto.createHash('sha256').update(payloadJson).digest('hex');
    insertOutbox.run(event.eventId, deviceId, key, key, event.eventType, EVENT_SCHEMA_VERSION,
      nextSequence, payloadJson, checksum, now);
    insertAudit.run(crypto.randomUUID(), deviceId, 'sync.outbox.created', key, key,
      JSON.stringify({ eventId: event.eventId, sequence: nextSequence }), now);
    return { ...event, payloadSha256: checksum };
  }

  function publishNormalizedStock(now = new Date().toISOString()) {
    if (getMeta.get('workstation_role')?.value !== 'admin') return null;
    const rows=db.prepare(`SELECT l.lot_id AS id,i.code,i.name,i.unit,l.lot_number AS lot,l.expiry_date AS expiry,
      l.received_quantity AS quantity,l.remaining_quantity AS remaining,l.unit_cost_minor/100.0 AS unitPrice,
      d.document_number AS invoiceNumber,d.source_reference AS supplier,l.received_date AS receivedAt
      FROM inventory_lots l JOIN inventory_items i ON i.item_id=l.item_id
      JOIN inventory_documents d ON d.document_id=l.document_id
      ORDER BY l.received_date DESC,l.created_at DESC`).all();
    const value=JSON.stringify(rows);
    writeStorage.run('soummam-stock-lots-v1',value,now);
    return appendOutboxForStorage('soummam-stock-lots-v1',value,now);
  }

  const commitStorageSet = db.transaction((key, value) => {
    const now = new Date().toISOString();
    writeStorage.run(key, value, now);
    appendOutboxForStorage(key, value, now);
  });
  const commitStorageRemove = db.transaction(key => {
    const now = new Date().toISOString();
    removeStorage.run(key);
    appendOutboxForStorage(key, null, now);
  });
  const seedStorage = db.transaction(entries => {
    if (db.prepare('SELECT COUNT(*) AS count FROM app_kv_store').get().count > 0) return false;
    const now = new Date().toISOString();
    for (const [key, value] of Object.entries(entries)) {
      writeStorage.run(key, value, now);
      appendOutboxForStorage(key, value, now);
    }
    return true;
  });

  function createCustomerReturn({ invoiceId, date = new Date().toISOString().slice(0,10), reason = '', notes = '', lines }) {
    if (getMeta.get('workstation_role')?.value !== 'sales') throw new Error('Customer returns are available only on the Sales workstation');
    const readArray = name => { const raw=db.prepare('SELECT storage_value FROM app_kv_store WHERE storage_key=?').get(name)?.storage_value; return raw ? safeJsonArray(raw,name) : []; };
    if (typeof invoiceId !== 'string' && typeof invoiceId !== 'number') throw new TypeError('Original invoice is required');
    if (!Array.isArray(lines) || !lines.length || lines.length > 500) throw new TypeError('At least one return line is required');
    const now = new Date().toISOString();
    return db.transaction(() => {
      const invoices=readArray('soummam-sales-invoices-v1');
      const invoice=invoices.find(row=>String(row.id)===String(invoiceId));
      if(!invoice) throw new Error('Original invoice was not found on this Sales workstation');
      if(!Array.isArray(invoice.lines)||!invoice.lines.length) throw new Error('The original invoice has no item lines');
      const returns=readArray('soummam-sales-returns-v1'), credits=readArray('soummam-sales-credit-notes-v1');
      const normalized=lines.map(line=>{
        const lineIndex=Number(line.lineIndex), quantity=Number(line.quantity);
        if(!Number.isInteger(lineIndex)||lineIndex<0||lineIndex>=invoice.lines.length||!Number.isFinite(quantity)||quantity<=0) throw new TypeError('Invalid customer return line');
        const sold=invoice.lines[lineIndex], soldQty=Number(sold.quantity), unitPrice=Number(sold.price);
        if(!Number.isFinite(soldQty)||soldQty<=0||!Number.isFinite(unitPrice)||unitPrice<0) throw new Error('Invalid original invoice line values');
        const already=returns.filter(r=>String(r.invoiceId)===String(invoice.id)).flatMap(r=>r.lines||[]).filter(l=>Number(l.lineIndex)===lineIndex).reduce((sum,l)=>sum+Number(l.quantity||0),0);
        return {lineIndex,code:String(sold.code||''),name:String(sold.name||''),unitPrice,soldQty,already,quantity,condition:String(line.condition||'À contrôler').slice(0,80)};
      });
      const seen=new Set();
      for(const line of normalized){
        if(seen.has(line.lineIndex)) throw new Error('Duplicate invoice line in customer return');
        seen.add(line.lineIndex);
        if(line.quantity>line.soldQty-line.already+1e-9) throw new Error('Return quantity exceeds the unreturned sold quantity for '+line.code);
      }
      const total=normalized.reduce((sum,line)=>sum+line.quantity*line.unitPrice,0);
      if(!Number.isFinite(total)||total<=0) throw new Error('Customer return amount must be positive');
      const id=crypto.randomUUID(), suffix=crypto.randomBytes(4).toString('hex').toUpperCase();
      const number='RET-'+new Date().toISOString().slice(2,10).replaceAll('-','')+'-'+suffix, creditNumber='AV-'+suffix;
      const customerId=invoice.customerId;
      const ret={id,number,date:String(date).slice(0,10),invoiceId:invoice.id,invoiceNumber:String(invoice.number||''),customerId,
        reason:String(reason||'').slice(0,240),notes:String(notes||'').slice(0,2000),
        lines:normalized.map(({lineIndex,code,name,unitPrice,soldQty,already,quantity,condition})=>({lineIndex,code,name,unitPrice,soldQty,returnedQty:already,quantity,condition})),
        total,createdAt:now,status:'Enregistré',stockDisposition:'pending_inspection'};
      const credit={id:crypto.randomUUID(),number:creditNumber,returnId:id,invoiceId:invoice.id,invoiceNumber:String(invoice.number||''),
        customerId,date:ret.date,total,reason:ret.reason,createdAt:now,status:'issued'};
      const nextReturns=[ret,...returns], nextCredits=[credit,...credits], returnJson=JSON.stringify(nextReturns), creditJson=JSON.stringify(nextCredits);
      writeStorage.run('soummam-sales-returns-v1',returnJson,now); appendOutboxForStorage('soummam-sales-returns-v1',returnJson,now);
      writeStorage.run('soummam-sales-credit-notes-v1',creditJson,now); appendOutboxForStorage('soummam-sales-credit-notes-v1',creditJson,now);
      insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value,'sales.customer_return.created','customer_return',id,
        JSON.stringify({number,invoiceNumber:ret.invoiceNumber,total,lineCount:ret.lines.length,creditNumber}),now);
      return {return:ret,credit,returns:nextReturns,creditNotes:nextCredits};
    })();
  }

  const cash = {
    currentSession: () => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Cash register is available only on Sales workstation');
      return db.prepare("SELECT session_id AS id,opened_at AS openedAt,opened_by AS openedBy,opening_minor AS openingMinor FROM cash_sessions WHERE closed_at IS NULL").get() || null;
    },
    listSessions: (limit=500) => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Cash sessions are available only on Sales workstation');
      return db.prepare(`SELECT session_id AS id,opened_at AS openedAt,opened_by AS openedBy,opening_minor AS openingMinor,
        closed_at AS closedAt,closed_by AS closedBy,counted_minor AS countedMinor,expected_minor AS expectedMinor,closing_note AS closingNote
        FROM cash_sessions ORDER BY opened_at DESC LIMIT ?`).all(Math.max(1,Math.min(2000,Number(limit)||500)));
    },
    publishSessions: (now=new Date().toISOString()) => {
      const value=JSON.stringify(db.prepare(`SELECT session_id AS id,opened_at AS openedAt,opened_by AS openedBy,opening_minor AS openingMinor,
        closed_at AS closedAt,closed_by AS closedBy,counted_minor AS countedMinor,expected_minor AS expectedMinor,closing_note AS closingNote
        FROM cash_sessions ORDER BY opened_at DESC LIMIT 2000`).all());
      writeStorage.run('soummam-sales-cash-sessions-v1',value,now);
      appendOutboxForStorage('soummam-sales-cash-sessions-v1',value,now);
      return value;
    },
    openSession: args => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Only Sales can open the cash register');
      const opening=Number(args?.openingAmount), openingMinor=Math.round(opening*100);
      const requestId=String(args?.requestId||'').trim();
      if(!requestId||requestId.length>120||!Number.isSafeInteger(openingMinor)||openingMinor<0) throw new TypeError('Invalid opening cash amount');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const existing=db.prepare("SELECT session_id AS id,opened_at AS openedAt,opened_by AS openedBy,opening_minor AS openingMinor FROM cash_sessions WHERE closed_at IS NULL").get();
        if(existing) return {...existing,alreadyOpen:true};
        const id=crypto.randomUUID();
        db.prepare('INSERT INTO cash_sessions(session_id,opened_at,opened_by,opening_minor) VALUES(?,?,?,?)')
          .run(id,now,String(args.actorId||'').slice(0,100),openingMinor);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'cash.session.opened','cash_session',id,JSON.stringify({openingMinor}),now);
        cash.publishSessions(now);
        return {id,openedAt:now,openedBy:String(args.actorId||''),openingMinor,alreadyOpen:false};
      })();
    },
    listEntries: (limit=1000) => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Cash ledger is available only on Sales workstation');
      return db.prepare(`SELECT * FROM (
        SELECT entry_id AS id,session_id AS sessionId,entry_type AS type,invoice_id AS invoiceId,invoice_number AS invoiceNumber,
          customer_id AS customerId,amount_minor AS amountMinor,payment_method AS method,entry_date AS date,reference,notes,
          reverses_entry_id AS reversesEntryId,created_at AS createdAt FROM cash_entries
        UNION ALL
        SELECT correction_id AS id,session_id AS sessionId,'CORRECTION' AS type,invoice_id AS invoiceId,invoice_number AS invoiceNumber,
          customer_id AS customerId,amount_minor AS amountMinor,payment_method AS method,entry_date AS date,reference,notes,
          original_entry_id AS reversesEntryId,created_at AS createdAt FROM cash_payment_corrections
      ) ORDER BY date DESC,createdAt DESC LIMIT ?`)
        .all(Math.max(1,Math.min(5000,Number(limit)||1000))).map(x=>({...x,amount:x.amountMinor/100}));
    },
    recordCollection: args => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Only Sales can record customer collections');
      if(!args||typeof args!=='object') throw new TypeError('Collection details are required');
      const requestId=String(args.requestId||'').trim(),invoiceId=String(args.invoiceId||'').trim();
      const amount=Number(args.amount),amountMinor=Math.round(amount*100),date=String(args.date||'').slice(0,10),method=String(args.method||'').trim();
      if(!requestId||requestId.length>120||!invoiceId||!Number.isSafeInteger(amountMinor)||amountMinor<=0||
        !/^\d{4}-\d{2}-\d{2}$/.test(date)||!method||method.length>40) throw new TypeError('Invalid collection details');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const duplicate=db.prepare('SELECT entry_id AS id FROM cash_entries WHERE idempotency_key=?').get(requestId);
        if(db.prepare('SELECT 1 FROM cash_payment_corrections WHERE idempotency_key=?').get(requestId)) throw new Error('Request ID has already been used');
        if(duplicate) {
          const saved=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
          return {alreadyRecorded:true,entryId:duplicate.id,payments:saved?safeJsonArray(saved,'sales payments'):[],entries:cash.listEntries(5000)};
        }
        const session=cash.currentSession();
        if(!session) throw new Error('Open the cash register before recording collections');
        const invoicesRaw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-invoices-v1'").get()?.storage_value;
        const invoices=invoicesRaw?safeJsonArray(invoicesRaw,'sales invoices'):[];
        const invoice=invoices.find(x=>String(x.id)===invoiceId);
        if(!invoice) throw new Error('Invoice was not found');
        const paymentsRaw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
        const payments=paymentsRaw?safeJsonArray(paymentsRaw,'sales payments'):[];
        const creditedRaw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-credit-notes-v1'").get()?.storage_value;
        const credits=creditedRaw?safeJsonArray(creditedRaw,'sales credit notes'):[];
        const applicationsRaw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-credit-applications-v1'").get()?.storage_value;
        const applications=applicationsRaw?safeJsonArray(applicationsRaw,'sales credit applications'):[];
        const paid=payments.filter(x=>String(x.invoiceId)===invoiceId).reduce((s,x)=>s+Number(x.amount||0),0);
        const credited=credits.filter(x=>String(x.invoiceId)===invoiceId).reduce((s,x)=>s+Number(x.total||0),0);
        const applied=applications.filter(x=>String(x.targetInvoiceId)===invoiceId).reduce((s,x)=>s+Number(x.amount||0),0);
        const invoiceMinor=Math.round(Number(invoice.total||0)*100);
        const due=Math.max(0,invoiceMinor-Math.round(paid*100)-Math.round(credited*100)-Math.round(applied*100));
        if(!Number.isSafeInteger(invoiceMinor)||amountMinor>due) throw new Error('Collection exceeds the outstanding invoice balance');
        const id=crypto.randomUUID(),entry={id,sessionId:session.id,type:'COLLECTION',invoiceId,invoiceNumber:String(invoice.number||''),customerId:String(invoice.customerId||''),amountMinor,amount:amountMinor/100,method,date,reference:String(args.reference||'').slice(0,120),notes:String(args.notes||'').slice(0,1000),createdAt:now};
        db.prepare(`INSERT INTO cash_entries(entry_id,idempotency_key,session_id,entry_type,invoice_id,invoice_number,customer_id,amount_minor,payment_method,entry_date,reference,notes,created_at)
          VALUES(?,?,?,'COLLECTION',?,?,?,?,?,?,?,?,?)`).run(id,requestId,session.id,invoiceId,entry.invoiceNumber,entry.customerId,amountMinor,method,date,entry.reference,entry.notes,now);
        const next=[{id,invoiceId,invoiceNumber:entry.invoiceNumber,customerId:entry.customerId,amount:amountMinor/100,date,method,reference:entry.reference,notes:entry.notes,createdAt:now},...payments];
        const value=JSON.stringify(next);writeStorage.run('soummam-sales-payments-v1',value,now);appendOutboxForStorage('soummam-sales-payments-v1',value,now);
        const ledger=JSON.stringify(cash.listEntries(5000));writeStorage.run('soummam-sales-cash-ledger-v1',ledger,now);appendOutboxForStorage('soummam-sales-cash-ledger-v1',ledger,now);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'cash.collection.recorded','cash_entry',id,JSON.stringify({invoiceId,amountMinor,method}),now);
        return {alreadyRecorded:false,entryId:id,payments:next,entries:cash.listEntries(5000)};
      })();
    },
    correctCollection: args => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Only Sales can correct collections');
      const originalId=String(args?.entryId||'').trim(),requestId=String(args?.requestId||'').trim(),reason=String(args?.reason||'').trim();
      if(!originalId||!requestId||requestId.length>120||reason.length<3||reason.length>500) throw new TypeError('A correction reason is required');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const duplicate=db.prepare('SELECT correction_id AS id FROM cash_payment_corrections WHERE idempotency_key=?').get(requestId);
        if(db.prepare('SELECT 1 FROM cash_entries WHERE idempotency_key=?').get(requestId)) throw new Error('Request ID has already been used');
        if(duplicate) {
          const saved=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
          return {alreadyCorrected:true,entryId:duplicate.id,payments:saved?safeJsonArray(saved,'sales payments'):[],entries:cash.listEntries(5000)};
        }
        const original=db.prepare("SELECT * FROM cash_entries WHERE entry_id=? AND entry_type='COLLECTION'").get(originalId);
        if(!original) throw new Error('Original collection was not found');
        if(db.prepare('SELECT 1 FROM cash_entries WHERE reverses_entry_id=?').get(originalId)||db.prepare('SELECT 1 FROM cash_payment_corrections WHERE original_entry_id=?').get(originalId)) throw new Error('Collection was already reversed or corrected');
        const raw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
        const payments=raw?safeJsonArray(raw,'sales payments'):[];
        if(!payments.some(p=>String(p.id)===originalId)) throw new Error('Original payment is no longer active');
        const id=crypto.randomUUID(),session=cash.currentSession();
        db.prepare(`INSERT INTO cash_payment_corrections(correction_id,idempotency_key,original_entry_id,session_id,invoice_id,invoice_number,customer_id,amount_minor,payment_method,entry_date,reference,notes,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,requestId,originalId,session?.id||null,original.invoice_id,original.invoice_number,original.customer_id,original.amount_minor,original.payment_method,new Date().toISOString().slice(0,10),original.reference,reason,now);
        const next=payments.filter(p=>String(p.id)!==originalId);
        const value=JSON.stringify(next);writeStorage.run('soummam-sales-payments-v1',value,now);appendOutboxForStorage('soummam-sales-payments-v1',value,now);
        const ledger=JSON.stringify(cash.listEntries(5000));writeStorage.run('soummam-sales-cash-ledger-v1',ledger,now);appendOutboxForStorage('soummam-sales-cash-ledger-v1',ledger,now);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'cash.collection.corrected','cash_payment_correction',id,JSON.stringify({originalId,reason,physicalCashChanged:false}),now);
        return {alreadyCorrected:false,entryId:id,payments:next,entries:cash.listEntries(5000)};
      })();
    },
    reverseCollection: args => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Only Sales can refund cash collections');
      const originalId=String(args?.entryId||'').trim(),requestId=String(args?.requestId||'').trim(),reason=String(args?.reason||'').trim();
      if(!originalId||!requestId||requestId.length>120||reason.length<3||reason.length>500) throw new TypeError('A refund reason is required');
      if(args?.cashReturned!==true) throw new Error('Confirm that the cash was physically returned before recording a cash refund');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const duplicate=db.prepare('SELECT entry_id AS id FROM cash_entries WHERE idempotency_key=?').get(requestId);
        if(db.prepare('SELECT 1 FROM cash_payment_corrections WHERE idempotency_key=?').get(requestId)) throw new Error('Request ID has already been used');
        if(duplicate) {
          const saved=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
          return {alreadyRefunded:true,entryId:duplicate.id,payments:saved?safeJsonArray(saved,'sales payments'):[],entries:cash.listEntries(5000)};
        }
        const session=cash.currentSession();
        if(!session) throw new Error('Open the cash register before recording a cash refund');
        const original=db.prepare("SELECT * FROM cash_entries WHERE entry_id=? AND entry_type='COLLECTION'").get(originalId);
        if(!original) throw new Error('Original collection was not found');
        if(original.payment_method!=='Espèces') throw new Error('Only cash collections can use the cash refund operation; use payment correction for non-cash methods');
        if(db.prepare('SELECT 1 FROM cash_entries WHERE reverses_entry_id=?').get(originalId)||db.prepare('SELECT 1 FROM cash_payment_corrections WHERE original_entry_id=?').get(originalId)) throw new Error('Collection was already reversed or corrected');
        const raw=db.prepare("SELECT storage_value FROM app_kv_store WHERE storage_key='soummam-sales-payments-v1'").get()?.storage_value;
        const payments=raw?safeJsonArray(raw,'sales payments'):[];
        if(!payments.some(p=>String(p.id)===originalId)) throw new Error('Original payment is no longer active');
        const id=crypto.randomUUID();
        db.prepare(`INSERT INTO cash_entries(entry_id,idempotency_key,session_id,entry_type,invoice_id,invoice_number,customer_id,amount_minor,payment_method,entry_date,reference,notes,reverses_entry_id,created_at)
          VALUES(?,?,?,'REVERSAL',?,?,?,?,?,?,?,?,?,?)`).run(id,requestId,session.id,original.invoice_id,original.invoice_number,original.customer_id,original.amount_minor,original.payment_method,new Date().toISOString().slice(0,10),original.reference,reason,originalId,now);
        const next=payments.filter(p=>String(p.id)!==originalId);
        const value=JSON.stringify(next);writeStorage.run('soummam-sales-payments-v1',value,now);appendOutboxForStorage('soummam-sales-payments-v1',value,now);
        const ledger=JSON.stringify(cash.listEntries(5000));writeStorage.run('soummam-sales-cash-ledger-v1',ledger,now);appendOutboxForStorage('soummam-sales-cash-ledger-v1',ledger,now);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'cash.collection.reversed','cash_entry',id,JSON.stringify({originalId,reason,cashReturned:true}),now);
        return {alreadyRefunded:false,entryId:id,payments:next,entries:cash.listEntries(5000)};
      })();
    },
    closeSession: args => {
      if(getMeta.get('workstation_role')?.value!=='sales') throw new Error('Only Sales can close the cash register');
      const counted=Number(args?.countedAmount),countedMinor=Math.round(counted*100),note=String(args?.note||'').slice(0,1000);
      if(!Number.isSafeInteger(countedMinor)||countedMinor<0) throw new TypeError('Invalid counted cash amount');
      const now=new Date().toISOString();
      return db.transaction(()=>{
        const session=db.prepare("SELECT * FROM cash_sessions WHERE closed_at IS NULL").get();
        if(!session) throw new Error('No open cash session');
        const totals=db.prepare(`SELECT COALESCE(SUM(CASE WHEN entry_type='COLLECTION' THEN amount_minor ELSE -amount_minor END),0) AS net
          FROM cash_entries WHERE session_id=? AND payment_method='Espèces'`).get(session.session_id).net;
        const expected=Math.max(0,session.opening_minor+totals);
        db.prepare('UPDATE cash_sessions SET closed_at=?,closed_by=?,counted_minor=?,expected_minor=?,closing_note=? WHERE session_id=?')
          .run(now,String(args.actorId||'').slice(0,100),countedMinor,expected,note,session.session_id);
        insertAudit.run(crypto.randomUUID(),getMeta.get('device_id')?.value||null,'cash.session.closed','cash_session',session.session_id,JSON.stringify({expectedMinor:expected,countedMinor,differenceMinor:countedMinor-expected}),now);
        cash.publishSessions(now);
        return {id:session.session_id,closedAt:now,expectedMinor:expected,countedMinor,differenceMinor:countedMinor-expected};
      })();
    }
  };

  function applyIncomingEvent(event, peerId) {
    if (!event || typeof event !== 'object') throw new TypeError('Invalid sync event');
    const required = ['eventId','originDeviceId','aggregateType','aggregateId','eventType','schemaVersion','sequence','occurredAt','payload','payloadSha256'];
    if (required.some(key => event[key] === undefined)) throw new TypeError('Incomplete sync event');
    if (event.eventType !== 'storage.snapshot' || event.schemaVersion !== EVENT_SCHEMA_VERSION) throw new Error('Unsupported sync event schema');
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 1 || typeof event.eventId !== 'string' || event.eventId.length > 80) throw new Error('Invalid sync event identity');
    const payloadJson = JSON.stringify(event.payload);
    const checksum = crypto.createHash('sha256').update(payloadJson).digest('hex');
    if (checksum !== event.payloadSha256) throw new Error('Sync event checksum mismatch');
    if (event.originDeviceId !== peerId) throw new Error('Sync event origin does not match authenticated peer');
    const targetKey = event.payload?.targetKey;
    const role = getMeta.get('workstation_role')?.value;
    const allowed = role === 'sales' ? SALES_INBOUND : role === 'admin' ? ADMIN_INBOUND : new Set();
    if (typeof targetKey !== 'string' || !allowed.has(targetKey) || INBOUND_SOURCE_TARGET.get(event.aggregateType) !== targetKey) throw new Error('Sync event is not authorized for this workstation');
    if (event.aggregateType !== event.aggregateId) throw new Error('Invalid sync aggregate identity');
    if (event.payload.value !== null && typeof event.payload.value !== 'string') throw new Error('Invalid sync projection value');
    if (event.payload.value !== null) safeJsonArray(event.payload.value, targetKey);

    return db.transaction(() => {
      const duplicate = db.prepare('SELECT processing_status FROM sync_inbox WHERE event_id = ?').get(event.eventId);
      if (duplicate) return { duplicate: true, status: duplicate.processing_status };
      const last = db.prepare('SELECT MAX(sequence_no) AS sequence FROM sync_inbox WHERE origin_device_id = ?').get(peerId)?.sequence || 0;
      if (event.sequence !== last + 1) throw new Error('Sync sequence gap: expected ' + (last + 1) + ', received ' + event.sequence);
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO sync_inbox(event_id, origin_device_id, aggregate_type, aggregate_id, event_type,
          schema_version, sequence_no, payload_json, payload_sha256, occurred_at, received_at, processing_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received')
      `).run(event.eventId, peerId, event.aggregateType, event.aggregateId, event.eventType,
        event.schemaVersion, event.sequence, payloadJson, checksum, event.occurredAt, now);
      if (event.payload.value === null) removeStorage.run(targetKey);
      else writeStorage.run(targetKey, event.payload.value, now);
      db.prepare("UPDATE sync_inbox SET processing_status='applied', applied_at=? WHERE event_id=?").run(now, event.eventId);
      insertAudit.run(crypto.randomUUID(), peerId, 'sync.inbox.applied', targetKey, targetKey,
        JSON.stringify({ eventId: event.eventId, sequence: event.sequence }), now);
      return { duplicate: false, status: 'applied', targetKey, value: event.payload.value };
    })();
  }

  return {
    db,
    inventory,
    sales: { createReturn: createCustomerReturn },
    cash,
    close: () => db.close(),
    storage: {
      all: () => readAllStorage.all(),
      seedIfEmpty: entries => seedStorage(entries),
      set: (key, value) => commitStorageSet(key, value),
      replaceAll: entries => db.transaction(() => {
        clearStorage.run();
        const now = new Date().toISOString();
        for (const [key, value] of Object.entries(entries)) writeStorage.run(key, value, now);
      })(),
      remove: key => commitStorageRemove(key),
      clear: () => clearStorage()
    },
    sync: {
      deviceId: () => getMeta.get('device_id')?.value || null,
      pending: (limit = 100) => db.prepare("SELECT event_id, origin_device_id, aggregate_type, aggregate_id, event_type, schema_version, sequence_no, payload_json, payload_sha256, occurred_at FROM sync_outbox WHERE delivery_status IN ('queued','sent') ORDER BY sequence_no LIMIT ?").all(Math.max(1, Math.min(500, Number(limit) || 100))).map(row => ({
        eventId: row.event_id, originDeviceId: row.origin_device_id, aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id, eventType: row.event_type, schemaVersion: row.schema_version,
        sequence: row.sequence_no, payload: JSON.parse(row.payload_json), payloadSha256: row.payload_sha256, occurredAt: row.occurred_at
      })),
      acknowledge: eventIds => db.transaction(ids => {
        if (!Array.isArray(ids) || ids.length > 500) throw new TypeError('Invalid acknowledgement list');
        const update = db.prepare("UPDATE sync_outbox SET delivery_status='acknowledged', last_error=NULL WHERE event_id=?");
        for (const id of ids) update.run(id);
      })(eventIds),
      markAttempt: (eventId, error = null) => db.prepare("UPDATE sync_outbox SET attempts=attempts+1, last_error=?, delivery_status='sent' WHERE event_id=? AND delivery_status IN ('queued','sent')").run(error ? String(error).slice(0, 500) : null, eventId),
      markNeedsReview: (eventId, reason) => db.transaction(() => {
        const event = db.prepare('SELECT aggregate_type, aggregate_id, payload_json FROM sync_outbox WHERE event_id=?').get(eventId);
        if (!event) return false;
        const detail = String(reason || 'Peer rejected the event').slice(0, 500);
        db.prepare("UPDATE sync_outbox SET delivery_status='needs_review', last_error=? WHERE event_id=?").run(detail, eventId);
        db.prepare(`INSERT INTO sync_conflicts(conflict_id, event_id, aggregate_type, aggregate_id, reason, incoming_payload_json, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`).run(crypto.randomUUID(), eventId, event.aggregate_type, event.aggregate_id, detail, event.payload_json, new Date().toISOString());
        return true;
      })(),
      conflicts: (limit = 50) => db.prepare("SELECT conflict_id, event_id, aggregate_type, aggregate_id, reason, incoming_payload_json, created_at FROM sync_conflicts WHERE status='open' ORDER BY created_at DESC LIMIT ?").all(Math.max(1, Math.min(100, Number(limit) || 50))).map(row => ({
        conflictId: row.conflict_id, eventId: row.event_id, aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id, reason: row.reason, createdAt: row.created_at,
        payload: (() => { try { return JSON.parse(row.incoming_payload_json); } catch { return null; } })()
      })),
      retryConflict: conflictId => db.transaction(() => {
        const conflict = db.prepare("SELECT event_id FROM sync_conflicts WHERE conflict_id=? AND status='open'").get(conflictId);
        if (!conflict) return false;
        const update = db.prepare("UPDATE sync_outbox SET delivery_status='queued', attempts=0, last_error=NULL WHERE event_id=? AND delivery_status='needs_review'").run(conflict.event_id);
        if (!update.changes) return false;
        db.prepare("UPDATE sync_conflicts SET status='resolved', resolved_at=? WHERE conflict_id=?").run(new Date().toISOString(), conflictId);
        return true;
      })(),
      applyIncomingEvent,
      peer: peerId => db.prepare("SELECT peer_id, display_name, paired_at, last_seen_at, status, remote_url FROM sync_peers WHERE peer_id=?").get(peerId) || null,
      peers: () => db.prepare("SELECT peer_id, display_name, paired_at, last_seen_at, status, remote_url FROM sync_peers ORDER BY paired_at").all(),
      savePeer: ({ peerId, displayName, secretHash, secretCiphertext, remoteUrl }) => {
        if (typeof peerId !== 'string' || !peerId || peerId.length > 80 ||
            typeof displayName !== 'string' || !displayName || displayName.length > 120 ||
            typeof secretHash !== 'string' || !/^[a-f0-9]{64}$/.test(secretHash) ||
            typeof secretCiphertext !== 'string' || secretCiphertext.length > 4096 ||
            typeof remoteUrl !== 'string' || remoteUrl.length > 300) throw new TypeError('Invalid paired device details');
        const now = new Date().toISOString();
        db.prepare(`INSERT INTO sync_peers(peer_id, display_name, secret_hash, paired_at, last_seen_at, status, remote_url, secret_ciphertext)
          VALUES (?, ?, ?, ?, ?, 'paired', ?, ?)
          ON CONFLICT(peer_id) DO UPDATE SET display_name=excluded.display_name, secret_hash=excluded.secret_hash,
          last_seen_at=excluded.last_seen_at, status='paired', remote_url=excluded.remote_url,
          secret_ciphertext=excluded.secret_ciphertext`).run(peerId, displayName, secretHash, now, now, remoteUrl, secretCiphertext);
        return true;
      },
      peerCredentials: peerId => db.prepare("SELECT peer_id, secret_hash, secret_ciphertext, remote_url, status FROM sync_peers WHERE peer_id=?").get(peerId) || null,
      authenticatePeer: (peerId, token) => {
        const peer = db.prepare("SELECT secret_hash, status FROM sync_peers WHERE peer_id=?").get(peerId);
        if (!peer || peer.status !== 'paired' || typeof token !== 'string') return false;
        const supplied = crypto.createHash('sha256').update(token).digest();
        const expected = Buffer.from(peer.secret_hash, 'hex');
        return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
      },
      touchPeer: peerId => db.prepare("UPDATE sync_peers SET last_seen_at=? WHERE peer_id=? AND status='paired'").run(new Date().toISOString(), peerId)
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

module.exports = { openDatabase, SCHEMA_VERSION, EVENT_SCHEMA_VERSION };
