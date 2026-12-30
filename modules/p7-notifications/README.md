# P7 — Notifications (Email + Web Push)

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** sftang2026-plymouth (Member 4)
- **Owns:** Email and web-app push notifications for committed order events (order created, receipt uploaded, seller confirmed, ready/out for delivery, disputed) including **guest buyer email follow-up**.
- **Non-Goals:** Never mutates order status (P5), stock (P3), or earnings (P6). Never sends buyer PII to third-party analytics. Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files (create when building):** `shop-studio/modules/notifications.js` (and backend mail/push worker when added).
- **Writable Data:** `notificationLog` (deduplication key `${orderId}:${transition}:${channel}`, delivery status, retry count).

## 3. Interface Contract (Inputs / Outputs)
- **Consumes from P5:** Committed transition events `{ orderId, shopId, transition, recipientEmail, pushSubscriptionId }`.
- **API:** `dispatchOrderNotification(event)`
  - **Success:** `{ key: "NGO-1001:seller_confirmed:email", sent: true, deduplicated: false }`
  - **Duplicate retry:** `{ key: "NGO-1001:seller_confirmed:email", sent: false, deduplicated: true }`
  - **Failure (provider error):** `{ key, sent: false, retryable: true }` (order/stock/earnings stay intact).

## 4. Security & Role Guardrails
- Keep SMTP / push VAPID keys strictly in server `.env`—never in frontend JS.
- Redact recipient emails and order contact info from application logs; never include receipt image URLs in unauthenticated emails.

## 5. State, Retry & Failure Rules
- **Idempotent delivery:** Deduplicate strictly by `(orderId, transition, channel)` so retries never spam buyers or sellers.
- Notification failures must be isolated (never roll back a confirmed payment or stock update).

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- **Must pass:** Confirming an order emits exactly 1 notification; retrying confirmation emits 0 duplicates.

## 7. Required for End-to-End Workable Site (Core Pillars 1 & 2)
- **Buyer Order Confirmation & Private Order-Status Tracking View:** Build the post-checkout confirmation screen and private guest/customer order-status page reading P5 order states (`unpaid → receipt_uploaded → seller_confirmed → ready_or_delivering → completed / disputed / cancelled`) using a private status token/session (never disclosing orders by bare order ref alone).
- **Connect to real P5 order transitions:** Build `shop-studio/modules/notifications.js` and subscribe to committed P5 transitions (`order_created`, `receipt_uploaded`, `seller_confirmed`, `ready_or_delivering`, `completed`, `disputed`, `cancelled`).
- **Guest buyer follow-up:** Include the buyer's private order-status link (never exposing receipt image URLs or other buyers' data) in guest email follow-up and on-screen status updates.
- **Seller alert:** Notify the owning seller when a new payment receipt is uploaded so they know to check their PayMe/FPS/AlipayHK account and confirm.
- **Integration Comments & AI Readability (Mandatory):** Document every exported function in `notifications.js` with JSDoc (`// [P7 → P1/P5/AI]` + `// AI-SCOPE: not agent-exposed` for dispatchers / `seller-scoped-read` for non-PII delivery counts). Use stable structured keys (`orderId`, `shopId`, `transition`, `channel`, `dedupKey`) and expose a clean `getOrderStatusView(token)` hook so P5 checkout hands off seamlessly to your Order-Status Tracking page.
- **Role Visibility Boundary (`AGENTS.md` §8):** Buyers see ONLY their own order status (via private token/session); Shop Owners receive ONLY their own shop's "new receipt uploaded" alerts; **NGO Admin NEVER receives or views private order notifications or buyer emails.**
