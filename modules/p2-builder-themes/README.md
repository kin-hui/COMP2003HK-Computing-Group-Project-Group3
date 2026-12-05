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
- **Must pass:** All 6 frames render cleanly with all 7 skins, `applyThemeSkinOnly` preserves `frame`, `photoUrl`, and `story`, `nextShuffleFrame` visits all 6 without repeats, `undoFrameChoice` restores `prevFrame`, and `pickSmartStartingFrame` avoids already-used frames.
