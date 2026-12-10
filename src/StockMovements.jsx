import {useEffect,useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {ArrowDownToLine,AlertTriangle,CheckCircle2,ClipboardList,Package,RefreshCw} from 'lucide-react';

const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
const today=()=>new Date().toISOString().slice(0,10);

export default function StockMovements({language='ar'}){
  const [lots,setLots]=useState(()=>read('soummam-stock-lots-v1',[]));
  const [movements,setMovements]=useState(()=>read('soummam-stock-movements-v1',[]));
  const [policy,setPolicy]=useState('FEFO');
  const [dbBalances,setDbBalances]=useState(null);
  const [dbLots,setDbLots]=useState(null);
  const [dbMovements,setDbMovements]=useState(null);
  const desktopInventory=window.soummamDesktop?.inventory;
  const refreshDatabase=async()=>{if(!desktopInventory)return;try{await desktopInventory.migrateLegacyLots();const [b,l,m]=await Promise.all([desktopInventory.balances(),desktopInventory.lots(1000),desktopInventory.movements(300)]);setDbBalances(b);setDbLots(l);setDbMovements(m)}catch(error){setNotice('تعذر قراءة مخزون SQLite: '+String(error?.message||error))}};
  useEffect(()=>{refreshDatabase()},[]);
  const [form,setForm]=useState({code:'',quantity:'1',reason:'Préparation commande',document:'',date:today(),notes:''});
  const [notice,setNotice]=useState('Les sorties sont manuelles et traçables. Le stock de ce poste reste indépendant de l’autre ordinateur.');
  const visibleLots=dbLots||lots;
  const visibleMovements=dbMovements?dbMovements.map(m=>({id:m.movementId,date:String(m.occurredAt||'').slice(0,10),name:m.name,code:m.code,quantity:m.quantity,reason:m.reason||m.movementType,document:m.documentNumber,policy:m.allocationPolicy||'—',allocations:[{lotId:m.movementId,lot:m.lotNumber,quantity:m.quantity,expiry:m.expiryDate||''}]})):movements;
  const products=useMemo(()=>[...new Map(visibleLots.map(l=>[l.code,{code:l.code,name:l.name,unit:l.unit||'Carton'}])).values()], [visibleLots]);
  const available=dbBalances?dbBalances.reduce((s,l)=>s+Math.max(0,Number(l.available)||0),0):lots.reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0);
  const lowLots=visibleLots.filter(l=>Number(l.remaining)>0&&Number(l.remaining)<=5);
  const expired=visibleLots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry<today());
  const nearExpiry=visibleLots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry>=today()&&l.expiry<=new Date(Date.now()+30*86400000).toISOString().slice(0,10));
  const persist=(key,value,setter)=>{setter(value);try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
  const issue=async()=>{
    const qty=Number(form.quantity);
    if(!form.code||!Number.isFinite(qty)||qty<=0||!form.reason||!form.document.trim()){
      setNotice('حدد المقال والكمية والسبب ورقم الوثيقة قبل تسجيل الخروج.');return;
    }
    if(desktopInventory){
      try{
        await desktopInventory.migrateLegacyLots();
        const product=products.find(p=>p.code===form.code);
        await desktopInventory.upsertItem({code:form.code,name:product?.name||form.code,unit:product?.unit||'Carton'});
        const result=await desktopInventory.issue({documentNumber:form.document.trim(),documentDate:form.date,reason:form.reason+' · '+form.notes,policy,lines:[{code:form.code,quantity:qty}]});
        await refreshDatabase();
        setForm({...form,quantity:'1',document:'',notes:''});
        setNotice('تم تسجيل الخروج في SQLite بنجاح. عدد تخصيصات الدفعات: '+result.allocations.length+'؛ طريقة الصرف: '+policy+'.');
      }catch(error){setNotice('فشل تسجيل الخروج في SQLite: '+String(error?.message||error))}
      return;
    }
    const candidates=visibleLots.filter(l=>l.code===form.code&&Number(l.remaining)>0).sort((a,b)=>{
      if(policy==='FEFO'){
        const ae=a.expiry||'9999-12-31',be=b.expiry||'9999-12-31';
        if(ae!==be)return ae.localeCompare(be);
      }
      return String(a.receivedAt||'').localeCompare(String(b.receivedAt||''));
    });
    const total=candidates.reduce((s,l)=>s+Number(l.remaining||0),0);
    if(qty>total){setNotice('الكمية المطلوبة أكبر من المتوفر. المتاح: '+total+' '+(products.find(p=>p.code===form.code)?.unit||'وحدة'));return;}
    let left=qty;
    const deductions=[];
    const nextLots=visibleLots.map(l=>{
      const candidate=candidates.find(c=>c.id===l.id);
      if(!candidate||left<=0)return l;
      const take=Math.min(Number(l.remaining)||0,left);
      left-=take;
      deductions.push({lotId:l.id,lot:l.lot||'—',expiry:l.expiry||'',quantity:take,unitPrice:Number(l.unitPrice)||0});
      return {...l,remaining:Number(l.remaining)-take};
    });
    const movement={id:Date.now(),type:'SORTIE',code:form.code,name:products.find(p=>p.code===form.code)?.name||form.code,quantity:qty,reason:form.reason,document:form.document.trim(),date:form.date,notes:form.notes,policy,allocations:deductions,createdAt:new Date().toISOString()};
    persist('soummam-stock-lots-v1',nextLots,setLots);
    persist('soummam-stock-movements-v1',[movement,...movements],setMovements);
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
      <p className="moves-help">كل خروج يتطلب سبباً ورقم وثيقة. يخصم النظام الكمية من الدفعات تلقائياً ولا يسمح بالمخزون السالب.</p>
      <div className="moves-form">
        <label>المقال<select value={form.code} onChange={e=>setForm({...form,code:e.target.value})}><option value="">اختر المقال</option>{products.map(p=><option key={p.code} value={p.code}>{p.code} — {p.name}</option>)}</select></label>
        <label>الكمية<input type="number" min="0.01" step="0.01" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/></label>
        <label>طريقة الصرف<select value={policy} onChange={e=>setPolicy(e.target.value)}><option value="FEFO">FEFO — الأقرب انتهاءً أولاً</option><option value="FIFO">FIFO — الأقدم استلاماً أولاً</option></select></label>
        <label>سبب الخروج<select value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}><option>Préparation commande</option><option>Chargement véhicule</option><option>Vente comptoir</option><option>Retour fournisseur</option><option>Casse / perte</option><option>Correction inventaire</option><option>Autre</option></select></label>
        <label>رقم الوثيقة / الطلب<input value={form.document} onChange={e=>setForm({...form,document:e.target.value})} placeholder="مثال: BL-2026-014"/></label>
        <label>تاريخ العملية<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
        <label className="moves-wide">ملاحظات<input value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})} placeholder="ملاحظات اختيارية"/></label>
      </div>
      <div className="moves-submit"><button className="purchase-primary" onClick={issue}><ArrowDownToLine size={15}/> تأكيد الخروج وتحديث الدفعات</button></div>
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><Package size={17}/> الدفعات والتنبيهات</h3><span className="moves-muted">تاريخ اليوم: {today()}</span></div>
      {!visibleLots.length?<p className="purchase-empty">لا توجد دفعات بعد. سجّل فاتورة مورد ثم نفّذ عملية الاستلام.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المقال</th><th>الدفعة</th><th>الاستلام</th><th>الصلاحية</th><th>المتبقي</th><th>الحالة</th></tr></thead><tbody>{visibleLots.map(l=><tr key={l.id}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.lot||'—'}</td><td>{String(l.receivedAt||'').slice(0,10)||'—'}</td><td>{l.expiry||'—'}</td><td><b>{l.remaining} {l.unit}</b></td><td>{Number(l.remaining)<=0?'نفدت':l.expiry&&l.expiry<today()?'منتهية':l.expiry&&l.expiry<=new Date(Date.now()+30*86400000).toISOString().slice(0,10)?'قريبة الانتهاء':Number(l.remaining)<=5?'مخزون منخفض':'عادية'}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><ClipboardList size={17}/> سجل حركات المخزون</h3><span className="moves-muted">{visibleMovements.length} عملية مسجلة</span></div>
      {!visibleMovements.length?<p className="purchase-empty">لا توجد حركات خروج مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>المقال</th><th>الكمية</th><th>السبب</th><th>الوثيقة</th><th>طريقة الصرف</th><th>توزيع الدفعات</th></tr></thead><tbody>{visibleMovements.map(m=><tr key={m.id}><td>{m.date}</td><td><b>{m.name}</b><small>{m.code}</small></td><td>{m.quantity}</td><td>{m.reason}</td><td>{m.document}</td><td>{m.policy}</td><td>{(m.allocations||[]).map(a=><small key={a.lotId}>{a.lot}: {a.quantity} · {a.expiry||'بدون تاريخ'}</small>)}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote"><CheckCircle2 size={13}/> سجل الحركات تراكمي ولا تُحذف منه العمليات السابقة. هذا المخزون محفوظ محلياً على جهاز المشتريات فقط، ولا تتم مزامنته مع جهاز المبيعات.</p>
  </div></LanguageBoundary>;
}
