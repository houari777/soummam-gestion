const DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeOrderText(value) {
  return String(value || '')
    .replace(/[٠-٩]/g, digit => String(DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit)))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064b-\u065f\u0640]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function parseQuantityLine(raw) {
  const line = String(raw || '').replace(/[٠-٩]/g, digit => String(DIGITS.indexOf(digit))).replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit))).trim().replace(/^[\s•*\-–]+/, '');
  const leading = line.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×|\*)?\s+(.+)$/i);
  if (leading) return { quantity: Number(leading[1].replace(',', '.')), description: leading[2].trim() };
  const trailing = line.match(/^(.+?)\s*(?:x|×|\*)\s*(\d+(?:[.,]\d+)?)$/i);
  if (trailing) return { quantity: Number(trailing[2].replace(',', '.')), description: trailing[1].trim() };
  const separated = line.match(/^(.+?)\s*[:=]\s*(\d+(?:[.,]\d+)?)$/i);
  if (separated) return { quantity: Number(separated[2].replace(',', '.')), description: separated[1].trim() };
  return null;
}

const COURTESY = new Set([
  'bonjour','salut','salam','salam alaykoum','assalam alaykoum',
  'السلام عليكم','وعليكم السلام','شكرا','شكرا جزيلا','merci','merci beaucoup'
].map(normalizeOrderText));

function matchCatalogueProduct(description, catalogue) {
  const query = normalizeOrderText(description);
  if (!query) return { product: null, reason: 'empty' };
  const ranked = [];
  for (const product of catalogue) {
    const code = normalizeOrderText(product.code);
    const barcode = normalizeOrderText(product.barcode);
    const name = normalizeOrderText(product.name);
    const full = normalizeOrderText([product.name, product.format, product.pack].filter(Boolean).join(' '));
    let score = 0;
    if (query === code || (barcode && query === barcode)) score = 1200;
    else if (query === name || query === full) score = 1000 + query.length;
    else if (name.length >= 3 && query.includes(name)) score = 700 + name.length;
    else if (full.length >= 3 && query.includes(full)) score = 650 + full.length;
    else if (query.length >= 3 && name.includes(query)) score = 300 + query.length;
    else if (query.length >= 3 && full.includes(query)) score = 250 + query.length;
    if (score) ranked.push({ product, score });
  }
  ranked.sort((a,b) => b.score-a.score || a.product.code.localeCompare(b.product.code));
  if (!ranked.length) return { product: null, reason: 'unknown' };
  if (ranked.length > 1 && ranked[0].score === ranked[1].score) return { product: null, reason: 'ambiguous' };
  return { product: ranked[0].product, reason: null };
}

export function parseIncomingOrder(text, catalogue) {
  const products = Array.isArray(catalogue) ? catalogue : [];
  const sourceLines = String(text || '').split(/[\n\r,;،]+/).map(line => line.trim()).filter(Boolean);
  const lines = [];
  const unknownLines = [];
  for (const raw of sourceLines) {
    const normalized = normalizeOrderText(raw);
    if (COURTESY.has(normalized)) continue;
    const parsed = parseQuantityLine(raw);
    if (!parsed || !Number.isFinite(parsed.quantity) || parsed.quantity <= 0) {
      unknownLines.push({ raw, reason: 'quantity' });
      continue;
    }
    const match = matchCatalogueProduct(parsed.description, products);
    if (!match.product) {
      unknownLines.push({ raw, reason: match.reason });
      continue;
    }
    const price = Number(match.product.salePrice);
    if (!Number.isFinite(price) || price <= 0) {
      unknownLines.push({ raw, reason: 'unpriced' });
      continue;
    }
    lines.push({
      code: match.product.code,
      name: match.product.name,
      quantity: parsed.quantity,
      price,
      unit: match.product.unit || 'Carton',
      sourceText: raw
    });
  }
  return {
    lines,
    unknownLines,
    total: lines.reduce((sum,line) => sum + line.quantity * line.price, 0),
    ready: lines.length > 0 && unknownLines.length === 0
  };
}
