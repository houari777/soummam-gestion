// Role-based access rules for Soummam Gestion (Phase 3).
//
// IMPORTANT LIMIT: this is application-level protection for a single local
// poste. It stops casual misuse inside the app and makes every sensitive
// action attributable, but it is NOT server security: anyone who can read
// or edit this device's files / localStorage can bypass it. Manual backups
// are password-encrypted since Phase 4 (see lib/phase4.js); the UI states
// the remaining limits out loud.

export const ROLES = ['owner', 'purchases', 'sales', 'viewer'];

export const ROLE_LABELS = {
  owner: { ar: 'مالك', fr: 'Propriétaire' },
  purchases: { ar: 'مشتريات / مخزون', fr: 'Achats & stock' },
  sales: { ar: 'مبيعات / توزيع', fr: 'Ventes & distribution' },
  viewer: { ar: 'مشاهدة فقط', fr: 'Lecture seule' },
};

// Capability matrix. Everything not listed is denied.
export const CAPABILITIES = {
  owner: [
    'purchases.write', 'sales.write', 'expenses.write',
    'purchases.cancel', 'sales.cancel',
    'admin.users', 'audit.view',
    'backup.restore', 'export.sensitive', 'settings.fiscal', 'sync.admin',
  ],
  // Operating expenses exist on both postes (each in its own database),
  // so the capability is shared; viewer stays read-only.
  purchases: ['purchases.write', 'purchases.cancel', 'expenses.write'],
  sales: ['sales.write', 'sales.cancel', 'expenses.write'],
  viewer: [],
};

export function can(role, capability) {
  return (CAPABILITIES[role] || []).includes(capability);
}

export function canAccessWorkspace(role, workspace) {
  if (role === 'owner' || role === 'viewer') return true;
  if (role === 'purchases') return workspace === 'achats';
  if (role === 'sales') return workspace === 'ventes';
  return false;
}

const OWNER_ONLY_MODULES = new Set(['users', 'audit', 'backup', 'sync']);

/** Navigation visibility; the data layer still refuses forbidden writes. */
export function canAccessModule(role, workspace, moduleKey) {
  if (!canAccessWorkspace(role, workspace)) return false;
  if (OWNER_ONLY_MODULES.has(moduleKey)) return role === 'owner';
  return true;
}

// Which capability a storage key needs for writing. Unknown keys (language,
// test fixtures) are not business data and are left alone; every known
// business key is guarded, including when nobody is signed in.
export const KEY_CAPABILITY = {
  'soummam-nomenclature-v1': 'purchases.write',
  'soummam-suppliers-v1': 'purchases.write',
  'soummam-purchase-invoices-v1': 'purchases.write',
  'soummam-stock-lots-v1': 'purchases.write',
  'soummam-stock-movements-v1': 'purchases.write',
  'soummam-stock-counts-v1': 'purchases.write',
  'soummam-supplier-returns-v1': 'purchases.write',
  'soummam-sales-customers-v1': 'sales.write',
  'soummam-sales-orders-v1': 'sales.write',
  'soummam-sales-invoices-v1': 'sales.write',
  'soummam-sales-payments-v1': 'sales.write',
  'soummam-sales-credit-notes-v1': 'sales.write',
  'soummam-sales-returns-v1': 'sales.write',
  'soummam-sales-drivers-v1': 'sales.write',
  'soummam-sales-vehicles-v1': 'sales.write',
  'soummam-delivery-routes-v1': 'sales.write',
  'soummam-whatsapp-history-v1': 'sales.write',
  'soummam-surveillance-config-v1': 'sales.write',
  'soummam-surveillance-events-v1': 'sales.write',
  'soummam-invoice-settings-v1': 'settings.fiscal',
  'soummam-users-v1': 'admin.users',
  'soummam-audit-log-v1': 'audit.view',
  'soummam-audit-archive-v1': 'audit.view',
  'soummam-sync-state-v1': 'sync.admin',
  'soummam-sync-outbox-v1': 'sync.admin',
  'soummam-sync-conflicts-v1': 'sync.admin',
  'soummam-split-migration-v1': 'sync.admin',
  'soummam-admin-settings-v1': 'purchases.write',
  'soummam-price-history-v1': 'purchases.write',
  'soummam-supplier-payments-v1': 'purchases.write',
  'soummam-admin-pending-imports-v1': 'purchases.write',
  'soummam-exchange-log-v1': 'purchases.write',
  'soummam-backup-log-v1': 'backup.restore',
  'soummam-receipt-vouchers-v1': 'sales.write',
  'soummam-cash-sessions-v1': 'sales.write',
  'soummam-cash-expenses-v1': 'sales.write',
  'soummam-vehicle-changes-v1': 'sales.write',
  'soummam-whatsapp-analyses-v1': 'sales.write',
  'soummam-activity-log-v1': 'sales.write',
  'soummam-expenses-v1': 'expenses.write',
  'soummam-truck-loads-v1': 'sales.write',
  'soummam-invoice-images-v1': 'purchases.write',
};

export const USERS_KEY = 'soummam-users-v1';
export const AUDIT_KEY = 'soummam-audit-log-v1';

export function isBusinessKey(key) {
  return Object.prototype.hasOwnProperty.call(KEY_CAPABILITY, key);
}

export function canWriteKey(role, key) {
  const capability = KEY_CAPABILITY[key];
  if (!capability) return true;
  return can(role, capability);
}

// The signed-in actor for this renderer session. Kept in memory only:
// reloading the app always asks for credentials again.
let currentActor = null;

export function setCurrentActor(actor) {
  currentActor = actor
    ? { id: actor.id, username: actor.username, displayName: actor.displayName || actor.username, role: actor.role }
    : null;
  return currentActor;
}

export function getCurrentActor() {
  return currentActor;
}
