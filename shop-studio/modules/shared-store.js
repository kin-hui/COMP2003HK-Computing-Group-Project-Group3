/**
 * P1 — Shared Published-Shop Boundary, Guest Session, Private Order Tracking & Account Deletion
 * Owner: Kenson (Lead)
 *
 * Integration Tags: [P1 → P2/P4/P5/P7/P8/AI]
 * AI-SCOPE: public-read (published storefront lookup only); auth/account/tracking helpers are not agent-exposed
 */

import { ROLES, ORDER_STATUSES } from "../../contracts/types-and-events.js";

function httpError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Generate a cryptographically random hex token (never uses Math.random).
 * @param {number} [byteLength=16]
 * @returns {string}
 */
export function secureRandomHex(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw httpError(500, "Secure randomness unavailable in runtime");
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * [P1 → P5/P7] Create or reuse a per-browser guest customer session ID.
 * AI-SCOPE: not agent-exposed
 *
 * @param {Storage|null} [storage]
 * @param {string} [storageKey="neighbour-studio-guest-v1"]
 * @returns {{ role: "customer", userId: string, isGuest: true }}
 */
export function ensureGuestCustomerSession(storage = null, storageKey = "neighbour-studio-guest-v1") {
  const store = storage ?? (typeof globalThis.sessionStorage !== "undefined" ? globalThis.sessionStorage : null);
  let guestId = "";
  try {
    const saved = store ? store.getItem(storageKey) : "";
    if (saved && /^guest-[a-f0-9]{16,}$/.test(saved)) {
      guestId = saved;
    }
  } catch {
    // Ignore storage privacy restrictions
  }
  if (!guestId) {
    guestId = `guest-${secureRandomHex(12)}`;
    try {
      if (store) store.setItem(storageKey, guestId);
    } catch {
      // Ignore storage privacy restrictions
    }
  }
  return { role: ROLES.CUSTOMER, userId: guestId, isGuest: true };
}

/**
 * [P1 → P5/P7] Issue an opaque private order-tracking token bound to { orderId, shopId, buyerId }.
 * Prevents enumeration by bare order ref (e.g. NGO-1001).
 * AI-SCOPE: not agent-exposed
 *
 * @param {Map<string, object>} tokenStore
 * @param {{ orderId: string, shopId: string, buyerId: string }} order
 * @returns {string} Opaque token `otk_<32-hex>`
 */
export function createOrderTrackingToken(tokenStore, order) {
  if (!(tokenStore instanceof Map)) {
    throw httpError(400, "400 Bad Request: tokenStore Map is required");
  }
  const orderId = typeof order?.orderId === "string" ? order.orderId.trim() : "";
  const shopId = typeof order?.shopId === "string" ? order.shopId.trim() : "";
  const buyerId = typeof order?.buyerId === "string" ? order.buyerId.trim() : "";
  if (!orderId || !shopId || !buyerId) {
    throw httpError(400, "400 Bad Request: orderId, shopId, and buyerId are required");
  }
  const token = `otk_${secureRandomHex(16)}`;
  tokenStore.set(token, {
    token,
    orderId,
    shopId,
    buyerId,
    createdAt: new Date().toISOString(),
  });
  return token;
}

/**
 * [P1 → P7] Resolve a private order-tracking token into a safe customer-facing status snapshot.
 * Bare order IDs (e.g. "NGO-1001") and invalid tokens strictly return null.
 * AI-SCOPE: not agent-exposed
 *
 * @param {Map<string, object>} tokenStore
 * @param {string} token
 * @param {Array<object>} orders
 * @returns {object|null}
 */
export function resolveOrderTrackingToken(tokenStore, token, orders = []) {
  if (!(tokenStore instanceof Map)) return null;
  const clean = typeof token === "string" ? token.trim() : "";
  if (!/^otk_[a-f0-9]{32}$/.test(clean)) return null;
  const record = tokenStore.get(clean);
  if (!record) return null;

  const order = Array.isArray(orders)
    ? orders.find((o) => o && o.orderId === record.orderId && o.shopId === record.shopId)
    : null;
  if (!order) return null;

  // Return strictly safe buyer-tracking fields (never expose internal seller notes or other buyers)
  return {
    orderId: order.orderId,
    shopId: order.shopId,
    status: order.status || ORDER_STATUSES.UNPAID,
    fulfilment: order.fulfilment || "pickup",
    merchandiseSubtotalCents: Number.isSafeInteger(order.merchandiseSubtotalCents)
      ? order.merchandiseSubtotalCents
      : order.totalCents || 0,
    deliveryFeeCents: Number.isSafeInteger(order.deliveryFeeCents) ? order.deliveryFeeCents : 0,
    totalCents: Number.isSafeInteger(order.totalCents) ? order.totalCents : 0,
    itemCount: Array.isArray(order.items)
      ? order.items.reduce((sum, l) => sum + (Number.isSafeInteger(l?.qty) ? l.qty : 0), 0)
      : Number.isSafeInteger(order.qty)
        ? order.qty
        : 0,
    hasReceipt: Boolean(order.receiptRef),
    confirmedAt: order.confirmedAt || null,
    createdAt: order.createdAt || null,
  };
}

/**
 * [P1] Delete a customer's optional profile PII while preserving anonymized financial audit integrity
 * for confirmed seller orders.
 * AI-SCOPE: not agent-exposed
 *
 * @param {{ role: string, userId: string }} actor
 * @param {string} targetUserId
 * @param {{ profiles?: Map<string, object>, orders?: Array<object> }} store
 * @returns {{ deletedUserId: string, profileRemoved: boolean, anonymizedOrders: number }}
 */
export function deleteCustomerAccount(actor, targetUserId, store = {}) {
  const actorId = typeof actor?.userId === "string" ? actor.userId.trim() : "";
  const targetId = typeof targetUserId === "string" ? targetUserId.trim() : "";
  if (!actor || !actorId || typeof actor.role !== "string") {
    throw httpError(401, "401 Unauthorized: authenticated customer required");
  }
  if (actor.role !== ROLES.CUSTOMER || !targetId || actorId !== targetId) {
    throw httpError(403, "403 Forbidden: customers can only delete their own account");
  }

  let profileRemoved = false;
  if (store.profiles instanceof Map && store.profiles.has(targetId)) {
    store.profiles.delete(targetId);
    profileRemoved = true;
  }

  let anonymizedOrders = 0;
  if (Array.isArray(store.orders)) {
    for (const order of store.orders) {
      if (!order || order.buyerId !== targetId) continue;
      order.buyerId = "deleted-customer";
      order.contact = "";
      order.address = "";
      // Preserve orderId, shopId, status, items, unitCentsSnapshot, merchandiseSubtotalCents, deliveryFeeCents, totalCents
      anonymizedOrders += 1;
    }
  }

  return {
    deletedUserId: targetId,
    profileRemoved,
    anonymizedOrders,
  };
}

/**
 * [P1 → P2/P4/P8/AI] Shared Published-Shop Repository Adapter.
 * Separates public published storefront snapshots from browser-only seller drafts,
 * syncs across open tabs via BroadcastChannel, and optionally syncs with a remote REST/KV backend.
 * AI-SCOPE: public-read (listPublished, getPublishedBySlug)
 *
 * @param {object} [opts]
 * @param {string} [opts.storageKey="neighbour-studio-published-v1"]
 * @param {string} [opts.channelName="neighbour-studio-published-sync"]
 * @param {string} [opts.apiBase=""] - Optional remote backend base URL
 * @param {Storage|null} [opts.storage]
 * @param {(event: { type: string, shopId?: string, slug?: string }) => void} [opts.onSync]
 */
export function createSharedStoreAdapter(opts = {}) {
  const storageKey = opts.storageKey || "neighbour-studio-published-v1";
  const channelName = opts.channelName || "neighbour-studio-published-sync";
  const apiBase = typeof opts.apiBase === "string" ? opts.apiBase.trim().replace(/\/+$/, "") : "";
  const storage = opts.storage !== undefined
    ? opts.storage
    : (typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null);

  /** @type {Map<string, object>} shopId -> published snapshot */
  const cache = new Map();

  function loadLocal() {
    if (!storage) return;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        cache.clear();
        for (const [shopId, snap] of Object.entries(parsed)) {
          if (snap && typeof snap === "object" && snap.shopId) {
            cache.set(shopId, structuredClone(snap));
          }
        }
      }
    } catch {
      // Ignore corrupt local snapshot
    }
  }

  function persistLocal() {
    if (!storage) return;
    try {
      const obj = {};
      for (const [shopId, snap] of cache.entries()) {
        obj[shopId] = snap;
      }
      storage.setItem(storageKey, JSON.stringify(obj));
    } catch {
      // Quota exceeded or restricted storage
    }
  }

  let channel = null;
  if (typeof globalThis.BroadcastChannel === "function") {
    try {
      channel = new globalThis.BroadcastChannel(channelName);
      if (typeof channel.unref === "function") channel.unref();
      channel.onmessage = (ev) => {
        loadLocal();
        if (typeof opts.onSync === "function" && ev?.data) {
          opts.onSync(ev.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  loadLocal();

  function broadcast(message) {
    try {
      if (channel) channel.postMessage(message);
    } catch {
      // Ignore closed channel
    }
  }

  /**
   * Publish or update a detached storefront snapshot keyed by immutable shopId.
   * @param {object} snapshot
   */
  function publishShop(snapshot) {
    const shopId = typeof snapshot?.shopId === "string"
      ? snapshot.shopId.trim()
      : typeof snapshot?.id === "string"
        ? snapshot.id.trim()
        : "";
    const slug = typeof snapshot?.slug === "string" ? snapshot.slug.trim().toLowerCase() : "";
    if (!shopId || !slug) {
      throw httpError(400, "400 Bad Request: published shop requires immutable shopId and slug");
    }
    const clean = structuredClone({ ...snapshot, shopId, slug, active: true });
    cache.set(shopId, clean);
    persistLocal();
    broadcast({ type: "published", shopId, slug });

    if (apiBase && typeof globalThis.fetch === "function") {
      // Non-blocking remote push when backend is configured
      globalThis.fetch(`${apiBase}/api/published-shops/${encodeURIComponent(shopId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clean),
      }).catch(() => {});
    }
    return structuredClone(clean);
  }

  /**
   * Remove a shop from the published directory (its old slug immediately resolves to null).
   * @param {string} shopId
   */
  function removePublished(shopId) {
    const cleanId = typeof shopId === "string" ? shopId.trim() : "";
    if (!cleanId) return false;
    const prev = cache.get(cleanId);
    const removed = cache.delete(cleanId);
    if (removed) {
      persistLocal();
      broadcast({ type: "removed", shopId: cleanId, slug: prev?.slug || "" });
    }
    return removed;
  }

  /**
   * Resolve a published shop strictly by exact active slug (never falls back to another shop).
   * @param {string} slug
   */
  function getPublishedBySlug(slug) {
    const cleanSlug = typeof slug === "string" ? slug.trim().toLowerCase() : "";
    if (!cleanSlug) return null;
    for (const snap of cache.values()) {
      if (snap.active !== false && snap.slug === cleanSlug) {
        return structuredClone(snap);
      }
    }
    return null;
  }

  /**
   * List all active published storefront snapshots.
   */
  function listPublished() {
    const out = [];
    for (const snap of cache.values()) {
      if (snap.active !== false) out.push(structuredClone(snap));
    }
    return out;
  }

  function close() {
    try {
      if (channel) channel.close();
    } catch {
      // Ignore
    }
  }

  return {
    publishShop,
    removePublished,
    getPublishedBySlug,
    listPublished,
    reload: loadLocal,
    close,
  };
}
