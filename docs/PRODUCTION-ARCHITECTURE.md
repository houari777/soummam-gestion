# SOUMMAM GESTION — Production Architecture & Delivery Plan

## Approved product shape
- Two Windows workstations, each running its own Electron desktop application.
- Workstation A: Administration, procurement, suppliers, product master, stock lots, costs, stock valuation and stock adjustments.
- Workstation B: Sales, customers, orders, POS, delivery routes, delivery notes, invoices, collections, customer returns and WhatsApp-assisted order intake.
- Each workstation owns a separate local SQLite database. No shared database file, no remote database server, and no direct cross-device database access.
- LAN synchronization is an application-level exchange of versioned business events and approved data projections.

## Source audit (2026-12-08)
### Uploaded HTML prototypes
- Admin prototype includes dashboard alerts, FEFO lot allocation, stock by location, purchasing draft, customer credit limits, product prices and a simulated three-step sync.
- Sales prototype includes POS, customer profiles, truck loading and daily route sheets, delivery notes, invoices, collections, returns, WhatsApp message parsing samples and simulated sync.
- The prototypes contain hard-coded sample records and simulation-only scanner/sync flows. They are functional references, not production persistence or a production integration.

### Existing GitHub application (houari777/soummam-gestion, main)
- React 18 + Vite + Electron desktop shell, Lucide icons, Windows NSIS packaging.
- Existing modules cover nomenclature, purchases, stock movements, stocktake, sales dispatch, billing, returns, supplier returns, WhatsApp center, surveillance configuration, dashboards, routes and reports.
- Several modules read/write independent localStorage keys. The README explicitly confirms there is no network sync and no SQLite database yet.
- Some UI modules explicitly disclose that their operations remain local-only or require manual export/import. WhatsApp is a click-to-open workflow, not a verified delivery integration. Surveillance currently stores DVR configuration/notes and does not ingest video.
- The current application already has separate workspace navigation. Preserve its working business rules and migrate storage module-by-module; do not replace it with the two HTML prototypes.

## Target ownership model
| Domain | Owner | Replicated to |
|---|---|---|
| Product catalogue, purchase prices, supplier accounts, supplier invoices, lots and stock valuation | Admin | Sales receives saleable catalogue, selling prices, tax settings and available-to-sell stock projection |
| Stock transfer requests, allocations, dispatch authorization and stock receipts | Admin approves; Sales requests/records physical handover | Both retain their own immutable event and acknowledgement |
| Customers, customer routes, sales orders, delivery notes, invoices, payments, customer balances and customer returns | Sales | Admin receives accounting/management projection and credit-risk summary |
| Credit limits, customer block status, sales price list and effective dates | Admin | Sales receives signed/versioned policy updates |
| User accounts, local roles and audit trail | Each workstation locally; shared identity mapping only if explicitly paired | Minimum necessary identity metadata |

## Synchronization contract
1. Pair devices explicitly on the same trusted LAN. Administration generates a one-time high-entropy code; the Sales operator enters it on the other workstation. The two roles must be complementary, and each side stores a per-peer secret locally.
2. Use HTTPS where certificates can be provisioned; otherwise bind only to the private LAN interface, require a strong pairing secret, authenticate every request, and never expose the sync port to the public internet.
3. Each device writes committed business changes to its own SQLite database and an append-only outbox in the same transaction.
4. Events have immutable UUID, origin device ID, aggregate type/ID, schema version, sequence, occurred-at timestamp, payload checksum and idempotency key.
5. Receiver validates authentication, schema, sequence, checksum, ownership and business invariants before committing to inbox/projection. Duplicate UUIDs are acknowledged but never applied twice.
6. Conflicts are explicit review cases; never silently overwrite invoices, payments, stock movements or historical prices.
7. Offline work continues locally. Outbox retries with bounded exponential backoff and visible status. Sync status distinguishes queued, sent, acknowledged, rejected and needs-review.
8. Each device keeps its own database and backups. No cross-device shared SQLite file and no silent database merge.

## Required production foundation
- Replace localStorage persistence with SQLite repositories accessed only through a validated Electron preload bridge / IPC.
- Keep contextIsolation true, nodeIntegration false, a restrictive Content Security Policy, and validate all IPC payloads.
- Use database migrations, foreign keys, unique constraints, transactions, integer minor currency units, UTC timestamps, and explicit decimal quantity precision.
- Add login, role-based permissions, session lock, password hashing, audit events and safe local secrets storage.
- Add automated backups, backup verification, restore preview, migration rollback strategy and a documented recovery drill.
- Add printable Arabic/French invoice, delivery note, receipt, purchase and stock-transfer templates; validate tax/stamp rules with the customer's accountant before production activation.
- Integrations (WhatsApp Business API, barcode scanners, printers, DVR) must expose a clear configured/tested/unavailable status. Never label a simulated action as live.

## Delivery sequence
### Milestone 0 — approved foundation
- Inventory current modules and business rules.
- Establish the unified Neon visual system without deleting existing module behavior.
- Publish the architecture, data ownership and sync contracts.

### Milestone 1 — persistence and safety
- SQLite schema and migrations on each device.
- Repository layer and data migration from current localStorage keys.
- Electron preload/IPC hardening, authentication, roles, audit log and verified backups.

### Milestone 2 — Admin workstation
- Complete procurement, supplier balances, product catalogue, lots, FEFO, transfers, stocktakes, costs, pricing and management reports.

### Milestone 3 — Sales workstation
- Complete POS, customer credit, orders, routes, loading/returns, delivery documents, invoices, collections, returns and sales reports.

### Milestone 4 — LAN synchronization
- Pairing, authenticated transport, outbox/inbox, idempotency, acknowledgements, conflict review, reconnect and diagnostics.

### Milestone 5 — commercial acceptance
- Arabic/French UI review, printing, packaging, backup/restore, performance and security tests.
- Run a two-computer acceptance test with network interruption, duplicate events, power loss and restore.
- Do not label the system production-ready until all acceptance checks pass.

## Non-negotiable accounting and inventory invariants
- No negative stock without an explicit authorized exception workflow.
- Every stock change has a source document, actor, timestamp and immutable movement record.
- FEFO is applied by expiry date, with expired/quarantined lots excluded from normal allocation.
- Invoice/payment/credit-note numbering is unique per workstation and fiscal period.
- Payments cannot silently exceed or erase a customer balance; overpayments become explicit customer credit.
- Sales totals, tax and stamp are calculated by tested, configurable rules, not hard-coded demo assumptions.
- Cost prices remain on Admin and are never exposed to Sales unless the owner explicitly authorizes a specific derived margin projection.

## Current status
- Completed on this branch: unified Neon theme foundation; separate Admin and Sales Vite build profiles and Windows installer configurations; SQLite database per Electron user-data profile; metadata, audit, sync outbox/inbox, peer and conflict tables; validated preload/IPC storage bridge; atomic first-run migration of legacy localStorage keys; SQLite-backed backup and restore; Electron navigation restrictions and CSP; supplier/customer CRUD screens, purchasing reports and counter-sale invoice entry; removal of fictitious sample products.
- The existing React modules still use the localStorage API as a compatibility cache. Desktop startup hydrates that cache from SQLite and persists its writes to SQLite. This is an interim migration bridge, not the final normalized relational repository architecture.
- The Admin and Sales build profiles use different app IDs and product names, giving each installation its own Electron user-data directory and SQLite file. The renderer is locked to the matching workspace in each build.
- Added since the initial foundation: private-IPv4 LAN sync listener; one-time 192-bit pairing code generated on one workstation and entered on the other; complementary Admin/Sales role enforcement; per-peer random bearer secret encrypted with Windows safeStorage; authenticated event delivery; ordered outbox/inbox with checksum, sequence and duplicate checks; periodic retry; sync center in Arabic/French; Admin-to-Sales saleable catalogue and available-stock projections; Sales-to-Admin customer/order/invoice/payment/return snapshots; a read-only Admin commercial overview; and a needs-review queue for rejected events. The Admin catalogue now has an explicit sale-price field, and Sales order entry can select synchronized items and prefill that approved price.
- Important limitation: the current sync event payload is a whole-key snapshot compatibility bridge, not a normalized immutable event for every business transaction. The receiving workstation stores projections under separate read-only keys. The LAN transport has not yet passed a real two-computer acceptance test. Rejected events now appear in the Sync Center with their reason and a safe retry action. There is deliberately no skip/dismiss action because skipping a sequence number would block later events. Sequence gaps still require operator investigation and may need a controlled resynchronization procedure. The sync listener binds to a private IPv4 address; the operator must allow TCP port 43821 on the Windows Private network profile only. The protocol uses HTTP on the trusted LAN and must never be exposed to the public internet.
- Added a first normalized inventory domain slice in schema v4: inventory items, receipt/issue documents, lots and an immutable movement ledger. The database API supports Admin-only item upsert, atomic multi-line receipts, FEFO issue allocation, balance queries and movement history. The receipt/issue engine is covered by tests for FEFO order, insufficient-stock rollback, ledger immutability and workstation-role restrictions. These APIs are not yet wired into the existing React procurement/stock screens, and existing localStorage lots have not yet been migrated into the normalized tables.
- Not yet completed: normalized relational domain tables and repository migration for every module; wiring all current React workflows to the normalized inventory repository; login and user-level role authorization; per-transaction domain events and automated sequence-gap recovery; retry scheduling with bounded exponential backoff; firewall provisioning and production network hardening; verified WhatsApp/DVR integrations; signed installers; and full two-computer acceptance testing.
- This branch is a development foundation, not a production release. Do not deploy it for live commercial transactions until all remaining gates pass.
