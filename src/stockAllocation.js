// Stock allocation rules, kept pure so they can be tested without the UI.
// Selection and deduction always use the same sorted list, so the allocation shown is the one applied.
import { roundQty } from './storage.js';

export function sortForPolicy(lots, policy) {
  return [...lots].sort((a, b) => {
    if (policy === 'FEFO') {
      const ae = a.expiry || '9999-12-31', be = b.expiry || '9999-12-31';
      if (ae !== be) return ae.localeCompare(be);
    }
    return String(a.receivedAt || '').localeCompare(String(b.receivedAt || ''));
  });
}

// Returns { ok: true, takes: Map(lotId -> qty), allocations, available }
// or { ok: false, reason: 'quantity' | 'insufficient', available }.
export function allocate({ lots, code, quantity, policy = 'FEFO', today, includeExpired = false }) {
  const qty = roundQty(quantity);
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, reason: 'quantity', available: 0 };

  const candidates = sortForPolicy(
    lots.filter(l => String(l.code) === String(code)
      && Number(l.remaining) > 0
      && (includeExpired || !(l.expiry && l.expiry < today))),
    policy
  );
  const available = roundQty(candidates.reduce((s, l) => s + Number(l.remaining), 0));
  if (qty > available) return { ok: false, reason: 'insufficient', available };

  let left = qty;
  const takes = new Map();
  const allocations = [];
  for (const lot of candidates) {
    if (left <= 0) break;
    const take = roundQty(Math.min(Number(lot.remaining), left));
    if (take <= 0) continue;
    takes.set(lot.id, take);
    left = roundQty(left - take);
    allocations.push({ lotId: lot.id, lot: lot.lot || '—', expiry: lot.expiry || '', quantity: take });
  }
  return { ok: true, takes, allocations, available };
}

// Applies the takes produced by allocate() to the full list of lots.
export function applyTakes(lots, takes) {
  return lots.map(l => takes.has(l.id)
    ? { ...l, remaining: roundQty(Number(l.remaining) - takes.get(l.id)) }
    : l);
}
