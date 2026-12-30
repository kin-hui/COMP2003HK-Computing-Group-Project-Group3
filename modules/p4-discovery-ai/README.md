# P4 — Discovery & AI Copilot (Text Chat + Photo Search)

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Terry (Member 2)
- **Owns:** Category browsing, product sort/filter (name, type, price, promotion), constrained **AI text shopping chat**, and **visual/photo search** matching catalog items.
- **Non-Goals:** Read-only over public catalog data. Never modifies products (P3), never reads orders/receipts/buyer profiles (P1/P5/P6), never touches `web/*`.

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
- **Product-specific navigation:** Clicking a product from Customer AI recommendations, search results, or any storefront card must open that exact product's detail view, not only jump to the shop root.
- **Promotion & tag filtering:** Extend the shared storefront browse bar (`filterAndSortProducts`) to support filtering by active seller promotions and controlled `TAG_TAXONOMY` tags while keeping PC + mobile (`360px+`, 44px touch targets) clean.
- **Visual / photo search UI:** Wire a real buyer photo-upload control (`image/*`, max 2 MB, not persisted without consent) that matches against structured `photoTags` and falls back cleanly to keyword/tag search when offline.
