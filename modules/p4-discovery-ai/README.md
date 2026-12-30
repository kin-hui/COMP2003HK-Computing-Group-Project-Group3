# P4 — Discovery & AI Copilot (Text Chat + Photo Search)

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Terry (Member 2) *(AI chat & AI visual/photo search are owned by Kenson)*
- **Owns:** Reusable **Product Detail View** across all 16 frames (with `Add to Cart` hook), category/promo/tag/price browsing & filtering, storefront promo badges, and Live Stock tab UX.
- **Non-Goals:** Read-only over public catalog data. Does NOT own AI chat/vision (`ai-assistant.js` — Kenson), orders/receipts/buyer profiles (P1/P5/P6), or `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/discovery-ai.js` (and backend AI search endpoint when added).
- **Writable Data:** Read-only search/embedding index derived strictly from public P3 catalog data (no user PII stored).

## 3. Interface Contract (Inputs / Outputs)
- **Reads from P3:** Public `{ shopId, productId, name, description, category, cents, qty, sellBy, tags, photo }`.
- **Outputs to P2:** `searchCatalog({ query, filters, imageFile })`
  - **Success:** `{ matches: [{ shopId, slug, productId, reason, cents }], grounded: true }`
  - **Failure (no matches / invalid image):** `{ matches: [], message: "No matching items found. Try another category or photo." }`

## 4. Security & Role Guardrails
- **Strict grounding:** AI chat may recommend **only** real in-stock items from P3's public catalog—never hallucinate prices, shops, or payment instructions.
- Validate uploaded search photos (`image/*`, max 2 MB); do not persist buyer search photos unless explicitly consented.
- Never hardcode LLM/vision API keys in frontend JS (keep in server-side `.env`).

## 5. State, Retry & Failure Rules
- If the AI provider times out or is offline, fall back gracefully to deterministic tag + keyword catalog search (never break browsing).
- All floating AI chat triggers must maintain 44px touch targets and `A+` / `High contrast` readability.

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Text query and tag filter return only active, published `{ shopId, productId }` results; removed shops never appear in recommendations.

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2)
- **Reusable Product Detail view (all 16 frames):** Build one shared product detail modal/view populated from P3 (photo, description, live stock, optional variants, quantity picker, and **`Add to Cart`** button calling P5's `addToCart(shopId, productId, qty)`).
- **Direct product navigation:** Clicking any product card on Storefront or Live Stock opens that exact product's detail view, and expose a clean helper (`openProductDetail(shopId, productId)`) that Kenson's AI Helper can call from AI recommendations.
- **Storefront promo badges & tag/promo filtering:** Display active P3 seller promotion badges/discounted prices clearly on product cards, and extend the shared storefront browse bar (`filterAndSortProducts`) to filter by active promotions and controlled `TAG_TAXONOMY` tags while keeping PC + mobile (`360px+`, 44px touch targets) clean.
- *(Note: Customer AI chat & buyer Visual/Photo Search are handled by Kenson so Terry can focus on P3 catalog + P4 Product Detail & Discovery UX.)*
- **Integration Comments & AI Readability (Mandatory):** Document every exported function in `discovery-ai.js` with JSDoc (`// [P4 → P2/P5/AI]` + `// AI-SCOPE: public-read`). Expose clean named hooks (`openProductDetail(shopId, productId)`) and stable `data-shop-id` / `data-product-id` attributes on product cards/modals so Kenson's Customer AI Helper and Visual Search can link directly to your Product Detail view without DOM scraping.
- **Role Visibility Boundary (`AGENTS.md` §8):** Product Detail view, promo badges, and browse filters are **public customer-facing views** reading strictly published catalog data — never expose unpublished draft items, internal seller notes, or studio controls to Customers.
