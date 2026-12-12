import test from 'node:test';
import assert from 'node:assert/strict';
import {
  XLSX_MIME, buildCsv, buildReportHtml, buildXlsx, buildZip, crc32,
  escapeXml, neutralizeFormula, sanitizeSheetName,
} from '../src/lib/export.js';

// Independent ZIP reader for verification: walk the central directory,
// then each local header, and check CRCs with a table-free CRC so the
// writer is not merely checked against itself.
function crc32Slow(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50, 'starts with a local header');
  const eocd = bytes.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50, 'ends with EOCD');
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralStart = view.getUint32(eocd + 16, true);
  assert.equal(centralStart + centralSize, eocd, 'central directory is contiguous');
  const decoder = new TextDecoder();
  const entries = new Map();
  let offset = centralStart;
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(offset, true), 0x02014b50, 'central header signature');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const size = view.getUint32(offset + 20, true);
    assert.equal(view.getUint32(offset + 24, true), size, 'stored: sizes match');
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    assert.equal(method, 0, `${name} stored`);
    assert.ok(flags & 0x0800, `${name} UTF-8 flag`);
    // Cross-check the local header the central directory points at.
    assert.equal(view.getUint32(localOffset, true), 0x04034b50);
    assert.equal(view.getUint32(localOffset + 14, true), crc, `${name} CRC agrees`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    assert.equal(crc32Slow(data), crc, `${name} CRC matches content`);
    entries.set(name, decoder.decode(data));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(offset, eocd, 'walked exactly the central directory');
  return entries;
}

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('buildZip produces a readable archive', () => {
  const entries = readZip(buildZip([
    { name: 'a.txt', data: 'bonjour' },
    { name: 'dossier/حليب.txt', data: new TextEncoder().encode('lait') },
  ]));
  assert.deepEqual([...entries.keys()], ['a.txt', 'dossier/حليب.txt']);
  assert.equal(entries.get('a.txt'), 'bonjour');
});

test('xlsx workbook structure, typed cells, escaping and formula safety', () => {
  const bytes = buildXlsx({
    sheetName: 'Stock: [2026]/décembre*très-long-nom-de-feuille',
    title: 'Rapport <stock> & "lots"',
    headers: ['Code', 'Produit', 'Quantité', 'Valeur'],
    rows: [
      ['MILK1', 'Lait <1L> & crème', 120, 15600.5],
      ['=HYPERLINK("http://evil")', '@SUM(1+1)', -3, 0],
      ['  +213555000000', "l'apostrophe", null, ''],
      ['CTRL\u0001X', 'مسحوق حليب', true, 42],
    ],
    rtl: true,
  });
  assert.ok(bytes instanceof Uint8Array);
  assert.match(XLSX_MIME, /spreadsheetml\.sheet/);
  const parts = readZip(bytes);
  assert.deepEqual([...parts.keys()], [
    '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml',
  ]);
  assert.match(parts.get('[Content_Types].xml'), /worksheets\/sheet1\.xml/);
  assert.match(parts.get('[Content_Types].xml'), /spreadsheetml\.sheet\.main\+xml/);
  assert.match(parts.get('_rels/.rels'), /Target="xl\/workbook\.xml"/);
  assert.match(parts.get('xl/_rels/workbook.xml.rels'), /Target="worksheets\/sheet1\.xml"/);
  assert.match(parts.get('xl/_rels/workbook.xml.rels'), /Target="styles\.xml"/);

  const workbook = parts.get('xl/workbook.xml');
  const sheetName = workbook.match(/<sheet name="([^"]+)"/)[1];
  assert.ok(sheetName.length <= 31, 'sheet name truncated to 31');
  assert.doesNotMatch(sheetName, /[\[\]:*?/\\]/, 'no forbidden sheet characters');

  const sheet = parts.get('xl/worksheets/sheet1.xml');
  assert.match(sheet, /rightToLeft="1"/, 'RTL sheet view');
  assert.match(sheet, /state="frozen"/, 'frozen header');
  assert.match(sheet, /<autoFilter ref="A3:D7"\/>/, 'filter over header+rows');
  assert.match(sheet, /<mergeCell ref="A1:D1"\/>/, 'merged title');
  // Title/header/text escaped, control characters stripped.
  assert.ok(sheet.includes('Rapport &lt;stock&gt; &amp; &quot;lots&quot;'));
  assert.ok(sheet.includes('Lait &lt;1L&gt; &amp; crème'));
  assert.ok(sheet.includes('CTRLX'));
  assert.ok(sheet.includes('مسحوق حليب'));
  assert.ok(sheet.includes('l&apos;apostrophe'));
  // Numbers are numeric cells, booleans typed, empties omitted.
  assert.ok(sheet.includes('<c r="C4" s="3"><v>120</v></c>'));
  assert.ok(sheet.includes('<c r="D4" s="3"><v>15600.5</v></c>'));
  assert.ok(sheet.includes('<c r="C7" s="3" t="b"><v>1</v></c>'));
  assert.ok(!sheet.includes('r="C6"'), 'null cell omitted');
  assert.ok(!sheet.includes('r="D6"'), 'empty cell omitted');
  // Formula injection neutralised, and no formula element anywhere.
  assert.ok(sheet.includes("&apos;=HYPERLINK"));
  assert.ok(sheet.includes("&apos;@SUM(1+1)"));
  assert.ok(sheet.includes("&apos;  +213555000000"));
  assert.doesNotMatch(sheet, /<f[ >]/);
});

test('xlsx multiple sheets get unique safe names', () => {
  const parts = readZip(buildXlsx({
    sheets: [
      { name: 'Factures', headers: ['Numéro'], rows: [['F-1']] },
      { name: 'Factures', headers: ['Numéro'], rows: [['F-2']] },
      { name: '', headers: [], rows: [] },
      { name: 'History', headers: ['X'], rows: [[1]] },
    ],
  }));
  const names = [...parts.get('xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(names, ['Factures', 'Factures 2', 'Rapport 3', 'History-']);
  assert.ok(parts.has('xl/worksheets/sheet4.xml'));
  assert.match(parts.get('[Content_Types].xml'), /sheet4\.xml/);
});

test('sheet name and formula helpers', () => {
  assert.equal(sanitizeSheetName('  a/b:c  '), 'a-b-c');
  assert.equal(sanitizeSheetName(''), 'Rapport');
  assert.equal(sanitizeSheetName("'Rapport'"), 'Rapport');
  assert.equal(neutralizeFormula('=1+1'), "'=1+1");
  assert.equal(neutralizeFormula('\t-2+3'), "'\t-2+3");
  assert.equal(neutralizeFormula('Lait - 1L'), 'Lait - 1L');
  assert.equal(escapeXml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;');
});

test('csv keeps BOM, quoting and formula neutralisation', () => {
  const csv = buildCsv([['Code', 'Note'], ['=cmd', 'dit "bonjour"'], ['MILK1', 12.5]]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=cmd";"dit ""bonjour"""'));
  assert.ok(csv.includes('"MILK1";"12.5"'));
});

test('report html is escaped, script-free and direction aware', () => {
  const html = buildReportHtml({
    title: 'تقرير <script>alert(1)</script>',
    subtitle: 'المبيعات & التحصيلات',
    generatedAt: '2026-12-12',
    footerNote: 'ملاحظة "مهمة"',
    language: 'ar',
    sections: [
      { heading: 'الفواتير', headers: ['الرقم', 'المبلغ'], rows: [['F<1>', 1500], ['F-2', '2 000 دج']] },
      { heading: 'فارغ', headers: ['X'], rows: [] },
    ],
  });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.doesNotMatch(html, /<script/i);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('F&lt;1&gt;'));
  assert.ok(html.includes('<td class="num">1500</td>'));
  assert.ok(html.includes('لا بيانات.'));
  assert.ok(html.includes('ملاحظة &quot;مهمة&quot;'));
  assert.match(html, /@page \{ size: A4 portrait/);

  const fr = buildReportHtml({
    title: 'Rapport',
    language: 'fr',
    headers: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
    rows: [[1, 2, 3, 4, 5, 6, 7]],
  });
  assert.match(fr, /<html lang="fr" dir="ltr">/);
  assert.match(fr, /size: A4 landscape/, 'wide tables go landscape');
  assert.throws(
    () => buildReportHtml({ headers: ['X'], rows: Array.from({ length: 10001 }, () => [1]) }),
    /report-too-large/,
  );
});
