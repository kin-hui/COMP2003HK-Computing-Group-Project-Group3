/**
 * P5 — Cart, Orders, Seller QR Receipt Privacy & Fulfilment Module
 * Owner: KaCFung (Member 3)
 *
 * Integration Tags: [P5 → P1/P3/P6/P7/AI]
 * AI-SCOPE: not agent-exposed (transactional order/receipt writes & private receipts)
 */

import { ROLES, ORDER_STATUSES } from "../../contracts/types-and-events.js";

function httpError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function assertActor(actor) {
  const userId = actor && typeof actor.userId === "string" ? actor.userId.trim() : "";
  const role = actor && typeof actor.role === "string" ? actor.role.trim() : "";
  if (!role || !userId) {
    throw httpError(401, "401 Unauthorized: authenticated actor with role and userId required");
  }
  const shopId = actor && typeof actor.shopId === "string" ? actor.shopId.trim() : "";
  return { role, userId, shopId };
}

function isNonNegInt(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

function isPosInt(n) {
  return Number.isSafeInteger(n) && n > 0;
}

function safeAdd(a, b, label) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw httpError(400, `400 Bad Request: integer overflow in ${label}`);
  }
  return sum;
}

function safeMul(a, b, label) {
  const prod = a * b;
  if (!Number.isSafeInteger(prod)) {
    throw httpError(400, `400 Bad Request: integer overflow in ${label}`);
  }
  return prod;
}

function cloneOrder(order) {
  return {
    orderId: order.orderId,
    shopId: order.shopId,
    buyerId: order.buyerId,
    productId: order.productId,
    qty: order.qty,
    unitCentsSnapshot: order.unitCentsSnapshot,
    items: order.items.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      qty: line.qty,
      unitCentsSnapshot: line.unitCentsSnapshot,
      lineTotalCents: line.lineTotalCents,
    })),
    fulfilment: order.fulfilment,
    contact: order.contact,
    address: order.address,
    merchandiseSubtotalCents: order.merchandiseSubtotalCents,
    deliveryFeeCents: order.deliveryFeeCents,
    totalCents: order.totalCents,
    status: order.status,
    receiptRef: order.receiptRef,
    confirmedAt: order.confirmedAt,
    createdAt: order.createdAt,
  };
}

/**
 * [P5 → P1/P3/P6/P7] Creates the per-shop orders, QR receipt privacy, and fulfilment service.
 * AI-SCOPE: not agent-exposed
 *
 * @param {object} [deps]
 * @param {(shopId: string, productId: string, variantId?: string|null) => ({ cents: number, effectiveCents?: number, qty: number } | null)} [deps.getProduct]
 * @param {(shopId: string, productId: string, qty: number, variantId?: string|null) => (boolean | { ok?: boolean, reserved?: boolean, unitCentsSnapshot?: number })} [deps.reserveStock]
 * @param {(shopId: string, productId: string, qty: number, variantId?: string|null) => void} [deps.releaseStock]
 * @param {(shopId: string) => number} [deps.getDeliveryFee] - Authoritative server-side delivery fee in integer cents
 * @param {(order: object) => void} [deps.onPaymentConfirmed]
 * @returns {object} Orders & QR service methods
 */
export function createOrdersQrService(deps = {}) {
  const { getProduct, reserveStock, releaseStock, getDeliveryFee, onPaymentConfirmed } = deps;
  const orders = new Map();
  const idempotencyIndex = new Map();
  const emittedConfirmations = new Set();
  let nextSeq = 1001;

  const ALLOWED_TRANSITIONS = {
    [ORDER_STATUSES.UNPAID]: new Set([ORDER_STATUSES.CANCELLED]),
    [ORDER_STATUSES.RECEIPT_UPLOADED]: new Set([ORDER_STATUSES.DISPUTED, ORDER_STATUSES.CANCELLED]),
    [ORDER_STATUSES.DISPUTED]: new Set([ORDER_STATUSES.RECEIPT_UPLOADED, ORDER_STATUSES.CANCELLED]),
    [ORDER_STATUSES.SELLER_CONFIRMED]: new Set([
      ORDER_STATUSES.READY_OR_DELIVERING,
      ORDER_STATUSES.COMPLETED,
      ORDER_STATUSES.DISPUTED,
    ]),
    [ORDER_STATUSES.READY_OR_DELIVERING]: new Set([ORDER_STATUSES.COMPLETED, ORDER_STATUSES.DISPUTED]),
    [ORDER_STATUSES.COMPLETED]: new Set(),
    [ORDER_STATUSES.CANCELLED]: new Set(),
  };

  /**
   * [P5 → P3/P1/P7] Create a single-item or multi-item order for one immutable shopId.
   * AI-SCOPE: not agent-exposed
   *
   * Errors: 400 (invalid payload / missing delivery contact or address), 401 (unauthenticated),
   *         403 (non-customer), 404 (product not found), 409 (insufficient stock / idempotency conflict).
   */
  function createOrder(actor, payload = {}) {
    const auth = assertActor(actor);
    if (auth.role !== ROLES.CUSTOMER) {
      throw httpError(403, "403 Forbidden: only customers can create orders");
    }

    const shopId = typeof payload.shopId === "string" ? payload.shopId.trim() : "";
    if (!shopId) {
      throw httpError(400, "400 Bad Request: shopId is required");
    }

    const fulfilment = payload.fulfilment || "pickup";
    if (fulfilment !== "pickup" && fulfilment !== "delivery") {
      throw httpError(400, "400 Bad Request: fulfilment must be 'pickup' or 'delivery'");
    }

    const contact = typeof (payload.contact ?? payload.buyerContact) === "string"
      ? (payload.contact ?? payload.buyerContact).trim()
      : "";
    const address = typeof (payload.address ?? payload.deliveryAddress) === "string"
      ? (payload.address ?? payload.deliveryAddress).trim()
      : "";

    if (fulfilment === "delivery" && (!contact || !address)) {
      throw httpError(400, "400 Bad Request: delivery requires buyer contact and address");
    }

    // Free Neighbourhood Pickup NEVER charges delivery fee.
    // When authoritative getDeliveryFee(shopId) is provided, ignore buyer-supplied fee.
    let deliveryFeeCents = 0;
    if (fulfilment === "delivery") {
      const rawFee = typeof getDeliveryFee === "function" ? getDeliveryFee(shopId) : (payload.deliveryFeeCents ?? 0);
      if (!isNonNegInt(rawFee)) {
        throw httpError(400, "400 Bad Request: deliveryFeeCents must be a safe non-negative integer");
      }
      deliveryFeeCents = rawFee;
    }

    // Normalize single-item or multi-item payload
    const rawItems = Array.isArray(payload.items)
      ? payload.items
      : [{ productId: payload.productId, variantId: payload.variantId ?? null, qty: payload.qty }];

    if (rawItems.length === 0) {
      throw httpError(400, "400 Bad Request: at least one order item is required");
    }

    const normalizedItems = rawItems.map((line) => {
      const productId = typeof line?.productId === "string" ? line.productId.trim() : "";
      const variantId = line?.variantId == null || line.variantId === "" ? null : String(line.variantId);
      const qty = line?.qty;
      if (!productId || !isPosInt(qty)) {
        throw httpError(400, "400 Bad Request: each item requires productId and positive integer qty");
      }
      return { productId, variantId, qty };
    });

    // Defect #2 Fix: bind idempotencyKey to full normalized payload (items + fulfilment + contact/address + fee)
    const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";
    const scopedIdemKey = idempotencyKey ? `${shopId}::${auth.userId}::${idempotencyKey}` : "";
    const fingerprint = JSON.stringify({
      shopId,
      buyerId: auth.userId,
      fulfilment,
      contact,
      address,
      deliveryFeeCents,
      items: normalizedItems,
    });

    if (scopedIdemKey && idempotencyIndex.has(scopedIdemKey)) {
      const existing = idempotencyIndex.get(scopedIdemKey);
      if (existing.fingerprint !== fingerprint) {
        throw httpError(409, "409 Conflict: idempotencyKey reused with different order payload");
      }
      return cloneOrder(orders.get(existing.orderId));
    }

    // Atomic P3 stock reservation + Defect #1 Fix (use discounted unitCentsSnapshot returned by reserveStock)
    const hasReserveHook = typeof reserveStock === "function";
    const reservedLines = [];
    const orderItems = [];
    const requestedByKey = new Map();

    const rollbackReserved = () => {
      if (!hasReserveHook || typeof releaseStock !== "function") return;
      for (const line of reservedLines) {
        if (line.released) continue;
        line.released = true;
        releaseStock(shopId, line.productId, line.qty, line.variantId);
      }
    };

    try {
      for (const line of normalizedItems) {
        const product = typeof getProduct === "function" ? getProduct(shopId, line.productId, line.variantId) : null;
        if (typeof getProduct === "function" && !product) {
          throw httpError(404, `404 Not Found: product ${line.productId} not found in shop ${shopId}`);
        }

        let reserveResult = true;
        if (hasReserveHook) {
          reserveResult = reserveStock(shopId, line.productId, line.qty, line.variantId);
          const reserveSucceeded =
            typeof reserveResult === "object" && reserveResult !== null
              ? reserveResult.ok !== false && reserveResult.reserved !== false
              : Boolean(reserveResult);

          if (!reserveSucceeded) {
            throw httpError(409, `409 Insufficient stock for product ${line.productId}`);
          }
          reservedLines.push({ ...line, released: false });
        } else if (product) {
          const availableQty = isNonNegInt(product.qty)
            ? product.qty
            : isNonNegInt(product.stock)
              ? product.stock
              : null;
          if (availableQty !== null) {
            const skuKey = `${line.productId}::${line.variantId ?? ""}`;
            const cumulative = safeAdd(requestedByKey.get(skuKey) ?? 0, line.qty, "requested qty");
            if (availableQty < cumulative) {
              throw httpError(409, `409 Insufficient stock for product ${line.productId}`);
            }
            requestedByKey.set(skuKey, cumulative);
          }
        }

        const snapshotFromReserve =
          typeof reserveResult === "object" && reserveResult !== null && isNonNegInt(reserveResult.unitCentsSnapshot)
            ? reserveResult.unitCentsSnapshot
            : null;
        const fallbackCents =
          product && isNonNegInt(product.effectiveCents)
            ? product.effectiveCents
            : product && isNonNegInt(product.cents)
              ? product.cents
              : null;

        const unitCentsSnapshot = snapshotFromReserve ?? fallbackCents;
        if (!isNonNegInt(unitCentsSnapshot)) {
          throw httpError(400, `400 Bad Request: unable to resolve safe integer unitCentsSnapshot for ${line.productId}`);
        }

        const lineTotalCents = safeMul(unitCentsSnapshot, line.qty, "lineTotalCents");
        orderItems.push({
          productId: line.productId,
          variantId: line.variantId,
          qty: line.qty,
          unitCentsSnapshot,
          lineTotalCents,
        });
      }

      // Defect #4 Fix: explicit safe-integer fee breakdown
      const merchandiseSubtotalCents = orderItems.reduce(
        (sum, l) => safeAdd(sum, l.lineTotalCents, "merchandiseSubtotalCents"),
        0
      );
      const totalCents = safeAdd(merchandiseSubtotalCents, deliveryFeeCents, "totalCents");
      const totalQty = orderItems.reduce((sum, l) => safeAdd(sum, l.qty, "totalQty"), 0);

      const orderId = `NGO-${nextSeq++}`;
      const order = {
        orderId,
        shopId,
        buyerId: auth.userId,
        productId: orderItems[0].productId,
        qty: totalQty,
        unitCentsSnapshot: orderItems[0].unitCentsSnapshot,
        items: orderItems,
        fulfilment,
        contact,
        address,
        merchandiseSubtotalCents,
        deliveryFeeCents,
        totalCents,
        status: ORDER_STATUSES.UNPAID,
        receiptRef: null,
        confirmedAt: null,
        reservedLines,
        stockReserved: hasReserveHook && reservedLines.length > 0,
        createdAt: new Date().toISOString(),
      };

      orders.set(orderId, order);
      if (scopedIdemKey) {
        idempotencyIndex.set(scopedIdemKey, { orderId, fingerprint });
      }

      return cloneOrder(order);
    } catch (err) {
      rollbackReserved();
      throw err;
    }
  }

  /**
   * [P5 → P7] Buyer uploads a private payment receipt reference (claim only; HK$0 earnings).
   * AI-SCOPE: not agent-exposed
   *
   * Errors: 400 (empty receiptRef), 401, 403 (non-uploading buyer / seller / NGO), 404, 409 (invalid state).
   */
  function uploadReceipt(actor, orderId, receiptRef) {
    const auth = assertActor(actor);
    const order = orders.get(orderId);
    if (!order) throw httpError(404, "404 Not Found: order does not exist");
    if (auth.role !== ROLES.CUSTOMER || auth.userId !== order.buyerId) {
      throw httpError(403, "403 Forbidden: only the uploading buyer can attach a receipt");
    }
    const cleanRef = typeof receiptRef === "string" ? receiptRef.trim() : "";
    if (!cleanRef) throw httpError(400, "400 Bad Request: receiptRef is required");
    if (order.status !== ORDER_STATUSES.UNPAID) {
      throw httpError(409, `409 Conflict: cannot upload receipt in status ${order.status}`);
    }

    order.receiptRef = cleanRef;
    order.status = ORDER_STATUSES.RECEIPT_UPLOADED;
    return cloneOrder(order);
  }

  /**
   * [P5] Strict private receipt reader (uploading buyer or owning seller ONLY; NGO Admin & other sellers -> 403).
   * AI-SCOPE: not agent-exposed
   *
   * Errors: 401, 403, 404.
   */
  function readReceipt(actor, orderId) {
    const auth = assertActor(actor);
    const order = orders.get(orderId);
    if (!order) throw httpError(404, "404 Not Found: order does not exist");

    const isBuyer = auth.role === ROLES.CUSTOMER && auth.userId === order.buyerId;
    const isOwningSeller = auth.role === ROLES.SELLER && auth.shopId !== "" && auth.shopId === order.shopId;
    if (!isBuyer && !isOwningSeller) {
      throw httpError(403, "403 Forbidden: private receipt access denied");
    }

    return {
      orderId: order.orderId,
      shopId: order.shopId,
      receiptRef: order.receiptRef,
      status: order.status,
    };
  }

  /**
   * [P5 → P6/P7] Owning seller confirms payment (idempotent; emits onPaymentConfirmed once).
   * AI-SCOPE: not agent-exposed
   *
   * Errors: 401, 403, 404, 409.
   */
  function confirmPayment(actor, orderId) {
    const auth = assertActor(actor);
    const order = orders.get(orderId);
    if (!order) throw httpError(404, "404 Not Found: order does not exist");
    if (auth.role !== ROLES.SELLER || !auth.shopId || auth.shopId !== order.shopId) {
      throw httpError(403, "403 Forbidden: only the owning seller can confirm payment");
    }

    if (
      order.confirmedAt !== null ||
      order.status === ORDER_STATUSES.SELLER_CONFIRMED ||
      order.status === ORDER_STATUSES.READY_OR_DELIVERING ||
      order.status === ORDER_STATUSES.COMPLETED
    ) {
      return cloneOrder(order); // Idempotent no-op
    }

    if (order.status !== ORDER_STATUSES.RECEIPT_UPLOADED) {
      throw httpError(409, `409 Conflict: cannot confirm payment from status ${order.status}`);
    }

    order.status = ORDER_STATUSES.SELLER_CONFIRMED;
    order.confirmedAt = new Date().toISOString();
    order.stockReserved = false; // Stock is now committed to a confirmed sale

    if (!emittedConfirmations.has(orderId)) {
      emittedConfirmations.add(orderId);
      if (typeof onPaymentConfirmed === "function") {
        onPaymentConfirmed(cloneOrder(order));
      }
    }

    return cloneOrder(order);
  }

  /**
   * [P5 → P3/P7] Owning seller transitions order status.
   * Defect #3 Fix: explicitly releases reserved stock on cancellation before confirmation
   * (including unpaid -> cancelled, receipt_uploaded -> cancelled, and receipt_uploaded -> disputed -> cancelled).
   * AI-SCOPE: not agent-exposed
   *
   * Errors: 401, 403, 404, 409.
   */
  function updateOrderStatus(actor, orderId, nextStatus) {
    const auth = assertActor(actor);
    const order = orders.get(orderId);
    if (!order) throw httpError(404, "404 Not Found: order does not exist");
    if (auth.role !== ROLES.SELLER || !auth.shopId || auth.shopId !== order.shopId) {
      throw httpError(403, "403 Forbidden: only the owning seller can update order status");
    }

    const allowed = ALLOWED_TRANSITIONS[order.status];
    if (!allowed || !allowed.has(nextStatus)) {
      throw httpError(409, `409 Conflict: invalid status transition ${order.status} -> ${nextStatus}`);
    }

    // Post-confirmation disputes cannot revert to unconfirmed receipt_uploaded
    if (order.confirmedAt !== null && nextStatus === ORDER_STATUSES.RECEIPT_UPLOADED) {
      throw httpError(409, "409 Conflict: confirmed order cannot revert to receipt_uploaded");
    }

    if (nextStatus === ORDER_STATUSES.CANCELLED && order.stockReserved) {
      if (typeof releaseStock === "function") {
        for (const line of order.reservedLines) {
          if (line.released) continue;
          releaseStock(order.shopId, line.productId, line.qty, line.variantId);
          line.released = true;
        }
      }
      order.stockReserved = false;
    }

    order.status = nextStatus;
    return cloneOrder(order);
  }

  /**
   * [P5 → P6] Owning seller reads their own shop's orders (NGO Admin & other sellers -> 403).
   * AI-SCOPE: seller-scoped-read
   *
   * Errors: 401, 403.
   */
  function listShopOrders(actor, shopId) {
    const auth = assertActor(actor);
    const targetShopId = typeof shopId === "string" ? shopId.trim() : "";
    if (!targetShopId || auth.role !== ROLES.SELLER || !auth.shopId || auth.shopId !== targetShopId) {
      throw httpError(403, "403 Forbidden: seller-only shop order list");
    }
    const result = [];
    for (const order of orders.values()) {
      if (order.shopId === targetShopId) result.push(cloneOrder(order));
    }
    return result;
  }

  return {
    createOrder,
    uploadReceipt,
    readReceipt,
    confirmPayment,
    updateOrderStatus,
    listShopOrders,
    listOrdersForShop: listShopOrders,
  };
}

/**
 * [P5 → P4/UI] Pure per-shop shopping cart store keyed by immutable shopId.
 * AI-SCOPE: not agent-exposed
 *
 * @returns {object} Cart store with addToCart, updateCartQty, removeFromCart, getCart, clearCart
 */
export function createPerShopCartStore() {
  const carts = new Map();

  function getOrCreate(shopId) {
    if (!shopId || typeof shopId !== "string") {
      throw httpError(400, "400 Bad Request: shopId is required");
    }
    if (!carts.has(shopId)) carts.set(shopId, new Map());
    return carts.get(shopId);
  }

  function lineKey(productId, variantId = null) {
    return `${productId}::${variantId ?? ""}`;
  }

  function addToCart(shopId, productId, qty = 1, variantId = null) {
    if (!productId || !isPosInt(qty)) {
      throw httpError(400, "400 Bad Request: productId and positive integer qty required");
    }
    const shopCart = getOrCreate(shopId);
    const key = lineKey(productId, variantId);
    const prev = shopCart.get(key);
    shopCart.set(key, {
      productId,
      variantId: variantId ?? null,
      qty: (prev ? prev.qty : 0) + qty,
    });
    return getCart(shopId);
  }

  function updateCartQty(shopId, productId, qty, variantId = null) {
    const shopCart = getOrCreate(shopId);
    const key = lineKey(productId, variantId);
    if (!Number.isInteger(qty) || qty <= 0) {
      shopCart.delete(key);
    } else {
      shopCart.set(key, { productId, variantId: variantId ?? null, qty });
    }
    return getCart(shopId);
  }

  function removeFromCart(shopId, productId, variantId = null) {
    const shopCart = getOrCreate(shopId);
    shopCart.delete(lineKey(productId, variantId));
    return getCart(shopId);
  }

  function getCart(shopId) {
    const shopCart = carts.get(shopId);
    const items = shopCart ? [...shopCart.values()].map((i) => ({ ...i })) : [];
    const totalQty = items.reduce((sum, i) => sum + i.qty, 0);
    return { shopId, items, totalQty };
  }

  function clearCart(shopId) {
    carts.delete(shopId);
    return { shopId, items: [], totalQty: 0 };
  }

  return { addToCart, updateCartQty, removeFromCart, getCart, clearCart };
}