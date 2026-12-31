# P2 — Storefront Builder, Themes & 6 Decoupled Frames

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Kenson (Lead)
- **Owns:** Theme chooser, 7 decoupled storefront skins (`muji`, `nature`, `mono`, `holiday`, `water`, `cartoon`, `pet`), 6 vetted Phase-1 Frame Recipes (`split-left`, `split-right`, `editorial-banner`, `editorial-story`, `rail-shelf`, `catalog-first`), smart least-used starting frame, **`Try another look`** (non-repeating shuffle) + 1-click **`Undo`**, Cover Picture + guided **`About our shop`** story, and draft vs. published storefront isolation.
- **Non-Goals:** Does NOT own stock mutation (P3), AI search logic (P4), payment confirmation (P5), or private seller earnings (P6). Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files:** `shop-studio/modules/frames.js`, `shop-studio/studio.js` (builder & storefront renderers), `shop-studio/studio.css`.
- **Writable Data:** `shop.design` (`skin`, `frame`, `prevFrame`, `seenFrames`, `title`, `story`, `pickup`, `deliveryFeeCents`, `deliveryNote`), `shop.photoUrl` (`""` = starter photo, `"__none__"` = plain theme banner, or `blob:` upload), and `shop.published` (detached snapshot updated ONLY on Publish).

## 3. Interface Contract (Executable Exports in `shop-studio/modules/frames.js`)
- **Theme vs Frame Decoupling:**
  - `applyThemeSkinOnly(shop, skin)` → updates `shop.skin` & `shop.design.skin` ONLY (keeps `frame`, `photoUrl`, `story`, `products` intact).
  - `applyFrameChoice(shop, frameId)` → records `shop.design.prevFrame` and updates `shop.design.frame` ONLY.
  - `undoFrameChoice(shop)` → restores `shop.design.prevFrame` in 1 click.
  - `nextShuffleFrame(currentFrame, seenFrames, rng)` → cycles remaining unseen frames without repeats.
  - `pickSmartStartingFrame(skin, existingShops, rng)` → picks least-used frame for that skin (ties broken randomly).
  - **Success:** `{ skin: "water", frame: "split-right", prevFrame: "split-left" }`
  - **Failure (invalid skin/frame):** throws `Error` with `code: 400` without mutating draft.

## 4. Security & Role Guardrails
- Only the shop's owning `seller` (`actor.shopId === shopId`) may edit `shop.design` or publish.
- Render `shop.design.story` and `shop.design.title` strictly via `h()` / `textContent` (never `innerHTML`).
- Validate cover uploads (`image/*`, max 2 MB); fallback cleanly to theme-tinted banner (`--t-bg` / `--t-tint`) if omitted.

## 5. State, Retry & Failure Rules
- **Draft isolation:** Live buyer routes (`#/shop/<slug>`) render ONLY `shop.published`. Draft edits, theme previews, shuffles, and `Save draft` never alter the live shop until `Publish`.
- **No accidental overwrites:** Previewing a gallery preset renders a detached sample; applying a gallery theme updates appearance/frame without wiping the owner's `title`, `story`, `photoUrl`, or `products`.
- `Try another look` keeps keyboard focus on the button and respects `prefers-reduced-motion`.

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** All 16 frames render cleanly with all 17 skins, `applyThemeSkinOnly` preserves `frame`, `photoUrl`, and `story`, `nextShuffleFrame` visits all frames without repeats, `undoFrameChoice` restores `prevFrame`, and `pickSmartStartingFrame` avoids already-used frames.

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2)
- **Zero-friction built-in e-commerce:** Every shop created or customized in P2 MUST automatically inherit working category/filter/sort, Product Detail modal/view, Add-to-Cart, Pickup & Delivery checkout, and Seller QR payment across all 16 frames — shop owners only customize theme, layout, color, shop title/story/copy, delivery note, and products.
- **Clean new-shop baseline:** Separate showcase demo shops from newly created real shops so real owners start with zero fake sales, zero fake pending receipts, and an empty catalog (or explicitly opted-in starter items).
- **Publish readiness gate:** Before Publish goes live, automatically validate: valid shop name & unique slug, ≥1 in-stock priced product, complete pickup/delivery details (including editable delivery note), and ≥1 enabled payment method with an actual uploaded QR image.
- **Durable cover & QR media:** Replace ephemeral `blob:` URLs with durable shared media storage so external customers always see the seller's cover photo and real payment QR.
- **All AI Features (owned by Kenson):** Own Customer AI Helper, Seller AI Copilot, AI Theme Advisor, direct AI-to-Product-Detail links, and buyer **Visual / Photo Search** (`shop-studio/modules/ai-assistant.js`, `contracts/ai-capabilities.js`, `worker/`).
