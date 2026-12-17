import { useMemo, useRef, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {
  AlertTriangle, Camera, CheckCircle2, FileScan, PackageCheck, Plus,
  Save, ScanLine, ShieldCheck, Trash2, TrendingDown, TrendingUp, X,
} from 'lucide-react';
import { readData as read, writeMany } from './lib/data.js';
import { can } from './lib/access.js';
import { Badge, EmptyState } from './components/ui.jsx';
import { catalogueState, formatMoney, newId, todayAlgiers } from './lib/phase5.js';
import { productDisplayName, translateKey } from './lib/i18n.js';
import {
  PRICE_HISTORY_KEY, SUPPLIER_PAYMENTS_KEY, normalizeProduct, validateAdminProduct,
} from './lib/admin.js';
import {
  INVOICE_IMAGES_KEY, PRICE_CHANGE_ALERT_PERCENT, buildOcrPurchase,
  compareLinePrice, inspectInvoiceFileBytes, matchInvoiceLines,
  ocrTotalComparison, parseInvoiceOcr, priceComparisonSummary, validateOcrReview,
} from './lib/invoice-ocr.js';
import {
  decodeInvoiceImage, prepareStoredScan, recognizeInvoice, renderPdfFirstPage,
} from './lib/ocr-engine.js';

const money = formatMoney;

/**
 * "مسح فاتورة مورد" — local supplier-invoice OCR with a mandatory review.
 *
 * The scan never leaves this computer and nothing is written while the
 * review is open: a new product created from an unknown line is staged
 * locally and lands in the same atomic write as the invoice itself.
 * Confirming offers the two honest routes of the existing program —
 * a normal draft that still goes through control and receiving, or
 * confirm-and-receive, where this human review is recorded as the control
 * step. Prices are compared line by line against the last purchase price;
 * receiving updates those purchase prices and the price history, but the
 * approved sale price is never touched.
 */
export default function InvoiceScan({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const canWrite = can(actor?.role, 'purchases.write');
  const [storedProducts, setStoredProducts] = useState(() => read('soummam-nomenclature-v1', []));
  const catalogue = catalogueState(storedProducts);
  const [suppliers] = useState(() => read('soummam-suppliers-v1', []));
  const [invoices, setInvoices] = useState(() => read('soummam-purchase-invoices-v1', []));
  const [stage, setStage] = useState('pick'); // pick | preview | reading | review | done
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fileInfo, setFileInfo] = useState(null);
  const [progress, setProgress] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [lines, setLines] = useState([]);
  const [stagedProducts, setStagedProducts] = useState([]);
  const [form, setForm] = useState({
    number: '', date: todayAlgiers(), supplierId: '', discount: '0',
    taxRate: '0', paidAmount: '0', paymentReference: '', notes: '',
  });
  const [newProductFor, setNewProductFor] = useState(null);
  const [productForm, setProductForm] = useState({ code: '', nameAr: '', nameFr: '', unit: 'Carton', approvedPrice: '' });
  const [result, setResult] = useState(null);
  const canvasRef = useRef(null);
  const bytesRef = useRef(null);
  const [previewUrl, setPreviewUrl] = useState('');

  const products = useMemo(
    () => [...catalogue.real.map(normalizeProduct), ...stagedProducts],
    [catalogue.real, stagedProducts],
  );
  const comparison = ocrTotalComparison(lines, parsed?.total ?? null);
  const priceSummary = useMemo(() => priceComparisonSummary(lines, products), [lines, products]);
  const reviewErrors = stage === 'review'
    ? validateOcrReview({ form, lines, products, invoices, today: todayAlgiers() }) : [];
  const unknownCount = lines.filter((l) => !products.some((p) => p.code === l.productCode)).length;

  const errorText = (code) => ({
    'unsupported-type': tx('Format refusé : choisissez une photo JPG ou PNG, ou un PDF. Le type est vérifié sur le contenu réel du fichier, pas sur son nom.', 'صيغة مرفوضة: اختر صورة JPG أو PNG أو ملف PDF. يتحقق البرنامج من محتوى الملف الحقيقي لا من اسمه.'),
    'file-too-large': tx('Fichier trop grand (15 Mo maximum). Réduisez la photo ou scannez à 300 dpi.', 'الملف كبير جدًا (الحد 15 ميغابايت). صغّر الصورة أو امسح بدقة 300 نقطة.'),
    'empty-file': tx('Le fichier est vide.', 'الملف فارغ.'),
    'invalid-image': tx('Cette image est abîmée ou illisible. Reprenez la photo ou le scan.', 'هذه الصورة تالفة أو غير مقروءة. أعد التصوير أو المسح.'),
    'unreadable-image': tx('Cette image est abîmée ou illisible. Reprenez la photo ou le scan.', 'هذه الصورة تالفة أو غير مقروءة. أعد التصوير أو المسح.'),
    'invalid-pdf': tx('Ce PDF est abîmé ou illisible.', 'ملف PDF هذا تالف أو غير مقروء.'),
    'pdf-protected': tx('Ce PDF est protégé par un mot de passe. Exportez-le sans protection, puis réessayez.', 'ملف PDF هذا محمي بكلمة مرور. صدّره دون حماية ثم أعد المحاولة.'),
    'engine-unavailable': tx('Le moteur de lecture local est introuvable dans cette installation. Réinstallez le programme complet ; aucune donnée n’a été modifiée.', 'محرك القراءة المحلي غير موجود في هذا التثبيت. أعد تثبيت البرنامج الكامل؛ لم تتغير أي بيانات.'),
    'no-lines': tx('Aucune ligne d’article n’a été reconnue. Vérifiez que la facture est droite, nette et bien éclairée, ou saisissez-la dans « Factures fournisseurs ».', 'لم يُتعرَّف على أي سطر صنف. تحقق أن الفاتورة مستقيمة وواضحة ومضاءة جيدًا، أو أدخلها يدويًا من «فواتير الموردين».'),
    'duplicate-number': tx('Ce numéro de facture existe déjà pour ce fournisseur. Rien n’a été enregistré.', 'رقم الفاتورة موجود مسبقًا لهذا المورد. لم يُسجَّل شيء.'),
    'future-date': tx('La date de facture ne peut pas être dans le futur.', 'تاريخ الفاتورة لا يمكن أن يكون في المستقبل.'),
    'expiry-before-invoice': tx('Une péremption est antérieure à la date de facture. Corrigez la ligne.', 'توجد صلاحية قبل تاريخ الفاتورة. صحّح السطر.'),
    'lot-already-expired': tx('Réception refusée : un lot est déjà périmé. Corrigez la date ou retirez la ligne.', 'تم رفض الاستلام: توجد دفعة منتهية الصلاحية بالفعل. صحّح التاريخ أو احذف السطر.'),
    'payment-over-total': tx('Le montant payé dépasse le total de la facture.', 'المبلغ المدفوع يتجاوز مجموع الفاتورة.'),
  }[code] || tx('La lecture a échoué. Rien n’a été enregistré.', 'فشلت القراءة. لم يُسجَّل شيء.'));

  const reset = () => {
    setStage('pick'); setError(''); setNotice(''); setFileInfo(null); setParsed(null);
    setLines([]); setStagedProducts([]); setResult(null); setPreviewUrl('');
    canvasRef.current = null; bytesRef.current = null;
    setForm({ number: '', date: todayAlgiers(), supplierId: '', discount: '0', taxRate: '0', paidAmount: '0', paymentReference: '', notes: '' });
  };

  const pickFile = async (file) => {
    if (!file) return;
    setError(''); setNotice(''); setResult(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const inspected = inspectInvoiceFileBytes(bytes);
      if (!inspected.ok) { setError(errorText(inspected.error)); return; }
      bytesRef.current = bytes;
      let pageCount = 1;
      let canvas;
      if (inspected.kind === 'pdf') {
        const rendered = await renderPdfFirstPage(bytes);
        canvas = rendered.canvas; pageCount = rendered.pageCount;
      } else {
        canvas = await decodeInvoiceImage(bytes, inspected.mime);
      }
      canvasRef.current = canvas;
      setPreviewUrl(canvas.toDataURL('image/jpeg', 0.8));
      setFileInfo({ name: file.name, kind: inspected.kind, bytes: inspected.bytes, pageCount, width: canvas.width, height: canvas.height });
      setStage('preview');
    } catch (cause) {
      setError(errorText(cause?.code));
    }
  };

  const readInvoice = async () => {
    setStage('reading'); setError(''); setProgress({ status: 'loading', value: 0 });
    try {
      const data = await recognizeInvoice(canvasRef.current, {
        onProgress: (status, value) => setProgress({ status, value }),
      });
      const proposal = parseInvoiceOcr(data);
      if (!proposal.lines.length) { setStage('preview'); setError(errorText('no-lines')); return; }
      const matched = matchInvoiceLines(proposal.lines, products)
        .map((line) => ({ ...line, id: newId('ocr-line-'), lot: '' }));
      setParsed(proposal);
      setLines(matched);
      setForm((current) => ({
        ...current,
        number: proposal.number || '',
        date: proposal.date || todayAlgiers(),
      }));
      setStage('review');
    } catch (cause) {
      setStage('preview');
      setError(errorText(cause?.code));
    } finally {
      setProgress(null);
    }
  };

  const updateLine = (id, key, value) => setLines((rows) => rows.map(
    (row) => (row.id === id ? { ...row, [key]: value, ...(key === 'productCode' ? { matchVia: 'manual' } : {}) } : row),
  ));

  const openNewProduct = (line) => {
    setNewProductFor(line.id);
    setProductForm({
      code: line.code || '',
      nameAr: /[؀-ۿ]/.test(line.description) ? line.description : '',
      nameFr: /[؀-ۿ]/.test(line.description) ? '' : line.description,
      unit: 'Carton',
      approvedPrice: '',
    });
  };

  const stageNewProduct = () => {
    const line = lines.find((l) => l.id === newProductFor);
    const candidate = normalizeProduct({
      id: newId(),
      code: productForm.code.trim(),
      nameAr: productForm.nameAr.trim(),
      nameFr: productForm.nameFr.trim(),
      name: productForm.nameFr.trim() || productForm.nameAr.trim(),
      unit: productForm.unit,
      approvedPrice: Number(productForm.approvedPrice) || 0,
      referencePrice: Number(productForm.approvedPrice) || 0,
      purchasePrice: Number(line?.price) || 0,
      lastPrice: Number(line?.price) || 0,
      status: 'active',
    });
    const errors = validateAdminProduct({ form: candidate, products });
    if (errors.length) {
      setError(errors.includes('duplicate-code')
        ? tx('Ce code existe déjà dans le catalogue.', 'هذا الرمز موجود مسبقًا في الأصناف.')
        : tx('Complétez le code, les deux noms et le prix de vente approuvé.', 'أكمل الرمز والاسمين وسعر البيع المعتمد.'));
      return;
    }
    setError('');
    setStagedProducts((current) => [...current, candidate]);
    updateLine(newProductFor, 'productCode', candidate.code);
    setNewProductFor(null);
  };

  const confirm = async (mode) => {
    setError('');
    const scan = await prepareStoredScan(canvasRef.current, {
      originalBytes: bytesRef.current,
      originalName: fileInfo?.name,
      sourceKind: fileInfo?.kind,
    });
    const built = buildOcrPurchase({
      form, lines, products, invoices, suppliers, mode, scan,
      readTotal: parsed?.total ?? null,
      supplierHint: parsed?.supplierHint || '',
      priceHistory: read(PRICE_HISTORY_KEY, []),
      actor, today: todayAlgiers(),
    });
    if (!built.ok) {
      setError(errorText(built.errors.find((e) => !e.includes(':')) || built.errors[0]));
      return;
    }
    const entries = [['soummam-purchase-invoices-v1', [built.invoice, ...invoices]]];
    if (built.image) entries.push([INVOICE_IMAGES_KEY, [built.image, ...read(INVOICE_IMAGES_KEY, [])]]);
    if (stagedProducts.length || built.priceChanges.length) {
      // Staged products and updated purchase prices share one catalogue write.
      const byCode = new Map(built.products.map((p) => [p.code, p]));
      const nextStored = [
        ...storedProducts.map((p) => byCode.get(p.code) || p),
        ...stagedProducts.map((p) => byCode.get(p.code) || p),
      ];
      entries.push(['soummam-nomenclature-v1', nextStored]);
    }
    if (built.priceChanges.length) entries.push([PRICE_HISTORY_KEY, built.priceHistory]);
    if (built.lots.length) entries.push(['soummam-stock-lots-v1', [...built.lots, ...read('soummam-stock-lots-v1', [])]]);
    if (built.movement) entries.push(['soummam-stock-movements-v1', [built.movement, ...read('soummam-stock-movements-v1', [])]]);
    if (built.payment) entries.push([SUPPLIER_PAYMENTS_KEY, [built.payment, ...read(SUPPLIER_PAYMENTS_KEY, [])]]);
    const saved = writeMany(entries, undefined, {
      audit: {
        action: mode === 'receive' ? 'purchase.received-ocr' : 'purchase-invoice.created-ocr',
        entity: 'purchase-invoice',
        entityId: built.invoice.id,
        details: {
          number: built.invoice.number, total: built.invoice.total, mode,
          lines: built.invoice.lines.length, lots: built.lots.length,
          priceChanges: built.priceChanges.map((c) => ({ code: c.code, from: c.previousPrice, to: c.newPrice })),
          scanSha256: built.image?.sha256 || null,
          readTotal: parsed?.total ?? null,
        },
      },
    });
    if (!saved) {
      setError(tx('Enregistrement refusé : rien n’a été écrit, le stock et les prix sont inchangés. Vérifiez vos droits et l’espace de stockage.', 'رُفض الحفظ: لم يُكتب شيء، والمخزون والأسعار لم تتغير. تحقق من صلاحياتك ومساحة التخزين.'));
      return;
    }
    setInvoices([built.invoice, ...invoices]);
    if (stagedProducts.length || built.priceChanges.length) {
      const byCode = new Map(built.products.map((p) => [p.code, p]));
      setStoredProducts([...storedProducts.map((p) => byCode.get(p.code) || p),
        ...stagedProducts.map((p) => byCode.get(p.code) || p)]);
    }
    setResult({ mode, built });
    setStage('done');
  };

  if (!canWrite) {
    return <LanguageBoundary language={language}><div className="purchase-wrap ocr-wrap">
      <section className="purchase-panel">
        <h3><ScanLine size={17} />{tx('Scanner une facture fournisseur', 'مسح فاتورة مورد')}</h3>
        <EmptyState>{tx('L’import de factures est réservé au propriétaire et au rôle achats. Votre compte est en lecture seule.', 'استيراد الفواتير خاص بالمالك وبصلاحية المشتريات. حسابك للمشاهدة فقط.')}</EmptyState>
      </section>
    </div></LanguageBoundary>;
  }

  const priceCell = (line) => {
    const product = products.find((p) => p.code === line.productCode);
    const c = compareLinePrice(line, product);
    if (!c) return <span className="ocr-muted">—</span>;
    if (c.direction === 'new') {
      return <div className="ocr-price">
        <span className="ocr-muted">{tx('Aucun ancien prix', 'لا سعر قديم')}</span>
        <small>{tx('Vente approuvée', 'البيع المعتمد')}: {money(c.salePrice)}</small>
      </div>;
    }
    const tone = c.direction === 'same' ? 'same' : c.direction === 'up' ? (c.alert ? 'up-strong' : 'up') : 'down';
    return <div className={`ocr-price ocr-price-${tone}`}>
      <span>
        {c.direction === 'up' ? <TrendingUp size={13} /> : c.direction === 'down' ? <TrendingDown size={13} /> : null}
        {c.direction === 'same'
          ? tx('Inchangé', 'ثابت')
          : `${c.difference > 0 ? '+' : ''}${money(c.difference)} (${c.percent > 0 ? '+' : ''}${c.percent}%)`}
      </span>
      <small>{tx('Ancien', 'القديم')}: {money(c.oldPrice)} · {tx('Vente', 'البيع')}: {money(c.salePrice)}</small>
      {c.marginWarning === 'loss' && <small className="ocr-margin-loss">{tx('Perte : le prix d’achat atteint le prix de vente approuvé. Revoyez le prix de vente.', 'خسارة: سعر الشراء بلغ سعر البيع المعتمد. راجع سعر البيع.')}</small>}
      {c.marginWarning === 'weak' && <small className="ocr-margin-weak">{tx(`Marge faible (${c.marginPercent}%). Pensez à revoir le prix de vente.`, `هامش ضعيف (${c.marginPercent}%). فكّر في مراجعة سعر البيع.`)}</small>}
    </div>;
  };

  const blockingText = () => {
    if (catalogue.demoOnly) return translateKey('demo.banner', language);
    if (unknownCount) return tx(`${unknownCount} ligne(s) sans article : choisissez un article, créez-le ou supprimez la ligne.`, `${unknownCount} سطر بلا صنف: اختر صنفًا أو أنشئه أو احذف السطر.`);
    if (reviewErrors.includes('missing-supplier')) return tx('Choisissez le fournisseur.', 'اختر المورد.');
    if (reviewErrors.includes('missing-number')) return tx('Le numéro de facture est obligatoire.', 'رقم الفاتورة إلزامي.');
    if (reviewErrors.includes('duplicate-number')) return errorText('duplicate-number');
    if (reviewErrors.length) return tx('Corrigez les quantités, prix et dates signalés avant de confirmer.', 'صحّح الكميات والأسعار والتواريخ المشار إليها قبل التأكيد.');
    return '';
  };
  const canConfirm = stage === 'review' && !reviewErrors.length && !catalogue.demoOnly;

  return <LanguageBoundary language={language}><div className="purchase-wrap ocr-wrap">
    <div className="purchase-notice"><ShieldCheck size={16} />
      {tx('La lecture se fait entièrement sur cet ordinateur, en arabe et en français : la photo ne part sur aucun serveur et aucun internet n’est nécessaire. Rien n’est enregistré avant votre révision ligne par ligne.',
        'تتم القراءة كاملة على هذا الحاسوب، بالعربية والفرنسية: الصورة لا تذهب إلى أي خادم ولا حاجة إلى الإنترنت. ولا يُسجَّل شيء قبل مراجعتك سطرًا سطرًا.')}
    </div>
    {error && <div className="ocr-error" role="alert"><AlertTriangle size={16} />{error}</div>}
    {notice && <div className="purchase-notice">{notice}</div>}

    {(stage === 'pick' || stage === 'preview' || stage === 'reading') && <section className="purchase-panel">
      <h3><ScanLine size={17} />{tx('Scanner une facture fournisseur', 'مسح فاتورة مورد')}</h3>
      {catalogue.demoOnly && <p className="demo-notice" role="note">{translateKey('demo.banner', language)}</p>}
      <p className="ocr-help">{tx('Photo de téléphone ou scan imprimé propre, en JPG, PNG ou PDF (première page). Posez la facture bien à plat, droite, avec tout le tableau visible ; l’écriture manuscrite n’est pas lue.',
        'صورة هاتف أو مسح مطبوع نظيف، بصيغة JPG أو PNG أو PDF (الصفحة الأولى). ضع الفاتورة مستوية ومستقيمة والجدول كله ظاهر؛ خط اليد لا يُقرأ.')}</p>
      <label className="ocr-drop">
        <Camera size={26} />
        <b>{tx('Choisir la photo ou le PDF de la facture', 'اختيار صورة الفاتورة أو ملف PDF')}</b>
        <small>{tx('JPG, PNG ou PDF — 15 Mo maximum', 'JPG أو PNG أو PDF — 15 ميغابايت كحد أقصى')}</small>
        <input type="file" accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
          onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {previewUrl && <div className="ocr-preview">
        <img src={previewUrl} alt={tx('Aperçu de la facture', 'معاينة الفاتورة')} />
        <div>
          <b>{fileInfo?.name}</b>
          <small>{fileInfo?.kind === 'pdf' ? 'PDF' : tx('Image', 'صورة')} · {fileInfo?.width}×{fileInfo?.height} · {Math.max(1, Math.round((fileInfo?.bytes || 0) / 1024))} {tx('Ko', 'كيلوبايت')}</small>
          {fileInfo?.pageCount > 1 && <p className="ocr-warn"><AlertTriangle size={14} />
            {tx(`Ce PDF compte ${fileInfo.pageCount} pages : seule la première sera lue. Importez les autres pages séparément si le tableau continue.`,
              `في ملف PDF هذا ${fileInfo.pageCount} صفحات: ستُقرأ الأولى فقط. استورد بقية الصفحات وحدها إن كان الجدول يكمل فيها.`)}</p>}
          {stage === 'reading'
            ? <div className="ocr-progress" role="status">
                <span>{tx('Lecture locale en cours…', 'جارية القراءة المحلية…')}</span>
                <div><i style={{ width: `${Math.round((progress?.value || 0) * 100)}%` }} /></div>
                <small>{tx('Premier lancement plus lent : le moteur arabe/français se charge depuis le disque.', 'التشغيل الأول أبطأ: محرك العربية والفرنسية يُحمَّل من القرص.')}</small>
              </div>
            : <div className="ocr-actions">
                <button className="purchase-primary" onClick={readInvoice}><FileScan size={15} /> {tx('Lire la facture', 'قراءة الفاتورة')}</button>
                <button className="purchase-secondary" onClick={reset}><X size={15} /> {tx('Choisir un autre fichier', 'اختيار ملف آخر')}</button>
              </div>}
        </div>
      </div>}
    </section>}

    {stage === 'review' && <>
      <section className="purchase-panel">
        <h3><FileScan size={17} />{tx('Révision obligatoire avant enregistrement', 'المراجعة الإلزامية قبل التسجيل')}</h3>
        <div className="ocr-review-grid">
          <img className="ocr-review-image" src={previewUrl} alt={tx('Facture scannée', 'الفاتورة الممسوحة')} />
          <div>
            {parsed?.supplierHint && <p className="ocr-help">{tx('En-tête lu sur le papier', 'الترويسة المقروءة من الورقة')}: <b>{parsed.supplierHint}</b></p>}
            <div className="purchase-fields ocr-fields">
              <label>{tx('N° facture', 'رقم الفاتورة')}<input value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} /></label>
              <label>{tx('Date facture', 'تاريخ الفاتورة')}<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
              <label>{tx('Fournisseur', 'المورد')}
                <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                  <option value="">{tx('Choisir un fournisseur', 'اختر مورداً')}</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></label>
              <label>{tx('Payé maintenant DA', 'المدفوع الآن دج')}<input type="number" min="0" step="0.01" value={form.paidAmount} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} /></label>
            </div>
            {!suppliers.length && <p className="ocr-warn"><AlertTriangle size={14} />{tx('Aucun fournisseur enregistré : créez-le d’abord dans « Factures fournisseurs ».', 'لا يوجد مورد مسجل: أنشئه أولًا من «فواتير الموردين».')}</p>}
            <div className={`ocr-total ${comparison.matches === false ? 'ocr-total-off' : ''}`}>
              <span>{tx('Total des lignes', 'مجموع الأسطر')}: <b>{money(comparison.linesTotal)}</b></span>
              {comparison.readTotal !== null
                ? <span>{tx('Total lu sur le papier', 'المجموع المقروء من الورقة')}: <b>{money(comparison.readTotal)}</b>
                    {comparison.matches
                      ? <em className="ocr-ok"><CheckCircle2 size={13} /> {tx('Ils correspondent', 'متطابقان')}</em>
                      : <em className="ocr-bad"><AlertTriangle size={13} /> {tx(`Écart de ${money(Math.abs(comparison.difference))} : vérifiez les lignes, une quantité ou un prix est probablement mal lu.`, `فرق قدره ${money(Math.abs(comparison.difference))}: تحقق من الأسطر، فالأرجح أن كمية أو سعرًا قُرئ خطأ.`)}</em>}
                  </span>
                : <span className="ocr-muted">{tx('Total imprimé non reconnu : comparez vous-même avec le papier.', 'لم يُتعرَّف على المجموع المطبوع: قارن بنفسك مع الورقة.')}</span>}
            </div>
            <div className="ocr-price-summary">
              <b>{tx('Prix d’achat comparés aux anciens', 'مقارنة أسعار الشراء الجديدة بالقديمة')}</b>
              <span className="ocr-chip up"><TrendingUp size={13} /> {priceSummary.up} {tx('en hausse', 'ارتفع')}</span>
              <span className="ocr-chip down"><TrendingDown size={13} /> {priceSummary.down} {tx('en baisse', 'انخفض')}</span>
              <span className="ocr-chip">{priceSummary.same} {tx('inchangés', 'ثابت')}</span>
              {priceSummary.fresh > 0 && <span className="ocr-chip">{priceSummary.fresh} {tx('sans ancien prix', 'بلا سعر قديم')}</span>}
              <small>{tx(`Tout écart est affiché ; au-delà de ${PRICE_CHANGE_ALERT_PERCENT}% il est signalé en fort. Le prix de vente approuvé n’est jamais changé automatiquement.`,
                `يُعرض كل فرق، وما تجاوز ${PRICE_CHANGE_ALERT_PERCENT}% يُنبَّه عليه بقوة. وسعر البيع المعتمد لا يتغير تلقائيًا أبدًا.`)}</small>
            </div>
            {priceSummary.marginWarnings.length > 0 && <div className="ocr-error" role="alert"><AlertTriangle size={16} />
              <span>{tx('Marge en danger sur', 'هامش مهدد في')} {priceSummary.marginWarnings.map((w) => w.code).join('، ')} — {tx('le nouveau prix d’achat laisse moins de 10% de marge, ou une perte. La facture peut être reçue, mais revoyez le prix de vente approuvé dans « Articles & tarifs » ; le programme ne le changera pas à votre place.',
                'سعر الشراء الجديد يترك أقل من 10% هامشًا أو خسارة. يمكنك استلام الفاتورة، لكن راجع سعر البيع المعتمد في «الأصناف والأسعار»؛ البرنامج لن يغيّره بدلًا عنك.')}</span>
            </div>}
          </div>
        </div>
      </section>

      <section className="purchase-panel">
        <h3><ScanLine size={17} />{tx('Lignes lues', 'الأسطر المقروءة')} ({lines.length})</h3>
        <div className="purchase-table-scroll"><table className="purchase-table ocr-table">
          <thead><tr>
            <th>{tx('Lu sur le papier', 'المقروء من الورقة')}</th>
            <th>{tx('Article du catalogue', 'صنف البرنامج')}</th>
            <th>{tx('Quantité', 'الكمية')}</th>
            <th>{tx('Prix d’achat nouveau', 'سعر الشراء الجديد')}</th>
            <th>{tx('Ancien prix et écart', 'السعر القديم والفرق')}</th>
            <th>{tx('Péremption', 'الصلاحية')}</th>
            <th></th>
          </tr></thead>
          <tbody>{lines.map((line) => {
            const known = products.some((p) => p.code === line.productCode);
            const doubtful = line.flags?.length || (line.confidence !== null && line.confidence < 75);
            return <tr key={line.id} className={!known ? 'ocr-row-unknown' : doubtful ? 'ocr-row-doubt' : ''}>
              <td>
                <b>{line.description || '—'}</b>
                <small>{line.code || tx('sans code lu', 'بلا رمز مقروء')}{line.confidence !== null ? ` · ${tx('confiance', 'الثقة')} ${line.confidence}%` : ''}</small>
                {!known && <Badge tone="danger">{tx('Article inconnu', 'صنف غير معروف')}</Badge>}
                {known && line.flags?.includes('low-confidence') && <Badge tone="warning">{tx('Lecture incertaine', 'قراءة غير مؤكدة')}</Badge>}
                {line.flags?.includes('amount-mismatch') && <Badge tone="warning">{tx('Montant incohérent', 'المبلغ لا يطابق الكمية × السعر')}</Badge>}
                {line.matchVia === 'code-folded' && <small className="ocr-muted">{tx('Code rapproché (O/0)', 'قُرّب الرمز (O/0)')}</small>}
                {line.matchVia === 'name' && <small className="ocr-muted">{tx('Reconnu par le nom', 'تُعرّف عليه بالاسم')}</small>}
              </td>
              <td>
                <select value={line.productCode || ''} onChange={(e) => updateLine(line.id, 'productCode', e.target.value)}>
                  <option value="">{tx('Choisir un article…', 'اختر صنفًا…')}</option>
                  {products.map((p) => <option key={p.code} value={p.code}>{p.code} — {productDisplayName(p, language)}</option>)}
                </select>
                {!known && line.suggestionCode && <small className="ocr-muted">{tx('Le plus proche', 'الأقرب')}: {line.suggestionCode}</small>}
                {!known && <button className="ocr-link" onClick={() => openNewProduct(line)}><Plus size={13} /> {tx('Créer cet article', 'إنشاء هذا الصنف')}</button>}
              </td>
              <td><input type="number" min="0.01" step="0.01" value={line.quantity} onChange={(e) => updateLine(line.id, 'quantity', e.target.value)} /></td>
              <td><input type="number" min="0" step="0.01" value={line.price} onChange={(e) => updateLine(line.id, 'price', e.target.value)} />
                <small>{money((Number(line.quantity) || 0) * (Number(line.price) || 0))}</small></td>
              <td>{priceCell(line)}</td>
              <td><input type="date" value={line.expiry || ''} onChange={(e) => updateLine(line.id, 'expiry', e.target.value)} /></td>
              <td><button className="purchase-delete" title={tx('Supprimer la ligne', 'حذف السطر')} onClick={() => setLines((rows) => rows.filter((r) => r.id !== line.id))}><Trash2 size={15} /></button></td>
            </tr>;
          })}</tbody>
        </table></div>

        {newProductFor && <div className="ocr-new-product">
          <b>{tx('Nouvel article (enregistré avec la facture, pas avant)', 'صنف جديد (يُسجَّل مع الفاتورة، لا قبلها)')}</b>
          <div className="purchase-fields ocr-fields">
            <label>{tx('Code article *', 'رمز الصنف *')}<input value={productForm.code} onChange={(e) => setProductForm({ ...productForm, code: e.target.value })} /></label>
            <label>{tx('Nom arabe *', 'الاسم بالعربية *')}<input value={productForm.nameAr} onChange={(e) => setProductForm({ ...productForm, nameAr: e.target.value })} /></label>
            <label>{tx('Nom français *', 'الاسم بالفرنسية *')}<input value={productForm.nameFr} onChange={(e) => setProductForm({ ...productForm, nameFr: e.target.value })} /></label>
            <label>{tx('Prix de vente approuvé (DA) *', 'سعر البيع المعتمد (دج) *')}<input type="number" min="0" step="0.01" value={productForm.approvedPrice} onChange={(e) => setProductForm({ ...productForm, approvedPrice: e.target.value })} /></label>
          </div>
          <div className="ocr-actions">
            <button className="purchase-primary" onClick={stageNewProduct}><Plus size={15} /> {tx('Ajouter l’article à cette facture', 'إضافة الصنف إلى هذه الفاتورة')}</button>
            <button className="purchase-secondary" onClick={() => setNewProductFor(null)}>{tx('Annuler', 'إلغاء')}</button>
          </div>
        </div>}

        {blockingText() && <p className="ocr-warn" role="status"><AlertTriangle size={14} />{blockingText()}</p>}
        <div className="ocr-confirm">
          <div>
            <button className="purchase-secondary" disabled={!canConfirm} onClick={() => confirm('draft')}><Save size={15} /> {tx('Enregistrer comme brouillon', 'حفظ كمسودة')}</button>
            <small>{tx('Aucun stock, aucun prix changé : la facture suivra le contrôle puis la réception habituels.', 'لا مخزون ولا أسعار تتغير: ستمر الفاتورة بالمراقبة ثم الاستلام المعتادين.')}</small>
          </div>
          <div>
            <button className="purchase-primary" disabled={!canConfirm} onClick={() => confirm('receive')}><PackageCheck size={15} /> {tx('Confirmer et réceptionner', 'تأكيد واستلام')}</button>
            <small>{tx('Votre révision vaut contrôle : lots au stock, mouvement documenté, solde fournisseur, nouveaux prix d’achat et scan conservé.', 'مراجعتك هنا هي المراقبة: دفعات في المخزون، حركة موثقة، رصيد مورد، أسعار شراء جديدة وصورة محفوظة.')}</small>
          </div>
          <button className="purchase-secondary" onClick={reset}><X size={15} /> {tx('Abandonner', 'ترك المسح')}</button>
        </div>
      </section>
    </>}

    {stage === 'done' && result && <section className="purchase-panel">
      <h3><CheckCircle2 size={17} />{result.mode === 'receive'
        ? tx('Facture reçue et stock mis à jour', 'استُلمت الفاتورة وحُدّث المخزون')
        : tx('Brouillon enregistré', 'حُفظت المسودة')}</h3>
      <div className="ocr-review-grid">
        <img className="ocr-review-image" src={previewUrl} alt={tx('Facture scannée', 'الفاتورة الممسوحة')} />
        <div>
          <p><b>{result.built.invoice.number}</b> · {result.built.invoice.date} · {money(result.built.invoice.total)} · {result.built.invoice.lines.length} {tx('lignes', 'أسطر')}</p>
          {result.mode === 'receive' ? <>
            <p>{result.built.lots.length} {tx('lots ajoutés au stock, un mouvement d’entrée documenté, et le solde du fournisseur mis à jour.', 'دفعات أُضيفت إلى المخزون، مع حركة دخول موثقة وتحديث رصيد المورد.')}</p>
            {result.built.priceChanges.length
              ? <div className="ocr-price-summary"><b>{tx('Prix d’achat mis à jour', 'أسعار شراء حُدّثت')}</b>
                  {result.built.priceChanges.map((c) => <span key={c.id} className={`ocr-chip ${c.newPrice > c.previousPrice ? 'up' : 'down'}`}>{c.code}: {money(c.previousPrice)} ← {money(c.newPrice)}</span>)}
                  <small>{tx('L’ancien prix reste dans « Historique des prix ». Aucun prix de vente n’a été changé.', 'يبقى السعر القديم في «سجل الأسعار». ولم يتغير أي سعر بيع.')}</small>
                </div>
              : <p className="ocr-muted">{tx('Aucun prix d’achat n’a changé.', 'لم يتغير أي سعر شراء.')}</p>}
            {result.built.marginWarnings.length > 0 && <div className="ocr-error" role="alert"><AlertTriangle size={16} />
              <span>{tx('Pensez à revoir le prix de vente de', 'تذكّر مراجعة سعر بيع')} {result.built.marginWarnings.map((w) => w.code).join('، ')} {tx('dans « Articles & tarifs ».', 'في «الأصناف والأسعار».')}</span></div>}
          </> : <p>{tx('Elle vous attend dans « Factures fournisseurs » pour le contrôle puis la réception. Le stock et les prix n’ont pas bougé.', 'تنتظرك في «فواتير الموردين» للمراقبة ثم الاستلام. المخزون والأسعار لم يتحركا.')}</p>}
          <p className="ocr-muted">{tx('Scan conservé localement avec son empreinte SHA-256', 'حُفظت الصورة محليًا مع بصمة SHA-256')}: <code>{result.built.image?.sha256?.slice(0, 16)}…</code></p>
          <button className="purchase-primary" onClick={reset}><ScanLine size={15} /> {tx('Scanner une autre facture', 'مسح فاتورة أخرى')}</button>
        </div>
      </div>
    </section>}
  </div></LanguageBoundary>;
}
