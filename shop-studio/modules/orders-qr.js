/**
 * P5 — Cart, Orders, Seller QR & Fulfilment
 * Owner: KaCFung (Member 3)
 *
 * AI Transparency Note (COMP2003HK Partnered Work):
 * Module structure and contract alignment drafted with Generative AI assistance
 * based on modules/p5-orders-qr/README.md and contracts/types-and-events.js,
 * reviewed and verified by KaCFung.
 */

import { ROLES, ORDER_STATUSES } from "../../contracts/types-and-events.js";

function clone(obj) {
  return obj == null ? obj : structuredClone(obj);
}

function requireActorId(actor) {
  const id = actor && typeof actor.userId === "string" ? actor.userId.trim() : "";
  if (!id) {
    throw Object.assign(new Error("Missing actor userId or guest sessionId"), { code: 401 });
  }
  return id;
}

/**
 * Create a P5 Orders & QR service instance.
 * Connects to P3 stock hooks (`getProduct`, `reserveStock`, `releaseStock`)
 * and optional P6/P7 event listener (`onPaymentConfirmed`).
 */
export function createOrdersQrService({
  getProduct,
  reserveStock,
  releaseStock,
  onPaymentConfirmed,
} = {}) {
  const orders = new Map(); // orderId -> order
  const idempotencyKeys = new Map(); // `${actorId}:${shopId}:${key}` -> { orderId, productId, qty }
  const emittedConfirmations = new Set(); // orderId -> ensures no duplicate P6/P7 events

  /**
   * Create a per-shop order with server-side price snapshot and idempotency.
   * Free Neighbourhood Pickup vs Seller Delivery (contact + address required for delivery).
   */
  function createOrder(
    actor,
    {
      shopId,
      productId,
      qty,
      fulfilment = "pickup",
      deliveryFeeCents = 0,
      contact = "",
      address = "",
      idempotencyKey = "",
    } = {}
  ) {
    const actorId = requireActorId(actor);
    if (actor.role !== ROLES.CUSTOMER) {
      throw Object.assign(new Error("403 Forbidden: customer only"), { code: 403 });
    }

    if (!shopId || !productId) {
      throw Object.assign(new Error("Missing shopId or productId"), { code: 400 });
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      throw Object.assign(new Error("Invalid qty"), { code: 400 });
    }
    if (fulfilment !== "pickup" && fulfilment !== "delivery") {
      throw Object.assign(new Error("Invalid fulfilment method"), { code: 400 });
    }
    if (fulfilment === "delivery" && (!String(contact).trim() || !String(address).trim())) {
      throw Object.assign(new Error("Contact and address are required for seller delivery"), {
        code: 400,
      });
    }

    // Idempotency check (scoped by actorId + shopId + key)
    const idemKey = idempotencyKey ? `${actorId}:${shopId}:${idempotencyKey}` : "";
    if (idemKey && idempotencyKeys.has(idemKey)) {
      const prev = idempotencyKeys.get(idemKey);
      if (prev.productId !== productId || prev.qty !== qty) {
        throw Object.assign(new Error("Idempotency key reused with different request"), {
          code: 409,
        });
      }
      return clone(orders.get(prev.orderId));
    }

    // Authoritative price & stock check via P3
    const product = typeof getProduct === "function" ? getProduct(shopId, productId) : null;
    if (!product) {
      throw Object.assign(new Error("Product not found"), { code: 404 });
    }
    if (!Number.isInteger(product.cents) || product.cents < 0) {
      throw Object.assign(new Error("Invalid authoritative product price"), { code: 500 });
    }

    if (typeof reserveStock === "function") {
      const reserved = reserveStock(shopId, productId, qty);
      if (reserved === false) {
        throw Object.assign(new Error("409 Insufficient stock"), { code: 409 });
      }
    } else if (typeof product.qty === "number" && product.qty < qty) {
      throw Object.assign(new Error("409 Insufficient stock"), { code: 409 });
    }

    const safeDeliveryFee =
      fulfilment === "delivery" && Number.isInteger(deliveryFeeCents) && deliveryFeeCents > 0
        ? deliveryFeeCents
        : 0;

    const orderId = `NGO-${1000 + orders.size + 1}`;
    const order = {
      orderId,
      shopId,
      buyerId: actorId,
      productId,
      qty,
      unitCentsSnapshot: product.cents,
      deliveryFeeCents: safeDeliveryFee,
      totalCents: product.cents * qty + safeDeliveryFee,
      fulfilment,
      contact: fulfilment === "delivery" ? String(contact).trim() : "",
      address: fulfilment === "delivery" ? String(address).trim() : "",
      status: ORDER_STATUSES.UNPAID,
      receiptRef: null,
      confirmedAt: null,
      createdAt: new Date().toISOString(),
    };

    orders.set(orderId, order);
    if (idemKey) {
      idempotencyKeys.set(idemKey, { orderId, productId, qty });
    }
    return clone(order);
  }

  /**
   * Buyer uploads private receipt screenshot reference (PayMe / Personal FPS / AlipayHK).
   * Moves unpaid -> receipt_uploaded (a claim, NOT confirmed earnings).
   */
  function uploadReceipt(actor, orderId, receiptRef) {
    const actorId = requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) {
      throw Object.assign(new Error("Order not found"), { code: 404 });
    }
    if (order.buyerId !== actorId) {
      throw Object.assign(new Error("403 Forbidden: buyer only"), { code: 403 });
    }
    if (order.status !== ORDER_STATUSES.UNPAID) {
      throw Object.assign(new Error("Receipt already uploaded or order closed"), { code: 409 });
    }
    if (!receiptRef || typeof receiptRef !== "string") {
      throw Object.assign(new Error("Invalid receiptRef"), { code: 400 });
    }

    order.receiptRef = receiptRef;
    order.status = ORDER_STATUSES.RECEIPT_UPLOADED;
    return clone(order);
  }

  /**
   * Strict receipt privacy: ONLY uploading buyer or owning seller.
   * Other sellers and NGO Admin MUST receive 403 Forbidden.
   */
  function readReceipt(actor, orderId) {
    const actorId = requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) {
      throw Object.assign(new Error("Order not found"), { code: 404 });
    }
    const isOwnerSeller = actor.role === ROLES.SELLER && actor.shopId === order.shopId;
    const isBuyer = actor.role === ROLES.CUSTOMER && actorId === order.buyerId;
    if (!isOwnerSeller && !isBuyer) {
      throw Object.assign(new Error("403 Forbidden: private receipt"), { code: 403 });
    }
    return {
      orderId: order.orderId,
      shopId: order.shopId,
      receiptRef: order.receiptRef,
      status: order.status,
    };
  }

  /**
   * Owning seller confirms payment: receipt_uploaded -> seller_confirmed.
   * Idempotent: retrying on an already-confirmed order is a safe no-op.
   */
  function confirmPayment(actor, orderId) {
    requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) {
      throw Object.assign(new Error("Order not found"), { code: 404 });
    }
    if (actor.role !== ROLES.SELLER || actor.shopId !== order.shopId) {
      throw Object.assign(new Error("403 Forbidden: seller of this shop only"), { code: 403 });
    }
    if (order.status === ORDER_STATUSES.SELLER_CONFIRMED) {
      return clone(order);
    }
    if (order.status !== ORDER_STATUSES.RECEIPT_UPLOADED) {
      throw Object.assign(new Error("Order has no uploaded receipt"), { code: 409 });
    }

    order.status = ORDER_STATUSES.SELLER_CONFIRMED;
    order.confirmedAt = new Date().toISOString();

    if (!emittedConfirmations.has(orderId)) {
      emittedConfirmations.add(orderId);
      if (typeof onPaymentConfirmed === "function") {
        onPaymentConfirmed(clone(order));
      }
    }
    return clone(order);
  }

  /**
   * Owning seller updates fulfilment status (ready_or_delivering, completed, disputed, cancelled).
   * Releases reserved stock if cancelled before confirmation.
   */
  function updateOrderStatus(actor, orderId, nextStatus) {
    requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) {
      throw Object.assign(new Error("Order not found"), { code: 404 });
    }
    if (actor.role !== ROLES.SELLER || actor.shopId !== order.shopId) {
      throw Object.assign(new Error("403 Forbidden: seller of this shop only"), { code: 403 });
    }

    const allowed = new Set([
      ORDER_STATUSES.READY_OR_DELIVERING,
      ORDER_STATUSES.COMPLETED,
      ORDER_STATUSES.DISPUTED,
      ORDER_STATUSES.CANCELLED,
    ]);
    if (!allowed.has(nextStatus)) {
      throw Object.assign(new Error("Invalid status transition"), { code: 400 });
    }

    // Strict state machine: unconfirmed orders cannot jump to ready_or_delivering/completed
    // (which would bypass confirmPayment and inflate P6 earnings), and terminal states cannot change.
    const validNextByStatus = {
      [ORDER_STATUSES.UNPAID]: new Set([ORDER_STATUSES.CANCELLED]),
      [ORDER_STATUSES.RECEIPT_UPLOADED]: new Set([ORDER_STATUSES.DISPUTED, ORDER_STATUSES.CANCELLED]),
      [ORDER_STATUSES.SELLER_CONFIRMED]: new Set([
        ORDER_STATUSES.READY_OR_DELIVERING,
        ORDER_STATUSES.COMPLETED,
        ORDER_STATUSES.DISPUTED,
      ]),
      [ORDER_STATUSES.READY_OR_DELIVERING]: new Set([ORDER_STATUSES.COMPLETED, ORDER_STATUSES.DISPUTED]),
      [ORDER_STATUSES.DISPUTED]: new Set([ORDER_STATUSES.CANCELLED]),
      [ORDER_STATUSES.COMPLETED]: new Set(),
      [ORDER_STATUSES.CANCELLED]: new Set(),
    };
    const validNext = validNextByStatus[order.status] || new Set();
    if (!validNext.has(nextStatus)) {
      throw Object.assign(new Error(`Invalid transition from ${order.status} to ${nextStatus}`), {
        code: 409,
      });
    }

    const wasUnconfirmed =
      order.status === ORDER_STATUSES.UNPAID || order.status === ORDER_STATUSES.RECEIPT_UPLOADED;
    order.status = nextStatus;

    if (nextStatus === ORDER_STATUSES.CANCELLED && wasUnconfirmed && typeof releaseStock === "function") {
      releaseStock(order.shopId, order.productId, order.qty);
    }
    return clone(order);
  }

  return {
    createOrder,
    uploadReceipt,
    readReceipt,
    confirmPayment,
    updateOrderStatus,
    listOrdersForShop: (actor, shopId) => {
      requireActorId(actor);
      if (actor.role !== ROLES.SELLER || actor.shopId !== shopId) {
        throw Object.assign(new Error("403 Forbidden: seller of this shop only"), { code: 403 });
      }
      return [...orders.values()].filter((o) => o.shopId === shopId).map(clone);
    },
  };
}