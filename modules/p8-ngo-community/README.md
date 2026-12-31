# P8 — NGO Admin Operations, Platform Promos & Community

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** sftang2026-plymouth (Member 4)
- **Owns:** NGO partner shop provisioning / rename / removal, whole-shop & platform-wide promotions, customer ratings & comments, seller comment replies, and customer/seller **abuse report moderation inbox**.
- **Non-Goals:** NGO Admin holds **HK$0.00** and **NEVER** accesses private seller receipts, orders, buyer lists, or seller sales/earnings. Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/ngo-community.js` (and backend NGO/moderation routes when added).
- **Writable Data:** `shopDirectory` (`shopId`, `name`, `slug`, `active`), `platformPromos`, `reviews` (ratings/comments + seller replies), `abuseReports`.

## 3. Interface Contract (Inputs / Outputs)
- **Updates P1/P2:** `renameShopSlug(actor, shopId, newSlug)` and `removeShop(actor, shopId)` (keys by immutable `shopId`).
- **Moderation Inbox:** `submitAbuseReport(actor, { shopId, targetType, reason, contentSnippet })` → `getNgoModerationInbox(ngoActor)`
  - **Success:** `[{ reportId: "REP-1", shopId: "shopA", targetType: "listing", reason: "misleading", contentSnippet: "..." }]`
  - **Failure (non-NGO caller):** `403 Forbidden`

## 4. Security & Role Guardrails
- **Strict privacy wall:** Moderation payloads must strip/exclude any linked order IDs, receipt images, buyer emails/addresses, or seller revenue figures.
- Only `ngo_admin` may add/remove shops, publish platform promos, or read the moderation inbox. Only the shop's owning `seller` may post official seller replies to comments on their shop.
- Render all comments, replies, and report snippets via `h()`/`textContent` (XSS-safe).

## 5. State, Retry & Failure Rules
- Renaming a shop's `slug` updates public routing cleanly without orphaning any P5 orders (keyed by `shopId`).
- Removing a shop immediately deactivates its slug so `#/shop/<old-slug>` returns **Not Found** (never exposes another shop).

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Shop rename keeps orders intact; shop removal makes old slug return `null`; abuse report reaches NGO inbox with zero private order/receipt fields.

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2)
- **Provision real owner identity on shop creation:** When NGO Admin provisions a new partner shop, automatically create/bind an immutable `shopId` + usable owner account/invite so the new shop owner can sign in, customize, upload products, and publish immediately.
- **Public directory & slug lifecycle:** Ensure rename/remove updates the shared published-shop directory immediately so `#/shop/<new-slug>` resolves cleanly, `#/shop/<old-slug>` returns **Not Found**, and P5 orders remain intact by `shopId`.
- **Priority note:** Ship shop provisioning + slug lifecycle first; platform-wide promos, ratings/comments, and moderation inbox must not block the core Owner Launch & Customer Checkout milestones.
- **Integration Comments & AI Readability (Mandatory):** Document every exported function in `ngo-community.js` with JSDoc (`// [P8 → P1/P2/AI]` + `// AI-SCOPE: public-read` for directory/promos/reviews vs `not agent-exposed` for moderation/admin mutations). Keep public directory/promo/review records (`shopId`, `slug`, `active`, `rating`, `comment`, `sellerReply`) cleanly separated from private data so Kenson's Customer AI can safely read active shops, platform promos, and public ratings.
- **Role Visibility Boundary (`AGENTS.md` §8):** NGO Console (provisioning, rename/remove, platform promos, abuse moderation inbox) is visible **ONLY to `ngo_admin`** and MUST strip all private order/receipt/earnings fields. Public ratings/comments are visible to all; official seller reply controls are visible **ONLY to that shop's owning Shop Owner (`actor.shopId === shopId`)**.
