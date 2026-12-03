import {useMemo,useState} from 'react';
import {Plus,Trash2,Save,ClipboardCheck,PackageCheck,AlertTriangle,Search,Truck,FileText,CalendarDays,CheckCircle2} from 'lucide-react';
const money=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' DA';
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const blankLine=()=>({code:'',quantity:'1',price:'',lot:'',expiry:''});
export default function Purchases({mode='Factures fournisseurs'}){
const [products]=useState(()=>read('soummam-nomenclature-v1',[]));
const [suppliers,setSuppliers]=useState(()=>read('soummam-suppliers-v1',[]));
const [invoices,setInvoices]=useState(()=>read('soummam-purchase-invoices-v1',[]));
const [stock,setStock]=useState(()=>read('soummam-stock-lots-v1',[]));
const [supplierForm,setSupplierForm]=useState({name:'',phone:'',taxId:''});
const [showSupplier,setShowSupplier]=useState(false);
const [form,setForm]=useState({number:'',date:new Date().toISOString().slice(0,10),supplierId:'',notes:''});
const [lines,setLines]=useState([blankLine()]);
const [search,setSearch]=useState('');
const [notice,setNotice]=useState('Les factures restent en brouillon jusqu’au contrôle et à la réception explicite.');
const persist=(key,data,setter)=>{setter(data);try{localStorage.setItem(key,JSON.stringify(data));setNotice('Enregistrement effectué sur ce poste.')}catch{setNotice('Erreur de sauvegarde locale.')}};
const currentSupplier=id=>suppliers.find(s=>String(s.id)===String(id));
const invoiceTotal=lines.reduce((sum,l)=>sum+(Number(l.quantity)||0)*(Number(l.price)||0),0);
const updateLine=(i,k,v)=>setLines(rows=>rows.map((r,j)=>j===i?{...r,[k]:v}:r));
const saveSupplier=e=>{e.preventDefault();if(!supplierForm.name.trim())return;const next=[...suppliers,{...supplierForm,id:Date.now()}];persist('soummam-suppliers-v1',next,setSuppliers);setSupplierForm({name:'',phone:'',taxId:''});setShowSupplier(false)};
const saveInvoice=()=>{if(!form.number.trim()||!form.supplierId||!lines.length||lines.some(l=>!l.code.trim()||Number(l.quantity)<=0||l.price===''||Number(l.price)<0)){setNotice('Complétez le numéro, le fournisseur et chaque ligne (code, quantité, prix).');return}
const found=lines.map(l=>({...l,product:products.find(p=>p.code.toLowerCase()===l.code.trim().toLowerCase()||(p.barcode&&p.barcode===l.code.trim()))}));
const invoice={id:Date.now(),...form,lines:found,total:invoiceTotal,status:'Brouillon',createdAt:new Date().toISOString()};
persist('soummam-purchase-invoices-v1',[invoice,...invoices],setInvoices);setForm({number:'',date:new Date().toISOString().slice(0,10),supplierId:'',notes:''});setLines([blankLine()])};
const control=inv=>{const issues=inv.lines.filter(l=>!l.product||Number(l.quantity)<=0||l.price==='');const priceWarnings=inv.lines.filter(l=>l.product&&Number(l.price)!==Number(l.product.referencePrice));const updated=invoices.map(x=>x.id===inv.id?{...x,status:issues.length?'À corriger':'Contrôlée'}:x);persist('soummam-purchase-invoices-v1',updated,setInvoices);if(issues.length)setNotice(issues.length+' ligne(s) inconnue(s) ou incomplète(s). Corrigez la facture avant réception.');else if(priceWarnings.length)setNotice(priceWarnings.length+' prix différent(s) du prix de référence : vérifiez-les avant de réceptionner. La facture reste contrôlée, sans validation automatique des écarts.');else setNotice('Contrôle terminé : les prix correspondent aux références enregistrées.')};
const receive=inv=>{if(inv.status!=='Contrôlée'){setNotice('La facture doit d’abord être contrôlée.');return}if(inv.lines.some(l=>!l.product)){setNotice('Une ligne sans correspondance article empêche la réception.');return}
const lots=inv.lines.map((l,i)=>({id:inv.id+'-'+i,invoiceId:inv.id,invoiceNumber:inv.number,supplier:currentSupplier(inv.supplierId)?.name||'—',code:l.product.code,name:l.product.name,quantity:Number(l.quantity),remaining:Number(l.quantity),unit:l.product.unit||'Carton',unitPrice:Number(l.price),lot:l.lot||'Non renseigné',expiry:l.expiry||'',receivedAt:new Date().toISOString()}));
persist('soummam-stock-lots-v1',[...lots,...stock],setStock);
const updated=invoices.map(x=>x.id===inv.id?{...x,status:'Réceptionnée',receivedAt:new Date().toISOString()}:x);persist('soummam-purchase-invoices-v1',updated,setInvoices)};
const visible=invoices.filter(i=>(i.number+' '+(currentSupplier(i.supplierId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
const isReceiving=mode==='Réceptions'||mode==='Stock & lots';
return <div className="purchase-wrap">
<div className="purchase-notice"><AlertTriangle size={16}/>{notice}</div>
<div className="purchase-tabs"><span className={!isReceiving?'active':''}><FileText size={15}/> Factures</span><span className={isReceiving?'active':''}><PackageCheck size={15}/> Réceptions & lots</span></div>
{!isReceiving&&<section className="purchase-panel">
<h3><Plus size={17}/> Enregistrer une facture fournisseur</h3>
<div className="purchase-fields"><label>N° facture<input value={form.number} onChange={e=>setForm({...form,number:e.target.value})} placeholder="Ex. FA-2026-001"/></label><label>Date facture<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label><label>Fournisseur<select value={form.supplierId} onChange={e=>setForm({...form,supplierId:e.target.value})}><option value="">Choisir un fournisseur</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><button className="purchase-secondary" onClick={()=>setShowSupplier(v=>!v)}><Plus size={15}/> Nouveau fournisseur</button></div>
{showSupplier&&<form className="supplier-inline" onSubmit={saveSupplier}><input required placeholder="Nom du fournisseur *" value={supplierForm.name} onChange={e=>setSupplierForm({...supplierForm,name:e.target.value})}/><input placeholder="Téléphone" value={supplierForm.phone} onChange={e=>setSupplierForm({...supplierForm,phone:e.target.value})}/><input placeholder="NIF (facultatif)" value={supplierForm.taxId} onChange={e=>setSupplierForm({...supplierForm,taxId:e.target.value})}/><button className="purchase-primary">Enregistrer</button></form>}
<h4>Lignes de facture</h4><div className="purchase-line-head"><span>Code article / code-barres</span><span>Quantité</span><span>Prix unitaire DA</span><span>Lot fournisseur</span><span>Date péremption</span><span></span></div>
{lines.map((l,i)=><div className="purchase-line" key={i}><input placeholder="Code article" value={l.code} onChange={e=>updateLine(i,'code',e.target.value)}/><input type="number" min="0.01" step="0.01" value={l.quantity} onChange={e=>updateLine(i,'quantity',e.target.value)}/><input type="number" min="0" step="0.01" placeholder="Prix" value={l.price} onChange={e=>updateLine(i,'price',e.target.value)}/><input placeholder="N° lot" value={l.lot} onChange={e=>updateLine(i,'lot',e.target.value)}/><input type="date" value={l.expiry} onChange={e=>updateLine(i,'expiry',e.target.value)}/><button className="purchase-delete" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><Trash2 size={15}/></button></div>)}
<div className="purchase-line-footer"><button className="purchase-secondary" onClick={()=>setLines(rows=>[...rows,blankLine()])}><Plus size={15}/> Ajouter une ligne</button><b>Total indicatif : {money(invoiceTotal)}</b><button className="purchase-primary" onClick={saveInvoice}><Save size={15}/> Enregistrer brouillon</button></div>
</section>}
<section className="purchase-panel">
<div className="purchase-list-head"><h3>{isReceiving?'Réceptions et lots en stock':'Historique des factures'}</h3>{!isReceiving&&<div className="purchase-search"><Search size={15}/><input placeholder="N° facture ou fournisseur" value={search} onChange={e=>setSearch(e.target.value)}/></div>}</div>
{isReceiving?<>{stock.length===0?<p className="purchase-empty">Aucun lot réceptionné. Une facture contrôlée apparaîtra ici après réception.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>Article</th><th>Code</th><th>Lot</th><th>Expiration</th><th>Qté reçue</th><th>Reste</th><th>Prix achat</th><th>Facture</th></tr></thead><tbody>{stock.map(l=><tr key={l.id}><td>{l.name}</td><td>{l.code}</td><td>{l.lot}</td><td>{l.expiry||'—'}</td><td>{l.quantity} {l.unit}</td><td><b>{l.remaining}</b></td><td>{money(l.unitPrice)}</td><td>{l.invoiceNumber}</td></tr>)}</tbody></table></div>}</>:<>{visible.length===0?<p className="purchase-empty">Aucune facture enregistrée pour le moment.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>Facture</th><th>Date</th><th>Fournisseur</th><th>Lignes</th><th>Total</th><th>État</th><th>Action</th></tr></thead><tbody>{visible.map(inv=><tr key={inv.id}><td><b>{inv.number}</b></td><td>{inv.date}</td><td>{currentSupplier(inv.supplierId)?.name||'Fournisseur supprimé'}</td><td>{inv.lines.length}</td><td>{money(inv.total)}</td><td><span className={'purchase-status '+(inv.status==='Réceptionnée'?'done':inv.status==='Contrôlée'?'checked':'pending')}>{inv.status}</span></td><td><div className="purchase-actions">{inv.status==='Brouillon'||inv.status==='À corriger'?<button onClick={()=>control(inv)}><ClipboardCheck size={14}/> Contrôler</button>:null}{inv.status==='Contrôlée'?<button onClick={()=>receive(inv)}><PackageCheck size={14}/> Réceptionner</button>:null}{inv.status==='Réceptionnée'?<CheckCircle2 size={16} color="#5d9469"/>:null}</div></td></tr>)}</tbody></table></div>}</>}
</section>
<div className="purchase-footnote">La réception ajoute un lot au stock local uniquement après contrôle explicite. Les quantités et dates sont à vérifier sur les documents physiques avant validation.</div>
</div>
}