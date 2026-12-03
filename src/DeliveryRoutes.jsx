import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {Route,Plus,Save,Truck,Users,MapPin,CheckCircle2,AlertTriangle,Download,Printer,Wallet} from 'lucide-react';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f}catch{return f}};
const today=()=>new Date().toISOString().slice(0,10);
const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
export default function DeliveryRoutes({language='ar'}){
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [vehicles]=useState(()=>read('soummam-sales-vehicles-v1',[]));
 const [drivers]=useState(()=>read('soummam-sales-drivers-v1',[]));
 const [routes,setRoutes]=useState(()=>read('soummam-delivery-routes-v1',[]));
 const [date,setDate]=useState(today());
 const [driverId,setDriverId]=useState('');
 const [vehicleId,setVehicleId]=useState('');
 const [selectedOrders,setSelectedOrders]=useState([]);
 const [activeId,setActiveId]=useState('');
 const [notice,setNotice]=useState('أنشئ جولة يومية ثم رتّب زيارات الزبائن وسجّل نتيجة كل تسليم.');
 const persist=next=>{try{localStorage.setItem('soummam-delivery-routes-v1',JSON.stringify(next));setRoutes(next);setNotice('تم حفظ برنامج التوزيع محلياً على هذا الحاسوب.')}catch{setNotice('تعذر حفظ برنامج التوزيع. تحقق من مساحة التخزين.')}};
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const driver=id=>drivers.find(d=>String(d.id)===String(id));
 const vehicle=id=>vehicles.find(v=>String(v.id)===String(id));
 const available=orders.filter(o=>['Préparée','Chargée'].includes(o.status));
 const active=routes.find(r=>String(r.id)===String(activeId))||routes[0];
 const eligible=available.filter(o=>!routes.some(r=>r.date===date&&r.stops.some(s=>String(s.orderId)===String(o.id)&&s.status!=='Annulée')));
 const createRoute=()=>{
  const chosen=orders.filter(o=>selectedOrders.some(id=>String(id)===String(o.id)));
  if(!driverId||!vehicleId||!chosen.length){setNotice('اختر السائق والسيارة وطلبية واحدة على الأقل.');return}
  if(chosen.some(o=>!['Préparée','Chargée'].includes(o.status))){setNotice('لا يمكن إضافة طلبية غير محضّرة إلى الجولة.');return}
  const id=Date.now();
  const route={id,number:'TR-'+String(id).slice(-7),date,driverId,vehicleId,status:'Planifiée',createdAt:new Date().toISOString(),stops:chosen.map((o,index)=>({id:id+index+1,orderId:o.id,orderNumber:o.number,customerId:o.customerId,sequence:index+1,status:'À livrer',actualLines:(o.lines||[]).map((l,i)=>({lineIndex:i,code:l.code,name:l.name,ordered:Number(l.quantity)||0,delivered:Number(l.quantity)||0})),collected:'',paymentMethod:'Espèces',notes:''}))};
  persist([route,...routes]);setActiveId(String(id));setSelectedOrders([]);
 };
 const updateStop=(routeId,stopId,patch)=>{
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
  const actualLines=stopData.actualLines.map((l,i)=>i===lineIndex?{...l,delivered:value}:l);
  updateStop(route.id,stop.id,{actualLines});
 };
 const finishRoute=route=>{
  const open=route.stops.filter(s=>s.status==='À livrer').length;
  if(open){setNotice('هناك زيارات لم تسجل نتيجتها بعد. عالجها قبل إغلاق الجولة.');return}
  persist(routes.map(r=>r.id===route.id?{...r,status:'Terminée',finishedAt:new Date().toISOString()}:r));
 };
 const routeStats=route=>({done:route.stops.filter(s=>['Livré','Partiel'].includes(s.status)).length,failed:route.stops.filter(s=>s.status==='Échec').length,collected:route.stops.reduce((n,s)=>n+Number(s.collected||0),0)});
 const exportRoute=route=>{
  const payload={route:route.number,date:route.date,driver:driver(route.driverId)?.name||'',vehicle:vehicle(route.vehicleId)?.registration||'',stops:route.stops.map(s=>({sequence:s.sequence,order:s.orderNumber,customer:customer(s.customerId)?.name||'',address:customer(s.customerId)?.address||'',status:s.status,quantities:s.actualLines,collected:Number(s.collected||0),paymentMethod:s.paymentMethod,notes:s.notes}))};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='tournee-'+route.number+'.json';a.click();URL.revokeObjectURL(url);setNotice('تم تصدير تقرير الجولة بصيغة JSON.');
 };
 const printRoute=route=>{const rows=route.stops.map(s=>'<tr><td>'+s.sequence+'</td><td>'+s.orderNumber+'</td><td>'+((customer(s.customerId)?.name)||'')+'</td><td>'+((customer(s.customerId)?.address)||'')+'</td><td>'+s.status+'</td></tr>').join('');const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة الجولة.');return}w.document.write('<html><head><meta charset="utf-8"><title>'+route.number+'</title><style>body{font-family:Arial;padding:24px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ccc;padding:8px;text-align:left}h1{color:#315a40}</style></head><body><h1>SOUMMAM GESTION — Feuille de tournée</h1><p>'+route.number+' · '+route.date+' · '+(driver(route.driverId)?.name||'')+' · '+(vehicle(route.vehicleId)?.registration||'')+'</p><table><thead><tr><th>Ordre</th><th>Commande</th><th>Client</th><th>Adresse</th><th>Statut</th></tr></thead><tbody>'+rows+'</tbody></table><script>window.onload=()=>window.print()</script></body></html>');w.document.close()};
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
   {!routes.length?<p className="purchase-empty">لم يتم إنشاء أي جولة بعد.</p>:active&&<><div className="routes-summary"><b>{active.number}</b><span>{active.date}</span><span><Users size={13}/> {driver(active.driverId)?.name||'—'}</span><span><Truck size={13}/> {vehicle(active.vehicleId)?.registration||'—'}</span><span className="purchase-status checked">{active.status}</span><div className="routes-actions"><button className="billing-action" onClick={()=>exportRoute(active)}><Download size={13}/> تصدير</button><button className="billing-action" onClick={()=>printRoute(active)}><Printer size={13}/> طباعة</button>{active.status!=='Terminée'&&<button className="purchase-primary" onClick={()=>finishRoute(active)}><CheckCircle2 size={13}/> إنهاء الجولة</button>}</div></div>
    <div className="routes-stops">{active.stops.map((stop,index)=><article className="routes-stop" key={stop.id}><div className="routes-stop-head"><span className="routes-sequence">{index+1}</span><div><b>{customer(stop.customerId)?.name||'زبون غير معروف'}</b><small>{stop.orderNumber} · {customer(stop.customerId)?.address||'لا يوجد عنوان مسجل'}</small></div><div className="routes-ordering"><button disabled={index===0||active.status==='Terminée'} onClick={()=>reorder(active,index,-1)}>↑</button><button disabled={index===active.stops.length-1||active.status==='Terminée'} onClick={()=>reorder(active,index,1)}>↓</button></div></div>
      <div className="routes-stop-body"><label>نتيجة الزيارة<select disabled={active.status==='Terminée'} value={stop.status} onChange={e=>updateStop(active.id,stop.id,{status:e.target.value})}><option>À livrer</option><option>Livré</option><option>Partiel</option><option>Échec</option></select></label><label>المبلغ المحصّل (DA)<input disabled={active.status==='Terminée'} type="number" min="0" step="0.01" value={stop.collected} onChange={e=>updateStop(active.id,stop.id,{collected:e.target.value})}/></label><label>طريقة التحصيل<select disabled={active.status==='Terminée'} value={stop.paymentMethod} onChange={e=>updateStop(active.id,stop.id,{paymentMethod:e.target.value})}><option>Espèces</option><option>Chèque</option><option>Virement</option><option>Versement CCP</option><option>Non payé</option></select></label></div>
      <div className="routes-quantities"><b>الكميات المسلّمة فعلياً</b>{stop.actualLines.map((line,i)=><label key={i}><span>{line.name}<small>{line.code} · مطلوب: {line.ordered}</small></span><input disabled={active.status==='Terminée'} type="number" min="0" max={line.ordered} step="0.01" value={line.delivered} onChange={e=>updateQty(active,stop,i,e.target.value)}/></label>)}</div>
      <label className="routes-notes">ملاحظات الزيارة<input disabled={active.status==='Terminée'} value={stop.notes} onChange={e=>updateStop(active.id,stop.id,{notes:e.target.value})} placeholder="سبب عدم التسليم أو تفاصيل إضافية"/></label>
    </article>)}</div>
   </>}
  </section>
  <p className="purchase-footnote">هذه الوحدة تسجل برنامج الجولة ونتيجة التسليم والتحصيل على حاسوب المبيعات فقط. لا تُنشئ إيصال دفع محاسبياً في سجل الفواتير ولا تخصم المخزون تلقائياً. راجع التحصيلات وسندات الدفع وسجل المخزن قبل الإقفال النهائي.</p>
 </div></LanguageBoundary>;
}
