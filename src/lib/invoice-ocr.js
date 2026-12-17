// Supplier-invoice OCR: pure parsing, catalogue matching and posting rules.
//
// The OCR engine itself (Tesseract.js, Arabic + French, bundled locally —
// see src/lib/ocr-engine.js and docs/INVOICE_OCR_AR.md) only produces words
// with bounding boxes. Everything in this file is deterministic and
// unit-tested with node:test, so `npm test` never runs OCR or the network.
//
// Safety shape, by design:
// - Parsing never writes anything. It returns a *proposal* with a confidence
//   per line and flags for anything doubtful.
// - A human review screen is mandatory. validateOcrReview() refuses
//   confirmation while any line is unmatched or carries an invalid
//   quantity/price, and buildOcrPurchase() runs the same
//   validatePurchaseInvoice() as manual entry (duplicate number per
//   supplier, future dates, expiry before invoice).
// - Receiving creates exactly the lots manual receiving creates, plus a
//   documented stock movement and the stored scan; saving as a draft keeps
//   the normal Brouillon -> Contrôlée -> Réceptionnée cycle untouched.

import { approvedPriceOf, inspectProductImageBytes, normalizeProduct, purchaseInvoiceTotals, purchasePriceOf } from './admin.js';
import { isValidDateString, validatePurchaseInvoice } from './phase2.js';
import { newId, roundMoney } from './phase5.js';

export const INVOICE_IMAGES_KEY = 'soummam-invoice-images-v1';
export const MAX_INVOICE_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_INVOICE_IMAGE_DIMENSION = 10000;
export const MAX_INVOICE_IMAGE_PIXELS = 60 * 1024 * 1024;
// Stored scan: re-encoded JPEG, longest side and byte size capped so the
// SQLite database and backups stay reasonable (see ocr-engine.js).
export const MAX_STORED_SCAN_DIMENSION = 1500;
export const MAX_STORED_SCAN_BYTES = 380 * 1024;
export const LOW_CONFIDENCE = 75;
// Any price change is shown; a change beyond 2% is flagged prominently,
// because rounding and small supplier adjustments stay under that while a
// real tariff move does not. A sale margin under 10% of the sale price is
// called weak, and a purchase price at or above the approved sale price is
// a loss.
export const PRICE_CHANGE_ALERT_PERCENT = 2;
export const WEAK_MARGIN_PERCENT = 10;

/**
 * Sniff a picked invoice file from its real bytes, never from its name.
 * JPG/PNG go through the structural image inspector already used for
 * product photos; PDF must carry the %PDF- header. Returns
 * { ok, kind: 'image'|'pdf', mime, width?, height?, bytes } or an error code.
 */
export function inspectInvoiceFileBytes(input) {
  const bytes = input instanceof Uint8Array ? input
    : Array.isArray(input) ? Uint8Array.from(input) : null;
  if (!bytes || bytes.length === 0) return { ok: false, error: 'empty-file' };
  if (bytes.length > MAX_INVOICE_FILE_BYTES) return { ok: false, error: 'file-too-large' };
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  if (head === '%PDF-') {
    // A real PDF names its version right after the header.
    const version = String.fromCharCode(...bytes.subarray(5, 8));
    if (!/^\d\.\d$/.test(version)) return { ok: false, error: 'invalid-pdf' };
    return { ok: true, kind: 'pdf', mime: 'application/pdf', bytes: bytes.length };
  }
  const image = inspectProductImageBytes(bytes, {
    maxBytes: MAX_INVOICE_FILE_BYTES,
    maxDimension: MAX_INVOICE_IMAGE_DIMENSION,
    maxPixels: MAX_INVOICE_IMAGE_PIXELS,
  });
  if (!image.ok) {
    return { ok: false, error: image.error === 'unsupported-product-image-type' ? 'unsupported-type' : 'invalid-image' };
  }
  if (!['image/jpeg', 'image/png'].includes(image.mime)) return { ok: false, error: 'unsupported-type' };
  return { ok: true, kind: 'image', mime: image.mime, width: image.width, height: image.height, bytes: image.bytes };
}

// ------------------------------------------------------------------ text --

const BIDI_MARKS = /[‎‏‪-‮⁦-⁩﻿]/g;

/** Arabic-Indic (٠١٢) and Eastern Arabic (۰۱۲) digits -> Latin digits. */
export function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ' ')
    .replace(BIDI_MARKS, '');
}

/**
 * Parse one printed number: "10 000", "10.000,00", "1 250,50", "1250.50",
 * "12,5", "850,50", "١٢٥٠". A lone dot followed by exactly three digits is
 * a thousands separator (10.000); a lone dot with 1-2 digits is a decimal.
 * Returns null when the text is not a number.
 */
export function parseOcrNumber(value) {
  let s = normalizeDigits(value).trim().replace(/[\s  ']/g, '');
  if (!/^\d+(?:[.,]\d+)*$/.test(s)) return null;
  if (s.includes(',') && s.includes('.')) {
    // The last separator is the decimal one: 10.000,00 or 10,000.00.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const parts = s.split(',');
    s = parts.length > 2 ? parts.join('') : parts.join('.');
  } else if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length > 2 || parts[1].length === 3) s = parts.join('');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const DATE_SOURCE = '\\b(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.](\\d{4})\\b|\\b(\\d{4})-(\\d{1,2})-(\\d{1,2})\\b';
const dateRegex = (flags = '') => new RegExp(DATE_SOURCE, flags);

/** dd/mm/yyyy (also - or . separators) or yyyy-mm-dd -> ISO, or null. */
export function parseOcrDate(value) {
  const s = normalizeDigits(value);
  const m = dateRegex().exec(s);
  if (!m) return null;
  const iso = m[4]
    ? `${m[4]}-${m[5].padStart(2, '0')}-${m[6].padStart(2, '0')}`
    : `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isValidDateString(iso) ? iso : null;
}

function extractDates(text) {
  const dates = [];
  const pattern = dateRegex('g');
  let m;
  while ((m = pattern.exec(text)) !== null) {
    const iso = parseOcrDate(m[0]);
    if (iso) dates.push({ iso, raw: m[0] });
  }
  return dates;
}

/**
 * Matching normalisation for Arabic and French names: diacritics and
 * tatweel dropped, ة/ه, ي/ى and the hamza forms folded, Latin accents
 * stripped, punctuation turned into spaces.
 */
export function normalizeMatchText(value) {
  return normalizeDigits(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const hasArabic = (s) => /[؀-ۿ]/.test(s);
const arabicMajority = (s) => {
  const ar = (String(s).match(/[؀-ۿ]/g) || []).length;
  const la = (String(s).match(/[a-z]/gi) || []).length;
  return ar > la;
};

// --------------------------------------------------------- OCR line shape --

/**
 * Tesseract blocks -> visual lines. Words inside a line are sorted by their
 * x position (the order a person sees on paper), which is what makes Arabic
 * tables parseable: the engine's logical ordering reverses number groups
 * such as "50 000,00". Lines the engine split in two but that share the same
 * vertical band (common on a tilted photo) are merged back together.
 */
export function flattenOcrLines(data) {
  const raw = [];
  for (const block of data?.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        const words = (line.words || [])
          .filter((w) => String(w.text || '').trim())
          .map((w) => ({
            text: normalizeDigits(w.text).trim(),
            confidence: Number(w.confidence) || 0,
            x0: w.bbox?.x0 ?? 0, x1: w.bbox?.x1 ?? 0,
            y0: w.bbox?.y0 ?? 0, y1: w.bbox?.y1 ?? 0,
          }))
          .filter((w) => w.text)
          .sort((a, b) => a.x0 - b.x0);
        if (!words.length) continue;
        raw.push({
          words,
          confidence: Number(line.confidence) || 0,
          y0: Math.min(...words.map((w) => w.y0)),
          y1: Math.max(...words.map((w) => w.y1)),
        });
      }
    }
  }
  if (!raw.length && data?.text) {
    return String(data.text).split(/\r?\n/).map((text) => text.trim()).filter(Boolean)
      .map((text) => ({ text: normalizeDigits(text), confidence: null, words: null }));
  }
  raw.sort((a, b) => a.y0 - b.y0);
  const merged = [];
  for (const line of raw) {
    const prev = merged[merged.length - 1];
    const height = Math.max(1, Math.min(line.y1 - line.y0, prev ? prev.y1 - prev.y0 : 0));
    const overlap = prev ? Math.min(line.y1, prev.y1) - Math.max(line.y0, prev.y0) : 0;
    // A tilted row can come back as two side-by-side fragments whose
    // vertical bands barely overlap; two real rows overlap horizontally
    // instead, so side-by-side fragments merge on a smaller overlap.
    const xOf = (l) => [Math.min(...l.words.map((w) => w.x0)), Math.max(...l.words.map((w) => w.x1))];
    const sideBySide = prev && (() => {
      const [a0, a1] = xOf(prev); const [b0, b1] = xOf(line);
      return Math.min(a1, b1) - Math.max(a0, b0) < Math.min(a1 - a0, b1 - b0) * 0.3;
    })();
    if (prev && (overlap > height * 0.6 || (sideBySide && overlap > height * 0.2))) {
      prev.words = [...prev.words, ...line.words].sort((a, b) => a.x0 - b.x0);
      prev.y0 = Math.min(prev.y0, line.y0);
      prev.y1 = Math.max(prev.y1, line.y1);
      prev.confidence = Math.min(prev.confidence || 100, line.confidence || 100);
    } else {
      merged.push({ ...line });
    }
  }
  return merged.map((line) => ({
    text: line.words.map((w) => w.text).join(' '),
    confidence: line.words.length
      ? Math.round(line.words.reduce((s, w) => s + w.confidence, 0) / line.words.length)
      : Math.round(line.confidence),
    words: line.words,
  }));
}

// --------------------------------------------------------------- parsing --

const CODE_PATTERN = /\b[A-Za-z]{2,6}[-_][A-Za-z0-9]{1,6}(?:[-_][A-Za-z0-9]{1,6})?\b/g;
const BARCODE_PATTERN = /\b\d{8,14}\b/g;
const NUMERIC_WORD = /^\d+(?:[.,]\d+)*$/;
const TOTAL_LABEL = /(total|net a payer|net à payer|montant ttc|ttc|المجموع|الاجمالي|الإجمالي|المبلغ الاجمالي|الصافي)/i;
const STRONG_TOTAL = /(net|ttc|اجمالي|إجمالي|الصافي)/i;
const SKIP_LABEL = /(^|\s)(tel|tél|fax|client|tournee|tournée|adresse|rc|nif|nis|art|الزبون|الهاتف|العنوان|سجل)(\s|:|\.|$)/i;
const HEADER_LABEL = /(designation|désignation|article|colis|quantite|quantité|الصنف|الكمية|الرمز|الصلاحية)/i;

function lineTokens(line) {
  if (Array.isArray(line.words) && line.words.length) {
    const heights = line.words.map((w) => Math.max(1, w.y1 - w.y0)).sort((a, b) => a - b);
    const height = heights[Math.floor(heights.length / 2)] || 20;
    return line.words.map((w, i) => ({
      text: w.text,
      gap: i === 0 ? null : w.x0 - line.words[i - 1].x1,
      height,
    }));
  }
  return String(line.text || '').split(/\s+/).filter(Boolean)
    .map((text) => ({ text, gap: null, height: 20 }));
}

/**
 * Numbers of a line, with printed thousands groups rejoined. When word
 * positions exist the visual gap decides ("1 250,00" is tight, columns are
 * not), so a quantity of 100 in front of a 500,00 price stays two numbers.
 */
function numbersFromTokens(tokens, { mergeGroups = true } = {}) {
  const numbers = [];
  let current = null;
  const flush = () => { if (current) { numbers.push(current); current = null; } };
  for (const token of tokens) {
    const clean = token.text.replace(/^[|:]+|[|:]+$/g, '');
    if (!NUMERIC_WORD.test(clean)) { flush(); continue; }
    const isGroup = /^\d{3}(?:[.,]\d+)?$/.test(clean);
    const tight = token.gap === null || token.gap < token.height * 0.95;
    if (mergeGroups && current && isGroup && tight && /^\d{1,3}(?: \d{3})*$/.test(current.raw)) {
      current.raw = `${current.raw} ${clean}`;
      current.value = parseOcrNumber(current.raw);
    } else {
      flush();
      current = { raw: clean, value: parseOcrNumber(clean) };
    }
  }
  flush();
  return numbers.filter((n) => n.value !== null);
}

function pickLineAmounts(numbers) {
  const values = numbers.map((n) => n.value).filter((v) => v > 0);
  if (values.length < 2) return null;
  let best = null;
  for (let i = 0; i < values.length; i += 1) {
    for (let j = 0; j < values.length; j += 1) {
      for (let k = 0; k < values.length; k += 1) {
        if (i === j || i === k || j === k) continue;
        const [quantity, price, amount] = [values[i], values[j], values[k]];
        if (quantity > 100000 || amount < price) continue;
        const error = Math.abs(quantity * price - amount) / Math.max(1, amount);
        // Quantities on a dairy invoice are whole cartons; prefer those.
        // Printed order also matters: qty-price-amount left to right on a
        // French table, amount-price-qty on an Arabic one. Without this a
        // 40 x 1250 line also multiplies out as 1250 x 40.
        const printed = (i < j && j < k) || (k < j && j < i);
        const span = Math.max(i, j, k) - Math.min(i, j, k);
        const score = error + (Number.isInteger(quantity) ? 0 : 0.05)
          + (printed ? 0 : 0.2) + span * 0.001;
        if (!best || score < best.score) best = { quantity, price, amount, error, score };
      }
    }
  }
  if (best && best.error <= 0.02) {
    return { quantity: best.quantity, price: best.price, amount: best.amount, amountMatches: true };
  }
  if (values.length >= 3) {
    // No triple multiplies out: keep the most plausible reading and flag it
    // so the reviewer sees the amount does not agree with qty x price.
    const sorted = [...values].sort((a, b) => a - b);
    const amount = sorted[sorted.length - 1];
    const rest = values.filter((v, idx) => idx !== values.indexOf(amount));
    const quantity = rest.find((v) => Number.isInteger(v) && v <= 10000) ?? rest[0];
    const price = rest.find((v) => v !== quantity) ?? rest[rest.length - 1];
    return { quantity, price, amount, amountMatches: false };
  }
  const [a, b] = values;
  const quantity = Number.isInteger(a) && a <= 10000 ? a : b;
  return { quantity, price: quantity === a ? b : a, amount: null, amountMatches: null };
}

function describeLine(tokens, { code, dates }) {
  const dateRaws = new Set(dates.map((d) => d.raw));
  const kept = tokens
    .map((t) => t.text.replace(/^[|:]+|[|:]+$/g, ''))
    .filter((text) => text
      && text !== code
      && !dateRaws.has(text)
      && !NUMERIC_WORD.test(text)
      && /[a-z؀-ۿ]/i.test(text)
      && !/^(da|dzd|دج|ht|ttc)$/i.test(text));
  const joined = kept.join(' ');
  // Visual order reads backwards for Arabic; flip it for display.
  return arabicMajority(joined) ? kept.reverse().join(' ') : joined;
}

/**
 * Parse OCR output ({ text, blocks } from Tesseract, or an array of lines,
 * or plain text) into a review proposal:
 * { supplierHint, number, date, total, lines: [{ code, barcode, description,
 *   quantity, price, amount, expiry, confidence, flags, rawText }], rawText }
 */
export function parseInvoiceOcr(input) {
  const lines = Array.isArray(input)
    ? input.map((l) => (typeof l === 'string' ? { text: normalizeDigits(l), confidence: null, words: null } : l))
    : flattenOcrLines(typeof input === 'string' ? { text: input } : input);
  const rawText = lines.map((l) => l.text).join('\n');

  let number = '';
  let date = '';
  let supplierHint = '';
  const totalCandidates = [];
  const items = [];
  const firstDates = [];

  for (const line of lines) {
    const text = normalizeDigits(line.text).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const normalized = normalizeMatchText(text);
    const dates = extractDates(text);
    const tokens = lineTokens({ ...line, text });

    if (!number && /(facture|bon|فاتور|رقم|n°|no\b|numero|numéro)/i.test(text)) {
      const match = text.match(/[A-Za-z]{1,6}[-/]\d{2,4}[-/]\d{1,6}/)
        || text.match(/(?:n°|no|numero|numéro|رقم)\s*:?\s*([A-Za-z0-9][A-Za-z0-9/-]{2,})/i);
      if (match) number = (match[1] || match[0]).replace(/[:|]+$/, '');
    }
    if (!date && dates.length && /(date|التاريخ|تاريخ)/i.test(text)) date = dates[0].iso;
    if (dates.length) firstDates.push(dates[0].iso);
    if (!supplierHint && /(fournisseur|المورد)/i.test(text) && text.includes(':')) {
      supplierHint = text.split(':').slice(1).join(':').trim();
    }

    if (TOTAL_LABEL.test(normalized) || TOTAL_LABEL.test(text)) {
      const nums = numbersFromTokens(tokens.filter((t) => !dates.some((d) => d.raw === t.text)));
      const value = nums.length ? nums[nums.length - 1].value : null;
      if (value > 0) totalCandidates.push({ value, strong: STRONG_TOTAL.test(normalized) || STRONG_TOTAL.test(text) });
      continue;
    }
    if (SKIP_LABEL.test(text) || /(facture|فاتور)/i.test(text) && !HEADER_LABEL.test(text)) {
      // Header / client / phone lines are never items.
      if (SKIP_LABEL.test(text) || /(facture|فاتور)/i.test(text)) continue;
    }
    if (HEADER_LABEL.test(text) && !/\d{2,}/.test(text.replace(/\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}/g, ''))) continue;

    const codes = text.match(CODE_PATTERN) || [];
    const code = codes.find((c) => !/^\d{4}/.test(c.split(/[-_]/)[1] || '') || c.split(/[-_]/).length === 2) || codes[0] || '';
    const barcode = (text.match(BARCODE_PATTERN) || [])[0] || '';
    const valueTokens = tokens.filter((t) => t.text !== code && t.text !== barcode
      && !dates.some((d) => d.raw === t.text));
    let numbers = numbersFromTokens(valueTokens);
    if (!valueTokens.some((t) => t.gap !== null)) {
      // Plain text carries no column gaps, so "30 850,50" could be a
      // quantity and a price or one grouped number. Let the arithmetic
      // decide: keep the reading whose quantity x price gives the amount,
      // and prefer separate numbers when neither does.
      const separate = numbersFromTokens(valueTokens, { mergeGroups: false });
      const mergedAmounts = pickLineAmounts(numbers);
      const separateAmounts = pickLineAmounts(separate);
      if (separateAmounts?.amountMatches && !mergedAmounts?.amountMatches) numbers = separate;
      else if (!mergedAmounts?.amountMatches && separate.length > numbers.length
        && mergedAmounts?.amount === null) numbers = separate;
    }
    const positive = numbers.filter((n) => n.value > 0);
    const description = describeLine(valueTokens, { code, dates });
    if (!/[a-z؀-ۿ]{2,}/i.test(description)) continue;
    if (positive.length < 3 && !(code && positive.length >= 2)) continue;
    const amounts = pickLineAmounts(numbers);
    if (!amounts || !(amounts.quantity > 0) || !(amounts.price > 0)) continue;
    const flags = [];
    if (amounts.amountMatches === false) flags.push('amount-mismatch');
    if (line.confidence !== null && line.confidence !== undefined && line.confidence < LOW_CONFIDENCE) flags.push('low-confidence');
    items.push({
      code: code || '',
      barcode,
      description,
      quantity: amounts.quantity,
      price: amounts.price,
      amount: amounts.amount,
      expiry: dates.length ? dates[dates.length - 1].iso : '',
      confidence: line.confidence ?? null,
      flags,
      rawText: text,
    });
  }

  if (!date) date = firstDates.find((d) => !items.some((i) => i.expiry === d)) || '';
  if (!supplierHint) {
    const first = lines.map((l) => normalizeDigits(l.text).trim())
      .find((t) => /[a-z؀-ۿ]{3,}/i.test(t) && !/(facture|فاتور)/i.test(t));
    if (first) {
      supplierHint = arabicMajority(first) ? first.split(/\s+/).reverse().join(' ') : first;
    }
  }
  const strong = totalCandidates.filter((c) => c.strong);
  const chosen = (strong.length ? strong : totalCandidates).slice(-1)[0];
  return {
    supplierHint: supplierHint || '',
    number,
    date,
    total: chosen ? chosen.value : null,
    lines: items,
    rawText,
  };
}

// -------------------------------------------------------------- matching --

function levenshtein(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return rows[a.length][b.length];
}

export function nameSimilarity(a, b) {
  const ta = normalizeMatchText(a).split(' ').filter(Boolean);
  const tb = normalizeMatchText(b).split(' ').filter(Boolean);
  if (!ta.length || !tb.length) return 0;
  const setB = new Set(tb);
  const common = ta.filter((t) => setB.has(t)).length;
  const dice = (2 * common) / (ta.length + tb.length);
  const sa = [...ta].sort().join(' ');
  const sb = [...tb].sort().join(' ');
  const chars = 1 - levenshtein(sa, sb) / Math.max(sa.length, sb.length, 1);
  return roundMoney((0.65 * dice + 0.35 * Math.max(0, chars)) * 100) / 100;
}

/** OCR confuses O/0 and I/1 inside codes; fold both sides the same way. */
export function foldCode(code) {
  return String(code || '').trim().toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/_/g, '-');
}

/**
 * Match one parsed line against the catalogue: exact code, folded code,
 * barcode, then Arabic/French name similarity. A printed code that matches
 * nothing keeps the line unknown unless the name is unmistakable, because a
 * supplier code we do not know usually means a product we do not carry.
 */
export function matchInvoiceLine(line, products = []) {
  const active = (products || []).filter((p) => p && p.code);
  if (line.barcode) {
    const byBarcode = active.find((p) => String(p.barcode || '') === line.barcode);
    if (byBarcode) return { product: byBarcode, score: 1, via: 'barcode' };
  }
  if (line.code) {
    const exact = active.find((p) => String(p.code).trim().toUpperCase() === line.code.trim().toUpperCase());
    if (exact) return { product: exact, score: 1, via: 'code' };
    const folded = active.filter((p) => foldCode(p.code) === foldCode(line.code));
    if (folded.length === 1) return { product: folded[0], score: 0.95, via: 'code-folded' };
  }
  let best = null;
  for (const product of active) {
    const score = Math.max(
      nameSimilarity(line.description, product.nameAr || ''),
      nameSimilarity(line.description, product.nameFr || product.name || ''),
    );
    if (!best || score > best.score) best = { product, score, via: 'name' };
  }
  const threshold = line.code ? 0.85 : 0.62;
  if (best && best.score >= threshold) return best;
  return { product: null, score: best ? best.score : 0, via: null, suggestion: best?.product || null };
}

export function matchInvoiceLines(lines = [], products = []) {
  return (lines || []).map((line) => {
    const match = matchInvoiceLine(line, products);
    return {
      ...line,
      productCode: match.product ? match.product.code : '',
      matchScore: match.score,
      matchVia: match.via,
      suggestionCode: match.suggestion ? match.suggestion.code : '',
    };
  });
}

/** Lines total versus the total printed on the paper. */
export function ocrTotalComparison(lines = [], readTotal = null) {
  const linesTotal = roundMoney((lines || [])
    .reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.price) || 0), 0));
  if (readTotal === null || readTotal === undefined || !(Number(readTotal) > 0)) {
    return { linesTotal, readTotal: null, difference: null, matches: null };
  }
  const difference = roundMoney(linesTotal - Number(readTotal));
  return { linesTotal, readTotal: Number(readTotal), difference, matches: Math.abs(difference) <= 1 };
}

// ------------------------------------------------------- price comparison --

/**
 * New purchase price from the scan versus what the program already knows:
 * the product's last purchase price and its approved sale price. Returns
 * null for an unmatched line. The approved sale price is never changed
 * here — a loss or a weak margin only produces a warning, because the
 * sale price stays a management decision.
 */
export function compareLinePrice(line, product) {
  if (!product) return null;
  const newPrice = roundMoney(Number(line.price) || 0);
  const oldPrice = roundMoney(purchasePriceOf(product));
  const salePrice = roundMoney(approvedPriceOf(product));
  const difference = roundMoney(newPrice - oldPrice);
  const percent = oldPrice > 0 ? roundMoney((difference / oldPrice) * 100) : null;
  const direction = oldPrice <= 0 ? 'new' : difference > 0.005 ? 'up' : difference < -0.005 ? 'down' : 'same';
  const margin = salePrice > 0 ? roundMoney(salePrice - newPrice) : null;
  const marginPercent = salePrice > 0 ? roundMoney(((salePrice - newPrice) / salePrice) * 100) : null;
  return {
    code: product.code,
    oldPrice, newPrice, salePrice, difference, percent, direction,
    alert: percent !== null && Math.abs(percent) > PRICE_CHANGE_ALERT_PERCENT,
    margin, marginPercent,
    marginWarning: salePrice > 0 && newPrice >= salePrice ? 'loss'
      : marginPercent !== null && marginPercent < WEAK_MARGIN_PERCENT ? 'weak' : null,
  };
}

/** Review header summary: how many products rose, fell, or stayed. */
export function priceComparisonSummary(lines = [], products = []) {
  const rows = (lines || []).map((line) => ({
    line,
    comparison: compareLinePrice(line, products.find((p) => p.code === line.productCode)),
  }));
  const known = rows.filter((r) => r.comparison);
  return {
    rows,
    up: known.filter((r) => r.comparison.direction === 'up').length,
    down: known.filter((r) => r.comparison.direction === 'down').length,
    same: known.filter((r) => r.comparison.direction === 'same').length,
    fresh: known.filter((r) => r.comparison.direction === 'new').length,
    alerts: known.filter((r) => r.comparison.alert).length,
    marginWarnings: known.filter((r) => r.comparison.marginWarning).map((r) => r.comparison),
  };
}

/**
 * Apply the confirmed purchase prices to the catalogue, appending to the
 * existing price history (kind 'purchase'; older entries without a kind
 * are approved sale prices and are left exactly as they were). The
 * approved sale price is untouched. A product appearing twice takes its
 * last line's price.
 */
export function applyPurchasePrices({ products = [], history = [], lines = [], invoiceNumber = '', actor = null, now, makeId } = {}) {
  const at = now || new Date().toISOString();
  const latest = new Map();
  for (const line of lines) {
    if (line.productCode && Number(line.price) > 0) latest.set(line.productCode, roundMoney(Number(line.price)));
  }
  const entries = [];
  const nextProducts = products.map((product) => {
    if (!latest.has(product.code)) return product;
    const newPrice = latest.get(product.code);
    const previousPrice = roundMoney(purchasePriceOf(product));
    if (previousPrice === newPrice) return product;
    if (previousPrice > 0) {
      entries.push({
        id: makeId ? makeId('price-') : newId('price-'),
        kind: 'purchase',
        productId: product.id,
        code: product.code,
        previousPrice,
        newPrice,
        reason: `invoice-ocr:${invoiceNumber}`,
        invoiceNumber,
        actorId: actor?.id || null,
        actorUsername: actor?.username || null,
        at,
      });
    }
    return normalizeProduct({ ...product, purchasePrice: newPrice, lastPrice: newPrice, purchasePriceUpdatedAt: at });
  });
  return { products: nextProducts, history: [...entries, ...history], entries };
}

/**
 * The review gate. Confirmation stays impossible while a line has no
 * catalogue product, a quantity/price is invalid, or the ordinary purchase
 * validation complains (duplicate number included).
 */
export function validateOcrReview({ form, lines = [], products = [], invoices = [], today }) {
  const errors = [];
  if (!lines.length) errors.push('missing-lines');
  lines.forEach((line, index) => {
    const product = products.find((p) => p.code === line.productCode);
    if (!product) errors.push(`line-unknown:${index}`);
    if (!(Number(line.quantity) > 0)) errors.push(`line-invalid-quantity:${index}`);
    if (!(Number(line.price) > 0)) errors.push(`line-invalid-price:${index}`);
    if (line.expiry && !isValidDateString(line.expiry)) errors.push(`line-invalid-expiry:${index}`);
  });
  const purchaseLines = lines.map((l) => ({
    code: l.productCode || '', quantity: l.quantity, price: l.price, expiry: l.expiry || '',
  }));
  for (const error of validatePurchaseInvoice({ form, lines: purchaseLines, invoices, today })) {
    if (!errors.includes(error)) errors.push(error);
  }
  if (Number(form?.paidAmount) < 0) errors.push('invalid-payment');
  return errors;
}

/**
 * Build everything confirmation writes, or nothing. mode 'draft' saves a
 * normal Brouillon that still goes through Contrôler then Réceptionner in
 * the invoices screen. mode 'receive' is the explicit shortcut the review
 * screen offers: the human review that just happened is recorded as the
 * control step (who, when, what the scan said), then the invoice is
 * received with the same lots manual receiving creates, one documented
 * ENTREE_ACHAT movement, the optional supplier payment, and the scan.
 * Already-expired lots refuse receiving, exactly like the manual screen.
 */
export function buildOcrPurchase({
  form, lines = [], products = [], invoices = [], suppliers = [],
  mode = 'draft', scan = null, readTotal = null, supplierHint = '', priceHistory = [],
  actor = null, today, now, makeId,
} = {}) {
  const errors = validateOcrReview({ form, lines, products, invoices, today });
  if (errors.length) return { ok: false, errors };
  const at = now || new Date().toISOString();
  let counter = 0;
  const nextId = (prefix = '') => (makeId ? makeId(prefix, counter++) : newId(prefix));
  const totals = purchaseInvoiceTotals({
    lines, discount: Number(form.discount) || 0, taxRate: Number(form.taxRate) || 0,
  });
  const paid = roundMoney(Number(form.paidAmount) || 0);
  if (paid > totals.total + 0.005) return { ok: false, errors: ['payment-over-total'] };
  if (mode === 'receive' && today && lines.some((l) => l.expiry && l.expiry < today)) {
    return { ok: false, errors: ['lot-already-expired'] };
  }
  const invoiceId = nextId();
  const found = lines.map((line) => {
    const product = products.find((p) => p.code === line.productCode);
    return {
      id: nextId(),
      code: product.code,
      quantity: Number(line.quantity),
      price: Number(line.price),
      lot: line.lot || '',
      expiry: line.expiry || '',
      product,
      ocr: {
        description: line.description || '',
        readCode: line.code || '',
        readAmount: line.amount ?? null,
        confidence: line.confidence ?? null,
        matchVia: line.matchVia || 'manual',
        flags: line.flags || [],
      },
    };
  });
  const comparison = ocrTotalComparison(lines, readTotal);
  const invoice = {
    id: invoiceId,
    number: String(form.number).trim(),
    date: form.date,
    supplierId: form.supplierId,
    notes: form.notes || '',
    discount: Number(form.discount) || 0,
    taxRate: Number(form.taxRate) || 0,
    subtotal: totals.subtotal,
    taxAmount: totals.tax,
    lines: found,
    total: totals.total,
    status: mode === 'receive' ? 'Réceptionnée' : 'Brouillon',
    createdAt: at,
    source: 'invoice-ocr',
    ocr: {
      supplierHint,
      readTotal: comparison.readTotal,
      linesTotal: comparison.linesTotal,
      totalDifference: comparison.difference,
      reviewedAt: at,
      reviewedBy: actor?.username || null,
      scanId: scan ? `${invoiceId}-scan` : null,
      scanSha256: scan?.sha256 || null,
    },
  };
  let lots = [];
  let movement = null;
  if (mode === 'receive') {
    invoice.controlledAt = at;
    invoice.controlledBy = actor?.username || null;
    invoice.controlNote = 'ocr-review';
    invoice.receivedAt = at;
    const supplierName = suppliers.find((s) => String(s.id) === String(form.supplierId))?.name || '—';
    lots = found.map((l, i) => ({
      id: `${invoiceId}-${i}`,
      invoiceId,
      invoiceNumber: invoice.number,
      supplier: supplierName,
      code: l.product.code,
      name: l.product.name,
      nameAr: l.product.nameAr || '',
      nameFr: l.product.nameFr || l.product.name,
      quantity: Number(l.quantity),
      remaining: Number(l.quantity),
      unit: l.product.unit || 'Carton',
      unitPrice: Number(l.price),
      lot: l.lot || 'Non renseigné',
      expiry: l.expiry || '',
      receivedAt: at,
    }));
    movement = {
      id: nextId('move-'),
      type: 'ENTREE_ACHAT',
      code: 'MULTI',
      name: `Réception facture ${invoice.number}`,
      quantity: roundMoney(lots.reduce((s, l) => s + l.quantity, 0)),
      document: invoice.number,
      date: form.date,
      policy: 'RECEPTION',
      allocations: lots.map((l) => ({
        lotId: l.id, lot: l.lot, code: l.code, quantity: l.quantity, expiry: l.expiry,
      })),
      invoiceId,
      source: 'invoice-ocr',
      createdAt: at,
      createdBy: actor?.username || null,
    };
  }
  const payment = paid > 0 ? {
    id: nextId('supplier-payment-'),
    supplierId: form.supplierId,
    invoiceId,
    amount: paid,
    date: form.date,
    method: 'Espèces',
    reference: form.paymentReference || invoice.number,
    createdAt: at,
    createdBy: actor?.username || null,
  } : null;
  const image = scan ? {
    id: `${invoiceId}-scan`,
    invoiceId,
    invoiceNumber: invoice.number,
    dataUrl: scan.dataUrl,
    sha256: scan.sha256,
    originalSha256: scan.originalSha256 || null,
    originalName: scan.originalName || '',
    sourceKind: scan.sourceKind || 'image',
    mime: 'image/jpeg',
    width: scan.width,
    height: scan.height,
    bytes: scan.bytes,
    createdAt: at,
    createdBy: actor?.username || null,
  } : null;
  // A draft is not a confirmed purchase yet, so it changes no price.
  // Receiving updates each product's last purchase price and appends to
  // the price history; the approved sale price is never touched.
  const summary = priceComparisonSummary(lines, products);
  const priced = mode === 'receive'
    ? applyPurchasePrices({ products, history: priceHistory, lines, invoiceNumber: invoice.number, actor, now: at, makeId: makeId ? (prefix) => nextId(prefix) : undefined })
    : { products, history: priceHistory, entries: [] };
  return {
    ok: true, errors: [], invoice, lots, movement, payment, image, totals, comparison,
    products: priced.products, priceHistory: priced.history, priceChanges: priced.entries,
    marginWarnings: summary.marginWarnings,
  };
}
