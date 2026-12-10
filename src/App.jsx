import { useEffect, useState } from 'react';
import Nomenclature from './Nomenclature.jsx';
import Purchases from './Purchases.jsx';
import StockMovements from './StockMovements.jsx';
import Stocktake from './Stocktake.jsx';
import SalesDispatch from './SalesDispatch.jsx';
import SalesBilling from './SalesBilling.jsx';
import SalesReturns from './SalesReturns.jsx';
import SupplierReturns from './SupplierReturns.jsx';
import SupplierAccounts from './SupplierAccounts.jsx';
import WhatsAppCenter from './WhatsAppCenter.jsx';
import Surveillance from './Surveillance.jsx';
import SalesDashboard from './SalesDashboard.jsx';
import DeliveryRoutes from './DeliveryRoutes.jsx';
import SalesReports from './SalesReports.jsx';
import Contacts from './Contacts.jsx';
import PurchaseReports from './PurchaseReports.jsx';
import CounterSales from './CounterSales.jsx';
import SyncCenter from './SyncCenter.jsx';
import AdminSalesOverview from './AdminSalesOverview.jsx';
import {
  Activity, Archive, ArrowDownToLine, ArrowLeftRight, BarChart3, Bell,
  Boxes, Building2, CalendarDays, CarFront, CheckCircle2, ClipboardList,
  FileCheck2, FileText, Gauge, LayoutDashboard, Menu, Package, Plus,
  Search, Settings, ShoppingBag, ShoppingCart, Truck, Users, Wallet,
  Warehouse, X, Languages, Milk, Network
} from 'lucide-react';

const labels = {
  ar: {
    brandSub:'إدارة توزيع منتجات صومام', workspace:'مساحة العمل', purchases:'المشتريات والمخزون',
    sales:'المبيعات والتوزيع', mainMenu:'القائمة الرئيسية', overview:'لوحة القيادة',
    nomenclature:'الأصناف والأسعار', stocktake:'الجرد والفروقات', suppliers:'الموردون',
    supplierInvoices:'فواتير الموردين', receiving:'استلام البضائع', stockLots:'المخزون والدفعات',
    movements:'حركات المخزون', supplierReturns:'إرجاع إلى المورد', supplierAccounts:'كشوف حساب الموردين', purchaseReports:'تقارير المشتريات',
    customers:'الزبائن', counterSales:'مبيعات المحل', orders:'الطلبيات والتحضير',
    loading:'تحميل البضائع', drivers:'السائقون والمركبات', routes:'الجولات والتوصيل',
    deliveryDocs:'التسليم وسندات التسليم', invoices:'الفواتير', collections:'التحصيل والديون',
    customerReturns:'مرتجعات الزبائن', whatsapp:'مركز واتساب', surveillance:'مراقبة المخزن',
    reports:'التقارير', settings:'الإعدادات', local:'تشغيل محلي', standalone:'جهاز مستقل',
    close:'إغلاق', openMenu:'فتح القائمة', supplyArea:'فضاء التموين', salesArea:'الفضاء التجاري',
    module:'قسم', workspaceSuffix:'— إدارة', today:'اليوم', welcome:'مرحباً بك في',
    centralize:'تابع مشترياتك ومخزونك وعمليات التوزيع من مكان واحد.',
    access:'الدخول إلى الأقسام', organized:'تسيير منظم', distribution:'توزيع منتجات صومام',
    indicators:'مؤشرات النشاط', indicatorsNote:'تظهر المؤشرات بعد تسجيل أولى العمليات.',
    articles:'الأصناف المسجلة', dailyOps:'عمليات اليوم', availableStock:'المخزون المتاح',
    alerts:'تنبيهات للمتابعة', enterData:'بانتظار إدخال البيانات', noData:'لا توجد بيانات مسجلة بعد',
    localBase:'بيانات هذا الجهاز', noAlerts:'لا توجد تنبيهات', quick:'وصول سريع',
    quickNote:'افتح أحد أقسام العمل', workstation:'حالة الجهاز', architecture:'بيئة التشغيل',
    independent:'بيانات محلية مستقلة', independentNote:'تُحفظ البيانات على هذا الجهاز فقط.',
    localWork:'التشغيل المحلي', localWorkNote:'لا يحتاج التسيير اليومي إلى اتصال دائم بالإنترنت.',
    trace:'تتبع العمليات', traceNote:'سجل الحركات والتعديلات حسب الوظائف المتاحة.',
    planned:'قيد التجهيز', active:'مفعّل', moduleBuild:'قسم قيد التطوير', moduleText:'هذا القسم قيد الاستكمال. ستتم إضافة شاشات الإدخال وقواعد العمل والتخزين بعد اختبارها.',
    back:'العودة إلى لوحة القيادة', footer:'حل لإدارة المشتريات والمخزون والمبيعات والتوزيع',
    language:'اللغة', arabic:'العربية', french:'Français', search:'بحث في الأقسام', sync:'مزامنة الجهازين', salesOverview:'متابعة المبيعات', notifications:'الإشعارات'
  },
  fr: {
    brandSub:'Gestion de distribution des produits Soummam', workspace:'ESPACE DE TRAVAIL',
    purchases:'Achats & Stock', sales:'Ventes & Distribution', mainMenu:'MENU PRINCIPAL',
    overview:'Vue générale', nomenclature:'Articles & tarifs', stocktake:'Inventaire & écarts',
    suppliers:'Fournisseurs', supplierInvoices:'Factures fournisseurs', receiving:'Réceptions',
    stockLots:'Stock & lots', movements:'Mouvements de stock', supplierReturns:'Retours fournisseurs', supplierAccounts:'Relevés fournisseurs',
    purchaseReports:'Rapports achats', customers:'Clients', counterSales:'Ventes comptoir',
    orders:'Commandes & préparation', loading:'Chargements', drivers:'Chauffeurs & véhicules',
    routes:'Tournées & livraisons', deliveryDocs:'Livraisons & bons', invoices:'Factures',
    collections:'Encaissements & dettes', customerReturns:'Retours clients',
    whatsapp:'Centre WhatsApp', surveillance:'Surveillance du dépôt', reports:'Rapports',
    settings:'Paramètres', local:'Fonctionnement local', standalone:'Poste autonome',
    close:'Fermer', openMenu:'Ouvrir le menu', supplyArea:'ESPACE APPROVISIONNEMENT',
    salesArea:'ESPACE COMMERCIAL', module:'Module', workspaceSuffix:'— espace de gestion',
    today:'AUJOURD’HUI', welcome:'Bienvenue dans votre espace', centralize:'Pilotez les achats, le stock et la distribution des produits Soummam depuis un seul espace.',
    access:'Accéder aux modules', organized:'Gestion organisée', distribution:'Distribution Soummam',
    indicators:'Indicateurs clés', indicatorsNote:'Les indicateurs apparaîtront après les premières opérations.',
    articles:'Articles référencés', dailyOps:'Opérations du jour', availableStock:'Stock disponible',
    alerts:'Alertes à traiter', enterData:'En attente de saisie', noData:'Aucune donnée enregistrée',
    localBase:'Données de ce poste', noAlerts:'Aucune alerte', quick:'Accès rapide',
    quickNote:'Ouvrir un module de travail', workstation:'État du poste', architecture:'Environnement de travail',
    independent:'Données locales indépendantes', independentNote:'Les données sont conservées sur ce poste uniquement.',
    localWork:'Fonctionnement local', localWorkNote:'La gestion quotidienne ne nécessite pas une connexion permanente.',
    trace:'Traçabilité des opérations', traceNote:'Historique des mouvements et modifications selon les fonctions disponibles.',
    planned:'En préparation', active:'Actif', moduleBuild:'Module en développement', moduleText:'Ce module est en cours de finalisation. Les écrans de saisie, les règles métier et le stockage seront ajoutés après validation.',
    back:'Retour au tableau de bord', footer:'Solution de gestion des achats, du stock, des ventes et de la distribution',
    language:'Langue', arabic:'العربية', french:'Français', search:'Rechercher un module', sync:'Synchronisation LAN', salesOverview:'Suivi commercial', notifications:'Notifications'
  }
};

const workspaces = {
  achats: { modules: [
    ['overview','LayoutDashboard'],['nomenclature','ClipboardList'],['stocktake','ClipboardList'],
    ['suppliers','Building2'],['supplierInvoices','FileText'],['receiving','ArrowDownToLine'],
    ['stockLots','Warehouse'],['movements','ArrowLeftRight'],['supplierReturns','ArrowLeftRight'],
    ['purchaseReports','BarChart3'],['supplierAccounts','Wallet'],['salesOverview','BarChart3'],['sync','Network']
  ]},
  ventes: { modules: [
    ['overview','LayoutDashboard'],['customers','Users'],['counterSales','ShoppingCart'],
    ['orders','ClipboardList'],['loading','Package'],['drivers','CarFront'],['routes','Truck'],
    ['deliveryDocs','Truck'],['invoices','FileText'],['collections','Wallet'],
    ['customerReturns','ArrowLeftRight'],['whatsapp','Bell'],['surveillance','Activity'],['reports','BarChart3'],['sync','Network']
  ]}
};
const icons = {LayoutDashboard,ClipboardList,Building2,FileText,ArrowDownToLine,Warehouse,ArrowLeftRight,BarChart3,Users,ShoppingCart,Package,CarFront,Truck,Wallet,Bell,Activity,Network};
const stats = [{key:'articles',value:'—',note:'enterData',icon:Boxes},{key:'dailyOps',value:'—',note:'noData',icon:ShoppingBag},{key:'availableStock',value:'—',note:'localBase',icon:Warehouse},{key:'alerts',value:'0',note:'noAlerts',icon:CheckCircle2}];

// Every workspace module renders through its own Arabic/French language boundary.
const BUILD_ROLE = import.meta.env.VITE_WORKSTATION_ROLE === 'admin' || import.meta.env.VITE_WORKSTATION_ROLE === 'sales' ? import.meta.env.VITE_WORKSTATION_ROLE : 'combined';

export default function App() {
  const [language,setLanguage] = useState(()=>{const saved=localStorage.getItem('soummam-language');return saved==='fr'?'fr':'ar';});
  const [workspace,setWorkspace] = useState(BUILD_ROLE === 'sales' ? 'ventes' : 'achats');
  const [active,setActive] = useState('overview');
  const [sidebarOpen,setSidebarOpen] = useState(false);
  const [query,setQuery] = useState('');
  const t=labels[language], rtl=language==='ar';
  useEffect(()=>{
    const root=document.documentElement;
    root.lang=language;
    root.dir=rtl?'rtl':'ltr';
    root.dataset.language=language;
    document.body.lang=language;
    document.body.dir=rtl?'rtl':'ltr';
  },[language,rtl]);
  const modules=workspaces[workspace].modules;
  const filtered=modules.filter(([key])=>t[key].toLowerCase().includes(query.toLowerCase()));
  const changeLanguage=value=>{if(value!=='ar'&&value!=='fr')return;setLanguage(value);try{localStorage.setItem('soummam-language',value);}catch{/* Keep the current session language when storage is unavailable. */}};
  const changeWorkspace=value=>{if (BUILD_ROLE !== 'combined') return; setWorkspace(value);setActive('overview');setQuery('');setSidebarOpen(false);};
  const setModule=key=>{setActive(key);setSidebarOpen(false);};
  const moduleMap={
    purchaseReports:<PurchaseReports language={language}/>,
    suppliers:<Contacts kind="suppliers" language={language}/>,
    customers:<Contacts kind="customers" language={language}/>,
    counterSales:<CounterSales language={language}/>,
    sync:<SyncCenter language={language}/>,
    salesOverview:<AdminSalesOverview language={language}/>,
    nomenclature:<Nomenclature language={language}/>, movements:<StockMovements language={language}/>, stocktake:<Stocktake language={language}/>,
    supplierReturns:<SupplierReturns language={language}/>, supplierAccounts:<SupplierAccounts language={language}/>, supplierInvoices:<Purchases language={language} mode="Factures fournisseurs"/>,
    receiving:<Purchases language={language} mode="Réceptions"/>,stockLots:<Purchases language={language} mode="Stock & lots"/>,
    orders:<SalesDispatch language={language} mode="Commandes & préparation"/>,loading:<SalesDispatch language={language} mode="Chargements"/>,
    drivers:<SalesDispatch language={language} mode="Vendeurs & véhicules"/>,routes:<DeliveryRoutes language={language}/>,
    customerReturns:<SalesReturns language={language}/>,whatsapp:<WhatsAppCenter language={language}/>,surveillance:<Surveillance language={language}/>,
    deliveryDocs:<SalesBilling language={language} mode="Livraisons & BL"/>,invoices:<SalesBilling language={language} mode="Factures"/>,
    collections:<SalesBilling language={language} mode="Encaissements & dettes"/>,reports:<SalesReports language={language}/>
  };
  return <div className={`app-shell soummam-app ${rtl?'is-rtl':'is-ltr'}`} dir={rtl?'rtl':'ltr'} lang={language}>
    <aside className={`sidebar ${sidebarOpen?'sidebar-open':''}`}>
      <div className="brand">
        <div className="brand-mark"><img src="/assets/soummam-logo.svg" alt="SOUMMAM" /></div>
        <div className="brand-copy"><strong>SOUMMAM</strong><span>{t.brandSub}</span></div>
        <button className="icon-btn mobile-close" onClick={()=>setSidebarOpen(false)} aria-label={t.close}><X size={18}/></button>
      </div>
      {BUILD_ROLE === 'combined' && <><div className="workspace-label">{t.workspace}</div>
      <div className="workspace-switch">
        <button className={workspace==='achats'?'workspace-option selected':'workspace-option'} onClick={()=>changeWorkspace('achats')}><ShoppingCart size={17}/><span>{t.purchases}</span></button>
        <button className={workspace==='ventes'?'workspace-option selected':'workspace-option'} onClick={()=>changeWorkspace('ventes')}><Truck size={17}/><span>{t.sales}</span></button>
      </div></>}
      <div className="workspace-label menu-label">{t.mainMenu}</div>
      <label className="module-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></label>
      <nav className="nav-list">{filtered.map(([key,icon])=>{const Icon=icons[icon];return <button key={key} onClick={()=>setModule(key)} className={active===key?'nav-item active':'nav-item'}><Icon size={18}/><span>{t[key]}</span>{active===key&&<span className="active-dot"/>}</button>})}</nav>
      <div className="sidebar-bottom">
        <div className="offline-indicator"><span/>{t.local}</div>
        <div className="language-switch" aria-label={t.language}>
          <button type="button" lang="ar" aria-pressed={language==='ar'} className={language==='ar'?'selected':''} onClick={()=>changeLanguage('ar')}>العربية</button>
          <button type="button" lang="fr" aria-pressed={language==='fr'} className={language==='fr'?'selected':''} onClick={()=>changeLanguage('fr')}>FR</button>
        </div>
        <div className="version">SOUMMAM GESTION <b>v0.1.0</b></div>
      </div>
    </aside>
    {sidebarOpen&&<button className="mobile-scrim" onClick={()=>setSidebarOpen(false)} aria-label={t.close}/>}
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left"><button className="icon-btn mobile-menu" onClick={()=>setSidebarOpen(true)} aria-label={t.openMenu}><Menu size={20}/></button><div className="breadcrumb">Soummam <span>/</span>{t[active]}</div></div>
        <div className="topbar-right"><div className="local-chip"><span/>{t.standalone} · {workspace==='achats'?t.purchases:t.sales}</div><button className="icon-btn" type="button" aria-label={t.notifications} title={t.notifications}><Bell size={19}/></button><div className="avatar">S</div></div>
      </header>
      <div className="page-content">
        <section className="page-heading"><div><div className="eyebrow">{workspace==='achats'?t.supplyArea:t.salesArea}</div><h1>{t[active]}</h1><p>{active==='overview'?(workspace==='achats'?t.purchases:t.sales):`${t.module} ${t[active]} ${t.workspaceSuffix}.`}</p></div><div className="date-pill"><CalendarDays size={16}/>{new Date().toLocaleDateString(rtl?'ar-DZ':'fr-FR',{day:'2-digit',month:'long',year:'numeric'})}</div></section>
        {active!=='overview'&&moduleMap[active]?moduleMap[active]:active==='overview'&&workspace==='ventes'?<SalesDashboard language={language}/>:active==='overview'?<>
          <section className="welcome-card">
            <div className="welcome-copy"><div className="welcome-tag"><Gauge size={14}/>{t.distribution}</div><h2>{t.welcome}<br/><em>{t.purchases}</em></h2><p>{t.centralize}</p><button className="primary-btn" onClick={()=>setModule(modules[1][0])}>{t.access}<Plus size={16}/></button></div>
            <div className="welcome-art" aria-hidden="true"><div className="art-ring ring-one"/><div className="art-ring ring-two"/><div className="art-box"><Milk size={65} strokeWidth={1.2}/></div><div className="art-pill pill-a"><CheckCircle2 size={15}/>{t.organized}</div><div className="art-pill pill-b"><Package size={15}/>{t.distribution}</div></div>
          </section>
          <div className="section-heading"><div><h3>{t.indicators}</h3><p>{t.indicatorsNote}</p></div><span className="period-label">{t.today}</span></div>
          <section className="stats-grid">{stats.map(({key,value,note,icon:Icon},i)=><article className="stat-card" key={key}><div className={`stat-icon stat-${i}`}><Icon size={19}/></div><div className="stat-label">{t[key]}</div><div className="stat-value">{value}</div><div className="stat-note">{t[note]}</div></article>)}</section>
          <section className="lower-grid">
            <article className="panel quick-panel"><div className="panel-heading"><div><h3>{t.quick}</h3><p>{t.quickNote}</p></div><LayoutDashboard size={19}/></div><div className="quick-grid">{modules.slice(1,5).map(([key,icon])=>{const Icon=icons[icon];return <button className="quick-action" key={key} onClick={()=>setModule(key)}><span><Icon size={19}/></span><b>{t[key]}</b><Plus size={15}/></button>})}</div></article>
            <article className="panel integrity-panel"><div className="panel-heading"><div><h3>{t.workstation}</h3><p>{t.architecture}</p></div><Activity size={19}/></div>
              <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>{t.independent}</b><small>{t.independentNote}</small></div><span className="status-ready">{t.active}</span></div>
              <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>{t.localWork}</b><small>{t.localWorkNote}</small></div><span className="status-ready">{t.active}</span></div>
              <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>{t.trace}</b><small>{t.traceNote}</small></div><span className="status-planned">{t.planned}</span></div>
            </article>
          </section>
        </>:<section className="module-placeholder panel"><div className="placeholder-icon"><FileCheck2 size={30}/></div><div className="eyebrow">{t.moduleBuild}</div><h2>{t[active]}</h2><p>{t.moduleText}</p><button className="secondary-btn" onClick={()=>setModule('overview')}><LayoutDashboard size={16}/>{t.back}</button></section>}
        <footer>© {new Date().getFullYear()} Soummam Gestion <span>•</span> {t.footer}</footer>
      </div>
    </main>
  </div>;
}
