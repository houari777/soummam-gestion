// Shared printing helpers for delivery notes, invoices and route sheets.
// Every value that comes from user data is escaped before it is written into the print window.
import JsBarcode from 'jsbarcode';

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
  body{font-family:Arial,sans-serif;color:#202b24;margin:0;padding:28px}
  .page{page-break-after:always;min-height:95vh}
  .page:last-child{page-break-after:auto}
  header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #315a40;padding-bottom:14px}
  h1{font-size:22px;color:#315a40;margin:0}
  small{color:#66756b}
  .meta{margin:20px 0;line-height:1.8;font-size:13px}
  table{width:100%;border-collapse:collapse;margin-top:18px}
  th,td{border:1px solid #d6dfd6;padding:8px;text-align:left;font-size:12px}
  th{background:#edf3eb}
  .total{text-align:right;font-size:17px;font-weight:bold;margin-top:18px}
  .sign{display:flex;justify-content:space-between;margin-top:60px;font-size:12px}
  .bc{margin-top:18px;text-align:right}
  @media print{body{padding:0}}
`;

function pageShell(title, body) {
  return '<section class="page">' + body + '</section>';
}

export function deliveryNoteBody(order, customer) {
  const number = blNumber(order);
  const rows = (order.lines || []).map(l =>
    '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.name) + '</td><td>' + esc(l.quantity) + '</td></tr>').join('');
  return pageShell('BL', `
    <header><div><h2>SOUMMAM GESTION</h2><small>Bon de livraison</small></div><div><h1>BON DE LIVRAISON</h1><b>${esc(number)}</b></div></header>
    <div class="meta"><b>Client :</b> ${esc(customer?.name || '—')}<br><b>Adresse :</b> ${esc(customer?.address || '—')}<br><b>Téléphone :</b> ${esc(customer?.phone || '—')}<br><b>Commande :</b> ${esc(order.number)} · <b>Date :</b> ${esc(order.date)}</div>
    <table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="bc">${barcodeSvg(number)}</div>
    <div class="sign"><span>Signature du livreur</span><span>Signature du client</span></div>`);
}

export function invoiceBody(invoice, customer) {
  const rows = (invoice.lines || []).map(l =>
    '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.name) + '</td><td>' + esc(l.quantity) + '</td><td>' + money(l.price) + '</td><td>' + money(Number(l.quantity) * Number(l.price)) + '</td></tr>').join('');
  return pageShell('FACTURE', `
    <header><div><h2>SOUMMAM GESTION</h2><small>Document commercial</small></div><div><h1>FACTURE</h1><b>${esc(invoice.number)}</b></div></header>
    <div class="meta"><b>Client :</b> ${esc(customer?.name || '—')}<br><b>Adresse :</b> ${esc(customer?.address || '—')}<br><b>Téléphone :</b> ${esc(customer?.phone || '—')}<br><b>Date :</b> ${esc(invoice.date)}</div>
    <table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th><th>Prix unitaire</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="total">Total TTC : ${money(invoice.total)}</div>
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
