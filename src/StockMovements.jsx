import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { productDisplayName } from './lib/i18n.js';
import {ArrowDownToLine,AlertTriangle,CheckCircle2,ClipboardList,Package,RefreshCw} from 'lucide-react';
import {allocateLots} from './lib/phase1.js';
import {validateDocumentDate} from './lib/phase2.js';
import {readData as read, writeMany} from './lib/data.js';
import {can} from './lib/access.js';
import {cancelStockMovement,isCancelled} from './lib/phase3.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, todayAlgiers, addDays, newId } from './lib/phase5.js';

const money = formatMoney;
const today = todayAlgiers;

export default function StockMovements({language='ar',actor}){
  const canWrite=can(actor?.role,'purchases.write');
  const canCancel=can(actor?.role,'purchases.cancel');
  const [pendingCancel,setPendingCancel]=useState(null);
  const [lots,setLots]=useState(()=>read('soummam-stock-lots-v1',[]));
  const [movements,setMovements]=useState(()=>read('soummam-stock-movements-v1',[]));
  const [policy,setPolicy]=useState('FEFO');
  const [form,setForm]=useState({code:'',quantity:'1',reason:'Préparation commande',document:'',date:today(),notes:''});
  const [notice,setNotice]=useState('Les sorties sont manuelles et traçables. Le stock de ce poste reste indépendant de l’autre ordinateur.');
  const [catalogue]=useState(()=>read('soummam-nomenclature-v1',[]));
  const nameOf=(code,fallback)=>productDisplayName(catalogue.find(p=>p.code===code)||fallback,language);
  const products=useMemo(()=>[...new Map(lots.map(l=>[l.code,{code:l.code,name:l.name,nameAr:l.nameAr,nameFr:l.nameFr,unit:l.unit||'Carton'}])).values()], [lots]);
  const available=lots.reduce((s,l)=>s+Math.max(0,Number(l.remaining)||0),0);
  const lowLots=lots.filter(l=>Number(l.remaining)>0&&Number(l.remaining)<=5);
  const expired=lots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry<today());
  const nearExpiry=lots.filter(l=>Number(l.remaining)>0&&l.expiry&&l.expiry>=today()&&l.expiry<=addDays(todayAlgiers(), 30));
  const persistPair=(entries,audit)=>{
    if(!writeMany(entries.map(([key,value])=>[key,value]),undefined,audit?{audit}:{}))return false;
    entries.forEach(([,value,setter])=>setter(value));
    return true;
  };
  const issue=()=>{
    const qty=Number(form.quantity);
    if(!form.code||!Number.isFinite(qty)||qty<=0||!form.reason||!form.document.trim()){
      setNotice('حدد المقال والكمية والسبب ورقم الوثيقة قبل تسجيل الخروج.');return;
    }
    if(validateDocumentDate(form.date,{today:today()})){setNotice('تاريخ الخروج غير صحيح أو في المستقبل.');return;}
    const result=allocateLots(lots,{code:form.code,quantity:qty,policy,today:today()});
    if(!result.ok){
      const unit=products.find(p=>p.code===form.code)?.unit||'وحدة';
      if(result.expiredQuantity>0){
        setNotice(language==='fr'
          ? 'Sortie refusée : '+result.expiredQuantity+' '+unit+' en lots périmés sont bloqués et ne peuvent pas être sortis. Quantité disponible (non périmée) : '+result.available+' '+unit+'.'
          : 'تم رفض الخروج: توجد '+result.expiredQuantity+' '+unit+' في دفعات منتهية الصلاحية محظور صرفها. الكمية المتاحة غير المنتهية: '+result.available+' '+unit+'.');
      }else{
        setNotice('الكمية المطلوبة أكبر من المتوفر. المتاح: '+result.available+' '+unit);
      }
      return;
    }
    const deductions=result.allocations;
    const movement={id:newId(),type:'SORTIE',code:form.code,name:products.find(p=>p.code===form.code)?.name||form.code,quantity:qty,reason:form.reason,document:form.document.trim(),date:form.date,notes:form.notes,policy,allocations:deductions,createdAt:new Date().toISOString()};
    const saved=persistPair([
      ['soummam-stock-lots-v1',result.nextLots,setLots],
      ['soummam-stock-movements-v1',[movement,...movements],setMovements],
    ],{action:'stock-movement.created',entity:'stock-movement',entityId:movement.id,details:{document:movement.document,code:movement.code,quantity:movement.quantity,policy}});
    if(!saved){setNotice(language==='fr'?'Échec de l\'enregistrement de la sortie. Aucune quantité n\'a été déduite ; vérifiez l\'espace de stockage.':'تعذر حفظ الخروج، ولم تُخصم أي كمية. تحقق من مساحة التخزين ثم أعد المحاولة.');return;}
    setForm({...form,quantity:'1',document:'',notes:''});
    setNotice('تم تسجيل الخروج بنجاح وتوزيع الكمية على '+deductions.length+' دفعة وفق '+policy+'.');
  };
  const doCancelMovement=reason=>{
    if(!pendingCancel)return;
    const result=cancelStockMovement(movements,lots,pendingCancel.id,{reason,actor});
    if(!result.ok){
      setNotice(result.error==='already-cancelled'?'هذه الحركة ملغاة مسبقًا.'
        :result.error==='adjustment-already-issued'?'لا يمكن عكس تسوية الإدخال: جزء من الكمية المضافة صُرف بالفعل. سوِّ الفرق بجرد جديد موثق.'
        :'تعذر عكس هذه الحركة.');
      setPendingCancel(null);return;
    }
    const saved=writeMany([
      ['soummam-stock-lots-v1',result.lots],
      ['soummam-stock-movements-v1',result.movements],
    ],undefined,{audit:{action:'stock-movement.cancelled',entity:'stock-movement',entityId:pendingCancel.id,reason,details:{document:pendingCancel.document,code:pendingCancel.code,quantity:pendingCancel.quantity}}});
    if(!saved){setNotice('تعذر حفظ العكس، ولم تتغير الدفعات. تحقق من مساحة التخزين.');setPendingCancel(null);return;}
    setLots(result.lots);setMovements(result.movements);
    setNotice('عُكست الحركة عكسًا موثقًا: عادت الكميات إلى دفعاتها الأصلية وبقيت الحركة الأصلية في السجل مع قيد العكس.');
    setPendingCancel(null);
  };
  return <LanguageBoundary language={language}><div className="moves-wrap">
    <div className="moves-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    <div className="moves-stats">
      <div><small>الكمية المتبقية في الدفعات</small><strong>{available.toLocaleString('fr-FR')}</strong></div>
      <div><small>دفعات منتهية الصلاحية</small><strong className={expired.length?'moves-danger':''}>{expired.length}</strong></div>
      <div><small>تنتهي خلال 30 يوماً</small><strong className={nearExpiry.length?'moves-warn':''}>{nearExpiry.length}</strong></div>
      <div><small>دفعات منخفضة (≤ 5)</small><strong>{lowLots.length}</strong></div>
    </div>
    {canWrite&&<section className="purchase-panel">
      <h3><ArrowDownToLine size={17}/> تسجيل خروج مخزني</h3>
      <p className="moves-help">كل خروج يتطلب سبباً ورقم وثيقة. يخصم النظام الكمية من الدفعات تلقائياً ولا يسمح بالمخزون السالب.</p>
      <div className="moves-form">
        <label>المقال<select value={form.code} onChange={e=>setForm({...form,code:e.target.value})}><option value="">اختر المقال</option>{products.map(p=><option key={p.code} value={p.code}>{p.code} — {nameOf(p.code,p)}</option>)}</select></label>
        <label>الكمية<input type="number" min="0.01" step="0.01" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/></label>
        <label>طريقة الصرف<select value={policy} onChange={e=>setPolicy(e.target.value)}><option value="FEFO">FEFO — الأقرب انتهاءً أولاً</option><option value="FIFO">FIFO — الأقدم استلاماً أولاً</option></select></label>
        <label>سبب الخروج<select value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}><option>Préparation commande</option><option>Chargement véhicule</option><option>Vente comptoir</option><option>Retour fournisseur</option><option>Casse / perte</option><option>Correction inventaire</option><option>Autre</option></select></label>
        <label>رقم الوثيقة / الطلب<input value={form.document} onChange={e=>setForm({...form,document:e.target.value})} placeholder="مثال: BL-2026-014"/></label>
        <label>تاريخ العملية<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
        <label className="moves-wide">ملاحظات<input value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})} placeholder="ملاحظات اختيارية"/></label>
      </div>
      <div className="moves-submit"><button className="purchase-primary" onClick={issue}><ArrowDownToLine size={15}/> تأكيد الخروج وتحديث الدفعات</button></div>
    </section>}
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><Package size={17}/> الدفعات والتنبيهات</h3><span className="moves-muted">تاريخ اليوم: {today()}</span></div>
      {!lots.length?<EmptyState>لا توجد دفعات بعد. سجّل فاتورة مورد ثم نفّذ عملية الاستلام.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المقال</th><th>الدفعة</th><th>الاستلام</th><th>الصلاحية</th><th>المتبقي</th><th>الحالة</th></tr></thead><tbody>{lots.map(l=><tr key={l.id}><td><b>{nameOf(l.code,l)}</b><small>{l.code}</small></td><td>{l.lot||'—'}</td><td>{String(l.receivedAt||'').slice(0,10)||'—'}</td><td>{l.expiry||'—'}</td><td><b>{l.remaining} {l.unit}</b></td><td>{Number(l.remaining)<=0?'نفدت':l.expiry&&l.expiry<today()?'منتهية':l.expiry&&l.expiry<=addDays(todayAlgiers(), 30)?'قريبة الانتهاء':Number(l.remaining)<=5?'مخزون منخفض':'عادية'}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><ClipboardList size={17}/> سجل حركات المخزون</h3><span className="moves-muted">{movements.length} عملية مسجلة</span></div>
      {!movements.length?<EmptyState>لا توجد حركات خروج مسجلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>المقال</th><th>الكمية</th><th>السبب</th><th>الوثيقة</th><th>طريقة الصرف</th><th>توزيع الدفعات</th><th>الحالة / إجراء</th></tr></thead><tbody>{movements.map(m=><tr key={m.id}><td>{m.date}</td><td><b>{nameOf(m.code,m)}</b><small>{m.code}</small></td><td>{m.quantity}</td><td>{m.reason}</td><td>{m.document}</td><td>{m.policy}</td><td>{(m.allocations||[]).map(a=><small key={a.lotId}>{a.lot}: {a.quantity} · {a.expiry||'بدون تاريخ'}</small>)}</td><td>{isCancelled(m)?<><span className="purchase-status cancelled">Annulé</span><small>سبب الإلغاء: {m.cancellationReason}</small></>:m.type&&m.type.startsWith('ANNULATION')?<span className="purchase-status checked">قيد عكس</span>:canCancel&&['SORTIE','AJUSTEMENT_SORTIE','AJUSTEMENT_ENTREE'].includes(m.type)?<button className="billing-action danger-action" onClick={()=>setPendingCancel(m)}>عكس موثق</button>:'—'}</td></tr>)}</tbody></table></div>}
    </section>
    <CancelDialog language={language} open={Boolean(pendingCancel)} title="عكس حركة مخزون عكسًا موثقًا؟" message="ستعود الكميات إلى دفعاتها الأصلية (أو تُخصم من دفعة التسوية)، وتبقى الحركة الأصلية في السجل موسومة ملغاة مع قيد عكس جديد. لا يُحذف أي سجل." confirmLabel="تأكيد العكس الموثق" cancelLabel="تراجع" reasonLabel="سبب العكس (إلزامي)" reasonPlaceholder="مثال: خروج مسجل بالخطأ / كمية غير صحيحة" onCancel={()=>setPendingCancel(null)} onConfirm={doCancelMovement}/>
    <p className="purchase-footnote"><CheckCircle2 size={13}/> سجل الحركات تراكمي ولا تُحذف منه العمليات السابقة. هذا المخزون محفوظ محلياً على جهاز المشتريات فقط، ولا تتم مزامنته مع جهاز المبيعات.</p>
  </div></LanguageBoundary>;
}
