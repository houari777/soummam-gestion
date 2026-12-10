// Document numbering for sales documents (FA invoice, BL delivery note, BT transfer, RC receipt, CMD order, AV credit note).
// Format follows the prototype: FA-V1-2026-000001. Numbers are gapless per type and year.
// Pure functions: the caller stores the returned sequences together with the document, in one write.

export const DOC_TYPES = ['FA', 'BL', 'BT', 'RC', 'CMD', 'AV'];

export function formatDocNumber(type, year, seq, branch = 'V1') {
  if (!DOC_TYPES.includes(type)) throw new Error('Type de document inconnu : ' + type);
  return `${type}-${branch}-${year}-${String(seq).padStart(6, '0')}`;
}

// seqs: { 'FA-V1-2026': 14, ... }  ->  { number, seqs }
export function nextDocNumber(seqs, type, year, branch = 'V1') {
  const key = `${type}-${branch}-${year}`;
  const n = (Number(seqs[key]) || 0) + 1;
  return { number: formatDocNumber(type, year, n, branch), seqs: { ...seqs, [key]: n } };
}
