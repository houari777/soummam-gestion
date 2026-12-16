// Pure Phase 3 rules: local authentication, audit entries and documented
// cancellation (reversal) for Soummam Gestion. Free of React so every rule
// is unit-tested with node:test; WebCrypto is available in both the
// Electron renderer and Node >= 19.
//
// SECURITY LIMIT (also stated in the UI and README): password hashes and
// the audit log live in this device's localStorage. This deters casual
// misuse and attributes actions inside the app; it does not protect data
// from someone who can access the device's files. Backup encryption is a
// later phase.

import { ROLES, can } from './access.js';
import { invoiceBalance } from './phase1.js';
import { round2 } from './phase2.js';
import { newId, todayAlgiers } from './phase5.js';

export const PBKDF2_ITERATIONS = 210000;
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 5 * 60 * 1000;
export const IDLE_LOCK_MS = 10 * 60 * 1000;

const encoder = new TextEncoder();

function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(String(base64 || ''));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

async function derive(password, salt, iterations) {
  const key = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256,
  );
  return new Uint8Array(bits);
}

/** Hash a password with a fresh random salt. Never returns the password. */
export async function hashPassword(password, { iterations = PBKDF2_ITERATIONS } = {}) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, iterations);
  return {
    algo: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
  };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPassword(password, credential) {
  if (!credential?.salt || !credential?.hash) return false;
  try {
    const candidate = await derive(
      password, base64ToBytes(credential.salt), Number(credential.iterations) || PBKDF2_ITERATIONS,
    );
    return timingSafeEqual(candidate, base64ToBytes(credential.hash));
  } catch {
    return false;
  }
}

export function normalizeUsername(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, '.');
}

/** Validation errors as stable codes; the UI maps them to Arabic/French. */
export function validateNewUser({ username, displayName, password, role, users = [] } = {}) {
  const errors = [];
  const normalized = normalizeUsername(username);
  if (!/^[a-z0-9._-]{3,32}$/.test(normalized)) errors.push('invalid-username');
  if (!String(displayName ?? '').trim()) errors.push('missing-display-name');
  if (String(password ?? '').length < MIN_PASSWORD_LENGTH) errors.push('weak-password');
  if (!ROLES.includes(role)) errors.push('invalid-role');
  if (users.some((u) => normalizeUsername(u.username) === normalized)) errors.push('duplicate-username');
  return errors;
}

export async function buildUser({ username, displayName, password, role, now, makeId } = {}) {
  return {
    id: makeId ? makeId() : newId('user-'),
    username: normalizeUsername(username),
    displayName: String(displayName).trim(),
    role,
    active: true,
    credential: await hashPassword(password),
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: now || new Date().toISOString(),
    lastLoginAt: null,
  };
}

/** Public shape: never carries credential material into UI state/audit. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role,
    active: user.active !== false,
    createdAt: user.createdAt || null,
    lastLoginAt: user.lastLoginAt || null,
  };
}

export function isLocked(user, now = Date.now()) {
  return Boolean(user?.lockedUntil) && new Date(user.lockedUntil).getTime() > now;
}

/**
 * Record a failed login. After MAX_FAILED_ATTEMPTS the account is locked
 * for LOCKOUT_MS, doubling on each further lockout. Pure: returns the next
 * user record plus whether this attempt triggered the lock.
 */
export function registerFailedAttempt(user, now = Date.now()) {
  const attempts = (Number(user.failedAttempts) || 0) + 1;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const lockouts = (Number(user.lockoutCount) || 0) + 1;
    const delay = LOCKOUT_MS * (2 ** (lockouts - 1));
    return {
      user: {
        ...user,
        failedAttempts: 0,
        lockoutCount: lockouts,
        lockedUntil: new Date(now + delay).toISOString(),
      },
      locked: true,
      retryAfterMs: delay,
    };
  }
  return {
    user: { ...user, failedAttempts: attempts },
    locked: false,
    attemptsLeft: MAX_FAILED_ATTEMPTS - attempts,
  };
}

export function registerSuccessfulLogin(user, now = new Date().toISOString()) {
  return { ...user, failedAttempts: 0, lockedUntil: null, lastLoginAt: now };
}

/**
 * Authenticate against the local user list.
 * Returns { ok, user?, nextUsers, error?, retryAfterMs?, attemptsLeft? }.
 * nextUsers must be persisted by the caller in every outcome so failed
 * attempts and lockouts survive a reload. Unknown user and wrong password
 * share one error code so the UI does not reveal which usernames exist.
 */
export async function authenticate(users, username, password, now = Date.now()) {
  const list = Array.isArray(users) ? users : [];
  const normalized = normalizeUsername(username);
  const index = list.findIndex((u) => normalizeUsername(u.username) === normalized);
  if (index === -1) return { ok: false, error: 'invalid-credentials', nextUsers: list };
  const user = list[index];
  if (user.active === false) return { ok: false, error: 'account-disabled', nextUsers: list };
  if (isLocked(user, now)) {
    return {
      ok: false,
      error: 'account-locked',
      retryAfterMs: new Date(user.lockedUntil).getTime() - now,
      nextUsers: list,
    };
  }
  const valid = await verifyPassword(password, user.credential);
  if (!valid) {
    const result = registerFailedAttempt(user, now);
    const nextUsers = list.map((u, i) => (i === index ? result.user : u));
    return {
      ok: false,
      error: result.locked ? 'account-locked' : 'invalid-credentials',
      retryAfterMs: result.retryAfterMs,
      attemptsLeft: result.attemptsLeft,
      nextUsers,
    };
  }
  const nextUser = registerSuccessfulLogin(user, new Date(now).toISOString());
  return {
    ok: true,
    user: publicUser(nextUser),
    nextUsers: list.map((u, i) => (i === index ? nextUser : u)),
  };
}

// ---------------------------------------------------------------- audit ---

const SECRET_FIELD = /password|credential|hash|salt|token|secret/i;

/** Strip anything secret-shaped before an event reaches the audit log. */
export function sanitizeAuditDetails(details, depth = 0) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  const clean = {};
  for (const [key, value] of Object.entries(details)) {
    if (SECRET_FIELD.test(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      clean[key] = typeof value === 'string' ? value.slice(0, 500) : value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 20).map((item) => String(item).slice(0, 200));
    } else if (depth < 2 && typeof value === 'object') {
      // e.g. per-key record counts { key: { before, after } }
      clean[key] = sanitizeAuditDetails(value, depth + 1);
    }
  }
  return clean;
}

export function buildAuditEntry({ actor, action, entity, entityId, reason, details, now, makeId } = {}) {
  return {
    id: makeId ? makeId() : newId('audit-'),
    at: now || new Date().toISOString(),
    actorId: actor?.id || null,
    actorUsername: actor?.username || 'system',
    actorRole: actor?.role || 'system',
    action: String(action || 'unknown'),
    entity: entity || null,
    entityId: entityId === undefined || entityId === null ? null : String(entityId),
    reason: reason ? String(reason).slice(0, 500) : null,
    details: sanitizeAuditDetails(details),
  };
}

/** Append-only: existing entries are never edited or removed here. */
export function appendAudit(entries, entry) {
  return [entry, ...(Array.isArray(entries) ? entries : [])];
}

export function filterAudit(entries, { actorUsername, action, entity, query } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (actorUsername && entry.actorUsername !== actorUsername) return false;
    if (action && entry.action !== action) return false;
    if (entity && entry.entity !== entity) return false;
    if (!q) return true;
    return JSON.stringify(entry).toLowerCase().includes(q);
  });
}

// ---------------------------------------------------------- cancellation ---

export function isCancelled(record) {
  return Boolean(record?.cancelledAt) || record?.status === 'Annulée' || record?.status === 'Annulé';
}

function cancellationFields({ reason, actor, now }) {
  return {
    cancelledAt: now || new Date().toISOString(),
    cancelledBy: actor?.username || 'system',
    cancelledByRole: actor?.role || 'system',
    cancellationReason: String(reason).trim(),
  };
}

function checkCancellation(record, { reason, actor, capability }) {
  if (!record) return 'not-found';
  if (!String(reason ?? '').trim()) return 'missing-reason';
  if (actor && capability && !can(actor.role, capability)) return 'forbidden';
  if (isCancelled(record)) return 'already-cancelled';
  return null;
}

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

/**
 * Cancel a sales invoice. Refused while active payments or credit notes
 * exist: those are cancelled first, each with its own reason, so money is
 * never orphaned. The record stays visible, marked cancelled; balances
 * (invoiceBalance) already treat a cancelled invoice as settled at zero.
 */
export function cancelInvoice(invoices, payments, creditNotes, invoiceId, opts = {}) {
  const invoice = (invoices || []).find((i) => String(i.id) === String(invoiceId));
  const error = checkCancellation(invoice, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  const activePayments = (payments || []).filter(
    (p) => String(p.invoiceId) === String(invoiceId) && !isCancelled(p),
  );
  const activeCredits = (creditNotes || []).filter(
    (c) => String(c.invoiceId) === String(invoiceId) && !isCancelled(c),
  );
  if (activePayments.length || activeCredits.length) {
    return fail('invoice-has-active-entries', {
      activePayments: activePayments.length,
      activeCredits: activeCredits.length,
    });
  }
  const next = (invoices || []).map((i) => (String(i.id) === String(invoiceId)
    ? { ...i, status: 'Annulée', ...cancellationFields(opts) }
    : i));
  return { ok: true, invoices: next, invoice: next.find((i) => String(i.id) === String(invoiceId)) };
}

/** Cancel a collection: the invoice balance is restored by invoiceBalance. */
export function cancelPayment(payments, paymentId, opts = {}) {
  const payment = (payments || []).find((p) => String(p.id) === String(paymentId));
  const error = checkCancellation(payment, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  const next = (payments || []).map((p) => (String(p.id) === String(paymentId)
    ? { ...p, status: 'Annulé', ...cancellationFields(opts) }
    : p));
  return { ok: true, payments: next, payment: next.find((p) => String(p.id) === String(paymentId)) };
}

/** Cancel a credit note (avoir): the invoice balance rises again. */
export function cancelCreditNote(creditNotes, creditNoteId, opts = {}) {
  const credit = (creditNotes || []).find((c) => String(c.id) === String(creditNoteId));
  const error = checkCancellation(credit, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  const next = (creditNotes || []).map((c) => (String(c.id) === String(creditNoteId)
    ? { ...c, status: 'Annulé', ...cancellationFields(opts) }
    : c));
  return { ok: true, creditNotes: next, creditNote: next.find((c) => String(c.id) === String(creditNoteId)) };
}

/**
 * Cancel a customer return together with its credit note: both stay on
 * record, the credit stops reducing the invoice balance, and the returned
 * quantities become returnable again (callers must ignore cancelled
 * returns when computing already-returned quantities).
 */
export function cancelCustomerReturn(returns, creditNotes, returnId, opts = {}) {
  const record = (returns || []).find((r) => String(r.id) === String(returnId));
  const error = checkCancellation(record, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  const fields = cancellationFields(opts);
  const nextReturns = (returns || []).map((r) => (String(r.id) === String(returnId)
    ? { ...r, status: 'Annulé', ...fields }
    : r));
  const nextCredits = (creditNotes || []).map((c) => (String(c.returnId) === String(returnId) && !isCancelled(c)
    ? { ...c, status: 'Annulé', ...fields }
    : c));
  return { ok: true, returns: nextReturns, creditNotes: nextCredits };
}

/**
 * Cancel a sales order. Refused when an active invoice already exists for
 * it (cancel the invoice first). Routed orders may still be cancelled
 * before delivery; route eligibility already excludes cancelled orders
 * because only Préparée/Chargée orders are offered.
 */
export function cancelOrder(orders, invoices, orderId, opts = {}) {
  const order = (orders || []).find((o) => String(o.id) === String(orderId));
  const error = checkCancellation(order, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  const activeInvoice = (invoices || []).find(
    (i) => String(i.orderId) === String(orderId) && !isCancelled(i),
  );
  if (activeInvoice) return fail('order-has-active-invoice', { invoiceNumber: activeInvoice.number });
  const next = (orders || []).map((o) => (String(o.id) === String(orderId)
    ? { ...o, status: 'Annulée', ...cancellationFields(opts) }
    : o));
  return { ok: true, orders: next, order: next.find((o) => String(o.id) === String(orderId)) };
}

/**
 * Reverse a stock issue (SORTIE): quantities go back to the exact lots they
 * came from, the original movement is marked cancelled and a reversal
 * movement is appended. Stocktake adjustments and supplier returns have
 * their own documents and are not reversed through here.
 */
export function cancelStockMovement(movements, lots, movementId, opts = {}) {
  const movement = (movements || []).find((m) => String(m.id) === String(movementId));
  const error = checkCancellation(movement, { ...opts, capability: 'purchases.cancel' });
  if (error) return fail(error);
  if (!['SORTIE', 'AJUSTEMENT_SORTIE', 'AJUSTEMENT_ENTREE'].includes(movement.type)) {
    return fail('movement-not-reversible');
  }
  const allocations = movement.allocations || [];
  if (!allocations.length) return fail('movement-without-allocations');
  const lotIds = new Set((lots || []).map((l) => String(l.id)));
  if (allocations.some((a) => !lotIds.has(String(a.lotId)))) return fail('lot-missing');

  const fields = cancellationFields(opts);
  // An entry adjustment reversal takes the added quantity back out and is
  // refused if part of it was already issued; issues/negative adjustments
  // put quantities back into their original lots.
  const sign = movement.type === 'AJUSTEMENT_ENTREE' ? -1 : 1;
  if (sign < 0 && allocations.some((a) => {
    const lot = (lots || []).find((l) => String(l.id) === String(a.lotId));
    return Number(lot?.remaining || 0) < Number(a.quantity || 0);
  })) return fail('adjustment-already-issued');
  const nextLots = (lots || []).map((lot) => {
    const allocation = allocations.find((a) => String(a.lotId) === String(lot.id));
    if (!allocation) return lot;
    return { ...lot, remaining: round2(Number(lot.remaining || 0) + sign * Number(allocation.quantity || 0)) };
  });
  const reversal = {
    id: opts.makeId ? opts.makeId() : newId(),
    type: movement.type === 'SORTIE' ? 'ANNULATION_SORTIE' : 'ANNULATION_AJUSTEMENT',
    code: movement.code,
    name: movement.name,
    quantity: movement.quantity,
    reason: `Annulation documentée : ${String(opts.reason).trim()}`,
    document: movement.document,
    date: opts.date || todayAlgiers(),
    notes: `Reversal of movement ${movement.id}`,
    policy: movement.policy,
    allocations: allocations.map((a) => ({ ...a })),
    reversalOf: movement.id,
    createdAt: opts.now || new Date().toISOString(),
    createdBy: opts.actor?.username || 'system',
  };
  const nextMovements = [
    reversal,
    ...(movements || []).map((m) => (String(m.id) === String(movementId)
      ? { ...m, status: 'Annulé', reversedByMovementId: reversal.id, ...fields }
      : m)),
  ];
  return { ok: true, movements: nextMovements, lots: nextLots, reversal };
}

/**
 * Reverse a supplier return: quantities go back into the original lots,
 * the return is marked cancelled and a reversal movement is appended.
 */
export function cancelSupplierReturn(returns, lots, movements, returnId, opts = {}) {
  const record = (returns || []).find((r) => String(r.id) === String(returnId));
  const error = checkCancellation(record, { ...opts, capability: 'purchases.cancel' });
  if (error) return fail(error);
  const allocations = record.allocations || [];
  const lotIds = new Set((lots || []).map((l) => String(l.id)));
  if (allocations.some((a) => !lotIds.has(String(a.lotId)))) return fail('lot-missing');
  const fields = cancellationFields(opts);
  const nextLots = (lots || []).map((lot) => {
    const allocation = allocations.find((a) => String(a.lotId) === String(lot.id));
    if (!allocation) return lot;
    return { ...lot, remaining: round2(Number(lot.remaining || 0) + Number(allocation.quantity || 0)) };
  });
  const reversal = {
    id: opts.makeId ? opts.makeId() : newId(),
    type: 'ANNULATION_RETOUR_FOURNISSEUR',
    code: 'MULTI',
    name: `Annulation retour fournisseur ${record.number}`,
    quantity: allocations.reduce((sum, a) => sum + Number(a.quantity || 0), 0),
    reason: `Annulation documentée : ${String(opts.reason).trim()}`,
    document: record.document,
    date: opts.date || todayAlgiers(),
    notes: `Reversal of supplier return ${record.number}`,
    policy: 'LOT DIRECT',
    allocations: allocations.map((a) => ({ ...a })),
    reversalOf: record.id,
    createdAt: opts.now || new Date().toISOString(),
    createdBy: opts.actor?.username || 'system',
  };
  return {
    ok: true,
    returns: (returns || []).map((r) => (String(r.id) === String(returnId)
      ? { ...r, status: 'Annulé', reversedByMovementId: reversal.id, ...fields }
      : r)),
    lots: nextLots,
    movements: [reversal, ...(movements || [])],
    reversal,
  };
}

/** Balance helper re-exported for cancellation tests/UI. */
export function activeInvoiceBalance(invoice, payments, creditNotes) {
  return invoiceBalance(invoice, payments, creditNotes);
}

/**
 * Cancel a purchase invoice before reception. Once received, stock exists
 * and correction goes through a documented supplier return instead.
 */
export function cancelPurchaseInvoice(invoices, invoiceId, opts = {}) {
  const invoice = (invoices || []).find((i) => String(i.id) === String(invoiceId));
  const error = checkCancellation(invoice, { ...opts, capability: 'purchases.cancel' });
  if (error) return fail(error);
  if (invoice.status === 'Réceptionnée') return fail('invoice-already-received');
  const next = (invoices || []).map((i) => (String(i.id) === String(invoiceId)
    ? { ...i, status: 'Annulée', ...cancellationFields(opts) }
    : i));
  return { ok: true, invoices: next, invoice: next.find((i) => String(i.id) === String(invoiceId)) };
}

/**
 * Cancel a planned delivery route. Refused once anything was delivered or
 * collected: finished work is corrected through invoice/payment
 * cancellation, never by erasing the route.
 */
export function cancelRoute(routes, routeId, opts = {}) {
  const route = (routes || []).find((r) => String(r.id) === String(routeId));
  const error = checkCancellation(route, { ...opts, capability: 'sales.cancel' });
  if (error) return fail(error);
  if (route.status === 'Terminée') return fail('route-finished');
  const stops = route.stops || [];
  if (stops.some((s) => ['Livré', 'Partiel'].includes(s.status)
    || s.collectionPaymentId || Number(s.collected) > 0)) {
    return fail('route-has-deliveries');
  }
  const fields = cancellationFields(opts);
  const next = (routes || []).map((r) => (String(r.id) === String(routeId)
    ? {
      ...r,
      status: 'Annulée',
      ...fields,
      stops: stops.map((s) => ({ ...s, status: 'Annulée' })),
    }
    : r));
  return { ok: true, routes: next, route: next.find((r) => String(r.id) === String(routeId)) };
}
