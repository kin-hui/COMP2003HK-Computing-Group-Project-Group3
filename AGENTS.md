# AGENTS.md — COMP2003HK (2003 NGO Neighbourhood Shop Platform)

> **For every teammate's AI coding agent (Cursor, Claude Code, Copilot, Codex, Windsurf):**  
> Read this file **FIRST**, then read your assigned piece's `modules/<piece>/README.md` before editing any code. Never break shared contracts in `contracts/types-and-events.js`.

---

## 0. First-Time Setup & 4-Member Team Mindset (For Every Teammate's AI Agent)

When a teammate shares this GitHub repo link with you:

1. **Clone locally & ALWAYS sync with latest `origin/main` before every work session** — on day 1, run `git clone https://github.com/kin-hui/COMP2003HK-Computing-Group-Project-Group3.git` and create a feature branch (`feat/<piece>-<topic>`). On **every subsequent session** (especially after days or weeks away), run `git fetch origin` and check `git log --oneline HEAD..origin/main`, then pull/merge `origin/main` before editing so you never build on a stale copy or overwrite newer online updates. Never commit directly to `main` as a teammate.
2. **Protect the project goal, direction & design** — verify before coding that your plan stays aligned with the 2003 NGO mission (free English storefront builder, HK$0.00 fee, direct seller QR, seller privacy) and the existing visual design system (neutral white host shell, `tokens.css`, 17 themes × 16 frames, vanilla ES modules with zero build step). Do **not** drift the design, restyle the shell, or introduce frameworks/bundlers.
3. **Never break existing features** — run `node shop-studio/check.mjs` before and after your changes (must exit `0`) and test locally at `http://localhost:8767/shop-studio/`.
4. **Collaborate like a 4-member team** — 4 teammates and their AI agents work in parallel on this repo. Keep code small, modular, and scoped to your assigned piece (`modules/pN-*`), avoid uncoordinated edits to shared files, and write clear commit descriptions so teammates and the Lead (`@kin-hui`) can review and merge smoothly.

---

## 1. Product Summary & Live Prototype

We are building **Neighbour Studio**, a free English web storefront builder and sub-page host for **2003 NGO** serving 50+ disadvantaged neighbourhood shops in Hong Kong (`mainsite.com/<shopslug>`, simulated locally via `#/shop/<slug>`).

- **Live Preview (GitHub Pages):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/
- **Active App (`shop-studio/`):** Vanilla ES modules, zero build step. Run locally from repo root or `shop-studio/` on port `8767`.
- **Locked Earlier Baseline (`web/`):** **DO NOT MODIFY OR DELETE `web/*`**. Keep intact as our earlier mall demo (`Aa → Earlier mall demo ↗`).

---

## 2. Locked Client Requirements (Never Violate)

Full spec: [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) & [`docs/PAYMENT-APPROACH.md`](docs/PAYMENT-APPROACH.md).

- **Zero Fees & Zero Money Holding:** 2003 NGO holds **HK$0.00** and never collects, splits, or refunds money.
- **Direct Seller QR Settlement:** Each shop presents its own **PayMe / Personal FPS / AlipayHK** QR code. Buyers pay externally with an order ref (e.g. `NGO-1048`) and upload a receipt screenshot.
- **Order Lifecycle:** `unpaid → receipt_uploaded → seller_confirmed → ready_or_delivering → completed / disputed`. Only the owning seller can confirm payment; uploading a receipt is a *claim*, not confirmed earnings.
- **Hard Privacy Boundary:** Private receipts, orders, customer lists, and seller sales/earnings belong strictly to that shop (`shopId`) and the uploading buyer. **NGO Admin NEVER sees private receipts, orders, customer lists, or seller sales.**
- **Immutable `shopId`:** Every business entity keys by immutable `shopId`, never by mutable `slug`. Renaming a slug never orphans orders; removing a shop makes its old `#/shop/<slug>` return **Not Found** (never another shop).
- **Fulfilment:** Every shop supports **Free Neighbourhood Pickup** OR **Seller-arranged Local Delivery** (delivery requires contact + address).
- **Accessibility (v1):** Keep global **Font size (`A- / A / A+`)** and **High contrast** toggles working on every screen, minimum ~44px touch targets, 200% browser zoom support, and `prefers-reduced-motion` respect.
- **Security:** Never hardcode secrets/tokens/passwords; never pass user input to `innerHTML` (use `h()`/`textContent`); store/calculate all money in **integer HKD cents** (`centsFromPrice`, `formatHkd`); enforce authorization server-side by authenticated `{actorRole, userId, shopId}`.
- **AI-Agent Readiness & Mandatory Tagging Standard:** Read [`docs/AI-AGENT-READINESS.md`](docs/AI-AGENT-READINESS.md) and [`contracts/ai-capabilities.js`](contracts/ai-capabilities.js). **Every product, stock item, and demo/product photo MUST carry structured controlled tags (`tags` and `photoTags`) from `TAG_TAXONOMY`** (type, occasion, dietary, color, material, story — e.g. `handmade`, `clay`, `amulet`, `earrings`, `rings`, `jewelry`, `mugs`, `small-batch`, `gift`) so the Customer AI Helper and Seller AI Copilot can read them accurately for recommendations, visual search, and inventory insights. Never let an AI agent scrape raw DOM labels. Every new feature must either register a tested capability in `contracts/ai-capabilities.js` or declare **`not agent-exposed`** in its `modules/pN-*/README.md`. Seller AI tools bind to authenticated `actor.shopId` and are `read_only` or `draft_only` (never auto-publish or auto-confirm payments).
- **Responsive PC + Mobile Requirement:** Every screen (Login, Themes, Customize, Products, Payment & Publish, Customer View `#/shop/<slug>`, and AI Helper drawer) MUST fit cleanly across mobile (`360px–680px`), tablet (`768px–1024px`), and desktop (`1280px+`) with zero horizontal overflow and ~44px minimum touch targets.

---

## 3. Decoupled Theme + Frame Architecture (`shop-studio/`)

To prevent similar neighbourhood shops from looking identical while keeping editing effortless for low-tech/elderly sellers:

1. **Neutral White Host Shell:** The main builder stays clean neutral white (`#ffffff`, `#f5f6f8`, `#111318` primary CTAs, unified `Plus Jakarta Sans`).
2. **Layer 1 — Theme (`skin` = Visual Mood Only):** 17 isolated storefront skins (`muji`, `nature`, `mono`, `holiday`, `water`, `cartoon`, `pet`, `sage`, `terracotta`, `cobalt`, `lavender`, `sand`, `rose`, `slate`, `matcha`, `amber`, `midnight`). Changing theme changes colors/accents/feel only—**never** resets the seller's layout frame, cover photo, or story.
3. **Layer 2 — Shop Identity (`coverPhoto` + `aboutStory`):** One guided **"About our shop"** prompt (*who you are, what you sell, why you opened*) + cover photo upload with theme-tinted fallback. Always readable text (never illegible over busy photos on mobile).
4. **Layer 3 — 16 Vetted Frame Recipes (`frame` = Structure Only):**
   - Core 6: `split-left`, `split-right`, `editorial-banner`, `editorial-story`, `rail-shelf`, `catalog-first`
   - Extended 10: `hero-centered`, `asymmetric-bento`, `list-story`, `compact-rows`, `gallery-masonry`, `story-sidebar`, `poster-split`, `strip-minimal`, `market-board`, `duo-feature`
   - New shops auto-start on the **least-used frame** for their theme (ties broken randomly, saved to draft). **`Try another look`** cycles remaining frames without repeats + 1-click **`Undo`**.

---

## 4. 8-Piece Modular Ownership Split (4 Teammates)

Each piece has its own AI-agent handoff README. Edit **only** your owned files; do not alter `contracts/types-and-events.js`, `shop-studio/tokens.css`, or shared routing without Lead PR approval.

| Piece | Owner | Handoff Guide | Core Responsibility |
| --- | --- | --- | --- |
| **P1** | Kenson (Lead) | [`modules/p1-host-auth/README.md`](modules/p1-host-auth/README.md) | Host shell, `#/shop/<slug>` router, `A-/A/A+` + High Contrast, 3-role auth, shared backend boundary & account deletion |
| **P2** | Kenson (Lead) | [`modules/p2-builder-themes/README.md`](modules/p2-builder-themes/README.md) | Theme chooser, 17 skins × 16 frames, publish readiness gate, **all AI features** (Customer AI Helper, Seller AI Copilot, AI Theme Advisor & Visual/Photo Search) |
| **P3** | Terry | [`modules/p3-catalog-stock/README.md`](modules/p3-catalog-stock/README.md) | Products CRUD, full editing, descriptions/variants, integer cents, stock qty, sell-by windows, checkbox tags, in-shop seller promos |
| **P4** | Terry | [`modules/p4-discovery-ai/README.md`](modules/p4-discovery-ai/README.md) | Reusable Product Detail view (with Add-to-Cart hook), Live Stock tab UX, storefront promo badges, category/promo/tag/price filtering & sorting *(AI owned by Kenson)* |
| **P5** | KaCFung | [`modules/p5-orders-qr/README.md`](modules/p5-orders-qr/README.md) | Per-shop cart, multi-item orders, price snapshots, pickup/delivery form, real seller QR, private receipt upload & seller confirmation/fulfilment queue |
| **P6** | KaCFung | [`modules/p6-seller-reports/README.md`](modules/p6-seller-reports/README.md) | Seller-only confirmed order count, units sold, HKD earnings (merchandise vs delivery snapshots), low-stock/expiring alerts |
| **P7** | sftang2026-plymouth | [`modules/p7-notifications/README.md`](modules/p7-notifications/README.md) | Buyer Order Confirmation & private Order-Status Tracking page, guest follow-up, email + web push alerts (deduplicated) |
| **P8** | sftang2026-plymouth | [`modules/p8-ngo-community/README.md`](modules/p8-ngo-community/README.md) | NGO partner provisioning (with owner identity) & slug directory, platform promos, ratings/comments, seller replies, abuse report moderation inbox |

---

## 5. Mandatory Git & Pre-PR Gate

Full workflow: [`CONTRIBUTING.md`](CONTRIBUTING.md). Cursor agents also load [`.cursor/rules/neighbour-studio-agents.mdc`](.cursor/rules/neighbour-studio-agents.mdc).

1. Branch from latest `main`: `git checkout main && git pull origin main && git checkout -b feat/<piece>-<topic>`
2. Run checks before every PR (must exit `0`):
   ```bash
   node shop-studio/check.mjs
   ```
3. Open a Pull Request to `main` using the PR template → request review from **`@kin-hui` only**.
4. **Lead (`kin-hui`) is the only human who reviews and merges teammate PRs.** Teammates do not approve or merge into `main`.
5. **Lead exception:** Work done by the Lead in the Lead’s own Cursor session may be committed and pushed to `main` without teammate peer review.
6. Merge to `main` triggers automatic GitHub Pages redeploy.

---

## 6. End-to-End Workable Site Milestone (2 Core Pillars)

Every teammate (`P1`–`P8`) must prioritize closing the gaps listed in Section 7 of their `modules/pN-*/README.md` until this **Two-Browser Acceptance Gate** passes end-to-end:

1. **Pillar 1 — Zero-Friction Shop Owner Launch:** A new shop owner signs in → picks theme, layout, color, and shop copy/story → uploads products (price, stock, photo, tags) → configures pickup, delivery note/fee, and real PayMe/FPS/AlipayHK QR → clicks **Publish** (with readiness validation). All fundamental e-commerce features (browse/filter/sort, product detail, cart, pickup & delivery, QR checkout, receipt queue, sales report) are **already built-in automatically**.
2. **Pillar 2 — Real External Customer Shopping:** A signed-out external customer in a **separate browser** opens the published `#/shop/<slug>` link → browses/filters/sorts → inspects a product → adds multiple items to a per-shop cart → edits quantities → chooses Free Pickup (`HK$0.00`) or Local Delivery (`+ fee`, contact + address) → creates a real unique order with snapshot prices & stock reservation → sees the seller's real QR & uploads a private receipt → tracks order status → seller sees & confirms the order once → stock and P6 earnings update accurately while NGO Admin & other sellers stay blocked (`403`).

### Rebalanced Team Workload & Contribution Table (4 Members)

| Member | Pieces | Shipped / In-Progress Baseline | New Tasks to Complete 2 Core Pillars | Remaining Load | Total Project Contribution |
| --- | --- | --- | --- | --- | --- |
| **Kenson** (`@kin-hui`, Lead) | **P1, P2 & AI** | Host shell, `#/shop/<slug>` router, 3-role auth, 17 skins × 16 frames, Customer/Seller AI Helper & AI Theme Advisor, browse bar & footer, CI/Pages, PR reviews | Shared published-shop/media backend boundary (off `localStorage`/`blob:`), role & ID normalization, clean new-shop baseline, publish readiness gate, real deployed URLs, **AI product-detail links & AI Visual/Photo Search**, PR merges | **27%** | **31%** |
| **KaCFung** (`@KaCFung`) | **P5 & P6** | `orders-qr.js` & `seller-reports.js` merged to `main` + unit tests | Fix 4 P5/P6 integration bugs, multi-item orders, **Per-Shop Cart UI (`Bag`)**, **Pickup & Delivery form**, **Real Seller QR Checkout & Receipt Upload**, **Connected Seller Receipt Queue & Fulfilment**, wire **P6 Sales Report** (merchandise vs delivery) | **27%** | **25%** |
| **Terry** | **P3 & P4** *(non-AI)* | `feat/p3-catalog-stock` (`catalog.js`, product CRUD, sell-by, promos, stock reserve/release, seller catalog UI) | Merge & reconcile P3 with `main`, full product editing/descriptions/variants, live stock sync, **reusable Product Detail view (with Add-to-Cart hook across all 16 frames)**, Live Stock tab UX, storefront promo badges & promo/tag filters | **23%** | **22%** |
| **sftang2026-plymouth** | **P7 & P8** | Pending initial branch | **Buyer Order Confirmation & Private Order-Status Tracking page**, **P7 Notifications** (guest follow-up + seller receipt alert, deduplicated), **P8 NGO Partner Provisioning** (auto-bind usable owner account + slug rename/remove directory), then reviews/comments & moderation inbox | **23%** | **22%** |

---

## 7. Integration Comments, Stable Hooks & AI-Readable Data Standard (Mandatory for All Pieces)

Because **Kenson owns all AI features** (`Customer AI Helper`, `Seller AI Copilot`, `AI Theme Advisor`, `Visual/Photo Search`) and integrates all 8 pieces, every teammate (and their AI agent) MUST follow these 4 rules so modules plug together cleanly and the AI can read your data reliably without scraping the DOM:

1. **Clear Integration Comments (JSDoc + Piece Tags):**
   - Put a concise JSDoc header on every exported function and service method stating its **piece integration tag** (e.g., `// [P3 → P2/P4/P5/AI]`), exact input fields, exact return JSON shape, and error codes (`400`, `403`, `404`, `409`).
   - Add a `// AI-SCOPE: public-read` or `// AI-SCOPE: seller-scoped-read` or `// AI-SCOPE: not agent-exposed` tag on every exported function so Kenson's AI runner (`contracts/ai-capabilities.js`) knows immediately what it may safely call.
2. **Normalized IDs & Stable Connection Hooks:**
   - Always key data by immutable `shopId`, `productId`, and `orderId` (never by mutable `slug` or display name) and use canonical contract roles (`customer`, `seller`, `ngo_admin`).
   - Expose clean, named exported hooks for cross-piece UI connections (e.g., `openProductDetail(shopId, productId)`, `addToCart(shopId, productId, qty)`, `getOrderStatusView(token)`) and use stable `data-action` / `data-shop-id` / `data-product-id` attributes on interactive UI elements.
3. **Structured AI-Readable Data & `TAG_TAXONOMY` Tags:**
   - Every public product, variant, promo, and photo (`P3`/`P4`) MUST include structured `tags` and `photoTags` from `TAG_TAXONOMY` in `contracts/ai-capabilities.js` plus normalized fields (`shopId`, `productId`, `name`, `description`, `category`, `cents`, `effectiveCents`, `qty`, `sellBy`, `promoBadge`).
   - Every order & seller report (`P5`/`P6`) MUST return pure JSON-serializable integer-cent objects (`merchandiseSubtotalCents`, `deliveryFeeCents`, `totalCents`, `lowStockAlerts`, `expiringSellByAlerts`) with **zero buyer PII** in summary/AI payloads and strict `actor.shopId` scoping (`403` for NGO Admin / other sellers).
   - Every notification & NGO directory/review record (`P7`/`P8`) MUST use stable structured keys (`shopId`, `slug`, `active`, `orderId`, `transition`, `channel`, `dedupKey`) and keep public directory/promos/reviews strictly separate from private order/receipt data.
4. **Pure, Testable Exports:**
   - Keep business logic in pure ES module exports under `shop-studio/modules/<piece>.js` (no hidden globals, no reading state back from DOM text) and add assertions in `shop-studio/check.mjs` verifying the exact return shape.

---

## 8. Strict 3-Role Visibility & View Boundary Matrix (Customer vs. Shop Owner vs. NGO Admin)

Every screen, button, menu item, and API/service call across **P1–P8** MUST follow this exact visibility boundary (enforced in `getRoleVisibility(role)` in `shop-studio/studio.js` and `contracts/types-and-events.js`):

| Role | What They **CAN** See & Do | What They MUST **NEVER** See (`403` / Hidden) |
| --- | --- | --- |
| **Customer** (`customer` — guest or signed-in buyer on `#/shop/<slug>`) | Published storefront (`Shop`, `Pickup & Delivery`, `QR Checkout`), product availability badges (`In stock` / `Only N left` / `Sold out`), Product Quick-View / Detail, Per-Shop Cart (`Bag`), Pickup & Delivery, QR Checkout & Receipt Upload, **their own** private Order Confirmation & Order-Status Tracking (`#/order/<token>`), signed-in `My Account` (`#/account`) & Account Deletion, public ratings/comments, **Customer AI Shopping Helper** (`Customer Shopping` mode + Photo Search only), Display & Eyesight Accessibility (`A-/A/A+/A++`, High contrast, Readable spacing, Reduce motion, Read aloud). | `Live Stock` inventory tab (`Built-in Page 02`), internal builder labels (`Built-in Page 03/04`, `mainsite.com/...` chip), Studio builder tabs (`Themes`, `Customize`, `Products`, `Payment & Publish`), unpublished drafts, `Shop Owner Copilot`, internal studio controls (`Reset demo data`, `Earlier mall demo`, owner preview bar), seller receipt queues, seller sales/earnings, other customers' orders/receipts, NGO Admin Console. |
| **Shop Owner** (`seller` — strictly bound to `actor.shopId`) | **Own shop only:** Studio (`Themes`, `Customize`, `Products & Stock`, `Payment & Publish`), Owner Preview (`← Back to Studio`, `Copy customer link`), **own** private incoming orders & payment receipts, fulfilment transitions (`confirm / dispute / ready_or_delivering / completed / cancelled`), **own** P6 sales/earnings & stock alerts, `Shop Owner Copilot` (scoped to `actor.shopId`), official seller replies on own shop comments. | Any other shop's draft, private receipts, orders, customer lists, or sales/earnings (`403`), NGO Admin Console, platform-wide admin controls. |
| **NGO Admin** (`ngo_admin`) | NGO Platform Console: provision/rename/remove partner shops, public shop directory, platform-wide promos, privacy-stripped abuse moderation inbox, and public published storefronts (`#/shop/<slug>`). | **ZERO access (`403`)** to any shop's private buyer receipts, private orders, buyer contact/addresses, or seller sales/earnings/revenue; never edits seller drafts, never uses `Shop Owner Copilot`, never confirms payments. |
