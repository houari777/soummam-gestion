// Real report export without any external library.
//
// XLSX: a minimal but standards-shaped OOXML writer. An .xlsx file is a
// ZIP of XML parts; we write stored (uncompressed) ZIP entries with a
// correct CRC-32, central directory and UTF-8 flag, plus the workbook,
// relationships, styles and worksheet parts Excel/LibreOffice expect.
// Cells are typed: numbers stay numeric, everything else is inline text
// (never a formula), XML-escaped, stripped of characters XML forbids,
// and formula-injection neutralised when a text cell starts with a
// character a spreadsheet could interpret (= + - @ | %).
//
// PDF: buildReportHtml produces a fully escaped, script-free HTML
// document (title/sections/columns/rows, RTL aware). In the desktop app
// it is handed to the main process, which renders it in a hidden,
// JavaScript-disabled window and saves it via printToPDF after a save
// dialog (see electron/main.js, channel soummam:export-pdf). In a plain
// browser the same HTML is printed through a blank window instead.

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAX_REPORT_ROWS = 10000;
export const MAX_PDF_HTML_CHARS = 2000000;
const MAX_CELL_CHARS = 32767; // Excel hard limit per cell
const MAX_COLUMNS = 256;

// ---------------------------------------------------------------- text ---

// Characters XML 1.0 forbids outright (controls except tab/LF/CR).
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function cleanXmlText(value) {
  return String(value ?? '').replace(INVALID_XML_CHARS, '');
}

export function escapeXml(value) {
  return cleanXmlText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export const escapeHtml = escapeXml;

// A text cell must never be re-interpreted as a formula when the file is
// opened, copied or re-imported. Leading whitespace/control characters
// are a classic bypass, so they are checked too. The apostrophe prefix
// is the conventional neutraliser; it stays visible in the cell, which
// is preferable to silently altering the value any other way.
export function neutralizeFormula(text) {
  const value = cleanXmlText(text);
  if (/^[\s\u0000-\u001F]*[=+\-@|%]/.test(value)) return `'${value}`;
  return value;
}

export function sanitizeSheetName(name, fallback = 'Rapport') {
  let cleaned = cleanXmlText(name)
    .replace(/[\[\]:*?/\\]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .slice(0, 31)
    .trim();
  if (!cleaned) cleaned = fallback;
  // "History" is reserved by Excel.
  if (cleaned.toLowerCase() === 'history') cleaned = `${cleaned}-`;
  return cleaned;
}

// ----------------------------------------------------------------- ZIP ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();
// Fixed DOS timestamp (2024-01-01) keeps output deterministic.
const DOS_TIME = 0;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

// Stored (method 0) ZIP: no compression library needed, and report XML
// sizes here are small. Entry names are UTF-8 (flag bit 11).
export function buildZip(entries) {
  const prepared = entries.map(({ name, data }) => ({
    nameBytes: textEncoder.encode(name),
    data: typeof data === 'string' ? textEncoder.encode(data) : data,
  }));
  let total = 22;
  for (const entry of prepared) {
    if (entry.data.length > 0xffffffff) throw new Error('zip-entry-too-large');
    entry.crc = crc32(entry.data);
    total += 30 + entry.nameBytes.length + entry.data.length;
    total += 46 + entry.nameBytes.length;
  }
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  const central = [];
  for (const entry of prepared) {
    central.push({ entry, localOffset: offset });
    view.setUint32(offset, 0x04034b50, true); // local file header
    view.setUint16(offset + 4, 20, true); // version needed
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 names
    view.setUint16(offset + 8, 0, true); // stored
    view.setUint16(offset + 10, DOS_TIME, true);
    view.setUint16(offset + 12, DOS_DATE, true);
    view.setUint32(offset + 14, entry.crc, true);
    view.setUint32(offset + 18, entry.data.length, true);
    view.setUint32(offset + 22, entry.data.length, true);
    view.setUint16(offset + 26, entry.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // extra length
    out.set(entry.nameBytes, offset + 30);
    out.set(entry.data, offset + 30 + entry.nameBytes.length);
    offset += 30 + entry.nameBytes.length + entry.data.length;
  }
  const centralStart = offset;
  for (const { entry, localOffset } of central) {
    view.setUint32(offset, 0x02014b50, true); // central directory header
    view.setUint16(offset + 4, 20, true); // version made by
    view.setUint16(offset + 6, 20, true); // version needed
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, DOS_TIME, true);
    view.setUint16(offset + 14, DOS_DATE, true);
    view.setUint32(offset + 16, entry.crc, true);
    view.setUint32(offset + 20, entry.data.length, true);
    view.setUint32(offset + 24, entry.data.length, true);
    view.setUint16(offset + 28, entry.nameBytes.length, true);
    // extra/comment/disk/attributes stay zero
    view.setUint32(offset + 42, localOffset, true);
    out.set(entry.nameBytes, offset + 46);
    offset += 46 + entry.nameBytes.length;
  }
  view.setUint32(offset, 0x06054b50, true); // end of central directory
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, offset - centralStart, true);
  view.setUint32(offset + 16, centralStart, true);
  return out;
}

// ---------------------------------------------------------------- XLSX ---

function columnRef(index) {
  let ref = '';
  let n = index + 1;
  while (n > 0) {
    const remainder = (n - 1) % 26;
    ref = String.fromCharCode(65 + remainder) + ref;
    n = Math.floor((n - 1) / 26);
  }
  return ref;
}

function cellXml(value, ref, styleIndex) {
  const style = styleIndex ? ` s="${styleIndex}"` : '';
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return cellXml(String(value), ref, styleIndex);
    return `<c r="${ref}"${style}><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${ref}"${style} t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  const raw = value instanceof Date
    ? value.toISOString().slice(0, 10)
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const text = neutralizeFormula(raw).slice(0, MAX_CELL_CHARS);
  const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}"${style} t="inlineStr"><is><t${preserve}>${escapeXml(text)}</t></is></c>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><color rgb="FF0F766E"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor rgb="FF0F766E"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD7DEE6"/></left><right style="thin"><color rgb="FFD7DEE6"/></right><top style="thin"><color rgb="FFD7DEE6"/></top><bottom style="thin"><color rgb="FFD7DEE6"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml({ title, headers, rows, rtl }) {
  const columns = Math.min(
    MAX_COLUMNS,
    Math.max(headers.length, ...rows.map((row) => row.length), 1),
  );
  const titleRows = title ? 2 : 0; // title row + blank row
  const headerRow = titleRows + 1;
  const lastRow = headerRow + rows.length;
  const lastRef = `${columnRef(columns - 1)}${Math.max(lastRow, headerRow)}`;

  const widths = Array.from({ length: columns }, (_, col) => {
    let width = String(headers[col] ?? '').length + 2;
    for (const row of rows.slice(0, 200)) {
      width = Math.max(width, String(row[col] ?? '').length + 2);
    }
    return Math.min(42, Math.max(11, width));
  });
  const cols = widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join('');

  const rowXml = [];
  if (title) {
    rowXml.push(`<row r="1" ht="24" customHeight="1">${cellXml(title, 'A1', 2)}</row>`);
  }
  rowXml.push(
    `<row r="${headerRow}">${headers.slice(0, columns)
      .map((header, col) => cellXml(header, `${columnRef(col)}${headerRow}`, 1))
      .join('')}</row>`,
  );
  rows.forEach((row, index) => {
    const r = headerRow + 1 + index;
    const cells = row.slice(0, columns)
      .map((value, col) => cellXml(value, `${columnRef(col)}${r}`, 3))
      .join('');
    rowXml.push(`<row r="${r}">${cells}</row>`);
  });

  const merge = title && columns > 1
    ? `<mergeCells count="1"><mergeCell ref="A1:${columnRef(columns - 1)}1"/></mergeCells>`
    : '';
  const filter = rows.length && headers.length
    ? `<autoFilter ref="A${headerRow}:${lastRef}"/>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${rowXml.join('')}</sheetData>
${filter}${merge}
</worksheet>`;
}

/**
 * Build a real .xlsx workbook.
 * Either { sheets: [{ name, title, headers, rows, rtl }] } or the
 * single-sheet shorthand { sheetName, title, headers, rows, rtl }.
 * Returns a Uint8Array ready to save as application/vnd...sheet.
 */
export function buildXlsx(options = {}) {
  const inputSheets = Array.isArray(options.sheets) && options.sheets.length
    ? options.sheets
    : [{
      name: options.sheetName,
      title: options.title,
      headers: options.headers || [],
      rows: options.rows || [],
      rtl: options.rtl,
    }];
  const usedNames = new Set();
  const sheets = inputSheets.map((sheet, index) => {
    let name = sanitizeSheetName(sheet.name, `Rapport ${index + 1}`);
    if (usedNames.has(name.toLowerCase())) {
      const suffix = ` ${index + 1}`;
      name = `${name.slice(0, 31 - suffix.length)}${suffix}`;
    }
    usedNames.add(name.toLowerCase());
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    if (rows.length > MAX_REPORT_ROWS * 10) throw new Error('report-too-large');
    return {
      name,
      title: sheet.title || '',
      headers: Array.isArray(sheet.headers) ? sheet.headers : [],
      rows,
      rtl: Boolean(sheet.rtl),
    };
  });

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: sheetXml(sheet),
    })),
  ]);
}

// ----------------------------------------------------------------- CSV ---

export function buildCsv(rows = []) {
  const cell = (value) => {
    const text = typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : neutralizeFormula(value ?? '');
    return `"${cleanXmlText(text).replaceAll('"', '""')}"`;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}`;
}

// ---------------------------------------------------------- PDF report ---

/**
 * Script-free, fully escaped report document for printToPDF / printing.
 * { title, subtitle, generatedAt, footerNote, language ('ar'|'fr'),
 *   orientation, sections: [{ heading, headers, rows }] }
 * or single-table shorthand { headers, rows }.
 * Cell values are rendered as given: format money/dates before calling.
 */
export function buildReportHtml(options = {}) {
  const language = options.language === 'fr' ? 'fr' : 'ar';
  const rtl = options.dir ? options.dir === 'rtl' : language === 'ar';
  const sections = Array.isArray(options.sections) && options.sections.length
    ? options.sections
    : [{ heading: '', headers: options.headers || [], rows: options.rows || [] }];
  const totalRows = sections.reduce((sum, s) => sum + (s.rows?.length || 0), 0);
  if (totalRows > MAX_REPORT_ROWS) throw new Error('report-too-large');
  const maxColumns = Math.max(1, ...sections.map((s) => (s.headers || []).length));
  const landscape = options.orientation
    ? options.orientation === 'landscape'
    : maxColumns > 6;

  const cellHtml = (value, tag) => {
    const numeric = typeof value === 'number' && Number.isFinite(value);
    const text = value === null || value === undefined ? '' : String(value);
    return `<${tag}${numeric ? ' class="num"' : ''}>${escapeHtml(text)}</${tag}>`;
  };
  const sectionHtml = sections.map((section) => {
    const headers = section.headers || [];
    const rows = section.rows || [];
    const head = headers.length
      ? `<thead><tr>${headers.map((h) => cellHtml(h, 'th')).join('')}</tr></thead>`
      : '';
    const body = rows.length
      ? rows.map((row) => `<tr>${row.map((v) => cellHtml(v, 'td')).join('')}</tr>`).join('')
      : `<tr><td colspan="${Math.max(1, headers.length)}" class="empty">${language === 'ar' ? 'لا بيانات.' : 'Aucune donnée.'}</td></tr>`;
    return `${section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : ''}
<table>${head}<tbody>${body}</tbody></table>`;
  }).join('\n');

  const generatedLabel = language === 'ar' ? 'أُنشئ بتاريخ' : 'Généré le';
  return `<!doctype html>
<html lang="${language}" dir="${rtl ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><title>${escapeHtml(options.title || 'Rapport')}</title>
<style>
@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #17252b; margin: 0; font-size: 12px; }
header { border-bottom: 3px solid #0f766e; padding-bottom: 8px; margin-bottom: 14px; }
h1 { font-size: 20px; margin: 0 0 4px; color: #0b3b36; }
.subtitle { color: #47606a; margin: 0; }
.generated { color: #6b7f88; font-size: 11px; margin-top: 6px; }
h2 { font-size: 14px; color: #0f766e; margin: 18px 0 6px; }
table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
th { background: #0f766e; color: #fff; font-weight: 700; text-align: start; }
th, td { border: 1px solid #d7dee6; padding: 5px 7px; vertical-align: top; overflow-wrap: anywhere; }
tbody tr:nth-child(even) td { background: #f2f7f5; }
td.num, th.num { text-align: end; font-variant-numeric: tabular-nums; }
td.empty { text-align: center; color: #6b7f88; }
footer { margin-top: 16px; color: #6b7f88; font-size: 11px; border-top: 1px solid #d7dee6; padding-top: 8px; }
</style></head>
<body>
<header><h1>${escapeHtml(options.title || 'Rapport')}</h1>
${options.subtitle ? `<p class="subtitle">${escapeHtml(options.subtitle)}</p>` : ''}
${options.generatedAt ? `<p class="generated">${generatedLabel} ${escapeHtml(options.generatedAt)}</p>` : ''}
</header>
${sectionHtml}
${options.footerNote ? `<footer>${escapeHtml(options.footerNote)}</footer>` : ''}
</body></html>`;
}

// ------------------------------------------------------------ download ---

export function downloadBytes(fileName, bytes, mimeType) {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(fileName, text, mimeType = 'text/plain;charset=utf-8') {
  downloadBytes(fileName, text, mimeType);
}

/**
 * Save a report PDF. Desktop: main process shows the save dialog and
 * renders with printToPDF (JavaScript disabled in the print window);
 * it re-checks the signed-in session there. Browser: print fallback
 * through a blank window carrying the same escaped HTML.
 * Returns { ok, method: 'desktop-pdf'|'print-fallback', canceled?,
 * error?, fileName? } — callers audit the fallback path themselves;
 * the desktop path is audited in the main process on success.
 */
export async function savePdfReport({ html, fileName, reportKind, orientation } = {}) {
  if (typeof html !== 'string' || !html || html.length > MAX_PDF_HTML_CHARS) {
    return { ok: false, error: 'report-too-large' };
  }
  const desktop = globalThis.window?.soummamDesktop?.exportPdf;
  if (desktop?.save) {
    try {
      const result = await desktop.save({ html, fileName, reportKind, orientation });
      return { method: 'desktop-pdf', ...result };
    } catch (error) {
      return { ok: false, method: 'desktop-pdf', error: String(error?.message || error) };
    }
  }
  const printWindow = globalThis.window?.open('', '_blank');
  if (!printWindow) return { ok: false, method: 'print-fallback', error: 'popup-blocked' };
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
  return { ok: true, method: 'print-fallback' };
}
