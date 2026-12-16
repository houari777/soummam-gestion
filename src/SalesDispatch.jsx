import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel, productDisplayName } from './lib/i18n.js';
import {Plus,Trash2,Save,ClipboardList,Truck,PackageCheck,FileDown,CheckCircle2,AlertTriangle} from 'lucide-react';
import {readData as read, writeData} from './lib/data.js';
import {validateSalesOrder} from './lib/phase2.js';
import {can} from './lib/access.js';
import {cancelOrder,isCancelled} from './lib/phase3.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, roundMoney, todayAlgiers, newId } from './lib/phase5.js';
import { ACTIVITY_LOG_KEY, activityEntry, nextDocumentNumber, validateOrderAgainstCatalog } from './lib/sales.js';
const today = todayAlgiers;
const money = formatMoney;
const blankLine=()=>({id:newId(),code:'',name:'',quantity:'1',price:''});
export default function SalesDispatch({mode='Commandes & préparation',language='ar',actor}){
 const canWrite=can(actor?.role,'sales.write');
 const canCancel=can(actor?.role,'sales.cancel');
 const [orders,setOrders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [catalog]=useState(()=>read('soummam-nomenclature-v1',[]));
 const [activity,setActivity]=useState(()=>read(ACTIVITY_LOG_KEY,[]));
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [pendingCancel,setPendingCancel]=useState(null);
 const [customers,setCustomers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [vehicles,setVehicles]=useState(()=>read('soummam-sales-vehicles-v1',[]));
 const [drivers,setDrivers]=useState(()=>read('soummam-sales-drivers-v1',[]));
 const [form,setForm]=useState({number:'',date:today(),customerId:'',notes:''});
 const [lines,setLines]=useState([blankLine()]);
 const [customerForm,setCustomerForm]=useState({name:'',phone:'',address:'',zone:'',tradeRegister:''});
 const [vehicleForm,setVehicleForm]=useState({registration:'',label:'',status:'available'});
 const [driverForm,setDriverForm]=useState({name:'',phone:'',status:'available',schedule:''});
 const [showCustomer,setShowCustomer]=useState(false);
 const [notice,setNotice]=useState('قاعدة المبيعات محلية ومستقلة. لا تخصم هذه الوحدة من مخزون حاسوب المشتريات تلقائياً.');
 const [search,setSearch]=useState('');
 const persist=(key,value,setter,audit)=>{if(!writeData(key,value,undefined,audit?{audit}:{})){setNotice('تعذر الحفظ المحلي ولم يُسجَّل شيء. تحقق من مساحة التخزين ثم أعد المحاولة.');return false}setter(value);setNotice('تم الحفظ على هذا الحاسوب.');return true};
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const total=roundMoney(lines.reduce((s,l)=>s+(Number(l.quantity)||0)*(Number(l.price)||0),0));
 const updateLine=(i,k,v)=>setLines(rows=>rows.map((r,j)=>i===j?{...r,[k]:v}:r));
 const addCustomer=e=>{e.preventDefault();if(!customerForm.name.trim())return;if(persist('soummam-sales-customers-v1',[...customers,{...customerForm,id:newId()}],setCustomers)){setCustomerForm({name:'',phone:'',address:'',zone:'',tradeRegister:''});setShowCustomer(false)}};
 const addVehicle=e=>{e.preventDefault();if(!vehicleForm.registration.trim())return;if(persist('soummam-sales-vehicles-v1',[...vehicles,{...vehicleForm,id:newId()}],setVehicles))setVehicleForm({registration:'',label:'',status:'available'})};
 const addDriver=e=>{e.preventDefault();if(!driverForm.name.trim())return;if(persist('soummam-sales-drivers-v1',[...drivers,{...driverForm,id:newId()}],setDrivers))setDriverForm({name:'',phone:'',status:'available',schedule:''})};
 const saveOrder=()=>{
  const errors=validateSalesOrder({form,lines,orders,today:today()});
  if(errors.length){setNotice(errors.includes('duplicate-number')?'رقم الطلبية موجود مسبقاً. اختر رقماً آخر.':errors.includes('future-date')?'تاريخ الطلبية لا يمكن أن يكون في المستقبل.':'أدخل رقم الطلب والزبون، وأكمل رمز واسم كل مادة بكمية وسعر أكبر من صفر.');return}
  const priced=validateOrderAgainstCatalog(lines,catalog);
  if(!priced.ok){setNotice('منتج غير موجود في كتالوج الإدارة أو بلا سعر معتمد أو بسعر مختلف. صحّح الأسطر.');return}
  const order={id:newId(),...form,number:form.number||nextDocumentNumber(orders,'CMD',form.date),lines:priced.lines.map(l=>({...l,id:newId()})),total:priced.total,status:'draft',statusLabel:'À préparer',createdAt:new Date().toISOString(),createdBy:actor?.username};
  const nextActivity=[activityEntry({type:'order.created',entity:'sales-order',entityId:order.id,actor,details:{number:order.number}}),...activity];
  if(writeData('soummam-sales-orders-v1',[order,...orders],undefined,{audit:{action:'order.created',entity:'sales-order',entityId:order.id,details:{number:order.number,total:order.total}}})&&writeData(ACTIVITY_LOG_KEY,nextActivity)){setOrders([order,...orders]);setActivity(nextActivity);setNotice('تم حفظ الطلبية كمسودة بالأسعار المعتمدة.');setForm({number:'',date:today(),customerId:'',notes:''});setLines([blankLine()]);}
 };
 const changeStatus=(order,status,extra={})=>{
  if(isCancelled(order)){setNotice('هذه الطلبية ملغاة إلغاءً موثقًا ولا يمكن تغيير حالتها.');return}
  const next=orders.map(o=>o.id===order.id?{...o,...extra,status,updatedAt:new Date().toISOString()}:o);
  persist('soummam-sales-orders-v1',next,setOrders);
 };
 const doCancelOrder=reason=>{
  if(!pendingCancel)return;
  const result=cancelOrder(orders,invoices,pendingCancel.id,{reason,actor});
  if(!result.ok){setNotice(result.error==='order-has-active-invoice'?'لا يمكن إلغاء الطلبية وفيها فاتورة نشطة ('+(result.invoiceNumber||'')+'). ألغِ الفاتورة أولاً إلغاءً موثقًا.':result.error==='already-cancelled'?'هذه الطلبية ملغاة مسبقًا.':'تعذر إلغاء الطلبية.');setPendingCancel(null);return}
  if(persist('soummam-sales-orders-v1',result.orders,setOrders,{action:'order.cancelled',entity:'sales-order',entityId:pendingCancel.id,reason,details:{number:pendingCancel.number,total:pendingCancel.total}}))setNotice('أُلغيت الطلبية '+pendingCancel.number+' إلغاءً موثقًا وبقيت في السجل.');
  setPendingCancel(null);
 };
 const loadOrder=order=>{
  if(order.status!=='Préparée'){setNotice('يجب تحضير الطلبية قبل تسجيل تحميلها.');return}
  const vehicle=vehicles.find(v=>String(v.id)===String(order.vehicleId));
  const driver=drivers.find(d=>String(d.id)===String(order.driverId));
  if(!vehicle||!driver){setNotice('اختر سيارة وسائقاً قبل تأكيد التحميل.');return}
  const updated=orders.map(o=>o.id===order.id?{...o,status:'Chargée',loadedAt:new Date().toISOString(),deliveryNote:'BL-'+String(o.number),vehicleId:vehicle.id,driverId:driver.id}:o);
  persist('soummam-sales-orders-v1',updated,setOrders);
 };
 const exportStockRequest=order=>{
  const payload={type:'DEMANDE_SORTIE_STOCK',orderNumber:order.number,date:order.date,customer:customer(order.customerId)?.name||'',lines:order.lines.map(l=>({code:l.code,name:l.name,quantity:l.quantity,unitPrice:l.price})),createdAt:new Date().toISOString(),instruction:'Importer ou saisir cette demande sur le poste Achats & Stock après vérification physique des disponibilités.'};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='demande-stock-'+order.number.replace(/[^a-z0-9-_]/gi,'_')+'.json';a.click();URL.revokeObjectURL(url);
  setNotice('تم تجهيز ملف طلب خروج المخزون. يجب مراجعته على حاسوب المشتريات؛ لم يتم خصم أي كمية هنا.');
 };
 const visible=orders.filter(o=>(o.number+' '+(customer(o.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const isFleet=mode==='Vendeurs & véhicules',isLoads=mode==='Chargements';
 return <LanguageBoundary language={language}><div className="dispatch-wrap">
  <div className="dispatch-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  {isFleet&&canWrite?<section className="purchase-panel">
   <h3><Truck size={17}/> إدارة السائقين والسيارات</h3>
   <div className="dispatch-split">
    <div><h4>إضافة سيارة</h4><form className="dispatch-form" onSubmit={addVehicle}><input required placeholder="رقم التسجيل" value={vehicleForm.registration} onChange={e=>setVehicleForm({...vehicleForm,registration:e.target.value})}/><input placeholder="الوصف / النوع" value={vehicleForm.label} onChange={e=>setVehicleForm({...vehicleForm,label:e.target.value})}/><select value={vehicleForm.status} onChange={e=>setVehicleForm({...vehicleForm,status:e.target.value})}><option value="available">متاحة</option><option value="maintenance">صيانة</option><option value="out">خارج الخدمة</option></select><button className="purchase-primary"><Plus size={14}/> حفظ السيارة</button></form>
    <div className="dispatch-mini-list">{vehicles.map(v=><div key={v.id}><b>{v.registration}</b><span>{v.label||'—'}</span></div>)}{!vehicles.length&&<small>لا توجد سيارات مسجلة.</small>}</div></div>
    <div><h4>إضافة سائق</h4><form className="dispatch-form" onSubmit={addDriver}><input required placeholder="اسم السائق" value={driverForm.name} onChange={e=>setDriverForm({...driverForm,name:e.target.value})}/><input placeholder="الهاتف" value={driverForm.phone} onChange={e=>setDriverForm({...driverForm,phone:e.target.value})}/><select value={driverForm.status} onChange={e=>setDriverForm({...driverForm,status:e.target.value})}><option value="available">متاح</option><option value="leave">عطلة</option><option value="out">خارج الخدمة</option></select><input placeholder="الجدول" value={driverForm.schedule} onChange={e=>setDriverForm({...driverForm,schedule:e.target.value})}/><button className="purchase-primary"><Plus size={14}/> حفظ السائق</button></form>
    <div className="dispatch-mini-list">{drivers.map(d=><div key={d.id}><b>{d.name}</b><span>{d.phone||'—'}</span></div>)}{!drivers.length&&<small>لا يوجد سائقون مسجلون.</small>}</div></div>
   </div>
  </section>:null}
  {canWrite&&!isFleet&&!isLoads?<section className="purchase-panel">
   <h3><Plus size={17}/> إنشاء طلبية زبون</h3>
   <div className="dispatch-form dispatch-order-head">
    <label>رقم الطلبية<input value={form.number} onChange={e=>setForm({...form,number:e.target.value})} placeholder="CMD-2026-001"/></label>
    <label>التاريخ<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
    <label>الزبون<select value={form.customerId} onChange={e=>setForm({...form,customerId:e.target.value})}><option value="">اختر الزبون</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <button className="purchase-secondary" onClick={()=>setShowCustomer(v=>!v)}><Plus size={14}/> زبون جديد</button>
   </div>
   {showCustomer&&<form className="dispatch-form dispatch-customer-form" onSubmit={addCustomer}><input required placeholder="اسم الزبون" value={customerForm.name} onChange={e=>setCustomerForm({...customerForm,name:e.target.value})}/><input placeholder="الهاتف" value={customerForm.phone} onChange={e=>setCustomerForm({...customerForm,phone:e.target.value})}/><input placeholder="العنوان" value={customerForm.address} onChange={e=>setCustomerForm({...customerForm,address:e.target.value})}/><input placeholder="المنطقة" value={customerForm.zone} onChange={e=>setCustomerForm({...customerForm,zone:e.target.value})}/><input placeholder="السجل التجاري" value={customerForm.tradeRegister} onChange={e=>setCustomerForm({...customerForm,tradeRegister:e.target.value})}/><button className="purchase-primary">حفظ الزبون</button></form>}
   <h4>مواد الطلبية</h4><div className="dispatch-lines-head"><span>Code article</span><span>Désignation</span><span>Qté</span><span>Prix unitaire DA</span><span></span></div>
   {lines.map((l,i)=><div className="dispatch-line" key={l.id}><select value={l.code} onChange={e=>{const product=catalog.find(p=>p.code===e.target.value);setLines(rows=>rows.map((r,j)=>i===j?{...r,code:e.target.value,name:product?.nameFr||product?.name||'',price:String(product?.approvedPrice??product?.referencePrice??'')}:r))}}><option value="">منتج معتمد</option>{catalog.filter(p=>p.status!=='inactive').map(p=><option key={p.id} value={p.code}>{p.code} — {productDisplayName(p, language)} — {p.approvedPrice??p.referencePrice}</option>)}</select><input readOnly placeholder="اسم المنتج" value={l.name}/><input type="number" min="0.01" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/><input readOnly type="number" min="0" step="0.01" value={l.price}/><button className="purchase-delete" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><Trash2 size={14}/></button></div>)}
   <div className="purchase-line-footer"><button className="purchase-secondary" onClick={()=>setLines(rows=>[...rows,blankLine()])}><Plus size={14}/> إضافة مادة</button><b>المجموع: {money(total)}</b><button className="purchase-primary" onClick={saveOrder}><Save size={14}/> حفظ الطلبية</button></div>
  </section>:null}
  {isFleet&&!canWrite?<section className="purchase-panel"><h3><Truck size={17}/> السائقون والسيارات</h3><div className="dispatch-split"><div><h4>السيارات</h4><div className="dispatch-mini-list">{vehicles.map(v=><div key={v.id}><b>{v.registration}</b><span>{v.label||'—'}</span></div>)}{!vehicles.length&&<small>لا توجد سيارات مسجلة.</small>}</div></div><div><h4>السائقون</h4><div className="dispatch-mini-list">{drivers.map(d=><div key={d.id}><b>{d.name}</b><span>{d.phone||'—'}</span></div>)}{!drivers.length&&<small>لا يوجد سائقون مسجلون.</small>}</div></div></div></section>:null}
  <section className="purchase-panel">
   <div className="purchase-list-head"><h3>{isLoads?'الطلبيات الجاهزة للتحميل':'سجل الطلبيات'}</h3><div className="purchase-search"><input placeholder="بحث برقم الطلبية أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div></div>
   {!visible.length?<EmptyState>لا توجد طلبيات مسجلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>المجموع</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>{visible.filter(o=>!isLoads||['Préparée','Chargée'].includes(o.status)).map(o=><tr key={o.id}><td><b>{o.number}</b></td><td>{o.date}</td><td>{customer(o.customerId)?.name||'زبون غير موجود'}</td><td>{o.lines.length}</td><td>{money(o.total)}</td><td><span className={'purchase-status '+(isCancelled(o)?'cancelled':o.status==='Chargée'?'done':o.status==='Préparée'?'checked':'pending')}>{codeLabel(o.status, language)}</span>{isCancelled(o)&&<small>سبب الإلغاء: {o.cancellationReason}</small>}</td><td><div className="dispatch-actions">
    {canWrite&&['draft','À préparer'].includes(o.status)?<button onClick={()=>changeStatus(o,'Préparée')}><PackageCheck size={13}/> تأكيد التحضير</button>:null}
    {canWrite&&o.status==='Préparée'?<><select aria-label="السيارة" value={o.vehicleId||''} onChange={e=>changeStatus(o,o.status,{vehicleId:e.target.value})}><option value="">السيارة</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.registration}</option>)}</select><select aria-label="السائق" value={o.driverId||''} onChange={e=>changeStatus(o,o.status,{driverId:e.target.value})}><option value="">السائق</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select><button onClick={()=>loadOrder(o)}><Truck size={13}/> تأكيد التحميل</button></>:null}
    {o.status==='Chargée'?<span className="dispatch-loaded"><CheckCircle2 size={14}/> {o.deliveryNote||'BL'}</span>:null}
    {canWrite&&!isCancelled(o)&&<button onClick={()=>exportStockRequest(o)} title="تصدير طلب صرف للمخزن"><FileDown size={13}/> طلب صرف</button>}
    {canCancel&&!isCancelled(o)&&<button className="danger-action" onClick={()=>setPendingCancel(o)}>إلغاء موثق</button>}
   </div></td></tr>)}</tbody></table></div>}
  </section>
  <CancelDialog language={language} open={Boolean(pendingCancel)} title="إلغاء طلبية إلغاءً موثقًا؟" message="ستبقى الطلبية في السجل موسومة ملغاة مع السبب واسم المنفذ، ولن تظهر للتحضير أو الجولات أو الفوترة. لا يمكن إلغاؤها وفيها فاتورة نشطة." confirmLabel="تأكيد إلغاء الطلبية" cancelLabel="تراجع" reasonLabel="سبب الإلغاء (إلزامي)" reasonPlaceholder="مثال: ألغى الزبون الطلب / طلبية مكررة / خطأ في الكميات" onCancel={()=>setPendingCancel(null)} onConfirm={doCancelOrder}/>
  <div className="purchase-footnote">تنبيه معماري: جهاز المبيعات مستقل عن جهاز المشتريات. زر «طلب صرف» ينشئ ملفاً قابلاً للنقل إلى جهاز المخزن؛ لا يحدث خصم تلقائي أو مزامنة بين الجهازين. يجب التحقق من المخزون فعلياً قبل التحميل.</div>
 </div></LanguageBoundary>;
}