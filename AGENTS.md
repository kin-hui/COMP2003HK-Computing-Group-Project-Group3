# AGENTS.md — COMP2003HK (2003 NGO Neighbourhood Shop Platform)

> **For every teammate's AI coding agent (Cursor, Claude Code, Copilot, Codex, Windsurf):**  
> Read this file FIRST before editing any file in this repository. It keeps all 4 group members aligned on product rules, design tokens, code boundaries, and security so our branches merge cleanly without breaking each other's work.

---

## 1. Project Summary & Core Architecture

We are building a **free English web platform for 2003 NGO** supporting 50+ disadvantaged neighbourhood shops in Hong Kong.

Instead of a high-fee central mall like HKTVmall, our platform works as a **2-Role Shop Builder + Sub-page Host**:

1. **Main Platform (`mainsite.com` / `shop-studio/`):**
   - **Shop Owner flow:** `1. Choose Theme (Home)` → `2. Customize` → `3. Products & Stock` → `4. Payment & Publish` (with **Save Draft** at any step).
   - **Published Shopper Sub-page (`mainsite.com/<shopslug>`):** When a seller creates `"Clothy Sell"` and publishes, buyers browse their shop at `mainsite.com/clothysell` (simulated locally via `#/shop/clothysell`).
   - **NGO Admin flow:** Only provisions, renames, or removes partner shop accounts and oversees the directory.
2. **Earlier Mall Prototype (`web/`):**
   - **DO NOT MODIFY OR DELETE `web/*`** unless explicitly assigned. Keep it intact as our earlier baseline artifact.

---

## 2. Locked Client Requirements (Never Violate)

Full spec: [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) & [`docs/PAYMENT-APPROACH.md`](docs/PAYMENT-APPROACH.md).

- **Zero Fees & Zero Money Holding:** 2003 NGO **never** collects, holds, splits, or refunds money.
- **Direct Seller QR Settlement:** Each shop displays its own **PayMe / Personal FPS / AlipayHK** QR code. Buyers include an order reference (e.g. `NGO-1048`) and upload a receipt screenshot (`Unpaid → Receipt uploaded → Seller confirmed → Ready/Out for delivery → Completed/Disputed`).
- **Fulfilment:** Every shop supports **Free Neighbourhood Pickup** OR **Seller-arranged Local Delivery**.
- **Privacy Isolation:** Each shop's customer list and confirmed earnings belong strictly to that shop owner; NGO Admin cannot view private buyer/sales rows.
- **Accessibility (v1):** Keep global **Font size (`A- / A / A+`)** and **High contrast** toggles working on every screen. Minimum hit target ~44px (`--target`).
- **No Local Passwords / No Secrets:** Never build plaintext/local password storage or hardcode API keys/tokens.

---

## 3. 4-Person Modular Team Split (How to Work Without Merge Conflicts)

Right now `shop-studio/` holds the working end-to-end prototype frame. To split development cleanly across **4 teammates on GitHub**, each member owns one vertical slice:

| Owner | Feature / Sub-page Slice | Primary Functions / Views to Extend |
| :--- | :--- | :--- |
| **Member 1 (PM / Lead — Kenson)** | **Home Theme Chooser, Preview Modal & Sub-page Router** | `homeView()`, `syncDialog()`, `PRESET_GALLERY`, `#/shop/<slug>` routing, shared `tokens.css` |
| **Member 2** | **Theme Customizer (`2. Customize`) & Storefront Templates** | `designView()`, `saveDetails()`, `tplShowroomRail()`, `tplSavorBody()` |
| **Member 3** | **Product Catalog, Categories, Stock & Sell-By (`3. Products`)** | `productsView()`, `saveProduct()`, `saveStock()`, `tplStockBody()`, AI tag checkboxes |
| **Member 4** | **Payment QR Setup, Receipt Status Queue & NGO Admin (`4. Payment & Publish` + `NGO Admin`)** | `setupView()`, `saveSetup()`, `tplCheckoutBody()`, `tplPaymentBody()`, `ngoView()` |

> **Tip when scaling past prototype:** Keep pure validation/math helpers exported so `node shop-studio/check.mjs` tests them without a browser. If a view grows past ~200 lines, split it into `shop-studio/views/<slice>.js` and import it into `studio.js` — keep the state contract (`state.shops[id]`) unchanged!

---

## 4. Visual Style, 2-Direction Themes & Skill Alignment

We adopt a **2026 design aesthetic** (unified `Plus Jakarta Sans` typography across all headings and UI + edge-to-edge licensed photography in `shop-studio/photos/`), organizing themes into **Two Directions**:

1. **Two-Direction Theme Architecture (`PRESET_GALLERY`):**
   - **Direction 1 — Layout / Design-Facing (`axis: "layout"`):** Lets sellers pick by spatial choreography (*Editorial Runway Rail* horizontal 4:5 lookbook vs *Gallery Bento & Hover Zoom* 50/50 split hero + 4:3 grid).
   - **Direction 2 — Product-Facing (`axis: "product"`):** Lets sellers pick by trade with pre-loaded high-resolution stock photos (*Clothing & Upcycled Rack*, *Fresh Fruit & Harvest Market*, and *Handmade Mug & Pottery Studio*).
2. **Bright, Positive Palette — No Heavy Black Chrome:**
   - Warm gallery paper (`#fbfbfa`), soft slate (`#f3f4f6`), cobalt primary (`#2255e6`), emerald (`#0a7b61`), warm sand (`#f6f2eb`).
   - Modals and toolbars use **light frosted slate/grey** (`--modal-scrim`, `--modal-shell`), **never** pitch-black sidebars or black buttons (except when the user turns on `High contrast` mode).
2. **Tokens First (`tokens.css` + `base.css`):**
   - Always use `--space-*`, `--text-*`, `--radius-*`, and semantic color variables. Do not scatter raw hex codes or magic pixel spacing (`sloplint` Gate `24a` enforces spacing tokens).
3. **Motion Rules:**
   - Animate **only** `transform` and `opacity` (e.g. hover card lift, `scale(0.96)` active press, horizontal `scroll-snap-type: x mandatory` rail).
   - Always honor `@media (prefers-reduced-motion: reduce)`.
4. **Recommended AI Agent Skills (if using Cursor / Claude Code):**
   - `hallmark` — Floor & anti-slop linter (`sloplint.mjs --scope app`).
   - `modern-web-guidance` — Native `<dialog closedby="any">`, accessible scroll-snap carousels, and element-scoped view transitions.
   - `ui-design-default` / `make-interfaces-feel-better` / `better-accessibility` — 44px hit areas, tabular numerals (`.num`), focus rings, and form error messaging.

---

## 5. Coding & Security Standards (Mandatory Pre-PR Checks)

1. **Zero Build Step (Vanilla ES Modules):** Runs anywhere with `python -m http.server 8767` and Node 20+. Do not introduce heavy bundlers or unapproved npm dependencies unless all 4 members agree.
2. **Money = Integer Cents:** Always use `centsFromPrice()` (`HK$80.50` → `8050`) and `formatHkd(cents)`. Never use floating-point math on prices.
3. **XSS Prevention:** Build DOM via `h(tag, props, kids)` / `textContent`. **Never** pass user input into `innerHTML`.
4. **Run Checks Before Every Commit / PR:**
   ```bash
   node shop-studio/check.mjs
   ```
   *(Optional if Hallmark skill is installed locally)*:
   ```bash
   node ~/.cursor/skills/hallmark/scripts/sloplint.mjs shop-studio --genre modern-minimal --scope app
   ```
