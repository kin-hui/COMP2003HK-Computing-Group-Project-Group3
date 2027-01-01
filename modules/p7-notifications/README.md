# P7 — Notifications (Email + Web Push)

> **Read [`../../AGENTS.md`](../../AGENTS.md) and [`../../contracts/types-and-events.js`](../../contracts/types-and-events.js) first.**

## 1. Owner, Scope & Non-Goals
- **Owner:** sftang2026-plymouth (Member 4)
- **Owns:** Email and web-app push notifications for committed order events (order created, receipt uploaded, seller confirmed, ready/out for delivery, disputed) including **guest buyer email follow-up**.
- **Non-Goals:** Never mutates order status (P5), stock (P3), or earnings (P6). Never sends buyer PII to third-party analytics. Never touches `web/*`.

## 2. Owned Files & Writable Data
- **Files:** `shop-studio/modules/notifications.js`.
- **Writable Data:** An injected `notificationLog` keyed by `${orderId}:${transition}:${channel}`; log records contain only delivery status/retry count, never recipient addresses.

## 3. Interface Contract (Inputs / Outputs)
- **Consumes from P5:** A committed transition `{ orderId, shopId, transition }`, enriched only by a trusted server with `recipientEmail` or a registered `pushSubscriptionId` and explicit `preferences: { email: true, webPush: true }`.
- **API:** `createNotificationService({ sendEmail, sendWebPush, notificationLog }).dispatchOrderNotification(event)`. The injected transports receive only the channel recipient and a generic message, not order identifiers, contact details, receipt references, or status links.
  - **Success:** `{ key: "NGO-1001:seller_confirmed:email", sent: true, deduplicated: false, retryable: false }`
  - **Duplicate retry:** `{ key: "NGO-1001:seller_confirmed:email", sent: false, deduplicated: true, retryable: false }`
  - **Failure (provider error):** `{ key, sent: false, deduplicated: false, retryable: true }` for network errors, `408`, `425`, `429`, and `5xx`; non-retryable `4xx` responses are recorded and deduplicated.
  - Only `email` and `web_push` are accepted. Missing consent or channel address skips delivery. SMS is not supported.

## 4. Security & Role Guardrails
- OneSignal's `POST https://api.onesignal.com/notifications?c=email` accepts `email_to`, `email_subject`, and `email_body`; `POST https://api.onesignal.com/notifications?c=push` accepts `include_subscription_ids` and `contents`. Both use `Authorization: Key <App API key>`. The App ID is public; the App API key is private and must exist only in a trusted server secret store.
- The current app is a vanilla ES-module/GitHub Pages + localStorage prototype. It has no authenticated backend, durable idempotency store, OneSignal SDK/subscription registration, or buyer email collection in P5. The optional `worker/ai-proxy.js` handles AI prompts only and has no notification persistence. Therefore this module deliberately provides an injectable/testable contract and **does not call OneSignal from the browser or ship a fake backend**. The in-memory default log is only suitable for local tests; production needs an authenticated server endpoint and durable atomic deduplication.
- Never log recipient addresses or order contact data, or include receipt image URLs, order details, order refs, or private status links in messages.

## 5. State, Retry & Failure Rules
- Deduplication is by `(orderId, transition, channel)`. Successful and permanent-failure sends are not repeated; explicitly retryable failures may be retried. In-flight duplicate calls are suppressed within one service instance.
- Production delivery must use a durable atomic claim/unique key in the server store: a browser `Map` cannot guarantee deduplication across tabs, reloads, workers, or crashes.
- Notification failures must be isolated (never roll back a confirmed payment or stock update).

## 6. Local Run & Acceptance Tests
```powershell
node shop-studio/check.mjs
```
- Focused P7 assertions are included in `shop-studio/check.mjs` for opt-in gating, per-channel targeting, deduplication, and retryable API failures.

## 7. Integration Boundary / Remaining Work
- P5 currently exposes an optional `onPaymentConfirmed` callback only; it does not emit all transitions or provide buyer email, notification preferences/consent, seller recipient email, or OneSignal subscription IDs. No delivery is attempted without explicit consent and a valid channel address. Guest follow-up, seller alerts, and a private status page require an authenticated backend, recipient/preferences collection, and private status-token contract; a bare order ref is not authorization.
- The current P5 module and storefront are local prototype services, not a deployed order backend. Do not connect browser code directly to OneSignal or treat localStorage as private/durable notification state.
- **Role Visibility Boundary (`AGENTS.md` §8):** Buyers see ONLY their own order status (via private token/session); Shop Owners receive ONLY their own shop's "new receipt uploaded" alerts; **NGO Admin NEVER receives or views private order notifications or buyer emails.**

## 8. OneSignal Setup Needed for a Production Backend
- Create an OneSignal app and configure its **App ID** (public; safe for Web SDK initialization) and **App API key** (server-only secret, e.g. Cloudflare Worker secret).
- For email, configure a sender on an owned sending domain, publish the required SPF/DKIM DNS records, and pass OneSignal's trust review.
- For web push, configure the exact production HTTPS origin, publish the OneSignal service worker on that origin, initialize the Web SDK with the App ID, request permission only after a clear user action, and persist the returned subscription ID plus explicit consent in the authenticated backend.
- Send emails with `email_to` and push with `include_subscription_ids` through the Create Message endpoint. The worker must validate its caller, select only the approved channel, apply durable deduplication, and redact PII from logs.
