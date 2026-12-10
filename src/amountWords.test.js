import { describe, it, expect } from 'vitest';
import { frNumber, amountInWordsDZD } from './amountWords.js';
import { nextDocNumber, formatDocNumber } from './numbering.js';

describe('frNumber', () => {
  it('handles the hard French cases', () => {
    expect(frNumber(0)).toBe('zéro');
    expect(frNumber(21)).toBe('vingt et un');
    expect(frNumber(70)).toBe('soixante-dix');
    expect(frNumber(71)).toBe('soixante et onze');
    expect(frNumber(80)).toBe('quatre-vingts');
    expect(frNumber(81)).toBe('quatre-vingt-un');
    expect(frNumber(99)).toBe('quatre-vingt-dix-neuf');
  });

  it('handles hundreds, thousands and millions', () => {
    expect(frNumber(100)).toBe('cent');
    expect(frNumber(200)).toBe('deux cents');
    expect(frNumber(201)).toBe('deux cent un');
    expect(frNumber(280)).toBe('deux cent quatre-vingts');
    expect(frNumber(1000)).toBe('mille');
    expect(frNumber(2000)).toBe('deux mille');
    expect(frNumber(1234)).toBe('mille deux cent trente-quatre');
    expect(frNumber(1000000)).toBe('un million');
    expect(frNumber(2000000)).toBe('deux millions');
  });

  it('rejects out-of-range or non-integer values', () => {
    expect(() => frNumber(-1)).toThrow();
    expect(() => frNumber(1.5)).toThrow();
    expect(() => frNumber(1e9)).toThrow();
  });
});

describe('amountInWordsDZD', () => {
  it('writes dinars and centimes with the invoice formula', () => {
    expect(amountInWordsDZD(2345.5)).toBe(
      'Arrêtée la présente facture à la somme de : Deux mille trois cent quarante-cinq dinars algériens et cinquante centimes.'
    );
  });

  it('uses the singular for one dinar and no centimes when there are none', () => {
    expect(amountInWordsDZD(1)).toBe('Arrêtée la présente facture à la somme de : Un dinar algérien.');
  });

  it('adds "de" for exact millions', () => {
    expect(amountInWordsDZD(1000000)).toBe('Arrêtée la présente facture à la somme de : Un million de dinars algériens.');
  });

  it('rounds to centimes without floating-point drift', () => {
    expect(amountInWordsDZD(0.29)).toContain('vingt-neuf centimes');
  });
});

describe('document numbering', () => {
  it('numbers each type sequentially with the prototype format', () => {
    let seqs = {};
    const a = nextDocNumber(seqs, 'FA', 2026);
    const b = nextDocNumber(a.seqs, 'FA', 2026);
    expect(a.number).toBe('FA-V1-2026-000001');
    expect(b.number).toBe('FA-V1-2026-000002');
  });

  it('keeps a separate sequence for each document type', () => {
    const fa = nextDocNumber({}, 'FA', 2026);
    const bl = nextDocNumber(fa.seqs, 'BL', 2026);
    expect(bl.number).toBe('BL-V1-2026-000001');
  });

  it('restarts the count for a new year', () => {
    const last = { 'FA-V1-2026': 412 };
    expect(nextDocNumber(last, 'FA', 2027).number).toBe('FA-V1-2027-000001');
  });

  it('does not mutate the input sequences', () => {
    const seqs = { 'FA-V1-2026': 5 };
    nextDocNumber(seqs, 'FA', 2026);
    expect(seqs['FA-V1-2026']).toBe(5);
  });

  it('rejects unknown document types', () => {
    expect(() => formatDocNumber('XX', 2026, 1)).toThrow();
  });
});
