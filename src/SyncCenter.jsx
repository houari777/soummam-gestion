import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Link2, LoaderCircle, Network, RefreshCw, RotateCcw, ShieldCheck, Unplug } from 'lucide-react';

const emptyStatus = { listening: false, baseUrl: null, port: 43821, peers: [], pendingEvents: 0, openConflicts: 0 };

export default function SyncCenter({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arabic) => ar ? arabic : fr;
  const errorMessage = error => {
    const raw = String(error?.message || error || '');
    const known = {
      'Failed to fetch': 'تعذر الاتصال بالجهاز الآخر. تحقق من الشبكة والعنوان والمنفذ.',
      'Load failed': 'تعذر الاتصال بالجهاز الآخر. تحقق من الشبكة والعنوان والمنفذ.',
      'NetworkError when attempting to fetch resource.': 'تعذر الاتصال بالجهاز الآخر. تحقق من الشبكة والعنوان والمنفذ.'
    };
    return ar ? (known[raw] || ('خطأ تقني: ' + raw)) : raw;
  };
  const aggregateLabel = value => {
    const labels = {
      product: tx('Produit', 'منتج'), stock: tx('Stock', 'مخزون'),
      inventory: tx('Inventaire', 'جرد'), invoice: tx('Facture', 'فاتورة'),
      order: tx('Commande', 'طلبية'), customer: tx('Client', 'زبون'),
      supplier: tx('Fournisseur', 'مورد'), delivery: tx('Livraison', 'تسليم'),
      payment: tx('Paiement', 'دفع')
    };
    return labels[String(value || '').toLowerCase()] || value;
  };
  const formatDateTime = value => {
    if (!value) return tx('Jamais connecté', 'لم يتصل بعد');
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(ar ? 'ar-DZ' : 'fr-FR', {
      dateStyle: 'short', timeStyle: 'short'
    }).format(date);
  };
  const peerStatusLabel = status => status === 'paired'
    ? tx('Associé', 'مرتبط')
    : tx('À vérifier', 'يحتاج إلى مراجعة');
  const desktop = window.soummamDesktop;
  const [status, setStatus] = useState(emptyStatus);
  const [conflicts, setConflicts] = useState([]);
  const [code, setCode] = useState(null);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [remoteCode, setRemoteCode] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!desktop?.sync) return;
    try {
      const [nextStatus, nextConflicts] = await Promise.all([desktop.sync.status(), desktop.sync.conflicts()]);
      setStatus(nextStatus);
      setConflicts(Array.isArray(nextConflicts) ? nextConflicts : []);
    } catch (error) { setNotice(errorMessage(error)); }
  }, [desktop]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const generateCode = async () => {
    setBusy(true); setNotice('');
    try { setCode(await desktop.sync.createPairingCode()); }
    catch (error) { setNotice(errorMessage(error)); }
    finally { setBusy(false); await refresh(); }
  };

  const pair = async event => {
    event.preventDefault();
    setBusy(true); setNotice('');
    try {
      const peer = await desktop.sync.pair({ remoteUrl, code: remoteCode });
      setNotice(tx('Appareil associé : ' + peer.displayName, 'تم ربط الجهاز: ' + peer.displayName));
      setRemoteCode(''); setCode(null);
      await refresh();
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setBusy(false); }
  };

  const syncNow = async () => {
    setBusy(true); setNotice('');
    try {
      const result = await desktop.sync.syncNow();
      setNotice(result.errors?.length
        ? result.errors.join(' · ')
        : tx('Synchronisation terminée. Événements confirmés : ' + result.acknowledged, 'اكتملت المزامنة. الأحداث المؤكدة: ' + result.acknowledged));
      await refresh();
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setBusy(false); }
  };

  const reviewConflict = async conflictId => {
    setBusy(true); setNotice('');
    try {
      const changed = await desktop.sync.retryConflict(conflictId);
      if (!changed) throw new Error(tx('Cet élément a déjà été traité ou n’est plus disponible.', 'تمت معالجة هذا العنصر مسبقاً أو لم يعد متاحاً.'));
      setNotice(tx('Événement remis en attente. La prochaine synchronisation le renverra.', 'أعيد الحدث إلى قائمة الانتظار وستتم إعادة إرساله في المزامنة القادمة.'));
      await refresh();
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setBusy(false); }
  };

  if (!desktop?.isDesktop || !desktop?.sync) {
    return <section className="sync-wrap"><div className="sync-panel"><Network/><h3>{tx('Synchronisation disponible dans les applications Windows', 'المزامنة متاحة في نسختي Windows فقط')}</h3><p>{tx('Ouvrez ce module depuis le poste Administration ou Ventes.', 'افتح هذا القسم من برنامج الإدارة أو المبيعات.')}</p></div></section>;
  }

  return <div className="sync-wrap">
    <section className="sync-hero">
      <div className="sync-hero-icon"><Network size={24}/></div>
      <div><div className="sync-eyebrow">{tx('RÉSEAU LOCAL PRIVÉ', 'شبكة محلية خاصة')}</div><h2>{tx('Connexion entre les deux postes', 'الربط بين جهازي العمل')}</h2><p>{tx('Chaque poste conserve sa propre base SQLite. Seules les données autorisées sont échangées.', 'يحتفظ كل جهاز بقاعدة SQLite مستقلة. يتم تبادل البيانات المسموح بها فقط.')}</p></div>
    </section>

    <section className="sync-grid">
      <article className="sync-panel">
        <div className="sync-panel-head"><div><span className="sync-step">01</span><h3>{tx('Adresse de ce poste', 'عنوان هذا الجهاز')}</h3></div><span className={status.listening ? 'sync-state online' : 'sync-state offline'}>{status.listening ? tx('À l’écoute', 'يستمع للشبكة') : tx('Hors réseau', 'غير متصل بالشبكة')}</span></div>
        <div className="sync-address">{status.baseUrl || tx('Aucune adresse LAN détectée', 'لم يتم العثور على عنوان شبكة محلية')}</div>
        <p>{tx('Port local : ', 'المنفذ المحلي: ')}{status.port}. {tx('Autorisez ce port uniquement sur le réseau privé dans le pare-feu Windows.', 'اسمح بهذا المنفذ على الشبكة الخاصة فقط في جدار حماية Windows.')}</p>
        <button className="sync-primary" disabled={busy || !status.listening} onClick={generateCode}><ShieldCheck size={16}/>{tx('Générer un code de jumelage', 'إنشاء رمز ربط')}</button>
        {code && <div className="sync-code-box"><small>{tx('Code valable 10 minutes — saisissez-le sur l’autre poste', 'الرمز صالح لمدة 10 دقائق — أدخله في الجهاز الآخر')}</small><strong>{code.code}</strong><span>{code.baseUrl}</span></div>}
      </article>

      <article className="sync-panel">
        <div className="sync-panel-head"><div><span className="sync-step">02</span><h3>{tx('Associer l’autre poste', 'ربط الجهاز الآخر')}</h3></div><Link2 size={19}/></div>
        <form className="sync-form" onSubmit={pair}>
          <label>{tx('Adresse LAN de l’autre poste', 'عنوان الشبكة للجهاز الآخر')}<input required value={remoteUrl} onChange={e=>setRemoteUrl(e.target.value)} placeholder="http://192.168.1.20:43821"/></label>
          <label>{tx('Code de jumelage affiché sur l’autre poste', 'رمز الربط الظاهر على الجهاز الآخر')}<input required value={remoteCode} onChange={e=>setRemoteCode(e.target.value)} placeholder={tx('Coller le code reçu', 'أدخل رمز الربط')} autoComplete="off"/></label>
          <button className="sync-primary" disabled={busy || !status.listening}><Link2 size={16}/>{tx('Associer les appareils', 'ربط الجهازين')}</button>
        </form>
      </article>
    </section>

    <section className="sync-panel">
      <div className="sync-panel-head"><div><span className="sync-step">03</span><h3>{tx('État de synchronisation', 'حالة المزامنة')}</h3></div><button className="sync-refresh" disabled={busy} onClick={syncNow}>{busy?<LoaderCircle className="sync-spin" size={16}/>:<RefreshCw size={16}/>} {tx('Synchroniser maintenant', 'مزامنة الآن')}</button></div>
      <div className="sync-stats">
        <div><small>{tx('Événements en attente', 'الأحداث المنتظرة')}</small><strong>{status.pendingEvents}</strong></div>
        <div><small>{tx('Appareils associés', 'الأجهزة المرتبطة')}</small><strong>{status.peers?.filter(peer=>peer.status==='paired').length || 0}</strong></div>
        <div><small>{tx('À examiner', 'تحتاج إلى مراجعة')}</small><strong>{status.openConflicts || 0}</strong></div>
        <div><small>{tx('Base locale', 'قاعدة البيانات المحلية')}</small><strong><CheckCircle2 size={16}/> SQLite</strong></div>
      </div>
      {status.peers?.length ? <div className="sync-peer-list">{status.peers.map(peer=><div className="sync-peer" key={peer.peer_id}><span className="sync-peer-icon"><Activity size={17}/></span><div><b>{peer.display_name}</b><small>{peer.remote_url} · {formatDateTime(peer.last_seen_at)}</small></div><span className={peer.status==='paired'?'sync-state online':'sync-state offline'}>{peerStatusLabel(peer.status)}</span></div>)}</div> : <p className="sync-empty"><Unplug size={17}/>{tx('Aucun poste associé pour le moment.', 'لا يوجد جهاز مرتبط حالياً.')}</p>}
      {notice && <div className="sync-notice" role="status">{notice}</div>}
    </section>
    <section className="sync-panel sync-conflicts">
      <div className="sync-panel-head"><div><span className="sync-step">04</span><h3>{tx('Événements à examiner', 'الأحداث التي تحتاج إلى مراجعة')}</h3></div><span className="sync-state offline">{conflicts.length}</span></div>
      {!conflicts.length ? <p className="sync-empty"><CheckCircle2 size={17}/>{tx('Aucun événement en attente de révision.', 'لا توجد أحداث تنتظر المراجعة.')}</p> :
        <div className="sync-conflict-list">{conflicts.map(conflict=><article className="sync-conflict" key={conflict.conflictId}>
          <div className="sync-conflict-icon"><AlertTriangle size={18}/></div>
          <div className="sync-conflict-body">
            <b>{aggregateLabel(conflict.aggregateType)} · {conflict.aggregateId}</b>
            <p>{conflict.reason}</p>
            <small>{conflict.createdAt ? formatDateTime(conflict.createdAt) : ''} · {conflict.eventId}</small>
            <div className="sync-conflict-actions">
              <button className="sync-primary" disabled={busy} onClick={()=>reviewConflict(conflict.conflictId)}><RotateCcw size={15}/>{tx('Réessayer', 'إعادة المحاولة')}</button>
            </div>
          </div>
        </article>)}</div>}
    </section>
    <p className="sync-warning">{tx('La synchronisation utilise HTTP sur le réseau privé et un secret aléatoire stocké via le stockage sécurisé de Windows. N’exposez jamais le port 43821 à Internet. Les conflits et la validation métier avancée restent à finaliser avant toute utilisation commerciale.', 'تستخدم المزامنة اتصال HTTP داخل الشبكة الخاصة ومفتاحاً عشوائياً محفوظاً عبر التخزين الآمن في Windows. لا تفتح المنفذ 43821 على الإنترنت. ما زالت مراجعة التعارضات والتحقق التجاري المتقدم مطلوبين قبل الاستعمال التجاري.')}</p>
  </div>;
}
