# COMP2003HK — 2003 NGO Neighbourhood Shop Platform (Group 3)

Free English storefront builder and sub-page host (`mainsite.com/<shopslug>`) for **2003 NGO** serving 50+ disadvantaged neighbourhood shops in Hong Kong.

## Live Preview

- **Neighbour Studio (Main Prototype):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/
- **Example Live Storefront (`NOIR / FORM`):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/shop-studio/#/shop/noirform
- **Earlier Mall Demo (Baseline, locked):** https://kin-hui.github.io/COMP2003HK-Computing-Group-Project-Group3/web/

## Start Here (Teammates & AI Agents)

| Resource | Purpose |
| --- | --- |
| **[AGENTS.md](AGENTS.md)** | **Read first** — locked rules, 7 themes × 6 frames, 8-piece ownership |
| **[CONTRIBUTING.md](CONTRIBUTING.md)** | **How to contribute** — branch → PR → **Lead (`kin-hui`) only** reviews/merges |
| **[contracts/types-and-events.js](contracts/types-and-events.js)** | Shared immutable `shopId` contracts, order states, RBAC & 2-shop test harness |
| **[docs/AI-AGENT-READINESS.md](docs/AI-AGENT-READINESS.md)** | Mandatory product tag taxonomy & scoped AI capability rules for future Customer & Seller AI |
| **[contracts/ai-capabilities.js](contracts/ai-capabilities.js)** | Controlled `TAG_TAXONOMY`, `AI_CAPABILITIES` registry & role-scoped AI tool runner |
| **[docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)** | Locked client requirements from 2003 NGO Q&A |
| **[docs/PAYMENT-APPROACH.md](docs/PAYMENT-APPROACH.md)** | Free HK QR payment flow (PayMe / FPS / AlipayHK) + privacy boundary |
| **[docs/SHOP-STUDIO.md](docs/SHOP-STUDIO.md)** | Storefront studio architecture notes |

**Approval model:** Teammates open PRs; **only `@kin-hui` (Lead) reviews and merges.** Lead work from the Lead’s Cursor session may ship to `main` without teammate peer review.

### 8 Modular Work Pieces (Per-Piece AI Handoff Guides)

1. [P1 — Host Shell, Auth & Account](modules/p1-host-auth/README.md) *(Kenson)*
2. [P2 — Storefront Builder, Themes & 6 Frames](modules/p2-builder-themes/README.md) *(Kenson)*
3. [P3 — Catalog, Stock & Seller Promos](modules/p3-catalog-stock/README.md) *(Member 2)*
4. [P4 — Discovery & AI Copilot](modules/p4-discovery-ai/README.md) *(Member 2)*
5. [P5 — Cart, Orders, Seller QR & Fulfilment](modules/p5-orders-qr/README.md) *(Member 3)*
6. [P6 — Seller Sales & Earnings Report](modules/p6-seller-reports/README.md) *(Member 3)*
7. [P7 — Notifications (Email + Push)](modules/p7-notifications/README.md) *(Member 4)*
8. [P8 — NGO Operations, Promos & Community](modules/p8-ngo-community/README.md) *(Member 4)*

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
