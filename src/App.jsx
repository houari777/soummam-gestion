import { useState } from 'react';
import Nomenclature from './Nomenclature.jsx';
import Purchases from './Purchases.jsx';
import StockMovements from './StockMovements.jsx';
import Stocktake from './Stocktake.jsx';
import SalesDispatch from './SalesDispatch.jsx';
import SalesBilling from './SalesBilling.jsx';
import SalesReturns from './SalesReturns.jsx';
import SupplierReturns from './SupplierReturns.jsx';
import WhatsAppCenter from './WhatsAppCenter.jsx';
import Surveillance from './Surveillance.jsx';
import SalesDashboard from './SalesDashboard.jsx';
import DeliveryRoutes from './DeliveryRoutes.jsx';
import SalesReports from './SalesReports.jsx';
import {
  Activity, Archive, ArrowDownToLine, ArrowLeftRight, BarChart3, Bell,
  Boxes, Building2, CalendarDays, CarFront, CheckCircle2, ChevronDown,
  ClipboardList, FileCheck2, FileText, Gauge, LayoutDashboard, Menu,
  Package, Plus, Search, Settings, ShoppingBag, ShoppingCart, Truck,
  Users, Wallet, Warehouse, X
} from 'lucide-react';

const workspaces = {
  achats: {
    title: 'Achats & Stock',
    subtitle: 'Gestion des approvisionnements',
    modules: [
      ['Vue générale', LayoutDashboard], ['Nomenclature & prix', ClipboardList], ['Inventaire & écarts', ClipboardList],
      ['Fournisseurs', Building2], ['Factures fournisseurs', FileText],
      ['Réceptions', ArrowDownToLine], ['Stock & lots', Warehouse], ['Sorties & mouvements', ArrowLeftRight],
      ['Retours fournisseurs', ArrowLeftRight], ['Rapports achats', BarChart3]
    ]
  },
  ventes: {
    title: 'Ventes & Distribution',
    subtitle: 'Gestion commerciale et livraison',
    modules: [
      ['Vue générale', LayoutDashboard], ['Clients', Users],
      ['Ventes comptoir', ShoppingCart], ['Commandes & préparation', ClipboardList],
      ['Chargements', Package], ['Vendeurs & véhicules', CarFront], ['Tournées & livraisons', Truck],
      ['Livraisons & BL', Truck], ['Factures', FileText],
      ['Encaissements & dettes', Wallet], ['Retours clients', ArrowLeftRight],
      ['WhatsApp Business', Bell], ['Surveillance intelligente', Activity],
      ['Rapports', BarChart3]
    ]
  }
};

const stats = [
  { label: 'Articles référencés', value: '—', note: 'À renseigner', icon: Boxes },
  { label: 'Opérations du jour', value: '—', note: 'Aucune donnée saisie', icon: ShoppingBag },
  { label: 'Stock disponible', value: '—', note: 'Base locale', icon: Warehouse },
  { label: 'Alertes à traiter', value: '0', note: 'Aucune alerte', icon: CheckCircle2 }
];

export default function App() {
  const [workspace, setWorkspace] = useState('achats');
  const [active, setActive] = useState('Vue générale');
  const [query, setQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const current = workspaces[workspace];
  const filtered = current.modules.filter(([name]) => name.toLowerCase().includes(query.toLowerCase()));

  function changeWorkspace(next) {
    setWorkspace(next);
    setActive('Vue générale');
    setQuery('');
    setSidebarOpen(false);
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Package size={22} /></div>
          <div><strong>SOUMMAM</strong><span>GESTION COMMERCIALE</span></div>
          <button className="icon-btn mobile-close" onClick={() => setSidebarOpen(false)} aria-label="Fermer"><X size={18}/></button>
        </div>
        <div className="workspace-label">ESPACE DE TRAVAIL</div>
        <div className="workspace-switch">
          <button className={workspace === 'achats' ? 'workspace-option selected' : 'workspace-option'} onClick={() => changeWorkspace('achats')}>
            <ShoppingCart size={17}/><span>Achats & Stock</span>
          </button>
          <button className={workspace === 'ventes' ? 'workspace-option selected' : 'workspace-option'} onClick={() => changeWorkspace('ventes')}>
            <Truck size={17}/><span>Ventes & Distribution</span>
          </button>
        </div>
        <div className="workspace-label menu-label">MENU PRINCIPAL</div>
        <nav className="nav-list">
          {current.modules.map(([name, Icon]) => (
            <button key={name} onClick={() => { setActive(name); setSidebarOpen(false); }} className={active === name ? 'nav-item active' : 'nav-item'}>
              <Icon size={18}/><span>{name}</span>{active === name && <span className="active-dot"/>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="offline-indicator"><span/> Mode local prévu</div>
          <button className="nav-item"><Settings size={18}/><span>Paramètres</span></button>
          <div className="version">SOUMMAM GESTION <b>v0.1.0</b></div>
        </div>
      </aside>

      {sidebarOpen && <button className="mobile-scrim" onClick={() => setSidebarOpen(false)} aria-label="Fermer le menu"/>}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Ouvrir le menu"><Menu size={20}/></button>
            <div className="breadcrumb">Soummam Gestion <span>/</span> {active}</div>
          </div>
          <div className="topbar-right">
            <div className="local-chip"><span/> Poste autonome</div>
            <button className="icon-btn" aria-label="Notifications"><Bell size={19}/></button>
            <div className="avatar">H</div>
          </div>
        </header>

        <div className="page-content">
          <section className="page-heading">
            <div>
              <div className="eyebrow">{workspace === 'achats' ? 'ESPACE APPROVISIONNEMENT' : 'ESPACE COMMERCIAL'}</div>
              <h1>{active}</h1>
              <p>{active === 'Vue générale' ? current.subtitle : `Module ${active} — espace de travail ${current.title.toLowerCase()}.`}</p>
            </div>
            <div className="date-pill"><CalendarDays size={16}/> {new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
          </section>

          {active === 'Nomenclature & prix' && workspace === 'achats' ? <Nomenclature /> : active === 'Sorties & mouvements' && workspace === 'achats' ? <StockMovements /> : active === 'Inventaire & écarts' && workspace === 'achats' ? <Stocktake /> : active === 'Retours fournisseurs' && workspace === 'achats' ? <SupplierReturns /> : ['Factures fournisseurs','Réceptions','Stock & lots'].includes(active) && workspace === 'achats' ? <Purchases mode={active} /> : ['Commandes & préparation','Chargements','Vendeurs & véhicules'].includes(active) && workspace === 'ventes' ? <SalesDispatch mode={active} /> : active === 'Tournées & livraisons' && workspace === 'ventes' ? <DeliveryRoutes />: active === 'Retours clients' && workspace === 'ventes' ? <SalesReturns /> : active === 'WhatsApp Business' && workspace === 'ventes' ? <WhatsAppCenter /> : active === 'Surveillance intelligente' && workspace === 'ventes' ? <Surveillance /> : ['Livraisons & BL','Factures','Encaissements & dettes'].includes(active) && workspace === 'ventes' ? <SalesBilling mode={active} /> : active === 'Rapports' && workspace === 'ventes' ? <SalesReports /> : active === 'Vue générale' && workspace === 'ventes' ? <SalesDashboard /> : active === 'Vue générale' ? (
            <>
              <section className="welcome-card">
                <div className="welcome-copy">
                  <div className="welcome-tag"><Gauge size={14}/> TABLEAU DE BORD</div>
                  <h2>Bienvenue dans votre espace<br/><em>{current.title}</em></h2>
                  <p>Centralisez vos opérations et gardez une vision claire de votre activité.</p>
                  <button className="primary-btn" onClick={() => setActive(current.modules[1][0])}>Accéder aux modules <Plus size={16}/></button>
                </div>
                <div className="welcome-art" aria-hidden="true">
                  <div className="art-ring ring-one"/><div className="art-ring ring-two"/>
                  <div className="art-box"><Package size={68} strokeWidth={1.15}/></div>
                  <div className="art-pill pill-a"><CheckCircle2 size={15}/> Suivi organisé</div>
                  <div className="art-pill pill-b"><Activity size={15}/> Activité locale</div>
                </div>
              </section>

              <div className="section-heading"><div><h3>Indicateurs clés</h3><p>Les chiffres apparaîtront après la saisie des premières opérations.</p></div><span className="period-label">AUJOURD'HUI</span></div>
              <section className="stats-grid">
                {stats.map(({label, value, note, icon: Icon}, i) => <article className="stat-card" key={label}>
                  <div className={`stat-icon stat-${i}`}><Icon size={19}/></div>
                  <div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div>
                </article>)}
              </section>

              <section className="lower-grid">
                <article className="panel quick-panel">
                  <div className="panel-heading"><div><h3>Accès rapide</h3><p>Ouvrir un module de travail</p></div><LayoutDashboard size={19}/></div>
                  <div className="quick-grid">
                    {current.modules.slice(1, 5).map(([name, Icon]) => <button className="quick-action" key={name} onClick={() => setActive(name)}><span><Icon size={19}/></span><b>{name}</b><Plus size={15}/></button>)}
                  </div>
                </article>
                <article className="panel integrity-panel">
                  <div className="panel-heading"><div><h3>État du poste</h3><p>Architecture de fonctionnement</p></div><Activity size={19}/></div>
                  <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>Base de données indépendante</b><small>Ce poste conserve ses propres données.</small></div><span className="status-planned">Prévue</span></div>
                  <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>Fonctionnement local</b><small>Le cœur de gestion ne dépend pas d'Internet.</small></div><span className="status-planned">Prévu</span></div>
                  <div className="integrity-row"><span className="integrity-check"><CheckCircle2 size={16}/></span><div><b>Traçabilité des opérations</b><small>Historique et journal des modifications.</small></div><span className="status-planned">Prévue</span></div>
                </article>
              </section>
            </>
          ) : (
            <section className="module-placeholder panel">
              <div className="placeholder-icon"><FileCheck2 size={30}/></div>
              <div className="eyebrow">MODULE EN CONSTRUCTION</div>
              <h2>{active}</h2>
              <p>La structure de ce module est définie. Les écrans de saisie, les règles métier et le stockage local seront développés et testés dans les prochaines étapes.</p>
              <button className="secondary-btn" onClick={() => setActive('Vue générale')}><LayoutDashboard size={16}/> Retour au tableau de bord</button>
            </section>
          )}
          <footer>© {new Date().getFullYear()} Soummam Gestion <span>•</span> Solution de gestion commerciale locale</footer>
        </div>
      </main>
    </div>
  );
}