import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted} from './storage.js';
import {Camera, ShieldCheck, WifiOff, Settings2, ExternalLink, Plus, Save, AlertTriangle, ClipboardList, CircleHelp} from 'lucide-react';

const KEY='soummam-surveillance-config-v1';
const EVENT_KEY='soummam-surveillance-events-v1';
const initialCameras=()=>Array.from({length:8},(_,i)=>({id:i+1,name:'Caméra '+String(i+1).padStart(2,'0'),zone:['Entrée principale','Zone de vente','Caisse','Réserve','Réception marchandises','Dépôt','Parking','Sortie / quai'][i],enabled:true}));
const initialConfig={dvrBrand:'Inconnue',dvrModel:'Non identifié',dvrIp:'',webPort:'',protocol:'unknown',channels:'8',notes:'8 caméras analogiques déclarées. DVR à identifier.'};
const eventTypes=['Mouvement inhabituel','Ouverture / fermeture','Accès zone stock','Incident caisse','Réception / expédition','Vérification vidéo','Autre'];

export default function Surveillance({language='ar'}){
 const stored=readKey(KEY,{});
 const [config,setConfig]=useState(()=>({...initialConfig,...stored}));
 const [cameras,setCameras]=useState(()=>Array.isArray(stored.cameras)&&stored.cameras.length?stored.cameras:initialCameras());
 const [events,setEvents]=useState(()=>readKey(EVENT_KEY,[]));
 const [eventForm,setEventForm]=useState({cameraId:'1',type:eventTypes[0],date:new Date().toISOString().slice(0,16),description:'',action:'À vérifier'});
 const [notice,setNotice]=useState('Configuration initiale : 8 caméras analogiques. Le modèle du DVR reste à identifier.');
 const [eventFilter,setEventFilter]=useState('كل الحالات');

 const corrupted=()=>isCorrupted(KEY)||isCorrupted(EVENT_KEY);

 const save=()=>{
  if(corrupted()){setNotice('بيانات المراقبة تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return}
  // Passwords are never part of this configuration.
  const {password,...safe}=config;
  if(!writeKeys([[KEY,{...safe,cameras}]])){setNotice('تعذر حفظ الإعدادات. لم يتغير شيء.');return}
  setNotice('تم حفظ الإعدادات محلياً على هذا الجهاز. لا تُحفظ كلمات المرور.');
 };

 const updateCamera=(id,field,value)=>setCameras(rows=>rows.map(c=>c.id===id?{...c,[field]:value}:c));
 const dvrUrl=useMemo(()=>{
  const host=config.dvrIp.trim();
  if(!host)return '';
  const clean=host.replace(/^https?:\/\//,'').replace(/\/$/,'');
  return 'http://'+clean+(config.webPort?':'+config.webPort:'');
 },[config.dvrIp,config.webPort]);
 const openDvr=()=>{
  if(!dvrUrl){setNotice('أدخل عنوان IP الخاص بجهاز DVR أولاً.');return}
  window.open(dvrUrl,'_blank','noopener,noreferrer');
 };

 const saveEvents=next=>{
  if(corrupted()){setNotice('بيانات المراقبة تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return false}
  if(!writeKeys([[EVENT_KEY,next]])){setNotice('تعذر حفظ سجل الملاحظات. لم يتغير شيء.');return false}
  setEvents(next);
  return true;
 };

 const addEvent=e=>{
  e.preventDefault();
  if(!eventForm.description.trim()){setNotice('اكتب وصفاً مختصراً للحادثة أو الملاحظة.');return}
  const camera=cameras.find(c=>String(c.id)===String(eventForm.cameraId));
  const entry={...eventForm,id:Date.now(),cameraName:camera?.name||'غير محددة',createdAt:new Date().toISOString()};
  if(saveEvents([entry,...events])){
   setEventForm(v=>({...v,description:''}));
   setNotice('تم تسجيل الملاحظة محلياً. يجب مراجعة التسجيل يدوياً من DVR.');
  }
 };

 const changeAction=(id,action)=>{
  saveEvents(events.map(x=>x.id===id?{...x,action}:x));
 };

 const filteredEvents=events.filter(e=>eventFilter==='كل الحالات'||e.action===eventFilter);
 return <LanguageBoundary language={language}><div className="surv-wrap">
  <div className="surv-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="surv-warning"><ShieldCheck size={20}/><div><b>مرحلة تجهيز الربط — لا يوجد بث مباشر بعد</b><small>الكاميرات التناظرية يجب أن تكون موصولة بجهاز DVR يدعم إخراج الشبكة. لا يمكن للمتصفح تشغيل RTSP مباشرة دون وسيط تحويل أو برنامج/خدمة متوافقة.</small></div></div>
  <div className="surv-kpis">
   <div><small>الكاميرات المسجلة</small><b>{cameras.filter(c=>c.enabled).length} / 8</b></div>
   <div><small>نوع الكاميرات</small><b>Analog</b></div>
   <div><small>جهاز DVR</small><b>{config.dvrModel==='Non identifié'?'غير محدد':'معلومات مدخلة'}</b></div>
   <div><small>ملاحظات المراقبة</small><b>{events.length}</b></div>
  </div>
  <section className="purchase-panel">
   <div className="surv-section-head"><h3><Settings2 size={17}/> إعدادات جهاز التسجيل DVR</h3><span className="surv-pending">بانتظار التعرف على الجهاز</span></div>
   <div className="surv-fields">
    <label>الماركة<input value={config.dvrBrand} onChange={e=>setConfig({...config,dvrBrand:e.target.value})} placeholder="Hikvision / Dahua / ..." /></label>
    <label>الموديل<input value={config.dvrModel} onChange={e=>setConfig({...config,dvrModel:e.target.value})} placeholder="رقم الموديل المكتوب على الملصق"/></label>
    <label>عنوان IP داخل الشبكة<input value={config.dvrIp} onChange={e=>setConfig({...config,dvrIp:e.target.value})} placeholder="مثال: 192.168.1.100"/></label>
    <label>منفذ واجهة الويب<input value={config.webPort} onChange={e=>setConfig({...config,webPort:e.target.value})} placeholder="مثال: 80"/></label>
    <label>البروتوكول / القدرة<select value={config.protocol} onChange={e=>setConfig({...config,protocol:e.target.value})}><option value="unknown">غير معروف — يحتاج فحص</option><option value="rtsp">RTSP متاح</option><option value="onvif">ONVIF متاح</option><option value="http">واجهة HTTP فقط</option><option value="proprietary">تطبيق / بروتوكول خاص بالشركة</option></select></label>
    <label>عدد قنوات DVR<input type="number" min="1" max="64" value={config.channels} onChange={e=>setConfig({...config,channels:e.target.value})}/></label>
   </div>
   <label className="surv-notes-label">ملاحظات تقنية<textarea rows="2" value={config.notes} onChange={e=>setConfig({...config,notes:e.target.value})}/></label>
   <div className="surv-actions"><button className="purchase-primary" onClick={save}><Save size={14}/> حفظ الإعدادات</button><button className="purchase-secondary" onClick={openDvr}><ExternalLink size={14}/> فتح واجهة DVR</button></div>
   <p className="surv-help"><CircleHelp size={14}/> لا تُدخل بيانات الدخول هنا. يلزم أولاً تحديد نوع الجهاز وطريقة الربط المناسبة، ثم تنفيذ التكامل بعد اختبار الشبكة والبروتوكول.</p>
   <p className="surv-help"><CircleHelp size={14}/> زر فتح واجهة DVR يفتح عنوان الشبكة فقط؛ لا يؤكد الاتصال ولا يختبر بيانات الدخول أو RTSP.</p>
  </section>
  <section className="purchase-panel">
   <div className="surv-section-head"><h3><Camera size={17}/> توزيع الكاميرات الثماني</h3><span className="surv-muted">تسمية المناطق قابلة للتعديل</span></div>
   <div className="surv-camera-grid">{cameras.map(cam=><article className="surv-camera" key={cam.id}>
    <div className="surv-camera-top"><span className="surv-camera-icon"><Camera size={18}/></span><b>CH {String(cam.id).padStart(2,'0')}</b><span className="surv-unknown"><WifiOff size={12}/> غير متصلة</span></div>
    <label>اسم الكاميرا<input value={cam.name} onChange={e=>updateCamera(cam.id,'name',e.target.value)}/></label>
    <label>المنطقة / الموقع<input value={cam.zone} onChange={e=>updateCamera(cam.id,'zone',e.target.value)}/></label>
    <small>الحالة: لم يتم اختبار الإشارة أو القناة.</small>
   </article>)}</div>
   <div className="surv-actions"><button className="purchase-primary" onClick={save}><Save size={14}/> حفظ أسماء الكاميرات</button></div>
  </section>
  <section className="purchase-panel">
   <h3><ClipboardList size={17}/> سجل الملاحظات والحوادث</h3>
   <form className="surv-event-form" onSubmit={addEvent}>
    <label>القناة<select value={eventForm.cameraId} onChange={e=>setEventForm({...eventForm,cameraId:e.target.value})}>{cameras.map(c=><option key={c.id} value={c.id}>CH {c.id} — {c.name}</option>)}</select></label>
    <label>نوع الملاحظة<select value={eventForm.type} onChange={e=>setEventForm({...eventForm,type:e.target.value})}>{eventTypes.map(t=><option key={t}>{t}</option>)}</select></label>
    <label>التاريخ والوقت<input type="datetime-local" value={eventForm.date} onChange={e=>setEventForm({...eventForm,date:e.target.value})}/></label>
    <label>الإجراء<select value={eventForm.action} onChange={e=>setEventForm({...eventForm,action:e.target.value})}><option>À vérifier</option><option>Vérifié</option><option>Sans suite</option></select></label>
    <label className="surv-event-description">الوصف<textarea rows="2" value={eventForm.description} onChange={e=>setEventForm({...eventForm,description:e.target.value})} placeholder="اكتب ما لاحظته وما يجب مراجعته..."/></label>
    <button className="purchase-primary"><Plus size={14}/> تسجيل الملاحظة</button>
   </form>
   <div className="surv-filter"><span>سجل الملاحظات ({filteredEvents.length})</span><select value={eventFilter} onChange={e=>setEventFilter(e.target.value)}><option>كل الحالات</option><option>À vérifier</option><option>Vérifié</option><option>Sans suite</option></select></div>
   {!filteredEvents.length?<p className="purchase-empty">لا توجد ملاحظات مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>القناة</th><th>النوع</th><th>الوصف</th><th>الإجراء</th></tr></thead><tbody>{filteredEvents.map(e=><tr key={e.id}><td>{e.date?.replace('T',' ')}</td><td>{e.cameraName}</td><td>{e.type}</td><td>{e.description}</td><td><select value={e.action} onChange={ev=>changeAction(e.id,ev.target.value)}><option>À vérifier</option><option>Vérifié</option><option>Sans suite</option></select></td></tr>)}</tbody></table></div>}
  </section>
  <div className="purchase-footnote">البرنامج حالياً يسجل إعدادات وملاحظات يدوية فقط. لا يسجل الفيديو ولا يكتشف الحركة ولا يرسل تنبيهات تلقائية. لا تفتح منافذ DVR مباشرة على الإنترنت؛ استخدم شبكة محلية أو VPN آمن، وغيّر كلمة المرور الافتراضية.</div>
 </div></LanguageBoundary>;
}
