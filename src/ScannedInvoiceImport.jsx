import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay,roundQty} from './storage.js';
import {ScanLine,Upload,Save,AlertTriangle,RefreshCw,Trash2,Plus} from 'lucide-react';

const INVOICES_KEY='soummam-purchase-invoices-v1';
const SUPPLIERS_KEY='soummam-suppliers-v1';

// Turns "12/03/2026" or "12.03.2026" or "12-03-2026" into 2026-03-12.
function isoDate(text){
  const m=String(text||'').match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/);
  if(!m)return '';
  return m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
}
const num=s=>Number(String(s).replace(/\s/g,'').replace(',','.'));

// Heuristic extraction. Results are only suggestions: the user reviews every field before saving.
export function parseInvoiceText(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const numberMatch=String(text||'').match(/(?:facture|fact\.?|f\.?a\.?|n°|no\.?|num[ée]ro)\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,})/i);
  const items=[];
  for(const l of lines){
    // Expected row shape: CODE  designation words  quantity  unit price
    const m=l.match(/^([A-Z0-9][A-Z0-9\-]{1,})\s+(.+?)\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*$/i);
    if(m)items.push({code:m[1].toUpperCase(),name:m[2].trim(),quantity:String(num(m[3])),price:String(num(m[4])),lot:'',expiry:'',ok:true});
  }
  const totalMatch=String(text||'').match(/total[^0-9]{0,20}(\d[\d\s]*(?:[.,]\d+)?)/i);
  return {
    number:numberMatch?numberMatch[1]:'',
    date:isoDate(text),
    lines:items.length?items:[{code:'',name:'',quantity:'1',price:'',lot:'',expiry:'',ok:false}],
    totalHint:totalMatch?num(totalMatch[1]):null
  };
}

export default function ScannedInvoiceImport({language='ar'}){
 const ar=language==='ar';
 const tx=(fr,arText)=>ar?arText:fr;
 const [suppliers]=useState(()=>readKey(SUPPLIERS_KEY,[]));
 const [invoices,setInvoices]=useState(()=>readKey(INVOICES_KEY,[]));
 const [supplierId,setSupplierId]=useState('');
 const [draft,setDraft]=useState(null);
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [sourceName,setSourceName]=useState('');
 const [notice,setNotice]=useState(tx('Scannez la facture en JPG ou PNG (300 dpi recommandé), puis importez-la. Vérifiez chaque champ avant de l’enregistrer.','امسح الفاتورة بصيغة JPG أو PNG (يفضل 300 dpi)، ثم استوردها. تحقق من كل حقل قبل الحفظ.'));

 const runOcr=async file=>{
  if(!file)return;
  if(!/^image\//.test(file.type)){setNotice(tx('Formats acceptés : JPG et PNG. Convertissez le PDF en image avant l’import.','الصيغ المقبولة: JPG وPNG. حوّل ملف PDF إلى صورة قبل الاستيراد.'));return}
  setBusy(true);setProgress(0);setSourceName(file.name);
  try{
   // Loaded on demand so the main application stays light.
   const {createWorker}=await import('tesseract.js');
   const worker=await createWorker(['fra','ara'],1,{logger:m=>{if(m.status==='recognizing text')setProgress(Math.round((m.progress||0)*100))}});
   const {data}=await worker.recognize(file);
   await worker.terminate();
   const parsed=parseInvoiceText(data.text);
   setDraft({...parsed,raw:data.text});
   setNotice(tx('Lecture terminée. Les valeurs proposées doivent être vérifiées avec la facture papier.','اكتملت القراءة. القيم المقترحة يجب مراجعتها مع الفاتورة الورقية.'));
  }catch(error){
   setNotice(tx('Échec de la lecture (vérifiez la connexion pour le téléchargement initial des langues) : ','تعذرت القراءة (تحقق من الاتصال عند أول استعمال لتحميل ملفات اللغة): ')+String(error?.message||error));
  }finally{setBusy(false)}
 };

 const updateLine=(i,k,v)=>setDraft(d=>({...d,lines:d.lines.map((l,j)=>j===i?{...l,[k]:v,ok:true}:l)}));
 const removeLine=i=>setDraft(d=>({...d,lines:d.lines.filter((_,j)=>j!==i)}));
 const addLine=()=>setDraft(d=>({...d,lines:[...d.lines,{code:'',name:'',quantity:'1',price:'',lot:'',expiry:'',ok:false}]}));

 const save=()=>{
  if(!draft){return}
  if(isCorrupted(INVOICES_KEY)){setNotice(tx('Données corrompues : aucune écriture effectuée.','بيانات تالفة على هذا الجهاز: لم يتم أي حفظ.'));return}
  if(!supplierId){setNotice(tx('Choisissez le fournisseur.','اختر المورد.'));return}
  if(!draft.number.trim()||!draft.date){setNotice(tx('Le numéro et la date de facture sont obligatoires.','رقم الفاتورة وتاريخها إلزاميان.'));return}
  if(invoices.some(x=>String(x.supplierId)===String(supplierId)&&String(x.number).trim().toLowerCase()===draft.number.trim().toLowerCase())){
   setNotice(tx('Ce numéro existe déjà pour ce fournisseur.','رقم هذه الفاتورة مسجل مسبقاً لهذا المورد.'));return;
  }
  const lines=draft.lines.map(l=>({code:String(l.code||'').trim(),name:String(l.name||'').trim(),quantity:roundQty(l.quantity),price:Number(l.price),lot:l.lot||'',expiry:l.expiry||'',product:null}));
  if(lines.some(l=>!l.code||!(l.quantity>0)||!Number.isFinite(l.price)||l.price<0)){
   setNotice(tx('Chaque ligne doit avoir un code, une quantité positive et un prix.','كل سطر يجب أن يحتوي على رمز وكمية موجبة وسعر.'));return;
  }
  const total=lines.reduce((s,l)=>s+l.quantity*l.price,0);
  const invoice={id:Date.now(),number:draft.number.trim(),date:draft.date,supplierId,lines,total,notes:'Importée depuis scan : '+sourceName,status:'Brouillon',source:'SCAN',createdAt:new Date().toISOString()};
  const next=[invoice,...invoices];
  if(!writeKeys([[INVOICES_KEY,next]])){setNotice(tx('Erreur de sauvegarde. Rien n’a été modifié.','تعذر الحفظ. لم يتغير شيء.'));return}
  setInvoices(next);setDraft(null);setSourceName('');
  setNotice(tx('Facture enregistrée en brouillon. Contrôlez-la puis réceptionnez-la depuis Achats.','تم حفظ الفاتورة كمسودة. راجعها ثم استلمها من قسم المشتريات.'));
 };

 return <LanguageBoundary language={language}><div className="purchase-wrap">
  <div className="purchase-notice"><AlertTriangle size={16}/>{notice}</div>
  <section className="purchase-panel">
   <h3><ScanLine size={17}/> {tx('Importer une facture scannée','استيراد فاتورة ممسوحة ضوئياً')}</h3>
   <div className="purchase-fields">
    <label>{tx('Fournisseur','المورد')}<select value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">{tx('Choisir','اختر')}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label>{tx('Image de la facture (JPG / PNG)','صورة الفاتورة (JPG / PNG)')}<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e=>runOcr(e.target.files?.[0])}/></label>
   </div>
   {busy&&<div className="purchase-notice"><RefreshCw size={15}/> {tx('Lecture en cours','جاري القراءة')} {progress}%</div>}
  </section>
  {draft&&<section className="purchase-panel">
   <h3>{tx('Vérification avant enregistrement','المراجعة قبل الحفظ')}</h3>
   <div className="purchase-fields">
    <label>{tx('N° facture','رقم الفاتورة')}<input value={draft.number} onChange={e=>setDraft({...draft,number:e.target.value})}/></label>
    <label>{tx('Date','التاريخ')}<input type="date" value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})}/></label>
   </div>
   <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Code','الرمز')}</th><th>{tx('Désignation','التسمية')}</th><th>{tx('Quantité','الكمية')}</th><th>{tx('Prix unitaire','سعر الوحدة')}</th><th>{tx('Lot','الدفعة')}</th><th>{tx('Expiration','الصلاحية')}</th><th></th></tr></thead><tbody>{draft.lines.map((l,i)=><tr key={i} className={l.ok?'':'purchase-warn-row'}><td><input value={l.code} onChange={e=>updateLine(i,'code',e.target.value)}/></td><td><input value={l.name} onChange={e=>updateLine(i,'name',e.target.value)}/></td><td><input type="number" min="0" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/></td><td><input type="number" min="0" step="0.01" value={l.price} onChange={e=>updateLine(i,'price',e.target.value)}/></td><td><input value={l.lot} onChange={e=>updateLine(i,'lot',e.target.value)}/></td><td><input type="date" value={l.expiry} onChange={e=>updateLine(i,'expiry',e.target.value)}/></td><td><button className="purchase-delete" onClick={()=>removeLine(i)}><Trash2 size={14}/></button></td></tr>)}</tbody></table></div>
   <div className="purchase-line-footer"><button className="purchase-secondary" onClick={addLine}><Plus size={14}/> {tx('Ajouter une ligne','إضافة سطر')}</button>{draft.totalHint!=null&&<span className="purchase-muted">{tx('Total lu sur la facture','المجموع المقروء على الفاتورة')} : {draft.totalHint}</span>}<button className="purchase-primary" onClick={save}><Save size={14}/> {tx('Enregistrer en brouillon','حفظ كمسودة')}</button></div>
   <details><summary>{tx('Texte brut lu par l’OCR','النص الخام المقروء')}</summary><pre className="scan-raw">{draft.raw}</pre></details>
  </section>}
  <p className="purchase-footnote"><Upload size={13}/> {tx('La lecture automatique n’est pas fiable à 100 % sur les factures imprimées : chaque ligne doit être contrôlée contre le document papier. Aucune donnée n’est enregistrée sans votre validation.','القراءة الآلية غير دقيقة بنسبة 100% على الفواتير المطبوعة: يجب مراجعة كل سطر مع الوثيقة الورقية. لا يُحفظ شيء دون مصادقتك.')}</p>
 </div></LanguageBoundary>;
}
