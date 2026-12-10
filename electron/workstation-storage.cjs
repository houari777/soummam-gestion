'use strict';

const ADMIN_STORAGE_KEYS = new Set([
  'soummam-language',
  'soummam-nomenclature-v1',
  'soummam-suppliers-v1',
  'soummam-purchase-invoices-v1',
  'soummam-stock-lots-v1',
  'soummam-stock-movements-v1',
  'soummam-stock-counts-v1',
  'soummam-supplier-returns-v1',
  'soummam-supplier-payments-v1',
  'soummam-replica-sales-customers-v1',
  'soummam-replica-sales-orders-v1',
  'soummam-replica-sales-invoices-v1',
  'soummam-replica-sales-payments-v1',
  'soummam-replica-sales-credit-notes-v1',
  'soummam-replica-sales-credit-applications-v1',
  'soummam-replica-sales-returns-v1',
  'soummam-replica-sales-cash-ledger-v1',
  'soummam-replica-sales-cash-sessions-v1'
]);

const SALES_STORAGE_KEYS = new Set([
  'soummam-language',
  'soummam-sales-customers-v1',
  'soummam-sales-orders-v1',
  'soummam-sales-vehicles-v1',
  'soummam-sales-drivers-v1',
  'soummam-sales-invoices-v1',
  'soummam-sales-payments-v1',
  'soummam-sales-credit-notes-v1',
  'soummam-sales-credit-applications-v1',
  'soummam-sales-returns-v1',
  'soummam-sales-cash-ledger-v1',
  'soummam-sales-cash-sessions-v1',
  'soummam-delivery-routes-v1',
  'soummam-surveillance-config-v1',
  'soummam-surveillance-events-v1',
  'soummam-whatsapp-history-v1',
  'soummam-whatsapp-inbound-v1',
  'soummam-shared-catalog-v1',
  'soummam-shared-stock-v1'
]);

function filterStorageForWorkstation(data, role) {
  if (role === 'combined') return data;
  const allowed = role === 'admin' ? ADMIN_STORAGE_KEYS : role === 'sales' ? SALES_STORAGE_KEYS : new Set(['soummam-language']);
  return Object.fromEntries(Object.entries(data).filter(([key]) => allowed.has(key)));
}

module.exports = { filterStorageForWorkstation };
