# AI-Agent Readiness Standard — COMP2003HK (2003 NGO)

> **Fundamental coding rule for all 4 teammates and their AI coding agents.**  
> Every new feature, product field, or module must follow this standard so future in-app **Shop Owner AI** and **Customer AI** agents can work reliably without scraping the DOM or breaking privacy.

---

## 1. Core Principle: Tags for Discovery, Scoped Tools for Actions

- **Do NOT** rely on scraping UI text or tagging every DOM button so an AI can "read the screen." Changing button copy must never break an AI agent.
- **DO** use two clean layers:
  1. **Controlled Product Tags (`TAG_TAXONOMY`)** in `contracts/ai-capabilities.js` — powers Customer text chat and visual/photo search over published, in-stock catalog items.
  2. **Scoped Capability Registry (`AI_CAPABILITIES`)** in `contracts/ai-capabilities.js` — explicit, typed read/draft tools bound to authenticated `{ role, userId, shopId }`.

---

## 2. Controlled Product Tag Taxonomy

Every product uses `(shopId, productId)` as its identity and may carry optional tags from `TAG_TAXONOMY` (untagged items still stay searchable by `name` and `category`):

| Group | Controlled Values |
| --- | --- |
| `type` | `apparel`, `mugs`, `produce`, `bakery`, `handmade`, `outdoor`, `seafood`, `water-sports`, `stickers`, `pet`, `gift`, `carry` |
| `occasion` | `daily`, `christmas`, `birthday`, `weekend`, `outdoor-trip` |
| `dietary` | `fresh`, `vegetarian`, `no-nuts`, `seasonal` |
| `color` | `white`, `black`, `grey`, `beige`, `brown`, `green`, `blue`, `red`, `yellow`, `pastel` |
| `material` | `linen`, `wool`, `cotton`, `ceramic`, `stoneware`, `canvas`, `leather`, `steel`, `paper` |
| `story` | `elder-made`, `community-project`, `upcycled`, `local-farm`, `small-batch` |

---

## 3. Scoped Capabilities & Privacy Boundaries

| Capability ID | Owner | Allowed Role | Scope | Effect | Guardrail |
| --- | --- | --- | --- | --- | --- |
| `customer.searchCatalog` | P4 | `customer` | `public_catalog` | `read_only` | Published, active, in-stock items only; zero access to orders/receipts/PII |
| `customer.visualSearch` | P4 | `customer` | `public_catalog` | `read_only` | Ranks same public catalog; validates `image/*` ≤ 2 MB; discards query photo by default |
| `seller.stockSummary` | P3 | `seller` | `own_shop_only` | `read_only` | Bound to authenticated `actor.shopId`; NGO Admin & other sellers get `403` |
| `seller.salesSummary` | P6 | `seller` | `own_shop_only` | `read_only` | Confirmed sales in integer HKD cents from order snapshots only (unconfirmed receipts = HK$0.00; never called "profit") |
| `seller.previewAppearance` | P2 | `seller` | `own_shop_only` | `draft_only` | Previews supported `skin`/`frame` on draft only; never publishes live or wipes content |

---

## 4. Mandatory Contributor Rule (Enforced on Every PR)

Whenever you add or update a module/feature:
1. **Declare AI exposure:** Either register a scoped capability in `contracts/ai-capabilities.js` (with `id`, `owner`, `roles`, `scope`, `effect`, `description`) and add an automated test in `shop-studio/check.mjs`, **OR** explicitly state **`not agent-exposed`** in your `modules/pN-*/README.md`.
2. **Never trust prompt-supplied shop IDs or prices:** Bind every seller tool to the authenticated `actor.shopId` server-side; compute all totals in deterministic code using integer HKD cents.
3. **Never auto-publish or auto-confirm payments via AI:** AI may draft/preview (`draft_only`), but human sellers explicitly click **Publish** and **Confirm payment**.
4. **Keep UI labels for humans:** Keep accessible `aria-label` / `<label>` for elderly & screen-reader users; keep AI tools reading structured data contracts.
