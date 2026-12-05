# P1 — Host Shell, Auth & Account

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Kenson (Lead)
- **Owns:** Neutral-white app shell, `#/shop/<slug>` router, global `A-/A/A+` & `High contrast` toggles, 3-role auth/RBAC (`customer`, `seller`, `ngo_admin`), guest email follow-up, signed-in customer order history, optional profile save, and **customer account deletion**.
- **Non-Goals:** Never renders seller theme interiors (P2), never mutates stock (P3) or order states (P5), never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files:** `shop-studio/index.html`, `shop-studio/tokens.css`, `shop-studio/base.css`, `shop-studio/studio.js` (shell/router), `contracts/types-and-events.js`.
- **Writable Data:** `users`, `sessions`, `slug → shopId` public lookup cache, UI accessibility preferences (`font`, `contrast`).

## 3. Interface Contract (Inputs / Outputs)
- **Provides to P2–P8:** Authenticated actor context `{ role, userId, shopId }` (from server session/JWT—never trusted from client headers/body).
- **Resolves for P2:** `resolveSlug(slug)`
  - **Success:** `{ shopId: "seller4", slug: "noirform", active: true }`
  - **Failure (unknown or removed slug):** `null` → UI renders clean **"Shop not found"** view (NEVER falls back to another shop!).
- **Reads from P5:** `listCustomerOrders(actor)` for signed-in buyer purchase history.

## 4. Security & Role Guardrails
- Account deletion must remove or anonymize optional customer profile PII while preserving anonymized financial audit integrity for confirmed seller orders.
- Never store plaintext passwords or hardcode tokens; regenerate session on login/role switch.
- Never expose another user's profile or another shop's private data.

## 5. State, Retry & Failure Rules
- Unknown/removed `#/shop/<slug>` returns Not Found with a single safe link back to the directory.
- Accessibility toggles (`A-/A/A+`, `High contrast`) must persist across route transitions and modals.

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Renaming Shop A's slug resolves the new slug; removing Shop A causes its old slug to return `null` (Not Found).
