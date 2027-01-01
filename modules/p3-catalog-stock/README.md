# P3 — Catalog, Stock, Sell-By & Seller Promos

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## AI exposure

- Registered capability: `seller.stockSummary` (read-only, bound to authenticated `actor.shopId`).
- **not agent-exposed:** product create/edit/delete, stock steppers, sell-by edits, checkbox tag writes, in-shop seller promo writes, `reserveStock`, and `releaseStock`.

## 1. Owner, Scope & Non-Goals
- **Owner:** Terry (Member 2)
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

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2)
- **Full product editing & descriptions:** Owners must be able to edit existing product name, description, category, price (integer HKD cents), stock, sell-by date, photo, and controlled `TAG_TAXONOMY` tags (not just stock steppers).
- **Product variants (where needed):** Support optional purchasable variants (e.g. size/color) with per-variant stock and price snapshot when a shop sells multi-option items.
- **Live stock & sell-by enforcement:** `reserveStock(shopId, productId, qty)` MUST return the authoritative effective `unitCentsSnapshot` (including any active seller promo discount) and reject expired `sellBy` items at checkout (`409`).
- **Live storefront availability sync:** Stock changes and reservations must update published storefront availability without requiring the seller to republish their visual design.
- **Durable product images:** Replace ephemeral `blob:` URLs with durable shared image storage when backend persistence is wired so external customers on other devices always see uploaded product photos.
- **Clean merge note:** When syncing `feat/p3-catalog-stock` with `origin/main`, preserve `main`'s storefront browse bar (`filterAndSortProducts`) and storefront footer (`storefrontFooter`).
- **Integration Comments & AI Readability (Mandatory):** Document every exported function in `catalog.js` with JSDoc (`// [P3 → P2/P4/P5/AI]` + `// AI-SCOPE: public-read` or `seller-scoped-read` or `not agent-exposed`). Every product, variant, promo, and photo MUST return normalized JSON fields (`shopId`, `productId`, `name`, `description`, `category`, `cents`, `effectiveCents`, `qty`, `sellBy`, `tags`, `photoTags`, `promoBadge`) using `TAG_TAXONOMY` from `contracts/ai-capabilities.js` so Kenson's Customer AI, Seller AI & Visual Search can read your catalog directly.
- **Role Visibility Boundary (`AGENTS.md` §8):** Product CRUD, stock steppers, and seller promo editors are visible **ONLY to the owning Shop Owner (`actor.role === "seller" && actor.shopId === shopId`)**. Customers see only published read-only product/promo/stock availability; NGO Admin never edits shop catalogs.
