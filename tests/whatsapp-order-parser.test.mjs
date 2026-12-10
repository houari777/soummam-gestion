import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOrderText, parseIncomingOrder } from '../src/whatsapp-order-parser.js';

const catalogue = [
  { code: 'LAIT-1L', barcode: '0611001', name: 'Lait 1L', format: '1 litre', salePrice: 42, unit: 'Pack' },
  { code: 'YAO-125', barcode: '0611002', name: 'Yaourt nature 125g', format: '125 g', salePrice: 25, unit: 'Pièce' },
  { code: 'BEUR-250', name: 'زبدة 250غ', format: '250g', salePrice: 180, unit: 'Pièce' }
];

test('normalizes Arabic digits, accents and common Arabic letter variants', () => {
  assert.equal(normalizeOrderText('٢ Lait fraîche'), '2 lait fraiche');
  assert.equal(normalizeOrderText('زُبْدَة'), 'زبده');
});

test('parses French quantity-first and quantity-last lines using catalogue prices', () => {
  const result = parseIncomingOrder('Bonjour\n2 lait 1L\nyaourt nature 125g x 3\nMerci', catalogue);
  assert.equal(result.ready, true);
  assert.equal(result.lines.length, 2);
  assert.equal(result.lines[0].code, 'LAIT-1L');
  assert.equal(result.lines[0].quantity, 2);
  assert.equal(result.lines[1].code, 'YAO-125');
  assert.equal(result.lines[1].quantity, 3);
  assert.equal(result.total, 159);
});

test('parses Arabic quantity and product text without guessing unknown lines', () => {
  const result = parseIncomingOrder('٢ زبدة 250غ\n٥ حليب 1لتر\n١٢ منتج غير معروف', catalogue);
  assert.equal(result.ready, false);
  assert.equal(result.lines.length, 2);
  assert.equal(result.lines[0].code, 'BEUR-250');
  assert.equal(result.lines[0].quantity, 2);
  assert.equal(result.lines[1].code, 'LAIT-1L');
  assert.equal(result.lines[1].quantity, 5);
  assert.equal(result.unknownLines.length, 1);
  assert.equal(result.unknownLines[0].reason, 'unknown');
});

test('matches exact barcodes and marks ambiguous short names for review', () => {
  const result = parseIncomingOrder('4 0611001', catalogue);
  assert.equal(result.ready, true);
  assert.equal(result.lines[0].code, 'LAIT-1L');
  const ambiguous = parseIncomingOrder('2 lait', [
    { code: 'L1', name: 'Lait 1L', salePrice: 42 },
    { code: 'L2', name: 'Lait 2L', salePrice: 80 }
  ]);
  assert.equal(ambiguous.ready, false);
  assert.equal(ambiguous.lines.length, 0);
  assert.equal(ambiguous.unknownLines[0].reason, 'ambiguous');
});

test('refuses to return a ready order when no sellable catalogue price exists', () => {
  const result = parseIncomingOrder('2 Fromage', [{ code: 'F1', name: 'Fromage', salePrice: null }]);
  assert.equal(result.ready, false);
  assert.equal(result.unknownLines[0].reason, 'unknown');
});
