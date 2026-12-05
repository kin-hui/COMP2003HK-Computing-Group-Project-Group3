# P6 — Seller Sales & Earnings Report

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Member 3
- **Owns:** Seller-only sales quantity, confirmed order count, HKD earnings report (calculated strictly from **order-time integer-cent snapshots**), and low-stock / expiring sell-by alerts for the seller's own shop.
- **Non-Goals:** **NO NGO Admin endpoint.** NGO Admin must NEVER view seller sales, earnings, or buyer lists. Never mutates orders (P5) or stock (P3). Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/seller-reports.js` (and backend seller report query/route when added).
- **Writable Data:** Read-only projections derived from P5 confirmed orders and P3 stock/sell-by flags.

## 3. Interface Contract (Inputs / Outputs)
- **Reads from P5:** Committed orders where `shopId === actor.shopId` and status is in `["seller_confirmed", "ready_or_delivering", "completed"]`.
- **Reads from P3:** Low-stock (`qty <= 2`) and upcoming `sellBy` items for `actor.shopId`.
- **API:** `getSellerReport(actor, shopId)`
  - **Success (owning seller):** `{ shopId: "shopA", confirmedOrders: 1, unitsSold: 1, earningsCents: 14800 }`
  - **Failure (other seller, customer, or NGO Admin):** `403 Forbidden: seller-only report`

## 4. Security & Role Guardrails
- Enforce `actor.role === "seller" && actor.shopId === shopId` server-side on every query.
- Never leak buyer PII (emails/addresses) in summary metrics; never aggregate across shops for NGO Admin.

## 5. State, Retry & Failure Rules
- `receipt_uploaded` (unconfirmed) orders MUST count as **HK$0.00**.
- Re-confirming an already confirmed order MUST NOT double-count units or earnings.
- Later product price edits in P3 MUST NOT change historical earnings (use `unitCentsSnapshot` from P5).

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Unconfirmed receipt = `0` earnings; Seller A confirmation = exact snapshot cents once; Seller B and NGO Admin receive `403`.
