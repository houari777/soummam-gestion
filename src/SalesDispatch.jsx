import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {nextDocNumber} from './numbering.js';
import {lineTotals} from './vat.js';
import {Plus,Trash2,Save,Truck,PackageCheck,FileDown,CheckCircle2,AlertTriangle,Pencil} from 'lucide-react';

const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
const blankLine=()=>({code:'',name:'',quantity:'1',price:'0',vat:'',fromList:false});
const blankCustomer=()=>({name:'',phone:'',address:'',pro:false,rc:'',nif:'',nis:'',ai:''});
const ORDERS_KEY='soummam-sales-orders-v1';
const CUSTOMERS_KEY='soummam-sales-customers-v1';
const VEHICLES_KEY='soummam-sales-vehicles-v1';
const DRIVERS_KEY='soummam-sales-drivers-v1';
const SEQ_KEY='soummam-sequences-v1';
const LIST_KEY='soummam-price-list-v1';

export default function SalesDispatch({mode='Commandes & préparation',language='ar'}){
 const [orders,setOrders]=useState(()=>readKey(ORDERS_KEY,[]));
 const [customers,setCustomers]=useState(()=>readKey(CUSTOMERS_KEY,[]));
 const [vehicles,setVehicles]=useState(()=>readKey(VEHICLES_KEY,[]));
 const [drivers,setDrivers]=useState(()=>readKey(DRIVERS_KEY,[]));
 const [seqs,setSeqs]=useState(()=>readKey(SEQ_KEY,{}));
 const [priceList]=useState(()=>readKey(LIST_KEY,null));
 const [form,setForm]=useState({number:'',date:localDay(),customerId:'',notes:''});
 const [lines,setLines]=useState([blankLine()]);
 const [customerForm,setCustomerForm]=useState(blankCustomer());
 const [editingCustomer,setEditingCustomer]=useState(null);
 const [vehicleForm,setVehicleForm]=useState({registration:'',label:''});
 const [driverForm,setDriverForm]=useState({name:'',phone:''});
 const [showCustomer,setShowCustomer]=useState(false);
 const [notice,setNotice]=useState('قاعدة المبيعات محلية ومستقلة. لا تخصم هذه الوحدة من مخزون حاسوب المشتريات تلقائياً.');
 const [search,setSearch]=useState('');
 const year=new Date().getFullYear();

 // Writes the given collections together; the screen changes only after the write succeeds.
 const persistMany=(entries,apply,okText='تم الحفظ على هذا الحاسوب.')=>{
  if(entries.some(([key])=>isCorrupted(key))){setNotice('البيانات المحفوظة تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return false}
  if(!writeKeys(entries)){setNotice('تعذر الحفظ المحلي. لم يتغير شيء. تحقق من مساحة التخزين.');return false}
  apply();setNotice(okText);return true;
 };
 const persist=(key,value,setter,okText)=>persistMany([[key,value]],()=>setter(value),okText);

 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const totals=lineTotals(lines.map(l=>({quantity:l.quantity,price:l.price,vat:l.vat})));

 // When a code or barcode matches the imported price list, the name, price and VAT rate are filled in from it.
 // The price list holds selling prices only (HT); the program never sees purchase costs.
 const findListed=code=>{
  const c=String(code||'').trim().toLowerCase();
  if(!c||!priceList)return null;
  return priceList.products.find(p=>p.code.toLowerCase()===c||(p.barcode&&String(p.barcode)===String(code).trim()))||null;
 };
 const updateLine=(i,k,v)=>setLines(rows=>rows.map((r,j)=>{
  if(i!==j)return r;
  const next={...r,[k]:v};
  if(k==='code'){
   const hit=findListed(v);
   if(hit)return {...next,code:hit.code,name:hit.name,price:String(hit.salePrice),vat:String(hit.vat),fromList:true};
   return {...next,fromList:false};
  }
  return next;
 }));

 const saveCustomer=e=>{
  e.preventDefault();
  if(!customerForm.name.trim())return;
  const clean={...customerForm,name:customerForm.name.trim(),phone:String(customerForm.phone||'').replace(/[^\d+]/g,''),
   rc:customerForm.pro?customerForm.rc.trim():'',nif:customerForm.pro?customerForm.nif.trim():'',nis:customerForm.pro?customerForm.nis.trim():'',ai:customerForm.pro?customerForm.ai.trim():''};
  const next=editingCustomer?customers.map(c=>c.id===editingCustomer?{...c,...clean}:c):[...customers,{...clean,id:Date.now()}];
  const warn=clean.pro&&!clean.nif?' تنبيه: الزبون المهني بلا NIF.':'';
  if(persist(CUSTOMERS_KEY,next,setCustomers,'تم حفظ الزبون. ستظهر بياناته الجبائية في الفاتورة.'+warn)){setCustomerForm(blankCustomer());setEditingCustomer(null);setShowCustomer(false)}
 };
 const editCustomer=c=>{setCustomerForm({...blankCustomer(),...c});setEditingCustomer(c.id);setShowCustomer(true)};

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
  if(!form.customerId||!lines.length||lines.some(l=>!l.code.trim()||!l.name.trim()||Number(l.quantity)<=0||Number(l.price)<0)){
   setNotice('اختر الزبون، وأكمل رمز واسم وكمية وسعر كل مادة.');return;
  }
  // Every line needs a VAT rate; the program never guesses it.
  if(totals.missingVat){setNotice('حدد نسبة الضريبة لكل سطر (0% أو 9% أو 19%) قبل حفظ الطلبية.');return}
  let number=form.number.trim(),nextSeqs=seqs;
  if(number){
   // Order numbers are unique; a repeated number would produce duplicate documents.
   if(orders.some(o=>String(o.number).trim().toLowerCase()===number.toLowerCase())){setNotice('رقم هذه الطلبية مستعمل من قبل. اختر رقماً آخر أو اتركه فارغاً للترقيم التلقائي.');return}
  }else{
   const r=nextDocNumber(seqs,'CMD',year);number=r.number;nextSeqs=r.seqs;
  }
  const order={id:Date.now(),...form,number,lines:lines.map(l=>({code:l.code,name:l.name,quantity:Number(l.quantity),price:Number(l.price),vat:Number(l.vat),fromList:!!l.fromList})),totalHT:totals.totalHT,vatTotal:totals.vatTotal,total:totals.totalTTC,priceListVersion:priceList?.version||'',status:'À préparer',createdAt:new Date().toISOString()};
  const nextOrders=[order,...orders];
  if(persistMany([[ORDERS_KEY,nextOrders],[SEQ_KEY,nextSeqs]],()=>{setOrders(nextOrders);setSeqs(nextSeqs)},'تم حفظ الطلبية '+number+'.')){setForm({number:'',date:localDay(),customerId:'',notes:''});setLines([blankLine()])}
 };

 // The delivery note number is assigned once, when the order is confirmed as prepared,
 // so it exists before the paper is printed and scanned back later.
 const withDeliveryNote=(order,currentSeqs)=>{
  if(order.deliveryNote)return {order,seqs:currentSeqs};
  const r=nextDocNumber(currentSeqs,'BL',year);
  return {order:{...order,deliveryNote:r.number},seqs:r.seqs};
 };

 const changeStatus=(order,status,extra={})=>{
  let updated={...order,...extra,status,updatedAt:new Date().toISOString()};
  let nextSeqs=seqs;
  if(status==='Préparée'&&order.status==='À préparer'){
   const r=withDeliveryNote(updated,seqs);updated=r.order;nextSeqs=r.seqs;
  }
  const nextOrders=orders.map(o=>o.id===order.id?updated:o);
  persistMany([[ORDERS_KEY,nextOrders],[SEQ_KEY,nextSeqs]],()=>{setOrders(nextOrders);setSeqs(nextSeqs)});
 };

 const loadOrder=order=>{
  if(order.status!=='Préparée'){setNotice('يجب تحضير الطلبية قبل تسجيل تحميلها.');return}
  const vehicle=vehicles.find(v=>String(v.id)===String(order.vehicleId));
  const driver=drivers.find(d=>String(d.id)===String(order.driverId));
  if(!vehicle||!driver){setNotice('اختر سيارة وسائقاً قبل تأكيد التحميل.');return}
  const r=withDeliveryNote({...order},seqs);
  const updatedOrder={...r.order,status:'Chargée',loadedAt:new Date().toISOString(),vehicleId:vehicle.id,driverId:driver.id};
  const nextOrders=orders.map(o=>o.id===order.id?updatedOrder:o);
  persistMany([[ORDERS_KEY,nextOrders],[SEQ_KEY,r.seqs]],()=>{setOrders(nextOrders);setSeqs(r.seqs)});
 };

 const exportStockRequest=order=>{
  const payload={type:'DEMANDE_SORTIE_STOCK',orderNumber:order.number,date:order.date,customer:customer(order.customerId)?.name||'',lines:order.lines.map(l=>({code:l.code,name:l.name,quantity:l.quantity,unitPrice:l.price})),createdAt:new Date().toISOString(),instruction:'Importer ou saisir cette demande sur le poste Achats & Stock après vérification physique des disponibilités.'};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='demande-stock-'+String(order.number).replace(/[^a-z0-9-_]/gi,'_')+'.json';a.click();URL.revokeObjectURL(url);
  setNotice('تم تجهيز ملف طلب خروج المخزون. يجب مراجعته على حاسوب المشتريات؛ لم يتم خصم أي كمية هنا.');
 };

 const visible=orders.filter(o=>(o.number+' '+(customer(o.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const isFleet=mode==='Vendeurs & véhicules',isLoads=mode==='Chargements';
 const setPro=checked=>setCustomerForm(f=>({...f,pro:checked}));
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
    <label>رقم الطلبية (اتركه فارغاً للترقيم التلقائي)<input value={form.number} onChange={e=>setForm({...form,number:e.target.value})} placeholder={'CMD-V1-'+year+'-…'}/></label>
    <label>التاريخ<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
    <label>الزبون<select value={form.customerId} onChange={e=>setForm({...form,customerId:e.target.value})}><option value="">اختر الزبون</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.pro?' · مهني':''}</option>)}</select></label>
    <button className="purchase-secondary" onClick={()=>{setShowCustomer(v=>!v);setEditingCustomer(null);setCustomerForm(blankCustomer())}}><Plus size={14}/> زبون جديد</button>
   </div>
   {showCustomer&&<form className="dispatch-form dispatch-customer-form" onSubmit={saveCustomer}>
    <input required placeholder="الاسم / الشركة" value={customerForm.name} onChange={e=>setCustomerForm({...customerForm,name:e.target.value})}/>
    <input placeholder="الهاتف / واتساب (213…)" value={customerForm.phone} onChange={e=>setCustomerForm({...customerForm,phone:e.target.value})}/>
    <input placeholder="العنوان" value={customerForm.address} onChange={e=>setCustomerForm({...customerForm,address:e.target.value})}/>
    <label><input type="checkbox" checked={!!customerForm.pro} onChange={e=>setPro(e.target.checked)}/> زبون مهني / شركة (هوية جبائية كاملة)</label>
    {customerForm.pro&&<><input placeholder="السجل التجاري RC" value={customerForm.rc} onChange={e=>setCustomerForm({...customerForm,rc:e.target.value})}/><input placeholder="NIF" value={customerForm.nif} onChange={e=>setCustomerForm({...customerForm,nif:e.target.value})}/><input placeholder="NIS" value={customerForm.nis} onChange={e=>setCustomerForm({...customerForm,nis:e.target.value})}/><input placeholder="رقم المادة AI" value={customerForm.ai} onChange={e=>setCustomerForm({...customerForm,ai:e.target.value})}/></>}
    <button className="purchase-primary">{editingCustomer?'تحديث الزبون':'حفظ الزبون'}</button>
   </form>}
   <h4>مواد الطلبية</h4>
   <p className="billing-help">{priceList?'قائمة الأسعار المستوردة تملأ الاسم والسعر ونسبة الضريبة عند كتابة الرمز أو مسح الباركود (نسخة '+String(priceList.version).slice(0,10)+').':'لم تُستورد قائمة أسعار بعد. استوردها من قسم «قائمة الأسعار»، أو أدخل السعر HT ونسبة الضريبة يدوياً.'}</p>
   <div className="dispatch-lines-head"><span>Code / code-barres</span><span>Désignation</span><span>Qté</span><span>Prix HT DA</span><span>TVA</span><span></span></div>
   {lines.map((l,i)=><div className="dispatch-line" key={i}><input placeholder="Code" value={l.code} onChange={e=>updateLine(i,'code',e.target.value)}/><input placeholder="اسم المنتج" value={l.name} onChange={e=>updateLine(i,'name',e.target.value)}/><input type="number" min="0.01" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/><input type="number" min="0" step="0.01" value={l.price} onChange={e=>updateLine(i,'price',e.target.value)} title={l.fromList?'سعر من قائمة الأسعار':''}/><select aria-label="TVA" value={l.vat} onChange={e=>updateLine(i,'vat',e.target.value)}><option value="">TVA ?</option><option value="0">0 %</option><option value="9">9 %</option><option value="19">19 %</option></select><button className="purchase-delete" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><Trash2 size={14}/></button></div>)}
   <div className="purchase-line-footer"><button className="purchase-secondary" onClick={()=>setLines(rows=>[...rows,blankLine()])}><Plus size={14}/> إضافة مادة</button><b>HT: {money(totals.totalHT)} · TVA: {money(totals.vatTotal)} · TTC: {money(totals.totalTTC)}</b><button className="purchase-primary" onClick={saveOrder}><Save size={14}/> حفظ الطلبية</button></div>
  </section>:null}
  {!isFleet&&!isLoads&&customers.length>0?<section className="purchase-panel"><h3>الزبائن المسجلون</h3><div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الاسم</th><th>النوع</th><th>NIF</th><th>الهاتف</th><th></th></tr></thead><tbody>{customers.map(c=><tr key={c.id}><td><b>{c.name}</b><small>{c.address||'—'}</small></td><td>{c.pro?'مهني':'مستهلك'}</td><td>{c.nif||'—'}</td><td>{c.phone||'—'}</td><td><button className="billing-action" onClick={()=>editCustomer(c)}><Pencil size={13}/> تعديل</button></td></tr>)}</tbody></table></div></section>:null}
  <section className="purchase-panel">
   <div className="purchase-list-head"><h3>{isLoads?'الطلبيات الجاهزة للتحميل':'سجل الطلبيات'}</h3><div className="purchase-search"><input placeholder="بحث برقم الطلبية أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div></div>
   {!visible.length?<p className="purchase-empty">لا توجد طلبيات مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>المجموع TTC</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>{visible.filter(o=>!isLoads||['Préparée','Chargée'].includes(o.status)).map(o=><tr key={o.id}><td><b>{o.number}</b>{o.deliveryNote&&<small>{o.deliveryNote}</small>}</td><td>{o.date}</td><td>{customer(o.customerId)?.name||'زبون غير موجود'}</td><td>{o.lines.length}</td><td>{money(o.total)}</td><td><span className={'purchase-status '+(o.status==='Chargée'?'done':o.status==='Préparée'?'checked':'pending')}>{o.status}</span></td><td><div className="dispatch-actions">
    {o.status==='À préparer'?<button onClick={()=>changeStatus(o,'Préparée')}><PackageCheck size={13}/> تأكيد التحضير</button>:null}
    {o.status==='Préparée'?<><select aria-label="السيارة" value={o.vehicleId||''} onChange={e=>changeStatus(o,o.status,{vehicleId:e.target.value})}><option value="">السيارة</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.registration}</option>)}</select><select aria-label="السائق" value={o.driverId||''} onChange={e=>changeStatus(o,o.status,{driverId:e.target.value})}><option value="">السائق</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select><button onClick={()=>loadOrder(o)}><Truck size={13}/> تأكيد التحميل</button></>:null}
    {o.status==='Chargée'?<span className="dispatch-loaded"><CheckCircle2 size={14}/> {o.deliveryNote||'BL'}</span>:null}
    <button onClick={()=>exportStockRequest(o)} title="تصدير طلب صرف للمخزن"><FileDown size={13}/> طلب صرف</button>
   </div></td></tr>)}</tbody></table></div>}
  </section>
  <div className="purchase-footnote">تنبيه معماري: جهاز المبيعات مستقل عن جهاز المشتريات. زر «طلب صرف» ينشئ ملفاً قابلاً للنقل إلى جهاز المخزن؛ لا يحدث خصم تلقائي أو مزامنة بين الجهازين. الأسعار في الأسطر بدون ضريبة (HT) ويُحسب المجموع TTC حسب نسبة كل سطر. رقم سند التسليم (BL) يُمنح مرة واحدة عند تأكيد التحضير، بترقيم متسلسل لا يتكرر. يجب أن يؤكد المحاسب نسب الضريبة المطبقة.</div>
 </div></LanguageBoundary>;
}
