// Shared printing helpers for delivery notes, invoices and route sheets.
// Every value that comes from user data is escaped before it is written into the print window.
import JsBarcode from 'jsbarcode';
import { amountInWordsDZD } from './amountWords.js';

export const money = n => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' DA';
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Code 128 barcode as an SVG string. Scanners read it as plain text, so the value must be the document number.
export function barcodeSvg(value) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, String(value), { format: 'CODE128', displayValue: true, fontSize: 14, height: 56, margin: 4, width: 1.8 });
  } catch {
    return '<span>' + esc(value) + '</span>';
  }
  return svg.outerHTML;
}

// Document numbers used as barcodes. The same rule is used for printing and for scanning back.
export const blNumber = order => order.deliveryNote || 'BL-' + order.number;
export const invoiceNumberFor = order => 'FAC-' + order.number;

const baseStyle = `
  body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#1f2f22;margin:0;padding:28px}
  .page{page-break-after:always;min-height:95vh}
  .page:last-child{page-break-after:auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #218c1d;padding-bottom:14px}
  h1{font-size:22px;color:#273884;margin:0}
  h2{color:#218c1d;margin:0}
  small{color:#66756b}
  .meta{margin:20px 0;line-height:1.8;font-size:13px}
  table{width:100%;border-collapse:collapse;margin-top:18px}
  th,td{border:1px solid #d3e0cd;padding:8px;text-align:left;font-size:12px}
  th{background:#faf8ec}
  .total{text-align:right;font-size:17px;font-weight:bold;margin-top:18px;color:#24412c}
  .words{font-size:12px;margin-top:12px;color:#4d6150}
  .sign{display:flex;justify-content:space-between;margin-top:60px;font-size:12px}
  .bc{margin-top:18px;text-align:right}
  @media print{body{padding:0}}
`;

function pageShell(body) {
  return '<section class="page">' + body + '</section>';
}

// Tax identity lines for a professional customer (RC, NIF, NIS, AI). Consumers only show their name.
function identityLines(customer) {
  if (!customer) return '';
  if (!customer.pro) return '<b>Type :</b> consommateur final<br>';
  const parts = [
    customer.rc && 'RC ' + customer.rc,
    customer.nif && 'NIF ' + customer.nif,
    customer.nis && 'NIS ' + customer.nis,
    customer.ai && 'AI ' + customer.ai
  ].filter(Boolean);
  return '<b>Identifiants :</b> ' + esc(parts.join(' · ') || 'à compléter') + '<br>';
}

export function deliveryNoteBody(order, customer) {
  const number = blNumber(order);
  const rows = (order.lines || []).map(l =>
    '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.name) + '</td><td>' + esc(l.quantity) + '</td></tr>').join('');
  return pageShell(`
    <header><div><h2>SOUMMAM</h2><small>Bon de livraison</small></div><div><h1>BON DE LIVRAISON</h1><b>${esc(number)}</b></div></header>
    <div class="meta"><b>Client :</b> ${esc(customer?.name || '—')}<br><b>Adresse :</b> ${esc(customer?.address || '—')}<br><b>Téléphone :</b> ${esc(customer?.phone || '—')}<br><b>Commande :</b> ${esc(order.number)} · <b>Date :</b> ${esc(order.date)}</div>
    <table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="bc">${barcodeSvg(number)}</div>
    <div class="sign"><span>Signature du livreur</span><span>Signature du client</span></div>`);
}

export function invoiceBody(invoice, customer) {
  const rows = (invoice.lines || []).map(l =>
    '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.name) + '</td><td>' + esc(l.quantity) + '</td><td>' + money(l.price) + '</td><td>' + money(Number(l.quantity) * Number(l.price)) + '</td></tr>').join('');
  let words = '';
  try {
    words = amountInWordsDZD(invoice.total);
  } catch {
    words = '';
  }
  return pageShell(`
    <header><div><h2>SOUMMAM</h2><small>Document commercial</small></div><div><h1>FACTURE</h1><b>${esc(invoice.number)}</b></div></header>
    <div class="meta"><b>Client :</b> ${esc(customer?.name || '—')}<br>${identityLines(customer)}<b>Adresse :</b> ${esc(customer?.address || '—')}<br><b>Téléphone :</b> ${esc(customer?.phone || '—')}<br><b>Date :</b> ${esc(invoice.date)}</div>
    <table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th><th>Prix unitaire HT</th><th>Total HT</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="total">Total TTC : ${money(invoice.total)}</div>
    ${words ? '<div class="words">' + esc(words) + '</div>' : ''}
    <div class="bc">${barcodeSvg(invoice.number)}</div>
    <div class="sign"><span>Signature client</span><span>Cachet et signature</span></div>`);
}

// Opens one print window containing all pages and starts printing once it has loaded.
// Returns false when the browser blocked the window.
export function printPages(pages, title = 'Soummam Gestion') {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write('<html><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + baseStyle + '</style></head><body>' + pages.join('') + '<script>window.onload=()=>window.print()</script></body></html>');
  w.document.close();
  return true;
}
