/**
 * Shared Integration Contract — COMP2003HK (2003 NGO Neighbourhood Shop Platform)
 *
 * SINGLE SOURCE OF TRUTH for cross-module IDs, roles, order states, frame/theme enums,
 * and an executable in-memory 2-shop adapter used by `node shop-studio/check.mjs`.
 *
 * RULE: Only the Repo Lead (Kenson) modifies this file after team agreement.
 */

export const ROLES = Object.freeze({
  CUSTOMER: "customer",
  SELLER: "seller",
  NGO_ADMIN: "ngo_admin",
});

export const THEME_SKINS = Object.freeze([
  "muji",
  "nature",
  "mono",
  "holiday",
  "water",
  "cartoon",
  "pet",
  "sage",
  "terracotta",
  "cobalt",
  "lavender",
  "sand",
  "rose",
  "slate",
  "matcha",
  "amber",
  "midnight",
]);

export const FRAME_IDS = Object.freeze([
  "split-left",
  "split-right",
  "editorial-banner",
  "editorial-story",
  "rail-shelf",
  "catalog-first",
  "hero-centered",
  "asymmetric-bento",
  "list-story",
  "compact-rows",
  "gallery-masonry",
  "story-sidebar",
  "poster-split",
  "strip-minimal",
  "market-board",
  "duo-feature",
]);

export const ORDER_STATUSES = Object.freeze({
  UNPAID: "unpaid",
  RECEIPT_UPLOADED: "receipt_uploaded",
  SELLER_CONFIRMED: "seller_confirmed",
  READY_OR_DELIVERING: "ready_or_delivering",
  COMPLETED: "completed",
  DISPUTED: "disputed",
  CANCELLED: "cancelled",
});

function clone(obj) {
  return obj == null ? obj : structuredClone(obj);
}

function requireActorId(actor) {
  const id = actor && typeof actor.userId === "string" ? actor.userId.trim() : "";
  if (!id) throw Object.assign(new Error("Missing actor userId or guest sessionId"), { code: 401 });
  return id;
}

/**
 * Minimal in-memory reference store enforcing the core cross-piece invariants:
 * - Immutable `shopId` (renaming `slug` never orphans orders; removing a shop makes its old slug 404).
 * - Atomic stock reservation on order creation with shop-scoped idempotency key.
 * - Distinct buyer/guest session identity required (never collapses missing userId to a shared "guest").
 * - Strict RBAC: only the owning seller (or uploading buyer) reads receipts; only the owning seller confirms.
 * - NGO Admin sees moderation reports only — NEVER private receipts, orders, buyer lists, or seller sales.
 * - All returned records are detached clones so external mutations cannot corrupt store state.
 */
export function createContractStore(seedShops = []) {
  const shops = new Map();
  const slugIndex = new Map();
  const products = new Map(); // key: `${shopId}:${productId}`
  const orders = new Map(); // key: orderId
  const idempotencyKeys = new Map(); // key: `${actorId}:${shopId}:${key}` -> { orderId, productId, qty }
  const notifications = [];
  const sentNotifKeys = new Set();
  const abuseReports = [];

  for (const s of seedShops) {
    shops.set(s.shopId, { ...clone(s), active: true });
    slugIndex.set(s.slug, s.shopId);
    for (const p of s.products || []) {
      products.set(`${s.shopId}:${p.productId}`, { ...clone(p), shopId: s.shopId });
    }
  }

  function resolveSlug(slug) {
    if (typeof slug !== "string" || !slug) return null;
    const shopId = slugIndex.get(slug);
    if (!shopId) return null;
    const shop = shops.get(shopId);
    return shop && shop.active ? clone(shop) : null;
  }

  function renameShopSlug(actor, shopId, newSlug) {
    if (actor.role !== ROLES.NGO_ADMIN && !(actor.role === ROLES.SELLER && actor.shopId === shopId)) {
      throw Object.assign(new Error("Forbidden"), { code: 403 });
    }
    const shop = shops.get(shopId);
    if (!shop || !shop.active) throw Object.assign(new Error("Not Found"), { code: 404 });
    if (slugIndex.has(newSlug) && slugIndex.get(newSlug) !== shopId) {
      throw Object.assign(new Error("Slug already taken"), { code: 409 });
    }
    slugIndex.delete(shop.slug);
    shop.slug = newSlug;
    slugIndex.set(newSlug, shopId);
    return { shopId, slug: newSlug };
  }

  function removeShop(actor, shopId) {
    if (actor.role !== ROLES.NGO_ADMIN) throw Object.assign(new Error("Forbidden"), { code: 403 });
    const shop = shops.get(shopId);
    if (!shop) throw Object.assign(new Error("Not Found"), { code: 404 });
    shop.active = false;
    slugIndex.delete(shop.slug);
    return { shopId, active: false };
  }

  function createOrder(actor, { shopId, productId, qty, fulfilment, idempotencyKey }) {
    const actorId = requireActorId(actor);
    if (!Number.isInteger(qty) || qty <= 0) throw Object.assign(new Error("Invalid qty"), { code: 400 });
    const idemKey = idempotencyKey ? `${actorId}:${shopId}:${idempotencyKey}` : "";
    if (idemKey && idempotencyKeys.has(idemKey)) {
      const prev = idempotencyKeys.get(idemKey);
      if (prev.productId !== productId || prev.qty !== qty) {
        throw Object.assign(new Error("Idempotency key reused with different request"), { code: 409 });
      }
      return clone(orders.get(prev.orderId));
    }
    const shop = shops.get(shopId);
    if (!shop || !shop.active) throw Object.assign(new Error("Shop not found"), { code: 404 });
    const prod = products.get(`${shopId}:${productId}`);
    if (!prod) throw Object.assign(new Error("Product not found"), { code: 404 });
    if (prod.qty < qty) throw Object.assign(new Error("Insufficient stock"), { code: 409 });

    prod.qty -= qty;
    const orderId = `NGO-${1000 + orders.size + 1}`;
    const order = {
      orderId,
      shopId,
      buyerId: actorId,
      productId,
      qty,
      unitCentsSnapshot: prod.cents,
      totalCents: prod.cents * qty,
      fulfilment,
      status: ORDER_STATUSES.UNPAID,
      receiptRef: null,
      confirmedAt: null,
    };
    orders.set(orderId, order);
    if (idemKey) idempotencyKeys.set(idemKey, { orderId, productId, qty });
    return clone(order);
  }

  function uploadReceipt(actor, orderId, receiptRef) {
    const actorId = requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) throw Object.assign(new Error("Not Found"), { code: 404 });
    if (order.buyerId !== actorId) {
      throw Object.assign(new Error("Forbidden"), { code: 403 });
    }
    if (order.status !== ORDER_STATUSES.UNPAID) {
      throw Object.assign(new Error("Receipt already uploaded or order closed"), { code: 409 });
    }
    order.receiptRef = receiptRef;
    order.status = ORDER_STATUSES.RECEIPT_UPLOADED;
    return clone(order);
  }

  function readReceipt(actor, orderId) {
    const actorId = requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) throw Object.assign(new Error("Not Found"), { code: 404 });
    const isOwnerSeller = actor.role === ROLES.SELLER && actor.shopId === order.shopId;
    const isBuyer = actor.role === ROLES.CUSTOMER && actorId === order.buyerId;
    if (!isOwnerSeller && !isBuyer) {
      throw Object.assign(new Error("Forbidden: private receipt"), { code: 403 });
    }
    return { orderId: order.orderId, receiptRef: order.receiptRef, status: order.status };
  }

  function confirmPayment(actor, orderId) {
    requireActorId(actor);
    const order = orders.get(orderId);
    if (!order) throw Object.assign(new Error("Not Found"), { code: 404 });
    if (actor.role !== ROLES.SELLER || actor.shopId !== order.shopId) {
      throw Object.assign(new Error("Forbidden: seller of this shop only"), { code: 403 });
    }
    if (order.status === ORDER_STATUSES.SELLER_CONFIRMED) {
      return clone(order);
    }
    if (order.status !== ORDER_STATUSES.RECEIPT_UPLOADED) {
      throw Object.assign(new Error("Order has no uploaded receipt"), { code: 409 });
    }
    order.status = ORDER_STATUSES.SELLER_CONFIRMED;
    order.confirmedAt = new Date().toISOString();
    const notifKey = `${orderId}:${ORDER_STATUSES.SELLER_CONFIRMED}:email`;
    if (!sentNotifKeys.has(notifKey)) {
      sentNotifKeys.add(notifKey);
      notifications.push({ key: notifKey, orderId, transition: ORDER_STATUSES.SELLER_CONFIRMED, channel: "email" });
    }
    return clone(order);
  }

  function getSellerReport(actor, shopId) {
    requireActorId(actor);
    if (actor.role !== ROLES.SELLER || actor.shopId !== shopId) {
      throw Object.assign(new Error("Forbidden: seller-only report"), { code: 403 });
    }
    let confirmedOrders = 0;
    let unitsSold = 0;
    let earningsCents = 0;
    for (const order of orders.values()) {
      if (order.shopId !== shopId) continue;
      if (
        order.status === ORDER_STATUSES.SELLER_CONFIRMED ||
        order.status === ORDER_STATUSES.READY_OR_DELIVERING ||
        order.status === ORDER_STATUSES.COMPLETED
      ) {
        confirmedOrders += 1;
        unitsSold += order.qty;
        earningsCents += order.totalCents;
      }
    }
    return { shopId, confirmedOrders, unitsSold, earningsCents };
  }

  function submitAbuseReport(actor, { shopId, targetType, reason, contentSnippet }) {
    requireActorId(actor);
    const report = {
      reportId: `REP-${abuseReports.length + 1}`,
      shopId,
      targetType,
      reason,
      contentSnippet,
      reporterRole: actor.role,
    };
    abuseReports.push(report);
    return clone(report);
  }

  function getNgoModerationInbox(actor) {
    requireActorId(actor);
    if (actor.role !== ROLES.NGO_ADMIN) throw Object.assign(new Error("Forbidden"), { code: 403 });
    return abuseReports.map(({ reportId, shopId, targetType, reason, contentSnippet }) => ({
      reportId,
      shopId,
      targetType,
      reason,
      contentSnippet,
    }));
  }

  return {
    resolveSlug,
    renameShopSlug,
    removeShop,
    createOrder,
    uploadReceipt,
    readReceipt,
    confirmPayment,
    getSellerReport,
    submitAbuseReport,
    getNgoModerationInbox,
    getNotifications: () => clone(notifications),
    getProduct: (shopId, productId) => clone(products.get(`${shopId}:${productId}`) || null),
  };
}
