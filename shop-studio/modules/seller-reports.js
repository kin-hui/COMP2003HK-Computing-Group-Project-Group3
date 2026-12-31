/**
 * P6 — Seller-Only Sales & Earnings Report Module
 * Owner: KaCFung (Member 3)
 *
 * Integration Tags: [P6 → P2/P5/AI]
 * AI-SCOPE: seller-scoped-read (strictly bound to actor.shopId; zero buyer PII)
 */

import { ROLES, ORDER_STATUSES } from "../../contracts/types-and-events.js";

const COMMITTED_STATUSES = new Set([
  ORDER_STATUSES.SELLER_CONFIRMED,
  ORDER_STATUSES.READY_OR_DELIVERING,
  ORDER_STATUSES.COMPLETED,
]);

function httpError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isNonNegInt(n) {
  return Number.isInteger(n) && n >= 0;
}

function extractOrderMetrics(order) {
  const hasItems = Array.isArray(order.items) && order.items.length > 0;

  const units = hasItems
    ? order.items.reduce((sum, line) => sum + (Number.isInteger(line.qty) ? line.qty : 0), 0)
    : Number.isInteger(order.qty)
      ? order.qty
      : 0;

  let merchandiseCents = 0;
  if (isNonNegInt(order.merchandiseSubtotalCents)) {
    merchandiseCents = order.merchandiseSubtotalCents;
  } else if (hasItems) {
    merchandiseCents = order.items.reduce((sum, line) => {
      const q = Number.isInteger(line.qty) ? line.qty : 0;
      const u = isNonNegInt(line.unitCentsSnapshot) ? line.unitCentsSnapshot : 0;
      return sum + q * u;
    }, 0);
  } else {
    const u = isNonNegInt(order.unitCentsSnapshot) ? order.unitCentsSnapshot : 0;
    merchandiseCents = units * u;
  }

  const deliveryCents = isNonNegInt(order.deliveryFeeCents) ? order.deliveryFeeCents : 0;
  return { units, merchandiseCents, deliveryCents };
}

/**
 * [P6 → P2/P5/AI] Read-only seller sales, earnings (merchandise vs delivery), and stock/sell-by alerts.
 * AI-SCOPE: seller-scoped-read
 *
 * @param {{ role: string, userId: string, shopId?: string }} actor
 * @param {string} shopId - Immutable shopId
 * @param {object} [data]
 * @param {Array<object>} [data.orders] - P5 orders array
 * @param {Array<object>} [data.products] - P3 products array
 * @param {Date} [data.now] - Reference timestamp for expiring sell-by alerts
 * @param {number} [data.lowStockThreshold=2]
 * @param {number} [data.expiringDays=7]
 * @returns {{
 *   shopId: string,
 *   confirmedOrders: number,
 *   unitsSold: number,
 *   merchandiseEarningsCents: number,
 *   deliveryFeesCollectedCents: number,
 *   totalSettledCents: number,
 *   earningsCents: number,
 *   lowStockAlerts: Array<{ productId: string, name: string, qty: number }>,
 *   expiringSellByAlerts: Array<{ productId: string, name: string, sellBy: string, qty: number }>
 * }}
 * Errors: 401 (unauthenticated), 403 (NGO Admin / customer / other seller).
 */
export function getSellerReport(actor, shopId, data = {}) {
  if (!actor || typeof actor.role !== "string" || !actor.userId) {
    throw httpError(401, "401 Unauthorized: authenticated seller actor required");
  }
  if (actor.role !== ROLES.SELLER || actor.shopId !== shopId) {
    throw httpError(403, "403 Forbidden: seller-only report");
  }

  const orders = Array.isArray(data.orders) ? data.orders : [];
  const products = Array.isArray(data.products) ? data.products : [];
  const now = data.now instanceof Date ? data.now : new Date();
  const lowStockThreshold = Number.isInteger(data.lowStockThreshold) ? data.lowStockThreshold : 2;
  const expiringDays = Number.isInteger(data.expiringDays) ? data.expiringDays : 7;

  // Deduplicate committed orders by orderId; unconfirmed claims count as HK$0.00
  const seenOrderIds = new Set();
  let confirmedOrders = 0;
  let unitsSold = 0;
  let merchandiseEarningsCents = 0;
  let deliveryFeesCollectedCents = 0;

  for (const order of orders) {
    if (!order || order.shopId !== shopId) continue;
    if (!COMMITTED_STATUSES.has(order.status)) continue;
    if (!order.orderId || seenOrderIds.has(order.orderId)) continue;

    seenOrderIds.add(order.orderId);
    const { units, merchandiseCents, deliveryCents } = extractOrderMetrics(order);
    confirmedOrders += 1;
    unitsSold += units;
    merchandiseEarningsCents += merchandiseCents;
    deliveryFeesCollectedCents += deliveryCents;
  }

  const totalSettledCents = merchandiseEarningsCents + deliveryFeesCollectedCents;

  // Stock & sell-by alerts (zero buyer PII)
  const lowStockAlerts = [];
  const expiringSellByAlerts = [];
  const nowMs = now.getTime();
  const windowMs = expiringDays * 24 * 60 * 60 * 1000;

  for (const prod of products) {
    if (!prod || prod.shopId !== shopId) continue;
    const productId = prod.productId ?? prod.id ?? "";
    const name = prod.name ?? "";
    const qty = Number.isInteger(prod.qty) ? prod.qty : 0;

    if (qty <= lowStockThreshold) {
      lowStockAlerts.push({ productId, name, qty });
    }

    if (typeof prod.sellBy === "string" && prod.sellBy.trim()) {
      const sellByMs = Date.parse(prod.sellBy);
      if (!Number.isNaN(sellByMs) && sellByMs >= nowMs && sellByMs - nowMs <= windowMs) {
        expiringSellByAlerts.push({ productId, name, sellBy: prod.sellBy, qty });
      }
    }
  }

  return {
    shopId,
    confirmedOrders,
    unitsSold,
    merchandiseEarningsCents,
    deliveryFeesCollectedCents,
    totalSettledCents,
    earningsCents: totalSettledCents,
    lowStockAlerts,
    expiringSellByAlerts,
  };
}