/**
 * AI-Agent Readiness Contract — COMP2003HK (2003 NGO Neighbourhood Shop Platform)
 *
 * SINGLE SOURCE OF TRUTH for:
 * 1. Controlled Product Tag Taxonomy (`TAG_TAXONOMY`) for Customer text & photo search.
 * 2. Scoped Capability Registry (`AI_CAPABILITIES`) for Customer AI and Shop Owner AI.
 * 3. Deterministic, role-enforced tool runner (`createAiToolRunner`) proving all boundaries
 *    without requiring a paid LLM.
 *
 * RULE: Every new module/feature MUST either register a scoped capability here (with tests in
 * `shop-studio/check.mjs`) OR declare `not agent-exposed` in its piece README under `modules/`.
 * Never let an AI agent scrape raw DOM labels or bypass role/shopId checks.
 */

import { ROLES } from "./types-and-events.js";
import {
  VALID_SKINS,
  VALID_FRAMES,
  applyThemeSkinOnly,
  applyFrameChoice,
} from "../shop-studio/modules/frames.js";

export const TAG_TAXONOMY = Object.freeze({
  type: Object.freeze(["apparel", "mugs", "produce", "bakery", "handmade", "outdoor", "seafood", "water-sports", "stickers", "pet", "gift", "carry", "jewelry", "earrings", "rings", "amulet", "candle", "home"]),
  occasion: Object.freeze(["daily", "christmas", "birthday", "weekend", "outdoor-trip"]),
  dietary: Object.freeze(["fresh", "vegetarian", "no-nuts", "seasonal"]),
  color: Object.freeze(["white", "black", "grey", "beige", "brown", "green", "blue", "red", "yellow", "pastel"]),
  material: Object.freeze(["linen", "wool", "cotton", "ceramic", "stoneware", "clay", "wood", "brass", "silver", "resin", "wax", "canvas", "leather", "steel", "paper"]),
  story: Object.freeze(["elder-made", "community-project", "upcycled", "local-farm", "small-batch"]),
});

export const ALL_VALID_TAGS = new Set(Object.values(TAG_TAXONOMY).flat());

export const CAPABILITY_EFFECTS = Object.freeze(["read_only", "draft_only", "requires_human_confirm"]);

export const AI_CAPABILITIES = Object.freeze([
  {
    id: "customer.searchCatalog",
    owner: "P4",
    roles: [ROLES.CUSTOMER],
    scope: "public_catalog",
    effect: "read_only",
    description: "Search active, published, in-stock products by text, controlled tags, category, and max price in HKD cents.",
  },
  {
    id: "customer.visualSearch",
    owner: "P4",
    roles: [ROLES.CUSTOMER],
    scope: "public_catalog",
    effect: "read_only",
    description: "Rank active, published, in-stock products by visual descriptors (color, material, type). Query photo is discarded by default.",
  },
  {
    id: "seller.stockSummary",
    owner: "P3",
    roles: [ROLES.SELLER],
    scope: "own_shop_only",
    effect: "read_only",
    description: "Summarize total SKUs, out-of-stock, low-stock (<=2), and sell-by expiring items for the authenticated seller's shopId.",
  },
  {
    id: "seller.salesSummary",
    owner: "P6",
    roles: [ROLES.SELLER],
    scope: "own_shop_only",
    effect: "read_only",
    description: "Report confirmed order count, units sold, and confirmed HKD sales in integer cents (from order-time snapshots). Never reports profit or unconfirmed receipts.",
  },
  {
    id: "seller.previewAppearance",
    owner: "P2",
    roles: [ROLES.SELLER],
    scope: "own_shop_only",
    effect: "draft_only",
    description: "Preview a supported theme skin and/or frame recipe on the seller's draft without modifying content or publishing live.",
  },
]);

function clone(obj) {
  return obj == null ? obj : structuredClone(obj);
}

function assertRole(actor, allowedRoles) {
  if (!actor || !allowedRoles.includes(actor.role)) {
    throw Object.assign(new Error("Forbidden: role not permitted for this AI capability"), { code: 403 });
  }
}

function assertOwnShop(actor, requestedShopId) {
  if (!actor.shopId) {
    throw Object.assign(new Error("Forbidden: seller actor missing shopId"), { code: 403 });
  }
  if (requestedShopId && requestedShopId !== actor.shopId) {
    throw Object.assign(new Error("Forbidden: cross-shop access denied"), { code: 403 });
  }
  return actor.shopId;
}

/**
 * Normalizes a product record to the shared `(shopId, productId)` discovery shape
 * while keeping untagged products searchable by name and category.
 */
export function normalizePublicProduct(shop, product) {
  const productId = product.productId || product.id;
  const tags = Array.isArray(product.tags) ? product.tags.filter((t) => ALL_VALID_TAGS.has(t)) : [];
  const photoTags = Array.isArray(product.photoTags)
    ? product.photoTags.filter((t) => ALL_VALID_TAGS.has(t))
    : [];
  return {
    shopId: shop.shopId || shop.id,
    slug: shop.slug,
    shopName: shop.design?.title || shop.name,
    productId,
    name: product.name,
    category: product.category || "General",
    cents: product.cents,
    qty: product.qty,
    sellBy: product.sellBy || "",
    photo: product.photo || "",
    tags,
    photoTags,
    href: "#/shop/" + shop.slug,
  };
}

/**
 * Scoped AI tool runner for Customer AI and Shop Owner AI.
 * Operates strictly on explicit capabilities — never raw DOM scraping.
 */
export function createAiToolRunner({ listPublishedShops, getShopDraft, getSellerReport }) {
  function searchCatalog(actor, { query = "", tags = [], maxCents = null, category = "" } = {}) {
    assertRole(actor, [ROLES.CUSTOMER, ROLES.SELLER]);
    const q = String(query || "").trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const wantedTags = (Array.isArray(tags) ? tags : []).map((t) => String(t).toLowerCase());
    const wantedCat = String(category || "").trim().toLowerCase();

    const matches = [];
    for (const shop of listPublishedShops()) {
      if (!shop || shop.active === false) continue;
      for (const rawProduct of shop.products || []) {
        if (!Number.isInteger(rawProduct.qty) || rawProduct.qty <= 0) continue; // in-stock only
        if (maxCents !== null && rawProduct.cents > maxCents) continue;
        const item = normalizePublicProduct(shop, rawProduct);
        if (wantedCat && item.category.toLowerCase() !== wantedCat) continue;
        if (wantedTags.length && !wantedTags.every((t) => item.tags.includes(t))) continue;

        const haystack = [item.name, item.category, item.shopName, ...item.tags].join(" ").toLowerCase();
        if (tokens.length && !tokens.every((tok) => haystack.includes(tok))) continue;
        matches.push(item);
      }
    }
    return {
      grounded: true,
      count: matches.length,
      matches: clone(matches),
    };
  }

  function visualSearch(actor, { detectedTags = [], maxCents = null } = {}) {
    assertRole(actor, [ROLES.CUSTOMER]);
    const cleanTags = (Array.isArray(detectedTags) ? detectedTags : [])
      .map((t) => String(t).toLowerCase())
      .filter((t) => ALL_VALID_TAGS.has(t));
    if (!cleanTags.length) {
      return { grounded: true, count: 0, matches: [], photoRetained: false };
    }
    const ranked = [];
    for (const shop of listPublishedShops()) {
      if (!shop || shop.active === false) continue;
      for (const rawProduct of shop.products || []) {
        if (!Number.isInteger(rawProduct.qty) || rawProduct.qty <= 0) continue;
        if (maxCents !== null && rawProduct.cents > maxCents) continue;
        const item = normalizePublicProduct(shop, rawProduct);
        const combinedTags = new Set([...item.tags, ...item.photoTags]);
        const overlap = cleanTags.filter((t) => combinedTags.has(t)).length;
        if (overlap > 0) ranked.push({ ...item, matchScore: overlap });
      }
    }
    ranked.sort((a, b) => b.matchScore - a.matchScore || a.cents - b.cents);
    return {
      grounded: true,
      count: ranked.length,
      matches: clone(ranked),
      photoRetained: false,
    };
  }

  function stockSummary(actor, { shopId } = {}) {
    assertRole(actor, [ROLES.SELLER]);
    const targetShopId = assertOwnShop(actor, shopId);
    const shop = getShopDraft(targetShopId);
    if (!shop) throw Object.assign(new Error("Shop not found"), { code: 404 });
    const products = shop.products || [];
    const outOfStock = products.filter((p) => p.qty <= 0).map((p) => ({ productId: p.productId || p.id, name: p.name, qty: p.qty }));
    const lowStock = products.filter((p) => p.qty > 0 && p.qty <= 2).map((p) => ({ productId: p.productId || p.id, name: p.name, qty: p.qty }));
    const perishable = products.filter((p) => Boolean(p.sellBy)).map((p) => ({ productId: p.productId || p.id, name: p.name, sellBy: p.sellBy }));
    return {
      shopId: targetShopId,
      totalProducts: products.length,
      totalUnits: products.reduce((sum, p) => sum + (p.qty || 0), 0),
      outOfStock,
      lowStock,
      perishable,
    };
  }

  function salesSummary(actor, { shopId } = {}) {
    assertRole(actor, [ROLES.SELLER]);
    const targetShopId = assertOwnShop(actor, shopId);
    const report = getSellerReport(actor, targetShopId);
    const totalSettledCents = Number.isSafeInteger(report.totalSettledCents)
      ? report.totalSettledCents
      : report.earningsCents;
    const merchandiseEarningsCents = Number.isSafeInteger(report.merchandiseEarningsCents)
      ? report.merchandiseEarningsCents
      : totalSettledCents;
    const deliveryFeesCollectedCents = Number.isSafeInteger(report.deliveryFeesCollectedCents)
      ? report.deliveryFeesCollectedCents
      : 0;
    return {
      shopId: targetShopId,
      metricType: "confirmed_sales_only",
      confirmedOrders: report.confirmedOrders,
      unitsSold: report.unitsSold,
      merchandiseEarningsCents,
      deliveryFeesCollectedCents,
      totalSettledCents,
      confirmedSalesCents: totalSettledCents,
      lowStockAlerts: Array.isArray(report.lowStockAlerts) ? report.lowStockAlerts : [],
      expiringSellByAlerts: Array.isArray(report.expiringSellByAlerts) ? report.expiringSellByAlerts : [],
    };
  }

  function previewAppearance(actor, { shopId, skin = null, frame = null } = {}) {
    assertRole(actor, [ROLES.SELLER]);
    const targetShopId = assertOwnShop(actor, shopId);
    const shop = getShopDraft(targetShopId);
    if (!shop) throw Object.assign(new Error("Shop not found"), { code: 404 });
    if (skin !== null && !VALID_SKINS.has(skin)) {
      throw Object.assign(new Error("Unsupported theme skin: " + skin), { code: 400 });
    }
    if (frame !== null && !VALID_FRAMES.has(frame)) {
      throw Object.assign(new Error("Unsupported frame recipe: " + frame), { code: 400 });
    }
    if (skin !== null) applyThemeSkinOnly(shop, skin);
    if (frame !== null) applyFrameChoice(shop, frame);
    return {
      shopId: targetShopId,
      effect: "draft_only",
      publishedChanged: false,
      draftSkin: shop.design.skin,
      draftFrame: shop.design.frame,
    };
  }

  return {
    searchCatalog,
    visualSearch,
    stockSummary,
    salesSummary,
    previewAppearance,
  };
}
