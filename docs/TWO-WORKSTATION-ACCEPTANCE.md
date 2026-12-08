# SOUMMAM GESTION — Two-workstation acceptance test

**Status:** mandatory pre-production test. This document is a test record template, not evidence that the tests have already passed.

## 1. Test environment

Use two physical Windows computers on the same private LAN.

| Role | Computer | Database |
|---|---|---|
| Administration | PC-A | Its own local SQLite profile |
| Sales & Distribution | PC-B | Its own local SQLite profile |

Record before testing:
- Build/version and commit SHA installed on each PC.
- Windows version and computer name.
- LAN IP addresses and network profile (must be Private).
- Backup file names and timestamps.
- Operator and test date.

Do not copy, share, or open one workstation's SQLite database from the other workstation.

## 2. Installation and data isolation

- [ ] Install Administration on PC-A and Sales on PC-B.
- [ ] Launch each application and verify the correct role-specific navigation.
- [ ] Confirm each application creates its own user-data directory and database.
- [ ] Create a test-only supplier and purchase item on PC-A.
- [ ] Create a test-only customer on PC-B.
- [ ] Verify Administration-only supplier and purchase-cost information is not exposed in the Sales UI or its synchronized catalogue.
- [ ] Verify Sales-only customer and invoice records are not editable as native records on PC-A; Admin views are synchronized reporting projections.
- [ ] Close and reopen both apps; confirm data persists.

## 3. Pairing and LAN security

- [ ] Confirm both computers use a trusted Private LAN.
- [ ] Permit TCP 43821 only on the Windows Private firewall profile.
- [ ] Pair PC-B to PC-A using a newly generated one-time pairing code.
- [ ] Confirm both sides identify complementary roles (Administration ↔ Sales).
- [ ] Attempt pairing with an invalid/expired code; it must fail.
- [ ] Attempt an unauthenticated sync request; it must fail.
- [ ] Confirm no router port-forwarding or public Internet exposure exists.
- [ ] Restart both applications and confirm the saved peer pairing remains valid.

## 4. Catalogue and stock projection

Use clearly marked test items and small quantities.

- [ ] Create/update a product and sale price on PC-A.
- [ ] Synchronize and verify the product appears on PC-B.
- [ ] Verify purchase cost, supplier identity, and private supplier fields do not appear on PC-B.
- [ ] Receive a test quantity into a lot on PC-A.
- [ ] Synchronize and verify the Sales workstation receives the stock projection.
- [ ] Issue/adjust stock on PC-A and synchronize again.
- [ ] Verify PC-B receives the updated projection and the event is visible in sync history.
- [ ] Disconnect the LAN, make a permitted local change, reconnect, and verify retry behavior.
- [ ] Repeat a synchronization request; it must not duplicate a business effect.

**Important:** the present snapshot synchronization is not a shared real-time stock reservation system. Do not run simultaneous live sales against the same stock on the assumption that PC-B has an instantly authoritative quantity. A successful snapshot exchange does not prove race-free reservation, dispatch authorization, or stock commit/reversal.

## 5. Sales, invoices, and customer balances

On PC-B, use test data only.

- [ ] Create a test customer and order.
- [ ] Prepare the order and issue a delivery note.
- [ ] Issue an invoice and verify its line items, totals, date, and customer snapshot.
- [ ] Record a partial collection and verify the outstanding balance.
- [ ] Attempt to collect more than the outstanding amount; the operation must be rejected.
- [ ] Synchronize and verify the Admin reporting projection receives the invoice and collection.
- [ ] Create a customer return against the original invoice.
- [ ] Verify returned quantities cannot exceed quantities sold less prior returns.
- [ ] Verify a customer return is not automatically added to available stock before physical inspection on PC-A.
- [ ] Apply a credit note to an eligible later invoice and verify it is not treated as a cash payment.

## 6. Cash register controls

Use a new test session and test invoice.

- [ ] Open the cash session with a documented opening float.
- [ ] Record a cash collection and verify expected physical cash increases by that amount.
- [ ] Record a bank transfer or cheque collection and verify expected physical cash does not increase.
- [ ] Verify duplicate request IDs do not create duplicate ledger entries.
- [ ] Verify an over-collection is rejected after considering payments, credit notes, and credit applications.
- [ ] Reverse a test collection with a meaningful reason and verify the payment balance is recalculated.
- [ ] For a cash collection reversal, physically return the corresponding amount during the test and verify the cash session expected amount decreases.
- [ ] For a non-cash reversal, verify physical cash is unchanged.
- [ ] Close the session with an independently counted amount; compare expected, counted, and difference.
- [ ] Verify closed sessions cannot be edited or reopened by ordinary UI actions.

A reversal currently removes the original payment from the active payment projection and writes an immutable reversal entry. For a cash collection, this is appropriate only when the cash is actually returned. If the goal is merely to correct a data-entry mistake without moving cash, do not treat that operation as a physical cash refund; this distinction requires an explicit accounting workflow before production use.

## 7. Customer-return inspection and inventory

- [ ] Synchronize a customer return from PC-B to PC-A.
- [ ] Inspect every returned line on PC-A.
- [ ] Verify accepted and rejected quantities add up exactly to the returned quantity.
- [ ] Verify accepted goods require a recorded purchase cost and create a new traceable lot.
- [ ] Verify rejected goods do not increase available stock.
- [ ] Retry the same inspection request; stock must not be added twice.
- [ ] Verify the inspection and resulting stock movements appear in audit history.

## 8. Backup and restore

- [ ] Create a manual backup on PC-A and a separate backup on PC-B.
- [ ] Copy backups to an external drive or other independent safe location.
- [ ] Restore each backup only into its matching role/profile in a disposable test environment.
- [ ] Verify representative suppliers, products, lots, customers, invoices, collections, and cash sessions.
- [ ] Compare key counts and financial totals before and after restore.
- [ ] Confirm restoring one workstation's backup does not overwrite the other workstation's database.

Never test restore over the only copy of live business data.

## 9. Failure and recovery cases

- [ ] Close an application while offline, restart, reconnect, and verify pending sync events remain visible.
- [ ] Stop the receiving application during a sync attempt; sender must retain the pending event for retry.
- [ ] Simulate an invalid/duplicate event and verify it is rejected or acknowledged idempotently without a second business effect.
- [ ] Review rejected events and sequence-gap warnings; do not clear them merely to make the dashboard green.
- [ ] Change the LAN IP and verify operators can recover pairing/connectivity using the documented procedure.
- [ ] Verify backups are still usable after an interrupted sync.

## 10. Acceptance record and release gate

For every checklist item record **PASS / FAIL / NOT TESTED**, evidence (screenshot or log), operator, and date.

Release is blocked if any of the following remains:
- Any data loss, duplicate invoice/payment/stock movement, or unexplained balance mismatch.
- Any role leakage of private supplier or purchase-cost data.
- Any unauthenticated network access or public exposure of the sync listener.
- Any failed backup restore.
- Any unresolved sync rejection or sequence gap.
- Any unverified tax, invoice, or accounting rule required by the business.
- Any unresolved stock race condition for simultaneous order/dispatch workflows.

A completed software build and passing automated unit tests are not substitutes for this two-computer acceptance test. Until all applicable checks pass and are signed off, use the applications only with test data and do not represent them as production-ready.
