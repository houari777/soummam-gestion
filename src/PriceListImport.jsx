import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted} from './storage.js';
import {money} from './printDocs.js';
import {Upload,Tags,AlertTriangle,History} from 'lucide-react';

const LIST_KEY='soummam-price-list-v1';
const LOG_KEY='soummam-price-list-log-v1';

const ttc=(ht,vat)=>Math.round(Number(ht)*(1+Number(vat)/100)*100)/100;

// Validates the file exported by the Achats program. Anything unexpected is rejected as a whole.
export function validatePriceList(data){
  if(!data||data.type!=='PRICE_LIST'||!Array.isArray(data.products)||!data.version)return 'ملف غير صالح: ليس قائمة أسعار صادرة من برنامج المشتريات.';
  const codes=new Set();
  for(const p of data.products){
    if(!p||typeof p.code!=='string'||!p.code.trim()||typeof p.name!=='string')return 'يوجد منتج بلا رمز أو اسم.';
    if(!Number.isFinite(Number(p.salePrice))||Number(p.salePrice)<0)return 'سعر غير صالح للمنتج '+p.code+'.';
    if(![0,9,19].includes(Number(p.vat)))return 'نسبة ضريبة غير معروفة للمنتج '+p.code+'.';
    const key=p.code.trim().toLowerCase();
    if(codes.has(key))return 'رمز مكرر في الملف: '+p.code+'.';
    codes.add(key);
  }
  return '';
}

export default function PriceListImport({language='ar'}){
 const ar=language==='ar';
 const tx=(fr,arText)=>ar?arText:fr;
 const [list,setList]=useState(()=>readKey(LIST_KEY,null));
 const [log,setLog]=useState(()=>readKey(LOG_KEY,[]));
 const [search,setSearch]=useState('');
 const [notice,setNotice]=useState(tx('Importez la dernière liste de prix exportée depuis le programme Achats & Stock. Les prix d’achat ne sont jamais transmis.','استورد آخر قائمة أسعار صادرة من برنامج المشتريات والمخزون. أسعار الشراء لا تُرسل أبداً.'));

 const visible=useMemo(()=>(list?.products||[]).filter(p=>[p.code,p.barcode,p.name].join(' ').toLowerCase().includes(search.toLowerCase())),[list,search]);

 const importFile=async file=>{
  if(!file)return;
  if(isCorrupted(LIST_KEY)||isCorrupted(LOG_KEY)){setNotice(tx('Données corrompues : aucune écriture effectuée.','بيانات تالفة على هذا الجهاز: لم يتم أي حفظ.'));return}
  let data;
  try{data=JSON.parse(await file.text())}catch{setNotice(tx('Fichier illisible.','تعذرت قراءة الملف.'));return}
  const problem=validatePriceList(data);
  if(problem){setNotice(problem);return}
  // An older list never replaces a newer one by accident.
  if(list&&String(data.version)<String(list.version)){
   setNotice(tx('Cette liste est plus ancienne que celle déjà importée. Importez la plus récente.','هذه القائمة أقدم من القائمة المستوردة حالياً. استورد الأحدث.'));return;
  }
  const next={version:data.version,importedAt:new Date().toISOString(),products:data.products.map(p=>({code:p.code.trim(),barcode:p.barcode||'',name:p.name,format:p.format||'',pack:p.pack||'',unit:p.unit||'Carton',salePrice:Number(p.salePrice),vat:Number(p.vat)}))};
  const nextLog=[{version:next.version,importedAt:next.importedAt,count:next.products.length,file:file.name},...log].slice(0,50);
  if(!writeKeys([[LIST_KEY,next],[LOG_KEY,nextLog]])){setNotice(tx('Échec de sauvegarde. Rien n’a été modifié.','تعذر الحفظ. لم يتغير شيء.'));return}
  setList(next);setLog(nextLog);
  setNotice(tx('Liste importée : ','تم استيراد القائمة: ')+next.products.length+tx(' articles.',' منتجاً.'));
 };

 return <LanguageBoundary language={language}><div className="purchase-wrap">
  <div className="purchase-notice"><AlertTriangle size={16}/>{notice}</div>
  <section className="purchase-panel">
   <h3><Tags size={17}/> {tx('Liste de prix de vente','قائمة أسعار البيع')}</h3>
   <div className="purchase-fields">
    <label>{tx('Fichier exporté par Achats (JSON)','الملف الصادر من المشتريات (JSON)')}<input type="file" accept="application/json,.json" onChange={e=>{importFile(e.target.files?.[0]);e.target.value=''}}/></label>
    <label>{tx('Version actuelle','النسخة الحالية')}<input readOnly value={list?String(list.version).replace('T',' ').slice(0,16):'—'}/></label>
    <label>{tx('Articles','المنتجات')}<input readOnly value={list?list.products.length:0}/></label>
   </div>
   <p className="surv-help"><Upload size={14}/> {tx('Les prix de cette liste remplissent automatiquement le prix des lignes de commande. Le poste Ventes ne voit jamais le coût d’achat.','أسعار هذه القائمة تملأ تلقائياً سعر سطور الطلبية. برنامج المبيعات لا يرى تكلفة الشراء أبداً.')}</p>
  </section>
  <section className="purchase-panel">
   <div className="purchase-list-head"><h3>{tx('Articles et prix','المنتجات والأسعار')}</h3><div className="purchase-search"><input placeholder={tx('Code, nom, code-barres…','الرمز أو الاسم أو الباركود…')} value={search} onChange={e=>setSearch(e.target.value)}/></div></div>
   {!list?<p className="purchase-empty">{tx('Aucune liste importée.','لم تُستورد أي قائمة بعد.')}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Code','الرمز')}</th><th>{tx('Désignation','التسمية')}</th><th>{tx('Prix HT','السعر HT')}</th><th>{tx('TVA','الضريبة')}</th><th>{tx('Prix TTC','السعر TTC')}</th></tr></thead><tbody>{visible.map(p=><tr key={p.code}><td><b>{p.code}</b><small>{p.barcode||'—'}</small></td><td>{p.name}<small>{p.format} {p.pack}</small></td><td>{money(p.salePrice)}</td><td>{p.vat} %</td><td><b>{money(ttc(p.salePrice,p.vat))}</b></td></tr>)}</tbody></table></div>}
  </section>
  <section className="purchase-panel">
   <h3><History size={17}/> {tx('Journal des imports','سجل الاستيراد')}</h3>
   {!log.length?<p className="purchase-empty">{tx('Aucun import.','لا يوجد استيراد.')}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Date d’import','تاريخ الاستيراد')}</th><th>{tx('Version','النسخة')}</th><th>{tx('Articles','المنتجات')}</th><th>{tx('Fichier','الملف')}</th></tr></thead><tbody>{log.map((l,i)=><tr key={i}><td>{String(l.importedAt).replace('T',' ').slice(0,16)}</td><td>{String(l.version).replace('T',' ').slice(0,16)}</td><td>{l.count}</td><td>{l.file}</td></tr>)}</tbody></table></div>}
  </section>
  <p className="purchase-footnote">{tx('Le fichier est validé en entier avant import : un seul article invalide rejette tout le fichier. Une liste plus ancienne ne remplace jamais une plus récente.','يُتحقق من الملف كاملاً قبل الاستيراد: منتج واحد غير صالح يرفض الملف كله. القائمة الأقدم لا تستبدل الأحدث أبداً.')}</p>
 </div></LanguageBoundary>;
}
