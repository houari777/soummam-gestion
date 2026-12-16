import { escapeHtml } from './phase1.js';
import { formatMoney } from './phase5.js';
import { codeLabel } from './i18n.js';
const money = (v, language) => language === 'fr' ? formatMoney(v) : formatMoney(v).replace(/ DA$/, ' دج');

const L = {
  ar: { dir: 'rtl', route: 'ورقة الجولة', order: 'الترتيب', command: 'الطلبية', client: 'الزبون', address: 'العنوان', status: 'الحالة', commercial: 'وثيقة تجارية', seller: 'البائع', phone: 'الهاتف', date: 'التاريخ', code: 'الرمز', designation: 'التسمية', quantity: 'الكمية', unitPrice: 'سعر الوحدة', total: 'الإجمالي', cancelled: 'وثيقة ملغاة', clientSign: 'توقيع الزبون', stamp: 'الختم والتوقيع', credit: 'إشعار دائن', invoice: 'الفاتورة', reason: 'السبب', returnedQty: 'الكمية المرتجعة', amount: 'المبلغ', creditOnInvoice: 'إشعار على الفاتورة', refund: 'يُعاد إلى الزبون', totalCredit: 'إجمالي الإشعار', ht: 'الإجمالي دون رسوم', vat: 'الرسم على القيمة المضافة', stampDuty: 'حق الطابع', ttc: 'الإجمالي بكل الرسوم' },
  fr: { dir: 'ltr', route: 'Feuille de tournée', order: 'Ordre', command: 'Commande', client: 'Client', address: 'Adresse', status: 'Statut', commercial: 'Document commercial', seller: 'Vendeur', phone: 'Téléphone', date: 'Date', code: 'Code', designation: 'Désignation', quantity: 'Quantité', unitPrice: 'Prix unitaire', total: 'Total', cancelled: 'DOCUMENT ANNULÉ', clientSign: 'Signature client', stamp: 'Cachet et signature', credit: 'Avoir client', invoice: 'Facture', reason: 'Motif', returnedQty: 'Qté retournée', amount: 'Montant', creditOnInvoice: 'Avoir sur facture', refund: 'À rembourser au client', totalCredit: 'Total avoir', ht: 'Total HT', vat: 'TVA', stampDuty: 'Timbre', ttc: 'Total TTC' },
};
const labels = (language) => L[language === 'fr' ? 'fr' : 'ar'];
const page = (language, title, body) => {
  const t = labels(language);
  return `<!doctype html><html lang="${language === 'fr' ? 'fr' : 'ar'}" dir="${t.dir}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:Arial,sans-serif;color:#12242f;padding:32px}header{display:flex;justify-content:space-between;border-bottom:3px solid #07824b;padding-bottom:16px}h1{color:#0057a8}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{border:1px solid #cfe3d8;padding:10px;text-align:start}th{background:#e7f6ee}.total{text-align:end;font-size:18px;font-weight:bold;margin-top:22px;line-height:1.8}.sign{display:flex;justify-content:space-between;margin-top:70px}@media print{body{padding:0}}</style></head><body>${body}<script>window.onload=()=>window.print()</script></body></html>`;
};
const lineName = (line, language) => language === 'fr' ? (line.nameFr || line.name || line.nameAr || '') : (line.nameAr || line.name || line.nameFr || '');

export function buildRouteSheetHtml({ route, customer, driver, vehicle, language = 'ar' }) {
  const t = labels(language);
  const rows = (route.stops || []).map((s) => `<tr><td>${escapeHtml(s.sequence)}</td><td>${escapeHtml(s.orderNumber)}</td><td>${escapeHtml(customer?.(s.customerId)?.name || '')}</td><td>${escapeHtml(customer?.(s.customerId)?.address || '')}</td><td>${escapeHtml(codeLabel(s.status, language))}</td></tr>`).join('');
  return page(language, route.number, `<header><div><h2>SOUMMAM GESTION</h2></div><div><h1>${t.route}</h1><b>${escapeHtml(route.number)}</b></div></header><p>${escapeHtml(route.date)} · ${escapeHtml(driver?.name || '')} · ${escapeHtml(vehicle?.registration || '')}</p><table><thead><tr><th>${t.order}</th><th>${t.command}</th><th>${t.client}</th><th>${t.address}</th><th>${t.status}</th></tr></thead><tbody>${rows}</tbody></table>`);
}

export function buildSalesDocumentHtml({ kind, record, customer, language = 'ar', today }) {
  const t = labels(language);
  const title = kind === 'BL' ? (language === 'fr' ? 'BON DE LIVRAISON' : 'سند التسليم') : (language === 'fr' ? 'FACTURE' : 'فاتورة');
  const lines = record.lines || [];
  const rows = lines.map((l) => `<tr><td>${escapeHtml(l.code)}</td><td>${escapeHtml(lineName(l, language))}</td><td>${escapeHtml(l.quantity)}</td>${kind === 'BL' ? '' : `<td>${escapeHtml(money(l.price, language))}</td><td>${escapeHtml(money(Number(l.quantity) * Number(l.price), language))}</td>`}</tr>`).join('');
  const description = language === 'fr' ? record.descriptionFr : record.descriptionAr;
  const seller = kind !== 'BL' && record.tax?.configured ? `<p><b>${t.seller} :</b> ${escapeHtml(record.tax.seller?.name || '—')}${record.tax.seller?.address ? `<br>${escapeHtml(record.tax.seller.address)}` : ''}${record.tax.seller?.nif ? `<br>NIF : ${escapeHtml(record.tax.seller.nif)}` : ''}${record.tax.seller?.nis ? `<br>NIS : ${escapeHtml(record.tax.seller.nis)}` : ''}${record.tax.seller?.rc ? `<br>RC : ${escapeHtml(record.tax.seller.rc)}` : ''}${record.tax.seller?.ai ? `<br>AI : ${escapeHtml(record.tax.seller.ai)}` : ''}</p>` : '';
  const totals = kind === 'BL' ? '' : record.tax?.configured
    ? `<div class="total">${t.ht} : ${escapeHtml(money(record.tax.ht, language))}<br>${t.vat} (${escapeHtml(record.tax.tvaRate)}%) : ${escapeHtml(money(record.tax.tva, language))}${record.tax.timbre > 0 ? `<br>${t.stampDuty} (${escapeHtml(record.tax.timbreRate)}%) : ${escapeHtml(money(record.tax.timbre, language))}` : ''}<br>${t.ttc} : ${escapeHtml(money(record.total, language))}</div>`
    : `<div class="total">${t.total} : ${escapeHtml(money(record.total, language))}</div>`;
  return page(language, `${title} ${record.number || record.deliveryNote || ''}`, `<header><div><h2>SOUMMAM GESTION</h2><small>${t.commercial}</small></div><div><h1>${title}</h1><b>${escapeHtml(record.number || record.deliveryNote || '')}</b></div></header>${seller}${record.cancelledAt ? `<p style="color:#b42318;font-weight:bold">${t.cancelled} — ${escapeHtml(record.cancellationReason || '')}</p>` : ''}${description ? `<p><b>${escapeHtml(description)}</b></p>` : ''}<p><b>${t.client} :</b> ${escapeHtml(customer?.name || '—')}<br><b>${t.phone} :</b> ${escapeHtml(customer?.phone || '—')}<br><b>${t.address} :</b> ${escapeHtml(customer?.address || '—')}<br><b>${t.date} :</b> ${escapeHtml(record.date || today || '')}</p><table><thead><tr><th>${t.code}</th><th>${t.designation}</th><th>${t.quantity}</th>${kind === 'BL' ? '' : `<th>${t.unitPrice}</th><th>${t.total}</th>`}</tr></thead><tbody>${rows}</tbody></table>${totals}<div class="sign"><span>${t.clientSign}</span><span>${t.stamp}</span></div>`);
}

export function buildCreditNoteHtml({ credit, returned, customer, language = 'ar' }) {
  const t = labels(language);
  const rows = (returned?.lines || []).map((l) => `<tr><td>${escapeHtml(l.code)}</td><td>${escapeHtml(lineName(l, language))}</td><td>${escapeHtml(l.quantity)}</td><td>${escapeHtml(money(l.unitPrice, language))}</td><td>${escapeHtml(money(l.quantity * l.unitPrice, language))}</td></tr>`).join('');
  const totals = credit.refundDue > 0
    ? `<div class="total">${t.creditOnInvoice} : ${escapeHtml(money(credit.total, language))}<br>${t.refund} : ${escapeHtml(money(credit.refundDue, language))}</div>`
    : `<div class="total">${t.totalCredit} : ${escapeHtml(money(credit.total, language))}</div>`;
  return page(language, credit.number, `<header><div><h2>SOUMMAM GESTION</h2><small>${t.credit}</small></div><div><h1>${language === 'fr' ? 'AVOIR' : 'إشعار دائن'}</h1><b>${escapeHtml(credit.number)}</b></div></header><p><b>${t.client} :</b> ${escapeHtml(customer?.name || '—')}<br><b>${t.invoice} :</b> ${escapeHtml(credit.invoiceNumber)}<br><b>${t.date} :</b> ${escapeHtml(credit.date)}<br><b>${t.reason} :</b> ${escapeHtml(codeLabel(credit.reason, language))}</p><table><thead><tr><th>${t.code}</th><th>${t.designation}</th><th>${t.returnedQty}</th><th>${t.unitPrice}</th><th>${t.amount}</th></tr></thead><tbody>${rows}</tbody></table>${totals}<div class="sign"><span>${t.clientSign}</span><span>${t.stamp}</span></div>`);
}

const TL = {
  ar: { title: 'وصل تحميل البائع', seller: 'البائع المرافق', vehicle: 'المركبة', date: 'التاريخ', code: 'الرمز', designation: 'السلعة', loaded: 'المحمّل', unitPrice: 'سعر الوحدة', value: 'القيمة', sold: 'المباع', remaining: 'المتبقي', totalValue: 'القيمة الإجمالية للتحميل', soldValue: 'قيمة المباع', returnedValue: 'قيمة المتبقي المرتجع', cash: 'المحصّل نقدًا', debts: 'الديون على الزبائن', shortage: 'النقص الموثق', note: 'يملأ البائع خانتي «المباع» و«المتبقي» لكل سلعة أثناء الجولة، ويعيد الوصل مع السلعة المتبقية والنقد في نهاية الجولة.', receiverSign: 'توقيع البائع المستلم', storeSign: 'توقيع المسؤول عن التحميل', cancelled: 'وصل ملغى' },
  fr: { title: 'BON DE CHARGEMENT VENDEUR', seller: 'Vendeur accompagnant', vehicle: 'Véhicule', date: 'Date', code: 'Code', designation: 'Article', loaded: 'Chargé', unitPrice: 'Prix unitaire', value: 'Valeur', sold: 'Vendu', remaining: 'Restant', totalValue: 'Valeur totale du chargement', soldValue: 'Valeur vendue', returnedValue: 'Valeur du retour', cash: 'Espèces encaissées', debts: 'Dettes clients', shortage: 'Manquant documenté', note: 'Le vendeur remplit les colonnes « Vendu » et « Restant » pour chaque article pendant la tournée, puis rapporte le bon avec la marchandise restante et les espèces en fin de tournée.', receiverSign: 'Signature du vendeur', storeSign: 'Signature du responsable du chargement', cancelled: 'BON ANNULÉ' },
};

/**
 * Loading voucher handed to the seller riding with the truck: every loaded
 * product at its approved price, with blank sold/remaining columns to fill
 * in on paper during the tour. Once settled, the same document prints the
 * recorded sold/remaining quantities and the money summary.
 */
export function buildTruckLoadHtml({ load, language = 'ar' }) {
  const t = TL[language === 'fr' ? 'fr' : 'ar'];
  const settled = Boolean(load.settlement);
  const rows = (load.lines || []).map((l) => `<tr><td>${escapeHtml(l.code)}</td><td>${escapeHtml(lineName(l, language))}${l.unit ? ` <small>(${escapeHtml(l.unit)})</small>` : ''}</td><td><b>${escapeHtml(l.quantity)}</b></td><td>${escapeHtml(money(l.price, language))}</td><td>${escapeHtml(money(Number(l.quantity) * Number(l.price), language))}</td><td class="fill">${settled ? escapeHtml(l.soldQuantity ?? '') : ''}</td><td class="fill">${settled ? escapeHtml(l.returnedQuantity ?? '') : ''}</td></tr>`).join('');
  const summary = settled
    ? `<div class="total">${t.soldValue} : ${escapeHtml(money(load.settlement.soldValue, language))}<br>${t.returnedValue} : ${escapeHtml(money(load.settlement.returnedValue, language))}<br>${t.cash} : ${escapeHtml(money(load.settlement.cashCollected, language))}<br>${t.debts} : ${escapeHtml(money(load.settlement.debtTotal, language))}${load.settlement.shortage > 0 ? `<br>${t.shortage} : ${escapeHtml(money(load.settlement.shortage, language))} — ${escapeHtml(load.settlement.shortageReason || '')}` : ''}</div>`
    : `<div class="total">${t.totalValue} : ${escapeHtml(money(load.total, language))}</div>`;
  const body = `<header><div><h2>SOUMMAM GESTION</h2></div><div><h1>${t.title}</h1><b>${escapeHtml(load.number)}</b></div></header>`
    + (load.cancelledAt ? `<p style="color:#b42318;font-weight:bold">${t.cancelled} — ${escapeHtml(load.cancellationReason || '')}</p>` : '')
    + `<p><b>${t.seller} :</b> ${escapeHtml(load.driverName || '—')}${load.driverPhone ? ` · ${escapeHtml(load.driverPhone)}` : ''}<br><b>${t.vehicle} :</b> ${escapeHtml(load.vehicleLabel || '—')}<br><b>${t.date} :</b> ${escapeHtml(load.date || '')}</p>`
    + `<table><thead><tr><th>${t.code}</th><th>${t.designation}</th><th>${t.loaded}</th><th>${t.unitPrice}</th><th>${t.value}</th><th>${t.sold}</th><th>${t.remaining}</th></tr></thead><tbody>${rows}</tbody></table>`
    + summary
    + (settled ? '' : `<p style="margin-top:18px">${t.note}</p>`)
    + `<div class="sign"><span>${t.receiverSign}</span><span>${t.storeSign}</span></div>`
    + '<style>td.fill{min-width:90px;height:34px}</style>';
  return page(language, `${t.title} ${load.number}`, body);
}
