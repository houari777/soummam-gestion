import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { productDisplayName } from './lib/i18n.js';
import {ClipboardCheck,PlusCircle,MinusCircle,Save,Download,AlertTriangle,History} from 'lucide-react';
import {allocateLots} from './lib/phase1.js';
import {validateDocumentDate} from './lib/phase2.js';
import {readData as read, recordAudit, writeData, writeMany} from './lib/data.js';
import {can} from './lib/access.js';
import { todayAlgiers, newId } from './lib/phase5.js';
import { EmptyState } from './components/ui.jsx';
const today = todayAlgiers;
const qty=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:3});
export default function Stocktake({language='ar',actor}){
 const canWrite=can(actor?.role,'purchases.write');
 const canExport=can(actor?.role,'export.sensitive'); const tx=(fr,a)=>language==='ar'?a:fr;
 const [lots,setLots]=useState(()=>read('soummam-stock-lots-v1',[]));
 const [movements,setMovements]=useState(()=>read('soummam-stock-movements-v1',[]));
 const [counts,setCounts]=useState(()=>read('soummam-stock-counts-v1',[]));
 const [code,setCode]=useState('');
 const [physical,setPhysical]=useState('');
 const [date,setDate]=useState(today());
 const [reason,setReason]=useState('Écart inventaire physique');
 const [notes,setNotes]=useState('');
 const [notice,setNotice]=useState('Effectuez un comptage physique, comparez-le au stock théorique puis validez un écart documenté.');
 const [catalogue]=useState(()=>read('soummam-nomenclature-v1',[]));
 const nameOf=(code,fallback)=>productDisplayName(catalogue.find(p=>String(p.code)===String(code))||fallback,language);
 const products=useMemo(()=>[...new Map(lots.map(l=>[String(l.code),{code:String(l.code),name:l.name||String(l.code),nameAr:l.nameAr,nameFr:l.nameFr,unit:l.unit||'Carton'}])).values()], [lots]);
 const selected=products.find(p=>p.code===code);
 const book=lots.filter(l=>String(l.code)===code).reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0);
 const physicalValue=Number(physical);
 const delta=physical===''?null:physicalValue-book;
 const persist=(key,value,setter)=>{if(!writeData(key,value)){setNotice('تعذر الحفظ. تحقق من مساحة التخزين في المتصفح.');return false}setter(value);return true};
 const validate=()=>{
  if(!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0){setNotice('اختر منتجاً وأدخل كمية فعلية صحيحة (صفر أو أكثر).');return}
  if(validateDocumentDate(date,{today:today()})){setNotice('تاريخ الجرد غير صحيح أو في المستقبل.');return}
  if(!Number.isFinite(delta)||delta===0){setNotice('لا يوجد فرق لتسويته. لم يتم إنشاء حركة.');return}
  const id=newId(),doc='INV-'+newId().replace(/-/g,'').slice(-8).toUpperCase();
  let nextLots=[...lots],allocations=[];
  if(delta<0){
   // Stocktake records what physically disappeared, so expired lots are
   // included here (unlike issuing); deduction order is still true FEFO.
   const result=allocateLots(lots,{code,quantity:Math.abs(delta),policy:'FEFO',today:today(),allowExpired:true});
   if(!result.ok){setNotice('الفرق السالب يتجاوز المخزون المتاح؛ راجع الدفعات قبل التسوية.');return}
   nextLots=result.nextLots;
   allocations=result.allocations.map(a=>({lotId:a.lotId,lot:a.lot,quantity:a.quantity}));
  }else{
   nextLots=[...lots,{id:'COUNT-'+id,invoiceId:null,invoiceNumber:doc,supplier:'Ajustement inventaire',code,name:selected.name,quantity:delta,remaining:delta,unit:selected.unit,unitPrice:0,lot:'AJUSTEMENT+',expiry:'',receivedAt:new Date(date+'T12:00:00').toISOString(),source:'INVENTORY_ADJUSTMENT'}];
   allocations=[{lotId:'COUNT-'+id,lot:'AJUSTEMENT+',quantity:delta}];
  }
  const movement={id,type:delta>0?'AJUSTEMENT_ENTREE':'AJUSTEMENT_SORTIE',code,name:selected.name,quantity:Math.abs(delta),reason,document:doc,date,notes,policy:'INVENTAIRE',allocations,createdAt:new Date().toISOString()};
  const count={id,document:doc,date,code,name:selected.name,unit:selected.unit,bookQuantity:book,physicalQuantity:physicalValue,difference:delta,reason,notes,createdAt:new Date().toISOString()};
  const writes=[['soummam-stock-lots-v1',nextLots],['soummam-stock-movements-v1',[movement,...movements]],['soummam-stock-counts-v1',[count,...counts]]];
  if(!writeMany(writes,undefined,{audit:{action:'stocktake.created',entity:'stock-count',entityId:id,details:{document:doc,code,difference:delta}}})){
   setNotice('تعذر حفظ التسوية كاملة، وتم التراجع عن أي كتابة جزئية. تحقق من مساحة التخزين ثم أعد المحاولة.');
   return;
  }
  setLots(nextLots);setMovements([movement,...movements]);setCounts([count,...counts]);
  setPhysical('');setNotes('');setNotice('تم حفظ محضر الجرد '+doc+' وتسوية الفرق في الدفعات. راجع سجل الحركات.');
 };
 const exportCsv=()=>{
  if(!canExport){setNotice('تصدير CSV مقصور على المالك.');return}
  recordAudit({action:'export.sensitive',entity:'stocktake-report'});
  const rows=[[tx('Document','المحضر'),tx('Date','التاريخ'),tx('Code','الرمز'),tx('Produit','المنتج'),tx('Stock théorique','الرصيد النظري'),tx('Stock physique','الرصيد الفعلي'),tx('Écart','الفرق'),tx('Motif','السبب')],...counts.map(c=>[c.document,c.date,c.code,c.name,c.bookQuantity,c.physicalQuantity,c.difference,c.reason])];
  const csv='\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='inventaires-soummam.csv';a.click();URL.revokeObjectURL(url);
 };
 return <LanguageBoundary language={language}><div className="stocktake-wrap">
  <div className="moves-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  {canWrite&&<section className="purchase-panel"><h3><ClipboardCheck size={17}/> Inventaire physique & régularisation</h3>
   <p className="moves-help">اختر المنتج، أدخل الكمية التي أحصيتها فعلياً، ثم راجع الفرق قبل التسوية. لا تُعدّل الفواتير الأصلية أو بيانات الموردين.</p>
   <div className="stocktake-form">
    <label>المنتج<select value={code} onChange={e=>{setCode(e.target.value);setPhysical('')}}><option value="">اختر منتجاً له دفعات</option>{products.map(p=><option key={p.code} value={p.code}>{p.code} — {nameOf(p.code,p)}</option>)}</select></label>
    <label>تاريخ الجرد<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>الكمية الفعلية<input type="number" min="0" step="0.001" value={physical} onChange={e=>setPhysical(e.target.value)} placeholder="الكمية بعد العد"/></label>
    <label>سبب التسوية<select value={reason} onChange={e=>setReason(e.target.value)}><option>Écart inventaire physique</option><option>Casse / perte constatée</option><option>Erreur de réception</option><option>Erreur de sortie</option><option>Autre</option></select></label>
    <label className="stocktake-wide">ملاحظات<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="اسم العادّ، رقم المحضر، تفاصيل الفرق..."/></label>
   </div>
   {selected&&<div className="stocktake-diff"><div><small>الرصيد النظري</small><b>{qty(book)} {selected.unit}</b></div><div><small>الرصيد الفعلي</small><b>{physical===''?'—':qty(physicalValue)+' '+selected.unit}</b></div><div><small>الفرق</small><b className={delta===null?'':delta<0?'stocktake-negative':delta>0?'stocktake-positive':''}>{delta===null?'—':(delta>0?'+':'')+qty(delta)+' '+selected.unit}</b></div></div>}
   <button className="purchase-primary" disabled={!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0||delta===0} onClick={validate}><Save size={14}/> تأكيد محضر الجرد وتسوية المخزون</button>
  </section>}
  <section className="purchase-panel"><div className="purchase-list-head"><h3><History size={17}/> سجل محاضر الجرد</h3>{canExport&&<button className="billing-action" onClick={exportCsv}><Download size={13}/> Export CSV</button>}</div>
   {!counts.length?<EmptyState>لا توجد محاضر جرد مسجلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المحضر</th><th>التاريخ</th><th>المنتج</th><th>نظري</th><th>فعلي</th><th>الفرق</th><th>السبب</th></tr></thead><tbody>{counts.map(c=><tr key={c.id}><td><b>{c.document}</b></td><td>{c.date}</td><td>{nameOf(c.code,c)}<small>{c.code}</small></td><td>{qty(c.bookQuantity)}</td><td>{qty(c.physicalQuantity)}</td><td><b>{c.difference>0?'+':''}{qty(c.difference)}</b></td><td>{c.reason}</td></tr>)}</tbody></table></div>}
  </section>
  <p className="purchase-footnote">كل تسوية تنشئ حركة مخزنية مرتبطة برقم محضر. الفرق السالب يخصم من الدفعات وفق FEFO، والفرق الموجب ينشئ دفعة تعديل منفصلة دون سعر شراء (0) حتى لا يوهم النظام بوجود تكلفة مؤكدة. يلزم اعتماد المحضر وتوقيعه ورقياً وفق إجراءات المؤسسة.</p>
 </div></LanguageBoundary>;
}