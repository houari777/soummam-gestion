import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay,roundQty} from './storage.js';
import {ClipboardCheck,Save,Download,AlertTriangle,History} from 'lucide-react';

const qty=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:3});

export default function Stocktake({language='ar'}){
 const [lots,setLots]=useState(()=>readKey('soummam-stock-lots-v1',[]));
 const [movements,setMovements]=useState(()=>readKey('soummam-stock-movements-v1',[]));
 const [counts,setCounts]=useState(()=>readKey('soummam-stock-counts-v1',[]));
 const [code,setCode]=useState('');
 const [physical,setPhysical]=useState('');
 const [date,setDate]=useState(localDay());
 const [reason,setReason]=useState('Écart inventaire physique');
 const [notes,setNotes]=useState('');
 const [notice,setNotice]=useState('Effectuez un comptage physique, comparez-le au stock théorique puis validez un écart documenté.');

 const products=useMemo(()=>[...new Map(lots.map(l=>[String(l.code),{code:String(l.code),name:l.name||String(l.code),unit:l.unit||'Carton'}])).values()],[lots]);
 const selected=products.find(p=>p.code===code);
 const book=roundQty(lots.filter(l=>String(l.code)===code).reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0));
 const physicalValue=Number(physical);
 const delta=physical===''||!Number.isFinite(physicalValue)?null:roundQty(physicalValue-book);

 const validate=()=>{
  if(isCorrupted('soummam-stock-lots-v1')||isCorrupted('soummam-stock-movements-v1')||isCorrupted('soummam-stock-counts-v1')){
   setNotice('بيانات المخزون أو المحاضر تالفة على هذا الجهاز. لم يتم حفظ أي تسوية. راجع الدعم التقني قبل المتابعة.');return;
  }
  if(!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0){
   setNotice('اختر منتجاً وأدخل كمية فعلية صحيحة (صفر أو أكثر).');return;
  }
  if(delta===null||delta===0){
   setNotice('لا يوجد فرق لتسويته. لم يتم إنشاء حركة.');return;
  }

  const id=Date.now(),doc='INV-'+String(id).slice(-8);
  let nextLots,allocations=[];

  if(delta<0){
   const need=roundQty(-delta);
   if(need>book){setNotice('الفرق السالب يتجاوز المخزون المتاح؛ راجع الدفعات قبل التسوية.');return;}
   // Same FEFO order for selection and deduction. Counted stock is the truth, so expired lots are included.
   const sorted=lots
    .filter(l=>String(l.code)===code&&Number(l.remaining)>0)
    .sort((a,b)=>String(a.expiry||'9999-12-31').localeCompare(String(b.expiry||'9999-12-31'))||String(a.receivedAt||'').localeCompare(String(b.receivedAt||'')));
   let left=need;
   const takes=new Map();
   for(const lot of sorted){
    if(left<=0)break;
    const take=roundQty(Math.min(Number(lot.remaining),left));
    if(take<=0)continue;
    takes.set(lot.id,take);
    left=roundQty(left-take);
    allocations.push({lotId:lot.id,lot:lot.lot||'—',expiry:lot.expiry||'',quantity:take});
   }
   nextLots=lots.map(l=>takes.has(l.id)?{...l,remaining:roundQty(Number(l.remaining)-takes.get(l.id))}:l);
  }else{
   const gain=roundQty(delta);
   nextLots=[...lots,{id:'COUNT-'+id,invoiceId:null,invoiceNumber:doc,supplier:'Ajustement inventaire',code,name:selected.name,quantity:gain,remaining:gain,unit:selected.unit,unitPrice:0,lot:'AJUSTEMENT+',expiry:'',receivedAt:new Date(date+'T12:00:00').toISOString(),source:'INVENTORY_ADJUSTMENT'}];
   allocations=[{lotId:'COUNT-'+id,lot:'AJUSTEMENT+',quantity:gain}];
  }

  const movement={id,type:delta>0?'AJUSTEMENT_ENTREE':'AJUSTEMENT_SORTIE',code,name:selected.name,quantity:Math.abs(delta),reason,document:doc,date,notes,policy:'INVENTAIRE',allocations,createdAt:new Date().toISOString()};
  const count={id,document:doc,date,code,name:selected.name,unit:selected.unit,bookQuantity:book,physicalQuantity:physicalValue,difference:delta,reason,notes,createdAt:new Date().toISOString()};
  const nextMovements=[movement,...movements];
  const nextCounts=[count,...counts];

  if(!writeKeys([
   ['soummam-stock-lots-v1',nextLots],
   ['soummam-stock-movements-v1',nextMovements],
   ['soummam-stock-counts-v1',nextCounts]
  ])){
   setNotice('تعذر حفظ التسوية كاملة، ولم يتم تغيير أي بيانات. تحقق من مساحة التخزين ثم أعد المحاولة.');return;
  }
  setLots(nextLots);setMovements(nextMovements);setCounts(nextCounts);
  setPhysical('');setNotes('');
  setNotice('تم حفظ محضر الجرد '+doc+' وتسوية الفرق في الدفعات. راجع سجل الحركات.');
 };

 const exportCsv=()=>{
  const rows=[['Document','Date','Code','Produit','Stock théorique','Stock physique','Écart','Motif'],...counts.map(c=>[c.document,c.date,c.code,c.name,c.bookQuantity,c.physicalQuantity,c.difference,c.reason])];
  const csv='\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='inventaires-soummam.csv';a.click();URL.revokeObjectURL(url);
 };

 return <LanguageBoundary language={language}><div className="stocktake-wrap">
  <div className="moves-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <section className="purchase-panel"><h3><ClipboardCheck size={17}/> Inventaire physique & régularisation</h3>
   <p className="moves-help">اختر المنتج، أدخل الكمية التي أحصيتها فعلياً، ثم راجع الفرق قبل التسوية. لا تُعدّل الفواتير الأصلية أو بيانات الموردين.</p>
   <div className="stocktake-form">
    <label>المنتج<select value={code} onChange={e=>{setCode(e.target.value);setPhysical('')}}><option value="">اختر منتجاً له دفعات</option>{products.map(p=><option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}</select></label>
    <label>تاريخ الجرد<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>الكمية الفعلية<input type="number" min="0" step="0.001" value={physical} onChange={e=>setPhysical(e.target.value)} placeholder="الكمية بعد العد"/></label>
    <label>سبب التسوية<select value={reason} onChange={e=>setReason(e.target.value)}><option>Écart inventaire physique</option><option>Casse / perte constatée</option><option>Erreur de réception</option><option>Erreur de sortie</option><option>Autre</option></select></label>
    <label className="stocktake-wide">ملاحظات<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="اسم العادّ، رقم المحضر، تفاصيل الفرق..."/></label>
   </div>
   {selected&&<div className="stocktake-diff"><div><small>الرصيد النظري</small><b>{qty(book)} {selected.unit}</b></div><div><small>الرصيد الفعلي</small><b>{physical===''?'—':qty(physicalValue)+' '+selected.unit}</b></div><div><small>الفرق</small><b className={delta===null?'':delta<0?'stocktake-negative':delta>0?'stocktake-positive':''}>{delta===null?'—':(delta>0?'+':'')+qty(delta)+' '+selected.unit}</b></div></div>}
   <button className="purchase-primary" disabled={!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0||delta===null||delta===0} onClick={validate}><Save size={14}/> تأكيد محضر الجرد وتسوية المخزون</button>
  </section>
  <section className="purchase-panel"><div className="purchase-list-head"><h3><History size={17}/> سجل محاضر الجرد</h3><button className="billing-action" onClick={exportCsv}><Download size={13}/> Export CSV</button></div>
   {!counts.length?<p className="purchase-empty">لا توجد محاضر جرد مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المحضر</th><th>التاريخ</th><th>المنتج</th><th>نظري</th><th>فعلي</th><th>الفرق</th><th>السبب</th></tr></thead><tbody>{counts.map(c=><tr key={c.id}><td><b>{c.document}</b></td><td>{c.date}</td><td>{c.name}<small>{c.code}</small></td><td>{qty(c.bookQuantity)}</td><td>{qty(c.physicalQuantity)}</td><td><b>{c.difference>0?'+':''}{qty(c.difference)}</b></td><td>{c.reason}</td></tr>)}</tbody></table></div>}
  </section>
  <p className="purchase-footnote">كل تسوية تنشئ حركة مخزنية مرتبطة برقم محضر. الفرق السالب يخصم من الدفعات وفق FEFO، والفرق الموجب ينشئ دفعة تعديل منفصلة دون سعر شراء (0) حتى لا يوهم النظام بوجود تكلفة مؤكدة. يلزم اعتماد المحضر وتوقيعه ورقياً وفق إجراءات المؤسسة.</p>
 </div></LanguageBoundary>;
}
