import { describe, it, expect } from 'vitest';
import { allocate, applyTakes, sortForPolicy } from './stockAllocation.js';

const TODAY = '2026-12-10';
const lot = (id, remaining, expiry, receivedAt, extra = {}) => ({ id, code: 'A1', name: 'Article', lot: 'L' + id, remaining, quantity: remaining, expiry, receivedAt, ...extra });

describe('FEFO / FIFO ordering', () => {
  it('FEFO takes the earliest expiry first, even if it was received last', () => {
    const lots = [
      lot('old-received', 10, '2027-03-01', '2026-01-01'),
      lot('early-expiry', 10, '2027-01-15', '2026-06-01'),
    ];
    const r = allocate({ lots, code: 'A1', quantity: 12, policy: 'FEFO', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.allocations.map(a => [a.lotId, a.quantity])).toEqual([['early-expiry', 10], ['old-received', 2]]);
  });

  it('FIFO takes the earliest received first, regardless of expiry', () => {
    const lots = [
      lot('new-received', 10, '2027-01-15', '2026-06-01'),
      lot('old-received', 10, '2027-03-01', '2026-01-01'),
    ];
    const r = allocate({ lots, code: 'A1', quantity: 5, policy: 'FIFO', today: TODAY });
    expect(r.allocations).toEqual([{ lotId: 'old-received', lot: 'Lold-received', expiry: '2027-03-01', quantity: 5 }]);
  });

  it('lots without expiry are used after dated lots under FEFO', () => {
    const sorted = sortForPolicy([lot('no-date', 5, '', '2026-01-01'), lot('dated', 5, '2027-01-01', '2026-06-01')], 'FEFO');
    expect(sorted.map(l => l.id)).toEqual(['dated', 'no-date']);
  });
});

describe('expired lots', () => {
  it('are never issued', () => {
    const lots = [lot('expired', 5, '2026-12-01', '2026-01-01'), lot('valid', 5, '2027-01-01', '2026-06-01')];
    const r = allocate({ lots, code: 'A1', quantity: 6, policy: 'FEFO', today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(r.available).toBe(5);
  });

  it('are included when a physical count is reconciled', () => {
    const lots = [lot('expired', 5, '2026-12-01', '2026-01-01')];
    const r = allocate({ lots, code: 'A1', quantity: 3, policy: 'FEFO', today: TODAY, includeExpired: true });
    expect(r.ok).toBe(true);
    expect(r.allocations[0].lotId).toBe('expired');
  });
});

describe('quantities', () => {
  it('rejects zero, negative and non-numeric quantities', () => {
    const lots = [lot('a', 5, '2027-01-01', '2026-01-01')];
    expect(allocate({ lots, code: 'A1', quantity: 0, today: TODAY }).reason).toBe('quantity');
    expect(allocate({ lots, code: 'A1', quantity: -2, today: TODAY }).reason).toBe('quantity');
    expect(allocate({ lots, code: 'A1', quantity: 'abc', today: TODAY }).reason).toBe('quantity');
  });

  it('refuses to go below zero', () => {
    const lots = [lot('a', 5, '2027-01-01', '2026-01-01')];
    expect(allocate({ lots, code: 'A1', quantity: 5.001, today: TODAY }).ok).toBe(false);
  });

  it('keeps decimal quantities exact (0.1 + 0.2 problem)', () => {
    const lots = [lot('a', 0.3, '2027-01-01', '2026-01-01')];
    const r = allocate({ lots, code: 'A1', quantity: 0.1, today: TODAY });
    const after = applyTakes(lots, r.takes);
    expect(after[0].remaining).toBe(0.2);
  });

  it('only considers the requested article code', () => {
    const lots = [lot('a', 5, '2027-01-01', '2026-01-01', { code: 'B2' })];
    expect(allocate({ lots, code: 'A1', quantity: 1, today: TODAY }).reason).toBe('insufficient');
  });
});

describe('applyTakes', () => {
  it('reduces only the lots that were taken from and leaves the rest untouched', () => {
    const lots = [lot('a', 10, '2027-01-01', '2026-01-01'), lot('b', 10, '2027-02-01', '2026-01-01')];
    const r = allocate({ lots, code: 'A1', quantity: 4, today: TODAY });
    const after = applyTakes(lots, r.takes);
    expect(after.find(l => l.id === 'a').remaining).toBe(6);
    expect(after.find(l => l.id === 'b').remaining).toBe(10);
    expect(lots[0].remaining).toBe(10); // input is not mutated
  });
});
