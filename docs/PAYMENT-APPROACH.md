# Payment approach (Hong Kong) — free & workable

## Recommendation for Phase 1

**Keep seller-presented QR (PayMe / FPS / AlipayHK) + order reference + receipt upload + seller confirmation.**

This is the best fit for 2003 NGO because:

- Real card/API gateways in HK usually need business registration, underwriting, and **per-transaction fees** (e.g. PayMe for Business ~1.2% app / ~1.5% API).
- Formal FPS **merchant** QR via banks can also add fees (example: some banks ~0.6% for merchant QR).
- Personal/proxy FPS transfer and personal PayMe/AlipayHK receive flows are commonly **free** for the receiver, which matches “fully free for sellers and NGO.”

Treat the flow as **payment claim / proof of transfer**, not automatic capture.

## How to make the free flow considerably safer

1. **Unique order reference** shown large on checkout (e.g. `NGO-1042`). Customer must put it in the transfer remark.  
2. **Seller uploads their own QR** (PayMe / FPS / Alipay). Never store bank passwords or payment API secrets.  
3. Customer uploads **receipt screenshot**; access is private to the uploading customer and that shop's owner only (**NGO Admin never accesses private receipts, orders, buyer lists, or seller sales**).  
4. Status stays **Pending seller confirmation** until the seller marks Paid after checking their PayMe/FPS/Alipay history.  
5. **Idempotency:** one confirmed payment per order; block duplicate receipt claims.  
6. Optional: time limit to upload receipt (e.g. 24h) then auto-cancel unpaid orders.  
7. Log who confirmed and when (audit trail for disputes/reports).

## What not to do in Sem 1

- Do not integrate paid merchant APIs unless the client accepts fees and KYC overhead.  
- Do not mark an order paid solely because a file was uploaded.  
- Do not put full PAN/card data anywhere.

## Later upgrade path (if NGO gets funded)

- FPS merchant QR / AlipayHK merchant code / PayMe for Business / Stripe HK — after fee and compliance review.
