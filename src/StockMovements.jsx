import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay,roundQty} from './storage.js';
import {ArrowDownToLine,AlertTriangle,CheckCircle2,ClipboardList,Package} from 'lucide-react';

const daysFromToday=n=>localDay(new Date(Date.now()+n*86400000));

// Order in which lots are consumed. The same order is used for selection AND deduction.
function sortLots(lots,policy){
  return [...lots].sort((a,b)=>{
    if(policy==='FEFO'){
      const ae=a.expiry||'9999-12-31',be=b.expiry||'9999-12-31';
      if(ae!==be)return ae.localeCompare(be);
    }
    return String(a.receivedAt||'').localeCompare(String(b.receivedAt||''));
  });
}

export default function StockMovements({language='ar'}){
  const [lots,setLots]=useState(()=>readKey('soummam-stock-lots-v1',[]));
  const [movements,setMovements]=useState(()=>readKey('soummam-stock-movements-v1',[]));
  const [policy,setPolicy]=useState('FEFO');
  const [form,setForm]=useState({code:'',quantity:'1',reason:'Préparation commande',document:'',date:localDay(),notes:''});
  const [notice,setNotice]=useState('Les sorties sont manuelles et traçables. Le stock de ce poste reste indépendant de l’autre ordinateur.');

  const today=localDay();
  const horizon=daysFromToday(30);
  const products=[...new Map(lots.map(l=>[l.code,{code:l.code,name:l.name,unit:l.unit||'Carton'}])).values()];
  const available=lots.reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0);
  const lowLots=lots.filter(l=>Number(l.remaining)>0&&Number(l.remaining)<=5);
  const expired=lots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry<today);
  const nearExpiry=lots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry>=today&&l.expiry<=horizon);

  const issue=()=>{
    if(isCorrupted('soummam-stock-lots-v1')||isCorrupted('soummam-stock-movements-v1')){
      setNotice('بيانات المخزون تالفة على هذا الجهاز. لم يتم تسجيل أي خروج. راجع الدعم التقني قبل المتابعة.');return;
    }
    const qty=roundQty(form.quantity);
    if(!form.code||!Number.isFinite(qty)||qty<=0||!form.reason||!form.document.trim()){
      setNotice('حدد المقال والكمية والسبب ورقم الوثيقة قبل تسجيل الخروج.');return;
    }

    // Expired lots are never issued.
    const candidates=sortLots(
      lots.filter(l=>l.code===form.code&&Number(l.remaining)>0&&!(l.expiry&&l.expiry<today)),
      policy
    );
    const total=roundQty(candidates.reduce((s,l)=>s+Number(l.remaining),0));
    if(qty>total){
      setNotice('الكمية المطلوبة أكبر من المتوفر غير المنتهي. المتاح: '+total+' '+(products.find(p=>p.code===form.code)?.unit||'وحدة'));return;
    }

    // Allocate in policy order, then apply the same allocation to the lots.
    let left=qty;
    const takes=new Map();
    const deductions=[];
    for(const lot of candidates){
      if(left<=0)break;
      const take=roundQty(Math.min(Number(lot.remaining),left));
      if(take<=0)continue;
      takes.set(lot.id,take);
      left=roundQty(left-take);
      deductions.push({lotId:lot.id,lot:lot.lot||'—',expiry:lot.expiry||'',quantity:take,unitPrice:Number(lot.unitPrice)||0});
    }
    const nextLots=lots.map(l=>takes.has(l.id)?{...l,remaining:roundQty(Number(l.remaining)-takes.get(l.id))}:l);
    const movement={id:Date.now(),type:'SORTIE',code:form.code,name:products.find(p=>p.code===form.code)?.name||form.code,quantity:qty,reason:form.reason,document:form.document.trim(),date:form.date,notes:form.notes,policy,allocations:deductions,createdAt:new Date().toISOString()};
    const nextMovements=[movement,...movements];

    if(!writeKeys([['soummam-stock-lots-v1',nextLots],['soummam-stock-movements-v1',nextMovements]])){
      setNotice('تعذر حفظ الخروج. لم يتم تغيير المخزون. تحقق من مساحة التخزين ثم أعد المحاولة.');return;
    }
    setLots(nextLots);
    setMovements(nextMovements);
    setForm({...form,quantity:'1',document:'',notes:''});
    setNotice('تم تسجيل الخروج بنجاح وتوزيع الكمية على '+deductions.length+' دفعة وفق '+policy+'.');
  };

  return <LanguageBoundary language={language}><div className="moves-wrap">
    <div className="moves-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    <div className="moves-stats">
      <div><small>الكمية المتبقية في الدفعات</small><strong>{available.toLocaleString('fr-FR')}</strong></div>
      <div><small>دفعات منتهية الصلاحية</small><strong className={expired.length?'moves-danger':''}>{expired.length}</strong></div>
      <div><small>تنتهي خلال 30 يوماً</small><strong className={nearExpiry.length?'moves-warn':''}>{nearExpiry.length}</strong></div>
      <div><small>دفعات منخفضة (≤ 5)</small><strong>{lowLots.length}</strong></div>
    </div>
    <section className="purchase-panel">
      <h3><ArrowDownToLine size={17}/> تسجيل خروج مخزني</h3>
      <p className="moves-help">كل خروج يتطلب سبباً ورقم وثيقة. يخصم النظام الكمية من الدفعات تلقائياً وفق الترتيب المختار، ولا يستعمل الدفعات المنتهية، ولا يسمح بالمخزون السالب.</p>
      <div className="moves-form">
        <label>المقال<select value={form.code} onChange={e=>setForm({...form,code:e.target.value})}><option value="">اختر المقال</option>{products.map(p=><option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}</select></label>
        <label>الكمية<input type="number" min="0.001" step="0.001" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/></label>
        <label>طريقة الصرف<select value={policy} onChange={e=>setPolicy(e.target.value)}><option value="FEFO">FEFO — الأقرب انتهاءً أولاً</option><option value="FIFO">FIFO — الأقدم استلاماً أولاً</option></select></label>
        <label>سبب الخروج<select value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}><option>Préparation commande</option><option>Chargement véhicule</option><option>Vente comptoir</option><option>Retour fournisseur</option><option>Casse / perte</option><option>Correction inventaire</option><option>Autre</option></select></label>
        <label>رقم الوثيقة / الطلب<input value={form.document} onChange={e=>setForm({...form,document:e.target.value})} placeholder="مثال: BL-2026-014"/></label>
        <label>تاريخ العملية<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
        <label className="moves-wide">ملاحظات<input value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})} placeholder="ملاحظات اختيارية"/></label>
      </div>
      <div className="moves-submit"><button className="purchase-primary" onClick={issue}><ArrowDownToLine size={15}/> تأكيد الخروج وتحديث الدفعات</button></div>
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><Package size={17}/> الدفعات والتنبيهات</h3><span className="moves-muted">تاريخ اليوم: {today}</span></div>
      {!lots.length?<p className="purchase-empty">لا توجد دفعات بعد. سجّل فاتورة مورد ثم نفّذ عملية الاستلام.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المقال</th><th>الدفعة</th><th>الاستلام</th><th>الصلاحية</th><th>المتبقي</th><th>الحالة</th></tr></thead><tbody>{lots.map(l=><tr key={l.id}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.lot||'—'}</td><td>{String(l.receivedAt||'').slice(0,10)||'—'}</td><td>{l.expiry||'—'}</td><td><b>{l.remaining} {l.unit}</b></td><td>{Number(l.remaining)<=0?'نفدت':l.expiry&&l.expiry<today?'منتهية':l.expiry&&l.expiry<=horizon?'قريبة الانتهاء':Number(l.remaining)<=5?'مخزون منخفض':'عادية'}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><ClipboardList size={17}/> سجل حركات المخزون</h3><span className="moves-muted">{movements.length} عملية مسجلة</span></div>
      {!movements.length?<p className="purchase-empty">لا توجد حركات خروج مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>المقال</th><th>الكمية</th><th>السبب</th><th>الوثيقة</th><th>طريقة الصرف</th><th>توزيع الدفعات</th></tr></thead><tbody>{movements.map(m=><tr key={m.id}><td>{m.date}</td><td><b>{m.name}</b><small>{m.code}</small></td><td>{m.quantity}</td><td>{m.reason}</td><td>{m.document}</td><td>{m.policy}</td><td>{(m.allocations||[]).map(a=><small key={a.lotId}>{a.lot}: {a.quantity} · {a.expiry||'بدون تاريخ'}</small>)}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote"><CheckCircle2 size={13}/> سجل الحركات تراكمي ولا تُحذف منه العمليات السابقة. هذا المخزون محفوظ محلياً على جهاز المشتريات فقط، ولا تتم مزامنته مع جهاز المبيعات.</p>
  </div></LanguageBoundary>;
}
