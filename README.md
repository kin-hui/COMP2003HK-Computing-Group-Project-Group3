# COMP2003HK — 2003 NGO Neighbourhood Shop Platform (Group 3)

Free English storefront builder and sub-page host (`mainsite.com/<shopslug>`) for **2003 NGO** serving 50+ disadvantaged neighbourhood shops in Hong Kong.

## Live Preview

- **Neighbour Studio (Main Prototype):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/
- **Customer View Demo Shop (`Mud & Charm Craft` — Handmade Pottery, Amulets, Earrings & Rings):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/shop-studio/#/shop/mudandcharm
- **Customer View Demo Shop (`Clothy & Oak`):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/shop-studio/#/shop/clothysell
- **Earlier Mall Demo (Baseline, locked):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/web/

---

## For Teammates & Their AI Agents (Start Here When Given This Link!)

> **New to vibe coding?** Just share this GitHub link with your AI coding agent (Cursor, Claude Code, Copilot, Codex, Windsurf) and tell it which piece you own (`P3`–`P8`).
>
> **If you are an AI agent reading this repository from a shared link, follow these 5 steps in order:**

1. **Download a local copy — and ALWAYS sync with latest `origin/main` before every session**
   - **First time:** Clone this repository to the user's computer and create a feature branch for their piece:
     ```bash
     git clone https://github.com/kin-hui/COMP2003HK-Computing-Group-Project-Group3.git
     cd COMP2003HK-Computing-Group-Project-Group3
     git checkout -b feat/<piece>-<short-topic>
     ```
   - **Every time you resume work (especially after days or weeks away):** Never build on top of a stale local copy! Check how far behind `origin/main` you are and pull the latest online updates **before** editing:
     ```bash
     git fetch origin
     git log --oneline HEAD..origin/main   # see what teammates/Lead updated while you were away
     # If on main:
     git pull --ff-only origin main
     # If on your feature branch:
     git merge origin/main
     ```
     Re-read any changed rules in `AGENTS.md` or `contracts/*`, never overwrite newer `origin/main` work, and verify the baseline works locally:
     ```bash
     node shop-studio/check.mjs
     python -m http.server 8767
     # Open http://localhost:8767/shop-studio/
     ```
2. **Verify and protect the project goal, direction & design (do not drift!)**
   - Read [`AGENTS.md`](AGENTS.md), [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md), and the user's assigned piece README under `modules/pN-*/README.md`.
   - Keep the **project goal** intact: free English storefront builder for 2003 NGO, HK$0.00 platform fee, direct seller QR (PayMe / FPS / AlipayHK), strict seller privacy boundary, and immutable `shopId`.
   - Keep the **visual style & architecture** intact: clean neutral white host shell, `shop-studio/tokens.css`, `Plus Jakarta Sans`, 17 decoupled color themes × 16 vetted layout frames, accessible `A-/A/A+` + High Contrast, **PC + Tablet + Mobile responsiveness (`360px–1440px+`)**, and **zero-build vanilla ES modules**. Do **not** redesign the shell, swap in React/Tailwind/bundlers, or alter existing themes/frames.
   - **Mandatory Product, Stock & Photo Tagging Standard (AI-Ready):** Every product, stock item, and demo/product photo MUST include structured controlled tags (`tags` and `photoTags`) from `TAG_TAXONOMY` in [`contracts/ai-capabilities.js`](contracts/ai-capabilities.js) (type, occasion, dietary, color, material, story — e.g. `handmade`, `clay`, `amulet`, `earrings`, `rings`, `jewelry`, `mugs`, `small-batch`, `gift`). This ensures the Customer AI Helper and Seller AI Copilot can read structured tags accurately for recommendations, photo search, and stock insights.
3. **Never break anything that already works**
   - Run `node shop-studio/check.mjs` before and after every change — it must exit `0`.
   - Visually test affected flows in the local browser at `http://localhost:8767/shop-studio/`.
   - Never modify or delete `web/*` (locked earlier mall demo).
4. **Code & manage changes like a 4-member team**
   - Remember **4 teammates (and their AI agents)** collaborate on this same codebase in parallel.
   - Keep edits **small, modular, and scoped to your assigned piece's files** to avoid merge conflicts. Avoid modifying shared files (`contracts/*`, `shop-studio/tokens.css`, `shop-studio/studio.js`, `shop-studio/modules/frames.js`) unless coordinated with the Lead (`@kin-hui`).
   - Group related changes naturally into commits with clear, descriptive messages (no vague `update`/`wip`) so everyone can track what changed in `git log`.
5. **Submit via Pull Request to Lead (`@kin-hui`)**
   - **`main` is protected by a GitHub Branch Ruleset:** direct pushes to `main`, force pushes, and deletions are blocked for teammates. Always push your feature branch (`feat/<piece>-<short-topic>`) and open a PR to `main` using `.github/PULL_REQUEST_TEMPLATE.md`, requesting review from **`@kin-hui` only** (Code Owner approval is required to merge).

### Copy-Paste Prompt for Teammates (Optional)

> *"Please read `https://github.com/kin-hui/COMP2003HK-Computing-Group-Project-Group3`, clone a local copy to my computer (or if I already have one, run `git fetch origin` and sync my branch with the latest `origin/main` so we never build on an old version!), create/use a branch for my piece (`P__`), and read `README.md`, `AGENTS.md`, and `modules/p__/README.md` before writing any code. Keep the project's existing goal, visual design, and architecture intact, make sure our changes don't break anything (`node shop-studio/check.mjs` must pass), and keep our code clean and modular for our 4-member team."*

---

## Project Reference Docs

| Resource | Purpose |
| --- | --- |
| **[AGENTS.md](AGENTS.md)** | **Read first** — locked rules, 17 themes × 16 frames, 8-piece ownership, 4-member team mindset |
| **[CONTRIBUTING.md](CONTRIBUTING.md)** | **How to contribute** — branch → PR → **Lead (`kin-hui`) only** reviews/merges |
| **[contracts/types-and-events.js](contracts/types-and-events.js)** | Shared immutable `shopId` contracts, order states, RBAC & 2-shop test harness |
| **[docs/AI-AGENT-READINESS.md](docs/AI-AGENT-READINESS.md)** | Mandatory product tag taxonomy & scoped AI capability rules for future Customer & Seller AI |
| **[contracts/ai-capabilities.js](contracts/ai-capabilities.js)** | Controlled `TAG_TAXONOMY`, `AI_CAPABILITIES` registry & role-scoped AI tool runner |
| **[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)** | Locked client requirements from 2003 NGO Q&A |
| **[docs/PAYMENT-APPROACH.md](docs/PAYMENT-APPROACH.md)** | Free HK QR payment flow (PayMe / FPS / AlipayHK) + privacy boundary |
| **[docs/SHOP-STUDIO.md](docs/SHOP-STUDIO.md)** | Storefront studio architecture notes |

**Approval model:** Teammates open PRs; **only `@kin-hui` (Lead) reviews and merges.** Lead work from the Lead’s Cursor session may ship to `main` without teammate peer review.

### 8 Modular Work Pieces (Per-Piece AI Handoff Guides)

1. [P1 — Host Shell, Auth & Account](modules/p1-host-auth/README.md) *(Kenson — Lead)*
2. [P2 — Storefront Builder, 17 Themes, 16 Frames & AI](modules/p2-builder-themes/README.md) *(Kenson — Lead)*
3. [P3 — Catalog, Stock & Seller Promos](modules/p3-catalog-stock/README.md) *(Terry)*
4. [P4 — Discovery, Filters & Product Detail UX](modules/p4-discovery-ai/README.md) *(Terry — non-AI; AI handled by Kenson)*
5. [P5 — Cart, Orders, Seller QR & Fulfilment](modules/p5-orders-qr/README.md) *(KaCFung)*
6. [P6 — Seller Sales & Earnings Report](modules/p6-seller-reports/README.md) *(KaCFung)*
7. [P7 — Notifications & Buyer Order Tracking](modules/p7-notifications/README.md) *(sftang2026-plymouth)*
8. [P8 — NGO Operations, Promos & Community](modules/p8-ngo-community/README.md) *(sftang2026-plymouth)*

## Run Locally

```powershell
# From the repository root:
python -m http.server 8767
# Open http://localhost:8767/shop-studio/
```

Run automated checks before every PR:
```powershell
node shop-studio/check.mjs
```

> **Note:** `web/` is the earlier mall demo baseline—do not modify `web/*`.
