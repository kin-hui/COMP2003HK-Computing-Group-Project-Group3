/**
 * P3 — Catalog, Stock, Sell-By & Seller Promos
 *
 * Product CRUD keyed by immutable shopId + productId. Prices stay in integer
 * HKD cents. Stock reservation is atomic. In-shop seller promotions never
 * rewrite historical order snapshots.
 *
 * AI: seller.stockSummary is registered in contracts/ai-capabilities.js.
 * Product writes, seller promo writes, reserveStock, and releaseStock are
 * not agent-exposed.
 */

import { ALL_VALID_TAGS, TAG_TAXONOMY } from "../../contracts/ai-capabilities.js";

export { TAG_TAXONOMY };

export const STOCK_MAX = 9999;
export const LOW_STOCK_MAX = 2;
export const EXPIRING_WITHIN_DAYS = 7;

const SELLER_ROLES = new Set(["seller", "owner"]);

function clone(obj) {
  return obj == null ? obj : structuredClone(obj);
}

function fail(code, error) {
  return { ok: false, code, error };
}

export function todayIsoDate(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isSellByExpired(sellBy, today = todayIsoDate()) {
  const value = String(sellBy || "").trim();
  if (!value) return false;
  return value < today;
}

export function isSellByDate(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function addDaysIso(isoDate, days) {
  const [year, month, day] = String(isoDate).split("-").map(Number);
  const date = new Date(year, month - 1, day + days);
  return todayIsoDate(date);
}

export function centsFromPrice(raw) {
  const text = String(raw).trim().replace(/\s/g, "").replace(/^HKD/i, "").replace(/^HK\$?/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [dollars, fraction = ""] = text.split(".");
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > 999999) return null;
  return cents;
}

export function stockQty(raw) {
  if (!/^\d+$/.test(String(raw).trim())) return null;
  const qty = Number(raw);
  if (!Number.isSafeInteger(qty) || qty > STOCK_MAX) return null;
  return qty;
}

export function sanitizeTags(tags) {
  const seen = new Set();
  const clean = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = String(raw || "").trim().toLowerCase();
    if (!ALL_VALID_TAGS.has(tag) || seen.has(tag)) continue;
    seen.add(tag);
    clean.push(tag);
  }
  return clean;
}

export function productIdOf(product) {
  return String(product?.productId || product?.id || "").trim();
}

export function shopIdOf(shop) {
  return String(shop?.shopId || shop?.id || "").trim();
}

export function isOwningSeller(actor, shopId) {
  if (!actor || !shopId) return false;
  if (!SELLER_ROLES.has(actor.role)) return false;
  return String(actor.shopId || "") === String(shopId);
}

export function normalizeProduct(product, shopId = "") {
  const id = productIdOf(product) || "";
  const cents = Number.isInteger(product?.cents) && product.cents >= 0 && product.cents <= 999999
    ? product.cents
    : (product?.price != null ? centsFromPrice(product.price) : 0);
  const qty = Number.isInteger(product?.qty) ? product.qty : stockQty(product?.qty);
  const tags = sanitizeTags(product?.tags);
  const photoTags = Array.isArray(product?.photoTags) ? sanitizeTags(product.photoTags) : [...tags];
  return {
    id,
    productId: id,
    shopId: shopId || product?.shopId || "",
    name: String(product?.name || "").trim(),
    description: String(product?.description || "").trim(),
    category: String(product?.category || "Featured").trim() || "Featured",
    cents: Number.isInteger(cents) && cents >= 0 && cents <= 999999 ? cents : 0,
    qty: Number.isInteger(qty) && qty >= 0 ? Math.min(qty, STOCK_MAX) : 0,
    sellBy: String(product?.sellBy || "").trim(),
    photo: String(product?.photo || ""),
    tags,
    photoTags,
  };
}

export function normalizePromo(promo, shopId = "") {
  const productIds = Array.isArray(promo?.productIds)
    ? [...new Set(promo.productIds.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
  const percentOff = Number(promo?.percentOff);
  return {
    promoId: String(promo?.promoId || promo?.id || "").trim(),
    shopId: shopId || promo?.shopId || "",
    title: String(promo?.title || "").trim(),
    badge: String(promo?.badge || "").trim(),
    percentOff: Number.isInteger(percentOff) ? percentOff : 0,
    productIds,
    startsOn: String(promo?.startsOn || "").trim(),
    endsOn: String(promo?.endsOn || "").trim(),
    active: promo?.active !== false,
  };
}

export function ensureShopCatalog(shop) {
  if (!shop) return shop;
  const shopId = shopIdOf(shop);
  shop.products = (shop.products || []).map((product) => {
    const next = normalizeProduct(product, shopId);
    return { ...product, ...next, id: next.id, productId: next.productId };
  });
  shop.sellerPromos = (shop.sellerPromos || []).map((promo) => normalizePromo(promo, shopId));
  return shop;
}

export function promoIsLive(promo, today = todayIsoDate()) {
  if (!promo || promo.active === false) return false;
  if (promo.startsOn && promo.startsOn > today) return false;
  if (promo.endsOn && promo.endsOn < today) return false;
  if (!Number.isInteger(promo.percentOff) || promo.percentOff < 1 || promo.percentOff > 90) return false;
  return true;
}

export function promoAppliesTo(promo, productId) {
  if (!promo) return false;
  if (!promo.productIds || promo.productIds.length === 0) return true;
  return promo.productIds.includes(productId);
}

export function discountedCents(cents, percentOff) {
  if (!Number.isInteger(cents) || cents < 0) return 0;
  if (!Number.isInteger(percentOff) || percentOff < 1) return cents;
  return Math.round((cents * (100 - percentOff)) / 100);
}

export function bestPromoFor(shop, product, today = todayIsoDate()) {
  const productId = productIdOf(product);
  let best = null;
  for (const raw of shop?.sellerPromos || []) {
    const promo = normalizePromo(raw, shopIdOf(shop));
    if (!promoIsLive(promo, today) || !promoAppliesTo(promo, productId)) continue;
    if (!best || promo.percentOff > best.percentOff) best = promo;
  }
  return best;
}

export function decoratePublicProduct(shop, product, today = todayIsoDate()) {
  const shopId = shopIdOf(shop);
  const item = normalizeProduct(product, shopId);
  const promo = bestPromoFor(shop, item, today);
  const effectiveCents = promo ? discountedCents(item.cents, promo.percentOff) : item.cents;
  return {
    productId: item.productId,
    shopId,
    name: item.name,
    description: item.description,
    category: item.category,
    cents: item.cents,
    effectiveCents,
    qty: item.qty,
    sellBy: item.sellBy,
    tags: item.tags,
    photoTags: item.photoTags,
    photo: item.photo,
    promoBadge: promo ? (promo.badge || promo.title) : "",
    expired: isSellByExpired(item.sellBy, today),
  };
}

export function listPublicProductsFromShop(shop, today = todayIsoDate()) {
  if (!shop) return [];
  return (shop.products || []).map((product) => decoratePublicProduct(shop, product, today));
}

function findProduct(shop, productId) {
  const id = String(productId || "").trim();
  return (shop?.products || []).find((product) => productIdOf(product) === id) || null;
}

function validateProductInput(input, { today = todayIsoDate(), requireFutureSellBy = true } = {}) {
  const name = String(input?.name || "").trim();
  if (!name) return fail(400, "Type the product name.");
  let cents = null;
  if (input?.price != null && input?.price !== "") {
    cents = centsFromPrice(input.price);
  } else if (Number.isInteger(input?.cents)) {
    cents = input.cents;
  }
  if (!Number.isInteger(cents) || cents < 0 || cents > 999999) {
    return fail(400, "Type a price from 0 to 9999.99.");
  }
  const qty = Number.isInteger(input?.qty) ? input.qty : stockQty(input?.qty);
  if (!Number.isInteger(qty) || qty < 0 || qty > STOCK_MAX) return fail(400, "Type a whole number from 0 to 9999.");
  const sellBy = String(input?.sellBy || "").trim();
  if (!isSellByDate(sellBy)) return fail(400, "Use a valid sell-by date.");
  if (requireFutureSellBy && sellBy && isSellByExpired(sellBy, today)) {
    return fail(400, "Sell-by date cannot already be past.");
  }
  const tags = sanitizeTags(input?.tags);
  const photoTags = Array.isArray(input?.photoTags) ? sanitizeTags(input.photoTags) : [...tags];
  return {
    ok: true,
    product: {
      name,
      description: String(input?.description || "").trim().slice(0, 280),
      category: String(input?.category || "Featured").trim() || "Featured",
      cents,
      qty,
      sellBy,
      photo: String(input?.photo || ""),
      tags,
      photoTags,
    },
  };
}

export function createProduct(actor, shop, input, { today = todayIsoDate(), idFactory } = {}) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const checked = validateProductInput(input, { today });
  if (!checked.ok) return checked;
  const productId = String(input?.productId || input?.id || (idFactory ? idFactory() : `p-${Date.now().toString(36)}`)).trim();
  if (!productId) return fail(400, "Missing productId.");
  if (findProduct(shop, productId)) return fail(409, "Product already exists.");
  const product = normalizeProduct({ ...checked.product, id: productId, productId, shopId }, shopId);
  shop.products.push(product);
  return { ok: true, product: clone(product) };
}

export function updateProduct(actor, shop, productId, input, { today = todayIsoDate() } = {}) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const product = findProduct(shop, productId);
  if (!product) return fail(404, "Product not found.");
  const nextSellBy = input?.sellBy !== undefined ? String(input.sellBy || "").trim() : product.sellBy;
  const sellByChanged = nextSellBy !== product.sellBy;
  const merged = { ...product, ...input, qty: input?.qty ?? product.qty };
  if (input?.price != null && input?.price !== "" && input?.cents === undefined) {
    delete merged.cents;
  }
  const checked = validateProductInput(merged, { today, requireFutureSellBy: sellByChanged });
  if (!checked.ok) return checked;
  Object.assign(product, checked.product, { id: productIdOf(product), productId: productIdOf(product), shopId });
  return { ok: true, product: clone(product) };
}

export function deleteProduct(actor, shop, productId) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const cleanId = String(productId || "").trim();
  const before = shop.products.length;
  shop.products = shop.products.filter((product) => productIdOf(product) !== cleanId);
  if (shop.products.length === before) return fail(404, "Product not found.");
  const nextPromos = [];
  for (const promo of shop.sellerPromos) {
    const hadTargets = Array.isArray(promo.productIds) && promo.productIds.length > 0;
    if (hadTargets) {
      promo.productIds = promo.productIds.filter((id) => id !== cleanId);
      // Do NOT let a targeted promo widen into a whole-shop discount when its last target is deleted
      if (promo.productIds.length === 0) continue;
    }
    nextPromos.push(promo);
  }
  shop.sellerPromos = nextPromos;
  return { ok: true, productId: cleanId };
}

export function setProductStock(actor, shop, productId, qtyRaw) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  const qty = Number.isInteger(qtyRaw) ? qtyRaw : stockQty(qtyRaw);
  if (!Number.isInteger(qty) || qty < 0 || qty > STOCK_MAX) return fail(400, "Type a whole number from 0 to 9999.");
  const product = findProduct(shop, productId);
  if (!product) return fail(404, "Product not found.");
  product.qty = qty;
  return { ok: true, productId: productIdOf(product), qty };
}

export function createSellerPromo(actor, shop, input, { today = todayIsoDate(), idFactory } = {}) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const title = String(input?.title || "").trim();
  const badge = String(input?.badge || title).trim();
  const percentOff = Number.isInteger(input?.percentOff) ? input.percentOff : Number(String(input?.percentOff || "").trim());
  if (!title) return fail(400, "Type a promotion name.");
  if (!Number.isInteger(percentOff) || percentOff < 1 || percentOff > 90) {
    return fail(400, "Type a whole percent off from 1 to 90.");
  }
  const startsOn = String(input?.startsOn || "").trim();
  const endsOn = String(input?.endsOn || "").trim();
  if (!isSellByDate(startsOn) || !isSellByDate(endsOn)) return fail(400, "Use valid promotion dates.");
  if (startsOn && endsOn && endsOn < startsOn) return fail(400, "Promotion end date must be on or after the start date.");
  if (endsOn && isSellByExpired(endsOn, today)) return fail(400, "Promotion end date cannot already be past.");
  const knownIds = new Set((shop.products || []).map((product) => productIdOf(product)));
  const requestedIds = Array.isArray(input?.productIds)
    ? [...new Set(input.productIds.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];
  const productIds = requestedIds.filter((id) => knownIds.has(id));
  if (requestedIds.length > 0 && productIds.length === 0) {
    return fail(400, "Choose at least one valid product in this shop.");
  }
  const promo = normalizePromo({
    promoId: String(input?.promoId || (idFactory ? idFactory() : `promo-${Date.now().toString(36)}`)),
    shopId,
    title,
    badge: badge.slice(0, 40),
    percentOff,
    productIds,
    startsOn,
    endsOn,
    active: input?.active !== false,
  }, shopId);
  shop.sellerPromos.push(promo);
  return { ok: true, promo: clone(promo) };
}

export function setSellerPromoActive(actor, shop, promoId, active) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const promo = (shop.sellerPromos || []).find((row) => row.promoId === promoId);
  if (!promo) return fail(404, "Promotion not found.");
  promo.active = Boolean(active);
  return { ok: true, promo: clone(promo) };
}

export function deleteSellerPromo(actor, shop, promoId) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: owning seller only");
  ensureShopCatalog(shop);
  const before = shop.sellerPromos.length;
  shop.sellerPromos = shop.sellerPromos.filter((promo) => promo.promoId !== promoId);
  if (shop.sellerPromos.length === before) return fail(404, "Promotion not found.");
  return { ok: true, promoId };
}

export function reserveStockOnShop(shop, productId, qty, { today = todayIsoDate() } = {}) {
  if (!Number.isInteger(qty) || qty <= 0) return fail(400, "Invalid qty");
  const product = findProduct(shop, productId);
  if (!product) return fail(404, "Product not found");
  if (isSellByExpired(product.sellBy, today) || product.qty < qty) {
    return fail(409, "Insufficient stock or sell-by window expired");
  }
  product.qty -= qty;
  const view = decoratePublicProduct(shop, { ...product, qty: product.qty + qty }, today);
  return {
    ok: true,
    shopId: shopIdOf(shop),
    productId: productIdOf(product),
    remainingQty: product.qty,
    unitCentsSnapshot: view.effectiveCents,
  };
}

export function releaseStockOnShop(shop, productId, qty) {
  if (!Number.isInteger(qty) || qty <= 0) return fail(400, "Invalid qty");
  const product = findProduct(shop, productId);
  if (!product) return fail(404, "Product not found");
  product.qty = Math.min(STOCK_MAX, (product.qty || 0) + qty);
  return {
    ok: true,
    shopId: shopIdOf(shop),
    productId: productIdOf(product),
    remainingQty: product.qty,
  };
}

export function listLowStockAndExpiringFromShop(actor, shop, { today = todayIsoDate() } = {}) {
  const shopId = shopIdOf(shop);
  if (!isOwningSeller(actor, shopId)) return fail(403, "Forbidden: seller-only stock report");
  if (!shop) return fail(404, "Shop not found");
  const horizon = addDaysIso(today, EXPIRING_WITHIN_DAYS);
  const products = (shop.products || []).map((product) => normalizeProduct(product, shopId));
  return {
    ok: true,
    shopId,
    lowStock: products
      .filter((product) => product.qty <= LOW_STOCK_MAX)
      .map((product) => ({ productId: product.productId, name: product.name, qty: product.qty })),
    expiring: products
      .filter((product) => product.sellBy && product.sellBy <= horizon)
      .map((product) => ({
        productId: product.productId,
        name: product.name,
        sellBy: product.sellBy,
        expired: isSellByExpired(product.sellBy, today),
      })),
  };
}

export function createCatalogStore(seedShops = [], { today } = {}) {
  const shops = new Map();
  for (const seed of seedShops) {
    const shopId = shopIdOf(seed);
    const shop = {
      shopId,
      id: shopId,
      slug: seed.slug || "",
      products: (seed.products || []).map((product) => normalizeProduct(product, shopId)),
      sellerPromos: (seed.sellerPromos || []).map((promo) => normalizePromo(promo, shopId)),
    };
    shops.set(shopId, shop);
  }

  function getShop(shopId) {
    return shops.get(String(shopId || "").trim()) || null;
  }

  function stamp() {
    return today || todayIsoDate();
  }

  return {
    listPublicProducts(shopId) {
      const shop = getShop(shopId);
      if (!shop) return [];
      return listPublicProductsFromShop(shop, stamp());
    },
    reserveStock(shopId, productId, qty) {
      const shop = getShop(shopId);
      if (!shop) return fail(404, "Shop not found");
      return reserveStockOnShop(shop, productId, qty, { today: stamp() });
    },
    releaseStock(shopId, productId, qty) {
      const shop = getShop(shopId);
      if (!shop) return fail(404, "Shop not found");
      return releaseStockOnShop(shop, productId, qty);
    },
    listLowStockAndExpiring(actor, shopId) {
      return listLowStockAndExpiringFromShop(actor, getShop(shopId), { today: stamp() });
    },
    createProduct(actor, shopId, input) {
      const shop = getShop(shopId);
      if (!shop) return fail(404, "Shop not found");
      return createProduct(actor, shop, input, { today: stamp() });
    },
    updateProduct(actor, shopId, productId, input) {
      const shop = getShop(shopId);
      if (!shop) return fail(404, "Shop not found");
      return updateProduct(actor, shop, productId, input, { today: stamp() });
    },
    createSellerPromo(actor, shopId, input) {
      const shop = getShop(shopId);
      if (!shop) return fail(404, "Shop not found");
      return createSellerPromo(actor, shop, input, { today: stamp() });
    },
    getProduct(shopId, productId) {
      const shop = getShop(shopId);
      const product = findProduct(shop, productId);
      return product ? clone(product) : null;
    },
  };
}
