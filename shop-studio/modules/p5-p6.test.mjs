/**
 * Unit Tests for P5 (orders-qr.js) & P6 (seller-reports.js)
 * Owner: KaCFung (Member 3)
 * Run: node --test shop-studio/modules/p5-p6.test.mjs
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createOrdersQrService, createPerShopCartStore } from "./orders-qr.js";
import { getSellerReport } from "./seller-reports.js";
import { ORDER_STATUSES } from "../../contracts/types-and-events.js";

const buyerA = { role: "customer", userId: "cust-1" };
const sellerA = { role: "seller", userId: "sell-1", shopId: "shopA" };
const sellerB = { role: "seller", userId: "sell-2", shopId: "shopB" };
const ngoAdmin = { role: "ngo_admin", userId: "ngo-1" };

test("P5: multi-item order + promo unitCentsSnapshot + fee breakdown + atomic rollback", () => {
  const stock = { p1: 3, p2: 1 };
  const svc = createOrdersQrService({
    getProduct: (_s, id) => (id === "p1" ? { cents: 10000, qty: stock.p1 } : { cents: 5000, qty: stock.p2 }),
    reserveStock: (_s, id, q) => {
      if (stock[id] < q) return { ok: false };
      stock[id] -= q;
      // Defect #1: p1 has a promo price of 8000 (instead of raw 10000)
      return { ok: true, unitCentsSnapshot: id === "p1" ? 8000 : 5000 };
    },
    releaseStock: (_s, id, q) => {
      stock[id] += q;
    },
  });

  // Multi-item delivery order with promo snapshot & explicit fee breakdown (Defect #1 & #4)
  const order = svc.createOrder(buyerA, {
    shopId: "shopA",
    items: [
      { productId: "p1", qty: 2 },
      { productId: "p2", qty: 1 },
    ],
    fulfilment: "delivery",
    contact: "91234567",
    address: "Wan Chai, HK",
    deliveryFeeCents: 3500,
    idempotencyKey: "multi-1",
  });

  assert.equal(order.merchandiseSubtotalCents, 21000); // 2*8000 + 1*5000
  assert.equal(order.deliveryFeeCents, 3500);
  assert.equal(order.totalCents, 24500);
  assert.equal(stock.p1, 1);
  assert.equal(stock.p2, 0);

  // Atomic rollback: p1 has stock (1), p2 is out of stock (0) -> p1 must NOT be deducted
  assert.throws(
    () =>
      svc.createOrder(buyerA, {
        shopId: "shopA",
        items: [
          { productId: "p1", qty: 1 },
          { productId: "p2", qty: 1 },
        ],
        fulfilment: "pickup",
      }),
    (err) => err.code === 409,
  );
  assert.equal(stock.p1, 1);
});

test("P5: Defect #2 idempotency binds full payload & pickup never charges delivery fee", () => {
  const svc = createOrdersQrService({
    getProduct: () => ({ cents: 6000, qty: 5 }),
  });

  const o1 = svc.createOrder(buyerA, {
    shopId: "shopA",
    productId: "p1",
    qty: 1,
    fulfilment: "pickup",
    deliveryFeeCents: 5000, // must be forced to 0 for Free Neighbourhood Pickup
    idempotencyKey: "idem-full",
  });
  assert.equal(o1.deliveryFeeCents, 0);
  assert.equal(o1.totalCents, 6000);

  // Retrying same key with different fulfilment -> 409
  assert.throws(
    () =>
      svc.createOrder(buyerA, {
        shopId: "shopA",
        productId: "p1",
        qty: 1,
        fulfilment: "delivery",
        contact: "91234567",
        address: "Central",
        idempotencyKey: "idem-full",
      }),
    (err) => err.code === 409,
  );
});

test("P5: Defect #3 receipt_uploaded -> disputed -> cancelled releases reserved stock", () => {
  let stock = 4;
  const svc = createOrdersQrService({
    getProduct: () => ({ cents: 4000, qty: stock }),
    reserveStock: (_s, _p, q) => {
      stock -= q;
      return true;
    },
    releaseStock: (_s, _p, q) => {
      stock += q;
    },
  });

  const o1 = svc.createOrder(buyerA, { shopId: "shopA", productId: "p1", qty: 2 });
  assert.equal(stock, 2);
  svc.uploadReceipt(buyerA, o1.orderId, "receipt://shopA/r1.png");
  svc.updateOrderStatus(sellerA, o1.orderId, ORDER_STATUSES.DISPUTED);
  assert.equal(stock, 2);
  svc.updateOrderStatus(sellerA, o1.orderId, ORDER_STATUSES.CANCELLED);
  assert.equal(stock, 4); // Stock restored!
});

test("P5: per-shop cart store isolates carts by immutable shopId", () => {
  const cart = createPerShopCartStore();
  cart.addToCart("shopA", "p1", 2);
  cart.addToCart("shopB", "p9", 1);
  assert.equal(cart.getCart("shopA").totalQty, 2);
  assert.equal(cart.getCart("shopB").totalQty, 1);
  cart.updateCartQty("shopA", "p1", 0);
  assert.equal(cart.getCart("shopA").totalQty, 0);
  assert.equal(cart.getCart("shopB").totalQty, 1);
});

test("P6: separates merchandise vs delivery earnings & clean new-shop baseline", () => {
  // Clean new-shop baseline
  const emptyReport = getSellerReport(sellerA, "shopA", { orders: [], products: [] });
  assert.equal(emptyReport.confirmedOrders, 0);
  assert.equal(emptyReport.unitsSold, 0);
  assert.equal(emptyReport.merchandiseEarningsCents, 0);
  assert.equal(emptyReport.deliveryFeesCollectedCents, 0);
  assert.equal(emptyReport.totalSettledCents, 0);

  // Separate merchandise vs delivery accounting + RBAC
  const orders = [
    {
      orderId: "NGO-2001",
      shopId: "shopA",
      status: ORDER_STATUSES.SELLER_CONFIRMED,
      items: [
        { productId: "p1", qty: 2, unitCentsSnapshot: 8000 },
        { productId: "p2", qty: 1, unitCentsSnapshot: 5000 },
      ],
      merchandiseSubtotalCents: 21000,
      deliveryFeeCents: 3500,
    },
    {
      orderId: "NGO-2002",
      shopId: "shopA",
      status: ORDER_STATUSES.RECEIPT_UPLOADED,
      merchandiseSubtotalCents: 9900,
      deliveryFeeCents: 2000,
    },
  ];

  const report = getSellerReport(sellerA, "shopA", { orders, products: [] });
  assert.equal(report.confirmedOrders, 1);
  assert.equal(report.unitsSold, 3);
  assert.equal(report.merchandiseEarningsCents, 21000);
  assert.equal(report.deliveryFeesCollectedCents, 3500);
  assert.equal(report.totalSettledCents, 24500);
  assert.equal(report.earningsCents, 24500);

  assert.throws(() => getSellerReport(ngoAdmin, "shopA", { orders }), (err) => err.code === 403);
  assert.throws(() => getSellerReport(sellerB, "shopA", { orders }), (err) => err.code === 403);
});

test("P5: prevents duplicate onPaymentConfirmed & post-confirmation revert to receipt_uploaded", () => {
  let confirmEvents = 0;
  const svc = createOrdersQrService({
    getProduct: () => ({ cents: 5000, qty: 5 }),
    onPaymentConfirmed: () => {
      confirmEvents += 1;
    },
  });

  const o = svc.createOrder(buyerA, { shopId: "shopA", productId: "p1", qty: 1 });
  svc.uploadReceipt(buyerA, o.orderId, "receipt://r1");
  // Repeat receipt upload must fail with 409
  assert.throws(() => svc.uploadReceipt(buyerA, o.orderId, "receipt://r2"), (err) => err.code === 409);

  const confirmed = svc.confirmPayment(sellerA, o.orderId);
  assert.ok(confirmed.confirmedAt);
  assert.equal(confirmEvents, 1);

  // Post-confirmation dispute cannot revert to receipt_uploaded or re-emit confirmation
  svc.updateOrderStatus(sellerA, o.orderId, ORDER_STATUSES.DISPUTED);
  assert.throws(
    () => svc.updateOrderStatus(sellerA, o.orderId, ORDER_STATUSES.RECEIPT_UPLOADED),
    (err) => err.code === 409,
  );
  svc.confirmPayment(sellerA, o.orderId);
  assert.equal(confirmEvents, 1);
  // Compatibility alias listOrdersForShop works
  assert.equal(svc.listOrdersForShop(sellerA, "shopA").length, 1);
});

test("P5: exception-safe rollback, no phantom release without reserveStock, and authoritative delivery fee", () => {
  const stock = { p1: 3, p2: 3 };
  const svcThrow = createOrdersQrService({
    getProduct: (_s, id) => ({ cents: 2000, qty: stock[id] }),
    reserveStock: (_s, id, q) => {
      if (id === "p2") throw new Error("P3 transient failure");
      stock[id] -= q;
      return true;
    },
    releaseStock: (_s, id, q) => {
      stock[id] += q;
    },
  });
  assert.throws(
    () =>
      svcThrow.createOrder(buyerA, {
        shopId: "shopA",
        items: [
          { productId: "p1", qty: 2 },
          { productId: "p2", qty: 1 },
        ],
      }),
    /P3 transient failure/,
  );
  assert.equal(stock.p1, 3); // Rolled back despite thrown error

  let phantomReleases = 0;
  const svcNoReserve = createOrdersQrService({
    getProduct: (_s, id) => ({ cents: 2500, qty: id === "empty" ? 0 : 2 }),
    releaseStock: () => {
      phantomReleases += 1;
    },
    getDeliveryFee: () => 4000,
  });
  // Zero-stock order rejected even without reserveStock hook
  assert.throws(
    () => svcNoReserve.createOrder(buyerA, { shopId: "shopA", productId: "empty", qty: 1 }),
    (err) => err.code === 409,
  );
  // Authoritative delivery fee ignores client-supplied 0
  const o = svcNoReserve.createOrder(buyerA, {
    shopId: "shopA",
    productId: "p1",
    qty: 1,
    fulfilment: "delivery",
    contact: "91234567",
    address: "Central, HK",
    deliveryFeeCents: 0,
  });
  assert.equal(o.deliveryFeeCents, 4000);
  svcNoReserve.updateOrderStatus(sellerA, o.orderId, ORDER_STATUSES.CANCELLED);
  assert.equal(phantomReleases, 0); // No phantom release when reserveStock was never used
});

test("P5/P6: strict actor/tenant checks & P3 alert compatibility (stock/title/expired sellBy)", () => {
  const svc = createOrdersQrService({ getProduct: () => ({ cents: 1000, qty: 5 }) });
  assert.throws(() => svc.createOrder({ role: "customer", userId: "   " }, { shopId: "shopA", productId: "p1", qty: 1 }), (err) => err.code === 401);
  assert.throws(() => getSellerReport({ role: "seller", userId: "s1" }, undefined, {}), (err) => err.code === 403);

  const report = getSellerReport(sellerA, "shopA", {
    now: new Date("2026-12-31T00:00:00Z"),
    orders: [],
    products: [
      { id: "p1", shopId: "shopA", title: "Fresh Jam", stock: 1, sellBy: "2026-12-29" },
      { id: "p2", shopId: "shopA", name: "No Qty Metadata" },
    ],
  });
  assert.equal(report.lowStockAlerts.length, 1);
  assert.equal(report.lowStockAlerts[0].name, "Fresh Jam");
  assert.equal(report.lowStockAlerts[0].qty, 1);
  assert.equal(report.expiringSellByAlerts.length, 1);
  assert.equal(report.expiringSellByAlerts[0].expired, true);
});