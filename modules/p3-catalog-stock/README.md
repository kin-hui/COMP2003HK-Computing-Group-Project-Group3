# P3 — Catalog, Stock, Sell-By & Seller Promos

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## AI exposure

- Registered capability: `seller.stockSummary` (read-only, bound to authenticated `actor.shopId`).
- **not agent-exposed:** product create/edit/delete, stock steppers, sell-by edits, checkbox tag writes, in-shop seller promo writes, `reserveStock`, and `releaseStock`.

## 1. Owner, Scope & Non-Goals
- **Owner:** Member 2
- **Owns:** Product CRUD (photos, description, integer HKD cents price, category, stock quantity, perishable **sell-by window**, **checkbox taxonomy tags**), and **in-shop seller promotions**.
- **Non-Goals:** Does NOT own platform-wide NGO promos (P8), checkout/QR confirmation (P5), or seller earnings totals (P6). Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/catalog.js` (and backend catalog service/routes when added).
- **Writable Data:** `products` (keyed by `shopId` + `productId`), `productTags`, `sellerPromos`.

## 3. Interface Contract (Inputs / Outputs)
- **Publishes to P2 & P4:** `listPublicProducts(shopId)` → `[{ productId, shopId, name, category, cents, qty, sellBy, tags, photo, promoBadge }]`
- **Called by P5 (Checkout):** `reserveStock(shopId, productId, qty)` / `releaseStock(shopId, productId, qty)`
  - **Success:** `{ shopId, productId, remainingQty: 0, unitCentsSnapshot: 14800 }`
  - **Failure (sold out or expired sell-by):** `{ code: 409, error: "Insufficient stock or sell-by window expired" }`
- **Called by P6 (Reports):** `listLowStockAndExpiring(actor, shopId)` (seller-only).

## 4. Security & Role Guardrails
- Only the owning `seller` (`actor.shopId === shopId`) may create/edit/delete products, stock, or in-shop promos.
- All prices must be validated server-side as non-negative **integer HKD cents** (`centsFromPrice`, never float).
- Validate stock quantity as integer `0..9999`; reject expired `sellBy` items at checkout.

## 5. State, Retry & Failure Rules
- Stock reservation must be **atomic** (never allow 2 buyers to oversell the last 1 unit).
- Changing a product's price later must **never** retroactively alter past order snapshots in P5/P6.

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Competing checkouts for 1 remaining unit produce exactly 1 reservation and 1 `409 Insufficient stock` error; integer cents & stock validation checks pass.
