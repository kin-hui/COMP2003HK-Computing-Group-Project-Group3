# P5 — Cart, Orders, Seller QR & Fulfilment

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** Member 3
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
