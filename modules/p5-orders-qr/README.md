# P5 — Cart, Orders, Seller QR & Fulfilment

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** KaCFung (Member 3)
- **Owns:** Per-shop cart & checkout (1 order per immutable `shopId`), order-time price snapshot, **Free Neighbourhood Pickup** vs **Seller Delivery** (contact + address required for delivery), seller **PayMe / Personal FPS / AlipayHK** QR display + unique order ref (`NGO-1048`), private receipt screenshot upload, and **seller-only payment confirmation** & order status transitions.
- **Non-Goals:** NGO holds **HK$0.00** and never collects/confirms payments. Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/orders-qr.js` (and backend orders/receipts service when added).
- **Writable Data:** `orders`, `orderItems` (with `unitCentsSnapshot`), `paymentReceipts` (private storage partitioned by `shopId`), `idempotencyKeys`.

## 3. Interface Contract (Inputs / Outputs)
- **Calls P3:** `reserveStock(shopId, productId, qty)` on order creation; `releaseStock(...)` on cancellation/timeout.
- **Provides to P1 (Buyer history) & P6 (Seller reports) & P7 (Notifications):**
  - `createOrder(actor, { shopId, productId, qty, fulfilment, idempotencyKey })` → **Success:** `{ orderId: "NGO-1001", shopId, totalCents, status: "unpaid" }` | **Failure:** `409 Insufficient stock`
  - `uploadReceipt(actor, orderId, receiptRef)` → moves `unpaid → receipt_uploaded` (a **claim**, NOT confirmed earnings).
  - `confirmPayment(actor, orderId)` → **Owning seller only**; moves `receipt_uploaded → seller_confirmed` and emits committed event to P6 & P7.

## 4. Security & Role Guardrails
- **Strict receipt privacy:** `readReceipt(actor, orderId)` allows **ONLY** the uploading buyer (`actor.userId === order.buyerId`) or owning seller (`actor.role === "seller" && actor.shopId === order.shopId`). **Other sellers and NGO Admin MUST receive `403 Forbidden`.**
- Never store bank credentials, card PAN/CVV, or payment gateway secrets.
- Always compute `totalCents` server-side from P3's authoritative integer cents + delivery fee (never trust client totals).

## 5. State, Retry & Failure Rules
- **Idempotency:** Retrying `createOrder` with the same `idempotencyKey` returns the existing order (no double stock reserve). Retrying `confirmPayment` on an already-confirmed order is a safe no-op (no duplicate P6 earnings or P7 notifications).
- Status flow: `unpaid → receipt_uploaded → seller_confirmed → ready_or_delivering → completed` (or `disputed` / `cancelled`).

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Idempotent order creation, receipt upload does not increment earnings, Seller B & NGO Admin get `403` on Shop A's receipt/confirm, Seller A confirm succeeds once cleanly.

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2 — Largest Priority)
Every published shop MUST automatically include a working online shopping flow without the shop owner building it manually:
- **Per-shop Shopping Cart UI:** Replace the static `Bag (N)` catalog count with a real per-shop cart keyed by immutable `shopId` (add from Storefront/Live Stock/Product Detail, increase/decrease qty, remove item, empty state, live integer-cent subtotal, separate carts per shop).
- **Multi-item Orders:** Extend `createOrder()` to accept multi-line cart items (`items: [{ productId, variantId?, qty }]`) with per-line order-time `unitCentsSnapshot` and atomic P3 stock reservation.
- **Real Pickup & Delivery Tab:** Replace the static mock in `tplCheckoutBody()` with actual cart lines + selectable fulfilment (**Free Neighbourhood Pickup** = `HK$0.00` delivery fee; **Seller Local Delivery** = `+ deliveryFeeCents`, requiring buyer contact + delivery address). Never charge delivery fee when Free Pickup is selected.
- **Real QR Checkout & Receipt Upload:** Replace the hardcoded `NGO-1048` mock with real `createOrder()` → unique order ref, exact `totalCents`, the seller's **actual uploaded QR image** per enabled payment method (`PayMe` / `FPS` / `AlipayHK`), and real receipt image upload + preview (`unpaid → receipt_uploaded`), handing off to P7's Buyer Order Confirmation & Order-Status Tracking view.
- **Connected Seller Receipt Queue & Fulfilment:** Wire **Payment & Publish** directly to real P5 orders (removing seeded fake pending receipts on real shops), showing order lines, fulfilment details, and private receipt image, plus full seller transitions: `seller_confirmed → ready_or_delivering → completed` (and `disputed` / `cancelled`).
- **Verified Integration Defects to Fix Before/After Merge:**
  1. **Promo price snapshot:** Use P3 `reserveStock()`'s returned discounted `unitCentsSnapshot` (not raw `product.cents`) when computing order totals.
  2. **Idempotency key binding:** Compare the full normalized order payload (items, fulfilment type, address/contact), not just product ID + qty, so retrying with a different fulfilment choice never silently returns a mismatched order.
  3. **Disputed → Cancelled stock release:** Track reservation state explicitly so `receipt_uploaded → disputed → cancelled` (before confirmation) ALWAYS releases reserved stock back to P3 and never strands inventory.
  4. **Explicit fee breakdown:** Store `merchandiseSubtotalCents`, `deliveryFeeCents`, and `totalCents` separately so P6 reports stay exact.
- **Integration Comments & AI Readability (Mandatory):** Document every exported function in `orders-qr.js` with JSDoc (`// [P5 → P2/P6/P7/AI]` + `// AI-SCOPE: seller-scoped-read` or `not agent-exposed`). Expose clean named hooks (`addToCart(shopId, productId, qty)`, `getCartSummary(shopId)`, `listSellerOrders(actor, shopId)`) returning pure JSON objects keyed by `shopId`/`productId`/`orderId` with zero buyer PII leaked into AI summary outputs.
- **Role Visibility Boundary (`AGENTS.md` §8):** Customers see ONLY their own per-shop Cart, Pickup & Delivery, QR Checkout, and their own uploaded receipt. Shop Owners see ONLY their own shop's incoming orders, private receipts, and confirmation/fulfilment buttons (`actor.shopId === order.shopId`). Other sellers and NGO Admin MUST receive `403` and never see any cart, order, or receipt UI.
