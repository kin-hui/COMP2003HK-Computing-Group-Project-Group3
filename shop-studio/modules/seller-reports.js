/**
 * P6 — Seller Sales & Earnings Report (Read-Only Projection)
 * Owner: KaCFung
 *
 * AI Transparency Note (COMP2003HK Partnered Work):
 * Module structure and contract alignment drafted with Generative AI assistance
 * based on modules/p6-seller-reports/README.md and contracts/types-and-events.js,
 * reviewed and verified by KaCFung.
 */

import { ROLES, ORDER_STATUSES } from "../../contracts/types-and-events.js";

const COMMITTED_ORDER_STATUSES = new Set([
  ORDER_STATUSES.SELLER_CONFIRMED,
  ORDER_STATUSES.READY_OR_DELIVERING,
  ORDER_STATUSES.COMPLETED,
]);

const LOW_STOCK_THRESHOLD = 2;
const UPCOMING_SELL_BY_DAYS = 7;

function requireActorId(actor) {
  const id = actor && typeof actor.userId === "string" ? actor.userId.trim() : "";
  if (!id) {
    throw Object.assign(new Error("Missing actor userId or guest sessionId"), { code: 401 });
  }
  return id;
}

function assertOwningSeller(actor, shopId) {
  requireActorId(actor);
  if (actor.role !== ROLES.SELLER || actor.shopId !== shopId) {
    throw Object.assign(new Error("403 Forbidden: seller-only report"), { code: 403 });
  }
}

/**
 * Compute read-only seller sales, confirmed order count, HKD earnings (integer cents),
 * and low-stock / upcoming sell-by alerts for the owning seller's shop.
 */
export function getSellerReport(
  actor,
  shopId,
  { orders = [], products = [], now = new Date() } = {}
) {
  assertOwningSeller(actor, shopId);

  const seenOrderIds = new Set();
  let confirmedOrders = 0;
  let unitsSold = 0;
  let earningsCents = 0;

  for (const order of orders) {
    if (!order || order.shopId !== shopId) continue;
    if (!COMMITTED_ORDER_STATUSES.has(order.status)) continue; // receipt_uploaded = HK$0.00

    const orderKey = order.orderId ?? order.id;
    if (orderKey && seenOrderIds.has(orderKey)) continue;
    if (orderKey) seenOrderIds.add(orderKey);

    confirmedOrders += 1;

    if (Array.isArray(order.items) && order.items.length > 0) {
      for (const item of order.items) {
        const qty = Number.isInteger(item.qty) ? item.qty : 0;
        const unitCents = Number.isInteger(item.unitCentsSnapshot) ? item.unitCentsSnapshot : 0;
        unitsSold += qty;
        earningsCents += qty * unitCents;
      }
    } else {
      const qty = Number.isInteger(order.qty) ? order.qty : 0;
      const unitCents = Number.isInteger(order.unitCentsSnapshot) ? order.unitCentsSnapshot : 0;
      unitsSold += qty;
      earningsCents += qty * unitCents;
    }
  }

  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const upcomingCutoffMs = nowMs + UPCOMING_SELL_BY_DAYS * 24 * 60 * 60 * 1000;

  const lowStockAlerts = [];
  const expiringSellByAlerts = [];

  for (const product of products) {
    if (!product || product.shopId !== shopId) continue;

    const qty = typeof product.qty === "number" ? product.qty : product.stock;
    if (Number.isInteger(qty) && qty >= 0 && qty <= LOW_STOCK_THRESHOLD) {
      lowStockAlerts.push({
        productId: product.productId ?? product.id,
        name: product.name ?? product.title ?? "",
        qty,
      });
    }

    if (product.sellBy) {
      const sellByMs = Date.parse(product.sellBy);
      if (!Number.isNaN(sellByMs) && sellByMs <= upcomingCutoffMs) {
        expiringSellByAlerts.push({
          productId: product.productId ?? product.id,
          name: product.name ?? product.title ?? "",
          sellBy: product.sellBy,
        });
      }
    }
  }

  return {
    shopId,
    confirmedOrders,
    unitsSold,
    earningsCents,
    lowStockAlerts,
    expiringSellByAlerts,
  };
}