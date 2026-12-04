# Neighbour Studio — Shop Builder, Sub-page Host & 4-Person Prototype Guide

> **AI Agents & Teammates:** Read [`../AGENTS.md`](../AGENTS.md) at the repository root first for team ownership boundaries, design tokens, and locked NGO rules.

## 1. End-to-End Product Flow (`mainsite.com/<shopslug>`)

Neighbour Studio combines **Manus** (conversational theme matcher, light-frosted Desktop + Phone preview modal, and interactive horizontal Showroom Rail) with **Shopify Savor / Local** (clean appetizing cards, hover rollover, stock/sell-by badges, and structured 4-step setup):

1. **`Themes` (2026 Home Page — Two-Direction Theme Hub):**
   - Unified `Plus Jakarta Sans` typography across headings and UI, floating licensed photography wings, and a spotlight prompt dock (`+ Clothing & Upcycled Rack`, `+ Fresh Fruit & Harvest Market`, `+ Handmade Mug & Pottery Studio`, `+ Editorial Runway Layout`, `+ Bento Grid Layout`).
   - **Direction 01 — Layout / Design-Facing:** Choose by spatial rhythm (*Editorial Runway Rail* vs *Gallery Bento & Hover Zoom*).
   - **Direction 02 — Product-Facing (Pre-stocked High-Res Photos in `shop-studio/photos/`):**
     - **Clothing & Upcycled Rack** (`cloth-tailor.jpg`, `cloth-silk.jpg`, `cloth-embroidery.jpg`, `cloth-linen.jpg`, `cloth-leather.jpg`)
     - **Fresh Fruit & Harvest Market** (`fruit-cherries.jpg`, `fruit-strawberries.jpg`, `fruit-oranges.jpg`, `fruit-lemons.jpg`, `fruit-apples.jpg`)
     - **Handmade Mug & Pottery Studio** (`mug-shelves.jpg`, `mug-cup.jpg`, `mug-espresso.jpg`, `mug-wheel.jpg`, `mug-drying.jpg`, `mug-kiln.jpg`)
   - Clicking any card opens a **light frosted-grey `<dialog>` modal** (`backdrop-filter: blur(14px)` over soft slate) with an interactive desktop + handheld photo preview.
   - Live interactive **Buyer Experience Playground** right on the home page: switch instantly between `Clothing Rack`, `Fresh Fruits`, and `Handmade Mugs` and scroll/snap through real product photography.
2. **`2. Customize` (Frame — Kept & Ready for Teammate):**
   - Switch between `Showroom Rail` and `Savor Cards`, edit shop name, tagline, pickup window, delivery fee, and hero photo, or click **Save draft**.
3. **`3. Products` (Frame — Kept & Ready for Teammate):**
   - Manage product catalog, rail categories, integer-cent HKD prices, stock counts, and optional sell-by dates.
4. **`4. Payment & Publish` (New Lightweight Frame):**
   - Configure the shop's sub-page URL slug (e.g. `"Clothy Sell"` → `mainsite.com/clothysell`), select seller-owned QR methods (`PayMe`, `FPS`, `AlipayHK`), save draft, or **Publish**.
5. **Published Shopper Sub-page (`Live: /clothysell ↗` or `#/shop/clothysell`):**
   - Acts as the public buyer storefront hosted under the main platform (`mainsite.com/clothysell`), complete with all 4 built-in tabs (`01 Storefront`, `02 Stock`, `03 Pickup & Delivery`, `04 QR Pay`).

---

## 2. Running Locally

The earlier mall demo in `web/` remains untouched. To run Neighbour Studio:

```powershell
cd COMP2003HK-2003-NGO/shop-studio
python -m http.server 8767
```

- Studio Home: http://127.0.0.1:8767/?v=26
- Direct Shopper Sub-page Example: http://127.0.0.1:8767/?v=26#/shop/clothysell

---

## 3. Automated Verification

```powershell
cd COMP2003HK-2003-NGO/shop-studio
node check.mjs
node "$env:USERPROFILE\.cursor\skills\hallmark\scripts\sloplint.mjs" . --genre modern-minimal --scope app
```

---

## 4. GitHub Collaboration Workflow for 4 Members

1. **Clone & Branch per Feature Slice:**
   - `feat/home-themes` (Member 1)
   - `feat/customizer` (Member 2)
   - `feat/products-stock` (Member 3)
   - `feat/payment-ngo-admin` (Member 4)
2. **Shared State Contract (`state.shops[id]` in `studio.js`):**
   - Every shop object carries `{ id, name, slug, status, lastSaved, design, products, customers, sales }`.
   - Do not rename existing keys on `shop` or `shop.design` without updating `check.mjs` and notifying the group.
3. **Point Your AI Agent at `AGENTS.md`:**
   - Cursor, Claude Code, Codex, and GitHub Copilot automatically discover root `AGENTS.md` (and `.cursorrules`), ensuring all 4 teammates generate matching token-based CSS and safe DOM code.
