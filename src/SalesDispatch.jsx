import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {Plus,Trash2,Save,Truck,PackageCheck,FileDown,CheckCircle2,AlertTriangle} from 'lucide-react';

const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
const blankLine=()=>({code:'',name:'',quantity:'1',price:'0'});
const ORDERS_KEY='soummam-sales-orders-v1';
const CUSTOMERS_KEY='soummam-sales-customers-v1';
const VEHICLES_KEY='soummam-sales-vehicles-v1';
const DRIVERS_KEY='soummam-sales-drivers-v1';

export default function SalesDispatch({mode='Commandes & préparation',language='ar'}){
 const [orders,setOrders]=useState(()=>readKey(ORDERS_KEY,[]));
 const [customers,setCustomers]=useState(()=>readKey(CUSTOMERS_KEY,[]));
 const [vehicles,setVehicles]=useState(()=>readKey(VEHICLES_KEY,[]));
 const [drivers,setDrivers]=useState(()=>readKey(DRIVERS_KEY,[]));
 const [form,setForm]=useState({number:'',date:localDay(),customerId:'',notes:''});
 const [lines,setLines]=useState([blankLine()]);
 const [customerForm,setCustomerForm]=useState({name:'',phone:'',address:''});
 const [vehicleForm,setVehicleForm]=useState({registration:'',label:''});
 const [driverForm,setDriverForm]=useState({name:'',phone:''});
 const [showCustomer,setShowCustomer]=useState(false);
 const [notice,setNotice]=useState('قاعدة المبيعات محلية ومستقلة. لا تخصم هذه الوحدة من مخزون حاسوب المشتريات تلقائياً.');
 const [search,setSearch]=useState('');

 // Writes one collection; the screen changes only after the write succeeds.
 const persist=(key,value,setter,okText='تم الحفظ على هذا الحاسوب.')=>{
  if(isCorrupted(key)){setNotice('البيانات المحفوظة تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return false}
  if(!writeKeys([[key,value]])){setNotice('تعذر الحفظ المحلي. لم يتغير شيء. تحقق من مساحة التخزين.');return false}
  setter(value);setNotice(okText);return true;
 };

 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const total=lines.reduce((s,l)=>s+(Number(l.quantity)||0)*(Number(l.price)||0),0);
 const updateLine=(i,k,v)=>setLines(rows=>rows.map((r,j)=>i===j?{...r,[k]:v}:r));

 const addCustomer=e=>{
  e.preventDefault();
  if(!customerForm.name.trim())return;
  if(persist(CUSTOMERS_KEY,[...customers,{...customerForm,id:Date.now()}],setCustomers)){setCustomerForm({name:'',phone:'',address:''});setShowCustomer(false)}
 };
 const addVehicle=e=>{
  e.preventDefault();
  if(!vehicleForm.registration.trim())return;
  if(persist(VEHICLES_KEY,[...vehicles,{...vehicleForm,id:Date.now()}],setVehicles))setVehicleForm({registration:'',label:''});
 };
 const addDriver=e=>{
  e.preventDefault();
  if(!driverForm.name.trim())return;
  if(persist(DRIVERS_KEY,[...drivers,{...driverForm,id:Date.now()}],setDrivers))setDriverForm({name:'',phone:''});
 };

 const saveOrder=()=>{
  if(!form.number.trim()||!form.customerId||!lines.length||lines.some(l=>!l.code.trim()||!l.name.trim()||Number(l.quantity)<=0||Number(l.price)<0)){
   setNotice('أدخل رقم الطلب والزبون، وأكمل رمز واسم وكمية وسعر كل مادة.');return;
  }
  // Order numbers are unique; a repeated number would produce duplicate invoices and delivery notes.
  if(orders.some(o=>String(o.number).trim().toLowerCase()===form.number.trim().toLowerCase())){
   setNotice('رقم هذه الطلبية مستعمل من قبل. اختر رقماً آخر.');return;
  }
  const order={id:Date.now(),...form,number:form.number.trim(),lines:lines.map(l=>({...l,quantity:Number(l.quantity),price:Number(l.price)})),total,status:'À préparer',createdAt:new Date().toISOString()};
  if(persist(ORDERS_KEY,[order,...orders],setOrders)){setForm({number:'',date:localDay(),customerId:'',notes:''});setLines([blankLine()])}
 };

 const changeStatus=(order,status,extra={})=>{
  const next=orders.map(o=>o.id===order.id?{...o,...extra,status,updatedAt:new Date().toISOString()}:o);
  persist(ORDERS_KEY,next,setOrders);
 };

 const loadOrder=order=>{
  if(order.status!=='Préparée'){setNotice('يجب تحضير الطلبية قبل تسجيل تحميلها.');return}
  const vehicle=vehicles.find(v=>String(v.id)===String(order.vehicleId));
  const driver=drivers.find(d=>String(d.id)===String(order.driverId));
  if(!vehicle||!driver){setNotice('اختر سيارة وسائقاً قبل تأكيد التحميل.');return}
  const updated=orders.map(o=>o.id===order.id?{...o,status:'Chargée',loadedAt:new Date().toISOString(),deliveryNote:'BL-'+String(o.number),vehicleId:vehicle.id,driverId:driver.id}:o);
  persist(ORDERS_KEY,updated,setOrders);
 };

 const exportStockRequest=order=>{
  const payload={type:'DEMANDE_SORTIE_STOCK',orderNumber:order.number,date:order.date,customer:customer(order.customerId)?.name||'',lines:order.lines.map(l=>({code:l.code,name:l.name,quantity:l.quantity,unitPrice:l.price})),createdAt:new Date().toISOString(),instruction:'Importer ou saisir cette demande sur le poste Achats & Stock après vérification physique des disponibilités.'};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='demande-stock-'+String(order.number).replace(/[^a-z0-9-_]/gi,'_')+'.json';a.click();URL.revokeObjectURL(url);
  setNotice('تم تجهيز ملف طلب خروج المخزون. يجب مراجعته على حاسوب المشتريات؛ لم يتم خصم أي كمية هنا.');
 };

 const visible=orders.filter(o=>(o.number+' '+(customer(o.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const isFleet=mode==='Vendeurs & véhicules',isLoads=mode==='Chargements';
 return <LanguageBoundary language={language}><div className="dispatch-wrap">
  <div className="dispatch-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  {isFleet?<section className="purchase-panel">
   <h3><Truck size={17}/> إدارة السائقين والسيارات</h3>
   <div className="dispatch-split">
    <div><h4>إضافة سيارة</h4><form className="dispatch-form" onSubmit={addVehicle}><input required placeholder="رقم التسجيل" value={vehicleForm.registration} onChange={e=>setVehicleForm({...vehicleForm,registration:e.target.value})}/><input placeholder="الوصف / النوع" value={vehicleForm.label} onChange={e=>setVehicleForm({...vehicleForm,label:e.target.value})}/><button className="purchase-primary"><Plus size={14}/> حفظ السيارة</button></form>
    <div className="dispatch-mini-list">{vehicles.map(v=><div key={v.id}><b>{v.registration}</b><span>{v.label||'—'}</span></div>)}{!vehicles.length&&<small>لا توجد سيارات مسجلة.</small>}</div></div>
    <div><h4>إضافة سائق</h4><form className="dispatch-form" onSubmit={addDriver}><input required placeholder="اسم السائق" value={driverForm.name} onChange={e=>setDriverForm({...driverForm,name:e.target.value})}/><input placeholder="الهاتف" value={driverForm.phone} onChange={e=>setDriverForm({...driverForm,phone:e.target.value})}/><button className="purchase-primary"><Plus size={14}/> حفظ السائق</button></form>
    <div className="dispatch-mini-list">{drivers.map(d=><div key={d.id}><b>{d.name}</b><span>{d.phone||'—'}</span></div>)}{!drivers.length&&<small>لا يوجد سائقون مسجلون.</small>}</div></div>
   </div>
  </section>:null}
  {!isFleet&&!isLoads?<section className="purchase-panel">
   <h3><Plus size={17}/> إنشاء طلبية زبون</h3>
   <div className="dispatch-form dispatch-order-head">
    <label>رقم الطلبية<input value={form.number} onChange={e=>setForm({...form,number:e.target.value})} placeholder="CMD-2026-001"/></label>
    <label>التاريخ<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
    <label>الزبون<select value={form.customerId} onChange={e=>setForm({...form,customerId:e.target.value})}><option value="">اختر الزبون</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <button className="purchase-secondary" onClick={()=>setShowCustomer(v=>!v)}><Plus size={14}/> زبون جديد</button>
   </div>
   {showCustomer&&<form className="dispatch-form dispatch-customer-form" onSubmit={addCustomer}><input required placeholder="اسم الزبون" value={customerForm.name} onChange={e=>setCustomerForm({...customerForm,name:e.target.value})}/><input placeholder="الهاتف" value={customerForm.phone} onChange={e=>setCustomerForm({...customerForm,phone:e.target.value})}/><input placeholder="العنوان" value={customerForm.address} onChange={e=>setCustomerForm({...customerForm,address:e.target.value})}/><button className="purchase-primary">حفظ الزبون</button></form>}
   <h4>مواد الطلبية</h4><div className="dispatch-lines-head"><span>Code article</span><span>Désignation</span><span>Qté</span><span>Prix unitaire DA</span><span></span></div>
   {lines.map((l,i)=><div className="dispatch-line" key={i}><input placeholder="Code" value={l.code} onChange={e=>updateLine(i,'code',e.target.value)}/><input placeholder="اسم المنتج" value={l.name} onChange={e=>updateLine(i,'name',e.target.value)}/><input type="number" min="0.01" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/><input type="number" min="0" step="0.01" value={l.price} onChange={e=>updateLine(i,'price',e.target.value)}/><button className="purchase-delete" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><Trash2 size={14}/></button></div>)}
   <div className="purchase-line-footer"><button className="purchase-secondary" onClick={()=>setLines(rows=>[...rows,blankLine()])}><Plus size={14}/> إضافة مادة</button><b>المجموع: {money(total)}</b><button className="purchase-primary" onClick={saveOrder}><Save size={14}/> حفظ الطلبية</button></div>
  </section>:null}
  <section className="purchase-panel">
   <div className="purchase-list-head"><h3>{isLoads?'الطلبيات الجاهزة للتحميل':'سجل الطلبيات'}</h3><div className="purchase-search"><input placeholder="بحث برقم الطلبية أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div></div>
   {!visible.length?<p className="purchase-empty">لا توجد طلبيات مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>المجموع</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>{visible.filter(o=>!isLoads||['Préparée','Chargée'].includes(o.status)).map(o=><tr key={o.id}><td><b>{o.number}</b></td><td>{o.date}</td><td>{customer(o.customerId)?.name||'زبون غير موجود'}</td><td>{o.lines.length}</td><td>{money(o.total)}</td><td><span className={'purchase-status '+(o.status==='Chargée'?'done':o.status==='Préparée'?'checked':'pending')}>{o.status}</span></td><td><div className="dispatch-actions">
    {o.status==='À préparer'?<button onClick={()=>changeStatus(o,'Préparée')}><PackageCheck size={13}/> تأكيد التحضير</button>:null}
    {o.status==='Préparée'?<><select aria-label="السيارة" value={o.vehicleId||''} onChange={e=>changeStatus(o,o.status,{vehicleId:e.target.value})}><option value="">السيارة</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.registration}</option>)}</select><select aria-label="السائق" value={o.driverId||''} onChange={e=>changeStatus(o,o.status,{driverId:e.target.value})}><option value="">السائق</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select><button onClick={()=>loadOrder(o)}><Truck size={13}/> تأكيد التحميل</button></>:null}
    {o.status==='Chargée'?<span className="dispatch-loaded"><CheckCircle2 size={14}/> {o.deliveryNote||'BL'}</span>:null}
    <button onClick={()=>exportStockRequest(o)} title="تصدير طلب صرف للمخزن"><FileDown size={13}/> طلب صرف</button>
   </div></td></tr>)}</tbody></table></div>}
  </section>
  <div className="purchase-footnote">تنبيه معماري: جهاز المبيعات مستقل عن جهاز المشتريات. زر «طلب صرف» ينشئ ملفاً قابلاً للنقل إلى جهاز المخزن؛ لا يحدث خصم تلقائي أو مزامنة بين الجهازين. يجب التحقق من المخزون فعلياً قبل التحميل.</div>
 </div></LanguageBoundary>;
}
