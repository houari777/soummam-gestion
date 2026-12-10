// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readKey, writeKeys, isCorrupted, localDay, roundQty } from './storage.js';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('readKey', () => {
  it('returns the fallback when nothing is stored', () => {
    expect(readKey('missing', [])).toEqual([]);
  });

  it('reads valid JSON', () => {
    localStorage.setItem('k', JSON.stringify([{ id: 1 }]));
    expect(readKey('k', [])).toEqual([{ id: 1 }]);
  });

  it('flags corrupted data and keeps a backup copy instead of overwriting it', () => {
    localStorage.setItem('invoices', '{broken json');
    const value = readKey('invoices', []);
    expect(value).toEqual([]);
    expect(isCorrupted('invoices')).toBe(true);
    expect(localStorage.getItem('invoices::corrupt-backup')).toBe('{broken json');
  });

  it('refuses any write to a corrupted key', () => {
    localStorage.setItem('payments', 'not json');
    readKey('payments', []);
    expect(writeKeys([['payments', [{ id: 1 }]]])).toBe(false);
    expect(localStorage.getItem('payments')).toBe('not json');
  });
});

describe('writeKeys', () => {
  it('writes every key on success', () => {
    expect(writeKeys([['a', [1]], ['b', { x: 2 }]])).toBe(true);
    expect(JSON.parse(localStorage.getItem('a'))).toEqual([1]);
    expect(JSON.parse(localStorage.getItem('b'))).toEqual({ x: 2 });
  });

  it('rolls back every key when a later write fails', () => {
    localStorage.setItem('a', JSON.stringify(['old']));
    // No value for 'b' before the call, so a rollback must remove it again.
    const realSetItem = Storage.prototype.setItem;
    let calls = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      calls += 1;
      if (calls === 2) throw new Error('QuotaExceededError');
      return realSetItem.call(this, key, value);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(writeKeys([['a', ['new']], ['b', ['new']]])).toBe(false);
    expect(localStorage.getItem('a')).toBe(JSON.stringify(['old']));
    expect(localStorage.getItem('b')).toBeNull();
  });
});

describe('dates and quantities', () => {
  it('localDay uses the local calendar date, not the UTC date', () => {
    // 00:30 local time in UTC+1 is 23:30 UTC on the previous day.
    const d = new Date(2026, 11, 10, 0, 30);
    expect(localDay(d)).toBe('2026-12-10');
  });

  it('roundQty removes floating-point noise to 3 decimals', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
    expect(roundQty('2.0004')).toBe(2);
  });
});
