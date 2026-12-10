import test from 'node:test';
import assert from 'node:assert/strict';
import { findSalesCatalogProduct, normalizeSalesCatalog, prepareCounterSaleLines } from '../src/sales-catalog.js';

test('sales catalogue exposes only unique products with an approved positive sale price', () => {
  const result = normalizeSalesCatalog([
    { code: 'A1', name: 'Lait 1L', barcode: '001', salePrice: 42, purchasePrice: 30 },
    { code: 'a1', name: 'Duplicate', salePrice: 50 },
    { code: 'B2', name: 'Raïb', salePrice: null },
    { code: 'C3', name: 'Yaourt', salePrice: 0 },
    { code: '', name: 'Missing code', salePrice: 10 }
  ]);
  assert.deepEqual(result, [{
    id: 'A1', code: 'A1', barcode: '001', name: 'Lait 1L',
    format: '', pack: '', unit: 'Carton', salePrice: 42
  }]);
  assert.equal('purchasePrice' in result[0], false);
});

test('sales catalogue lookup accepts item code and barcode without case sensitivity', () => {
  const catalog = normalizeSalesCatalog([
    { code: 'LAIT-1L', barcode: '0612345', name: 'Lait 1L', salePrice: 42 }
  ]);
  assert.equal(findSalesCatalogProduct(catalog, 'lait-1l')?.code, 'LAIT-1L');
  assert.equal(findSalesCatalogProduct(catalog, '0612345')?.name, 'Lait 1L');
  assert.equal(findSalesCatalogProduct(catalog, 'unknown'), null);
});

test('counter sale lines use the approved catalogue description and price', () => {
  const catalog = normalizeSalesCatalog([
    { code: 'YAO-125', name: 'Yaourt nature', salePrice: 25, unit: 'Pièce' }
  ]);
  const lines = prepareCounterSaleLines([
    { code: 'YAO-125', name: 'Un autre nom', quantity: '3', price: '1' }
  ], catalog);
  assert.deepEqual(lines, [{
    code: 'YAO-125', barcode: '', name: 'Yaourt nature',
    quantity: 3, price: 25, unit: 'Pièce'
  }]);
});

test('counter sale blocks unknown products and invalid quantities', () => {
  const catalog = normalizeSalesCatalog([
    { code: 'BUT-250', name: 'Beurre 250g', salePrice: 180 }
  ]);
  assert.throws(() => prepareCounterSaleLines([{ code: 'MISSING', quantity: 1 }], catalog), /not in the synchronized sales catalogue/);
  assert.throws(() => prepareCounterSaleLines([{ code: 'BUT-250', quantity: 0 }], catalog), /valid quantity/);
});
