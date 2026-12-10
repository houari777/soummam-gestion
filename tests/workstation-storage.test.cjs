'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { filterStorageForWorkstation } = require('../electron/workstation-storage.cjs');

test('Sales backup restores inbound WhatsApp history and orders only on the Sales workstation', () => {
  const backup = {
    'soummam-language': '"ar"',
    'soummam-sales-orders-v1': '[{"id":"O-1"}]',
    'soummam-whatsapp-inbound-v1': '[{"id":"W-1"}]',
    'soummam-nomenclature-v1': '[{"code":"SECRET"}]',
    'soummam-stock-lots-v1': '[{"code":"PRIVATE-STOCK"}]'
  };
  const sales = filterStorageForWorkstation(backup, 'sales');
  assert.equal(sales['soummam-whatsapp-inbound-v1'], backup['soummam-whatsapp-inbound-v1']);
  assert.equal(sales['soummam-sales-orders-v1'], backup['soummam-sales-orders-v1']);
  assert.equal('soummam-nomenclature-v1' in sales, false);
  assert.equal('soummam-stock-lots-v1' in sales, false);

  const admin = filterStorageForWorkstation(backup, 'admin');
  assert.equal('soummam-whatsapp-inbound-v1' in admin, false);
  assert.equal('soummam-sales-orders-v1' in admin, false);
  assert.equal('soummam-stock-lots-v1' in admin, true);
});

test('Combined development workspace preserves the full backup unchanged', () => {
  const backup = { a: '1', 'soummam-whatsapp-inbound-v1': '[]' };
  assert.deepEqual(filterStorageForWorkstation(backup, 'combined'), backup);
});
