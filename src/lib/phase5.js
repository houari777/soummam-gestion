// Pure Phase 5 quality helpers: one money rounding/formatting rule,
// collision-free ids, Africa/Algiers business dates and DEMO isolation.
// Kept free of React/localStorage so node:test can cover every rule.

export const BUSINESS_TIME_ZONE = 'Africa/Algiers';

/**
 * The single money rounding rule for the whole app: round to centimes,
 * half away from zero, with an epsilon nudge so 1.005-style binary float
 * artefacts round the way a human reading the decimal expects.
 * Non-finite input becomes 0; -0 becomes 0.
 */
export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  const rounded = sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/** Sum money values with the shared rounding rule applied once at the end. */
export function sumMoney(values = []) {
  return roundMoney((values || []).reduce((sum, v) => sum + (Number(v) || 0), 0));
}

/**
 * The single money display rule: fr-FR grouping, exactly `decimals`
 * fraction digits (2 by default, 0 for dashboard KPIs), " DA" suffix.
 * The value is rounded with roundMoney first so display never disagrees
 * with the stored/computed amount.
 */
export function formatMoney(value, { decimals = 2 } = {}) {
  const amount = decimals === 0
    ? Math.round(Number(value) || 0)
    : roundMoney(value);
  return amount.toLocaleString('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }) + ' DA';
}

let fallbackCounter = 0;

/**
 * Collision-free record id. Prefers crypto.randomUUID; the fallback mixes
 * time, a process counter and randomness so rapid successive creations
 * (the old Date.now() pattern) cannot collide within a session.
 * An optional prefix keeps ids self-describing (e.g. "route-…").
 */
export function newId(prefix = '', cryptoImpl = globalThis.crypto) {
  let core;
  if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') {
    core = cryptoImpl.randomUUID();
  } else if (cryptoImpl && typeof cryptoImpl.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoImpl.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    core = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else {
    fallbackCounter += 1;
    core = `${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
  }
  return prefix ? `${prefix}${core}` : core;
}

const algiersDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const algiersDateTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Business "today" (YYYY-MM-DD) in Africa/Algiers, never UTC. */
export function todayAlgiers(now = new Date()) {
  return algiersDay.format(now);
}

/** YYYY-MM-DD for an instant, in Africa/Algiers. */
export function dateStringAlgiers(instant) {
  const date = instant instanceof Date ? instant : new Date(instant);
  return Number.isNaN(date.getTime()) ? '' : algiersDay.format(date);
}

/** Add whole days to a YYYY-MM-DD date string (calendar arithmetic). */
export function addDays(dateString, days) {
  const [y, m, d] = String(dateString).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "YYYY-MM-DDTHH:mm" in Africa/Algiers, for datetime-local inputs. */
export function dateTimeLocalAlgiers(now = new Date()) {
  const parts = Object.fromEntries(
    algiersDateTime.formatToParts(now).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/**
 * DEMO catalogue samples. They are display-only: never persisted, never
 * usable in purchases/orders, and they disappear as soon as one real
 * article exists. `demo: true` plus the DEMO- code prefix mark them.
 */
export const DEMO_PRODUCTS = [
  { id: 'demo-1', code: 'DEMO-001', barcode: '000000000001', name: 'Produit exemple A', format: 'Pot', pack: '12 unités / carton', unit: 'Carton', referencePrice: 850, lastPrice: 830, supplier: 'Fournisseur exemple', demo: true },
  { id: 'demo-2', code: 'DEMO-002', barcode: '000000000002', name: 'Produit exemple B', format: '1 L', pack: '6 unités / carton', unit: 'Carton', referencePrice: 1200, lastPrice: 1180, supplier: 'Fournisseur exemple', demo: true },
  { id: 'demo-3', code: 'DEMO-003', barcode: '000000000003', name: 'Produit exemple C', format: 'Yaourt', pack: '24 unités / carton', unit: 'Carton', referencePrice: 960, lastPrice: 960, supplier: 'Fournisseur exemple', demo: true },
];

export function isDemoProduct(product) {
  return Boolean(product?.demo)
    || String(product?.code ?? '').trim().toUpperCase().startsWith('DEMO-');
}

/** Real (operational) articles only — DEMO samples are always excluded. */
export function operationalProducts(stored = []) {
  return (Array.isArray(stored) ? stored : []).filter((p) => !isDemoProduct(p));
}

/**
 * Catalogue state shared by Articles and Purchases so both agree:
 * - no real article yet  -> demoOnly, display the samples (marked DEMO);
 * - any real article     -> samples vanish, even if an old DEMO row was
 *   persisted by an earlier version (it is filtered, never mixed in).
 */
export function catalogueState(stored = []) {
  const real = operationalProducts(stored);
  const demoOnly = real.length === 0;
  return {
    real,
    demoOnly,
    display: demoOnly ? DEMO_PRODUCTS : real,
  };
}
