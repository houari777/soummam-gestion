import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {Plus,Trash2,Save,ClipboardCheck,PackageCheck,AlertTriangle,Search,FileText,CheckCircle2} from 'lucide-react';

const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
const blankLine=()=>({code:'',quantity:'1',price:'',lot:'',expiry:''});
const INVOICES_KEY='soummam-purchase-invoices-v1';
const STOCK_KEY='soummam-stock-lots-v1';
const SUPPLIERS_KEY='soummam-suppliers-v1';

export default function Purchases({mode='Factures fournisseurs',language='ar'}){
const ar=language==='ar'; const tx=(fr,arText)=>ar?arText:fr;
const [products]=useState(()=>readKey('soummam-nomenclature-v1',[]));
const [suppliers,setSuppliers]=useState(()=>readKey(SUPPLIERS_KEY,[]));
const [invoices,setInvoices]=useState(()=>readKey(INVOICES_KEY,[]));
const [stock,setStock]=useState(()=>readKey(STOCK_KEY,[]));
const [supplierForm,setSupplierForm]=useState({name:'',phone:'',taxId:''});
const [showSupplier,setShowSupplier]=useState(false);
const [form,setForm]=useState({number:'',date:localDay(),supplierId:'',notes:''});
const [lines,setLines]=useState([blankLine()]);
const [search,setSearch]=useState('');
const [notice,setNotice]=useState(language==='ar'?'تبقى الفواتير مسودة إلى غاية مراقبتها وتأكيد استلامها.':'Les factures restent en brouillon jusqu’au contrôle et à la réception explicite.');

const corruptedAny=()=>[INVOICES_KEY,STOCK_KEY,SUPPLIERS_KEY].some(isCorrupted);
// Writes all the given collections together; on failure nothing changes.
const save=(entries,onSuccess)=>{
  if(corruptedAny()){setNotice(tx('Données corrompues sur ce poste : aucune écriture effectuée.','بيانات تالفة على هذا الجهاز: لم يتم أي حفظ.'));return false}
  if(!writeKeys(entries)){setNotice(tx('Erreur de sauvegarde locale. Rien n’a été modifié.','حدث خطأ أثناء الحفظ المحلي. لم يتغير شيء.'));return false}
  onSuccess();
  setNotice(tx('Enregistrement effectué sur ce poste.','تم التسجيل على هذا الجهاز.'));
  return true;
};

const currentSupplier=id=>suppliers.find(s=>String(s.id)===String(id));
const invoiceTotal=lines.reduce((sum,l)=>sum+(Number(l.quantity)||0)*(Number(l.price)||0),0);
const updateLine=(i,k,v)=>setLines(rows=>rows.map((r,j)=>j===i?{...r,[k]:v}:r));
const findProduct=code=>{const c=String(code||'').trim().toLowerCase();return products.find(p=>String(p.code||'').toLowerCase()===c||(p.barcode&&String(p.barcode)===String(code||'').trim()))};

const saveSupplier=e=>{
  e.preventDefault();
  if(!supplierForm.name.trim())return;
  const next=[...suppliers,{...supplierForm,id:Date.now()}];
  if(save([[SUPPLIERS_KEY,next]],()=>setSuppliers(next))){setSupplierForm({name:'',phone:'',taxId:''});setShowSupplier(false)}
};

const saveInvoice=()=>{
  if(!form.number.trim()||!form.supplierId||!lines.length||lines.some(l=>!l.code.trim()||Number(l.quantity)<=0||l.price===''||Number(l.price)<0)){
    setNotice(tx('Complétez le numéro, le fournisseur et chaque ligne (code, quantité, prix).','أدخل رقم الفاتورة والمورد ورمز المنتج والكمية والسعر لكل سطر.'));return;
  }
  // The same supplier cannot have two purchase invoices with the same number.
  const duplicate=invoices.some(x=>String(x.supplierId)===String(form.supplierId)&&String(x.number).trim().toLowerCase()===form.number.trim().toLowerCase());
  if(duplicate){setNotice(tx('Ce numéro de facture existe déjà pour ce fournisseur.','رقم هذه الفاتورة مسجل مسبقاً لهذا المورد.'));return}
  const found=lines.map(l=>({...l,product:findProduct(l.code)}));
  const invoice={id:Date.now(),...form,lines:found,total:invoiceTotal,status:'Brouillon',createdAt:new Date().toISOString()};
  const next=[invoice,...invoices];
  if(save([[INVOICES_KEY,next]],()=>setInvoices(next))){setForm({number:'',date:localDay(),supplierId:'',notes:''});setLines([blankLine()])}
};

const control=inv=>{
  const current=invoices.find(x=>x.id===inv.id);
  if(!current||!['Brouillon','À corriger'].includes(current.status))return;
  const issues=current.lines.filter(l=>!l.product||Number(l.quantity)<=0||l.price==='');
  // Price differences are only reported when a reference price exists.
  const priceWarnings=current.lines.filter(l=>l.product&&l.product.referencePrice!==undefined&&Number(l.price)!==Number(l.product.referencePrice));
  const next=invoices.map(x=>x.id===inv.id?{...x,status:issues.length?'À corriger':'Contrôlée'}:x);
  const ok=save([[INVOICES_KEY,next]],()=>setInvoices(next));
  if(!ok)return;
  if(issues.length)setNotice(issues.length+' '+tx('ligne(s) inconnue(s) ou incomplète(s). Corrigez la facture avant réception.','سطر غير معروف أو غير مكتمل. صحح الفاتورة قبل الاستلام.'));
  else if(priceWarnings.length)setNotice(priceWarnings.length+' '+tx('prix différent(s) du prix de référence : vérifiez-les avant de réceptionner. La facture reste contrôlée, sans validation automatique des écarts.','سعر يختلف عن السعر المرجعي. تحقق منه قبل الاستلام؛ لا تتم المصادقة تلقائياً على الفروقات.'));
  else setNotice(tx('Contrôle terminé : les prix correspondent aux références enregistrées.','اكتملت المراقبة: الأسعار مطابقة للأسعار المرجعية المسجلة.'));
};

// Receiving writes the new lots and the invoice status in one step.
const receive=inv=>{
  const current=invoices.find(x=>x.id===inv.id);
  if(!current||current.status==='Réceptionnée'){setNotice(tx('Cette facture a déjà été réceptionnée.','هذه الفاتورة استُلمت من قبل.'));return}
  if(current.status!=='Contrôlée'){setNotice(tx('La facture doit d’abord être contrôlée.','يجب مراقبة الفاتورة أولاً.'));return}
  if(current.lines.some(l=>!l.product)){setNotice(tx('Une ligne sans correspondance article empêche la réception.','يوجد سطر لا يطابق أي منتج، لذلك تعذر الاستلام.'));return}
  const receivedAt=new Date().toISOString();
  const lots=current.lines.map((l,i)=>({id:current.id+'-'+i,invoiceId:current.id,invoiceNumber:current.number,supplier:currentSupplier(current.supplierId)?.name||'—',code:l.product.code,name:l.product.name,quantity:Number(l.quantity),remaining:Number(l.quantity),unit:l.product.unit||'Carton',unitPrice:Number(l.price),lot:l.lot||'Non renseigné',expiry:l.expiry||'',receivedAt}));
  const nextStock=[...lots,...stock];
  const nextInvoices=invoices.map(x=>x.id===current.id?{...x,status:'Réceptionnée',receivedAt}:x);
  save([[STOCK_KEY,nextStock],[INVOICES_KEY,nextInvoices]],()=>{setStock(nextStock);setInvoices(nextInvoices)});
};

const visible=invoices.filter(i=>(i.number+' '+(currentSupplier(i.supplierId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
const isReceiving=mode==='Réceptions'||mode==='Stock & lots';
return <LanguageBoundary language={language}><div className="purchase-wrap">
<div className="purchase-notice"><AlertTriangle size={16}/>{notice}</div>
<div className="purchase-tabs"><span className={!isReceiving?'active':''}><FileText size={15}/>{tx('Factures','الفواتير')}</span><span className={isReceiving?'active':''}><PackageCheck size={15}/>{tx('Réceptions & lots','الاستلام والدفعات')}</span></div>
{!isReceiving&&<section className="purchase-panel">
<h3><Plus size={17}/>{tx('Enregistrer une facture fournisseur','تسجيل فاتورة مورد')}</h3>
<div className="purchase-fields"><label>{tx("N° facture","رقم الفاتورة")}<input value={form.number} onChange={e=>setForm({...form,number:e.target.value})} placeholder={tx("Ex. FA-2026-001","مثال: FA-2026-001")}/></label><label>{tx("Date facture","تاريخ الفاتورة")}<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label><label>{tx("Fournisseur","المورد")}<select value={form.supplierId} onChange={e=>setForm({...form,supplierId:e.target.value})}><option value="">{tx("Choisir un fournisseur","اختر مورداً")}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><button className="purchase-secondary" onClick={()=>setShowSupplier(v=>!v)}><Plus size={15}/>{tx('Nouveau fournisseur','مورد جديد')}</button></div>
{showSupplier&&<form className="supplier-inline" onSubmit={saveSupplier}><input required placeholder={tx("Nom du fournisseur *","اسم المورد *")} value={supplierForm.name} onChange={e=>setSupplierForm({...supplierForm,name:e.target.value})}/><input placeholder={tx("Téléphone","الهاتف")} value={supplierForm.phone} onChange={e=>setSupplierForm({...supplierForm,phone:e.target.value})}/><input placeholder={tx("NIF (facultatif)","الرقم الجبائي (اختياري)")} value={supplierForm.taxId} onChange={e=>setSupplierForm({...supplierForm,taxId:e.target.value})}/><button className="purchase-primary">Enregistrer</button></form>}
<h4>{tx('Lignes de facture','سطور الفاتورة')}</h4><div className="purchase-line-head"><span>{tx('Code article / code-barres','رمز المنتج / الرمز الشريطي')}</span><span>{tx('Quantité','الكمية')}</span><span>{tx('Prix unitaire DA','سعر الوحدة بالدينار')}</span><span>{tx('Lot fournisseur','دفعة المورد')}</span><span>{tx('Date péremption','تاريخ انتهاء الصلاحية')}</span><span></span></div>
{lines.map((l,i)=><div className="purchase-line" key={i}><input placeholder={tx("Code article","رمز المنتج")} value={l.code} onChange={e=>updateLine(i,'code',e.target.value)}/><input type="number" min="0.01" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/><input type="number" min="0" step="0.01" placeholder={tx("Prix","السعر")} value={l.price} onChange={e=>updateLine(i,'price',e.target.value)}/><input placeholder={tx("N° lot","رقم الدفعة")} value={l.lot} onChange={e=>updateLine(i,'lot',e.target.value)}/><input type="date" value={l.expiry} onChange={e=>updateLine(i,'expiry',e.target.value)}/><button className="purchase-delete" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><Trash2 size={15}/></button></div>)}
<div className="purchase-line-footer"><button className="purchase-secondary" onClick={()=>setLines(rows=>[...rows,blankLine()])}><Plus size={15}/> {tx('Ajouter une ligne','إضافة سطر')}</button><b>{tx('Total indicatif :','المجموع التقديري:')} {money(invoiceTotal)}</b><button className="purchase-primary" onClick={saveInvoice}><Save size={15}/> {tx('Enregistrer brouillon','حفظ كمسودة')}</button></div>
</section>}
<section className="purchase-panel">
<div className="purchase-list-head"><h3>{isReceiving?(ar? 'الاستلام والدفعات في المخزون':'Réceptions et lots en stock'):(ar?'سجل الفواتير':'Historique des factures')}</h3>{!isReceiving&&<div className="purchase-search"><Search size={15}/><input placeholder={tx("N° facture ou fournisseur","رقم الفاتورة أو المورد")} value={search} onChange={e=>setSearch(e.target.value)}/></div>}</div>
{isReceiving?<>{stock.length===0?<p className="purchase-empty">{tx('Aucun lot réceptionné. Une facture contrôlée apparaîtra ici après réception.','لا توجد دفعات مستلمة. ستظهر الفاتورة بعد تأكيد الاستلام.')}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Article","المنتج")}</th><th>{tx("Code","الرمز")}</th><th>{tx("Lot","الدفعة")}</th><th>{tx("Expiration","انتهاء الصلاحية")}</th><th>{tx("Qté reçue","الكمية المستلمة")}</th><th>{tx("Reste","المتبقي")}</th><th>{tx("Prix achat","سعر الشراء")}</th><th>{tx('Facture','الفاتورة')}</th></tr></thead><tbody>{stock.map(l=><tr key={l.id}><td>{l.name}</td><td>{l.code}</td><td>{l.lot}</td><td>{l.expiry||'—'}</td><td>{l.quantity} {l.unit}</td><td><b>{l.remaining}</b></td><td>{money(l.unitPrice)}</td><td>{l.invoiceNumber}</td></tr>)}</tbody></table></div>}</>:<>{visible.length===0?<p className="purchase-empty">{tx('Aucune facture enregistrée pour le moment.','لا توجد فواتير مسجلة حالياً.')}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Facture','الفاتورة')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Fournisseur','المورد')}</th><th>{tx('Lignes','السطور')}</th><th>{tx('Total','المجموع')}</th><th>{tx('État','الحالة')}</th><th>{tx('Action','الإجراء')}</th></tr></thead><tbody>{visible.map(inv=><tr key={inv.id}><td><b>{inv.number}</b></td><td>{inv.date}</td><td>{currentSupplier(inv.supplierId)?.name||tx('Fournisseur supprimé','مورد محذوف')}</td><td>{inv.lines.length}</td><td>{money(inv.total)}</td><td><span className={'purchase-status '+(inv.status==='Réceptionnée'?'done':inv.status==='Contrôlée'?'checked':'pending')}>{inv.status}</span></td><td><div className="purchase-actions">{inv.status==='Brouillon'||inv.status==='À corriger'?<button onClick={()=>control(inv)}><ClipboardCheck size={14}/> {tx("Contrôler","مراقبة")}</button>:null}{inv.status==='Contrôlée'?<button onClick={()=>receive(inv)}><PackageCheck size={14}/> {tx("Réceptionner","تأكيد الاستلام")}</button>:null}{inv.status==='Réceptionnée'?<CheckCircle2 size={16} color="#5d9469"/>:null}</div></td></tr>)}</tbody></table></div>}</>}
</section>
<div className="purchase-footnote">{tx('La réception ajoute un lot au stock local uniquement après contrôle explicite. Les quantités et dates sont à vérifier sur les documents physiques avant validation.','تُضاف الدفعة إلى المخزون المحلي بعد المراقبة الصريحة فقط. يجب التحقق من الكميات والتواريخ بمقارنتها مع الوثائق قبل المصادقة.')}</div>
</div></LanguageBoundary>
}
