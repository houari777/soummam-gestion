import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readArray, readData, getDataIssues, getScopedStorage, onDataIssue, onPermissionDenied,
  recordAudit, writeSystemData,
} from './lib/data.js';
import { getCurrentPost, getPostConfig, roleAllowedInPost } from './lib/post.js';
import { runClientSync } from './lib/sync-client.js';
import SyncPanel from './SyncPanel.jsx';
import {
  ROLE_LABELS, USERS_KEY, canAccessModule, canAccessWorkspace, setCurrentActor,
} from './lib/access.js';
import {
  IDLE_LOCK_MS, MIN_PASSWORD_LENGTH, authenticate, buildUser, validateNewUser,
} from './lib/phase3.js';
import {
  AuditLog, CustomersModule, PurchaseReports, SuppliersModule, UsersAdmin,
} from './Phase3Modules.jsx';
import Nomenclature from './Nomenclature.jsx';
import Purchases from './Purchases.jsx';
import InvoiceScan from './InvoiceScan.jsx';
import StockMovements from './StockMovements.jsx';
import Stocktake from './Stocktake.jsx';
import SalesDispatch from './SalesDispatch.jsx';
import SalesBilling from './SalesBilling.jsx';
import SalesReturns from './SalesReturns.jsx';
import TruckLoads from './TruckLoads.jsx';
import SupplierReturns from './SupplierReturns.jsx';
import WhatsAppCenter from './WhatsAppCenter.jsx';
import Surveillance from './Surveillance.jsx';
import SalesDashboard from './SalesDashboard.jsx';
import DeliveryRoutes from './DeliveryRoutes.jsx';
import SalesReports from './SalesReports.jsx';
import BackupPanel from './BackupPanel.jsx';
import { AdminDashboard, AdminOperations, AdminReports } from './AdminModules.jsx';
import { CustomerStatements, SalesOperations, WhatsAppOrderAnalysis } from './SalesModules.jsx';
import {
  AlertsModule, AssistantModule, ExpensesModule, LabelsModule, QuickSaleModule,
  ZakatModule, currentAlertCount,
} from './InsightsModules.jsx';
import { translateKey } from './lib/i18n.js';
import { Badge } from './components/ui.jsx';
import { todayAlgiers, addDays } from './lib/phase5.js';
import {
  Activity, Archive, ArrowDownToLine, ArrowLeftRight, BarChart3, Bell,
  Boxes, Building2, CalendarDays, CarFront, CheckCircle2, ClipboardList,
  FileCheck2, FileText, Gauge, LayoutDashboard, Menu, Package, Plus,
  Search, Settings, ShoppingBag, ShoppingCart, Truck, Users, Wallet, LogOut, Lock, ShieldCheck, History,
  Warehouse, X, Languages, Milk, AlertTriangle, Moon, Sun, PanelLeftClose, PanelLeftOpen, Wifi,
  Bot, BellRing, ReceiptText, HandCoins, Barcode, Zap, ScanLine
} from 'lucide-react';

const labels = {
  ar: {
    brandSub:'إدارة توزيع منتجات صومام', workspace:'مساحة العمل', purchases:'الإدارة والمخزون', adminOps:'الموردون والتحويلات والتالف', salesOps:'الصندوق والوصولات والمركبات', whatsappAnalysis:'تحليل طلبيات واتساب', customerStatements:'كشوف الزبائن',
    sales:'المبيعات والتوزيع', mainMenu:'القائمة الرئيسية', overview:'لوحة القيادة',
    nomenclature:'الأصناف والأسعار', stocktake:'الجرد والفروقات', suppliers:'الموردون',
    supplierInvoices:'فواتير الموردين', invoiceScan:'مسح فاتورة مورد', receiving:'استلام البضائع', stockLots:'المخزون والدفعات',
    movements:'حركات المخزون', supplierReturns:'إرجاع إلى المورد', purchaseReports:'تقارير المشتريات',
    customers:'الزبائن', orders:'الطلبيات والتحضير',
    loading:'تحميل البضائع', truckLoads:'تحميل البائع وتسوية الجولة', drivers:'السائقون والمركبات', routes:'الجولات والتوصيل',
    deliveryDocs:'التسليم وسندات التسليم', invoices:'الفواتير', collections:'التحصيل والديون',
    customerReturns:'مرتجعات الزبائن', whatsapp:'مركز واتساب', surveillance:'مراقبة المخزن',
    reports:'التقارير', settings:'الإعدادات', local:'تشغيل محلي', standalone:'جهاز مستقل',
    close:'إغلاق', openMenu:'فتح القائمة', supplyArea:'فضاء التموين', salesArea:'الفضاء التجاري',
    module:'قسم', workspaceSuffix:'— إدارة', today:'اليوم', welcome:'مرحباً بك في',
    centralize:'تابع مشترياتك ومخزونك وعمليات التوزيع من مكان واحد.',
    access:'الدخول إلى الأقسام', organized:'تسيير منظم', distribution:'توزيع منتجات صومام',
    indicators:'مؤشرات النشاط', indicatorsNote:'محسوبة من البيانات المحلية على هذا الجهاز فقط.',
    articles:'الأصناف المسجلة', dailyOps:'عمليات اليوم', availableStock:'المخزون المتاح',
    alerts:'تنبيهات للمتابعة', enterData:'بانتظار إدخال البيانات', noData:'لا توجد بيانات مسجلة بعد',
    localBase:'بيانات هذا الجهاز', noAlerts:'لا توجد تنبيهات', quick:'وصول سريع',
    quickNote:'افتح أحد أقسام العمل', workstation:'حالة الجهاز', architecture:'بيئة التشغيل',
    independent:'بيانات محلية مستقلة', independentNote:'تُحفظ البيانات على هذا الجهاز فقط.',
    localWork:'التشغيل المحلي', localWorkNote:'لا يحتاج التسيير اليومي إلى اتصال دائم بالإنترنت.',
    trace:'تتبع العمليات', traceNote:'سجل الحركات والتعديلات حسب الوظائف المتاحة.',
    back:'العودة إلى لوحة القيادة', footer:'حل لإدارة المشتريات والمخزون والمبيعات والتوزيع',
    language:'اللغة', arabic:'العربية', french:'Français', search:'بحث في الأقسام',
    groupDaily:'اليومية', groupCatalog:'التموين', groupStock:'المخزون', groupCommercial:'التجاري', assistant:'اسأل البرنامج', alertsCenter:'مركز التنبيهات', expenses:'المصاريف والربح الصافي', zakat:'حاسبة الزكاة', labels:'ملصقات الباركود', quickSale:'طلب سريع',
    groupDistribution:'التوزيع', groupFinance:'المالية', groupTools:'أدوات وتقارير', users:'المستخدمون والصلاحيات', audit:'سجل التدقيق', backup:'النسخ الاحتياطية', sync:'مزامنة الشبكة المحلية', logout:'تسجيل الخروج', lock:'قفل الجلسة', noModule:'لا قسم مطابق للبحث',
    articlesNote:'مسجلة على هذا الجهاز', dailyOpsNote:'فواتير وحركات بتاريخ اليوم',
    stockNote:'وحدات متبقية في الدفعات', alertsNote:'دفعات منتهية أو تنتهي خلال 30 يومًا', alertsClear:'لا دفعات منتهية أو قريبة الانتهاء', darkMode:'الوضع الداكن', lightMode:'الوضع الفاتح', collapseSidebar:'طي الشريط الجانبي', expandSidebar:'توسيع الشريط الجانبي', palette:'بحث شامل في الأقسام', palettePlaceholder:'اكتب اسم القسم…', paletteHint:'Ctrl+K للفتح، الأسهم للتنقل، Enter للاختيار، Esc للإغلاق'
  },
  fr: {
    brandSub:'Gestion de distribution des produits Soummam', workspace:'ESPACE DE TRAVAIL',
    purchases:'Administration & Stock', sales:'Ventes & Distribution', adminOps:'Fournisseurs, transferts & avaries', salesOps:'Caisse, bons & véhicules', whatsappAnalysis:'Analyse commandes WhatsApp', customerStatements:'Relevés clients', mainMenu:'MENU PRINCIPAL',
    overview:'Vue générale', nomenclature:'Articles & tarifs', stocktake:'Inventaire & écarts',
    suppliers:'Fournisseurs', supplierInvoices:'Factures fournisseurs', invoiceScan:'Scanner une facture', receiving:'Réceptions',
    stockLots:'Stock & lots', movements:'Mouvements de stock', supplierReturns:'Retours fournisseurs',
    purchaseReports:'Rapports achats', customers:'Clients',
    orders:'Commandes & préparation', loading:'Chargements', truckLoads:'Chargement vendeur & retour de tournée', drivers:'Chauffeurs & véhicules',
    routes:'Tournées & livraisons', deliveryDocs:'Livraisons & bons', invoices:'Factures',
    collections:'Encaissements & dettes', customerReturns:'Retours clients',
    whatsapp:'Centre WhatsApp', surveillance:'Surveillance du dépôt', reports:'Rapports',
    settings:'Paramètres', local:'Fonctionnement local', standalone:'Poste autonome',
    close:'Fermer', openMenu:'Ouvrir le menu', supplyArea:'ESPACE APPROVISIONNEMENT',
    salesArea:'ESPACE COMMERCIAL', module:'Module', workspaceSuffix:'— espace de gestion',
    today:'AUJOURD’HUI', welcome:'Bienvenue dans votre espace', centralize:'Pilotez les achats, le stock et la distribution des produits Soummam depuis un seul espace.',
    access:'Accéder aux modules', organized:'Gestion organisée', distribution:'Distribution Soummam',
    indicators:'Indicateurs clés', indicatorsNote:'Calculés à partir des données locales de ce poste uniquement.',
    articles:'Articles référencés', dailyOps:'Opérations du jour', availableStock:'Stock disponible',
    alerts:'Alertes à traiter', enterData:'En attente de saisie', noData:'Aucune donnée enregistrée',
    localBase:'Données de ce poste', noAlerts:'Aucune alerte', quick:'Accès rapide',
    quickNote:'Ouvrir un module de travail', workstation:'État du poste', architecture:'Environnement de travail',
    independent:'Données locales indépendantes', independentNote:'Les données sont conservées sur ce poste uniquement.',
    localWork:'Fonctionnement local', localWorkNote:'La gestion quotidienne ne nécessite pas une connexion permanente.',
    trace:'Traçabilité des opérations', traceNote:'Historique des mouvements et modifications selon les fonctions disponibles.',
    back:'Retour au tableau de bord', footer:'Solution de gestion des achats, du stock, des ventes et de la distribution',
    language:'Langue', arabic:'العربية', french:'Français', search:'Rechercher un module',
    groupDaily:'QUOTIDIEN', groupCatalog:'APPROVISIONNEMENT', groupStock:'STOCK', groupCommercial:'COMMERCIAL', assistant:'Demandez au programme', alertsCenter:'Centre d’alertes', expenses:'Charges & résultat net', zakat:'Calculateur de zakat', labels:'Étiquettes codes-barres', quickSale:'Commande rapide',
    groupDistribution:'DISTRIBUTION', groupFinance:'FINANCE', groupTools:'OUTILS & RAPPORTS', users:'Utilisateurs & rôles', audit:'Journal d’audit', backup:'Sauvegardes', sync:'Synchronisation LAN', logout:'Se déconnecter', lock:'Verrouiller', noModule:'Aucun module ne correspond à la recherche',
    articlesNote:'Référencés sur ce poste', dailyOpsNote:'Factures et mouvements datés du jour',
    stockNote:'Unités restantes dans les lots', alertsNote:'Lots expirés ou expirant sous 30 jours', alertsClear:'Aucun lot expiré ou proche de l’expiration', darkMode:'Mode sombre', lightMode:'Mode clair', collapseSidebar:'Réduire le menu', expandSidebar:'Déployer le menu', palette:'Recherche de modules', palettePlaceholder:'Nom du module…', paletteHint:'Ctrl+K pour ouvrir, flèches pour naviguer, Entrée pour choisir, Échap pour fermer'
  }
};

const workspaces = {
  achats: { modules: [
    ['overview','LayoutDashboard'],['assistant','Bot'],['alertsCenter','BellRing'],['nomenclature','ClipboardList'],['labels','Barcode'],['stocktake','ClipboardList'],
    ['suppliers','Building2'],['supplierInvoices','FileText'],['invoiceScan','ScanLine'],['receiving','ArrowDownToLine'],
    ['stockLots','Warehouse'],['movements','ArrowLeftRight'],['supplierReturns','ArrowLeftRight'],
    ['adminOps','ArrowLeftRight'],['expenses','ReceiptText'],['zakat','HandCoins'],['purchaseReports','BarChart3'],['users','ShieldCheck'],['audit','History'],['backup','Archive'],['sync','Wifi']
  ]},
  ventes: { modules: [
    ['overview','LayoutDashboard'],['assistant','Bot'],['alertsCenter','BellRing'],['quickSale','Zap'],['customers','Users'],
    ['orders','ClipboardList'],['loading','Package'],['truckLoads','Truck'],['drivers','CarFront'],['routes','Truck'],
    ['deliveryDocs','Truck'],['invoices','FileText'],['collections','Wallet'],
    ['customerReturns','ArrowLeftRight'],['salesOps','Wallet'],['expenses','ReceiptText'],['zakat','HandCoins'],['customerStatements','Users'],['whatsapp','Bell'],['whatsappAnalysis','Bell'],['surveillance','Activity'],['reports','BarChart3'],['users','ShieldCheck'],['audit','History'],['backup','Archive'],['sync','Wifi']
  ]}
};
const icons = {LayoutDashboard,ClipboardList,Building2,FileText,ArrowDownToLine,Warehouse,ArrowLeftRight,BarChart3,Users,ShoppingCart,Package,CarFront,Truck,Wallet,Bell,Activity,ShieldCheck,History,Archive,Wifi,Bot,BellRing,ReceiptText,HandCoins,Barcode,Zap,ScanLine};
// Sidebar groups (Mizan): same modules, organised by daily work instead of one flat list.
const navGroups = {
  achats: [
    ['groupDaily', ['overview','assistant','alertsCenter']],
    ['groupCatalog', ['nomenclature','labels','suppliers','supplierInvoices','invoiceScan','receiving']],
    ['groupStock', ['stockLots','movements','stocktake','supplierReturns','adminOps']],
    ['groupFinance', ['expenses','zakat']],
    ['groupTools', ['purchaseReports','users','audit','backup','sync']]
  ],
  ventes: [
    ['groupDaily', ['overview','assistant','alertsCenter']],
    ['groupCommercial', ['quickSale','customers','customerStatements','orders','loading']],
    ['groupDistribution', ['truckLoads','drivers','routes','deliveryDocs']],
    ['groupFinance', ['invoices','collections','customerReturns','salesOps','expenses','zakat']],
    ['groupTools', ['whatsapp','whatsappAnalysis','surveillance','reports','users','audit','backup','sync']]
  ]
};
const readLocal = key => readArray(key);
// Real purchase-workstation indicators, read from this poste's local data only.
function purchaseStats(t) {
  const articles = readLocal('soummam-nomenclature-v1');
  const invoices = readLocal('soummam-purchase-invoices-v1');
  const lots = readLocal('soummam-stock-lots-v1');
  const movements = readLocal('soummam-stock-movements-v1');
  const today = todayAlgiers();
  const soon = addDays(todayAlgiers(), 30);
  const dailyOps = invoices.filter(i => String(i.date || i.createdAt || '').slice(0, 10) === today).length
    + movements.filter(m => String(m.date || m.createdAt || '').slice(0, 10) === today).length;
  const available = lots.reduce((sum, lot) => sum + Math.max(0, Number(lot.remaining) || 0), 0);
  const alerts = lots.filter(lot => Number(lot.remaining) > 0 && lot.expiry && lot.expiry <= soon).length;
  const number = value => Number(value || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  return [
    { key: 'articles', value: number(articles.length), note: t.articlesNote, icon: Boxes },
    { key: 'dailyOps', value: number(dailyOps), note: t.dailyOpsNote, icon: ShoppingBag },
    { key: 'availableStock', value: number(available), note: t.stockNote, icon: Warehouse },
    { key: 'alerts', value: number(alerts), note: alerts ? t.alertsNote : t.alertsClear, icon: CheckCircle2 }
  ];
}


// Local sign-in gate. First run creates the owner account (claiming any
// data already on this poste); later runs ask for credentials. Passwords
// are PBKDF2-hashed; see lib/phase3.js for the stated security limit.
function AuthScreen({ language, changeLanguage, onAuthenticated, theme, toggleTheme }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [users, setUsers] = useState(() => readData(USERS_KEY, []));
  const setup = users.length === 0;
  const [form, setForm] = useState({ displayName: '', username: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submitSetup = async (event) => {
    event.preventDefault();
    if (form.password !== form.confirm) {
      setError(translateKey('auth.passwordMismatch', language));
      return;
    }
    const errors = validateNewUser({ ...form, role: 'owner', users });
    if (errors.length) {
      setError(errors.includes('weak-password')
        ? translateKey('auth.weakPassword', language, { min: MIN_PASSWORD_LENGTH })
        : tx('Vérifiez le nom et l’identifiant (lettres latines, chiffres, . _ -).', 'تحقق من الاسم والمعرّف (حروف لاتينية وأرقام و . _ -).'));
      return;
    }
    setBusy(true);
    try {
      const owner = await buildUser({ ...form, role: 'owner' });
      if (!writeSystemData(USERS_KEY, [owner])) {
        setError(translateKey('auth.ownerSaveFailed', language));
        return;
      }
      const actor = setCurrentActor(owner);
      recordAudit({
        action: 'owner.created', entity: 'user', entityId: owner.id,
        details: { username: owner.username, claimedExistingLocalData: true },
      });
      onAuthenticated(actor);
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const current = readData(USERS_KEY, []);
      const result = await authenticate(current, form.username, form.password);
      if (result.nextUsers !== current) writeSystemData(USERS_KEY, result.nextUsers);
      if (!result.ok) {
        recordAudit({
          action: 'auth.login-failed', entity: 'user',
          details: { username: form.username.trim().toLowerCase(), error: result.error },
        });
        setError(result.error === 'account-locked'
          ? translateKey('auth.accountLocked', language, { minutes: Math.max(1, Math.ceil((result.retryAfterMs || 0) / 60000)) })
          : result.error === 'account-disabled'
            ? translateKey('auth.accountDisabled', language)
            : translateKey('auth.invalidCredentials', language));
        setUsers(readData(USERS_KEY, []));
        return;
      }
      if (!roleAllowedInPost(result.user.role)) {
        recordAudit({
          action: 'auth.login-failed', entity: 'user',
          details: { username: form.username.trim().toLowerCase(), error: 'wrong-post-role' },
        });
        setError(tx(
          'Ce compte appartient à l’autre programme Soummam et ne peut pas ouvrir celui-ci.',
          'هذا الحساب يخص برنامج صومام الآخر ولا يستطيع فتح هذا البرنامج.',
        ));
        return;
      }
      const actor = setCurrentActor(result.user);
      recordAudit({ action: 'auth.login', entity: 'user', entityId: actor.id });
      onAuthenticated(actor);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`app-shell soummam-app auth-shell ${ar ? 'is-rtl' : 'is-ltr'}`} dir={ar ? 'rtl' : 'ltr'} lang={language}>
      <main className="auth-card">
        <div className="brand auth-brand">
          <div className="brand-mark"><Milk size={23} /></div>
          <div className="brand-copy"><strong>SOUMMAM</strong><span>{tx('Gestion de distribution', 'إدارة توزيع منتجات صومام')}</span></div>
          <button type="button" className="icon-btn theme-toggle" onClick={toggleTheme} aria-label={theme === 'dark' ? tx('Mode clair', 'الوضع الفاتح') : tx('Mode sombre', 'الوضع الداكن')} title={theme === 'dark' ? tx('Mode clair', 'الوضع الفاتح') : tx('Mode sombre', 'الوضع الداكن')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          <div className="language-switch" role="group" aria-label={tx('Langue', 'اللغة')}>
            <button className={language === 'fr' ? 'selected' : ''} onClick={() => changeLanguage('fr')}>FR</button>
            <button className={language === 'ar' ? 'selected' : ''} onClick={() => changeLanguage('ar')}>عربي</button>
          </div>
        </div>
        <h1>{setup
          ? translateKey('auth.createOwnerTitle', language)
          : translateKey('auth.signInTitle', language)}</h1>
        <p className="auth-note">{setup
          ? tx(
            'Premier démarrage : ce compte propriétaire contrôlera les utilisateurs, les sauvegardes et le journal d’audit, et prendra en charge les données déjà présentes sur ce poste.',
            'أول تشغيل: حساب المالك هذا سيتحكم في المستخدمين والنسخ الاحتياطية وسجل التدقيق، وسيتولى البيانات الموجودة أصلًا على هذا الجهاز.',
          )
          : tx('Identifiez-vous pour ouvrir votre espace de travail.', 'عرّف بنفسك لفتح مساحة عملك.')}</p>
        <form className="auth-form" onSubmit={setup ? submitSetup : submitLogin}>
          {setup && (
            <label>{tx('Nom affiché', 'الاسم المعروض')}
              <input required autoComplete="name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </label>
          )}
          <label>{tx('Identifiant', 'معرّف الدخول')}
            <input required dir="ltr" autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="ex. houari" />
          </label>
          <label>{tx('Mot de passe', 'كلمة المرور')}
            <input required type="password" autoComplete={setup ? 'new-password' : 'current-password'} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </label>
          {setup && (
            <label>{tx('Confirmer le mot de passe', 'تأكيد كلمة المرور')}
              <input required type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
            </label>
          )}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="purchase-primary auth-submit" disabled={busy}>
            <Lock size={15} /> {setup
              ? tx('Créer le propriétaire et ouvrir', 'إنشاء المالك وفتح التطبيق')
              : tx('Se connecter', 'تسجيل الدخول')}
          </button>
        </form>
        <p className="auth-limit"><ShieldCheck size={15} /> {tx(
          'Protection locale de ce poste : mots de passe hachés (PBKDF2), verrouillage après échecs répétés et après 10 minutes d’inactivité. Elle ne protège pas les fichiers contre une personne ayant accès à cet ordinateur.',
          'حماية محلية لهذا الجهاز: كلمات مرور مجزأة (PBKDF2)، وقفل بعد محاولات فاشلة متكررة وبعد 10 دقائق خمول. هي لا تحمي الملفات ممن يستطيع الوصول إلى هذا الحاسوب.',
        )}</p>
      </main>
    </div>
  );
}

// Every workspace module renders through its own Arabic/French language boundary.
export default function App() {
  const [language,setLanguage] = useState(()=>getScopedStorage().getItem('soummam-language') || 'ar');
  const [session,setSession] = useState(null);
  const post = getCurrentPost();
  const postConfig = getPostConfig(post);
  const [workspace,setWorkspace] = useState(postConfig.workspace);
  const [active,setActive] = useState('overview');
  const [sidebarOpen,setSidebarOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [dataIssues,setDataIssues] = useState(()=>getDataIssues());
  const [permissionNotice,setPermissionNotice] = useState('');
  const [backupRequest,setBackupRequest] = useState(null);
  const [theme,setTheme] = useState(()=>getScopedStorage().getItem('soummam-theme') || 'light'); // bright Soummam identity by default on both programmes
  const [sidebarCollapsed,setSidebarCollapsed] = useState(()=>getScopedStorage().getItem('soummam-sidebar-collapsed')==='1');
  const [paletteOpen,setPaletteOpen] = useState(false);
  const [paletteQuery,setPaletteQuery] = useState('');
  const [paletteIndex,setPaletteIndex] = useState(0);
  const paletteInputRef = useRef(null);
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    getScopedStorage().setItem('soummam-theme',theme);
  },[theme]);
  useEffect(()=>{getScopedStorage().setItem('soummam-sidebar-collapsed',sidebarCollapsed?'1':'0');},[sidebarCollapsed]);
  const toggleTheme=useCallback(()=>setTheme(v=>v==='dark'?'light':'dark'),[]);
  const idleTimer = useRef(null);
  useEffect(()=>onDataIssue(()=>setDataIssues(getDataIssues())),[]);
  useEffect(()=>onPermissionDenied((denial)=>{
    setPermissionNotice(translateKey('alert.permissionDenied', language));
  }),[language]);
  // File-menu backup/restore entries open the owner backup centre; the
  // password dialog lives there, never in a native prompt.
  useEffect(()=>window.soummamDesktop?.backup?.onAction?.((action)=>{
    if(session?.role!=='owner') return;
    setBackupRequest({action, at:Date.now()});
    setActive('backup');
    setSidebarOpen(false);
  }),[session]);
  const t=labels[language], rtl=language==='ar';
  const role=session?.role;
  const syncDesktopRole=useCallback((nextRole, username)=>{
    try { window.soummamDesktop?.setSessionRole?.(nextRole || null, username || null); } catch { /* browser preview */ }
  },[]);
  const endSession=useCallback((action)=>{
    if(session) recordAudit({action, entity:'user', entityId:session.id});
    setCurrentActor(null);
    syncDesktopRole(null);
    setSession(null);
    setActive('overview');
    setSidebarOpen(false);
  },[session,syncDesktopRole]);
  // Idle lock: 10 minutes without pointer/keyboard activity ends the
  // session and asks for credentials again.
  useEffect(()=>{
    if(!session) return undefined;
    const arm=()=>{
      window.clearTimeout(idleTimer.current);
      idleTimer.current=window.setTimeout(()=>endSession('auth.idle-lock'), IDLE_LOCK_MS);
    };
    arm();
    window.addEventListener('pointerdown',arm);
    window.addEventListener('keydown',arm);
    return ()=>{
      window.clearTimeout(idleTimer.current);
      window.removeEventListener('pointerdown',arm);
      window.removeEventListener('keydown',arm);
    };
  },[session,endSession]);
  // LAN sync (sales client): periodic + shortly after any local change.
  // Failures leave the outbox queued; the sync centre shows the state.
  useEffect(()=>{
    if(!session || postConfig.syncRole!=='client' || !window.soummamDesktop?.sync) return undefined;
    let debounce = null;
    const kick=()=>{ runClientSync().catch(()=>{}); };
    const initial=window.setTimeout(kick, 3000);
    const interval=window.setInterval(kick, 60000);
    const onWritten=()=>{
      window.clearTimeout(debounce);
      debounce=window.setTimeout(kick, 2000);
    };
    window.addEventListener('soummam-data-written', onWritten);
    return ()=>{
      window.clearTimeout(initial);
      window.clearTimeout(debounce);
      window.clearInterval(interval);
      window.removeEventListener('soummam-data-written', onWritten);
    };
  },[session,postConfig.syncRole]);
  // Ctrl+K command palette over every module the role may open.
  useEffect(()=>{
    if(!session) return undefined;
    const onKey=(event)=>{
      if((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='k'){
        event.preventDefault();
        setPaletteQuery(''); setPaletteIndex(0); setPaletteOpen(v=>!v);
      } else if(event.key==='Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[session]);
  useEffect(()=>{ if(paletteOpen) paletteInputRef.current?.focus(); },[paletteOpen]);
  const handleAuthenticated=(actor)=>{
    setSession(actor);
    syncDesktopRole(actor.role, actor.username);
    setWorkspace(postConfig.workspace);
    setActive('overview');
    setPermissionNotice('');
  };
  const handleUsersChanged=()=>{
    // If the owner changed their own role or disabled their account, the
    // live session must not keep stale privileges.
    if(!session) return;
    const current=readData(USERS_KEY,[]).find(u=>String(u.id)===String(session.id));
    if(!current || current.active===false || current.role!==session.role) endSession('auth.session-invalidated');
  };
  const changeLanguage=value=>{setLanguage(value);getScopedStorage().setItem('soummam-language',value);};
  if(!session){
    return <AuthScreen language={language} changeLanguage={changeLanguage} onAuthenticated={handleAuthenticated} theme={theme} toggleTheme={toggleTheme}/>;
  }
  const modules=workspaces[workspace].modules.filter(([key])=>canAccessModule(role,workspace,key));
  const filtered=modules.filter(([key])=>t[key].toLowerCase().includes(query.toLowerCase()));
  const iconFor=key=>icons[modules.find(([moduleKey])=>moduleKey===key)?.[1]] || LayoutDashboard;
  const visibleGroups=navGroups[workspace]
    .map(([group,keys])=>[group,keys.filter(key=>filtered.some(([moduleKey])=>moduleKey===key))])
    .filter(([,keys])=>keys.length);
  const stats=purchaseStats(t);
  const alertCount=currentAlertCount();
  const changeWorkspace=value=>{
    if(!canAccessWorkspace(role,value)) return;
    setWorkspace(value);setActive('overview');setQuery('');setSidebarOpen(false);
  };
  const setModule=key=>{
    if(!canAccessModule(role,workspace,key)) return;
    setActive(key);setSidebarOpen(false);
  };
  const paletteEntries=[workspace].flatMap(ws=>
    workspaces[ws].modules
      .filter(([key])=>canAccessModule(role,ws,key))
      .map(([key])=>({workspace:ws,key,label:t[key],workspaceLabel:ws==='achats'?t.purchases:t.sales,
        searchText:(labels.ar[key]+' '+labels.fr[key]+' '+(ws==='achats'?labels.ar.purchases+' '+labels.fr.purchases:labels.ar.sales+' '+labels.fr.sales)).toLowerCase()})));
  const paletteResults=paletteEntries.filter(e=>e.searchText.includes(paletteQuery.trim().toLowerCase()));
  const choosePaletteEntry=entry=>{
    if(!entry) return;
    setWorkspace(entry.workspace); setActive(entry.key); setQuery('');
    setSidebarOpen(false); setPaletteOpen(false);
  };
  const actor=session;
  const moduleMap={
    nomenclature:<Nomenclature language={language} actor={actor}/>, movements:<StockMovements language={language} actor={actor}/>, stocktake:<Stocktake language={language} actor={actor}/>,
    supplierReturns:<SupplierReturns language={language} actor={actor}/>, supplierInvoices:<Purchases language={language} actor={actor} mode="Factures fournisseurs"/>,
    receiving:<Purchases language={language} actor={actor} mode="Réceptions"/>,stockLots:<Purchases language={language} actor={actor} mode="Stock & lots"/>,
    suppliers:<SuppliersModule language={language}/>, adminOps:<AdminOperations language={language} actor={actor}/>, purchaseReports:<><PurchaseReports language={language} actor={actor}/><AdminReports language={language} actor={actor}/></>,
    customers:<CustomersModule language={language} actor={actor}/>, customerStatements:<CustomerStatements language={language}/>, salesOps:<SalesOperations language={language} actor={actor}/>, whatsappAnalysis:<WhatsAppOrderAnalysis language={language} actor={actor}/>,
    orders:<SalesDispatch language={language} actor={actor} mode="Commandes & préparation"/>,loading:<SalesDispatch language={language} actor={actor} mode="Chargements"/>,
    drivers:<SalesDispatch language={language} actor={actor} mode="Vendeurs & véhicules"/>,routes:<DeliveryRoutes language={language} actor={actor}/>,
    customerReturns:<SalesReturns language={language} actor={actor}/>,whatsapp:<WhatsAppCenter language={language} actor={actor}/>,surveillance:<Surveillance language={language} actor={actor}/>,
    deliveryDocs:<SalesBilling language={language} actor={actor} mode="Livraisons & BL"/>,invoices:<SalesBilling language={language} actor={actor} mode="Factures"/>,
    collections:<SalesBilling language={language} actor={actor} mode="Encaissements & dettes"/>,reports:<SalesReports language={language} actor={actor}/>,
    users:<UsersAdmin language={language} actor={actor} onUsersChanged={handleUsersChanged}/>,
    audit:<AuditLog language={language} actor={actor}/>,
    backup:<BackupPanel language={language} actor={actor} requestedAction={backupRequest}/>,
    sync:<SyncPanel language={language} actor={actor}/>,
    assistant:<AssistantModule language={language}/>,
    alertsCenter:<AlertsModule language={language} onNavigate={setModule}/>,
    expenses:<ExpensesModule language={language} actor={actor}/>,
    zakat:<ZakatModule language={language}/>,
    labels:<LabelsModule language={language}/>,
    quickSale:<QuickSaleModule language={language} actor={actor}/>,
    truckLoads:<TruckLoads language={language} actor={actor}/>,
    invoiceScan:<InvoiceScan language={language} actor={actor}/>
  };
  return <div className={`app-shell soummam-app ${rtl?'is-rtl':'is-ltr'} ${role==='viewer'?'is-readonly':''} ${sidebarCollapsed?'sidebar-collapsed':''}`} dir={rtl?'rtl':'ltr'} lang={language}>
    <aside className={`sidebar ${sidebarOpen?'sidebar-open':''}`}>
      <div className="brand">
        <div className="brand-mark"><Milk size={23}/></div>
        <div className="brand-copy"><strong>SOUMMAM</strong><span>{t.brandSub}</span></div>
        <button className="icon-btn mobile-close" onClick={()=>setSidebarOpen(false)} aria-label={t.close}><X size={18}/></button>
      </div>
      <div className="workspace-label">{t.workspace}</div>
      <div className="workspace-switch">
        <button title={postConfig.productName} className="workspace-option selected" aria-current="true">
          {post==='purchasing'?<ShoppingCart size={17}/>:<Truck size={17}/>}<span>{post==='purchasing'?t.purchases:t.sales}</span>
        </button>
      </div>
      <div className="workspace-label menu-label">{t.mainMenu}</div>
      <label className="module-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></label>
      <nav className="nav-list" aria-label={t.mainMenu}>
        {visibleGroups.map(([group,keys])=><div className="nav-group" key={group}>
          <div className="nav-group-title">{t[group]}</div>
          {keys.map(key=>{const Icon=iconFor(key);return <button key={key} title={t[key]} onClick={()=>setModule(key)} aria-current={active===key?'page':undefined} className={active===key?'nav-item active':'nav-item'}><Icon size={19}/><span>{t[key]}</span>{active===key&&<span className="active-dot"/>}</button>})}
        </div>)}
        {!visibleGroups.length&&<p className="nav-empty">{t.noModule}</p>}
      </nav>
      <div className="sidebar-bottom">
        <div className="offline-indicator"><span/>{t.local}</div>
        <div className="language-switch" aria-label={t.language}>
          <button className={language==='ar'?'selected':''} onClick={()=>changeLanguage('ar')}>العربية</button>
          <button className={language==='fr'?'selected':''} onClick={()=>changeLanguage('fr')}>FR</button>
        </div>
        <div className="version">{postConfig.productName.toUpperCase()} <b>v0.1.0</b></div>
      </div>
    </aside>
    {sidebarOpen&&<button className="mobile-scrim" onClick={()=>setSidebarOpen(false)} aria-label={t.close}/>}
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left"><button className="icon-btn collapse-toggle" onClick={()=>setSidebarCollapsed(v=>!v)} aria-label={sidebarCollapsed?t.expandSidebar:t.collapseSidebar} title={sidebarCollapsed?t.expandSidebar:t.collapseSidebar}>{sidebarCollapsed?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}</button><button className="icon-btn mobile-menu" onClick={()=>setSidebarOpen(true)} aria-label={t.openMenu}><Menu size={20}/></button><div className="breadcrumb">Soummam <span aria-hidden="true">/</span><b>{t[active]}</b></div></div>
        <div className="topbar-right"><div className="local-chip"><span/>{t.standalone}</div><div className="language-switch" role="group" aria-label={t.language}><button className={language==='fr'?'selected':''} aria-pressed={language==='fr'} onClick={()=>changeLanguage('fr')}>FR</button><button className={language==='ar'?'selected':''} aria-pressed={language==='ar'} onClick={()=>changeLanguage('ar')}>عربي</button></div><div className="session-chip" title={session.username}><span className="avatar" aria-hidden="true">{(session.displayName||session.username).slice(0,1).toUpperCase()}</span><span className="session-copy"><b data-no-translate>{session.displayName}</b><small>{ROLE_LABELS[role][rtl?'ar':'fr']}</small></span></div><button className="icon-btn alert-bell" onClick={()=>setModule('alertsCenter')} aria-label={t.alertsCenter} title={t.alertsCenter}><BellRing size={17}/>{alertCount>0&&<span className="alert-count">{alertCount>99?'99+':alertCount}</span>}</button><button className="icon-btn palette-toggle" onClick={()=>{setPaletteQuery('');setPaletteIndex(0);setPaletteOpen(true);}} aria-label={t.palette} title={`${t.palette} (Ctrl+K)`}><Search size={17}/></button><button className="icon-btn theme-toggle" onClick={toggleTheme} aria-label={theme==='dark'?t.lightMode:t.darkMode} title={theme==='dark'?t.lightMode:t.darkMode}>{theme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</button><button className="icon-btn" onClick={()=>endSession('auth.lock')} aria-label={t.lock} title={t.lock}><Lock size={17}/></button><button className="icon-btn" onClick={()=>endSession('auth.logout')} aria-label={t.logout} title={t.logout}><LogOut size={17}/></button></div>
      </header>
      <div className="page-content">
        {permissionNotice&&<div className="data-corrupt-alert permission-alert" role="alert"><AlertTriangle size={18}/><div><b>{translateKey('alert.permissionDeniedTitle', language)}</b><span>{permissionNotice}</span></div><button className="icon-btn" onClick={()=>setPermissionNotice('')} aria-label={t.close}><X size={16}/></button></div>}
        {dataIssues.length>0&&<div className="data-corrupt-alert" role="alert"><AlertTriangle size={18}/><div><b>{translateKey('alert.corruptDataTitle', language)}</b><span>{translateKey('alert.corruptData', language, { keys: dataIssues.map(i=>i.key).join('، ') })}</span></div></div>}
        <section className="page-heading"><div><div className="eyebrow">{workspace==='achats'?t.supplyArea:t.salesArea}</div><h1>{t[active]}</h1><p>{active==='overview'?(workspace==='achats'?t.purchases:t.sales):`${t.module} ${t[active]} ${t.workspaceSuffix}.`}</p></div><div className="date-pill"><CalendarDays size={16}/><span>{new Date().toLocaleDateString(rtl?'ar-DZ':'fr-FR',{day:'2-digit',month:'long',year:'numeric'})}</span></div></section>
        {active!=='overview'&&moduleMap[active]?moduleMap[active]:active==='overview'&&workspace==='ventes'?<SalesDashboard language={language} actor={actor}/>:active==='overview'?<AdminDashboard language={language} actor={actor}/>:null}
        <footer>© {new Date().getFullYear()} {postConfig.productName} <span>•</span> {t.footer}</footer>
      </div>
      {paletteOpen&&<div className="palette-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setPaletteOpen(false);}}>
        <div className="palette" role="dialog" aria-modal="true" aria-label={t.palette}>
          <label className="palette-search"><Search size={17}/><input ref={paletteInputRef} value={paletteQuery} placeholder={t.palettePlaceholder} aria-label={t.palette}
            onChange={e=>{setPaletteQuery(e.target.value);setPaletteIndex(0);}}
            onKeyDown={e=>{
              if(e.key==='ArrowDown'){e.preventDefault();setPaletteIndex(i=>Math.min(i+1,paletteResults.length-1));}
              else if(e.key==='ArrowUp'){e.preventDefault();setPaletteIndex(i=>Math.max(i-1,0));}
              else if(e.key==='Enter'){e.preventDefault();choosePaletteEntry(paletteResults[paletteIndex]);}
            }}/><kbd>Ctrl+K</kbd></label>
          <div className="palette-list" role="listbox" aria-label={t.palette}>
            {paletteResults.map((entry,i)=>{const Icon=icons[workspaces[entry.workspace].modules.find(([k])=>k===entry.key)?.[1]]||LayoutDashboard;
              return <button key={entry.workspace+'-'+entry.key} role="option" aria-selected={i===paletteIndex}
                className={i===paletteIndex?'palette-item selected':'palette-item'}
                onMouseEnter={()=>setPaletteIndex(i)} onClick={()=>choosePaletteEntry(entry)}>
                <Icon size={17}/><span>{entry.label}</span><small>{entry.workspaceLabel}</small></button>;})}
            {!paletteResults.length&&<p className="palette-empty">{t.noModule}</p>}
          </div>
          <p className="palette-hint">{t.paletteHint}</p>
        </div>
      </div>}
    </main>
  </div>;
}
