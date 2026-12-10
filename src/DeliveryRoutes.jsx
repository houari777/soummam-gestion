import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {money,esc,deliveryNoteBody,printPages} from './printDocs.js';
import {Route,Plus,Truck,Users,CheckCircle2,AlertTriangle,Download,Printer} from 'lucide-react';

const ROUTES_KEY='soummam-delivery-routes-v1';
const PAYMENTS_KEY='soummam-sales-payments-v1';

export default function DeliveryRoutes({language='ar'}){
 const [orders]=useState(()=>readKey('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>readKey('soummam-sales-customers-v1',[]));
 const [vehicles]=useState(()=>readKey('soummam-sales-vehicles-v1',[]));
 const [drivers]=useState(()=>readKey('soummam-sales-drivers-v1',[]));
 const [invoices]=useState(()=>readKey('soummam-sales-invoices-v1',[]));
 const [routes,setRoutes]=useState(()=>readKey(ROUTES_KEY,[]));
 const [payments,setPayments]=useState(()=>readKey(PAYMENTS_KEY,[]));
 const [date,setDate]=useState(localDay());
 const [driverId,setDriverId]=useState('');
 const [vehicleId,setVehicleId]=useState('');
 const [selectedOrders,setSelectedOrders]=useState([]);
 const [activeId,setActiveId]=useState('');
 const [notice,setNotice]=useState('أنشئ جولة يومية ثم رتّب زيارات الزبائن وسجّل نتيجة كل تسليم.');

 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const driver=id=>drivers.find(d=>String(d.id)===String(id));
 const vehicle=id=>vehicles.find(v=>String(v.id)===String(id));
 const available=orders.filter(o=>['Préparée','Chargée'].includes(o.status));
 const active=routes.find(r=>String(r.id)===String(activeId))||routes[0];
 const eligible=available.filter(o=>!routes.some(r=>r.date===date&&r.stops.some(s=>String(s.orderId)===String(o.id)&&s.status!=='Annulée')));

 const save=(nextRoutes,nextPayments)=>{
  if(isCorrupted(ROUTES_KEY)||isCorrupted(PAYMENTS_KEY)){
   setNotice('بيانات الجولات أو التحصيلات تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return false;
  }
  if(!writeKeys([[ROUTES_KEY,nextRoutes],[PAYMENTS_KEY,nextPayments]])){
   setNotice('تعذر حفظ برنامج التوزيع. لم يتم تغيير أي بيانات. تحقق من مساحة التخزين.');return false;
  }
  setRoutes(nextRoutes);setPayments(nextPayments);
  setNotice('تم حفظ برنامج التوزيع محلياً على هذا الجهاز.');
  return true;
 };

 // Each stop with a collected amount has exactly one ROUTE payment; it is replaced on every change.
 const paymentForStop=(route,stop,collectedAmount)=>{
  const invoice=invoices.find(i=>String(i.orderId)===String(stop.orderId));
  return {id:'R-'+stop.id,source:'ROUTE',routeId:route.id,stopId:stop.id,orderId:stop.orderId,customerId:stop.customerId,invoiceId:invoice?invoice.id:null,invoiceNumber:invoice?invoice.number:'',amount:collectedAmount,date:route.date,method:stop.paymentMethod,createdAt:new Date().toISOString()};
 };
 const withStopPayment=(route,stop,nextPayments)=>{
  const without=nextPayments.filter(p=>!(p.source==='ROUTE'&&String(p.stopId)===String(stop.id)));
  const amount=Number(stop.collected||0);
  return amount>0?[...without,paymentForStop(route,stop,amount)]:without;
 };

 const createRoute=()=>{
  const chosen=orders.filter(o=>selectedOrders.some(id=>String(id)===String(o.id)));
  if(!driverId||!vehicleId||!chosen.length){setNotice('اختر السائق والسيارة وطلبية واحدة على الأقل.');return}
  if(chosen.some(o=>!['Préparée','Chargée'].includes(o.status))){setNotice('لا يمكن إضافة طلبية غير محضّرة إلى الجولة.');return}
  const id=Date.now();
  const route={id,number:'TR-'+String(id).slice(-7),date,driverId,vehicleId,status:'Planifiée',createdAt:new Date().toISOString(),stops:chosen.map((o,index)=>({id:id+index+1,orderId:o.id,orderNumber:o.number,customerId:o.customerId,sequence:index+1,status:'À livrer',actualLines:(o.lines||[]).map((l,i)=>({lineIndex:i,code:l.code,name:l.name,ordered:Number(l.quantity)||0,delivered:Number(l.quantity)||0})),collected:'',paymentMethod:'Espèces',notes:''}))};
  if(save([route,...routes],payments)){setActiveId(String(id));setSelectedOrders([])}
 };

 const updateStop=(route,stopId,patch)=>{
  const nextRoutes=routes.map(r=>r.id!==route.id?r:{...r,stops:r.stops.map(s=>s.id!==stopId?s:{...s,...patch,updatedAt:new Date().toISOString()}),updatedAt:new Date().toISOString()});
  const updatedRoute=nextRoutes.find(r=>r.id===route.id);
  const updatedStop=updatedRoute.stops.find(s=>s.id===stopId);
  save(nextRoutes,withStopPayment(updatedRoute,updatedStop,payments));
 };

 const reorder=(route,idx,dir)=>{
  const to=idx+dir;if(to<0||to>=route.stops.length)return;
  const stops=[...route.stops];[stops[idx],stops[to]]=[stops[to],stops[idx]];
  save(routes.map(r=>r.id===route.id?{...r,stops:stops.map((s,i)=>({...s,sequence:i+1}))}:r),payments);
 };

 const updateQty=(route,stop,lineIndex,value)=>{
  const actualLines=stop.actualLines.map((l,i)=>i===lineIndex?{...l,delivered:value}:l);
  updateStop(route,stop.id,{actualLines});
 };

 const finishRoute=route=>{
  const open=route.stops.filter(s=>s.status==='À livrer').length;
  if(open){setNotice('هناك زيارات لم تسجل نتيجتها بعد. عالجها قبل إغلاق الجولة.');return}
  save(routes.map(r=>r.id===route.id?{...r,status:'Terminée',finishedAt:new Date().toISOString()}:r),payments);
 };

 const routeStats=route=>({done:route.stops.filter(s=>['Livré','Partiel'].includes(s.status)).length,failed:route.stops.filter(s=>s.status==='Échec').length,collected:route.stops.reduce((n,s)=>n+Number(s.collected||0),0)});

 const exportRoute=route=>{
  const payload={route:route.number,date:route.date,driver:driver(route.driverId)?.name||'',vehicle:vehicle(route.vehicleId)?.registration||'',stops:route.stops.map(s=>({sequence:s.sequence,order:s.orderNumber,customer:customer(s.customerId)?.name||'',address:customer(s.customerId)?.address||'',status:s.status,quantities:s.actualLines,collected:Number(s.collected||0),paymentMethod:s.paymentMethod,notes:s.notes}))};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='tournee-'+route.number+'.json';a.click();URL.revokeObjectURL(url);setNotice('تم تصدير تقرير الجولة بصيغة JSON.');
 };

 // Route sheet: one table for the driver, listing stops in visiting order.
 const printRoute=route=>{
  const rows=route.stops.map(s=>'<tr><td>'+esc(s.sequence)+'</td><td>'+esc(s.orderNumber)+'</td><td>'+esc(customer(s.customerId)?.name||'')+'</td><td>'+esc(customer(s.customerId)?.address||'')+'</td><td>'+esc(s.status)+'</td></tr>').join('');
  const page='<section style="page-break-after:auto"><h1 style="color:#315a40">SOUMMAM GESTION — Feuille de tournée</h1><p>'+esc(route.number)+' · '+esc(route.date)+' · '+esc(driver(route.driverId)?.name||'')+' · '+esc(vehicle(route.vehicleId)?.registration||'')+'</p><table style="width:100%;border-collapse:collapse" border="1" cellpadding="8"><thead><tr><th>Ordre</th><th>Commande</th><th>Client</th><th>Adresse</th><th>Statut</th></tr></thead><tbody>'+rows+'</tbody></table></section>';
  if(!printPages([page],route.number))setNotice('اسمح بالنوافذ المنبثقة لطباعة الجولة.');
 };

 // Delivery orders for the driver: one BL per stop, in visiting order, each with its barcode.
 const printDeliveryOrders=route=>{
  const pages=route.stops.map(s=>{
   const order=orders.find(o=>String(o.id)===String(s.orderId));
   return order?deliveryNoteBody(order,customer(s.customerId)):null;
  }).filter(Boolean);
  if(!pages.length){setNotice('لا توجد أوامر تسليم لهذه الجولة.');return}
  if(!printPages(pages,'Ordres de livraison '+route.number))setNotice('اسمح بالنوافذ المنبثقة لطباعة أوامر التسليم.');
 };

 const stats=active?routeStats(active):null;
 return <LanguageBoundary language={language}><div className="routes-wrap">
  <div className="routes-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>الجولات المسجلة</small><b>{routes.length}</b></div><div><small>زيارات الجولة المختارة</small><b>{active?.stops.length||0}</b></div><div><small>زيارات ناجحة</small><b>{stats?.done||0}</b></div><div><small>تحصيلات الجولة</small><b>{money(stats?.collected||0)}</b></div></div>
  <section className="purchase-panel"><h3><Plus size={17}/> إعداد جولة توزيع جديدة</h3>
   <div className="routes-create-grid">
    <label>تاريخ الجولة<input type="date" value={date} onChange={e=>{setDate(e.target.value);setSelectedOrders([])}}/></label>
    <label>السائق<select value={driverId} onChange={e=>setDriverId(e.target.value)}><option value="">اختر السائق</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <label>المركبة<select value={vehicleId} onChange={e=>setVehicleId(e.target.value)}><option value="">اختر المركبة</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.registration} {v.label||''}</option>)}</select></label>
   </div>
   <h4>الطلبيات المتاحة في هذا التاريخ</h4>
   {!eligible.length?<p className="purchase-empty">لا توجد طلبيات محضّرة متاحة لهذا التاريخ. حضّر الطلبية أولاً وسجّل السائق والمركبة في وحدة البائعين والسيارات.</p>:<div className="routes-order-picks">{eligible.map(o=><label key={o.id}><input type="checkbox" checked={selectedOrders.some(id=>String(id)===String(o.id))} onChange={e=>setSelectedOrders(old=>e.target.checked?[...old,o.id]:old.filter(id=>String(id)!==String(o.id)))}/><span><b>{o.number}</b><small>{customer(o.customerId)?.name||'زبون'} · {money(o.total)}</small></span><em>{o.status}</em></label>)}</div>}
   <button className="purchase-primary" disabled={!selectedOrders.length||!driverId||!vehicleId} onClick={createRoute}><Route size={14}/> إنشاء الجولة وترتيب الزيارات</button>
  </section>
  <section className="purchase-panel"><div className="purchase-list-head"><h3><Truck size={17}/> سجل جولات التوزيع</h3><select className="routes-select" value={activeId||String(routes[0]?.id||'')} onChange={e=>setActiveId(e.target.value)}><option value="">اختر جولة</option>{routes.map(r=><option key={r.id} value={r.id}>{r.number} · {r.date} · {driver(r.driverId)?.name||'سائق'}</option>)}</select></div>
   {!routes.length?<p className="purchase-empty">لم يتم إنشاء أي جولة بعد.</p>:active&&<><div className="routes-summary"><b>{active.number}</b><span>{active.date}</span><span><Users size={13}/> {driver(active.driverId)?.name||'—'}</span><span><Truck size={13}/> {vehicle(active.vehicleId)?.registration||'—'}</span><span className="purchase-status checked">{active.status}</span><div className="routes-actions"><button className="billing-action" onClick={()=>exportRoute(active)}><Download size={13}/> تصدير</button><button className="billing-action" onClick={()=>printRoute(active)}><Printer size={13}/> ورقة الجولة</button><button className="billing-action" onClick={()=>printDeliveryOrders(active)}><Printer size={13}/> أوامر التسليم للسائق</button>{active.status!=='Terminée'&&<button className="purchase-primary" onClick={()=>finishRoute(active)}><CheckCircle2 size={13}/> إنهاء الجولة</button>}</div></div>
    <div className="routes-stops">{active.stops.map((stop,index)=><article className="routes-stop" key={stop.id}><div className="routes-stop-head"><span className="routes-sequence">{index+1}</span><div><b>{customer(stop.customerId)?.name||'زبون غير معروف'}</b><small>{stop.orderNumber} · {customer(stop.customerId)?.address||'لا يوجد عنوان مسجل'}</small></div><div className="routes-ordering"><button disabled={index===0||active.status==='Terminée'} onClick={()=>reorder(active,index,-1)}>↑</button><button disabled={index===active.stops.length-1||active.status==='Terminée'} onClick={()=>reorder(active,index,1)}>↓</button></div></div>
      <div className="routes-stop-body"><label>نتيجة الزيارة<select disabled={active.status==='Terminée'} value={stop.status} onChange={e=>updateStop(active,stop.id,{status:e.target.value})}><option>À livrer</option><option>Livré</option><option>Partiel</option><option>Échec</option></select></label><label>المبلغ المحصّل (DA)<input disabled={active.status==='Terminée'} type="number" min="0" step="0.01" value={stop.collected} onChange={e=>updateStop(active,stop.id,{collected:e.target.value})}/></label><label>طريقة التحصيل<select disabled={active.status==='Terminée'} value={stop.paymentMethod} onChange={e=>updateStop(active,stop.id,{paymentMethod:e.target.value})}><option>Espèces</option><option>Chèque</option><option>Virement</option><option>Versement CCP</option><option>Non payé</option></select></label></div>
      <div className="routes-quantities"><b>الكميات المسلّمة فعلياً</b>{stop.actualLines.map((line,i)=><label key={i}><span>{line.name}<small>{line.code} · مطلوب: {line.ordered}</small></span><input disabled={active.status==='Terminée'} type="number" min="0" max={line.ordered} step="0.01" value={line.delivered} onChange={e=>updateQty(active,stop,i,e.target.value)}/></label>)}</div>
      <label className="routes-notes">ملاحظات الزيارة<input disabled={active.status==='Terminée'} value={stop.notes} onChange={e=>updateStop(active,stop.id,{notes:e.target.value})} placeholder="سبب عدم التسليم أو تفاصيل إضافية"/></label>
    </article>)}</div>
   </>}
  </section>
  <p className="purchase-footnote">التحصيلات المسجلة هنا تُضاف إلى سجل التحصيلات وتُربط بالفاتورة عند إصدارها. لا تخصم هذه الوحدة المخزون تلقائياً. راجع سجل المخزن قبل الإقفال النهائي.</p>
 </div></LanguageBoundary>;
}
