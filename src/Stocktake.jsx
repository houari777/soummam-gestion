import {useEffect,useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {ClipboardCheck,PlusCircle,MinusCircle,Save,Download,AlertTriangle,History} from 'lucide-react';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f}catch{return f}};
const today=()=>new Date().toISOString().slice(0,10);
const qty=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:3});
export default function Stocktake({language='ar'}){
 const [lots,setLots]=useState(()=>read('soummam-stock-lots-v1',[]));
 const [movements,setMovements]=useState(()=>read('soummam-stock-movements-v1',[]));
 const [counts,setCounts]=useState(()=>read('soummam-stock-counts-v1',[]));
 const [code,setCode]=useState('');
 const [physical,setPhysical]=useState('');
 const [date,setDate]=useState(today());
 const [reason,setReason]=useState('Écart inventaire physique');
 const [notes,setNotes]=useState('');
 const [notice,setNotice]=useState('Effectuez un comptage physique, comparez-le au stock théorique puis validez un écart documenté.');
 const [dbBalances,setDbBalances]=useState(null);
 const [dbCounts,setDbCounts]=useState(null);
 const desktopInventory=window.soummamDesktop?.inventory;
 const refreshDatabase=async()=>{if(!desktopInventory)return;try{await desktopInventory.migrateLegacyLots();const [b,c]=await Promise.all([desktopInventory.balances(),desktopInventory.stocktakes(300)]);setDbBalances(b);setDbCounts(c)}catch(error){setNotice('تعذر تحميل بيانات SQLite: '+String(error?.message||error))}};
 useEffect(()=>{refreshDatabase()},[]);
 const products=useMemo(()=>dbBalances?[...dbBalances.map(l=>({code:String(l.code),name:l.name||String(l.code),unit:l.unit||'Carton'}))]:[...new Map(lots.map(l=>[String(l.code),{code:String(l.code),name:l.name||String(l.code),unit:l.unit||'Carton'}])).values()], [lots,dbBalances]);
 const selected=products.find(p=>p.code===code);
 const book=dbBalances?Number(dbBalances.find(l=>String(l.code)===code)?.available||0):lots.filter(l=>String(l.code)===code).reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0);
 const physicalValue=Number(physical);
 const delta=physical===''?null:physicalValue-book;
 const persist=(key,value,setter)=>{try{localStorage.setItem(key,JSON.stringify(value));setter(value);return true}catch{setNotice('تعذر الحفظ. تحقق من مساحة التخزين في المتصفح.');return false}};
 const validate=async()=>{
  if(!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0){setNotice('اختر منتجاً وأدخل كمية فعلية صحيحة (صفر أو أكثر).');return}
  if(!Number.isFinite(delta)||delta===0){setNotice('لا يوجد فرق لتسويته. لم يتم إنشاء حركة.');return}
  const id=Date.now(),doc='INV-'+String(id).slice(-8);
  if(desktopInventory){
   try{
    await desktopInventory.migrateLegacyLots();
    await desktopInventory.upsertItem({code:code,name:selected.name,unit:selected.unit});
    const result=await desktopInventory.adjustStock({documentNumber:doc,documentDate:date,code,physicalQuantity:physicalValue,reason,notes});
    await refreshDatabase();
    setPhysical('');setNotes('');
    setNotice(result.alreadyApplied?'هذا المحضر سبق تسجيله.':'تم اعتماد محضر الجرد '+doc+' وتسوية الفرق في سجل SQLite غير القابل للتعديل.');
   }catch(error){setNotice('فشلت تسوية الجرد ولم تُعتمد: '+String(error?.message||error))}
   return;
  }
  let nextLots=[...lots],allocations=[];
  if(delta<0){
   let remaining=Math.abs(delta);
   const candidates=lots.filter(l=>String(l.code)===code&&Number(l.remaining)>0).sort((a,b)=>String(a.expiry||'9999-12-31').localeCompare(String(b.expiry||'9999-12-31'))||String(a.receivedAt||'').localeCompare(String(b.receivedAt||'')));
   if(remaining>book){setNotice('الفرق السالب يتجاوز المخزون المتاح؛ راجع الدفعات قبل التسوية.');return}
   nextLots=lots.map(l=>{
    if(String(l.code)!==code||remaining<=0)return l;
    const take=Math.min(Number(l.remaining)||0,remaining);remaining-=take;
    if(take)allocations.push({lotId:l.id,lot:l.lot||'—',quantity:take});
    return take?{...l,remaining:Number(l.remaining)-take}:l;
   });
  }else{
   nextLots=[...lots,{id:'COUNT-'+id,invoiceId:null,invoiceNumber:doc,supplier:'Ajustement inventaire',code,name:selected.name,quantity:delta,remaining:delta,unit:selected.unit,unitPrice:0,lot:'AJUSTEMENT+',expiry:'',receivedAt:new Date(date+'T12:00:00').toISOString(),source:'INVENTORY_ADJUSTMENT'}];
   allocations=[{lotId:'COUNT-'+id,lot:'AJUSTEMENT+',quantity:delta}];
  }
  const movement={id,type:delta>0?'AJUSTEMENT_ENTREE':'AJUSTEMENT_SORTIE',code,name:selected.name,quantity:Math.abs(delta),reason,document:doc,date,notes,policy:'INVENTAIRE',allocations,createdAt:new Date().toISOString()};
  const count={id,document:doc,date,code,name:selected.name,unit:selected.unit,bookQuantity:book,physicalQuantity:physicalValue,difference:delta,reason,notes,createdAt:new Date().toISOString()};
  try{
   localStorage.setItem('soummam-stock-lots-v1',JSON.stringify(nextLots));
   localStorage.setItem('soummam-stock-movements-v1',[movement,...movements].length?JSON.stringify([movement,...movements]):'[]');
   localStorage.setItem('soummam-stock-counts-v1',JSON.stringify([count,...counts]));
   setLots(nextLots);setMovements([movement,...movements]);setCounts([count,...counts]);
   setPhysical('');setNotes('');setNotice('تم حفظ محضر الجرد '+doc+' وتسوية الفرق في الدفعات. راجع سجل الحركات.');
  }catch{setNotice('تعذر حفظ التسوية كاملة. لا تواصل العمل قبل مراجعة الدفعات والحركات ومحاضر الجرد.')}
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
   <button className="purchase-primary" disabled={!selected||physical===''||!Number.isFinite(physicalValue)||physicalValue<0||delta===0} onClick={validate}><Save size={14}/> تأكيد محضر الجرد وتسوية المخزون</button>
  </section>
  <section className="purchase-panel"><div className="purchase-list-head"><h3><History size={17}/> سجل محاضر الجرد</h3><button className="billing-action" onClick={exportCsv}><Download size={13}/> Export CSV</button></div>
   {!(dbCounts||counts).length?<p className="purchase-empty">لا توجد محاضر جرد مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المحضر</th><th>التاريخ</th><th>المنتج</th><th>نظري</th><th>فعلي</th><th>الفرق</th><th>السبب</th></tr></thead><tbody>{(dbCounts||counts).map(c=><tr key={c.id}><td><b>{c.document}</b></td><td>{c.date}</td><td>{c.name}<small>{c.code}</small></td><td>{qty(c.bookQuantity)}</td><td>{qty(c.physicalQuantity)}</td><td><b>{c.difference>0?'+':''}{qty(c.difference)}</b></td><td>{c.reason}</td></tr>)}</tbody></table></div>}
  </section>
  <p className="purchase-footnote">كل تسوية تنشئ حركة مخزنية مرتبطة برقم محضر. الفرق السالب يخصم من الدفعات وفق FEFO، والفرق الموجب ينشئ دفعة تعديل منفصلة دون سعر شراء (0) حتى لا يوهم النظام بوجود تكلفة مؤكدة. يلزم اعتماد المحضر وتوقيعه ورقياً وفق إجراءات المؤسسة.</p>
 </div></LanguageBoundary>;
}