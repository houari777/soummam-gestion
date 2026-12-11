import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {Route,Plus,Save,Truck,Users,MapPin,CheckCircle2,AlertTriangle,Download,Printer,Wallet} from 'lucide-react';
import {escapeHtml} from './lib/phase1.js';
import {orderAlreadyRouted,routeResourceConflict,validateDeliveredLines,validateDocumentDate,planRouteCollectionPosting} from './lib/phase2.js';
import {readData as read, recordAudit, writeData, writeMany} from './lib/data.js';
import {can} from './lib/access.js';
import {cancelRoute,isCancelled} from './lib/phase3.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, todayAlgiers, newId } from './lib/phase5.js';
const today = todayAlgiers;
const money = formatMoney;
export default function DeliveryRoutes({language='ar',actor}){
 const canWrite=can(actor?.role,'sales.write');
 const canCancel=can(actor?.role,'sales.cancel');
 const canExport=can(actor?.role,'export.sensitive');
 const [pendingCancel,setPendingCancel]=useState(null);
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [vehicles]=useState(()=>read('soummam-sales-vehicles-v1',[]));
 const [drivers]=useState(()=>read('soummam-sales-drivers-v1',[]));
 const [routes,setRoutes]=useState(()=>read('soummam-delivery-routes-v1',[]));
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments,setPayments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [creditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [date,setDate]=useState(today());
 const [driverId,setDriverId]=useState('');
 const [vehicleId,setVehicleId]=useState('');
 const [selectedOrders,setSelectedOrders]=useState([]);
 const [activeId,setActiveId]=useState('');
 const [notice,setNotice]=useState('أنشئ جولة يومية ثم رتّب زيارات الزبائن وسجّل نتيجة كل تسليم.');
 const persist=(next,audit)=>{if(!writeData('soummam-delivery-routes-v1',next,undefined,audit?{audit}:{})){setNotice('تعذر حفظ برنامج التوزيع. تحقق من مساحة التخزين.');return false}setRoutes(next);setNotice('تم حفظ برنامج التوزيع محلياً على هذا الحاسوب.');return true};
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const driver=id=>drivers.find(d=>String(d.id)===String(id));
 const vehicle=id=>vehicles.find(v=>String(v.id)===String(id));
 const available=orders.filter(o=>['Préparée','Chargée'].includes(o.status));
 const active=routes.find(r=>String(r.id)===String(activeId))||routes[0];
 const eligible=available.filter(o=>!orderAlreadyRouted(routes,o.id));
 const createRoute=()=>{
  const chosen=orders.filter(o=>selectedOrders.some(id=>String(id)===String(o.id)));
  if(!driverId||!vehicleId||!chosen.length){setNotice('اختر السائق والسيارة وطلبية واحدة على الأقل.');return}
  if(validateDocumentDate(date,{today:today(),allowFutureDays:366})){setNotice('تاريخ الجولة غير صحيح أو بعيد جداً في المستقبل.');return}
  if(chosen.some(o=>!['Préparée','Chargée'].includes(o.status))){setNotice('لا يمكن إضافة طلبية غير محضّرة إلى الجولة.');return}
  if(chosen.some(o=>orderAlreadyRouted(routes,o.id))){setNotice('إحدى الطلبيات موجودة بالفعل في جولة أخرى ولم تُسلَّم بعد أو سُلّمت. لا يمكن إدخالها مرتين.');return}
  const conflict=routeResourceConflict(routes,{date,driverId,vehicleId});
  if(conflict.driver||conflict.vehicle){setNotice(conflict.driver&&conflict.vehicle?'السائق والمركبة محجوزان في جولة مفتوحة في نفس التاريخ.':conflict.driver?'السائق محجوز في جولة مفتوحة في نفس التاريخ.':'المركبة محجوزة في جولة مفتوحة في نفس التاريخ.');return}
  const id=newId();
  const route={id,number:'TR-'+newId().replace(/-/g,'').slice(-7).toUpperCase(),date,driverId,vehicleId,status:'Planifiée',createdAt:new Date().toISOString(),stops:chosen.map((o,index)=>({id:newId(),orderId:o.id,orderNumber:o.number,customerId:o.customerId,sequence:index+1,status:'À livrer',actualLines:(o.lines||[]).map((l,i)=>({lineIndex:i,code:l.code,name:l.name,ordered:Number(l.quantity)||0,delivered:Number(l.quantity)||0})),collected:'',paymentMethod:'Espèces',notes:''}))};
  if(persist([route,...routes],{action:'route.created',entity:'delivery-route',entityId:id,details:{number:route.number,stops:route.stops.length}})){setActiveId(String(id));setSelectedOrders([]);}
 };
 const updateStop=(routeId,stopId,patch)=>{
  if(patch.collected!==undefined&&patch.collected!==''&&(!Number.isFinite(Number(patch.collected))||Number(patch.collected)<0)){setNotice('المبلغ المحصّل لا يمكن أن يكون سالباً.');return}
  const route=routes.find(r=>r.id===routeId),stop=route?.stops.find(s=>s.id===stopId);
  if(stop?.collectionPaymentId&&(patch.collected!==undefined||patch.paymentMethod!==undefined)){setNotice('هذا التحصيل رُحّل إلى الفاتورة ولا يمكن تعديله من الجولة.');return}
  if(patch.status&&['Livré','Partiel'].includes(patch.status)&&stop){
   const errors=validateDeliveredLines(stop.actualLines,{allowOverDelivery:Boolean(stop.overDeliveryConfirmed)});
   if(errors.length){setNotice('كميات التسليم غير صحيحة: لا سالبة ولا فوق المطلوب دون تأكيد موثق.');return}
  }
  const next=routes.map(r=>r.id!==routeId?r:{...r,stops:r.stops.map(s=>s.id!==stopId?s:{...s,...patch,updatedAt:new Date().toISOString()}),updatedAt:new Date().toISOString()});
  persist(next);
 };
 const reorder=(route,idx,dir)=>{
  const to=idx+dir;if(to<0||to>=route.stops.length)return;
  const stops=[...route.stops];[stops[idx],stops[to]]=[stops[to],stops[idx]];
  persist(routes.map(r=>r.id===route.id?{...r,stops:stops.map((s,i)=>({...s,sequence:i+1}))}:r));
 };
 const updateQty=(route,stop,lineIndex,value)=>{
  const stopData=route.stops.find(s=>s.id===stop.id);
  const line=stopData.actualLines[lineIndex];
  const delivered=Number(value);
  if(value!==''&&(!Number.isFinite(delivered)||delivered<0)){setNotice('الكمية المسلّمة لا يمكن أن تكون سالبة.');return}
  let overDeliveryConfirmed=Boolean(stopData.overDeliveryConfirmed);
  if(Number.isFinite(delivered)&&delivered>Number(line.ordered)){
   if(!window.confirm('الكمية المسلّمة ('+delivered+') أكبر من المطلوبة ('+line.ordered+') لطلبية '+stopData.orderNumber+'. تأكيد التسليم الزائد وتوثيقه في الجولة؟')){setNotice('لم يُسجَّل التسليم الزائد دون تأكيد.');return}
   overDeliveryConfirmed=true;
  }
  const actualLines=stopData.actualLines.map((l,i)=>i===lineIndex?{...l,delivered:value}:l);
  updateStop(route.id,stop.id,{actualLines,overDeliveryConfirmed});
 };
 const finishRoute=route=>{
  const open=route.stops.filter(s=>s.status==='À livrer').length;
  if(open){setNotice('هناك زيارات لم تسجل نتيجتها بعد. عالجها قبل إغلاق الجولة.');return}
  const badLines=route.stops.some(s=>validateDeliveredLines(s.actualLines,{allowOverDelivery:Boolean(s.overDeliveryConfirmed)}).length);
  if(badLines){setNotice('كميات تسليم غير صحيحة في إحدى الزيارات. صححها قبل إغلاق الجولة.');return}
  const plan=planRouteCollectionPosting(route,{invoices,payments,creditNotes});
  if(!plan.ok){
   const first=plan.errors[0];
   setNotice(first.code==='collection-no-invoice'?'لا يمكن إغلاق الجولة: توجد تحصيلات لطلبية '+first.orderNumber+' دون فاتورة صادرة. أصدر الفاتورة أولاً حتى يُرحَّل التحصيل إلى سجل الفواتير ولا يضيع أو يتكرر.'
    :first.code==='collection-over-balance'?'لا يمكن إغلاق الجولة: تحصيل طلبية '+first.orderNumber+' يتجاوز رصيد فاتورتها المتبقي ('+money(first.balance)+'). صحح المبلغ.'
    :first.code==='collection-no-method'?'اختر طريقة تحصيل صحيحة لطلبية '+first.orderNumber+' قبل إغلاق الجولة.'
    :'لا يمكن ترحيل تحصيل زيارة غير مسلّمة (طلبية '+first.orderNumber+').');
   return;
  }
  const finished={...plan.nextRoute,status:'Terminée',finishedAt:new Date().toISOString()};
  const nextRoutes=routes.map(r=>r.id===route.id?finished:r);
  const nextPayments=[...plan.paymentsToCreate,...payments];
  if(!writeMany([['soummam-delivery-routes-v1',nextRoutes],['soummam-sales-payments-v1',nextPayments]],undefined,{audit:{action:'route.finished',entity:'delivery-route',entityId:route.id,details:{number:route.number,collectionsPosted:plan.paymentsToCreate.length}}})){setNotice('تعذر إغلاق الجولة وترحيل التحصيلات، ولم يُسجَّل شيء. تحقق من مساحة التخزين.');return}
  setRoutes(nextRoutes);setPayments(nextPayments);
  setNotice(plan.paymentsToCreate.length?'أُغلقت الجولة ورُحّلت '+plan.paymentsToCreate.length+' عملية تحصيل إلى سجل فواتير الزبائن.':'أُغلقت الجولة دون تحصيلات للترحيل.');
 };
 const routeStats=route=>({done:route.stops.filter(s=>['Livré','Partiel'].includes(s.status)).length,failed:route.stops.filter(s=>s.status==='Échec').length,collected:route.stops.reduce((n,s)=>n+Number(s.collected||0),0)});
 const exportRoute=route=>{if(!canExport){setNotice('تصدير الجولة مقصور على المالك.');return}recordAudit({action:'export.sensitive',entity:'delivery-route',entityId:route.id,details:{number:route.number}});
  const payload={route:route.number,date:route.date,driver:driver(route.driverId)?.name||'',vehicle:vehicle(route.vehicleId)?.registration||'',stops:route.stops.map(s=>({sequence:s.sequence,order:s.orderNumber,customer:customer(s.customerId)?.name||'',address:customer(s.customerId)?.address||'',status:s.status,quantities:s.actualLines,collected:Number(s.collected||0),paymentMethod:s.paymentMethod,notes:s.notes}))};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='tournee-'+route.number+'.json';a.click();URL.revokeObjectURL(url);setNotice('تم تصدير تقرير الجولة بصيغة JSON.');
 };
 const printRoute=route=>{const rows=route.stops.map(s=>'<tr><td>'+escapeHtml(s.sequence)+'</td><td>'+escapeHtml(s.orderNumber)+'</td><td>'+escapeHtml(customer(s.customerId)?.name||'')+'</td><td>'+escapeHtml(customer(s.customerId)?.address||'')+'</td><td>'+escapeHtml(s.status)+'</td></tr>').join('');const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة الجولة.');return}w.document.write('<html><head><meta charset="utf-8"><title>'+escapeHtml(route.number)+'</title><style>body{font-family:Arial;padding:24px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #dce8f0;padding:8px;text-align:left}h1{color:#0a2a44}</style></head><body><h1>SOUMMAM GESTION — Feuille de tournée</h1><p>'+escapeHtml(route.number)+' · '+escapeHtml(route.date)+' · '+escapeHtml(driver(route.driverId)?.name||'')+' · '+escapeHtml(vehicle(route.vehicleId)?.registration||'')+'</p><table><thead><tr><th>Ordre</th><th>Commande</th><th>Client</th><th>Adresse</th><th>Statut</th></tr></thead><tbody>'+rows+'</tbody></table><script>window.onload=()=>window.print()</script></body></html>');w.document.close()};
 const doCancelRoute=reason=>{
  if(!pendingCancel)return;
  const result=cancelRoute(routes,pendingCancel.id,{reason,actor});
  if(!result.ok){setNotice(result.error==='route-has-deliveries'?'لا يمكن إلغاء جولة فيها تسليم أو تحصيل مسجل. صحّح عبر إلغاء الفاتورة/التحصيل الموثق.':result.error==='route-finished'?'الجولة منتهية ولا تُلغى.':'تعذر إلغاء الجولة.');setPendingCancel(null);return}
  if(persist(result.routes,{action:'route.cancelled',entity:'delivery-route',entityId:pendingCancel.id,reason,details:{number:pendingCancel.number}}))setNotice('أُلغيت الجولة '+pendingCancel.number+' إلغاءً موثقًا، وعادت طلبياتها متاحة لجولة جديدة.');
  setPendingCancel(null);
 };
 const stats=active?routeStats(active):null;
 return <LanguageBoundary language={language}><div className="routes-wrap">
  <div className="routes-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>الجولات المسجلة</small><b>{routes.length}</b></div><div><small>زيارات الجولة المختارة</small><b>{active?.stops.length||0}</b></div><div><small>زيارات ناجحة</small><b>{stats?.done||0}</b></div><div><small>تحصيلات الجولة</small><b>{money(stats?.collected||0)}</b></div></div>
  {canWrite&&<section className="purchase-panel"><h3><Plus size={17}/> إعداد جولة توزيع جديدة</h3>
   <div className="routes-create-grid">
    <label>تاريخ الجولة<input type="date" value={date} onChange={e=>{setDate(e.target.value);setSelectedOrders([])}}/></label>
    <label>السائق<select value={driverId} onChange={e=>setDriverId(e.target.value)}><option value="">اختر السائق</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <label>المركبة<select value={vehicleId} onChange={e=>setVehicleId(e.target.value)}><option value="">اختر المركبة</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.registration} {v.label||''}</option>)}</select></label>
   </div>
   <h4>الطلبيات المتاحة للجولة</h4>
   {!eligible.length?<EmptyState>لا توجد طلبيات محضّرة متاحة (غير موجودة في جولة أخرى). حضّر الطلبية أولاً وسجّل السائق والمركبة في وحدة البائعين والسيارات.</EmptyState>:<div className="routes-order-picks">{eligible.map(o=><label key={o.id}><input type="checkbox" checked={selectedOrders.some(id=>String(id)===String(o.id))} onChange={e=>setSelectedOrders(old=>e.target.checked?[...old,o.id]:old.filter(id=>String(id)!==String(o.id)))}/><span><b>{o.number}</b><small>{customer(o.customerId)?.name||'زبون'} · {money(o.total)}</small></span><em>{o.status}</em></label>)}</div>}
   <button className="purchase-primary" disabled={!selectedOrders.length||!driverId||!vehicleId} onClick={createRoute}><Route size={14}/> إنشاء الجولة وترتيب الزيارات</button>
  </section>}
  <section className="purchase-panel"><div className="purchase-list-head"><h3><Truck size={17}/> سجل جولات التوزيع</h3><select className="routes-select" value={activeId||String(routes[0]?.id||'')} onChange={e=>setActiveId(e.target.value)}><option value="">اختر جولة</option>{routes.map(r=><option key={r.id} value={r.id}>{r.number} · {r.date} · {driver(r.driverId)?.name||'سائق'}</option>)}</select></div>
   {!routes.length?<EmptyState>لم يتم إنشاء أي جولة بعد.</EmptyState>:active&&<><div className="routes-summary"><b>{active.number}</b><span>{active.date}</span><span><Users size={13}/> {driver(active.driverId)?.name||'—'}</span><span><Truck size={13}/> {vehicle(active.vehicleId)?.registration||'—'}</span><span className={'purchase-status '+(isCancelled(active)?'cancelled':'checked')}>{active.status}</span>{isCancelled(active)&&<small>سبب الإلغاء: {active.cancellationReason}</small>}<div className="routes-actions">{canExport&&<button className="billing-action" onClick={()=>exportRoute(active)}><Download size={13}/> تصدير</button>}<button className="billing-action" onClick={()=>printRoute(active)}><Printer size={13}/> طباعة</button>{canWrite&&active.status!=='Terminée'&&!isCancelled(active)&&<button className="purchase-primary" onClick={()=>finishRoute(active)}><CheckCircle2 size={13}/> إنهاء الجولة</button>}{canCancel&&active.status!=='Terminée'&&!isCancelled(active)&&<button className="billing-action danger-action" onClick={()=>setPendingCancel(active)}>إلغاء موثق</button>}</div></div>
    <div className="routes-stops">{active.stops.map((stop,index)=><article className="routes-stop" key={stop.id}><div className="routes-stop-head"><span className="routes-sequence">{index+1}</span><div><b>{customer(stop.customerId)?.name||'زبون غير معروف'}</b><small>{stop.orderNumber} · {customer(stop.customerId)?.address||'لا يوجد عنوان مسجل'}</small></div><div className="routes-ordering"><button disabled={!canWrite||index===0||active.status==='Terminée'||isCancelled(active)} onClick={()=>reorder(active,index,-1)}>↑</button><button disabled={!canWrite||index===active.stops.length-1||active.status==='Terminée'||isCancelled(active)} onClick={()=>reorder(active,index,1)}>↓</button></div></div>
      <div className="routes-stop-body"><label>نتيجة الزيارة<select disabled={!canWrite||active.status==='Terminée'||isCancelled(active)} value={stop.status} onChange={e=>updateStop(active.id,stop.id,{status:e.target.value})}><option>À livrer</option><option>Livré</option><option>Partiel</option><option>Échec</option><option>Annulée</option></select></label><label>المبلغ المحصّل (DA)<input disabled={!canWrite||active.status==='Terminée'||isCancelled(active)||Boolean(stop.collectionPaymentId)} type="number" min="0" step="0.01" value={stop.collected} onChange={e=>updateStop(active.id,stop.id,{collected:e.target.value})}/></label><label>طريقة التحصيل<select disabled={!canWrite||active.status==='Terminée'||isCancelled(active)} value={stop.paymentMethod} onChange={e=>updateStop(active.id,stop.id,{paymentMethod:e.target.value})}><option>Espèces</option><option>Chèque</option><option>Virement</option><option>Versement CCP</option><option>Non payé</option></select></label></div>
      <div className="routes-quantities"><b>الكميات المسلّمة فعلياً</b>{stop.actualLines.map((line,i)=><label key={line.code+'-'+i}><span>{line.name}<small>{line.code} · مطلوب: {line.ordered}</small></span><input disabled={!canWrite||active.status==='Terminée'||isCancelled(active)} type="number" min="0" max={line.ordered} step="0.01" value={line.delivered} onChange={e=>updateQty(active,stop,i,e.target.value)}/></label>)}</div>
      <label className="routes-notes">ملاحظات الزيارة<input disabled={!canWrite||active.status==='Terminée'||isCancelled(active)} value={stop.notes} onChange={e=>updateStop(active.id,stop.id,{notes:e.target.value})} placeholder="سبب عدم التسليم أو تفاصيل إضافية"/></label>
    </article>)}</div>
   </>}
  </section>
  <CancelDialog language={language} open={Boolean(pendingCancel)} title="إلغاء جولة إلغاءً موثقًا؟" message="ستبقى الجولة في السجل موسومة ملغاة مع السبب، وتعود طلبياتها متاحة. لا يمكن إلغاء جولة فيها تسليم أو تحصيل مسجل." confirmLabel="تأكيد إلغاء الجولة" cancelLabel="تراجع" reasonLabel="سبب الإلغاء (إلزامي)" reasonPlaceholder="مثال: عطل مركبة / تأجيل التوزيع" onCancel={()=>setPendingCancel(null)} onConfirm={doCancelRoute}/>
  <p className="purchase-footnote">عند إنهاء الجولة تُرحَّل المبالغ المحصّلة تلقائياً إلى سجل تحصيلات فواتير الزبائن، ولا تُغلق الجولة إذا لم توجد فاتورة أو تجاوز التحصيل رصيدها. لا تخصم هذه الوحدة المخزون تلقائياً.</p>
 </div></LanguageBoundary>;
}
