import {
  FRAME_RECIPES,
  THEME_SKINS_META,
  normalizeFrameId,
  pickSmartStartingFrame,
  nextShuffleFrame,
  applyThemeSkinOnly,
  applyFrameChoice,
  undoFrameChoice,
} from "./modules/frames.js";
import { ROLES, ORDER_STATUSES } from "../contracts/types-and-events.js";
import { createAiToolRunner } from "../contracts/ai-capabilities.js";
import { runHybridAssistant, parseSellerIntent, parseCustomerIntent } from "./modules/ai-assistant.js";
import { getSellerReport } from "./modules/seller-reports.js";
import {
  createSharedStoreAdapter,
  ensureGuestCustomerSession,
  createOrderTrackingToken,
  resolveOrderTrackingToken,
  deleteCustomerAccount,
} from "./modules/shared-store.js";
import {
  DEMO_ACCOUNTS,
  findDemoAccount,
  savePersistedStudio,
  loadPersistedStudio,
  clearPersistedStudio,
} from "./modules/auth.js";
import {
  TAG_TAXONOMY,
  createProduct,
  createSellerPromo,
  decoratePublicProduct,
  deleteProduct,
  deleteSellerPromo,
  ensureShopCatalog,
  isSellByExpired,
  listLowStockAndExpiringFromShop,
  promoIsLive,
  releaseStockOnShop,
  reserveStockOnShop,
  setProductStock,
  setSellerPromoActive,
  updateProduct,
} from "./modules/catalog.js";

const CUSTOMER_PROFILES_KEY = "neighbour-studio-customer-profiles-v1";
const CART_STORAGE_KEY = "neighbour-studio-carts-v1";
const orderTrackingTokens = new Map();

function loadPersistedCarts() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CART_STORAGE_KEY) : null;
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePersistedCarts(carts) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(carts || {}));
    }
  } catch {
    // ignore storage quota errors
  }
}
const customerProfiles = new Map();
if (typeof globalThis.localStorage !== "undefined") {
  try {
    const savedProfiles = JSON.parse(globalThis.localStorage.getItem(CUSTOMER_PROFILES_KEY) || "{}");
    if (savedProfiles && typeof savedProfiles === "object") {
      for (const [uid, prof] of Object.entries(savedProfiles)) {
        if (prof && typeof prof === "object") customerProfiles.set(uid, prof);
      }
    }
  } catch {
    // Ignore corrupt local profile cache
  }
}
function persistCustomerProfiles() {
  if (typeof globalThis.localStorage === "undefined") return;
  try {
    const obj = {};
    for (const [uid, prof] of customerProfiles.entries()) obj[uid] = prof;
    globalThis.localStorage.setItem(CUSTOMER_PROFILES_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}
const sharedStore = createSharedStoreAdapter({
  apiBase: typeof window !== "undefined" && typeof window.__NEIGHBOUR_API_BASE__ === "string"
    ? window.__NEIGHBOUR_API_BASE__
    : "",
  onSync: (ev) => {
    if (typeof document === "undefined") return;
    if (ev?.type === "error") {
      say(`Remote sync warning (${ev.action || "sync"} HTTP ${ev.status || "offline"}) — saved locally.`);
      return;
    }
    render();
  },
});

export const THEMES = new Set(["field", "bloom"]);
export const BUILTIN_PAGES = ["storefront", "stock", "checkout", "payment"];

export function slugifyShop(raw) {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 32);
  return clean || "myshop";
}

export function suggestTheme(text) {
  const value = String(text).toLowerCase();
  if (/\b(organic|local|food|grocery|groceries|fresh|farm|produce|basket|fruit|fruits|vegetable|bakery|drink|beverage|market|delivery|sauce|spice|savor|pantry|bread|cake|tea|cherry|orange|apple)\b/.test(value)) return "bloom";
  if (/\b(boutique|atelier|bold|banner|hero|grid|dark|drop|catalog|retail|craft|handmade|studio|modern|goods|item|vintage|clothing|cloth|clothy|rack|ceramic|ceramics|mug|mugs|pottery|upcycle|jacket|knit|editorial|layout)\b/.test(value)) return "field";
  return "";
}

export function centsFromPrice(raw) {
  const text = String(raw).trim().replace(/\s/g, "").replace(/^HK\$?/i, "").replace(/^HKD/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [dollars, fraction = ""] = text.split(".");
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > 999999) return null;
  return cents;
}

export function formatHkd(cents) {
  return new Intl.NumberFormat("en-HK", { style: "currency", currency: "HKD" }).format(cents / 100);
}

export function stockQty(raw) {
  if (!/^\d+$/.test(String(raw).trim())) return null;
  const qty = Number(raw);
  if (!Number.isSafeInteger(qty) || qty > 9999) return null;
  return qty;
}

export function orderTotalCents(row) {
  if (!row || typeof row !== "object") return 0;
  if (Number.isInteger(row.totalCents)) return row.totalCents;
  return Number(row.qty || 0) * Number(row.cents || 0);
}

export function sumCents(rows) {
  return rows.reduce((sum, row) => sum + orderTotalCents(row), 0);
}

/**
 * [P1 → P2/P3/P5/P6/P7/P8/AI] Normalize UI session into canonical contract actor.
 * AI-SCOPE: public-read
 */
export function toContractActor(session) {
  if (!session || !session.role) {
    return { role: "customer", userId: "guest", shopId: null };
  }
  const roleMap = {
    owner: "seller",
    seller: "seller",
    ngo: "ngo_admin",
    ngo_admin: "ngo_admin",
    customer: "customer",
    guest: "customer",
  };
  return {
    role: roleMap[session.role] || "customer",
    userId: session.id || session.userId || "guest",
    shopId: session.shopId || null,
  };
}

/**
 * [P1 → P2/P3/P4/P5/P6/P7/P8/AI] Canonical 3-role UI visibility matrix (Customer vs Shop Owner vs NGO Admin).
 * AI-SCOPE: public-read
 */
export function getRoleVisibility(roleOrSession) {
  const actor = typeof roleOrSession === "string"
    ? toContractActor({ role: roleOrSession })
    : toContractActor(roleOrSession);
  const r = actor.role;
  return Object.freeze({
    role: r,
    canSeeLiveStorefront: true,
    canSeeCustomerAi: true,
    canSeeLiveStockTab: r === "seller" || r === "ngo_admin",
    canSeeStudioNav: r === "seller",
    canSeeOwnerPreviewBar: r === "seller" || r === "ngo_admin",
    canSeeSellerCopilot: r === "seller",
    canSeeNgoConsole: r === "ngo_admin",
    canSeeStudioTools: r === "seller" || r === "ngo_admin",
  });
}

/**
 * [P1 → P2/P5/P7] Build the real deployed public customer URL for a shop slug.
 * AI-SCOPE: public-read
 */
export function publicShopUrl(slug) {
  const clean = encodeURIComponent(String(slug || "").trim());
  if (typeof window !== "undefined" && window.location && window.location.origin && window.location.origin !== "null") {
    return `${window.location.origin}${window.location.pathname}#/shop/${clean}`;
  }
  return `#/shop/${clean}`;
}

/**
 * [P2 → P1/P3/P5] Validate whether a shop draft is ready to publish for external customers.
 * AI-SCOPE: seller-scoped-read
 */
export function evaluatePublishReadiness(shop) {
  const title = String(shop?.design?.title || shop?.name || "").trim();
  const slug = String(shop?.slug || "").trim();
  const products = Array.isArray(shop?.products) ? shop.products : [];
  const sellableProducts = products.filter((p) => Number.isInteger(p.qty) && p.qty > 0 && Number.isInteger(p.cents) && p.cents >= 0);
  const pickup = String(shop?.design?.pickup || "").trim();
  const deliveryNote = String(shop?.design?.deliveryNote || "").trim();
  const methods = Array.isArray(shop?.design?.paymentMethods) ? shop.design.paymentMethods.filter(Boolean) : [];
  const hasCustomQr = Boolean(String(shop?.design?.qrPhotoUrl || "").trim());

  const checks = [
    { id: "identity", label: "Shop name & unique URL slug", passed: Boolean(title && slug), fixView: "design" },
    { id: "catalog", label: "At least 1 in-stock priced product", passed: sellableProducts.length >= 1, fixView: "products" },
    { id: "fulfilment", label: "Pickup schedule & delivery instructions", passed: Boolean(pickup && deliveryNote), fixView: "design" },
    { id: "payment", label: "At least 1 direct QR payment method enabled", passed: methods.length >= 1, fixView: "setup" },
    { id: "custom-qr", label: "Custom seller QR uploaded (recommended)", passed: hasCustomQr, optional: true, fixView: "setup" },
  ];
  const missing = checks.filter((c) => !c.optional && !c.passed);
  return { ready: missing.length === 0, checks, missing };
}

/**
 * [AI → P4] Extract controlled search tokens from an uploaded buyer photo filename.
 * AI-SCOPE: public-read
 */
export function extractPhotoSearchKeywords(filename = "") {
  const stem = String(filename || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .toLowerCase();
  const stop = new Set(["img", "image", "photo", "pic", "picture", "screenshot", "dsc", "pxl", "whatsapp", "copy", "final", "edit"]);
  return stem
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !stop.has(w))
    .slice(0, 6);
}

/**
 * [AI → P4] Classify an RGB pixel into a controlled TAG_TAXONOMY.color bucket.
 * AI-SCOPE: public-read
 */
export function classifyRgbToColorTag(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const sat = max === 0 ? 0 : delta / max;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;

  if (max < 36) return "black";
  if (sat < 0.2) {
    if (lum < 72) return "black";
    if (lum > 224) return "white";
    return "beige";
  }

  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue = Math.round(hue * 60);
  if (hue < 0) hue += 360;

  if (hue < 18 || hue >= 335) return (lum < 75 && sat < 0.75) ? "brown" : "red";
  if (hue < 48) return lum < 150 ? "brown" : "beige";
  if (hue < 75) return "yellow";
  if (hue < 170) return "green";
  if (hue < 265) return "blue";
  return "red";
}

/**
 * [AI → P4] Extract up to 2 dominant visual color tags from an uploaded photo on-device.
 * Never persists the photo. AI-SCOPE: public-read
 */
function extractDominantColorTags(file) {
  return new Promise((resolve) => {
    if (typeof FileReader === "undefined" || typeof Image === "undefined" || typeof document === "undefined") {
      resolve([]);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => resolve([]);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve([]);
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 24;
          canvas.height = 24;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve([]);
            return;
          }
          ctx.drawImage(img, 0, 0, 24, 24);
          const data = ctx.getImageData(0, 0, 24, 24).data;
          const counts = new Map();
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            const tag = classifyRgbToColorTag(data[i], data[i + 1], data[i + 2]);
            counts.set(tag, (counts.get(tag) || 0) + 1);
          }
          const sorted = [...counts.entries()]
            .filter(([tag]) => tag !== "white")
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([tag]) => tag);
          resolve(sorted);
        } catch {
          resolve([]);
        }
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

/**
 * [P2/P3/P5] Convert a validated image File into a durable compressed Data URL
 * so cover photos, product photos, and seller QRs survive reloads and JSON sync.
 * AI-SCOPE: not agent-exposed
 */
function fileToDurableImageDataUrl(file, maxDim = 720) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const rawUrl = String(reader.result || "");
      if (!rawUrl.startsWith("data:image/")) {
        reject(new Error("Invalid image data."));
        return;
      }
      if (typeof Image === "undefined" || typeof document === "undefined") {
        resolve(rawUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid or corrupt image file."));
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || 1) * scale));
          const hPx = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = hPx;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, hPx);
          const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
          const out = canvas.toDataURL(mime, 0.72);
          resolve(out.length < rawUrl.length ? out : rawUrl);
        } catch {
          reject(new Error("Could not process image file."));
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function catalogActor() {
  if (state.session?.role === "owner" && state.session.shopId) {
    return { role: "seller", userId: state.session.id, shopId: state.session.shopId };
  }
  return { role: state.role, userId: state.session?.id || "", shopId: current()?.id || "" };
}

function publicProduct(shop, product) {
  return decoratePublicProduct(shop, product);
}

function sellByBadge(product, prefix = "Best by") {
  if (!product?.sellBy) return null;
  const expired = isSellByExpired(product.sellBy);
  return h("span", { class: expired ? "fresh-date is-expired" : "fresh-date" }, [
    expired ? `Past sell-by ${product.sellBy}` : `${prefix} ${product.sellBy}`,
  ]);
}

function promoBadgeNode(shop, product) {
  const badge = publicProduct(shop, product).promoBadge;
  return badge ? h("span", { class: "promo-badge" }, [badge]) : null;
}

function priceLabel(shop, product) {
  const view = publicProduct(shop, product);
  if (view.effectiveCents !== view.cents) {
    return h("span", { class: "price-stack" }, [
      h("span", { class: "price num" }, [formatHkd(view.effectiveCents)]),
      h("span", { class: "price-was num" }, [formatHkd(view.cents)]),
    ]);
  }
  return h("span", { class: "price num" }, [formatHkd(view.cents)]);
}

/* =========================================================
   CURATED 2026 CATALOG SEEDS BY THEME & PRODUCT CATEGORY
   ========================================================= */
const CATALOG_SEEDS = {
  clothing: {
    name: "Clothy & Oak",
    slug: "clothysell",
    skin: "muji",
    heroPhoto: "./photos/japandi-cloth-hero.jpg",
    title: "Clothy & Oak",
    story: "Warm minimalist linen clothing, coffee ware, furniture & handmade craft.",
    pickup: "Sat & Sun 11:00–18:00 · Sham Shui Po Studio",
    deliveryFeeCents: 2500,
    deliveryNote: "Tracked local courier within 48 hours",
    products: [
      { id: "c-1", name: "Unbleached Linen Overshirt & Merino Set", category: "Apparel", cents: 24000, qty: 4, sellBy: "", photo: "./photos/japandi-cloth-linen.jpg", tags: ["apparel", "daily", "beige", "linen", "small-batch"], photoTags: ["apparel", "linen", "beige"] },
      { id: "c-2", name: "Speckled Stoneware Mug & Creamer Pitcher", category: "Coffee & Mugs", cents: 14800, qty: 7, sellBy: "", photo: "./photos/japandi-mug-cup.jpg", tags: ["mugs", "handmade", "daily", "beige", "stoneware"], photoTags: ["mugs", "stoneware", "beige"] },
      { id: "c-3", name: "Tailored Oatmeal Wool Blazer & Trousers", category: "Apparel", cents: 32000, qty: 2, sellBy: "", photo: "./photos/japandi-cloth-coat.jpg", tags: ["apparel", "beige", "wool", "small-batch"], photoTags: ["apparel", "wool", "beige"] },
      { id: "c-4", name: "Ribbed Oat-Glaze Coffee Dripper & Carafe", category: "Coffee & Mugs", cents: 21500, qty: 5, sellBy: "", photo: "./photos/japandi-mug-pour.jpg", tags: ["mugs", "handmade", "daily", "beige", "ceramic"], photoTags: ["mugs", "ceramic", "beige"] },
      { id: "c-5", name: "Tan Leather Slippers & Heavy Canvas Tote", category: "Home & Goods", cents: 16500, qty: 5, sellBy: "", photo: "./photos/japandi-cloth-tote.jpg", tags: ["carry", "daily", "brown", "leather", "canvas"], photoTags: ["carry", "leather", "canvas", "brown"] },
    ],
  },
  fruits: {
    name: "Trail & Harvest",
    slug: "trailharvest",
    skin: "nature",
    heroPhoto: "./photos/theme-nature-hike.jpg",
    title: "Trail & Harvest",
    story: "Outdoor hiking gear, organic farm greens & morning-picked seasonal fruit.",
    pickup: "Daily 09:00–17:00 · Yuen Long Farm & Trail Stand",
    deliveryFeeCents: 3000,
    deliveryNote: "Chilled same-day van delivery across Kowloon & HK Island",
    products: [
      { id: "f-1", name: "Waxed Sage Canvas Daypack & Steel Canteen", category: "Hiking & Outdoor", cents: 38000, qty: 5, sellBy: "", photo: "./photos/theme-nature-hike.jpg", tags: ["outdoor", "outdoor-trip", "green", "canvas", "steel"], photoTags: ["outdoor", "green", "canvas", "steel"] },
      { id: "f-2", name: "Sweet Basket Cherries & Strawberries Bowl", category: "Fresh Fruit", cents: 6800, qty: 14, sellBy: "2027-01-08", photo: "./photos/japandi-fruit-berries.jpg", description: "Morning-picked berries packed the same day.", tags: ["produce", "fresh", "vegetarian", "red", "local-farm"], photoTags: ["produce", "fresh", "red"] },
      { id: "f-3", name: "Leaf-On Valencia Oranges & Meyer Lemons", category: "Fresh Fruit", cents: 4800, qty: 18, sellBy: "2027-01-12", photo: "./photos/japandi-fruit-citrus.jpg", description: "Citrus from the Yuen Long orchard stand.", tags: ["produce", "fresh", "vegetarian", "yellow", "local-farm"], photoTags: ["produce", "fresh", "yellow"] },
      { id: "f-4", name: "Golden Conference Pears & Muscat Grapes", category: "Farm Produce", cents: 5800, qty: 9, sellBy: "2027-01-10", photo: "./photos/japandi-fruit-pears.jpg", tags: ["produce", "fresh", "vegetarian", "green", "local-farm"], photoTags: ["produce", "fresh", "green"] },
      { id: "f-5", name: "Orchard Figs, Apples & Morning Sourdough", category: "Farm Produce", cents: 6200, qty: 3, sellBy: "2027-01-06", photo: "./photos/japandi-fruit-figs.jpg", tags: ["produce", "bakery", "fresh", "seasonal", "local-farm"], photoTags: ["produce", "bakery", "fresh", "brown"] },
    ],
  },
  mugs: {
    name: "Kiln & Cup Studio",
    slug: "kilnandcup",
    skin: "muji",
    heroPhoto: "./photos/japandi-mug-hero.jpg",
    title: "Kiln & Cup Studio",
    story: "Small-batch wheel-thrown stoneware mugs, drippers & teaware.",
    pickup: "Fri–Sun 12:00–18:00 · Sheung Wan Pottery Bench",
    deliveryFeeCents: 2800,
    deliveryNote: "Padded eco-box courier delivery within 2–3 days",
    products: [
      { id: "m-1", name: "Speckled Stoneware Mug & Creamer Pitcher", category: "Daily Mugs", cents: 14800, qty: 7, sellBy: "", photo: "./photos/japandi-mug-cup.jpg", tags: ["mugs", "handmade", "daily", "beige", "stoneware"], photoTags: ["mugs", "stoneware", "beige"] },
      { id: "m-2", name: "Sand-Glazed Clay Teapot & Espresso Pair", category: "Teaware", cents: 26000, qty: 2, sellBy: "", photo: "./photos/japandi-mug-teapot.jpg", tags: ["mugs", "handmade", "gift", "beige", "ceramic"], photoTags: ["mugs", "ceramic", "clay", "beige"] },
      { id: "m-3", name: "Ribbed Oat-Glaze Coffee Dripper & Carafe", category: "Daily Mugs", cents: 21500, qty: 5, sellBy: "", photo: "./photos/japandi-mug-pour.jpg", tags: ["mugs", "handmade", "daily", "white", "ceramic"], photoTags: ["mugs", "ceramic", "white"] },
      { id: "m-4", name: "Charcoal Stoneware Matcha Bowl & Tumbler", category: "Studio Editions", cents: 19000, qty: 4, sellBy: "", photo: "./photos/japandi-mug-matcha.jpg", tags: ["mugs", "handmade", "black", "stoneware", "small-batch"], photoTags: ["mugs", "stoneware", "black"] },
    ],
  },
  mono: {
    name: "NOIR / FORM",
    slug: "noirform",
    skin: "mono",
    heroPhoto: "./photos/theme-mono-cool.jpg?v=30",
    title: "NOIR / FORM",
    story: "Sharp white, grey & black streetwear, architectural objects & matte gear.",
    pickup: "Thu–Sun 13:00–20:00 · Causeway Bay Studio",
    deliveryFeeCents: 2500,
    deliveryNote: "Express monochrome parcel within 24 hours",
    products: [
      { id: "mn-1", name: "Structured Charcoal & Chalk Technical Jacket", category: "Outerwear", cents: 42000, qty: 3, sellBy: "", photo: "./photos/theme-mono-cool.jpg?v=30", tags: ["apparel", "daily", "black", "grey", "small-batch"], photoTags: ["apparel", "black", "grey"] },
      { id: "mn-2", name: "Brushed Steel Studio Flask & Concrete Tray", category: "Objects", cents: 19000, qty: 6, sellBy: "", photo: "./photos/theme-mono-gear.jpg", tags: ["handmade", "gift", "black", "steel"], photoTags: ["steel", "black", "grey"] },
      { id: "mn-3", name: "Architectural Matte Shell Parka", category: "Outerwear", cents: 34000, qty: 2, sellBy: "", photo: "./photos/theme-mono-parka.jpg", tags: ["apparel", "grey", "black", "small-batch"], photoTags: ["apparel", "black", "grey"] },
      { id: "mn-4", name: "Heavyweight Charcoal Studio Tote & Flask", category: "Carry", cents: 16500, qty: 8, sellBy: "", photo: "./photos/theme-mono-tote.jpg", tags: ["carry", "daily", "black", "grey", "canvas"], photoTags: ["carry", "canvas", "black", "grey"] },
    ],
  },
  holiday: {
    name: "Pine & Ribbon Gifts",
    slug: "pineribbon",
    skin: "holiday",
    heroPhoto: "./photos/theme-holiday-xmas.jpg",
    title: "Pine & Ribbon Gifts",
    story: "Seasonal Christmas gift boxes, winter hampers, spiced bakes & handmade mugs.",
    pickup: "Daily 11:00–19:00 · Tsim Sha Tsui Festive Pop-up",
    deliveryFeeCents: 3500,
    deliveryNote: "Gift-wrapped scheduled holiday courier",
    products: [
      { id: "h-1", name: "Hand-Wrapped Pine & Cranberry Gift Hamper", category: "Gift Boxes", cents: 28800, qty: 12, sellBy: "2027-01-15", photo: "./photos/theme-holiday-xmas.jpg", tags: ["gift", "christmas", "seasonal", "red", "green"], photoTags: ["christmas", "gift", "red", "green"] },
      { id: "h-2", name: "Winter Stoneware Cocoa Mug Duo", category: "Festive Mugs", cents: 16800, qty: 9, sellBy: "", photo: "./photos/theme-holiday-cocoa.jpg", tags: ["mugs", "ceramic", "stoneware", "christmas", "gift", "green"], photoTags: ["mugs", "ceramic", "green", "christmas"] },
      { id: "h-3", name: "Holiday Gingerbread, Figs & Sourdough Box", category: "Seasonal Food", cents: 12800, qty: 5, sellBy: "2027-01-14", photo: "./photos/theme-holiday-bakes.jpg", tags: ["bakery", "christmas", "fresh", "gift", "seasonal"], photoTags: ["bakery", "christmas", "gift", "brown"] },
      { id: "h-4", name: "Cozy Ribbed Merino Gift Cardigan", category: "Winter Knits", cents: 24500, qty: 2, sellBy: "", photo: "./photos/theme-holiday-knit.jpg", tags: ["apparel", "wool", "christmas", "gift", "red"], photoTags: ["apparel", "wool", "red", "white"] },
    ],
  },
  water: {
    name: "Tide & Catch",
    slug: "tidecatch",
    skin: "water",
    heroPhoto: "./photos/theme-water-ocean.jpg",
    title: "Tide & Catch",
    story: "Fresh coastal fish on ice, chilled seafood boxes & waterproof water-sport gear.",
    pickup: "Daily 08:00–16:00 · Sai Kung Pier Counter",
    deliveryFeeCents: 4000,
    deliveryNote: "Insulated ice-pack van delivery within 3 hours",
    products: [
      { id: "w-1", name: "Morning Pier Sea Bream, Tiger Prawns & Oysters", category: "Fresh Catch", cents: 22800, qty: 8, sellBy: "2027-01-04", photo: "./photos/theme-water-ocean.jpg", tags: ["seafood", "fresh", "blue"], photoTags: ["seafood", "fresh", "blue"] },
      { id: "w-2", name: "Waterproof Coastal Drybag & Cobalt Reef Fins", category: "Water Sports", cents: 31000, qty: 4, sellBy: "", photo: "./photos/theme-water-gear.jpg", tags: ["outdoor", "water-sports", "outdoor-trip", "blue"], photoTags: ["water-sports", "outdoor", "blue"] },
      { id: "w-3", name: "Nautical Navy Pier Canvas Tote & Steel Flask", category: "Water Sports", cents: 18500, qty: 9, sellBy: "", photo: "./photos/theme-water-tote.jpg", tags: ["carry", "outdoor-trip", "blue", "canvas", "steel"], photoTags: ["carry", "canvas", "blue"] },
      { id: "w-4", name: "Sai Kung Chilled Sashimi & Oyster Ice Box", category: "Fresh Catch", cents: 26800, qty: 6, sellBy: "2027-01-04", photo: "./photos/theme-water-sashimi.jpg", tags: ["seafood", "fresh", "blue"], photoTags: ["seafood", "fresh", "white"] },
    ],
  },
  cartoon: {
    name: "Doodle Pop Corner",
    slug: "doodlepop",
    skin: "cartoon",
    heroPhoto: "./photos/theme-cartoon-pop.jpg",
    title: "Doodle Pop Corner",
    story: "Playful illustrated stickers, plush keychains, character mugs & indie prints.",
    pickup: "Wed–Sun 12:00–19:00 · Mong Kok Maker Stall",
    deliveryFeeCents: 2000,
    deliveryNote: "Flat-rate local mail or SF Locker within 48 hours",
    products: [
      { id: "ct-1", name: "Bunny & Black Cat Vinyl Sticker Sheet Set", category: "Stickers", cents: 4500, qty: 32, sellBy: "", photo: "./photos/theme-cartoon-pop.jpg", tags: ["stickers", "gift", "pastel", "paper", "small-batch"], photoTags: ["stickers", "pastel", "yellow"] },
      { id: "ct-2", name: "Fluffy Penguin & Dino Plush Bag Charm", category: "Plush & Toys", cents: 9800, qty: 11, sellBy: "", photo: "./photos/theme-cartoon-plush.jpg", tags: ["handmade", "gift", "pastel", "yellow", "green"], photoTags: ["handmade", "pastel", "yellow"] },
      { id: "ct-3", name: "Illustrated Pastel Character Ceramic Mug", category: "Character Mugs", cents: 13800, qty: 2, sellBy: "", photo: "./photos/theme-cartoon-mug.jpg", tags: ["mugs", "ceramic", "gift", "pastel", "blue"], photoTags: ["mugs", "ceramic", "blue", "yellow"] },
      { id: "ct-4", name: "Risograph Pop Art Postcard Pack (6 pcs)", category: "Art Prints", cents: 6800, qty: 19, sellBy: "", photo: "./photos/theme-cartoon-prints.jpg", tags: ["stickers", "paper", "gift", "blue", "yellow"], photoTags: ["paper", "blue", "yellow", "pastel"] },
    ],
  },
  pet: {
    name: "Paws & Biscuits",
    slug: "pawsbiscuits",
    skin: "pet",
    heroPhoto: "./photos/theme-pet-paws.jpg",
    title: "Paws & Biscuits",
    story: "Handmade woven cat & dog beds, ceramic pet bowls, braided leashes & baked treats.",
    pickup: "Tue–Sun 11:00–19:00 · Kennedy Town Pet Corner",
    deliveryFeeCents: 2500,
    deliveryNote: "Local pet-friendly courier within 48 hours",
    products: [
      { id: "pt-1", name: "Hand-Woven Cotton Rope Cat & Shiba Bed", category: "Beds & Mats", cents: 26800, qty: 4, sellBy: "", photo: "./photos/theme-pet-paws.jpg", tags: ["pet", "handmade", "cotton", "beige", "home"], photoTags: ["pet", "cotton", "beige"] },
      { id: "pt-2", name: "Speckled Sage & Blush Ceramic Pet Bowl", category: "Bowls", cents: 11800, qty: 12, sellBy: "", photo: "./photos/theme-pet-bowl.jpg", tags: ["pet", "handmade", "ceramic", "green", "pastel"], photoTags: ["pet", "ceramic", "green", "pastel"] },
      { id: "pt-3", name: "Small-Batch Pumpkin & Oat Dog Biscuits Jar", category: "Treats", cents: 7800, qty: 15, sellBy: "2027-01-18", photo: "./photos/theme-pet-treats.jpg", tags: ["pet", "bakery", "fresh", "small-batch", "brown"], photoTags: ["pet", "bakery", "brown"] },
      { id: "pt-4", name: "Soft Braided Cotton Walk Leash (Brass Clip)", category: "Walk Gear", cents: 14500, qty: 2, sellBy: "", photo: "./photos/theme-pet-leash.jpg", tags: ["pet", "handmade", "cotton", "brass", "beige"], photoTags: ["pet", "cotton", "brass", "beige"] },
    ],
  },
  handmade: {
    name: "Mud & Charm Craft",
    slug: "mudandcharm",
    skin: "terracotta",
    heroPhoto: "./photos/craft-handmade-amulet.jpg",
    title: "Mud & Charm Craft",
    story: "Small-batch Hong Kong craft bench making wheel-thrown mud stoneware mugs, hand-carved lucky amulets, pressed botanical earrings, hammered stacking rings, and beeswax candles.",
    pickup: "Wed–Sun 12:00–19:00 · Sham Shui Po Craft Bench (Free Pickup)",
    deliveryFeeCents: 2500,
    deliveryNote: "Padded recycled craft box courier within 48 hours",
    products: [
      { id: "hc-1", name: "Hand-Carved Peachwood Lucky Amulet & Brass Bell", category: "Amulets & Charms", cents: 16800, qty: 8, sellBy: "", photo: "./photos/craft-handmade-amulet.jpg", tags: ["handmade", "amulet", "wood", "brass", "gift", "elder-made", "small-batch"], photoTags: ["amulet", "wood", "brass", "red", "beige"] },
      { id: "hc-2", name: "Pressed Fern Botanical Resin Drop Earrings", category: "Handmade Jewelry", cents: 14500, qty: 6, sellBy: "", photo: "./photos/craft-handmade-earrings.jpg", tags: ["handmade", "earrings", "jewelry", "resin", "brass", "green", "gift", "small-batch"], photoTags: ["earrings", "jewelry", "green", "beige"] },
      { id: "hc-3", name: "Hammered Sterling Silver & Brass Stacking Rings (Set of 3)", category: "Handmade Jewelry", cents: 24800, qty: 2, sellBy: "", photo: "./photos/craft-handmade-rings.jpg", tags: ["handmade", "rings", "jewelry", "silver", "brass", "gift", "small-batch"], photoTags: ["rings", "jewelry", "silver", "brass", "beige"] },
      { id: "hc-4", name: "Hand-Thrown Raw Mud Stoneware Mug", category: "Mud Pottery", cents: 15800, qty: 9, sellBy: "", photo: "./photos/japandi-mug-cup.jpg", tags: ["handmade", "mugs", "clay", "ceramic", "stoneware", "daily", "beige", "small-batch"], photoTags: ["mugs", "clay", "stoneware", "beige"] },
      { id: "hc-5", name: "Indigo Shibori Linen Pouch & Beeswax Stoneware Candle", category: "Home & Carry", cents: 19200, qty: 5, sellBy: "", photo: "./photos/craft-shibori-candle.jpg", tags: ["handmade", "candle", "carry", "home", "wax", "linen", "blue", "gift", "small-batch"], photoTags: ["candle", "carry", "blue", "stoneware"] },
      { id: "hc-6", name: "Charcoal Mud Matcha Bowl & Incense Rest", category: "Mud Pottery", cents: 18500, qty: 3, sellBy: "", photo: "./photos/japandi-mug-matcha.jpg", tags: ["handmade", "mugs", "clay", "stoneware", "black", "home", "small-batch"], photoTags: ["mugs", "clay", "black"] },
    ],
  },
};

/* =========================================================
   TWO-DIRECTION THEME SYSTEM:
   1) "layout"  = Layout / Design-Facing (Editorial Runway Rail vs. Gallery Bento Grid)
   2) "product" = Style & Category Themes (7 Distinct Moods: Muji, Nature, Monochrome, Holiday, Water, Cartoon, Pet)
   ========================================================= */
const PRESET_GALLERY = [
  {
    key: "layout-showroom",
    axis: "layout",
    skin: "muji",
    themeId: "field",
    variant: "rail",
    niche: "clothing",
    eyebrow: "Layout 01 · Horizontal Lookbook Rail",
    name: "Editorial Runway Rail",
    tagline: "Centered header + horizontal 4:5 lookbook rail + floating category dock",
    coverPhoto: "./photos/japandi-cloth-hero.jpg",
    secondaryPhoto: "./photos/japandi-cloth-linen.jpg",
    mobilePhoto: "./photos/japandi-cloth-knit.jpg",
    tags: ["Horizontal Photo Rail", "Category Pill Snap", "Manus Lookbook Style"],
    note: "Layout-first architecture: tall portrait photos glide horizontally along a quiet track with floating category pills underneath.",
    prompt: "Design a horizontal lookbook store with smooth category pill scrolling and direct QR checkout.",
  },
  {
    key: "layout-bento",
    axis: "layout",
    skin: "nature",
    themeId: "bloom",
    variant: "split",
    niche: "fruits",
    eyebrow: "Layout 02 · 50/50 Split Bento Hero",
    name: "Split Hero & Fresh Grid",
    tagline: "Left story panel + right full-height photo + 3-column product cards",
    coverPhoto: "./photos/theme-nature-hike.jpg",
    secondaryPhoto: "./photos/japandi-fruit-berries.jpg",
    mobilePhoto: "./photos/japandi-fruit-citrus.jpg",
    tags: ["50/50 Split Hero", "3-Column Grid", "Shopify Savor Style"],
    note: "Layout-first architecture: pairs a structured copy-and-CTA hero block beside a full-bleed lifestyle photo and 3-column catalog.",
    prompt: "Create a structured 50/50 split-hero storefront with 4:3 product cards, stock pills, and direct QR payment.",
  },
  {
    key: "layout-editorial",
    axis: "layout",
    skin: "mono",
    themeId: "bloom",
    variant: "editorial",
    niche: "mono",
    eyebrow: "Layout 03 · Full-Bleed Magazine Banner",
    name: "Panoramic Editorial Showcase",
    tagline: "Edge-to-edge panoramic hero banner + overlaid headline + gallery row",
    coverPhoto: "./photos/theme-mono-cool.jpg?v=30",
    secondaryPhoto: "./photos/theme-mono-parka.jpg",
    mobilePhoto: "./photos/theme-mono-tote.jpg",
    tags: ["Full-Bleed Hero Banner", "Overlaid Headline", "Shopify Prestige Style"],
    note: "Layout-first architecture: leads with one bold panoramic photograph spanning 100% width, followed by an airy collection row.",
    prompt: "Build a panoramic editorial magazine storefront with a full-bleed hero banner and minimalist product showcase.",
  },
  {
    key: "layout-catalog",
    axis: "layout",
    skin: "pet",
    themeId: "bloom",
    variant: "catalog",
    niche: "pet",
    eyebrow: "Layout 04 · Quick-Shop Storefront Grid",
    name: "Instant Catalog & Ticker",
    tagline: "Top announcement ticker + category chips + immediate 4-column shop grid",
    coverPhoto: "./photos/theme-pet-paws.jpg",
    secondaryPhoto: "./photos/theme-pet-bowl.jpg",
    mobilePhoto: "./photos/theme-pet-leash.jpg",
    tags: ["Top Announcement Bar", "Instant 4-Col Grid", "Shopify Tinker Style"],
    note: "Layout-first architecture: skips the tall banner so buyers see categories, prices, and quick-add products immediately above the fold.",
    prompt: "Create a fast quick-shop catalog store with a top announcement bar, category chips, and instant 4-column product grid.",
  },
  {
    key: "style-muji",
    axis: "product",
    skin: "muji",
    themeId: "field",
    variant: "rail",
    niche: "clothing",
    eyebrow: "Theme 01 · Muji Warm Minimalist · Runway Rail",
    name: "Muji Craft, Clothing & Coffee",
    tagline: "Warm alabaster & oak for furniture, linen clothing, coffee gear & handmade mugs",
    coverPhoto: "./photos/japandi-mug-hero.jpg",
    secondaryPhoto: "./photos/japandi-cloth-linen.jpg",
    mobilePhoto: "./photos/japandi-mug-cup.jpg",
    tags: ["Furniture & Home", "Clothing & Linen", "Coffee & Handmade Mugs"],
    note: "Sunlit warm minimalism with blonde oak, plaster, and matte stoneware tones—uses the horizontal Runway Rail layout.",
    prompt: "Build a Muji warm minimalist shop for handmade stoneware mugs, coffee drippers, linen clothing, and wooden home goods.",
  },
  {
    key: "style-nature",
    axis: "product",
    skin: "nature",
    themeId: "bloom",
    variant: "split",
    niche: "fruits",
    eyebrow: "Theme 02 · Nature & Harvest · 50/50 Split",
    name: "Outdoor, Hiking & Fresh Farm",
    tagline: "Botanical sage & moss for hiking gear, veggies, fresh fruits & farm stands",
    coverPhoto: "./photos/theme-nature-hike.jpg",
    secondaryPhoto: "./photos/japandi-fruit-berries.jpg",
    mobilePhoto: "./photos/japandi-fruit-citrus.jpg",
    tags: ["Outdoor & Hiking", "Veggies & Fresh Fruits", "Best-By Dates"],
    note: "Fresh daylight greens and harvest badges using the 50/50 Split Hero layout for trail packs, veggies, and orchard fruit.",
    prompt: "Launch a nature-style shop for outdoor hiking packs, organic farm vegetables, and morning-picked fresh fruits with sell-by dates.",
  },
  {
    key: "style-mono",
    axis: "product",
    skin: "mono",
    themeId: "bloom",
    variant: "editorial",
    niche: "mono",
    eyebrow: "Theme 03 · Monochrome Cool · Full-Bleed Editorial",
    name: "White, Grey & Black Studio",
    tagline: "Brushed steel, concrete grey & matte black for sleek everyday gear & objects",
    coverPhoto: "./photos/theme-mono-cool.jpg?v=30",
    secondaryPhoto: "./photos/theme-mono-parka.jpg",
    mobilePhoto: "./photos/theme-mono-tote.jpg",
    tags: ["White / Concrete / Steel", "Panoramic Hero", "Architectural Cool"],
    note: "Sleek architectural minimalism in white, brushed silver, concrete grey, and matte black—uses the Full-Bleed Editorial layout.",
    prompt: "Create a cool monochrome white, grey, and black concept store for minimalist jackets, matte vessels, and studio carry goods.",
  },
  {
    key: "style-holiday",
    axis: "product",
    skin: "holiday",
    themeId: "bloom",
    variant: "editorial",
    niche: "holiday",
    eyebrow: "Theme 04 · Holiday & Festival · Panoramic Banner",
    name: "Christmas & Seasonal Gifts",
    tagline: "Modern pine green & cranberry for Christmas hampers, festive bakes & gift boxes",
    coverPhoto: "./photos/theme-holiday-xmas.jpg",
    secondaryPhoto: "./photos/theme-holiday-cocoa.jpg",
    mobilePhoto: "./photos/theme-holiday-bakes.jpg",
    tags: ["Christmas & Festivals", "Gift Hampers", "Scheduled Delivery"],
    note: "Refined 2026 Scandinavian festive styling with evergreen pine, cranberry accents, and panoramic gift-box showcase.",
    prompt: "Build a Christmas holiday gift box and seasonal hamper shop with pine-and-cranberry styling and scheduled courier delivery.",
  },
  {
    key: "style-water",
    axis: "product",
    skin: "water",
    themeId: "bloom",
    variant: "split",
    niche: "water",
    eyebrow: "Theme 05 · Ocean & Water Tone · 50/50 Split",
    name: "Water Sports & Fresh Catch",
    tagline: "Crisp coastal ice & ocean navy for surf/dive gear and fresh chilled fish",
    coverPhoto: "./photos/theme-water-ocean.jpg",
    secondaryPhoto: "./photos/theme-water-gear.jpg",
    mobilePhoto: "./photos/theme-water-tote.jpg",
    tags: ["Water Sports & Surf", "Fresh Fish & Seafood", "Chilled Ice Delivery"],
    note: "Cool ocean clarity using the 50/50 Split Hero for coastal water-sport gear, wet-market fish stalls, and chilled seafood.",
    prompt: "Create a water-tone storefront for fresh coastal fish, chilled seafood packs, and waterproof water-sport drybags.",
  },
  {
    key: "style-cartoon",
    axis: "product",
    skin: "cartoon",
    themeId: "field",
    variant: "catalog",
    niche: "cartoon",
    eyebrow: "Theme 06 · Playful Cartoon Pop · Quick-Shop Grid",
    name: "Cartoon, Stickers & Indie Toys",
    tagline: "Cheerful ink-outlined pop cards for illustrated merch, plushies & gifts",
    coverPhoto: "./photos/theme-cartoon-pop.jpg",
    secondaryPhoto: "./photos/theme-cartoon-plush.jpg",
    mobilePhoto: "./photos/theme-cartoon-mug.jpg",
    tags: ["Bold 2px Ink Outlines", "Stickers & Plushies", "Instant Pop Grid"],
    note: "Bright Korean/Japanese indie-illustrator energy with sunny yellow announcement ticker and crisp 2px ink-framed Quick-Shop grid.",
    prompt: "Build a fun cartoon-style shop selling cute illustrated stickers, plush keychains, character mugs, and art prints.",
  },
  {
    key: "style-pet",
    axis: "product",
    skin: "pet",
    themeId: "bloom",
    variant: "catalog",
    niche: "pet",
    eyebrow: "Theme 07 · Animal & Pet Corner · Quick-Shop Grid",
    name: "Paws, Cats & Dogs Boutique",
    tagline: "Friendly biscuit & terracotta warmth for pet beds, bowls, leashes & treats",
    coverPhoto: "./photos/theme-pet-paws.jpg",
    secondaryPhoto: "./photos/theme-pet-bowl.jpg",
    mobilePhoto: "./photos/theme-pet-treats.jpg",
    tags: ["Cats & Dogs", "Handmade Pet Beds", "Instant Browse Grid"],
    note: "Approachable neighbourhood pet-shop warmth using the Quick-Shop Grid so pet owners jump straight into beds, bowls, and treats.",
    prompt: "Launch a warm pet shop for cats and dogs with handmade woven beds, ceramic bowls, braided leashes, and baked treat jars.",
  },
];

const THEME_LIST = [
  { id: "field", name: "Editorial Runway Rail (Design-Facing)" },
  { id: "bloom", name: "Gallery Bento Grid (Product-Facing)" },
];

function demoSellerQrDataUrl(label) {
  const safe = String(label || "Seller QR").replace(/[<>&"]/g, "").slice(0, 28);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180" role="img" aria-label="${safe}"><rect width="180" height="180" rx="14" fill="#ffffff"/><rect x="14" y="14" width="44" height="44" rx="6" fill="none" stroke="#111318" stroke-width="8"/><rect x="26" y="26" width="20" height="20" rx="2" fill="#111318"/><rect x="122" y="14" width="44" height="44" rx="6" fill="none" stroke="#111318" stroke-width="8"/><rect x="134" y="26" width="20" height="20" rx="2" fill="#111318"/><rect x="14" y="122" width="44" height="44" rx="6" fill="none" stroke="#111318" stroke-width="8"/><rect x="26" y="134" width="20" height="20" rx="2" fill="#111318"/><path d="M74 22h12v12H74zm24 0h12v24H98zM74 46h12v24H74zm0 36h24v12H74zm36-12h12v24h-12zm24 12h24v12h-24zm-60 24h12v12H74zm24 0h24v12H98zm36 12h24v12h-24zm-60 24h24v12H74zm36 0h12v24h-12zm24 12h24v12h-24zM22 74h24v12H22zm12 24h24v12H34z" fill="#111318"/><rect x="66" y="72" width="48" height="24" rx="6" fill="#111318"/><text x="90" y="88" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="700" fill="#ffffff">0% FEE</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createDefaultShops() {
  const s1 = shopSeedFromNiche("seller1", "clothing", "field", "rail-shelf", "published");
  s1.onboarded = true;
  s1.ownerEmail = "owner1@clothyoak.hk";
  s1.design.qrPhotoUrl = demoSellerQrDataUrl("Clothy & Oak PayMe / FPS");
  s1.sellerPromos = [{
    promoId: "promo-s1-mugs",
    shopId: "seller1",
    title: "Studio mug week",
    badge: "10% off mugs",
    percentOff: 10,
    productIds: ["c-2", "c-4"],
    startsOn: "",
    endsOn: "2027-01-31",
    active: true,
  }];
  s1.published = snapshotPublished(s1);

  const s2 = shopSeedFromNiche("seller2", "water", "bloom", "split-left", "draft", { includeDemoActivity: false });
  s2.onboarded = false;
  s2.ownerEmail = "owner2@newmaker.hk";
  s2.name = "My Neighbourhood Shop";
  s2.slug = "myshop2";
  s2.design.title = "";
  s2.design.story = "";

  const demoCraft = shopSeedFromNiche("demo-craft", "handmade", "bloom", "story-sidebar", "published");
  demoCraft.onboarded = true;
  demoCraft.ownerEmail = "owner-mud@mudandcharm.hk";
  demoCraft.design.qrPhotoUrl = demoSellerQrDataUrl("Mud & Charm PayMe / FPS");
  demoCraft.sales = [
    { ref: "NGO-2011", product: "Hand-Carved Peachwood Lucky Amulet & Brass Bell", qty: 2, cents: 16800, method: "PayMe", status: "seller_confirmed" },
    { ref: "NGO-2012", product: "Pressed Fern Botanical Resin Drop Earrings", qty: 1, cents: 14500, method: "FPS", status: "seller_confirmed" },
  ];
  demoCraft.published = snapshotPublished(demoCraft);

  ensureShopCatalog(s1);
  ensureShopCatalog(s2);
  ensureShopCatalog(demoCraft);
  if (s1.published) ensureShopCatalog(s1.published);
  if (demoCraft.published) ensureShopCatalog(demoCraft.published);

  return { seller1: s1, seller2: s2, "demo-craft": demoCraft };
}

const state = {
  session: null,
  role: "guest",
  view: "login",
  directionAxis: "all",
  showcaseNiche: "clothing",
  tplTab: "storefront",
  railCat: 0,
  storeCat: "",
  inspectKey: "",
  inspectOverride: null,
  active: "seller1",
  liveSlug: "",
  previewShop: null,
  confirmRemove: "",
  productFilter: "all",
  productSearch: "",
  confirmDeleteSku: "",
  confirmDeletePromo: "",
  editingProductId: "",
  pendingProductPhoto: "",
  orderFilter: "all",
  copiedUrl: false,
  publishError: "",
  storageWarning: "",
  uploadingMedia: false,
  onboardDraftName: "",
  loginError: "",
  brief: "",
  suggestionKey: "",
  briefAdvice: null,
  aiOpen: false,
  shopAiByShop: {},
  cartsByShop: loadPersistedCarts(),
  storeRequests: [
    {
      id: "req-kilnandcup",
      name: "Kiln & Cup Studio",
      slug: "kilnandcup",
      niche: "mugs",
      applicantName: "May Lam",
      applicantEmail: "may@kilnandcup.hk",
      note: "Small-batch Sheung Wan stoneware mugs, drippers & teaware.",
      submittedAt: "2026-12-30",
      status: "pending",
    },
    {
      id: "req-trailharvest",
      name: "Trail & Harvest",
      slug: "trailharvest",
      niche: "fruit",
      applicantName: "Ken Chan",
      applicantEmail: "ken@trailharvest.hk",
      note: "Yuen Long local orchard fruit, farm produce & outdoor packs.",
      submittedAt: "2026-12-31",
      status: "pending",
    },
  ],
  aiMode: "customer",
  aiBusy: false,
  sessionEpoch: 0,
  seededDemoCraft: true,
  themeSearch: "",
  moodSkin: "",
  shopCategory: "",
  shopQuery: "",
  shopFocusProductId: "",
  shopInStockOnly: false,
  shopSort: "featured",
  productDetailShopId: "",
  productDetailProductId: "",
  productDetailQty: 1,
  aiMessages: [
    {
      role: "assistant",
      reply: "Hi! Switch between Customer Shopping (product suggestions across published shops) and Shop Owner Copilot (build your shop theme/layout/story draft or check stock & confirmed sales).",
      cards: [],
      draftPatch: null,
      report: null,
      toolsUsed: [],
      source: "local",
    },
  ],
  shops: createDefaultShops(),
};

function defaultAiWelcome() {
  return [
    {
      role: "assistant",
      reply: "Hi! Switch between Customer Shopping (product suggestions across published shops) and Shop Owner Copilot (build your shop theme/layout/story draft or check stock & confirmed sales).",
      cards: [],
      draftPatch: null,
      report: null,
      toolsUsed: [],
      source: "local",
    },
  ];
}

function resetShopBrowseFilters() {
  state.shopCategory = "";
  state.shopQuery = "";
  state.shopFocusProductId = "";
  state.shopInStockOnly = false;
  state.shopSort = "featured";
  state.railCat = 0;
}

function resetSessionTransientState() {
  state.sessionEpoch += 1;
  state.aiBusy = false;
  state.uploadingMedia = false;
  state.publishError = "";
  state.storageWarning = "";
  state.pendingProductPhoto = "";
  state.aiMessages = defaultAiWelcome();
  state.aiMode = state.role === "owner" ? "seller" : "customer";
  state.brief = "";
  state.suggestionKey = "";
  state.briefAdvice = null;
  resetShopBrowseFilters();
}

let persistTimer = 0;
let pagehideBound = false;
function schedulePersistState() {
  if (typeof window === "undefined") return;
  if (!pagehideBound) {
    pagehideBound = true;
    window.addEventListener("pagehide", () => {
      if (persistTimer) persistState();
    });
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = 0;
    persistState();
  }, 240);
}

function persistState() {
  if (typeof window === "undefined") return true;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = 0;
  }
  const ok = savePersistedStudio({
    session: state.session,
    shops: state.shops,
    storeRequests: state.storeRequests,
    orderTrackingTokens: Array.from(orderTrackingTokens.entries()),
    seededDemoCraft: state.seededDemoCraft,
  });
  state.storageWarning = ok
    ? ""
    : "Browser storage is full — use smaller photos so changes save reliably.";
  return ok;
}

function hydrateState() {
  const saved = loadPersistedStudio();
  if (!saved) return;
  if (saved.shops && typeof saved.shops === "object" && Object.keys(saved.shops).length) {
    state.shops = saved.shops;
    const defaults = createDefaultShops();
    // One-time migration for older saved states: add demo-craft once without restoring deleted shops later.
    if (!saved.seededDemoCraft && !state.shops["demo-craft"]) {
      const usedSlugs = new Set(Object.values(state.shops).map((s) => s.slug));
      if (!usedSlugs.has(defaults["demo-craft"].slug)) {
        state.shops["demo-craft"] = defaults["demo-craft"];
      }
    }
    state.seededDemoCraft = true;

    // Migrate existing demo shops cleanly without overwriting seller edits
    for (const [sid, shop] of Object.entries(state.shops)) {
      if (!shop || typeof shop !== "object") continue;
      if ((sid === "seller1" || sid === "demo-craft") && shop.design && !shop.design.qrPhotoUrl && defaults[sid]?.design?.qrPhotoUrl) {
        shop.design.qrPhotoUrl = defaults[sid].design.qrPhotoUrl;
        if (shop.published && shop.published.design && !shop.published.design.qrPhotoUrl) {
          shop.published.design.qrPhotoUrl = defaults[sid].design.qrPhotoUrl;
        }
      }
      if (sid === "demo-craft" && shop.ownerEmail === "demo@mudandcharm.hk") {
        shop.ownerEmail = "owner-mud@mudandcharm.hk";
      }
      ensureShopCatalog(shop);
      if (shop.published) {
        ensureShopCatalog(shop.published);
        if ("salesCounts" in shop.published) {
          delete shop.published.salesCounts;
        }
        if (!Array.isArray(shop.published.popularProductIds)) {
          shop.published.popularProductIds = snapshotPublished(shop).popularProductIds;
        }
        if (!shop.published.shopId) shop.published.shopId = shop.id || sid;
      }
    }
  }
  if (Array.isArray(saved.storeRequests)) {
    state.storeRequests = saved.storeRequests;
  }
  if (Array.isArray(saved.orderTrackingTokens)) {
    orderTrackingTokens.clear();
    for (const entry of saved.orderTrackingTokens) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && entry[1] && typeof entry[1] === "object") {
        orderTrackingTokens.set(entry[0], entry[1]);
      }
    }
  }
  if (saved.session && saved.session.id) {
    const acc = findDemoAccount(saved.session.id);
    if (acc) {
      applyAccountSession(acc, { keepView: false });
    } else if (saved.session.role === "owner" && saved.session.shopId && state.shops[saved.session.shopId]) {
      applyAccountSession(saved.session, { keepView: false });
    }
  }
}

function applyAccountSession(account, { keepView = false } = {}) {
  // Security: never establish an owner session if their shop was removed by NGO Admin
  if (account.role === "owner" && (!account.shopId || !state.shops[account.shopId])) {
    state.session = null;
    state.role = "guest";
    resetSessionTransientState();
    state.loginError = "This shop account is no longer active or was removed by 2003 NGO.";
    return false;
  }
  state.session = {
    id: account.id,
    email: account.email,
    role: account.role,
    shopId: account.shopId,
    displayName: account.displayName,
    badge: account.badge,
  };
  state.role = account.role;
  state.loginError = "";
  state.editingProductId = "";
  state.confirmDeleteProduct = "";
  state.confirmDeletePromo = "";
  state.pendingProductPhoto = "";
  resetSessionTransientState();
  if (account.role === "owner" && account.shopId && state.shops[account.shopId]) {
    state.active = account.shopId;
    const shop = state.shops[account.shopId];
    if (!keepView) state.view = defaultOwnerLandingView(shop);
  } else if (account.role === "ngo") {
    if (!keepView) state.view = "shops";
  } else if (account.role === "customer") {
    if (!keepView) {
      state.view = "live-shop";
      if (!state.liveSlug) state.liveSlug = "clothysell";
    }
  }
  return true;
}

function signOutSession() {
  state.session = null;
  state.role = "guest";
  state.view = "login";
  state.previewShop = null;
  state.confirmRemove = "";
  resetSessionTransientState();
  closeInspect();
  syncHash();
  persistState();
  say("Signed out.");
  render();
}

function buildSalesCounts(shop) {
  const counts = {};
  const products = shop.products || [];
  for (const s of shop.sales || []) {
    const qty = Number(s.qty || 1);
    if (s.productId) {
      counts[`id:${s.productId}`] = (counts[`id:${s.productId}`] || 0) + qty;
    }
    const nameKey = String(s.product || "").trim().toLowerCase();
    if (nameKey) {
      counts[`name:${nameKey}`] = (counts[`name:${nameKey}`] || 0) + qty;
      const match = products.find((p) => String(p.name || "").trim().toLowerCase() === nameKey);
      if (match && !s.productId) {
        counts[`id:${match.id}`] = (counts[`id:${match.id}`] || 0) + qty;
      }
    }
  }
  return counts;
}

function snapshotPublished(shop) {
  const counts = buildSalesCounts(shop);
  // Privacy: publish anonymized popularity order only (never raw seller sales counts)
  const popularProductIds = [...(shop.products || [])]
    .map((p) => {
      const score = (counts[`id:${p.id}`] || 0) + (counts[`name:${String(p.name || "").trim().toLowerCase()}`] || 0);
      return { id: p.id, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.id);

  return {
    id: shop.id,
    shopId: shop.id,
    niche: shop.niche,
    skin: shop.design.skin || shop.skin || "muji",
    name: shop.name,
    slug: shop.slug,
    status: "published",
    preset: shop.preset,
    photoUrl: shop.photoUrl,
    popularProductIds,
    design: { ...shop.design, seenFrames: [...(shop.design.seenFrames || [])], paymentMethods: [...(shop.design.paymentMethods || [])] },
    products: shop.products.map((p) => ({ ...p, tags: [...(p.tags || [])] })),
    sellerPromos: (shop.sellerPromos || []).map((promo) => ({ ...promo, productIds: [...(promo.productIds || [])] })),
  };
}

function uniqueSlug(raw, excludeId = "") {
  const base = slugifyShop(raw);
  const taken = new Set(
    Object.values(state.shops)
      .filter((s) => s.id !== excludeId)
      .flatMap((s) => [s.slug, s.published?.slug].filter(Boolean)),
  );
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

function shopSeedFromNiche(id, nicheKey, theme, variant, status = "draft", { includeDemoActivity = true, startEmptyProducts = false } = {}) {
  const seed = CATALOG_SEEDS[nicheKey] || CATALOG_SEEDS.clothing;
  const frameId = normalizeFrameId(variant);
  const shop = {
    id,
    niche: nicheKey,
    skin: seed.skin || "muji",
    name: seed.name,
    slug: seed.slug,
    status,
    lastSaved: status === "published" ? "Published live" : "Draft saved",
    preset: seed.heroPhoto,
    photoUrl: "",
    design: {
      theme,
      variant: frameId,
      frame: frameId,
      prevFrame: "",
      seenFrames: [frameId],
      skin: seed.skin || "muji",
      title: seed.title,
      story: seed.story,
      pickup: seed.pickup,
      deliveryFeeCents: seed.deliveryFeeCents,
      deliveryNote: seed.deliveryNote,
      paymentMethods: ["PayMe", "FPS", "AlipayHK"],
      payCodeNote: "Include your order ref in your PayMe or FPS transfer note, then upload your payment screenshot.",
      qrPhotoUrl: "",
    },
    products: startEmptyProducts ? [] : seed.products.map((p) => ({ ...p, description: p.description || "", tags: [...(p.tags || [])] })),
    sellerPromos: [],
    customers: includeDemoActivity ? [{ id: `cust-${id}`, name: "Sample Customer", email: "customer@2003.example" }] : [],
    sales: includeDemoActivity ? [{ ref: "NGO-1048", product: seed.products[0].name, qty: 2, cents: seed.products[0].cents, method: "PayMe", status: "seller_confirmed" }] : [],
    pendingOrders: includeDemoActivity
      ? [
          {
            id: `ord-${id}-1`,
            ref: "NGO-1052",
            product: (seed.products[1] || seed.products[0]).name,
            qty: 1,
            cents: (seed.products[1] || seed.products[0]).cents,
            method: "FPS",
            fulfilment: "Free Neighbourhood Pickup",
            status: "receipt_uploaded",
          },
        ]
      : [],
    published: null,
  };
  if (status === "published") shop.published = snapshotPublished(shop);
  return shop;
}

function current() {
  return state.shops[state.active];
}

const SLUG_ALIASES = {
  clothsell: "clothysell",
  clothy: "clothysell",
  "clothy-and-oak": "clothysell",
  mudcharm: "mudandcharm",
  "mud-and-charm": "mudandcharm",
};

function normalizeRawSlug(slug) {
  return String(slug || "").split(/[?#]/)[0].trim().replace(/^\/+|\/+$/g, "").toLowerCase();
}

function resolveCanonicalSlug(slug) {
  const clean = normalizeRawSlug(slug);
  return SLUG_ALIASES[clean] || clean;
}

function defaultOwnerLandingView(shop) {
  if (!shop) return "onboarding";
  if (shop.published) {
    state.liveSlug = shop.published.slug || shop.slug;
    return "live-shop";
  }
  if (shop.onboarded || shop.hasCustomContent) {
    return "design";
  }
  return "onboarding";
}

function findPublishedBySlug(slug) {
  if (typeof slug !== "string" || !slug) return null;
  const rawSlug = normalizeRawSlug(slug);
  if (!rawSlug) return null;
  const canonicalSlug = resolveCanonicalSlug(rawSlug);
  const shops = Object.values(state.shops);
  // 1. Exact match against stored published slug (supports legacy localStorage slugs like "/clothy")
  for (const shop of shops) {
    if (shop.published && normalizeRawSlug(shop.published.slug) === rawSlug) return shop.published;
  }
  // 2. Canonical alias match (connects /clothsell, /clothy, /clothysell in either direction)
  for (const shop of shops) {
    if (!shop.published) continue;
    if (resolveCanonicalSlug(shop.published.slug) === canonicalSlug) return shop.published;
  }
  const shared = sharedStore.getPublishedBySlug(rawSlug) || sharedStore.getPublishedBySlug(canonicalSlug);
  if (shared) return shared;
  // Trigger non-blocking remote hydration when an external backend is configured
  sharedStore.hydrateRemoteBySlug(canonicalSlug);
  return null;
}

function findShopBySlug(slug) {
  return findPublishedBySlug(slug);
}

function shopBySlug(slug) {
  return findPublishedBySlug(slug) || current().published || current();
}

function runScoped(el, fn) {
  if (el && typeof el.startViewTransition === "function") {
    const vt = el.startViewTransition(() => fn());
    vt.ready.catch(() => {});
    return;
  }
  fn();
}

function h(tag, props, kids) {
  const node = document.createElement(tag);
  if (tag === "button" && !(props && props.type)) node.type = "button";
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "checked") node.checked = true;
    else if (key === "value" && tag === "textarea") node.value = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const kid of kids || []) {
    if (kid == null) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function qrGraphic(label) {
  return h("div", { class: "qr-box", "aria-label": `${label} QR code sample` }, [
    h("div", { class: "qr-matrix", "aria-hidden": "true" }, [
      h("span", { class: "qr-eye tl" }),
      h("span", { class: "qr-eye tr" }),
      h("span", { class: "qr-eye bl" }),
      h("span", { class: "qr-dots" }),
    ]),
    h("p", { class: "qr-caption" }, [label]),
  ]);
}

function categoriesFor(shop) {
  const seen = [];
  const seenLower = new Set();
  for (const item of shop.products || []) {
    const cat = String(item.category || "Featured").trim() || "Featured";
    const key = cat.toLowerCase();
    if (!seenLower.has(key)) {
      seenLower.add(key);
      seen.push(cat);
    }
  }
  return seen.length ? seen : ["Featured", "New Arrivals"];
}

function productCategory(product) {
  return String(product?.category || "Featured").trim() || "Featured";
}

function storefrontProducts(shop) {
  const products = shop?.products || [];
  const activeCat = String(state.shopCategory || "").trim();
  if (!activeCat) return products;
  return products.filter((product) => productCategory(product).toLowerCase() === activeCat.toLowerCase());
}

function resetStoreCat() {
  state.storeCat = "";
  state.shopCategory = "";
  state.railCat = 0;
}

function categoryFilterButtons(shop, pillClass = "cat-tag") {
  const cats = shop._allCategories || categoriesFor(shop);
  const currentCat = String(state.shopCategory || "").trim();
  const makeBtn = (label, cat, idx) => h("button", {
    class: pillClass,
    "data-action": "store-cat",
    "data-cat": cat,
    "data-idx": String(idx),
    "aria-pressed": String(currentCat.toLowerCase() === cat.toLowerCase()),
    "aria-current": currentCat.toLowerCase() === cat.toLowerCase() ? "true" : false,
  }, [label]);
  return [makeBtn("All", "", 0), ...cats.map((cat, idx) => makeBtn(cat, cat, idx + 1))];
}

function defaultPhotoFor(shop) {
  const seed = CATALOG_SEEDS[shop.niche] || CATALOG_SEEDS.clothing;
  return seed.products[shop.products.length % seed.products.length].photo;
}

function cartQtyInt(raw, fallback = 1) {
  const qty = Number(raw);
  if (!Number.isInteger(qty)) return fallback;
  return qty;
}

function productCartStock(product) {
  const stock = Number(product?.qty);
  return Number.isInteger(stock) && stock > 0 ? stock : 0;
}

function productCartAvailability(product) {
  const expired = isSellByExpired(product?.sellBy);
  const stock = productCartStock(product);
  const canAdd = stock > 0 && !expired;
  return {
    expired,
    stock,
    canAdd,
    addLabel: expired ? "Past sell-by" : stock <= 0 ? "Sold out" : "Add to cart",
    stockLabel: expired
      ? "Past sell-by"
      : stock <= 0
        ? "Sold out"
        : stock <= 2
          ? `Only ${stock} left`
          : `${stock} in stock`,
  };
}

function findShopProduct(shop, productId) {
  return (shop?.products || []).find((p) => String(p.productId || p.id) === String(productId)) || null;
}

/** Pure cart-add rules used by the storefront cart and check.mjs. */
export function decideCartAdd(product, currentQty, delta = 1) {
  if (!product) return { ok: false, error: "Item not found in this shop." };
  if (isSellByExpired(product.sellBy)) return { ok: false, error: "This item is past its sell-by date." };
  const stock = productCartStock(product);
  if (stock <= 0) return { ok: false, error: "Currently sold out." };
  const addQty = cartQtyInt(delta, NaN);
  if (!Number.isInteger(addQty) || addQty <= 0) return { ok: false, error: "Choose a whole quantity of 1 or more." };
  const have = Number.isInteger(currentQty) && currentQty > 0 ? currentQty : 0;
  if (have + addQty > stock) {
    return { ok: false, error: `Only ${stock} in stock for ${product.name}.` };
  }
  return { ok: true, qty: have + addQty, stock };
}

/** Pure cart quantity rules used by the storefront cart and check.mjs. */
export function decideCartQty(product, nextQty) {
  const qty = cartQtyInt(nextQty, NaN);
  if (!Number.isInteger(qty)) return { ok: false, error: "Choose a whole quantity." };
  if (qty <= 0) return { ok: true, qty: 0, remove: true };
  if (!product) return { ok: false, error: "Item not found in this shop.", remove: true };
  if (isSellByExpired(product.sellBy)) return { ok: false, error: "This item is past its sell-by date." };
  const stock = productCartStock(product);
  if (stock <= 0) return { ok: false, error: "Currently sold out." };
  if (qty > stock) return { ok: false, error: `Only ${stock} in stock for ${product.name}.`, qty: stock };
  return { ok: true, qty, stock };
}

function getShopCartKey(shopOrId) {
  if (typeof shopOrId === "string") return shopOrId.trim() || "default";
  return String(shopOrId?.shopId || shopOrId?.id || shopOrId?.slug || "default");
}

function getShopCart(shop) {
  const key = getShopCartKey(shop);
  if (!state.cartsByShop[key]) {
    state.cartsByShop[key] = {
      items: [],
      fulfilment: "pickup",
      deliveryAddress: "",
      payMethod: "",
      buyerName: "",
      buyerContact: "",
      checkoutStep: "cart",
      lastOrder: null,
    };
  }
  const cart = state.cartsByShop[key];
  if (!Array.isArray(cart.items)) cart.items = [];
  if (shop && Array.isArray(shop.products)) {
    const byId = new Map(shop.products.map((p) => [String(p.productId || p.id), p]));
    cart.items = cart.items
      .filter((it) => byId.has(String(it.productId)))
      .map((it) => {
        const prod = byId.get(String(it.productId));
        const maxQty = productCartStock(prod);
        const expired = isSellByExpired(prod.sellBy);
        const requested = cartQtyInt(it.qty, 1);
        const qty = requested > 0 ? requested : 1;
        const capped = maxQty > 0 ? Math.min(qty, maxQty) : qty;
        return {
          productId: String(it.productId),
          qty: capped,
          selected: maxQty > 0 && !expired ? it.selected !== false : false,
        };
      });
  }
  return cart;
}

function getShopCartCount(shop) {
  const cart = getShopCart(shop);
  return cart.items.reduce((sum, it) => sum + Math.max(0, cartQtyInt(it.qty, 0)), 0);
}

function addToShopCart(shop, productId, delta = 1) {
  if (!shop || !productId) return { ok: false, error: "Item not found." };
  const prod = findShopProduct(shop, productId);
  const cart = getShopCart(shop);
  const existing = cart.items.find((it) => String(it.productId) === String(productId));
  const decision = decideCartAdd(prod, existing ? existing.qty : 0, delta);
  if (!decision.ok) return decision;
  if (existing) {
    existing.qty = decision.qty;
    existing.selected = true;
  } else {
    cart.items.push({ productId: String(prod.productId || prod.id || productId), qty: decision.qty, selected: true });
  }
  cart.lastOrder = null;
  savePersistedCarts(state.cartsByShop);
  return { ok: true, productName: prod.name, totalCount: getShopCartCount(shop), qty: decision.qty };
}

function syncPublishedShopSnapshot(shop) {
  if (!shop?.published) return;
  sharedStore.publishShop({
    ...shop.published,
    shopId: shop.published.shopId || shop.id,
    slug: shop.published.slug || shop.slug,
  });
}

function rollbackShopCartReservation(ownerShop, targetShop, reserved) {
  for (const prev of reserved) {
    releaseStockOnShop(targetShop, prev.productId, prev.qty);
    if (ownerShop && ownerShop !== targetShop && Array.isArray(ownerShop.products)) {
      const liveProd = (targetShop.products || []).find((p) => String(p.productId || p.id) === String(prev.productId));
      const draftProd = ownerShop.products.find((p) => String(p.productId || p.id) === String(prev.productId));
      if (draftProd && liveProd) draftProd.qty = liveProd.qty;
    }
  }
}

function setShopCartQty(shop, productId, nextQty) {
  const cart = getShopCart(shop);
  const prod = findShopProduct(shop, productId);
  const row = cart.items.find((it) => String(it.productId) === String(productId));
  const decision = decideCartQty(prod, nextQty);
  if (decision.remove || nextQty <= 0) {
    cart.items = cart.items.filter((it) => String(it.productId) !== String(productId));
    if (cart.items.length === 0) cart.checkoutStep = "cart";
    savePersistedCarts(state.cartsByShop);
    return { ok: true, removed: true };
  }
  if (!row) {
    savePersistedCarts(state.cartsByShop);
    return { ok: false, error: "Item is not in this shopping cart." };
  }
  if (!decision.ok) {
    if (Number.isInteger(decision.qty) && decision.qty > 0) row.qty = decision.qty;
    savePersistedCarts(state.cartsByShop);
    return decision;
  }
  row.qty = decision.qty;
  if (cart.items.length === 0) cart.checkoutStep = "cart";
  savePersistedCarts(state.cartsByShop);
  return { ok: true, qty: row.qty };
}

function placeShopCartOrder(shop) {
  const cart = getShopCart(shop);
  const byId = new Map((shop.products || []).map((p) => [String(p.productId || p.id), p]));
  const selectedRows = cart.items.filter((it) => it.selected && byId.has(String(it.productId)));
  if (!selectedRows.length) return { ok: false, error: "Select at least one in-stock item to checkout." };
  for (const row of selectedRows) {
    const prod = byId.get(String(row.productId));
    const decision = decideCartQty(prod, row.qty);
    if (!decision.ok) return { ok: false, error: decision.error || "One or more items cannot be checked out." };
  }
  if (cart.fulfilment === "delivery" && !String(cart.deliveryAddress || "").trim()) {
    return { ok: false, error: "Please enter your delivery address." };
  }
  const resolvedContact = String(cart.buyerContact || state.session?.email || "").trim();
  if (cart.fulfilment === "delivery" && !resolvedContact) {
    return { ok: false, error: "Please enter a phone number or email for delivery updates." };
  }
  const ownerShop = state.shops[shop.shopId || shop.id] || shop;
  const targetShop = ownerShop.published || shop;
  const reserved = [];
  const lineItems = [];
  for (const row of selectedRows) {
    const res = reserveStockOnShop(targetShop, row.productId, row.qty);
    if (!res.ok) {
      for (const prev of reserved) releaseStockOnShop(targetShop, prev.productId, prev.qty);
      return { ok: false, error: res.error || "Insufficient stock for one or more items." };
    }
    reserved.push({ productId: row.productId, qty: row.qty });
    const prod = byId.get(String(row.productId));
    lineItems.push({
      productId: row.productId,
      name: prod?.name || "Item",
      qty: row.qty,
      unitCents: res.unitCentsSnapshot,
      lineCents: res.unitCentsSnapshot * row.qty,
    });
    // Keep draft stock in sync with published reservation
    if (ownerShop && ownerShop !== targetShop && Array.isArray(ownerShop.products)) {
      const draftProd = ownerShop.products.find((p) => String(p.productId || p.id) === String(row.productId));
      if (draftProd) draftProd.qty = res.remainingQty;
    }
  }
  try {
    if (ownerShop.published) syncPublishedShopSnapshot(ownerShop);

    const subtotalCents = lineItems.reduce((s, l) => s + l.lineCents, 0);
    const shippingCents = cart.fulfilment === "delivery" ? Number(shop.design?.deliveryFeeCents || 0) : 0;
    const totalCents = subtotalCents + shippingCents;
    const methods = (shop.design?.paymentMethods || []).length ? shop.design.paymentMethods : ["PayMe", "FPS", "AlipayHK"];
    const method = cart.payMethod && methods.includes(cart.payMethod) ? cart.payMethod : methods[0];
    const orderId = `ord-${Date.now().toString(36)}`;
    const ref = `NGO-${Math.floor(1000 + Math.random() * 9000)}`;
    const receiptInput = typeof document !== "undefined" ? document.querySelector(`#cart-receipt-${getShopCartKey(shop)}`) : null;
    const hasReceipt = Boolean(receiptInput && receiptInput.files && receiptInput.files.length > 0);
    const buyerId = String(state.session?.id || state.session?.userId || ensureGuestCustomerSession().userId);
    const orderRecord = {
      id: orderId,
      orderId,
      ref,
      shopId: getShopCartKey(shop),
      shopName: shop.design?.title || shop.name,
      product: lineItems.map((l) => `${l.qty}× ${l.name}`).join(", "),
      items: lineItems,
      qty: lineItems.reduce((s, l) => s + l.qty, 0),
      cents: totalCents,
      totalCents,
      subtotalCents,
      merchandiseSubtotalCents: subtotalCents,
      shippingCents,
      deliveryFeeCents: shippingCents,
      method,
      fulfilment: cart.fulfilment === "delivery" ? "delivery" : "pickup",
      fulfilmentNote: cart.fulfilment === "delivery" ? `Seller Delivery (${cart.deliveryAddress.trim()})` : `Free Pickup (${shop.design?.pickup || "Neighbourhood pickup"})`,
      deliveryAddress: cart.fulfilment === "delivery" ? String(cart.deliveryAddress || "").trim() : "",
      buyerId,
      buyerName: cart.buyerName?.trim() || state.session?.displayName || "Guest Customer",
      buyerContact: resolvedContact,
      status: hasReceipt ? ORDER_STATUSES.RECEIPT_UPLOADED : ORDER_STATUSES.UNPAID,
      createdAt: new Date().toISOString(),
    };
    if (ownerShop && Array.isArray(ownerShop.pendingOrders)) {
      ownerShop.pendingOrders.unshift(orderRecord);
    }
    if (ownerShop) {
      if (!Array.isArray(ownerShop.orders)) ownerShop.orders = [];
      ownerShop.orders.unshift(orderRecord);
    }
    const trackingToken = createOrderTrackingToken(orderTrackingTokens, orderRecord);
    const checkedOutIds = new Set(selectedRows.map((r) => String(r.productId)));
    cart.items = cart.items.filter((it) => !checkedOutIds.has(String(it.productId)));
    cart.checkoutStep = "cart";
    cart.lastOrder = { ...orderRecord, trackingToken };
    savePersistedCarts(state.cartsByShop);
    persistState();
    return { ok: true, order: cart.lastOrder };
  } catch {
    rollbackShopCartReservation(ownerShop, targetShop, reserved);
    try {
      if (ownerShop.published) syncPublishedShopSnapshot(ownerShop);
    } catch {
      // Keep the restored in-memory stock even if the published snapshot cannot be rewritten.
    }
    persistState();
    return { ok: false, error: "Could not place this order. Stock was restored. Please try again." };
  }
}

function tplSubnav(shop, activeTab, interactive, customerView = false) {
  const cartCount = getShopCartCount(shop);
  const cartLabel = cartCount > 0 ? `Shopping Cart (${cartCount})` : "Shopping Cart";
  const isCartTab = activeTab === "payment" || activeTab === "checkout";
  const tabs = customerView
    ? [
        ["storefront", "Shop"],
        ["payment", cartLabel],
      ]
    : [
        ["storefront", "Storefront"],
        ["stock", "Live Stock"],
        ["checkout", "Pickup & Delivery"],
        ["payment", "Shopping Cart"],
      ];
  return h("div", { class: "tpl-subbar" }, [
    h("div", { class: "tpl-subbrand-wrap" }, [
      h("span", { class: "tpl-subbrand" }, [shop.design.title || shop.name]),
      !customerView ? h("span", { class: "tpl-url-chip" }, [`mainsite.com/${shop.slug}`]) : null,
    ]),
    h("div", { class: "tpl-tabs", role: interactive ? "tablist" : false, "aria-label": interactive ? (customerView ? "Shop navigation" : "Included store pages") : false }, tabs.map(([id, label]) => {
      const selected = customerView ? (id === "payment" ? isCartTab : activeTab === id) : activeTab === id;
      return interactive
        ? h("button", {
            class: "tpl-tab",
            role: "tab",
            "aria-selected": String(selected),
            "data-action": "tpl-tab",
            "data-id": id,
          }, [label])
        : h("span", { class: `tpl-tab ${selected ? "is-on" : ""}` }, [label]);
    })),
    customerView
      ? null
      : h("span", { class: "tpl-bag num" }, [`Catalog (${shop.products.length})`]),
  ]);
}

function getShopAiState(shopId) {
  const key = String(shopId || "default");
  if (!state.shopAiByShop[key]) {
    state.shopAiByShop[key] = {
      open: false,
      query: "",
      busy: false,
      lastTopicQuery: "",
      history: [],
    };
  }
  return state.shopAiByShop[key];
}

function resolveShopByIdOrSlug(shopId) {
  if (state.shops[shopId]?.published) return state.shops[shopId].published;
  if (state.shops[shopId]) return state.shops[shopId];
  for (const s of Object.values(state.shops)) {
    if (s.published && (s.published.slug === shopId || s.published.shopId === shopId || s.published.id === shopId)) {
      return s.published;
    }
    if (s.slug === shopId) return s.published || s;
  }
  return sharedStore.listPublished().find((s) => s.shopId === shopId || s.id === shopId || s.slug === shopId)
    || findPublishedBySlug(shopId)
    || findPublishedBySlug(state.liveSlug);
}

function buildSingleShopAiRunner(shop) {
  const shopId = shop.shopId || shop.id || shop.slug || "shop";
  const scopedShop = {
    ...shop,
    shopId,
    active: true,
    products: (shop.products || []).map((p) => ({ ...p, productId: p.productId || p.id })),
  };
  return createAiToolRunner({
    listPublishedShops: () => [scopedShop],
    getShopDraft: () => null,
    getSellerReport: () => {
      throw Object.assign(new Error("Forbidden"), { code: 403 });
    },
  });
}

async function runShopAiQuery(shopId, rawQuery) {
  const q = String(rawQuery || "").trim();
  const shop = resolveShopByIdOrSlug(shopId);
  if (!q || !shop) return;
  const sid = shop.shopId || shop.id || shop.slug || "shop";
  const aiState = getShopAiState(sid);
  aiState.open = true;
  aiState.query = "";
  aiState.busy = true;
  aiState.history.push({ role: "user", text: q });
  render();

  // Follow-up context: if follow-up is a refinement (e.g. "under $150" or "cheaper" or "in blue"),
  // combine with the prior topic query so follow-ups work smoothly within this shop.
  const isPureRefinement = /^(under|below|less than|cheaper|max|in |only |with |no |and )/i.test(q) && aiState.lastTopicQuery;
  const effectiveQuery = isPureRefinement ? `${aiState.lastTopicQuery} ${q}` : q;
  if (!isPureRefinement) aiState.lastTopicQuery = q;

  try {
    const runner = buildSingleShopAiRunner(shop);
    const actor = { role: ROLES.CUSTOMER, userId: state.session?.id || "shop-ai-guest" };
    const res = await runHybridAssistant({
      mode: "customer",
      query: effectiveQuery,
      actor,
      runner,
      currentShop: shop,
      proxyUrl: state.aiProxyUrl || "",
    });
    const productMap = new Map((shop.products || []).map((p) => [p.productId || p.id, p]));
    const cards = (res.cards || []).slice(0, 6).map((c) => {
      const full = productMap.get(c.productId) || {};
      const view = full.id || full.productId ? publicProduct(shop, full) : null;
      const eff = view ? view.effectiveCents : (c.cents || 0);
      return {
        shopId: sid,
        productId: c.productId,
        name: c.name || full.name || "Item",
        cents: Number.isSafeInteger(eff) ? eff : (full.cents || 0),
        origCents: view ? view.cents : (full.cents || 0),
        qty: Number.isSafeInteger(c.qty) ? c.qty : (full.qty ?? 0),
        sellBy: full.sellBy || "",
        expired: Boolean(view?.expired || isSellByExpired(full.sellBy)),
        category: full.category || "",
        photo: full.photo || defaultPhotoFor(shop),
      };
    });
    aiState.history.push({
      role: "ai",
      text: cards.length
        ? `Found ${cards.length} matching item${cards.length === 1 ? "" : "s"} in ${shop.design?.title || shop.name}:`
        : `No in-stock items in ${shop.design?.title || shop.name} matched "${q}". Try a keyword like "${(shop.products?.[0]?.category || "gift").toLowerCase()}" or "under $250".`,
      cards,
    });
  } catch {
    aiState.history.push({
      role: "ai",
      text: "Could not search right now. Please try another keyword.",
      cards: [],
    });
  } finally {
    aiState.busy = false;
    render();
    const input = document.querySelector(`[data-role="shop-ai-input"][data-shop-id="${sid}"]`);
    if (input) input.focus();
  }
}

async function runShopAiPhotoSearch(shopId, file) {
  const shop = resolveShopByIdOrSlug(shopId);
  if (!shop || !file) return;
  const sid = shop.shopId || shop.id || shop.slug || "shop";
  const aiState = getShopAiState(sid);
  aiState.open = true;
  aiState.busy = true;
  aiState.history.push({ role: "user", text: `Photo search: ${file.name}` });
  render();

  try {
    const filenameTags = extractPhotoSearchKeywords(file.name);
    const colorTags = await extractDominantColorTags(file);
    const detectedTags = [...new Set([...colorTags, ...filenameTags])];
    const runner = buildSingleShopAiRunner(shop);
    const actor = { role: ROLES.CUSTOMER, userId: state.session?.id || "shop-ai-guest" };
    const visRes = runner.visualSearch(actor, { detectedTags, maxResults: 6 });
    const productMap = new Map((shop.products || []).map((p) => [p.productId || p.id, p]));
    const cards = (visRes.matches || []).map((c) => {
      const full = productMap.get(c.productId) || {};
      const view = full.id || full.productId ? publicProduct(shop, full) : null;
      const eff = view ? view.effectiveCents : (Number.isSafeInteger(c.cents) ? c.cents : (full.cents || 0));
      return {
        shopId: sid,
        productId: c.productId,
        name: c.name || full.name || "Item",
        cents: Number.isSafeInteger(eff) ? eff : (full.cents || 0),
        origCents: view ? view.cents : (full.cents || 0),
        qty: Number.isSafeInteger(c.qty) ? c.qty : (full.qty ?? 0),
        sellBy: full.sellBy || "",
        expired: Boolean(view?.expired || isSellByExpired(full.sellBy)),
        category: full.category || "",
        photo: full.photo || defaultPhotoFor(shop),
      };
    });
    aiState.history.push({
      role: "ai",
      text: cards.length
        ? `Photo match in ${shop.design?.title || shop.name}${detectedTags.length ? ` (${detectedTags.slice(0, 4).join(", ")})` : ""}:`
        : `No close photo match in ${shop.design?.title || shop.name}. Try typing what you're looking for.`,
      cards,
    });
  } catch {
    aiState.history.push({ role: "ai", text: "Could not analyze that photo. Try a JPG or PNG image.", cards: [] });
  } finally {
    aiState.busy = false;
    render();
  }
}

function shopAiSearchBar(shop, interactive) {
  if (!interactive) return null;
  const sid = shop.shopId || shop.id || shop.slug || "shop";
  const title = shop.design?.title || shop.name || "this shop";
  const aiState = getShopAiState(sid);
  const cats = categoriesFor(shop);
  const suggestions = [
    cats[0] ? `${cats[0].toLowerCase()} under $250` : "items under $200",
    cats[1] ? `show me ${cats[1].toLowerCase()}` : "gift ideas",
    "what is in stock?",
  ];

  return h("section", {
    class: `shop-ai-search ${aiState.open ? "is-open" : ""}`,
    "data-shop-ai-root": sid,
    "aria-label": `AI search inside ${title}`,
  }, [
    h("form", {
      class: "shop-ai-bar",
      "data-role": "shop-ai-form",
      "data-shop-id": sid,
    }, [
      h("span", { class: "shop-ai-spark", "aria-hidden": "true" }, ["✦"]),
      h("input", {
        type: "search",
        class: "shop-ai-input",
        "data-role": "shop-ai-input",
        "data-shop-id": sid,
        value: aiState.query || "",
        placeholder: aiState.history.length
          ? `Ask a follow-up in ${title}…`
          : `Ask AI to find items in ${title}… (e.g. "under $200")`,
        "aria-label": `Ask AI to search items in ${title}`,
        autocomplete: "off",
      }),
      h("label", {
        class: "shop-ai-photo-btn",
        title: "Search by photo in this shop",
      }, [
        h("span", { "aria-hidden": "true" }, ["📷"]),
        h("span", { class: "visually-hidden" }, ["Search by photo"]),
        h("input", {
          type: "file",
          accept: "image/*",
          class: "visually-hidden",
          "data-role": "shop-ai-photo",
          "data-shop-id": sid,
        }),
      ]),
      h("button", {
        type: "submit",
        class: "shop-ai-submit",
        disabled: aiState.busy,
      }, [aiState.busy ? "…" : "Ask AI"]),
    ]),
    aiState.open
      ? h("div", {
          class: "shop-ai-panel",
          role: "region",
          "aria-label": `AI results for ${title}`,
        }, [
          h("div", { class: "shop-ai-panel-head" }, [
            h("span", { class: "shop-ai-panel-title" }, [`AI Shop Search · ${title} only`]),
            h("div", { class: "shop-ai-panel-actions" }, [
              aiState.history.length
                ? h("button", {
                    type: "button",
                    class: "chip",
                    "data-action": "reset-shop-ai",
                    "data-shop-id": sid,
                  }, ["New topic"])
                : null,
              h("button", {
                type: "button",
                class: "chip shop-ai-close",
                "data-action": "close-shop-ai",
                "data-shop-id": sid,
                "aria-label": "Close AI search",
              }, ["✕"]),
            ]),
          ]),
          aiState.history.length === 0
            ? h("div", { class: "shop-ai-empty" }, [
                h("p", { class: "slot-meta" }, [`Search only inside ${title}. Try a quick question or upload a photo:`]),
                h("div", { class: "shop-ai-chips" }, suggestions.map((prompt) =>
                  h("button", {
                    type: "button",
                    class: "chip",
                    "data-action": "shop-ai-prompt",
                    "data-shop-id": sid,
                    "data-prompt": prompt,
                  }, [prompt]),
                )),
              ])
            : h("div", { class: "shop-ai-thread" }, aiState.history.slice(-6).map((msg) =>
                h("div", { class: `shop-ai-msg is-${msg.role}` }, [
                  h("p", { class: "shop-ai-text" }, [msg.text]),
                  msg.cards && msg.cards.length
                    ? h("ul", { class: "shop-ai-results" }, msg.cards.map((card) =>
                        h("li", { class: "shop-ai-card" }, [
                          h("img", {
                            class: "shop-ai-thumb is-clickable",
                            src: card.photo,
                            alt: card.name,
                            loading: "lazy",
                            role: "button",
                            tabindex: "0",
                            "data-action": "open-product-detail",
                            "data-shop-id": card.shopId,
                            "data-product-id": card.productId,
                            "aria-label": `View details for ${card.name}`,
                          }),
                          h("div", { class: "shop-ai-card-info" }, [
                            h("strong", { class: "shop-ai-card-name" }, [card.name]),
                            h("div", { class: "shop-ai-card-meta" }, [
                              h("span", { class: "price num" }, [formatHkd(card.cents)]),
                              card.origCents > card.cents
                                ? h("span", { class: "price-was num" }, [formatHkd(card.origCents)])
                                : null,
                              h("span", { class: "slot-meta" }, [
                                card.expired ? "Past sell-by" : card.qty <= 0 ? "Sold out" : card.qty <= 2 ? `Only ${card.qty} left` : `${card.qty} in stock`,
                              ]),
                            ]),
                          ]),
                          h("div", { class: "shop-ai-card-cta" }, [
                            h("button", {
                              type: "button",
                              class: "chip",
                              "data-action": "open-product-detail",
                              "data-shop-id": card.shopId,
                              "data-product-id": card.productId,
                            }, ["View"]),
                            card.qty > 0 && !card.expired
                              ? h("button", {
                                  type: "button",
                                  class: "primary",
                                  "data-action": "quick-add-bag",
                                  "data-shop-id": card.shopId,
                                  "data-product-id": card.productId,
                                }, ["Add to cart"])
                              : h("button", { type: "button", class: "chip", disabled: true }, [card.expired ? "Past sell-by" : "Sold out"]),
                          ]),
                        ]),
                      ))
                    : null,
                ]),
              )),
          aiState.busy ? h("p", { class: "slot-meta" }, ["Searching this shop…"]) : null,
        ])
      : null,
  ]);
}

/* =========================================================
   STOREFRONT ENGINE 1: EDITORIAL HORIZONTAL PHOTO RAIL (Layout-Facing / Apparel)
   ========================================================= */
function tplShowroomRail(shop, interactive) {
  const cats = shop._allCategories || categoriesFor(shop);
  const activeCat = cats.find((c) => c.toLowerCase() === String(state.shopCategory || state.storeCat || "").toLowerCase()) || "";
  const products = interactive ? storefrontProducts(shop) : (shop.products || []);
  const title = shop.design.title || shop.name;
  const story = shop.design.story;

  return h("div", { class: "tpl-body showroom-theme" }, [
    h("div", { class: "showroom-top" }, [
      h("span", { class: "showroom-mark" }, ["Direct Neighbourhood Maker"]),
      h("div", { class: "showroom-actions" }, [
        h("span", { class: "showroom-pill-lite" }, ["Free Pickup"]),
        h("span", { class: "showroom-pill-lite" }, ["Direct QR Pay"]),
      ]),
    ]),
    h("div", { class: "showroom-head" }, [
      h("h3", { class: "showroom-title" }, [title]),
      story ? h("p", { class: "showroom-tagline" }, [story]) : null,
    ]),
    coverMedia(shop, title, "rail-cover-wrap"),
    shopAiSearchBar(shop, interactive),
    h("section", {
      class: "rail-stage",
      "aria-roledescription": "carousel",
      "aria-label": `${title} lookbook rail`,
    }, [
      interactive && shop.products.length > 1
        ? h("div", { class: "rail-arrows" }, [
            h("button", { class: "rail-arrow", "data-action": "rail-step", "data-dir": "-1", "aria-label": "Scroll left" }, ["‹"]),
            h("button", { class: "rail-arrow", "data-action": "rail-step", "data-dir": "1", "aria-label": "Scroll right" }, ["›"]),
          ])
        : null,
      h("div", {
        class: `rail-track ${shop.products.length === 1 ? "is-single" : ""}`,
        tabindex: interactive ? "0" : "-1",
        role: "group",
        "aria-label": "Storefront products — scroll horizontally",
      }, products.length
        ? products.map((product, idx) => h("article", {
            class: "rail-item",
            role: "group",
            "aria-roledescription": "slide",
            "aria-label": `${idx + 1} of ${products.length}: ${product.name}`,
            "data-cat": productCategory(product),
          }, [
            h("div", {
              class: `photo-frame ratio-4-5 ${interactive ? "is-clickable" : ""}`,
              role: interactive ? "button" : false,
              tabindex: interactive ? "0" : false,
              "data-action": interactive ? "open-product-detail" : false,
              "data-shop-id": interactive ? (shop.shopId || shop.id || shop.slug || "") : false,
              "data-product-id": interactive ? (product.productId || product.id || "") : false,
              "aria-label": interactive ? `View details for ${product.name}` : false,
            }, [
              h("img", {
                src: product.photo || shop.preset,
                alt: product.name,
                loading: "lazy",
              }),
              h("span", { class: `photo-badge num ${product.qty <= 2 || isSellByExpired(product.sellBy) ? "is-low" : ""}` }, [
                productCartAvailability(product).stockLabel,
              ]),
              interactive
                ? h("button", {
                    type: "button",
                    class: "rollover-pill",
                    "data-action": "quick-add-bag",
                    "data-shop-id": shop.shopId || shop.id || shop.slug || "",
                    "data-product-id": product.productId || product.id || "",
                    disabled: !productCartAvailability(product).canAdd,
                    "aria-label": `Add ${product.name} to shopping cart`,
                  }, [productCartAvailability(product).addLabel])
                : h("span", { class: "rollover-pill" }, [productCartAvailability(product).canAdd ? "Add to cart" : productCartAvailability(product).addLabel]),
            ]),
            h("div", { class: "rail-caption" }, [
              h("p", { class: "rail-name" }, [product.name]),
              promoBadgeNode(shop, product),
              h("div", { class: "rail-price-row" }, [
                h("span", { class: "slot-meta" }, [product.category || "Edition"]),
                priceLabel(shop, product),
              ]),
              sellByBadge(product),
            ]),
          ]))
        : [h("p", { class: "tpl-empty" }, [activeCat ? `No products in ${activeCat}.` : "Add products to populate your horizontal rail."])]),
      h("p", { class: "visually-hidden rail-live", role: "status", "aria-live": "polite" }, [
        activeCat ? `Showing ${activeCat} (${products.length})` : `Showing all items (${products.length})`,
      ]),
      h("div", { class: "rail-dock-wrap" }, [
        h("nav", { class: "rail-dock", "aria-label": "Filter rail by category" }, [
          interactive
            ? h("button", {
                class: "dock-pill",
                "aria-current": activeCat === "" ? "true" : false,
                "aria-pressed": String(activeCat === ""),
                "data-action": "shop-cat",
                "data-id": "",
              }, ["All"])
            : h("span", { class: `dock-pill ${activeCat === "" ? "is-on" : ""}` }, ["All"]),
          ...cats.map((cat) =>
            interactive
              ? h("button", {
                  class: "dock-pill",
                  "aria-current": activeCat === cat ? "true" : false,
                  "aria-pressed": String(activeCat === cat),
                  "data-action": "shop-cat",
                  "data-id": cat,
                }, [cat])
              : h("span", { class: `dock-pill ${activeCat === cat ? "is-on" : ""}` }, [cat]),
          ),
        ]),
      ]),
    ]),
  ]);
}

/* =========================================================
   STOREFRONT ENGINE 2: BENTO SPLIT HERO + PHOTO GRID (Product-Facing / Fruit & Mugs)
   ========================================================= */
function coverMedia(shop, title, className) {
  const heroImg = shop.photoUrl === "__none__" ? "" : (shop.photoUrl || shop.preset);
  if (!heroImg) {
    return h("div", { class: `${className} cover-fallback`, role: "img", "aria-label": `${title} cover banner` }, [
      h("span", { class: "cover-fallback-badge" }, [title]),
    ]);
  }
  return h("div", { class: className }, [h("img", { src: heroImg, alt: title })]);
}

function tplSavorBody(shop, opts = {}, interactive = false) {
  const mirrored = Boolean(opts.mirrored);
  const title = shop.design.title || shop.name;
  const story = (shop.design.story || "").trim();

  const copyCol = h("div", { class: "savor-hero-copy" }, [
    h("span", { class: "savor-pill" }, ["Direct Neighbourhood Seller"]),
    h("h3", { class: "savor-headline" }, [title]),
    story ? h("p", { class: "about-story-text" }, [story]) : null,
    h("p", { class: "savor-sub" }, [shop.design.pickup]),
    h("div", { class: "local-cta-row" }, [
      h("span", { class: "local-shop-btn" }, ["Shop collection →"]),
      h("span", { class: "savor-ghost-chip num" }, [`Local delivery ${formatHkd(shop.design.deliveryFeeCents)}`]),
    ]),
  ]);
  const mediaCol = coverMedia(shop, title, "savor-hero-media");

  return h("div", { class: "tpl-body savor-theme" }, [
    h("div", { class: `savor-hero ${mirrored ? "is-mirrored" : ""}` }, mirrored ? [mediaCol, copyCol] : [copyCol, mediaCol]),
    shopAiSearchBar(shop, interactive),
    h("div", { class: "savor-catalog" }, [
      h("div", { class: "local-catalog-head" }, [
        h("h4", {}, [`Featured from ${title}`]),
        h("div", { class: "local-links" }, categoryFilterButtons(shop)),
      ]),
      storefrontProducts(shop).length
        ? h("ul", { class: `savor-grid ${mirrored ? "is-two-col" : ""}` }, storefrontProducts(shop).map((product) => h("li", { class: "savor-card" }, [
            h("div", {
              class: `photo-frame ratio-4-3 ${interactive ? "is-clickable" : ""}`,
              role: interactive ? "button" : false,
              tabindex: interactive ? "0" : false,
              "data-action": interactive ? "open-product-detail" : false,
              "data-shop-id": interactive ? (shop.shopId || shop.id || shop.slug || "") : false,
              "data-product-id": interactive ? (product.productId || product.id || "") : false,
              "aria-label": interactive ? `View details for ${product.name}` : false,
            }, [
              h("img", {
                src: product.photo || shop.preset,
                alt: product.name,
                loading: "lazy",
              }),
              h("span", { class: `photo-badge num ${product.qty <= 2 || isSellByExpired(product.sellBy) ? "is-low" : ""}` }, [
                productCartAvailability(product).stockLabel,
              ]),
              quickViewPill(shop, product),
            ]),
            h("div", { class: "savor-card-body" }, [
              h("div", { class: "local-card-badges" }, [
                h("span", { class: "slot-meta" }, [product.category || "Fresh"]),
                sellByBadge(product),
              ]),
              promoBadgeNode(shop, product),
              h("p", { class: "tpl-product" }, [product.name]),
              product.description ? h("p", { class: "slot-meta" }, [product.description]) : null,
              h("div", { class: "local-card-foot" }, [
                priceLabel(shop, product),
                h("span", { class: "card-arrow" }, ["→"]),
              ]),
            ]),
          ])))
        : h("p", { class: "tpl-empty" }, [state.storeCat ? `No products in ${state.storeCat}.` : "No products uploaded yet."]),
    ]),
  ]);
}

/* =========================================================
   STOREFRONT ENGINE 3: FULL-BLEED PANORAMIC EDITORIAL (2 Frame Recipes: editorial-banner & editorial-story)
   ========================================================= */
function tplEditorialBody(shop, opts = {}, interactive = false) {
  const storyCard = Boolean(opts.storyCard);
  const heroImg = shop.photoUrl === "__none__" ? "" : (shop.photoUrl || shop.preset);
  const title = shop.design.title || shop.name;
  const story = (shop.design.story || "").trim();

  return h("div", { class: "tpl-body editorial-theme" }, [
    h("div", { class: `editorial-banner ${!heroImg ? "cover-fallback" : ""}` }, [
      heroImg ? h("img", { src: heroImg, alt: title }) : null,
      h("div", { class: "editorial-overlay" }, [
        h("span", { class: "editorial-kicker" }, ["Direct Neighbourhood Seller"]),
        h("h3", { class: "editorial-headline" }, [title]),
        h("div", { class: "local-cta-row" }, [
          h("span", { class: "local-shop-btn" }, ["Explore collection →"]),
          h("span", { class: "editorial-meta" }, [shop.design.pickup]),
        ]),
      ]),
    ]),
    story
      ? (storyCard
          ? h("div", { class: "editorial-story-grid" }, [
              h("section", { class: "editorial-story-card" }, [
                h("span", { class: "tpl-kicker" }, ["About our shop"]),
                h("p", { class: "about-story-text" }, [story]),
              ]),
              h("aside", { class: "editorial-pickup-card" }, [
                h("span", { class: "tpl-kicker" }, ["Pickup & Delivery"]),
                h("p", { class: "savor-sub" }, [shop.design.pickup]),
                h("p", { class: "slot-meta num" }, [`Seller delivery ${formatHkd(shop.design.deliveryFeeCents)} · ${shop.design.deliveryNote}`]),
              ]),
            ])
          : h("section", { class: "editorial-story-band" }, [
              h("span", { class: "tpl-kicker" }, ["About our shop"]),
              h("p", { class: "about-story-text" }, [story]),
            ]))
      : null,
    shopAiSearchBar(shop, interactive),
    h("div", { class: "savor-catalog" }, [
      h("div", { class: "local-catalog-head" }, [
        h("h4", {}, ["Curated Editions"]),
        h("div", { class: "local-links" }, categoryFilterButtons(shop)),
      ]),
      h("ul", { class: `savor-grid ${storyCard ? "is-two-col" : ""}` }, storefrontProducts(shop).map((product) => h("li", { class: "savor-card" }, [
        h("div", {
          class: `photo-frame ratio-4-3 ${interactive ? "is-clickable" : ""}`,
          role: interactive ? "button" : false,
          tabindex: interactive ? "0" : false,
          "data-action": interactive ? "open-product-detail" : false,
          "data-shop-id": interactive ? (shop.shopId || shop.id || shop.slug || "") : false,
          "data-product-id": interactive ? (product.productId || product.id || "") : false,
          "aria-label": interactive ? `View details for ${product.name}` : false,
        }, [
          h("img", { src: product.photo || shop.preset, alt: product.name, loading: "lazy" }),
          h("span", { class: `photo-badge num ${product.qty <= 2 || isSellByExpired(product.sellBy) ? "is-low" : ""}` }, [
            productCartAvailability(product).stockLabel,
          ]),
          quickViewPill(shop, product),
        ]),
        h("div", { class: "savor-card-body" }, [
          h("div", { class: "local-card-badges" }, [
            h("span", { class: "slot-meta" }, [product.category || "Edition"]),
            sellByBadge(product),
          ]),
          promoBadgeNode(shop, product),
          h("p", { class: "tpl-product" }, [product.name]),
          product.description ? h("p", { class: "slot-meta" }, [product.description]) : null,
          h("div", { class: "local-card-foot" }, [
            priceLabel(shop, product),
            h("span", { class: "card-arrow" }, ["→"]),
          ]),
        ]),
      ]))),
    ]),
  ]);
}

/* =========================================================
   STOREFRONT ENGINE 4: QUICK-SHOP TICKER + INSTANT CATALOG (catalog-first)
   ========================================================= */
function tplCatalogBody(shop, interactive = false) {
  const heroImg = shop.photoUrl === "__none__" ? "" : (shop.photoUrl || shop.preset);
  const title = shop.design.title || shop.name;
  const story = (shop.design.story || "").trim();

  return h("div", { class: "tpl-body catalog-theme" }, [
    h("div", { class: "catalog-ticker" }, [
      h("span", {}, [`Free pickup: ${shop.design.pickup}`]),
      h("span", { class: "num" }, [`Delivery ${formatHkd(shop.design.deliveryFeeCents)}`]),
    ]),
    h("div", { class: "catalog-topbar" }, [
      h("div", { class: "catalog-intro-wrap" }, [
        coverMedia(shop, title, "catalog-mini-cover"),
        h("div", {}, [
          h("h3", { class: "catalog-title" }, [title]),
          story ? h("p", { class: "about-story-text" }, [story]) : null,
        ]),
      ]),
      h("div", { class: "local-links" }, categoryFilterButtons(shop)),
    ]),
    shopAiSearchBar(shop, interactive),
    h("div", { class: "catalog-grid-wrap" }, [
      h("ul", { class: "catalog-grid-4" }, storefrontProducts(shop).map((product) => h("li", { class: "savor-card" }, [
        h("div", {
          class: `photo-frame ratio-4-3 ${interactive ? "is-clickable" : ""}`,
          role: interactive ? "button" : false,
          tabindex: interactive ? "0" : false,
          "data-action": interactive ? "open-product-detail" : false,
          "data-shop-id": interactive ? (shop.shopId || shop.id || shop.slug || "") : false,
          "data-product-id": interactive ? (product.productId || product.id || "") : false,
          "aria-label": interactive ? `View details for ${product.name}` : false,
        }, [
          h("img", { src: product.photo || shop.preset, alt: product.name, loading: "lazy" }),
          h("span", { class: `photo-badge num ${product.qty <= 2 || isSellByExpired(product.sellBy) ? "is-low" : ""}` }, [
            productCartAvailability(product).stockLabel,
          ]),
          quickViewPill(shop, product),
        ]),
        h("div", { class: "savor-card-body" }, [
          h("div", { class: "local-card-badges" }, [
            h("span", { class: "slot-meta" }, [product.category || "Shop"]),
            sellByBadge(product, "By"),
          ]),
          promoBadgeNode(shop, product),
          h("p", { class: "tpl-product" }, [product.name]),
          product.description ? h("p", { class: "slot-meta" }, [product.description]) : null,
          h("div", { class: "local-card-foot" }, [
            priceLabel(shop, product),
            h("span", { class: "card-arrow" }, ["Add →"]),
          ]),
        ]),
      ]))),
    ]),
  ]);
}

/* =========================================================
   10 ADDITIONAL LAYOUT FRAME RENDERERS (Total: 16 Frames)
   ========================================================= */
function quickViewRowBtn(shop, product) {
  const availability = productCartAvailability(product);
  return h("button", {
    type: "button",
    class: "chip",
    "data-action": "quick-add-bag",
    "data-shop-id": shop.shopId || shop.id || shop.slug || "",
    "data-product-id": product.productId || product.id || "",
    disabled: !availability.canAdd,
    "aria-label": `Add ${product.name} to shopping cart`,
  }, [availability.addLabel]);
}

function quickViewPill(shop, product) {
  const availability = productCartAvailability(product);
  return h("button", {
    type: "button",
    class: "rollover-pill",
    "data-action": "quick-add-bag",
    "data-shop-id": shop.shopId || shop.id || shop.slug || "",
    "data-product-id": product.productId || product.id || "",
    disabled: !availability.canAdd,
    "aria-label": `Add ${product.name} to shopping cart`,
  }, [availability.addLabel]);
}

function productCard(shop, product, ratioClass = "ratio-4-3") {
  const availability = productCartAvailability(product);
  const unavailable = !availability.canAdd;
  const sid = shop.shopId || shop.id || shop.slug || "";
  const pid = product.productId || product.id || "";
  return h("li", { class: "savor-card" }, [
    h("div", {
      class: `photo-frame ${ratioClass} is-clickable`,
      role: "button",
      tabindex: "0",
      "data-action": "open-product-detail",
      "data-shop-id": sid,
      "data-product-id": pid,
      "aria-label": `View details for ${product.name}`,
    }, [
      h("img", { src: product.photo || shop.preset, alt: product.name, loading: "lazy" }),
      h("span", { class: `photo-badge num ${product.qty <= 2 || availability.expired ? "is-low" : ""}` }, [
        availability.stockLabel,
      ]),
      h("button", {
        type: "button",
        class: "rollover-pill",
        "data-action": "quick-add-bag",
        "data-shop-id": sid,
        "data-product-id": pid,
        disabled: unavailable,
        "aria-label": `Add ${product.name} to shopping cart`,
      }, [availability.addLabel]),
    ]),
    h("div", { class: "savor-card-body" }, [
      h("div", { class: "local-card-badges" }, [
        h("span", { class: "slot-meta" }, [product.category || "Edition"]),
        sellByBadge(product),
      ]),
      promoBadgeNode(shop, product),
      h("p", { class: "tpl-product" }, [product.name]),
      product.description ? h("p", { class: "slot-meta" }, [product.description]) : null,
      h("div", { class: "local-card-foot" }, [
        priceLabel(shop, product),
        h("span", { class: "card-arrow" }, ["→"]),
      ]),
    ]),
  ]);
}

function tplExtraFrameBody(shop, frameId, interactive = false) {
  const title = shop.design.title || shop.name;
  const story = (shop.design.story || "").trim();
  const products = storefrontProducts(shop);

  if (frameId === "hero-centered") {
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "hero-centered-box" }, [
        h("span", { class: "tpl-kicker" }, ["Centered Showcase"]),
        h("h3", { class: "catalog-title" }, [title]),
        story ? h("p", { class: "about-story-text" }, [story]) : null,
        coverMedia(shop, title, "hero-centered-cover"),
      ]),
      h("div", { class: "savor-catalog" }, [
        h("ul", { class: "savor-grid" }, products.map((p) => productCard(shop, p))),
      ]),
    ]);
  }

  if (frameId === "asymmetric-bento") {
    const [lead, ...rest] = products;
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "strip-minimal-head" }, [
        h("div", {}, [
          h("span", { class: "tpl-kicker" }, ["Featured Spotlight"]),
          h("h3", { class: "catalog-title" }, [title]),
        ]),
        story ? h("p", { class: "about-story-text" }, [story]) : null,
      ]),
      h("div", { class: "bento-spotlight-grid" }, [
        lead ? h("ul", { class: "savor-grid is-one-col" }, [productCard(shop, lead, "ratio-4-3")]) : null,
        h("div", { class: "bento-stack" }, rest.map((p) => h("div", { class: "journal-row" }, [
          h("img", { class: "journal-thumb", src: p.photo || shop.preset, alt: p.name, loading: "lazy" }),
          h("div", { class: "journal-main" }, [
            h("span", { class: "slot-meta" }, [p.category || "Shop"]),
            h("p", { class: "tpl-product" }, [p.name]),
            priceLabel(shop, p),
          ]),
          quickViewRowBtn(shop, p),
        ]))),
      ]),
    ]);
  }

  if (frameId === "list-story") {
    return h("div", { class: "tpl-body catalog-theme" }, [
      h("div", { class: "strip-minimal-head" }, [
        h("div", {}, [
          h("span", { class: "tpl-kicker" }, ["Journal List"]),
          h("h3", { class: "catalog-title" }, [title]),
          story ? h("p", { class: "about-story-text" }, [story]) : null,
        ]),
        h("span", { class: "cat-tag" }, [shop.design.pickup]),
      ]),
      h("ul", { class: "journal-list" }, products.map((p) => h("li", { class: "journal-row" }, [
        h("img", { class: "journal-thumb", src: p.photo || shop.preset, alt: p.name, loading: "lazy" }),
        h("div", { class: "journal-main" }, [
          h("span", { class: "slot-meta" }, [`${p.category || "Item"} · ${p.qty} ready`]),
          h("p", { class: "tpl-product" }, [p.name]),
        ]),
        priceLabel(shop, p),
        quickViewRowBtn(shop, p),
      ]))),
    ]);
  }

  if (frameId === "compact-rows") {
    return h("div", { class: "tpl-body catalog-theme" }, [
      h("div", { class: "catalog-ticker" }, [
        h("span", {}, [`Quick Menu · ${title}`]),
        h("span", {}, [shop.design.pickup]),
      ]),
      story ? h("div", { class: "editorial-story-band" }, [h("p", { class: "about-story-text" }, [story])]) : null,
      h("ul", { class: "compact-menu-list" }, products.map((p) => h("li", { class: "compact-row" }, [
        h("div", { class: "compact-row-left" }, [
          h("img", {
            class: "compact-thumb is-clickable",
            src: p.photo || shop.preset,
            alt: p.name,
            loading: "lazy",
            role: "button",
            tabindex: "0",
            "data-action": "open-product-detail",
            "data-shop-id": shop.shopId || shop.id || shop.slug || "",
            "data-product-id": p.productId || p.id || "",
            "aria-label": `View details for ${p.name}`,
          }),
          h("div", {}, [
            h("strong", { class: "tpl-product" }, [p.name]),
            h("div", { class: "slot-meta" }, [`${p.category || "Menu"} · ${p.qty} left`]),
          ]),
        ]),
        h("div", { class: "actions" }, [
          priceLabel(shop, p),
          quickViewRowBtn(shop, p),
        ]),
      ]))),
    ]);
  }

  if (frameId === "gallery-masonry") {
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "strip-minimal-head" }, [
        h("h3", { class: "catalog-title" }, [title]),
        story ? h("p", { class: "about-story-text" }, [story]) : null,
      ]),
      h("ul", { class: "gallery-masonry-grid" }, products.map((p) => productCard(shop, p, "ratio-4-5"))),
    ]);
  }

  if (frameId === "story-sidebar") {
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "story-sidebar-layout" }, [
        h("aside", { class: "sidebar-story-box" }, [
          coverMedia(shop, title, "catalog-mini-cover"),
          h("span", { class: "tpl-kicker" }, ["About our shop"]),
          h("h3", { class: "catalog-title" }, [title]),
          story ? h("p", { class: "about-story-text" }, [story]) : null,
          h("p", { class: "slot-meta" }, [shop.design.pickup]),
        ]),
        h("div", { class: "story-sidebar-main" }, [
          shopAiSearchBar(shop, interactive),
          h("ul", { class: "savor-grid is-two-col" }, products.map((p) => productCard(shop, p))),
        ]),
      ]),
    ]);
  }

  if (frameId === "poster-split") {
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "poster-split-layout" }, [
        coverMedia(shop, title, "poster-cover-tall"),
        h("div", { class: "bento-stack" }, [
          h("span", { class: "tpl-kicker" }, ["Tall Poster Hero"]),
          h("h3", { class: "catalog-title" }, [title]),
          story ? h("p", { class: "about-story-text" }, [story]) : null,
          ...products.map((p) => h("div", { class: "compact-row" }, [
            h("div", { class: "compact-row-left" }, [
              h("img", {
            class: "compact-thumb is-clickable",
            src: p.photo || shop.preset,
            alt: p.name,
            loading: "lazy",
            role: "button",
            tabindex: "0",
            "data-action": "open-product-detail",
            "data-shop-id": shop.shopId || shop.id || shop.slug || "",
            "data-product-id": p.productId || p.id || "",
            "aria-label": `View details for ${p.name}`,
          }),
              h("strong", { class: "tpl-product" }, [p.name]),
            ]),
            h("div", { class: "actions" }, [
              priceLabel(shop, p),
              quickViewRowBtn(shop, p),
            ]),
          ])),
        ]),
      ]),
    ]);
  }

  if (frameId === "strip-minimal") {
    return h("div", { class: "tpl-body savor-theme" }, [
      h("div", { class: "strip-minimal-head" }, [
        h("div", {}, [
          h("h3", { class: "catalog-title" }, [title]),
          story ? h("p", { class: "about-story-text" }, [story]) : null,
        ]),
        h("div", { class: "local-links" }, categoryFilterButtons(shop)),
      ]),
      h("div", { class: "rail-cover-wrap" }, [coverMedia(shop, title, "rail-cover-inner")]),
      h("div", { class: "savor-catalog" }, [
        h("ul", { class: "savor-grid" }, products.map((p) => productCard(shop, p))),
      ]),
    ]);
  }

  if (frameId === "market-board") {
    return h("div", { class: "tpl-body catalog-theme" }, [
      h("div", { class: "catalog-ticker" }, [
        h("span", {}, [`Market Board · ${shop.design.pickup}`]),
        h("span", { class: "num" }, [`Delivery ${formatHkd(shop.design.deliveryFeeCents)}`]),
      ]),
      h("div", { class: "strip-minimal-head" }, [
        h("h3", { class: "catalog-title" }, [title]),
        h("div", { class: "local-links" }, categoryFilterButtons(shop)),
      ]),
      h("div", { class: "savor-catalog" }, [
        h("ul", { class: "savor-grid is-two-col" }, products.map((p) => productCard(shop, p))),
      ]),
    ]);
  }

  // duo-feature
  const topTwo = products.slice(0, 2);
  const restDuo = products.slice(2);
  return h("div", { class: "tpl-body savor-theme" }, [
    h("div", { class: "strip-minimal-head" }, [
      h("div", {}, [
        h("span", { class: "tpl-kicker" }, ["Dual Highlight"]),
        h("h3", { class: "catalog-title" }, [title]),
      ]),
      story ? h("p", { class: "about-story-text" }, [story]) : null,
    ]),
    h("ul", { class: "duo-feature-grid" }, topTwo.map((p) => productCard(shop, p))),
    restDuo.length ? h("div", { class: "savor-catalog" }, [
      h("ul", { class: "savor-grid" }, restDuo.map((p) => productCard(shop, p))),
    ]) : null,
  ]);
}

function tplStorefrontBody(shop, interactive) {
  const frameId = normalizeFrameId(shop.design.frame || shop.design.variant || (shop.design.theme === "field" ? "rail-shelf" : "split-left"));
  if (frameId === "rail-shelf") return tplShowroomRail(shop, interactive);
  if (frameId === "editorial-banner") return tplEditorialBody(shop, { storyCard: false }, interactive);
  if (frameId === "editorial-story") return tplEditorialBody(shop, { storyCard: true }, interactive);
  if (frameId === "catalog-first") return tplCatalogBody(shop, interactive);
  if (frameId === "split-right") return tplSavorBody(shop, { mirrored: true }, interactive);
  if (frameId === "split-left") return tplSavorBody(shop, { mirrored: false }, interactive);
  const body = tplExtraFrameBody(shop, frameId, interactive);
  if (frameId !== "story-sidebar" && interactive && body) {
    body.prepend(shopAiSearchBar(shop, interactive));
  }
  return body;
}

function tplStockBody(shop) {
  return h("div", { class: "tpl-body tpl-inner-page" }, [
    h("div", { class: "inner-head" }, [
      h("p", { class: "tpl-kicker" }, ["Built-in Page 02 · Live Inventory"]),
      h("h3", { class: "inner-title" }, [`Real-Time Stock · ${shop.design.title || shop.name}`]),
    ]),
    h("div", { class: "inner-grid" }, shop.products.map((product) => h("article", { class: "inner-card stock-photo-card" }, [
      h("img", { class: "stock-thumb", src: product.photo || shop.preset, alt: product.name, loading: "lazy" }),
      h("div", { class: "stock-info" }, [
        h("div", { class: "inner-row" }, [
          h("strong", {}, [product.name]),
          h("span", { class: `stock-pill num ${product.qty <= 2 ? "low" : ""}` }, [
            product.qty <= 2 ? `${product.qty} left` : `${product.qty} in stock`,
          ]),
        ]),
        h("p", { class: "slot-meta" }, [
          product.sellBy
            ? (isSellByExpired(product.sellBy) ? `Past sell-by: ${product.sellBy}` : `Harvest / sell-by: ${product.sellBy}`)
            : product.category || "Available now",
        ]),
        promoBadgeNode(shop, product),
        h("div", { class: "inner-row" }, [
          priceLabel(shop, product),
          h("div", { class: "actions" }, [
            h("button", {
              type: "button",
              class: "chip",
              "data-action": "open-product-detail",
              "data-shop-id": shop.shopId || shop.id || "",
              "data-product-id": product.productId || product.id || "",
            }, ["Details →"]),
            productCartAvailability(product).canAdd
              ? h("button", {
                  type: "button",
                  class: "primary",
                  "data-action": "quick-add-bag",
                  "data-shop-id": shop.shopId || shop.id || shop.slug || "",
                  "data-product-id": product.productId || product.id || "",
                }, ["Add to cart"])
              : h("button", { type: "button", class: "chip", disabled: true }, [
                  productCartAvailability(product).addLabel,
                ]),
          ]),
        ]),
      ]),
    ]))),
  ]);
}

function tplCheckoutBody(shop, customerView = false) {
  if (customerView) return tplCartBody(shop, true);
  const sampleItem = shop.products[0] || { name: "Sample Item", cents: 8000, photo: shop.preset };
  const fee = shop.design.deliveryFeeCents;
  return h("div", { class: "tpl-body tpl-inner-page" }, [
    h("div", { class: "inner-head" }, [
      h("p", { class: "tpl-kicker" }, ["Built-in Page 03 · Fulfilment"]),
      h("h3", { class: "inner-title" }, ["Neighbourhood Pickup or Seller Delivery"]),
    ]),
    h("div", { class: "checkout-cols" }, [
      h("div", { class: "inner-card" }, [
        h("h4", {}, ["1. Fulfilment method"]),
        h("div", { class: "ship-option is-selected" }, [
          h("strong", {}, ["Free Neighbourhood Pickup · HK$0.00"]),
          h("p", { class: "slot-meta" }, [shop.design.pickup]),
        ]),
        h("div", { class: "ship-option" }, [
          h("strong", { class: "num" }, [`Seller Delivery · ${formatHkd(fee)}`]),
          h("p", { class: "slot-meta" }, [shop.design.deliveryNote]),
        ]),
      ]),
      h("div", { class: "inner-card" }, [
        h("h4", {}, ["2. Buyer order summary"]),
        h("div", { class: "summary-item-row" }, [
          h("img", { class: "summary-thumb", src: sampleItem.photo || shop.preset, alt: sampleItem.name }),
          h("div", {}, [
            h("strong", {}, [`1 × ${sampleItem.name}`]),
            h("p", { class: "slot-meta num" }, [formatHkd(sampleItem.cents)]),
          ]),
        ]),
        h("div", { class: "summary-line total-line" }, [
          h("span", {}, ["Direct payment to seller"]),
          h("span", { class: "price num" }, [formatHkd(sampleItem.cents + fee)]),
        ]),
        h("p", { class: "slot-meta" }, ["Unpaid → Receipt uploaded → Seller confirmed → Completed."]),
      ]),
    ]),
  ]);
}

function tplCartBody(shop, interactive = true) {
  const sid = getShopCartKey(shop);
  const title = shop.design?.title || shop.name || "Shop";
  const cart = getShopCart(shop);
  const byId = new Map((shop.products || []).map((p) => [String(p.productId || p.id), p]));
  const methods = (shop.design?.paymentMethods || []).length ? shop.design.paymentMethods : ["PayMe", "FPS", "AlipayHK"];
  const activeMethod = cart.payMethod && methods.includes(cart.payMethod) ? cart.payMethod : methods[0];
  const deliveryFee = Number(shop.design?.deliveryFeeCents || 0);
  const hasCustomQr = Boolean(shop.design?.qrPhotoUrl);

  const enriched = cart.items
    .map((it) => {
      const product = byId.get(String(it.productId));
      if (!product) return null;
      const view = publicProduct(shop, product);
      const stock = Math.max(0, Number(product.qty || 0));
      const unavailable = stock <= 0 || view.expired;
      return {
        ...it,
        product,
        view,
        stock,
        unavailable,
        origUnitCents: view.cents,
        effUnitCents: view.effectiveCents,
        lineOrigCents: view.cents * it.qty,
        lineEffCents: view.effectiveCents * it.qty,
      };
    })
    .filter(Boolean);

  const totalBagCount = enriched.reduce((sum, r) => sum + r.qty, 0);
  const selectableRows = enriched.filter((r) => !r.unavailable);
  const selectedRows = selectableRows.filter((r) => r.selected);
  const selectedCount = selectedRows.reduce((sum, r) => sum + r.qty, 0);
  const allSelected = selectableRows.length > 0 && selectedRows.length === selectableRows.length;

  const origSubtotal = selectedRows.reduce((sum, r) => sum + r.lineOrigCents, 0);
  const effSubtotal = selectedRows.reduce((sum, r) => sum + r.lineEffCents, 0);
  const totalSaving = Math.max(0, origSubtotal - effSubtotal);
  const shippingCents = selectedRows.length > 0 && cart.fulfilment === "delivery" ? deliveryFee : 0;
  const grandTotal = effSubtotal + shippingCents;

  // Step 2: Direct Seller QR Payment (after clicking "Continue to Checkout")
  if (cart.checkoutStep === "pay" && selectedRows.length > 0) {
    return h("div", { class: "tpl-body tpl-inner-page cart-page" }, [
      h("div", { class: "cart-head" }, [
        h("div", {}, [
          h("button", {
            type: "button",
            class: "chip",
            "data-action": "cart-step",
            "data-shop-id": sid,
            "data-step": "cart",
          }, ["← Back to Shopping Cart"]),
          h("h3", { class: "inner-title" }, [`Checkout · ${title}`]),
        ]),
      ]),
      h("div", { class: "cart-grid" }, [
        h("div", { class: "cart-left" }, [
          h("div", { class: "cart-card" }, [
            h("h4", { class: "cart-section-title" }, ["1. Direct Payment via Seller QR"]),
            h("div", { class: "dock-chips" }, methods.map((m) =>
              h("button", {
                type: "button",
                class: "chip",
                "aria-pressed": String(activeMethod === m),
                "data-action": "cart-pay-method",
                "data-shop-id": sid,
                "data-method": m,
              }, [m]),
            )),
            h("div", { class: "cart-qr-box" }, [
              hasCustomQr
                ? h("img", { class: "qr-upload-img qr-live-img", src: shop.design.qrPhotoUrl, alt: `${title} ${activeMethod} payment QR` })
                : qrGraphic(`${title} · ${activeMethod}`),
              h("p", { class: "slot-meta" }, [shop.design.payCodeNote || `Scan to pay via ${activeMethod} and include your order ref.`]),
              h("p", { class: "slot-meta" }, ["Stock is reserved when you click Confirm & Place Order."]),
            ]),
          ]),
          h("div", { class: "cart-card" }, [
            h("h4", { class: "cart-section-title" }, ["2. Your Contact & Receipt"]),
            h("div", { class: "field-pair" }, [
              h("div", { class: "field" }, [
                h("label", { for: `cart-buyer-name-${sid}` }, ["Your name"]),
                h("input", {
                  id: `cart-buyer-name-${sid}`,
                  type: "text",
                  value: cart.buyerName || state.session?.displayName || "",
                  placeholder: "e.g. Alex Wong",
                  "data-role": "cart-buyer-name",
                  "data-shop-id": sid,
                }),
              ]),
              h("div", { class: "field" }, [
                h("label", { for: `cart-buyer-contact-${sid}` }, ["Phone or email"]),
                h("input", {
                  id: `cart-buyer-contact-${sid}`,
                  type: "text",
                  value: cart.buyerContact || state.session?.email || "",
                  placeholder: "For pickup / delivery updates",
                  "data-role": "cart-buyer-contact",
                  "data-shop-id": sid,
                }),
              ]),
            ]),
            h("div", { class: "field" }, [
              h("label", { for: `cart-receipt-${sid}` }, ["Payment receipt screenshot (optional)"]),
              h("input", { id: `cart-receipt-${sid}`, type: "file", accept: "image/*" }),
            ]),
          ]),
        ]),
        h("aside", { class: "cart-summary-card" }, [
          h("h4", { class: "cart-summary-title" }, ["Order Summary"]),
          h("ul", { class: "cart-mini-list" }, selectedRows.map((row) =>
            h("li", { class: "cart-mini-row" }, [
              h("span", {}, [`${row.qty} × ${row.product.name}`]),
              h("span", { class: "num" }, [formatHkd(row.lineEffCents)]),
            ]),
          )),
          h("div", { class: "cart-summary-divider" }),
          h("div", { class: "cart-summary-row" }, [
            h("span", {}, [cart.fulfilment === "delivery" ? "Seller Delivery" : "Free Neighbourhood Pickup"]),
            h("span", { class: "num" }, [formatHkd(shippingCents)]),
          ]),
          cart.fulfilment === "delivery" && cart.deliveryAddress
            ? h("p", { class: "slot-meta" }, [`Deliver to: ${cart.deliveryAddress}`])
            : h("p", { class: "slot-meta" }, [shop.design.pickup || "Pickup at neighbourhood shop"]),
          h("div", { class: "cart-summary-row is-total" }, [
            h("strong", {}, ["Total"]),
            h("strong", { class: "num" }, [formatHkd(grandTotal)]),
          ]),
          h("button", {
            type: "button",
            class: "primary cart-checkout-btn",
            "data-action": "cart-place-order",
            "data-shop-id": sid,
          }, [`Confirm & Place Order (${formatHkd(grandTotal)})`]),
        ]),
      ]),
    ]);
  }

  // Step 1: Zalora-style 2-column Shopping Cart (merged Pickup & Delivery + Item list + Sticky Order Summary)
  return h("div", { class: "tpl-body tpl-inner-page cart-page" }, [
    h("div", { class: "cart-head" }, [
      h("h3", { class: "inner-title" }, [`Shopping Cart (${totalBagCount})`]),
      interactive
        ? h("button", { type: "button", class: "chip", "data-action": "tpl-tab", "data-id": "storefront" }, ["← Continue shopping"])
        : null,
    ]),

    cart.lastOrder
      ? h("div", { class: "cart-card cart-order-success", role: "status" }, [
          h("div", { class: "inner-row" }, [
            h("strong", {}, [`Order ${cart.lastOrder.ref} placed!`]),
            h("span", { class: "stock-pill" }, [cart.lastOrder.method]),
          ]),
          h("p", { class: "slot-meta" }, [
            `${cart.lastOrder.product} · Total ${formatHkd(cart.lastOrder.cents)} · ${cart.lastOrder.fulfilmentNote || cart.lastOrder.fulfilment}`,
          ]),
          cart.lastOrder.trackingToken
            ? h("div", { class: "actions" }, [
                h("a", {
                  class: "chip",
                  href: `#/order/${encodeURIComponent(cart.lastOrder.trackingToken)}`,
                }, ["Track this order →"]),
              ])
            : null,
        ])
      : null,

    enriched.length === 0
      ? h("div", { class: "cart-card cart-empty" }, [
          h("h4", {}, ["Your Shopping Cart is empty"]),
          h("p", { class: "slot-meta" }, [`Explore items in ${title} and tap "Add to cart" to build your order.`]),
          interactive
            ? h("button", {
                type: "button",
                class: "primary",
                "data-action": "tpl-tab",
                "data-id": "storefront",
              }, [`Browse items in ${title} →`])
            : null,
        ])
      : h("div", { class: "cart-grid" }, [
          h("div", { class: "cart-left" }, [
            // Merged Pickup & Delivery selector card (modeled after Zalora's top address/fulfilment card)
            h("section", { class: "cart-card cart-fulfilment-card", "aria-label": "Pickup and delivery options" }, [
              h("h4", { class: "cart-section-title" }, ["Pickup & Delivery"]),
              h("div", { class: "cart-fulfilment-options" }, [
                h("button", {
                  type: "button",
                  class: `cart-ship-choice ${cart.fulfilment !== "delivery" ? "is-selected" : ""}`,
                  "aria-pressed": String(cart.fulfilment !== "delivery"),
                  "data-action": "cart-fulfilment",
                  "data-shop-id": sid,
                  "data-mode": "pickup",
                }, [
                  h("div", { class: "cart-ship-top" }, [
                    h("strong", {}, ["Free Neighbourhood Pickup"]),
                    h("span", { class: "num" }, ["HK$0.00"]),
                  ]),
                  h("span", { class: "slot-meta" }, [shop.design.pickup || "Free local pickup at seller studio"]),
                ]),
                h("button", {
                  type: "button",
                  class: `cart-ship-choice ${cart.fulfilment === "delivery" ? "is-selected" : ""}`,
                  "aria-pressed": String(cart.fulfilment === "delivery"),
                  "data-action": "cart-fulfilment",
                  "data-shop-id": sid,
                  "data-mode": "delivery",
                }, [
                  h("div", { class: "cart-ship-top" }, [
                    h("strong", {}, ["Seller Local Delivery"]),
                    h("span", { class: "num" }, [formatHkd(deliveryFee)]),
                  ]),
                  h("span", { class: "slot-meta" }, [shop.design.deliveryNote || "Tracked local courier"]),
                ]),
              ]),
              cart.fulfilment === "delivery"
                ? h("div", { class: "field cart-address-field" }, [
                    h("label", { for: `cart-address-${sid}` }, ["Delivery address"]),
                    h("input", {
                      id: `cart-address-${sid}`,
                      type: "text",
                      value: cart.deliveryAddress || "",
                      placeholder: "Flat, Floor, Building, Street, District (Hong Kong)",
                      "data-role": "cart-delivery-address",
                      "data-shop-id": sid,
                    }),
                  ])
                : null,
            ]),

            // Shop items group card (Zalora-style store card with checkboxes, thumbnails, qty +/- and delete)
            h("section", { class: "cart-card cart-items-card", "aria-label": `Items from ${title}` }, [
              h("div", { class: "cart-shop-head" }, [
                h("label", { class: "cart-check-label" }, [
                  h("input", {
                    type: "checkbox",
                    checked: allSelected,
                    disabled: selectableRows.length === 0,
                    "data-role": "cart-select-all",
                    "data-shop-id": sid,
                    "aria-label": `Select all items from ${title}`,
                  }),
                  h("strong", {}, [title]),
                ]),
                h("span", { class: "slot-meta" }, [
                  cart.fulfilment === "delivery" ? `Delivery ${formatHkd(deliveryFee)}` : "Free Pickup",
                ]),
              ]),
              h("ul", { class: "cart-item-list" }, enriched.map((row) => {
                const pid = String(row.productId);
                const pctOff = row.origUnitCents > 0 && row.effUnitCents < row.origUnitCents
                  ? Math.round(((row.origUnitCents - row.effUnitCents) / row.origUnitCents) * 100)
                  : 0;
                return h("li", { class: `cart-item-row ${row.unavailable ? "is-unavailable" : ""}` }, [
                  h("input", {
                    type: "checkbox",
                    class: "cart-item-check",
                    checked: row.selected && !row.unavailable,
                    disabled: row.unavailable,
                    "data-role": "cart-select-item",
                    "data-shop-id": sid,
                    "data-product-id": pid,
                    "aria-label": `Select ${row.product.name}`,
                  }),
                  h("img", {
                    class: "cart-item-thumb is-clickable",
                    src: row.product.photo || defaultPhotoFor(shop),
                    alt: row.product.name,
                    loading: "lazy",
                    role: "button",
                    tabindex: "0",
                    "data-action": "open-product-detail",
                    "data-shop-id": sid,
                    "data-product-id": pid,
                    "aria-label": `View details for ${row.product.name}`,
                  }),
                  h("div", { class: "cart-item-body" }, [
                    h("div", { class: "cart-item-top" }, [
                      h("div", { class: "cart-item-title-wrap" }, [
                        h("strong", { class: "cart-item-name" }, [row.product.name]),
                        h("div", { class: "cart-item-meta" }, [
                          row.product.category ? h("span", { class: "slot-meta" }, [row.product.category]) : null,
                          h("span", { class: `stock-pill num ${row.stock <= 2 || row.unavailable ? "low" : ""}` }, [
                            row.view.expired ? "Past sell-by" : row.stock <= 0 ? "Sold out" : row.stock <= 2 ? `${row.stock} left` : `${row.stock} in stock`,
                          ]),
                          row.view.promoBadge ? h("span", { class: "promo-badge" }, [row.view.promoBadge]) : null,
                        ]),
                      ]),
                      h("button", {
                        type: "button",
                        class: "chip cart-remove-btn",
                        "data-action": "cart-remove",
                        "data-shop-id": sid,
                        "data-product-id": pid,
                        "aria-label": `Remove ${row.product.name} from shopping cart`,
                      }, ["Remove"]),
                    ]),
                    h("div", { class: "cart-item-bottom" }, [
                      h("div", { class: "cart-qty-stepper", role: "group", "aria-label": `Quantity for ${row.product.name}` }, [
                        h("button", {
                          type: "button",
                          class: "cart-qty-btn",
                          "data-action": "cart-qty-dec",
                          "data-shop-id": sid,
                          "data-product-id": pid,
                          "aria-label": `Decrease quantity of ${row.product.name}`,
                        }, ["−"]),
                        h("span", { class: "cart-qty-val num" }, [String(row.qty)]),
                        h("button", {
                          type: "button",
                          class: "cart-qty-btn",
                          disabled: row.unavailable || row.qty >= row.stock,
                          "data-action": "cart-qty-inc",
                          "data-shop-id": sid,
                          "data-product-id": pid,
                          "aria-label": `Increase quantity of ${row.product.name}`,
                        }, ["+"]),
                      ]),
                      h("div", { class: "cart-item-price" }, [
                        h("strong", { class: "price num" }, [formatHkd(row.lineEffCents)]),
                        pctOff > 0
                          ? h("span", { class: "cart-item-was num" }, [`${formatHkd(row.lineOrigCents)}  -${pctOff}%`])
                          : null,
                      ]),
                    ]),
                  ]),
                ]);
              })),
            ]),
          ]),

          // Right column: Sticky Order Summary card (Zalora-style, no promo banner, no platform fee line)
          h("aside", { class: "cart-summary-card", "aria-label": "Order summary" }, [
            h("h4", { class: "cart-summary-title" }, ["Order Summary"]),
            h("div", { class: "cart-summary-row" }, [
              h("span", {}, [`Sub-total (${selectedCount} item${selectedCount === 1 ? "" : "s"})`]),
              h("span", { class: "num" }, [formatHkd(origSubtotal)]),
            ]),
            totalSaving > 0
              ? h("div", { class: "cart-summary-row is-saving" }, [
                  h("span", {}, ["Total Saving"]),
                  h("span", { class: "num" }, [`- ${formatHkd(totalSaving)}`]),
                ])
              : null,
            h("div", { class: "cart-summary-row" }, [
              h("span", {}, [cart.fulfilment === "delivery" ? `Shipping (${title})` : "Pickup"]),
              h("span", { class: "num" }, [shippingCents > 0 ? formatHkd(shippingCents) : "Free"]),
            ]),
            h("div", { class: "cart-summary-divider" }),
            h("div", { class: "cart-summary-row is-total" }, [
              h("strong", {}, ["Total"]),
              h("strong", { class: "num" }, [formatHkd(grandTotal)]),
            ]),
            h("button", {
              type: "button",
              class: "primary cart-checkout-btn",
              disabled: selectedCount === 0,
              "data-action": "cart-step",
              "data-shop-id": sid,
              "data-step": "pay",
            }, [`Continue to Checkout (${selectedCount})`]),
          ]),
        ]),
  ]);
}

function tplPaymentBody(shop, interactive = true) {
  return tplCartBody(shop, interactive);
}

export function filterAndSortProducts(
  products = [],
  { category = "", query = "", inStockOnly = false, sort = "featured", sales = [], salesCounts = null, popularProductIds = [] } = {},
) {
  const soldById = new Map();
  const soldByName = new Map();
  if (Array.isArray(popularProductIds) && popularProductIds.length) {
    popularProductIds.forEach((pid, idx) => {
      soldById.set(pid, popularProductIds.length - idx);
    });
  }
  if (salesCounts && typeof salesCounts === "object") {
    for (const [k, v] of Object.entries(salesCounts)) {
      if (k.startsWith("id:")) soldById.set(k.slice(3), Number(v || 0));
      else if (k.startsWith("name:")) soldByName.set(k.slice(5), Number(v || 0));
    }
  }
  for (const s of sales || []) {
    const qty = Number(s.qty || 1);
    if (s.productId) {
      soldById.set(s.productId, (soldById.get(s.productId) || 0) + qty);
    }
    const key = String(s.product || "").trim().toLowerCase();
    if (key) soldByName.set(key, (soldByName.get(key) || 0) + qty);
  }

  const q = String(query || "").trim().toLowerCase();
  const rawCat = String(category || "").trim();
  const catLower = rawCat.toLowerCase();

  const filtered = (products || []).filter((p) => {
    if (rawCat !== "" && String(p.category || "Featured").trim().toLowerCase() !== catLower) return false;
    if (inStockOnly && (!Number.isInteger(p.qty) || p.qty <= 0)) return false;
    if (q) {
      const hay = [p.name, p.category, ...(p.tags || []), ...(p.photoTags || [])].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const hotScore = (p, idx) => {
    const sold = (p.id && soldById.has(p.id))
      ? soldById.get(p.id)
      : (soldByName.get(String(p.name || "").trim().toLowerCase()) || 0);
    const scarcity = p.qty > 0 && p.qty <= 4 ? 2 : p.qty > 0 ? 1 : 0;
    return sold * 10 + scarcity + (p.hot ? 5 : 0) - idx * 0.01;
  };

  if (sort === "price-asc") {
    return [...filtered].sort((a, b) => (a.cents || 0) - (b.cents || 0));
  }
  if (sort === "price-desc") {
    return [...filtered].sort((a, b) => (b.cents || 0) - (a.cents || 0));
  }
  if (sort === "hot") {
    return [...filtered]
      .map((p, idx) => ({ p, score: hotScore(p, idx) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.p);
  }
  return filtered;
}

function storefrontBrowseBar(shop, filteredCount, totalCount) {
  const cats = categoriesFor(shop);
  const activeCat = cats.find((c) => c.toLowerCase() === String(state.shopCategory || "").toLowerCase()) || "";
  const hasActiveFilter = activeCat !== "" || Boolean(state.shopQuery.trim()) || Boolean(state.shopFocusProductId) || state.shopInStockOnly || state.shopSort !== "featured";

  return h("div", { class: "store-browse-bar", role: "region", "aria-label": "Filter and sort products" }, [
    h("div", { class: "store-browse-cats", role: "group", "aria-label": "Filter by category" }, [
      h("button", {
        class: `chip ${activeCat === "" ? "is-on" : ""}`,
        "aria-pressed": String(activeCat === ""),
        "data-action": "shop-cat",
        "data-id": "",
      }, [`All (${totalCount})`]),
      ...cats.map((cat) => h("button", {
        class: `chip ${activeCat === cat ? "is-on" : ""}`,
        "aria-pressed": String(activeCat === cat),
        "data-action": "shop-cat",
        "data-id": cat,
      }, [cat])),
    ]),
    h("div", { class: "store-browse-controls" }, [
      h("input", {
        "data-role": "shop-filter-query",
        type: "search",
        class: "store-filter-input",
        placeholder: "Search items or tags...",
        value: state.shopQuery,
        "aria-label": "Search products in this shop",
      }),
      h("button", {
        class: `chip ${state.shopInStockOnly ? "is-on" : ""}`,
        "aria-pressed": String(state.shopInStockOnly),
        "data-action": "shop-instock",
      }, ["In stock only"]),
      h("label", { class: "store-sort-wrap" }, [
        h("span", { class: "visually-hidden" }, ["Sort products"]),
        h("select", { "data-role": "shop-sort", class: "store-sort-select", "aria-label": "Sort products" }, [
          ["featured", "Sort: Featured"],
          ["hot", "Sort: Hot / Best Seller"],
          ["price-asc", "Price: Low to High"],
          ["price-desc", "Price: High to Low"],
        ].map(([val, label]) => h("option", { value: val, selected: state.shopSort === val }, [label]))),
      ]),
      h("span", { class: "slot-meta num store-count" }, [`${filteredCount} / ${totalCount}`]),
      hasActiveFilter
        ? h("button", { class: "chip", "data-action": "shop-reset-filter" }, ["Reset"])
        : null,
    ]),
  ]);
}

function storefrontFooter(shop, interactive, customerView = false) {
  const methods = (shop.design.paymentMethods || ["PayMe", "FPS", "AlipayHK"]);
  return h("footer", { class: "store-info-footer", "aria-label": "Shop pickup, delivery and direct payment details" }, [
    h("div", { class: "store-info-grid" }, [
      h("div", { class: "store-info-col" }, [
        h("span", { class: "tpl-kicker" }, ["Self Pickup"]),
        h("p", { class: "store-info-text" }, [shop.design.pickup || "Local neighbourhood studio pickup available"]),
      ]),
      h("div", { class: "store-info-col" }, [
        h("span", { class: "tpl-kicker" }, ["Local Delivery"]),
        h("p", { class: "store-info-text num" }, [
          `${formatHkd(shop.design.deliveryFeeCents || 0)} · ${shop.design.deliveryNote || "Tracked local courier"}`,
        ]),
      ]),
      h("div", { class: "store-info-col" }, [
        h("span", { class: "tpl-kicker" }, ["Direct QR Payment"]),
        h("div", { class: "store-pay-pills" }, methods.map((m) =>
          h("span", { class: "showroom-pill-lite" }, [m]),
        )),
      ]),
    ]),
    interactive
      ? h("div", { class: "store-info-cta" }, [
          customerView
            ? null
            : h("button", { class: "chip", "data-action": "tpl-tab", "data-id": "stock" }, ["Check Live Stock"]),
          h("button", { class: "primary", "data-action": "tpl-tab", "data-id": "payment" }, [
            getShopCartCount(shop) > 0 ? `Shopping Cart (${getShopCartCount(shop)}) →` : "Shopping Cart →",
          ]),
        ])
      : null,
  ]);
}

function storefront(shop, tab = "storefront", interactive = false, { customerView = false } = {}) {
  const theme = shop.design.theme === "bloom" ? "bloom" : "field";
  const skin = shop.design.skin || shop.skin || "muji";
  // Enforce customer boundary: both Guest and Signed-in Customers never see Live Stock inventory tab
  const effectiveTab = customerView && tab === "stock" ? "storefront" : tab;
  let body = null;
  let browseBar = null;
  let footer = null;
  if (effectiveTab === "checkout") body = tplCheckoutBody(shop, customerView);
  else if (effectiveTab === "payment") body = tplPaymentBody(shop, interactive);
  else {
    const allProducts = shop.products || [];
    const cats = categoriesFor(shop);
    const activeCat = cats.find((c) => c.toLowerCase() === String(state.shopCategory || "").toLowerCase()) || "";
    const filteredProducts = state.shopFocusProductId
      ? allProducts.filter((p) => p.id === state.shopFocusProductId || p.productId === state.shopFocusProductId)
      : filterAndSortProducts(allProducts, {
          category: activeCat,
          query: state.shopQuery,
          inStockOnly: state.shopInStockOnly,
          sort: state.shopSort,
          sales: shop.sales || [],
          salesCounts: shop.salesCounts || null,
          popularProductIds: shop.popularProductIds || [],
        });
    browseBar = storefrontBrowseBar(shop, filteredProducts.length, allProducts.length);
    if (filteredProducts.length) {
      const viewShop = { ...shop, products: filteredProducts, _allCategories: cats };
      body = effectiveTab === "stock" ? tplStockBody(viewShop) : tplStorefrontBody(viewShop, interactive);
    } else {
      body = h("div", { class: "tpl-body tpl-inner-page" }, [
        h("div", { class: "empty-ops-box" }, [
          h("p", {}, ["No products match your current category or filter."]),
          h("button", { class: "primary", "data-action": "shop-reset-filter" }, ["Show all items"]),
        ]),
      ]);
    }
    if (effectiveTab === "storefront") {
      footer = storefrontFooter(shop, interactive, customerView);
    }
  }

  return h("article", { class: `tpl tpl-${theme} skin-${skin}` }, [
    tplSubnav(shop, effectiveTab, interactive, customerView),
    browseBar,
    body,
    footer,
  ]);
}

function sampleShopForPreset(preset) {
  const sample = shopSeedFromNiche(`preview-${preset.key}`, preset.niche, preset.themeId, preset.variant, "published");
  sample.skin = preset.skin || sample.skin;
  sample.design.skin = preset.skin || sample.design.skin;
  return sample;
}

function handheldPhotoPreview(sample, preset) {
  return h("div", { class: "compact-view", "aria-hidden": "true" }, [
    h("div", { class: "compact-bar" }),
    h("div", { class: "compact-screen" }, [
      h("div", { class: "compact-hero-img" }, [
        h("img", { src: preset.mobilePhoto, alt: "" }),
        h("div", { class: "compact-hero-overlay" }, [
          h("p", { class: "compact-title" }, [sample.name]),
        ]),
      ]),
      h("div", { class: "compact-thumbs" }, sample.products.slice(0, 2).map((p) => h("div", { class: "compact-thumb-card" }, [
        h("img", { src: p.photo, alt: "" }),
        h("div", { class: "compact-thumb-meta" }, [
          h("span", {}, [p.name]),
          h("strong", { class: "num" }, [formatHkd(p.cents)]),
        ]),
      ]))),
    ]),
  ]);
}

/* =========================================================
   FAITHFUL INSIDE-LAYOUT MINI PREVIEWS (Each Card Shows Its True Architecture)
   ========================================================= */
function miniLayoutPreview(sample, preset) {
  const v = preset.variant || "split";
  const prods = sample.products;
  const cats = categoriesFor(sample).slice(0, 3);

  /* 1. Horizontal Runway Rail miniature */
  if (v === "rail") {
    return h("div", { class: "mini-arch mini-rail" }, [
      h("div", { class: "mini-rail-head" }, [
        h("strong", {}, [sample.name]),
        h("span", {}, ["Horizontal lookbook rail"]),
      ]),
      h("div", { class: "mini-rail-strip" }, prods.slice(0, 3).map((item) => h("div", { class: "mini-rail-card" }, [
        h("img", { src: item.photo, alt: item.name, loading: "lazy" }),
        h("span", { class: "num" }, [formatHkd(item.cents)]),
      ]))),
      h("div", { class: "mini-rail-dock" }, cats.map((cat, idx) => h("span", {
        class: `mini-dock-pill ${idx === 0 ? "is-on" : ""}`,
      }, [cat]))),
    ]);
  }

  /* 2. Full-Bleed Panoramic Editorial miniature */
  if (v === "editorial") {
    return h("div", { class: "mini-arch mini-editorial" }, [
      h("div", { class: "mini-ed-hero" }, [
        h("img", { src: preset.coverPhoto, alt: preset.name, loading: "lazy" }),
        h("div", { class: "mini-ed-overlay" }, [
          h("strong", {}, [sample.name]),
          h("span", { class: "mini-ed-btn" }, ["Explore →"]),
        ]),
      ]),
      h("div", { class: "mini-ed-row" }, prods.slice(0, 3).map((item) => h("div", { class: "mini-ed-tile" }, [
        h("img", { src: item.photo, alt: item.name, loading: "lazy" }),
        h("span", { class: "num" }, [formatHkd(item.cents)]),
      ]))),
    ]);
  }

  /* 3. Quick-Shop Ticker + Instant Grid miniature */
  if (v === "catalog") {
    return h("div", { class: "mini-arch mini-catalog" }, [
      h("div", { class: "mini-cat-ticker" }, [`Free Pickup · ${sample.name} · 0% Fee`]),
      h("div", { class: "mini-cat-chips" }, cats.map((cat, idx) => h("span", {
        class: `mini-cat-chip ${idx === 0 ? "is-on" : ""}`,
      }, [cat]))),
      h("div", { class: "mini-cat-grid" }, prods.slice(0, 4).map((item) => h("div", { class: "mini-cat-card" }, [
        h("img", { src: item.photo, alt: item.name, loading: "lazy" }),
        h("span", { class: "num" }, [formatHkd(item.cents)]),
      ]))),
    ]);
  }

  /* 4. 50/50 Split Bento Hero miniature */
  return h("div", { class: "mini-arch mini-split" }, [
    h("div", { class: "mini-split-top" }, [
      h("div", { class: "mini-split-copy" }, [
        h("span", { class: "mini-split-tag" }, ["0% Fee"]),
        h("strong", {}, [sample.name]),
        h("span", { class: "mini-split-cta" }, ["Shop →"]),
      ]),
      h("div", { class: "mini-split-photo" }, [
        h("img", { src: preset.coverPhoto, alt: preset.name, loading: "lazy" }),
      ]),
    ]),
    h("div", { class: "mini-split-row" }, prods.slice(0, 3).map((item) => h("div", { class: "mini-split-tile" }, [
      h("img", { src: item.photo, alt: item.name, loading: "lazy" }),
      h("span", { class: "num" }, [formatHkd(item.cents)]),
    ]))),
  ]);
}

function renderPresetCard(preset, currentShop) {
  const sample = sampleShopForPreset(preset);
  const skin = preset.skin || "muji";
  const isSelected = currentShop.niche === preset.niche && (currentShop.design.variant || "") === preset.variant && (currentShop.design.skin || "muji") === skin;
  const layoutLabels = {
    rail: "Runway Rail",
    split: "50/50 Split Hero",
    editorial: "Full-Bleed Banner",
    catalog: "Quick-Shop Grid",
  };

  return h("article", {
    class: `theme-card-2026 skin-${skin} ${isSelected ? "is-active" : ""}`,
    "data-reveal": "",
  }, [
    h("div", {
      class: "card-media-stage",
      "data-action": "inspect-preset",
      "data-key": preset.key,
      role: "button",
      tabindex: "0",
      "aria-label": `Preview ${preset.name}`,
    }, [
      h("div", { class: "desktop-window" }, [
        h("div", { class: "preview-head" }, [
          h("span", { class: "preview-path" }, [`mainsite.com/${sample.slug}`]),
          h("span", { class: "window-mode" }, [layoutLabels[preset.variant] || "Storefront"]),
        ]),
        miniLayoutPreview(sample, preset),
      ]),
      handheldPhotoPreview(sample, preset),
      h("span", { class: "showcase-hover-pill" }, ["Open Interactive 4-Page Demo ↗"]),
    ]),

    h("div", { class: "card-body-2026" }, [
      h("div", { class: "card-head-row" }, [
        h("div", {}, [
          h("p", { class: "card-eyebrow" }, [preset.eyebrow]),
          h("h3", { class: "card-title-2026" }, [preset.name]),
        ]),
        h("span", { class: `axis-badge axis-${preset.axis}` }, [
          preset.axis === "layout" ? "Design-Facing" : "Product-Facing",
        ]),
      ]),
      h("p", { class: "card-desc-2026" }, [preset.note]),
      h("div", { class: "tag-row" }, preset.tags.map((tag) => h("span", { class: "pill-tag" }, [tag]))),
      h("div", { class: "card-actions" }, [
        h("button", { "data-action": "inspect-preset", "data-key": preset.key }, ["Preview 4 pages"]),
        h("button", { class: "primary", "data-action": "use-preset", "data-key": preset.key }, ["Start with this →"]),
      ]),
    ]),
  ]);
}

function say(message) {
  const el = document.querySelector("#status");
  if (el) el.textContent = message;
}

function syncHash() {
  if (typeof window === "undefined") return;
  if (state.view === "live-shop" && state.liveSlug) {
    window.history.replaceState(null, "", `#/shop/${state.liveSlug}`);
  } else if (state.view === "order-status" && state.orderToken) {
    window.history.replaceState(null, "", `#/order/${encodeURIComponent(state.orderToken)}`);
  } else if (state.view === "account") {
    window.history.replaceState(null, "", "#/account");
  } else if (
    window.location.hash.startsWith("#/shop/") ||
    window.location.hash.startsWith("#/order/") ||
    window.location.hash === "#/account"
  ) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
}

function setRole(role) {
  state.role = role;
  state.view = role === "ngo" ? "shops" : "home";
  state.confirmRemove = "";
  closeInspect();
  syncHash();
  say(role === "ngo" ? "NGO admin console." : "Seller studio ready.");
  render();
}

function go(view) {
  if (state.role === "ngo" && view !== "shops" && view !== "live-shop") return;
  if (state.role === "owner" && (!state.session?.shopId || !state.shops[state.session.shopId])) return;
  const leavingLiveShop = state.view === "live-shop" && view !== "live-shop";
  state.view = view;
  if (view === "live-shop") {
    state.previewShop = null;
    state.tplTab = "storefront";
    resetShopBrowseFilters();
    resetStoreCat();
    const ownShop = current();
    state.liveSlug = ownShop?.published?.slug || ownShop?.slug || state.liveSlug;
  }
  if (leavingLiveShop) {
    state.tplTab = "storefront";
    state.previewShop = null;
    resetStoreCat();
  }
  syncHash();
  render();
}

let focusKey = "";

function render() {
  const vis = getRoleVisibility(state.session);
  if (typeof document !== "undefined" && document.body) {
    document.body.dataset.viewMode = (!vis.canSeeStudioTools && (state.view === "live-shop" || state.view === "order-status" || state.view === "account"))
      ? "customer-live"
      : "studio";
  }
  paintSessionBar();
  paintDemoSwitcher();
  paintNav();
  const main = document.querySelector("#main");
  const key = `${state.role}|${state.view}|${state.active}|${state.liveSlug}|${state.orderToken || ""}`;
  const isNewRoute = Boolean(focusKey && focusKey !== key);
  if (isNewRoute) stopReadAloud();
  const nextNode = viewNode();
  if (isNewRoute && nextNode) nextNode.classList.add("view-enter");
  main.replaceChildren(nextNode);
  syncDialog();
  renderAiDrawer();
  wireRails(document);
  wireScrollMotion(main, { immediate: !isNewRoute && Boolean(focusKey) });
  schedulePersistState();
  if (isNewRoute) {
    const heading = main.querySelector("h1");
    if (heading) heading.focus();
  }
  focusKey = key;
}

let externalAddToCartHandler = null;

function openDefaultProductDetail(shopId, productId) {
  if (typeof document === "undefined") return false;
  const dialog = document.querySelector("#product-dialog");
  if (!dialog) return false;

  const shop = resolveShopByIdOrSlug(shopId)
    || state.shops[shopId]?.published
    || state.shops[shopId]
    || sharedStore.listPublished().find((s) => s.shopId === shopId || s.id === shopId)
    || findPublishedBySlug(state.liveSlug);
  const products = shop?.products || [];
  const product = products.find((p) => String(p.productId || p.id) === String(productId));
  if (!shop || !product) return false;

  const sid = shop.shopId || shop.id || shop.slug || shopId;
  const pid = String(product.productId || product.id || productId);
  const availability = productCartAvailability(product);
  const expired = availability.expired;
  const stock = availability.stock;
  const canBuy = availability.canAdd;
  const sameItem = state.productDetailShopId === sid && state.productDetailProductId === pid;
  const requestedQty = sameItem ? cartQtyInt(state.productDetailQty, 1) : 1;
  const detailQty = canBuy ? Math.min(Math.max(1, requestedQty), stock) : 1;
  state.productDetailShopId = sid;
  state.productDetailProductId = pid;
  state.productDetailQty = detailQty;

  const stockLabel = availability.stockLabel;
  const tags = Array.isArray(product.tags) ? product.tags : [];

  dialog.replaceChildren(
    h("div", { class: "product-qv" }, [
      h("div", { class: "product-qv-media" }, [
        h("img", {
          src: product.photo || defaultPhotoFor(shop),
          alt: product.name,
        }),
      ]),
      h("div", { class: "product-qv-body" }, [
        h("div", { class: "product-qv-head" }, [
          h("div", {}, [
            h("p", { class: "slot-meta" }, [shop.design?.title || shop.name || "Neighbourhood shop"]),
            h("h2", { id: "product-modal-title" }, [product.name]),
          ]),
          h("button", {
            type: "button",
            class: "chip",
            "data-action": "close-product-detail",
            "aria-label": "Close product details",
          }, ["✕"]),
        ]),
        h("div", { class: "product-qv-price" }, [priceLabel(shop, product), promoBadgeNode(shop, product)]),
        h("div", { class: "tag-row" }, [
          h("span", { class: "pill-tag" }, [stockLabel]),
          product.category ? h("span", { class: "pill-tag" }, [product.category]) : null,
          product.sellBy ? h("span", { class: "pill-tag" }, [expired ? `Past sell-by ${product.sellBy}` : `Best by ${product.sellBy}`]) : null,
        ]),
        product.description || product.note
          ? h("p", { class: "note" }, [product.description || product.note])
          : h("p", { class: "note" }, [
              "Direct neighbourhood maker item. Free neighbourhood pickup or seller-arranged local delivery.",
            ]),
        tags.length
          ? h("div", { class: "tag-row" }, tags.slice(0, 6).map((t) => h("span", { class: "pill-tag" }, [`#${t}`])))
          : null,
        canBuy
          ? h("div", { class: "product-qv-qty" }, [
              h("span", { class: "slot-meta" }, ["Quantity"]),
              h("div", { class: "cart-qty-stepper", role: "group", "aria-label": `Quantity for ${product.name}` }, [
                h("button", {
                  type: "button",
                  class: "cart-qty-btn",
                  "data-action": "product-qty-dec",
                  "data-shop-id": sid,
                  "data-product-id": pid,
                  disabled: detailQty <= 1,
                  "aria-label": `Decrease quantity of ${product.name}`,
                }, ["−"]),
                h("span", { class: "cart-qty-val num" }, [String(detailQty)]),
                h("button", {
                  type: "button",
                  class: "cart-qty-btn",
                  "data-action": "product-qty-inc",
                  "data-shop-id": sid,
                  "data-product-id": pid,
                  disabled: detailQty >= stock,
                  "aria-label": `Increase quantity of ${product.name}`,
                }, ["+"]),
              ]),
              h("span", { class: "slot-meta num" }, [`${stock} available`]),
            ])
          : null,
        h("div", { class: "actions" }, [
          canBuy
            ? h("button", {
                type: "button",
                class: "primary",
                "data-action": "quick-add-bag",
                "data-shop-id": sid,
                "data-product-id": pid,
                "data-qty": String(detailQty),
              }, [detailQty > 1 ? `Add ${detailQty} to cart` : "Add to cart"])
            : h("button", { type: "button", class: "chip", disabled: true }, [availability.addLabel]),
          h("button", {
            type: "button",
            class: "chip",
            "data-action": "open-cart-from-detail",
          }, ["View Shopping Cart →"]),
          h("button", { type: "button", class: "chip", "data-action": "close-product-detail" }, ["Close"]),
        ]),
      ]),
    ]),
  );
  if (!dialog.open) dialog.showModal();
  return true;
}

if (typeof window !== "undefined") {
  if (typeof window.openProductDetail !== "function") {
    window.openProductDetail = openDefaultProductDetail;
  }
  window.NeighbourStudioApi = Object.freeze({
    registerProductDetailHandler(fn) {
      if (typeof fn === "function") window.openProductDetail = fn;
    },
    registerAddToCartHandler(fn) {
      if (typeof fn === "function") externalAddToCartHandler = fn;
    },
    openDefaultProductDetail,
    getContractActor: () => toContractActor(state.session),
    getRoleVisibility: () => getRoleVisibility(state.session),
    ensureGuestSession: () => ensureGuestCustomerSession(),
    sharedStore,
    createOrderTrackingToken: (order) => createOrderTrackingToken(orderTrackingTokens, order),
    resolveOrderTrackingToken: (token, orders) => resolveOrderTrackingToken(orderTrackingTokens, token, orders),
    deleteCustomerAccount: (actor, targetUserId, orders = []) =>
      deleteCustomerAccount(actor, targetUserId, { profiles: customerProfiles, orders }),
  });
}

let scrollBarBound = false;
function wireScrollMotion(root, { immediate = false } = {}) {
  if (typeof window === "undefined") return;
  if (!scrollBarBound) {
    scrollBarBound = true;
    const bar = document.querySelector("#top-bar");
    const progress = document.querySelector("#scroll-progress");
    let ticking = false;
    const syncScroll = () => {
      ticking = false;
      const y = window.scrollY || 0;
      if (bar) bar.classList.toggle("is-scrolled", y > 12);
      if (progress) {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const ratio = Math.min(1, Math.max(0, y / max));
        progress.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    };
    window.addEventListener("scroll", () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(syncScroll);
      }
    }, { passive: true });
    syncScroll();
  }

  if (!root) return;
  const targets = [...root.querySelectorAll("[data-reveal]")];
  if (!targets.length) return;
  targets.forEach((el, idx) => {
    el.style.setProperty("--stagger", String(Math.min(idx, 5)));
  });

  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (immediate || reduced || typeof IntersectionObserver === "undefined") {
    for (const el of targets) el.classList.add("is-visible");
    return;
  }

  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        io.unobserve(entry.target);
      }
    }
  }, { rootMargin: "0px 0px -36px 0px", threshold: 0.06 });

  for (const el of targets) io.observe(el);
}

function paintSessionBar() {
  const bar = document.querySelector("#session-bar");
  if (!bar) return;
  if (!state.session) {
    bar.replaceChildren(
      state.view === "live-shop"
        ? h("button", { class: "chip", "data-action": "go-login" }, ["Sign in"])
        : h("span", { class: "session-pill" }, ["Not signed in"]),
    );
    return;
  }
  const actor = toContractActor(state.session);
  const nodes = [
    h("span", { class: "session-pill" }, [state.session.displayName]),
    actor.role === ROLES.CUSTOMER
      ? h("button", { class: "chip", "data-action": "open-account" }, ["My Account"])
      : null,
    h("button", { class: "chip", "data-action": "sign-out" }, ["Sign out"]),
  ].filter(Boolean);
  bar.replaceChildren(...nodes);
}

function paintDemoSwitcher() {
  const label = document.querySelector("#demo-switcher-label");
  const pop = document.querySelector("#demo-pop");
  if (!label) return;
  const actor = toContractActor(state.session);
  const allShops = Object.values(state.shops).filter(Boolean);
  const publishedShops = allShops.filter((s) => Boolean(s.published));
  const pendingReqs = (state.storeRequests || []).filter((r) => r.status === "pending");

  let badge = "View: Customer";
  const isCustomer = !state.session || actor.role === ROLES.CUSTOMER;
  const isSignedCustomer = Boolean(state.session && actor.role === ROLES.CUSTOMER);
  const isOwner = Boolean(state.session && actor.role === ROLES.SELLER);
  const isAdmin = Boolean(state.session && actor.role === ROLES.NGO_ADMIN);

  if (isAdmin) {
    badge = "View: Admin";
  } else if (isOwner) {
    const owned = state.shops[actor.shopId];
    badge = owned ? `View: Owner · ${owned.name}` : "View: Shop Owner";
  } else if (isSignedCustomer) {
    badge = "View: Customer (Signed in)";
  } else {
    badge = "View: Customer";
  }
  label.textContent = `${badge} ▾`;

  if (!pop) return;
  pop.replaceChildren(
    // Section 1: Customer View -> pick Guest / Signed-in + pick any available published store
    h("div", { class: "demo-section" }, [
      h("p", { class: "a11y-label" }, ["1. Customer View"]),
      h("div", { class: "demo-sub-toggle" }, [
        h("button", {
          type: "button",
          class: "chip",
          "aria-pressed": String(isCustomer && !isSignedCustomer),
          "data-action": "demo-switch",
          "data-demo-mode": "guest",
        }, ["Guest"]),
        h("button", {
          type: "button",
          class: "chip",
          "aria-pressed": String(isSignedCustomer),
          "data-action": "demo-switch",
          "data-demo-mode": "customer",
        }, ["Signed in (Alex)"]),
      ]),
      h("p", { class: "demo-section-hint" }, ["Select an available store to shop:"]),
      h("div", { class: "demo-store-list" }, publishedShops.length
        ? publishedShops.map((shop) => {
            const slug = shop.published.slug;
            const active = isCustomer && state.view === "live-shop" && resolveCanonicalSlug(state.liveSlug) === slug;
            return h("button", {
              type: "button",
              class: "demo-role-btn",
              "aria-current": active ? "true" : "false",
              "data-action": "demo-switch-customer-shop",
              "data-slug": slug,
            }, [
              h("strong", {}, [shop.published.design?.title || shop.name]),
              h("span", {}, [`/${slug} · ${shop.published.products?.length || 0} items`]),
            ]);
          })
        : [h("span", { class: "slot-meta" }, ["No published stores yet."])]),
    ]),

    h("hr", { class: "a11y-sep" }),

    // Section 2: Shop Owner View -> pick any store to customize & publish
    h("div", { class: "demo-section" }, [
      h("p", { class: "a11y-label" }, ["2. Shop Owner View"]),
      h("p", { class: "demo-section-hint" }, ["Select a store to customize & publish:"]),
      h("div", { class: "demo-store-list" }, allShops.map((shop) => {
        const active = isOwner && actor.shopId === shop.id;
        return h("button", {
          type: "button",
          class: "demo-role-btn",
          "aria-current": active ? "true" : "false",
          "data-action": "demo-switch-owner-shop",
          "data-shop-id": shop.id,
        }, [
          h("strong", {}, [shop.name]),
          h("span", {}, [`/${shop.slug} · ${shop.published ? "Published" : "Draft"} · Customize & publish`]),
        ]);
      })),
    ]),

    h("hr", { class: "a11y-sep" }),

    // Section 3: Admin View -> directory & approve new store requests
    h("div", { class: "demo-section" }, [
      h("p", { class: "a11y-label" }, ["3. Admin View"]),
      h("button", {
        type: "button",
        class: "demo-role-btn",
        "aria-current": isAdmin ? "true" : "false",
        "data-action": "demo-switch",
        "data-demo-mode": "ngo",
      }, [
        h("strong", {}, [
          pendingReqs.length
            ? `2003 NGO Admin (${pendingReqs.length} pending)`
            : "2003 NGO Admin",
        ]),
        h("span", {}, ["Inspect store list & approve new store requests"]),
      ]),
    ]),
  );
}

function paintNav() {
  const nav = document.querySelector("#nav");
  if (!state.session || toContractActor(state.session).role === ROLES.CUSTOMER) {
    nav.replaceChildren();
    return;
  }
  const shop = current();
  if (state.role === "owner" && shop && !shop.onboarded) {
    nav.replaceChildren(
      h("span", { class: "slot-meta" }, ["First-time shop setup"]),
    );
    return;
  }
  const pendingCount = state.role === "owner" && shop
    ? (shop.pendingOrders || []).filter((o) => o.status === "receipt_uploaded").length
    : 0;
  const items = state.role === "ngo"
    ? [
        ["shops", "Partner Shop Directory"],
      ]
    : [
        ["home", "Themes"],
        ["design", "Customize"],
        ["products", "Products"],
        ["setup", pendingCount ? `Payment & Publish (${pendingCount})` : "Payment & Publish"],
      ];
  nav.replaceChildren(
    ...items.map(([id, label]) => h("button", {
      class: "nav-tab",
      "data-go": id,
      "aria-current": state.view === id ? "page" : false,
    }, [label])),
    ...(state.role === "owner" && shop
      ? [h("button", {
          class: `live-shop-pill ${state.view === "live-shop" ? "is-current" : ""}`,
          "data-go": "live-shop",
        }, [`/${shop.slug} ↗`])]
      : []),
  );
}

function loginView() {
  const publishedShops = Object.values(state.shops).filter((s) => s.published).map((s) => s.published);
  const featured = publishedShops[0] || Object.values(state.shops)[0];
  const roleMeta = {
    "acc-admin": { tag: "NGO Admin", scope: "Directory & Sub-page Provisioning", icon: "🏛" },
    "acc-owner1": { tag: "Established Shop", scope: "Live Draft · /clothysell", icon: "🧵" },
    "acc-owner2": { tag: "New Shop Wizard", scope: "First-Time Naming · Isolated Draft", icon: "✨" },
  };

  return h("div", { class: "auth-page" }, [
    h("section", { class: "auth-split-hero", "data-reveal": "" }, [
      h("div", { class: "auth-hero-copy" }, [
        h("span", { class: "announce-pill" }, ["2003 NGO · Zero-Fee Neighbourhood Commerce"]),
        h("h1", { class: "auth-title", tabindex: "-1" }, ["Sign in to Neighbour Studio"]),
        h("p", { class: "lead auth-lead" }, [
          "Build a warm, modern neighbourhood storefront in minutes. Separate isolated accounts for 2003 NGO Site Admin and every Shop Owner.",
        ]),
        h("div", { class: "auth-value-pills" }, [
          h("span", { class: "glass-pill" }, ["Direct QR Pay"]),
          h("span", { class: "glass-pill" }, ["17 Themes × 16 Layouts"]),
          h("span", { class: "glass-pill" }, ["Direct PayMe / FPS / AlipayHK"]),
        ]),
      ]),
      featured
        ? h("div", { class: "auth-showcase-card" }, [
            h("div", { class: "auth-showcase-chrome" }, [
              h("span", { class: "chrome-dots", "aria-hidden": "true" }, [
                h("i", {}), h("i", {}), h("i", {}),
              ]),
              h("span", { class: "preview-path" }, [`mainsite.com/${featured.slug}`]),
              h("span", { class: "status-dot is-live" }, ["Live"]),
            ]),
            h("div", { class: "auth-showcase-media" }, [
              h("img", { src: featured.photoUrl || featured.preset, alt: `${featured.name} live storefront preview` }),
              h("div", { class: "auth-showcase-glass" }, [
                h("span", { class: "tpl-kicker" }, ["Community Storefront"]),
                h("strong", {}, [featured.name]),
                h("span", { class: "slot-meta" }, [`${(featured.products || []).length} items ready · Free pickup & QR`]),
              ]),
            ]),
          ])
        : null,
    ]),

    h("section", { class: "auth-accounts-section", "aria-labelledby": "accounts-heading" }, [
      h("div", { class: "auth-section-head", "data-reveal": "" }, [
        h("h2", { id: "accounts-heading" }, ["Quick demo sign-in"]),
        h("p", { class: "note" }, ["Choose a role below to test isolated workspaces — every change saves locally to that account."]),
      ]),
      h("div", { class: "demo-account-grid" }, DEMO_ACCOUNTS.map((acc, idx) => {
        const meta = roleMeta[acc.id] || { tag: acc.badge, scope: acc.email, icon: "●" };
        return h("article", {
          class: `demo-account-card ${acc.role === "ngo" ? "is-ngo" : ""}`,
          "data-reveal": "",
          style: `--reveal-delay: ${idx * 60}ms`,
        }, [
          h("div", { class: "account-card-top" }, [
            h("div", { class: "account-card-badges" }, [
              h("span", { class: "account-icon", "aria-hidden": "true" }, [meta.icon]),
              h("span", { class: "tpl-kicker" }, [meta.tag]),
            ]),
            h("h3", {}, [acc.displayName]),
            h("p", { class: "account-email" }, [acc.email]),
            h("p", { class: "note" }, [acc.summary]),
            h("span", { class: "account-scope-chip" }, [meta.scope]),
          ]),
          h("button", {
            class: "primary full-btn",
            "data-action": "quick-login",
            "data-id": acc.id,
          }, [`Enter as ${acc.role === "ngo" ? "Site Admin" : acc.displayName.split(" ")[0]} →`]),
        ]);
      })),
    ]),

    h("div", { class: "auth-bottom-grid", "data-reveal": "" }, [
      h("form", { id: "login-form", class: "auth-form-card" }, [
        h("h2", {}, ["Or sign in with account email"]),
        field("Account email", "login-email", "email", "", "email"),
        state.loginError ? h("p", { class: "error", role: "alert" }, [state.loginError]) : null,
        h("button", { type: "submit", class: "primary full-btn" }, ["Continue with email →"]),
        h("p", { class: "slot-meta" }, ["Demo emails: admin@2003ngo.hk · owner1@clothyoak.hk · owner2@newmaker.hk"]),
      ]),
      publishedShops.length
        ? h("div", { class: "public-browse-card" }, [
            h("span", { class: "tpl-kicker" }, ["Customer Mode · No Sign-In Required"]),
            h("h2", {}, ["Browse live neighbourhood shops"]),
            h("p", { class: "note" }, ["Explore published storefronts or open the AI Helper to discover products by budget and tag."]),
            h("div", { class: "actions" }, [
              ...publishedShops.map((s) => h("button", {
                class: "chip",
                "data-action": "switch-live",
                "data-slug": s.slug,
              }, [`mainsite.com/${s.slug} ↗`])),
              h("button", { class: "chip", "data-action": "open-ai-customer" }, ["Ask AI Helper ↗"]),
            ]),
          ])
        : null,
    ]),
  ]);
}

function onboardingView() {
  const shop = current();
  const previewSlug = uniqueSlug(state.onboardDraftName || "myshop", shop.id);
  return h("div", { class: "auth-page" }, [
    h("div", { class: "auth-hero" }, [
      h("span", { class: "frame-badge" }, ["Welcome · First-Time Shop Setup"]),
      h("h1", { tabindex: "-1" }, [`Welcome, ${state.session?.displayName || "Shop Owner"}`]),
      h("p", { class: "note" }, ["Give your shop a name to generate your own web address. You can rename it anytime later and your URL will update with it."]),
    ]),
    h("form", { id: "onboarding-form", class: "onboarding-card" }, [
      field("Your shop name", "onboard-name", "text", state.onboardDraftName, "organization"),
      h("div", { class: "live-url-preview" }, [
        h("span", { class: "slot-meta" }, ["Your shop address will be:"]),
        h("strong", {}, [`mainsite.com/${previewSlug}`]),
      ]),
      h("div", { class: "field" }, [
        h("label", { for: "onboard-story" }, ["Short shop intro (optional)"]),
        h("textarea", {
          id: "onboard-story",
          rows: "3",
          maxlength: "280",
          placeholder: "e.g. Fresh coastal gear & chilled catch from Sai Kung Pier, or handmade pottery from Sham Shui Po.",
        }),
      ]),
      h("button", { type: "submit", class: "primary full-btn" }, ["Create my shop & open Studio →"]),
    ]),
  ]);
}

function collectAllOrdersForTracking() {
  const all = [];
  for (const s of Object.values(state.shops)) {
    if (Array.isArray(s.orders)) {
      for (const o of s.orders) all.push(o);
    }
  }
  return all;
}

function orderStatusView() {
  const tracked = resolveOrderTrackingToken(orderTrackingTokens, state.orderToken || "", collectAllOrdersForTracking());
  if (!tracked) {
    return h("section", { class: "page-shell", "aria-label": "Order tracking" }, [
      h("div", { class: "card stack", style: "max-inline-size:36rem;margin-inline:auto;padding:var(--space-lg);" }, [
        h("h1", { tabindex: "-1" }, ["Order tracking link not found"]),
        h("p", { class: "muted" }, [
          "This private order link is invalid, expired, or uses a bare order reference. For buyer privacy, orders can only be tracked with your private checkout link.",
        ]),
        h("div", { class: "row" }, [
          h("a", { class: "btn primary", href: "#/shop/clothysell" }, ["Browse a shop"]),
        ]),
      ]),
    ]);
  }

  const steps = [
    { key: ORDER_STATUSES.UNPAID, label: "Order placed" },
    { key: ORDER_STATUSES.RECEIPT_UPLOADED, label: "Receipt uploaded" },
    { key: ORDER_STATUSES.SELLER_CONFIRMED, label: "Seller confirmed" },
    { key: ORDER_STATUSES.READY_OR_DELIVERING, label: tracked.fulfilment === "delivery" ? "Out for delivery" : "Ready for pickup" },
    { key: ORDER_STATUSES.COMPLETED, label: "Completed" },
  ];
  const currentIdx = steps.findIndex((st) => st.key === tracked.status);
  const shop = state.shops[tracked.shopId];

  return h("section", { class: "page-shell", "aria-label": "Private order status" }, [
    h("div", { class: "card stack", style: "max-inline-size:40rem;margin-inline:auto;padding:var(--space-lg);" }, [
      h("div", { class: "row", style: "justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:var(--space-xs);" }, [
        h("h1", { tabindex: "-1" }, [`Order ${tracked.orderId}`]),
        h("span", { class: "pill-tag" }, [tracked.status.replace(/_/g, " ")]),
      ]),
      h("p", { class: "muted" }, [
        `${shop ? shop.name : "Neighbourhood shop"} · ${tracked.itemCount} item${tracked.itemCount === 1 ? "" : "s"} · ${tracked.fulfilment === "delivery" ? "Seller delivery" : "Free neighbourhood pickup"} · Total ${formatHkd(tracked.totalCents)}`,
      ]),
      h("ol", { class: "readiness-list", "aria-label": "Order progress" }, steps.map((st, idx) => {
        const done = currentIdx >= idx;
        return h("li", { class: done ? "readiness-item is-ready" : "readiness-item" }, [
          h("span", { "aria-hidden": "true" }, [done ? "✓" : "○"]),
          h("span", {}, [st.label]),
        ]);
      })),
      shop?.slug
        ? h("div", { class: "row" }, [
            h("a", { class: "btn", href: `#/shop/${shop.slug}` }, [`Back to ${shop.name}`]),
          ])
        : null,
    ]),
  ]);
}

function accountView() {
  const actor = toContractActor(state.session);
  if (!state.session || actor.role !== ROLES.CUSTOMER) {
    return loginView();
  }
  const savedProfile = customerProfiles.get(actor.userId) || {
    displayName: state.session.displayName || "",
    email: "",
    phone: "",
  };
  const myOrders = collectAllOrdersForTracking().filter((o) => o && o.buyerId === actor.userId);

  return h("section", { class: "page-shell", "aria-label": "Customer account" }, [
    h("div", { class: "card stack", style: "max-inline-size:40rem;margin-inline:auto;padding:var(--space-lg);" }, [
      h("h1", { tabindex: "-1" }, ["My Customer Account"]),
      h("p", { class: "muted" }, [
        "Manage your optional contact details for pickup/delivery follow-up, view your order history, or permanently delete your account.",
      ]),
      h("form", { id: "account-profile-form", class: "stack" }, [
        h("label", { class: "field" }, [
          h("span", {}, ["Display name"]),
          h("input", { name: "displayName", type: "text", maxlength: "60", value: savedProfile.displayName || "" }),
        ]),
        h("label", { class: "field" }, [
          h("span", {}, ["Optional email for order follow-up"]),
          h("input", { name: "email", type: "email", maxlength: "120", value: savedProfile.email || "" }),
        ]),
        h("label", { class: "field" }, [
          h("span", {}, ["Optional phone for pickup or delivery"]),
          h("input", { name: "phone", type: "tel", maxlength: "30", value: savedProfile.phone || "" }),
        ]),
        h("div", { class: "actions" }, [
          h("button", { type: "submit", class: "primary" }, ["Save profile"]),
          h("a", { class: "btn", href: "#/shop/clothysell" }, ["Back to shops"]),
        ]),
      ]),
      h("hr"),
      h("div", { class: "stack" }, [
        h("h2", {}, [`My Orders (${myOrders.length})`]),
        myOrders.length
          ? h("ul", { class: "readiness-list" }, myOrders.map((o) => h("li", { class: "readiness-item is-ready" }, [
              h("span", {}, [`${o.orderId} · ${String(o.status || "").replace(/_/g, " ")} · ${formatHkd(o.totalCents || 0)}`]),
            ])))
          : h("p", { class: "muted" }, ["No orders placed under this account yet."]),
      ]),
      h("div", { class: "account-danger" }, [
        h("h2", {}, ["Delete My Account"]),
        h("p", { class: "muted" }, [
          "Deleting your account permanently removes your saved profile and anonymizes your contact details while keeping anonymized order totals for seller bookkeeping.",
        ]),
        state.confirmDeleteAccount
          ? h("div", { class: "actions" }, [
              h("button", { type: "button", class: "danger", "data-action": "confirm-delete-account" }, ["Confirm permanent deletion"]),
              h("button", { type: "button", class: "chip", "data-action": "cancel-delete-account" }, ["Cancel"]),
            ])
          : h("div", { class: "actions" }, [
              h("button", { type: "button", class: "chip", "data-action": "ask-delete-account" }, ["Delete my account"]),
            ]),
      ]),
    ]),
  ]);
}

function viewNode() {
  if (state.view === "order-status") return orderStatusView();
  if (state.view === "account") return accountView();
  if (state.view === "live-shop") return liveShopView();
  if (!state.session) return loginView();
  if (state.role === "ngo") return ngoView();
  const shop = current();
  if (shop && !shop.onboarded) return onboardingView();
  if (state.view === "design") return designView();
  if (state.view === "products") return productsView();
  if (state.view === "setup") return setupView();
  return homeView();
}

function syncDialog() {
  const dialog = document.querySelector("#inspect-dialog");
  if (!dialog) return;
  const preset = PRESET_GALLERY.find((item) => item.key === state.inspectKey);
  if (!preset) {
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    return;
  }
  const sample = sampleShopForPreset(preset);
  if (state.inspectOverride) {
    if (state.inspectOverride.skin) applyThemeSkinOnly(sample, state.inspectOverride.skin);
    if (state.inspectOverride.frame) applyFrameChoice(sample, state.inspectOverride.frame);
  }
  dialog.replaceChildren(
    h("div", { class: "manus-modal" }, [
      h("div", { class: "modal-stage" }, [
        h("div", { class: "stage-sheet" }, [
          h("div", { class: "sheet-headbar" }, [
            h("div", { class: "sheet-url" }, [`https://mainsite.com/${sample.slug}`]),
            h("span", { class: "sheet-hint" }, ["Interactive live demo · Scroll rail or test all 4 pages"]),
          ]),
          h("div", { class: "sheet-viewport" }, [
            storefront(sample, state.tplTab, true),
          ]),
        ]),
        handheldPhotoPreview(sample, preset),
      ]),
      h("aside", { class: "modal-sidebar" }, [
        h("div", { class: "modal-top" }, [
          h("div", {}, [
            h("span", { class: `axis-badge axis-${preset.axis}` }, [
              preset.axis === "layout" ? "Layout-Facing Theme" : "Product-Facing Theme",
            ]),
            h("h1", { id: "modal-title", class: "modal-heading" }, [preset.name]),
          ]),
          h("button", { class: "modal-close", "data-action": "close-inspect", "aria-label": "Close preview" }, ["×"]),
        ]),
        h("p", { class: "modal-desc" }, [preset.note]),
        h("div", { class: "tag-row" }, preset.tags.map((tag) => h("span", { class: "pill-tag" }, [tag]))),
        h("div", { class: "prompt-card" }, [
          h("p", { class: "prompt-head" }, ["Starter prompt"]),
          h("p", { class: "prompt-body" }, [preset.prompt]),
          h("button", { class: "prompt-use", "data-action": "fill-prompt", "data-key": preset.key }, ["↵ Use this prompt"]),
        ]),
        h("div", { class: "included-box" }, [
          h("p", { class: "prompt-head" }, ["Pre-wired in every shop"]),
          h("ul", { class: "included-list" }, [
            h("li", {}, ["High-res photography slots & responsive mobile view"]),
            h("li", {}, ["Live stock counter & harvest / sell-by badges"]),
            h("li", {}, ["Free pickup + seller-set local delivery"]),
            h("li", {}, ["Direct PayMe / FPS / AlipayHK QR settlement"]),
          ]),
        ]),
        h("div", { class: "modal-cta" }, [
          h("button", { "data-action": "preview-subpage", "data-key": preset.key }, [`↗ Open as mainsite.com/${sample.slug}`]),
          h("button", { class: "primary full-btn", "data-action": "use-preset", "data-key": preset.key, autofocus: true }, ["Use this theme →"]),
        ]),
      ]),
    ]),
  );
  if (!dialog.open && typeof dialog.showModal === "function") {
    dialog.showModal();
  }
}

function closeInspect() {
  state.inspectKey = "";
  state.inspectOverride = null;
  const dialog = document.querySelector("#inspect-dialog");
  if (dialog) {
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
  }
}

/* =========================================================
   2026 HOME VIEW: EDITORIAL HERO + PROMPT DOCK + 2-DIRECTION THEME GALLERY
   ========================================================= */
function homeView() {
  const shop = current();
  const suggested = PRESET_GALLERY.find((p) => p.key === state.suggestionKey);
  const q = state.themeSearch.trim().toLowerCase();
  const matchesQuery = (p) => {
    if (!q) return true;
    const hay = [p.name, p.eyebrow, p.note, p.tagline, p.skin, p.variant, ...(p.tags || [])].join(" ").toLowerCase();
    return hay.includes(q);
  };
  const layoutPresets = PRESET_GALLERY.filter((p) => p.axis === "layout" && matchesQuery(p));
  const productPresets = PRESET_GALLERY.filter((p) => p.axis === "product" && matchesQuery(p));

  const tryoutVariantMap = {
    clothing: "rail",
    fruits: "split",
    mono: "editorial",
    holiday: "editorial",
    water: "split",
    cartoon: "catalog",
    pet: "catalog",
  };
  const liveDemoShop = shopSeedFromNiche(
    "tryout",
    state.showcaseNiche,
    state.showcaseNiche === "clothing" ? "field" : "bloom",
    tryoutVariantMap[state.showcaseNiche] || "split",
    "published",
  );
  if (state.moodSkin) {
    liveDemoShop.skin = state.moodSkin;
    liveDemoShop.design.skin = state.moodSkin;
  }

  return h("div", { class: "home-2026" }, [
    /* Hero Section with Floating Photo Cards on Wings */
    h("section", { class: "hero-stage-2026" }, [
      h("div", { class: "photo-wings", "aria-hidden": "true" }, [
        h("div", { class: "wing-photo-stack left" }, [
          h("img", { src: "./photos/japandi-mug-cup.jpg", alt: "" }),
          h("img", { src: "./photos/theme-mono-cool.jpg?v=30", alt: "" }),
        ]),
        h("div", { class: "wing-photo-stack right" }, [
          h("img", { src: "./photos/theme-nature-hike.jpg", alt: "" }),
          h("img", { src: "./photos/theme-pet-paws.jpg", alt: "" }),
        ]),
      ]),

      h("div", { class: "hero-center" }, [
        h("span", { class: "announce-pill" }, [
          `Publish free to mainsite.com/${shop.slug} · Built for 2003 NGO sellers`,
        ]),
        h("h1", { class: "hero-title", tabindex: "-1" }, [
          "Build a storefront people fall in love with.",
        ]),
        h("p", { class: "lead hero-lead" }, [
          "Describe what you make or choose by layout architecture or product craft below. Stock, neighbourhood pickup, and direct QR checkout come ready in minutes.",
        ]),

        h("form", { id: "brief-form", class: "composer-dock" }, [
          h("div", { class: "dock-ai-head" }, [
            h("span", { class: "ai-status-dot", "aria-hidden": "true" }),
            h("strong", { class: "dock-ai-label" }, ["AI Theme & Shop Helper"]),
            h("span", { class: "slot-meta" }, ["Describe what you sell & your vibe — get instant theme, layout, story & product tags"]),
          ]),
          h("label", { for: "brief", class: "visually-hidden" }, ["Describe your shop and products"]),
          h("textarea", {
            id: "brief",
            name: "brief",
            rows: "2",
            maxlength: "280",
            placeholder: "e.g. I sell handmade mud mugs, lucky amulets, botanical earrings & stacking rings — warm terracotta vibe with a story sidebar...",
            value: state.brief,
          }),
          h("div", { class: "dock-toolbar" }, [
            h("div", { class: "dock-chips" }, [
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "handmade-craft" }, ["Handmade Mud & Amulets"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-muji" }, ["Muji Craft"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-nature" }, ["Nature & Farm"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-mono" }, ["Mono Cool"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-holiday" }, ["Christmas"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-water" }, ["Ocean & Fish"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-cartoon" }, ["Cartoon"]),
              h("button", { class: "chip", "data-action": "sample-brief", "data-key": "style-pet" }, ["Pet Shop"]),
            ]),
            h("button", { type: "submit", class: "dock-send primary", "aria-label": "Ask AI to match best theme" }, [
              h("span", {}, ["Ask AI to match"]),
              h("span", { "aria-hidden": "true" }, ["↑"]),
            ]),
          ]),
        ]),

        state.briefAdvice
          ? h("div", { class: "ai-brief-card", role: "region", "aria-label": "AI Theme Recommendation" }, [
              h("div", { class: "ai-brief-top" }, [
                h("img", { class: "rec-thumb", src: state.briefAdvice.coverPhoto, alt: "" }),
                h("div", { class: "rec-copy" }, [
                  h("div", { class: "ai-brief-kicker" }, [
                    h("span", { class: "swatch-dot", style: `background:${state.briefAdvice.skinAccent}` }),
                    h("span", { class: "tpl-kicker" }, [`AI Pick · ${state.briefAdvice.skinLabel} + ${state.briefAdvice.frameLabel}`]),
                  ]),
                  h("strong", { class: "ai-brief-title" }, [`Recommended: ${state.briefAdvice.presetName}`]),
                  h("p", { class: "slot-meta" }, [state.briefAdvice.reason]),
                ]),
              ]),
              state.briefAdvice.draftStory
                ? h("p", { class: "ai-brief-story" }, [`Draft story: "${state.briefAdvice.draftStory}"`])
                : null,
              state.briefAdvice.tags && state.briefAdvice.tags.length
                ? h("div", { class: "row-tag-list" }, [
                    h("span", { class: "slot-meta" }, ["Suggested AI tags:"]),
                    ...state.briefAdvice.tags.map((t) => h("span", { class: "row-tag-pill" }, [t])),
                  ])
                : null,
              h("div", { class: "actions" }, [
                h("button", { class: "primary", "data-action": "apply-brief-advice" }, [`Apply ${state.briefAdvice.skinLabel} theme & layout →`]),
                state.briefAdvice.presetKey
                  ? h("button", { "data-action": "inspect-brief-advice" }, [`Preview 4 pages in ${state.briefAdvice.skinLabel}`])
                  : null,
                h("button", { class: "chip", "data-action": "open-ai-from-brief" }, ["Refine in AI Helper ↗"]),
              ]),
            ])
          : suggested
            ? h("div", { class: "recommend-banner" }, [
                h("img", { class: "rec-thumb", src: suggested.coverPhoto, alt: "" }),
                h("div", { class: "rec-copy" }, [
                  h("strong", {}, [`Matched: ${suggested.name}`]),
                  h("p", { class: "slot-meta" }, [suggested.tagline]),
                ]),
                h("div", { class: "actions" }, [
                  h("button", { "data-action": "inspect-preset", "data-key": suggested.key }, ["Preview"]),
                  h("button", { class: "primary", "data-action": "use-preset", "data-key": suggested.key }, ["Build with this →"]),
                ]),
              ])
            : null,
      ]),
    ]),

    /* 2-Direction Filter Bar + Live Theme Search */
    h("section", { class: "direction-hub", "aria-labelledby": "hub-heading" }, [
      h("div", { class: "hub-topbar", "data-reveal": "" }, [
        h("div", {}, [
          h("h2", { id: "hub-heading", class: "section-heading" }, ["Choose your starting direction"]),
          h("p", { class: "note" }, ["Start from a pure visual architecture (Layout-Facing) or a niche-tailored photography kit (Product-Facing)."]),
        ]),
        h("div", { class: "hub-controls" }, [
          h("input", {
            id: "theme-search",
            type: "search",
            class: "theme-search-input",
            placeholder: "Filter themes (e.g. mug, dark, pet, split)...",
            value: state.themeSearch,
            "aria-label": "Filter themes by keyword",
          }),
          h("div", { class: "seg axis-filter", role: "group", "aria-label": "Filter theme direction" }, [
            ["all", `All (${layoutPresets.length + productPresets.length})`],
            ["layout", `Layout (${layoutPresets.length})`],
            ["product", `Moods (${productPresets.length})`],
          ].map(([id, label]) => h("button", {
            "aria-pressed": String(state.directionAxis === id),
            "data-action": "filter-axis",
            "data-id": id,
          }, [label]))),
        ]),
      ]),

      (!layoutPresets.length && !productPresets.length)
        ? h("div", { class: "empty-ops-box" }, [
            h("p", {}, [`No themes matched "${state.themeSearch}".`]),
            h("button", { class: "chip", "data-action": "clear-theme-search" }, ["Show all themes"]),
          ])
        : null,

      /* Direction 1: Layout / Design-Facing */
      (state.directionAxis !== "product" && layoutPresets.length)
        ? h("div", { class: "direction-block" }, [
            h("div", { class: "block-header", "data-reveal": "" }, [
              h("span", { class: "axis-badge axis-layout" }, ["Direction 01 · Layout & Design-Facing"]),
              h("h3", {}, ["Pick by visual architecture & motion"]),
              h("p", { class: "note" }, ["For sellers who care most about how buyers browse: horizontal lookbook rail vs. structured split-hero bento grid."]),
            ]),
            h("div", { class: "preset-grid-2" }, layoutPresets.map((preset) => renderPresetCard(preset, shop))),
          ])
        : null,

      /* Direction 2: 7 Distinct Style & Product Themes */
      (state.directionAxis !== "layout" && productPresets.length)
        ? h("div", { class: "direction-block" }, [
            h("div", { class: "block-header", "data-reveal": "" }, [
              h("span", { class: "axis-badge axis-product" }, ["Direction 02 · Style & Product Themes (7 Moods)"]),
              h("h3", {}, ["Pick by brand mood & what you sell"]),
              h("p", { class: "note" }, ["Each theme carries its own color palette and photography: Muji Warm, Nature & Farm, Monochrome Cool, Holiday, Ocean & Fish, Cartoon Pop, and Pets."]),
            ]),
            h("div", { class: "preset-grid-3" }, productPresets.map((preset) => renderPresetCard(preset, shop))),
          ])
        : null,
    ]),

    /* Interactive Live Storefront Playground on Home */
    h("section", { class: "live-tryout-section", "aria-labelledby": "tryout-heading", "data-reveal": "" }, [
      h("div", { class: "hub-topbar" }, [
        h("div", {}, [
          h("h2", { id: "tryout-heading", class: "section-heading" }, ["Test-drive any theme & color palette live"]),
          h("p", { class: "note" }, ["Mix any of the 7 storefront photography kits with all 17 curated color palettes below — the studio stays crisp neutral white."]),
        ]),
        h("div", { class: "seg", role: "group", "aria-label": "Switch live sample theme" }, [
          ["clothing", "Muji"],
          ["fruits", "Nature"],
          ["mono", "Mono Cool"],
          ["holiday", "Holiday"],
          ["water", "Water"],
          ["cartoon", "Cartoon"],
          ["pet", "Pet"],
        ].map(([niche, label]) => h("button", {
          "aria-pressed": String(state.showcaseNiche === niche),
          "data-action": "switch-tryout",
          "data-id": niche,
        }, [label]))),
      ]),
      h("div", { class: "mood-swatch-strip", role: "group", "aria-label": "Try 17 curated color palettes" }, [
        ...THEME_SKINS_META.map((skin) => h("button", {
          class: `mood-swatch-btn ${(state.moodSkin || liveDemoShop.skin) === skin.id ? "is-on" : ""}`,
          "aria-pressed": String((state.moodSkin || liveDemoShop.skin) === skin.id),
          "data-action": "preview-mood",
          "data-id": skin.id,
        }, [
          h("span", { class: "swatch-dot", style: `background:${skin.accent}` }),
          skin.label,
        ])),
      ]),
      h("div", { class: "tryout-frame" }, [
        storefront(liveDemoShop, state.tplTab, true),
      ]),
    ]),
  ]);
}

/* =========================================================
   LIGHTWEIGHT SUB-PAGE FRAMES FOR 4-PERSON TEAM (Kept Clean)
   ========================================================= */
function designView() {
  const shop = current();
  const activeSkin = shop.design.skin || shop.skin || "muji";
  const activeFrame = normalizeFrameId(shop.design.frame || shop.design.variant);
  const canUndo = Boolean(shop.design.prevFrame && shop.design.prevFrame !== activeFrame);
  const activeRecipe = FRAME_RECIPES.find((f) => f.id === activeFrame) || FRAME_RECIPES[0];

  return h("div", { class: "studio-workbench" }, [
    h("div", { class: "workbench-head" }, [
      h("div", {}, [
        h("span", { class: "frame-badge" }, ["Step 2 · Customize Theme, Frame & Story"]),
        h("h1", { tabindex: "-1" }, [`Customize ${shop.name}`]),
        h("p", { class: "note" }, [`Status: ${shop.lastSaved} · Theme sets color & mood; Frame sets page structure. Changing one never erases the other.`]),
      ]),
      h("div", { class: "actions" }, [
        h("button", { "data-action": "save-draft" }, ["Save draft"]),
        h("button", { class: "primary", "data-go": "products" }, ["Next: Products →"]),
      ]),
    ]),
    h("div", { class: "draft-banner", role: "status" }, [
      "Draft preview — customers won't see changes on your live shop until you click Publish.",
    ]),
    h("div", { class: "workbench-grid" }, [
      h("div", { class: "workbench-canvas" }, [
        storefront(shop, state.tplTab, true),
      ]),
      h("form", { id: "details-form", class: "details-drawer" }, [
        h("h2", {}, ["Storefront Settings"]),
        h("div", { class: "field" }, [
          h("label", {}, [`1. Theme (${THEME_SKINS_META.length} color palettes — color & mood)`]),
          h("div", { class: "dock-chips customize-chips-scroll" }, THEME_SKINS_META.map((skin) => h("button", {
            class: `chip skin-chip ${activeSkin === skin.id ? "is-on" : ""}`,
            "aria-pressed": String(activeSkin === skin.id),
            "data-action": "use-skin",
            "data-id": skin.id,
          }, [
            h("span", { class: "swatch-dot", style: `background:${skin.accent}` }),
            skin.label,
          ]))),
        ]),
        h("div", { class: "field" }, [
          h("label", {}, [`2. Page frame (${FRAME_RECIPES.length} layout variations)`]),
          h("div", { class: "frame-toolbar" }, [
            h("button", {
              id: "btn-shuffle-frame",
              class: "primary",
              "data-action": "shuffle-frame",
            }, ["Try another look"]),
            h("button", {
              "data-action": "undo-frame",
              disabled: !canUndo,
            }, ["Undo"]),
          ]),
          h("p", { class: "slot-meta" }, [`Current frame: ${activeRecipe.label} — ${activeRecipe.shortDesc}`]),
          h("div", { class: "dock-chips customize-chips-scroll" }, FRAME_RECIPES.map((frame) => h("button", {
            class: `chip ${activeFrame === frame.id ? "is-on" : ""}`,
            "aria-pressed": String(activeFrame === frame.id),
            "data-action": "use-frame",
            "data-id": frame.id,
          }, [frame.label]))),
        ]),
        field("Shop name", "shop-title", "text", shop.design.title, "organization"),
        h("div", { class: "field" }, [
          h("label", { for: "shop-story" }, ["About our shop"]),
          h("textarea", {
            id: "shop-story",
            name: "story",
            rows: "3",
            maxlength: "280",
            placeholder: "Tell customers who you are, what you sell, and why you opened this shop.",
            value: shop.design.story,
          }),
        ]),
        h("div", { class: "field" }, [
          h("label", { for: "photo" }, ["Cover picture (optional, max 2 MB)"]),
          h("input", { id: "photo", name: "photo", type: "file", accept: "image/*" }),
          h("div", { class: "frame-toolbar" }, [
            h("button", { class: "chip", "data-action": "load-matching-photos" }, ["Load matching theme photos"]),
            h("button", { class: "chip", "data-action": "clear-cover" }, ["Use plain theme banner"]),
            h("button", { class: "chip", "data-action": "restore-cover" }, ["Restore starter photo"]),
          ]),
          h("p", { id: "photo-error", class: "error" }, [""]),
        ]),
        field("Free pickup time & address", "shop-pickup", "text", shop.design.pickup, "off"),
        field("Seller delivery fee (HKD)", "shop-fee", "text", String(shop.design.deliveryFeeCents / 100), "off"),
        field("Delivery instructions / timing", "shop-delivery-note", "text", shop.design.deliveryNote || "", "off"),
        h("div", { class: "card-actions" }, [
          h("button", { "data-action": "save-draft" }, ["Save draft"]),
          h("button", { type: "submit", class: "primary" }, ["Save & continue →"]),
        ]),
      ]),
    ]),
  ]);
}

function field(label, id, type, value, auto) {
  return h("div", { class: "field" }, [
    h("label", { for: id }, [label]),
    h("input", { id, name: id, type, value, autocomplete: auto || "off", maxlength: "90" }),
    h("p", { id: `${id}-error`, class: "error" }),
  ]);
}

function tagCheckboxGroups(selectedTags) {
  const selected = new Set(selectedTags || []);
  return Object.entries(TAG_TAXONOMY).map(([group, tags]) => h("fieldset", { class: "tag-group" }, [
    h("legend", {}, [group]),
    h("div", { class: "dock-chips" }, tags.map((tag) => h("label", { class: "check-line" }, [
      h("input", {
        type: "checkbox",
        name: "product-tag",
        value: tag,
        checked: selected.has(tag),
      }),
      tag,
    ]))),
  ]));
}

function productsView() {
  const shop = current();
  ensureShopCatalog(shop);
  const products = shop.products || [];
  const totalUnits = products.reduce((sum, p) => sum + (p.qty || 0), 0);
  const lowCount = products.filter((p) => p.qty <= 2).length;
  const datedCount = products.filter((p) => Boolean(p.sellBy)).length;
  const expiredCount = products.filter((p) => isSellByExpired(p.sellBy)).length;
  const cats = categoriesFor(shop);
  const q = state.productSearch.trim().toLowerCase();
  const editing = products.find((p) => p.id === state.editingProductId) || null;
  const alerts = listLowStockAndExpiringFromShop(catalogActor(), shop);

  const filtered = products.filter((p) => {
    if (state.productFilter === "low" && p.qty > 2) return false;
    if (state.productFilter === "dated" && !p.sellBy) return false;
    if (state.productFilter !== "all" && state.productFilter !== "low" && state.productFilter !== "dated") {
      if ((p.category || "Featured") !== state.productFilter) return false;
    }
    if (q) {
      const hay = [p.name, p.description, p.category, ...(p.tags || [])].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return h("div", { class: "ops-page" }, [
    h("div", { class: "workbench-head" }, [
      h("div", {}, [
        h("span", { class: "frame-badge" }, ["Step 3 · Product & Stock Management"]),
        h("h1", { tabindex: "-1" }, [`Products & stock · ${shop.name}`]),
        h("p", { class: "note" }, ["Add or edit products, keep integer HKD prices, set stock and sell-by dates, tick taxonomy tags, and run in-shop promotions."]),
      ]),
      h("div", { class: "actions" }, [
        h("button", { "data-action": "save-draft" }, ["Save draft"]),
        h("button", { class: "primary", "data-go": "setup" }, ["Next: Payment & Publish →"]),
      ]),
    ]),

    h("div", { class: "ops-kpis" }, [
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Total Products"]),
        h("strong", { class: "metric-val num" }, [String(products.length)]),
        h("span", { class: "slot-meta" }, [`${cats.length} categor${cats.length === 1 ? "y" : "ies"}`]),
      ]),
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Units Ready"]),
        h("strong", { class: "metric-val num" }, [String(totalUnits)]),
        h("span", { class: "slot-meta" }, ["Live inventory count"]),
      ]),
      h("div", { class: `metric-card ${lowCount > 0 ? "is-warn-card" : ""}` }, [
        h("span", { class: "tpl-kicker" }, ["Low / Out of Stock"]),
        h("strong", { class: "metric-val num" }, [String(lowCount)]),
        h("span", { class: "slot-meta" }, ["Items with 2 or fewer left"]),
      ]),
      h("div", { class: `metric-card ${expiredCount > 0 ? "is-warn-card" : ""}` }, [
        h("span", { class: "tpl-kicker" }, ["Sell-By Dated"]),
        h("strong", { class: "metric-val num" }, [String(datedCount)]),
        h("span", { class: "slot-meta" }, [expiredCount ? `${expiredCount} past sell-by` : "Fresh / harvest items"]),
      ]),
    ]),

    alerts.ok && (alerts.lowStock.length || alerts.expiring.length)
      ? h("div", { class: "catalog-alert-bar" }, [
          h("strong", {}, ["Stock & sell-by alerts"]),
          h("p", { class: "slot-meta" }, [
            alerts.lowStock.length ? `${alerts.lowStock.length} low-stock item${alerts.lowStock.length === 1 ? "" : "s"}` : "",
            alerts.lowStock.length && alerts.expiring.length ? " · " : "",
            alerts.expiring.length ? `${alerts.expiring.length} sell-by item${alerts.expiring.length === 1 ? "" : "s"} due within 7 days` : "",
          ]),
        ])
      : null,

    h("div", { class: "ops-grid" }, [
      h("form", { id: "stock-form", class: "ops-card" }, [
        h("div", { class: "ops-card-head" }, [
          h("h2", {}, [`Catalog (${filtered.length} of ${products.length})`]),
          h("input", {
            id: "product-search",
            type: "search",
            class: "ops-search-input",
            placeholder: "Search name, category, or tag...",
            value: state.productSearch,
            "aria-label": "Search catalog products",
          }),
        ]),
        h("div", { class: "dock-chips ops-filter-bar", role: "group", "aria-label": "Filter products" }, [
          h("button", {
            class: `chip ${state.productFilter === "all" ? "is-on" : ""}`,
            "aria-pressed": String(state.productFilter === "all"),
            "data-action": "filter-products",
            "data-id": "all",
          }, [`All (${products.length})`]),
          h("button", {
            class: `chip ${state.productFilter === "low" ? "is-on" : ""}`,
            "aria-pressed": String(state.productFilter === "low"),
            "data-action": "filter-products",
            "data-id": "low",
          }, [`Low stock (${lowCount})`]),
          h("button", {
            class: `chip ${state.productFilter === "dated" ? "is-on" : ""}`,
            "aria-pressed": String(state.productFilter === "dated"),
            "data-action": "filter-products",
            "data-id": "dated",
          }, [`Sell-by dated (${datedCount})`]),
          ...cats.map((cat) => h("button", {
            class: `chip ${state.productFilter === cat ? "is-on" : ""}`,
            "aria-pressed": String(state.productFilter === cat),
            "data-action": "filter-products",
            "data-id": cat,
          }, [cat])),
        ]),
        filtered.length
          ? h("ul", { class: "rows" }, filtered.map((product) => h("li", { class: "product-ops-row" }, [
              h("div", { class: "row-with-thumb" }, [
                h("img", { class: "row-thumb", src: product.photo || shop.preset, alt: product.name }),
                h("div", { class: "row-main" }, [
                  h("div", { class: "row-title-line" }, [
                    h("strong", {}, [product.name]),
                    h("span", { class: `stock-pill num ${product.qty <= 2 ? "low" : ""}` }, [
                      product.qty === 0 ? "Out of stock" : product.qty <= 2 ? `${product.qty} left` : `${product.qty} ready`,
                    ]),
                    isSellByExpired(product.sellBy)
                      ? h("span", { class: "stock-pill low" }, ["Past sell-by"])
                      : null,
                    promoBadgeNode(shop, product),
                  ]),
                  h("span", { class: "slot-meta" }, [
                    `${product.category || "Featured"} · ${formatHkd(publicProduct(shop, product).effectiveCents)}`,
                    product.sellBy ? ` · Best by ${product.sellBy}` : "",
                  ]),
                  product.description ? h("p", { class: "slot-meta" }, [product.description]) : null,
                  product.tags && product.tags.length
                    ? h("div", { class: "row-tag-list" }, product.tags.slice(0, 6).map((t) => h("span", { class: "row-tag-pill" }, [t])))
                    : null,
                ]),
              ]),
              h("div", { class: "row-controls" }, [
                h("div", { class: "stock-stepper" }, [
                  h("button", {
                    class: "step-btn",
                    "data-action": "step-stock",
                    "data-id": product.id,
                    "data-key": "-1",
                    "aria-label": `Decrease stock for ${product.name}`,
                    disabled: product.qty <= 0,
                  }, ["−"]),
                  h("input", {
                    id: `qty-${product.id}`,
                    "data-sku": product.id,
                    inputmode: "numeric",
                    value: String(product.qty),
                    maxlength: "4",
                    "aria-label": `Stock count for ${product.name}`,
                  }),
                  h("button", {
                    class: "step-btn",
                    "data-action": "step-stock",
                    "data-id": product.id,
                    "data-key": "1",
                    "aria-label": `Increase stock for ${product.name}`,
                  }, ["+"]),
                ]),
                h("button", { class: "chip", "data-action": "edit-product", "data-id": product.id }, ["Edit"]),
                state.confirmDeleteSku === product.id
                  ? h("div", { class: "actions" }, [
                      h("button", { class: "chip danger-chip", "data-action": "confirm-delete-sku", "data-id": product.id }, ["Delete"]),
                      h("button", { class: "chip", "data-action": "cancel-delete-sku" }, ["Keep"]),
                    ])
                  : h("button", { class: "chip", "data-action": "ask-delete-sku", "data-id": product.id }, ["Remove"]),
              ]),
            ])))
          : h("div", { class: "empty-ops-box" }, [
              h("p", {}, [products.length ? "No products match this filter." : "No products in your catalog yet."]),
              products.length
                ? h("button", { class: "chip", "data-action": "filter-products", "data-id": "all" }, ["Show all products"])
                : null,
            ]),
        filtered.length ? h("button", { type: "submit", class: "primary" }, ["Save stock counts"]) : null,
      ]),
      h("form", { id: "product-form", class: "ops-card" }, [
        h("h2", {}, [editing ? "Edit product" : "Add a product"]),
        field("Product name", "product-name", "text", editing?.name || "", "off"),
        field("Category", "product-cat", "text", editing?.category || cats[0], "off"),
        h("div", { class: "field" }, [
          h("label", { for: "product-desc" }, ["Description (optional)"]),
          h("textarea", {
            id: "product-desc",
            name: "product-desc",
            rows: "3",
            maxlength: "280",
            value: editing?.description || "",
          }),
        ]),
        h("div", { class: "field-pair" }, [
          field("Price in HKD", "product-price", "text", editing ? String(editing.cents / 100) : "", "off"),
          field(editing ? "Stock" : "Opening stock", "product-qty", "text", editing ? String(editing.qty) : "6", "off"),
        ]),
        h("div", { class: "field" }, [
          h("label", { for: "product-photo" }, ["Product photo (optional, max 2 MB)"]),
          h("input", { id: "product-photo", name: "product-photo", type: "file", accept: "image/*" }),
          state.pendingProductPhoto || editing?.photo
            ? h("div", { class: "upload-preview-row" }, [
                h("img", {
                  class: "row-thumb",
                  src: state.pendingProductPhoto || editing.photo,
                  alt: editing ? `${editing.name} photo` : "New product preview",
                }),
                h("span", { class: "slot-meta" }, [state.pendingProductPhoto ? "Custom photo ready" : "Current photo"]),
              ])
            : null,
          h("p", { id: "product-photo-error", class: "error" }),
        ]),
        h("div", { class: "field" }, [
          h("label", { for: "sell-by" }, ["Sell-by / harvest date (optional)"]),
          h("input", { id: "sell-by", name: "sell-by", type: "date", value: editing?.sellBy || "" }),
          h("p", { id: "sell-by-error", class: "error" }),
        ]),
        h("fieldset", { class: "field" }, [
          h("legend", {}, ["AI discovery & photo tags (controlled TAG_TAXONOMY)"]),
          h("div", { class: "tag-groups" }, tagCheckboxGroups(editing?.tags || [])),
        ]),
        h("div", { class: "card-actions" }, [
          editing ? h("button", { "data-action": "cancel-edit-product" }, ["Cancel edit"]) : null,
          h("button", { type: "submit", class: "primary" }, [editing ? "Save product changes" : "Add product to draft"]),
        ]),
      ]),
    ]),

    h("div", { class: "ops-grid catalog-promo-grid" }, [
      h("div", { class: "ops-card" }, [
        h("div", { class: "ops-card-head" }, [
          h("h2", {}, ["In-shop promotions"]),
          h("span", { class: "slot-meta" }, ["Seller-only · not platform NGO promos"]),
        ]),
        (shop.sellerPromos || []).length
          ? h("ul", { class: "rows" }, shop.sellerPromos.map((promo) => h("li", { class: "product-ops-row" }, [
              h("div", { class: "row-main" }, [
                h("div", { class: "row-title-line" }, [
                  h("strong", {}, [promo.title]),
                  h("span", { class: `stock-pill ${promoIsLive(promo) ? "" : "low"}` }, [
                    promoIsLive(promo) ? "Live" : (!promo.active ? "Paused" : "Expired"),
                  ]),
                ]),
                h("span", { class: "slot-meta" }, [
                  `${promo.badge || promo.title} · ${promo.percentOff}% off`,
                  promo.productIds?.length ? ` · ${promo.productIds.length} item${promo.productIds.length === 1 ? "" : "s"}` : " · whole shop",
                  promo.endsOn ? ` · ends ${promo.endsOn}` : "",
                ]),
              ]),
              h("div", { class: "row-controls" }, [
                h("button", {
                  class: "chip",
                  "data-action": "toggle-promo",
                  "data-id": promo.promoId,
                }, [promo.active ? "Pause" : "Resume"]),
                state.confirmDeletePromo === promo.promoId
                  ? h("div", { class: "actions" }, [
                      h("button", { class: "chip danger-chip", "data-action": "confirm-delete-promo", "data-id": promo.promoId }, ["Delete"]),
                      h("button", { class: "chip", "data-action": "cancel-delete-promo" }, ["Keep"]),
                    ])
                  : h("button", { class: "chip", "data-action": "ask-delete-promo", "data-id": promo.promoId }, ["Remove"]),
              ]),
            ])))
          : h("div", { class: "empty-ops-box" }, [
              h("p", {}, ["No in-shop promotions yet. Add a percent-off badge for selected items or the whole shop."]),
            ]),
      ]),
      h("form", { id: "promo-form", class: "ops-card" }, [
        h("h2", {}, ["Add an in-shop promotion"]),
        field("Promotion name", "promo-title", "text", "", "off"),
        field("Buyer badge text", "promo-badge", "text", "", "off"),
        h("div", { class: "field-pair" }, [
          field("Percent off", "promo-percent", "text", "10", "off"),
          h("div", { class: "field" }, [
            h("label", { for: "promo-ends" }, ["Ends on (optional)"]),
            h("input", { id: "promo-ends", name: "promo-ends", type: "date" }),
            h("p", { id: "promo-ends-error", class: "error" }),
          ]),
        ]),
        h("fieldset", { class: "field" }, [
          h("legend", {}, ["Apply to products (leave all unticked for the whole shop)"]),
          h("div", { class: "promo-product-picks" }, products.map((product) => h("label", { class: "check-line" }, [
            h("input", { type: "checkbox", name: "promo-product", value: product.id }),
            product.name,
          ]))),
        ]),
        h("p", { id: "promo-form-error", class: "error" }),
        h("button", { type: "submit", class: "primary full-btn" }, ["Save promotion to draft"]),
      ]),
    ]),
  ]);
}

function setupView() {
  const shop = current();
  const confirmedTotal = sumCents(shop.sales || []);
  const confirmedUnits = (shop.sales || []).reduce((sum, row) => sum + (row.qty || 0), 0);
  const unpaidList = (shop.pendingOrders || []).filter((o) => o.status === ORDER_STATUSES.UNPAID);
  const pendingList = (shop.pendingOrders || []).filter((o) => o.status === "receipt_uploaded");
  const disputedList = (shop.pendingOrders || []).filter((o) => o.status === "disputed");
  const allMethods = ["PayMe", "FPS", "AlipayHK"];
  const readiness = evaluatePublishReadiness(shop);
  const liveUrl = publicShopUrl(shop.slug);

  const combinedOrders = [
    ...pendingList.map((o) => ({ ...o, kind: "pending" })),
    ...unpaidList.map((o) => ({ ...o, kind: "unpaid" })),
    ...disputedList.map((o) => ({ ...o, kind: "disputed" })),
    ...(shop.sales || []).map((s, idx) => ({
      id: `conf-${idx}`,
      ref: s.ref || `NGO-${1040 + idx}`,
      product: s.product,
      qty: s.qty,
      cents: s.cents,
      totalCents: s.totalCents,
      method: s.method || "PayMe",
      status: "seller_confirmed",
      kind: "confirmed",
    })),
  ].filter((o) => {
    if (state.orderFilter === "pending") return o.kind === "pending" || o.kind === "unpaid";
    if (state.orderFilter === "confirmed") return o.kind === "confirmed";
    return true;
  });

  return h("div", { class: "ops-page" }, [
    h("div", { class: "workbench-head" }, [
      h("div", {}, [
        h("span", { class: "frame-badge" }, ["Step 4 · Payment QR, Order Queue & Publish"]),
        h("h1", { tabindex: "-1" }, [`Payment & publish · ${shop.name}`]),
        h("p", { class: "note" }, ["Configure direct zero-fee QR settlement, verify buyer receipt screenshots, and publish to mainsite.com/<shopslug>."]),
      ]),
      h("div", { class: "actions" }, [
        h("button", { "data-action": "save-draft" }, ["Save draft"]),
        h("button", { class: "primary", "data-action": "publish-shop" }, [`Publish mainsite.com/${shop.slug} ↗`]),
      ]),
    ]),

    h("div", { class: "ops-kpis" }, [
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Confirmed Orders"]),
        h("strong", { class: "metric-val num" }, [String((shop.sales || []).length)]),
        h("span", { class: "slot-meta" }, [`${confirmedUnits} unit${confirmedUnits === 1 ? "" : "s"} confirmed`]),
      ]),
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Confirmed QR Sales"]),
        h("strong", { class: "metric-val num" }, [formatHkd(confirmedTotal)]),
        h("span", { class: "slot-meta" }, ["Direct to seller"]),
      ]),
      h("div", { class: `metric-card ${pendingList.length > 0 ? "is-warn-card" : ""}` }, [
        h("span", { class: "tpl-kicker" }, ["Pending Receipts"]),
        h("strong", { class: "metric-val num" }, [String(pendingList.length)]),
        h("span", { class: "slot-meta" }, ["Claims only until you confirm"]),
      ]),
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Shop Status"]),
        h("strong", { class: "metric-val" }, [shop.status === "published" ? "Live" : "Draft"]),
        h("span", { class: "slot-meta" }, [`/${shop.slug}`]),
      ]),
    ]),

    h("div", { class: "url-publish-bar" }, [
      h("div", {}, [
        h("span", { class: "tpl-kicker" }, ["Customer Storefront URL (local preview until shared API is connected)"]),
        h("p", { class: "url-preview-big" }, [
          h("code", { class: "route-code" }, [liveUrl]),
          h("span", { class: `status-dot ${shop.status === "published" ? "is-live" : ""}` }, [
            shop.status === "published" ? "Published" : "Draft",
          ]),
        ]),
      ]),
      h("div", { class: "actions" }, [
        h("button", { class: "chip", "data-action": "copy-shop-url" }, [state.copiedUrl ? "Copied ✓" : "Copy link"]),
        shop.published
          ? h("button", { "data-action": "switch-live", "data-slug": shop.published.slug }, ["Open customer view ↗"])
          : h("button", { disabled: true, title: "Publish first to open customer view" }, ["Open customer view ↗"]),
      ]),
    ]),

    h("div", { class: `readiness-card ${readiness.ready ? "is-ready" : "is-blocked"}`, role: "region", "aria-label": "Publish readiness checklist" }, [
      h("div", { class: "ops-card-head" }, [
        h("strong", {}, [readiness.ready ? "Ready to publish ✓" : `Complete ${readiness.missing.length} required item${readiness.missing.length === 1 ? "" : "s"} before publishing`]),
        h("span", { class: "slot-meta" }, ["Cart, filters, stock & QR checkout are built in automatically"]),
      ]),
      h("ul", { class: "readiness-list" }, readiness.checks.map((item) => h("li", {
        class: `readiness-item ${item.passed ? "is-pass" : item.optional ? "is-opt" : "is-miss"}`,
      }, [
        h("span", { class: "readiness-mark", "aria-hidden": "true" }, [item.passed ? "✓" : item.optional ? "•" : "!"]),
        h("span", { class: "visually-hidden" }, [item.passed ? "Completed: " : item.optional ? "Optional: " : "Required: "]),
        h("span", {}, [item.label]),
        !item.passed && item.fixView !== "setup"
          ? h("button", { class: "chip", "data-go": item.fixView }, ["Fix →"])
          : null,
      ]))),
      !readiness.ready && state.publishError
        ? h("p", { class: "error", role: "alert" }, [state.publishError])
        : null,
      state.storageWarning
        ? h("p", { class: "error", role: "alert" }, [state.storageWarning])
        : null,
    ]),

    h("div", { class: "ops-grid" }, [
      h("form", { id: "setup-form", class: "ops-card" }, [
        h("h2", {}, ["1. Direct QR Payment & URL Slug"]),
        field("Sub-page URL slug (mainsite.com/...)", "shop-slug", "text", shop.slug, "off"),
        h("fieldset", { class: "method-fieldset" }, [
          h("legend", {}, ["Accepted seller QR methods"]),
          h("div", { class: "method-checks" }, allMethods.map((method) => h("label", { class: "check-pill" }, [
            h("input", {
              type: "checkbox",
              name: "pay-method",
              value: method,
              checked: shop.design.paymentMethods.includes(method),
            }),
            h("span", {}, [method]),
          ]))),
        ]),
        h("div", { class: "field" }, [
          h("label", { for: "qr-photo" }, ["Upload your own QR image (optional, max 2 MB)"]),
          h("input", { id: "qr-photo", name: "qr-photo", type: "file", accept: "image/*" }),
          h("p", { id: "qr-photo-error", class: "error" }),
        ]),
        h("div", { class: "qr-preview-strip" }, [
          ...(shop.design.qrPhotoUrl
            ? [h("div", { class: "qr-mini-card" }, [
                h("img", { class: "qr-upload-img", src: shop.design.qrPhotoUrl, alt: `${shop.name} custom payment QR` }),
                h("span", { class: "slot-meta" }, ["Custom Seller QR"]),
                h("button", { class: "chip", "data-action": "remove-qr" }, ["Remove custom QR"]),
              ])]
            : shop.design.paymentMethods.map((method) => h("div", { class: "qr-mini-card" }, [
                qrGraphic(`${shop.design.title || shop.name} · ${method}`),
                h("span", { class: "slot-meta" }, [`${method} · Sample QR`]),
              ]))),
        ]),
        h("div", { class: "field" }, [
          h("label", { for: "pay-note" }, ["Buyer payment reference instruction"]),
          h("textarea", { id: "pay-note", rows: "2", maxlength: "180", value: shop.design.payCodeNote }),
        ]),
        h("div", { class: "card-actions" }, [
          h("button", { type: "submit" }, ["Save draft"]),
          h("button", { class: "primary", "data-action": "publish-shop" }, ["Publish sub-page →"]),
        ]),
      ]),

      h("div", { class: "ops-card" }, [
        h("div", { class: "ops-card-head" }, [
          h("h2", {}, ["2. Order & Receipt Verification Queue"]),
          h("span", { class: "slot-meta" }, ["Private to this shop only"]),
        ]),
        h("div", { class: "dock-chips ops-filter-bar", role: "group", "aria-label": "Filter orders" }, [
          h("button", {
            class: `chip ${state.orderFilter === "all" ? "is-on" : ""}`,
            "aria-pressed": String(state.orderFilter === "all"),
            "data-action": "filter-orders",
            "data-id": "all",
          }, [`All (${(shop.sales || []).length + (shop.pendingOrders || []).length})`]),
          h("button", {
            class: `chip ${state.orderFilter === "pending" ? "is-on" : ""}`,
            "aria-pressed": String(state.orderFilter === "pending"),
            "data-action": "filter-orders",
            "data-id": "pending",
          }, [`Pending receipt (${pendingList.length})`]),
          h("button", {
            class: `chip ${state.orderFilter === "confirmed" ? "is-on" : ""}`,
            "aria-pressed": String(state.orderFilter === "confirmed"),
            "data-action": "filter-orders",
            "data-id": "confirmed",
          }, [`Confirmed (${(shop.sales || []).length})`]),
        ]),
        combinedOrders.length
          ? h("ul", { class: "rows" }, combinedOrders.map((ord) => h("li", { class: "order-ops-row" }, [
              h("div", { class: "row-main" }, [
                h("div", { class: "row-title-line" }, [
                  h("strong", { class: "num" }, [ord.ref]),
                  h("span", {
                    class: `order-status-pill ${ord.kind === "confirmed" ? "is-confirmed" : ord.kind === "disputed" ? "is-disputed" : "is-pending"}`,
                  }, [
                    ord.kind === "confirmed"
                      ? "Seller Confirmed"
                      : ord.kind === "disputed"
                        ? "Disputed"
                        : ord.kind === "unpaid"
                          ? "Awaiting Payment (Unpaid)"
                          : "Receipt Uploaded (Claim)",
                  ]),
                ]),
                h("p", { class: "tpl-product" }, [`${ord.qty} × ${ord.product}`]),
                h("span", { class: "slot-meta num" }, [
                  `${formatHkd(orderTotalCents(ord))} · ${ord.method}`,
                  (ord.fulfilmentNote || ord.fulfilment) ? ` · ${ord.fulfilmentNote || ord.fulfilment}` : "",
                ]),
              ]),
              ord.kind === "pending"
                ? h("div", { class: "actions" }, [
                    h("button", {
                      class: "primary",
                      "data-action": "confirm-order",
                      "data-id": ord.id,
                    }, ["Confirm payment"]),
                    h("button", {
                      class: "chip",
                      "data-action": "dispute-order",
                      "data-id": ord.id,
                    }, ["Flag issue"]),
                  ])
                : ord.kind === "unpaid"
                  ? h("div", { class: "actions" }, [
                      h("button", {
                        class: "primary",
                        "data-action": "confirm-order",
                        "data-id": ord.id,
                      }, ["Mark paid"]),
                      h("button", {
                        class: "chip",
                        "data-action": "cancel-unpaid-order",
                        "data-id": ord.id,
                      }, ["Cancel & release stock"]),
                    ])
                  : h("strong", { class: "price num" }, [formatHkd(orderTotalCents(ord))]),
            ])))
          : h("div", { class: "empty-ops-box" }, [
              h("p", {}, ["No orders in this filter."]),
            ]),
      ]),
    ]),
  ]);
}

function liveShopView() {
  const publishedShops = Object.values(state.shops).filter((s) => s.published).map((s) => s.published);
  const requestedSlug = state.liveSlug || current().published?.slug || "";
  const shop = state.previewShop || findPublishedBySlug(requestedSlug);
  const actor = toContractActor(state.session);
  const vis = getRoleVisibility(state.session);

  if (!shop) {
    return h("div", { class: "live-subpage-shell" }, [
      h("div", { class: "not-found-card" }, [
        h("span", { class: "frame-badge" }, ["404 · Shop Not Found"]),
        h("h1", { tabindex: "-1" }, [`We couldn't find /${requestedSlug || "unknown"}`]),
        h("p", { class: "note" }, ["This neighbourhood shop may be unpublished, renamed, or removed by 2003 NGO."]),
        h("div", { class: "actions" }, [
          ...publishedShops.map((item) => h("button", {
            class: "chip",
            "data-action": "switch-live",
            "data-slug": item.slug,
          }, [`/${item.slug}`])),
          vis.canSeeStudioTools
            ? h("button", { class: "primary", "data-go": state.role === "ngo" ? "shops" : "home" }, ["← Back to Studio"])
            : null,
        ]),
      ]),
    ]);
  }

  const targetShopId = shop.shopId || shop.id;
  const isOwningSeller = actor.role === ROLES.SELLER && Boolean(actor.shopId) && actor.shopId === targetShopId;
  const isNgoAdmin = actor.role === ROLES.NGO_ADMIN;
  const showStaffBanner = isOwningSeller || isNgoAdmin;

  return h("div", { class: "live-subpage-shell" }, [
    showStaffBanner
      ? h("div", { class: "subpage-banner" }, [
          h("div", { class: "subpage-route" }, [
            h("span", { class: "route-pill" }, [
              state.previewShop
                ? "Theme Sample Preview (Draft untouched)"
                : isOwningSeller
                  ? "Owner Preview · Live Storefront"
                  : "NGO Directory Preview (Read-only)",
            ]),
            h("code", { class: "route-code" }, [publicShopUrl(shop.slug)]),
          ]),
          h("div", { class: "actions" }, [
            ...publishedShops.map((item) => h("button", {
              class: !state.previewShop && item.slug === shop.slug ? "chip is-on" : "chip",
              "data-action": "switch-live",
              "data-slug": item.slug,
            }, [`/${item.slug}`])),
            !state.previewShop
              ? h("button", {
                  class: "chip",
                  "data-action": "copy-customer-link",
                  "data-slug": shop.slug,
                }, [state.copiedUrl ? "Customer link copied ✓" : "Copy customer link"])
              : null,
            isOwningSeller && !state.previewShop
              ? h("button", {
                  class: "primary",
                  "data-go": "design",
                }, ["Customize this shop →"])
              : null,
            h("button", {
              class: "chip",
              "data-action": "open-ai-customer",
            }, ["Ask AI about items ↗"]),
            h("button", { "data-go": isNgoAdmin ? "shops" : "home" }, [isNgoAdmin ? "← Partner Directory" : "← Back to Studio"]),
          ]),
        ])
      : null,
    h("div", { class: "live-store-wrap" }, [
      storefront(shop, state.tplTab, true, { customerView: !showStaffBanner }),
    ]),
    !showStaffBanner
      ? h("div", { class: "customer-shop-bar" }, [
          h("span", { class: "slot-meta" }, [`${shop.design.title || shop.name} · 2003 NGO Neighbourhood Storefront`]),
          !state.session
            ? h("div", { class: "actions" }, [
                h("button", { class: "chip", "data-action": "go-login" }, ["Shop Owner? Sign in"]),
              ])
            : null,
        ])
      : null,
  ]);
}

function ngoView() {
  const shops = Object.values(state.shops);
  const pendingReqs = (state.storeRequests || []).filter((r) => r.status === "pending");
  return h("div", { class: "ops-page" }, [
    h("div", { class: "workbench-head" }, [
      h("div", {}, [
        h("span", { class: "frame-badge" }, ["Admin Console"]),
        h("h1", { tabindex: "-1" }, ["Stores & New Store Requests"]),
        h("p", { class: "note" }, ["Review active partner stores, approve or reject new store applications, and manage store accounts."]),
      ]),
    ]),
    h("div", { class: "ngo-metrics" }, [
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Active Partner Shops"]),
        h("strong", { class: "metric-val num" }, [String(shops.length)]),
        h("span", { class: "slot-meta" }, [shops.map((s) => `/${s.slug}`).join(" · ")]),
      ]),
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Pending Store Requests"]),
        h("strong", { class: "metric-val num" }, [String(pendingReqs.length)]),
        h("span", { class: "slot-meta" }, [pendingReqs.length ? "Ready for admin approval" : "All applications reviewed"]),
      ]),
      h("div", { class: "metric-card" }, [
        h("span", { class: "tpl-kicker" }, ["Published Storefronts"]),
        h("strong", { class: "metric-val num" }, [String(shops.filter((s) => Boolean(s.published)).length)]),
        h("span", { class: "slot-meta" }, ["Visible in Customer View"]),
      ]),
    ]),
    h("div", { class: "ops-grid" }, [
      h("div", { class: "ops-card" }, [
        h("div", { class: "ops-card-head" }, [
          h("h2", {}, ["New Store Requests"]),
          h("span", { class: "slot-meta" }, [`${pendingReqs.length} pending`]),
        ]),
        pendingReqs.length
          ? h("ul", { class: "rows" }, pendingReqs.map((req) => h("li", { class: "req-card-row" }, [
              h("div", { class: "row-main" }, [
                h("strong", {}, [`${req.name} (/${req.slug})`]),
                h("span", { class: "slot-meta" }, [`Applicant: ${req.applicantName} · ${req.applicantEmail} · ${req.submittedAt}`]),
                h("span", { class: "slot-meta" }, [req.note]),
              ]),
              h("div", { class: "actions" }, [
                h("button", {
                  type: "button",
                  class: "primary",
                  "data-action": "approve-store-request",
                  "data-id": req.id,
                }, ["Approve"]),
                h("button", {
                  type: "button",
                  class: "chip",
                  "data-action": "reject-store-request",
                  "data-id": req.id,
                }, ["Reject"]),
              ]),
            ])))
          : h("div", { class: "empty-ops-box" }, [
              h("p", {}, ["No pending store requests right now."]),
            ]),
      ]),
      h("div", { class: "ops-card" }, [
        h("h2", {}, ["Partner Shop Directory"]),
        h("ul", { class: "rows" }, shops.map((shop) => h("li", {}, [
          h("form", { class: "rename", "data-shop": shop.id }, [
            h("label", { for: `name-${shop.id}` }, [`/${shop.slug} (${shop.published ? "published" : "draft"})`]),
            h("div", { class: "rename-row" }, [
              h("input", { id: `name-${shop.id}`, value: shop.name, maxlength: "60" }),
              h("button", { type: "submit" }, ["Rename"]),
            ]),
          ]),
          h("div", { class: "actions" }, [
            shop.published
              ? h("button", { "data-action": "switch-live", "data-slug": shop.slug }, [`View /${shop.slug} ↗`])
              : h("span", { class: "slot-meta" }, ["Draft (not public yet)"]),
            state.confirmRemove === shop.id
              ? h("span", { class: "actions" }, [
                  h("button", { "data-action": "drop-shop", "data-id": shop.id }, ["Confirm"]),
                  h("button", { "data-action": "cancel-remove" }, ["Keep"]),
                ])
              : h("button", { "data-action": "ask-remove", "data-id": shop.id }, ["Remove"]),
          ]),
        ]))),
      ]),
      h("form", { id: "add-shop", class: "ops-card" }, [
        h("h2", {}, ["Provision new partner shop"]),
        field("Shop name", "new-shop", "text", "", "organization"),
        h("button", { type: "submit", class: "primary full-btn" }, ["Create partner account"]),
      ]),
    ]),
  ]);
}

function wireRails(root) {
  if (!root) return;
  for (const stage of root.querySelectorAll(".rail-stage")) {
    if (stage.dataset.wired) continue;
    stage.dataset.wired = "1";
    const track = stage.querySelector(".rail-track");
    if (!track) continue;
    track.scrollLeft = 0;
  }
}

function bind() {
  const resetBtn = document.querySelector("#reset-demo");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      clearPersistedStudio();
      state.shops = createDefaultShops();
      state.session = null;
      state.role = "guest";
      state.view = "login";
      state.onboardDraftName = "";
      say("Demo data reset.");
      render();
    });
  }
  const aiBtn = document.querySelector("#ai-open");
  if (aiBtn) {
    aiBtn.addEventListener("click", () => {
      state.aiOpen = !state.aiOpen;
      render();
      if (state.aiOpen) {
        const input = document.querySelector("#ai-input");
        if (input) input.focus();
      }
    });
  }
  const aiBackdrop = document.querySelector("#ai-backdrop");
  if (aiBackdrop) {
    aiBackdrop.addEventListener("click", () => {
      if (state.aiOpen) {
        state.aiOpen = false;
        render();
      }
    });
  }
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target && e.target.getAttribute && e.target.getAttribute("role") === "button" && e.target.dataset && e.target.dataset.action === "open-product-detail") {
      e.preventDefault();
      e.target.click();
      return;
    }
    if (e.key === "Escape") {
      const demoMenu = document.querySelector("#demo-switcher");
      if (demoMenu && demoMenu.open) {
        demoMenu.open = false;
        demoMenu.querySelector("summary")?.focus();
        return;
      }
      const a11yMenu = document.querySelector("#a11y-menu");
      if (a11yMenu && a11yMenu.open) {
        a11yMenu.open = false;
        a11yMenu.querySelector("summary")?.focus();
        return;
      }
      let closedShopAi = false;
      for (const ai of Object.values(state.shopAiByShop)) {
        if (ai && ai.open) {
          ai.open = false;
          closedShopAi = true;
        }
      }
      if (closedShopAi) {
        render();
        return;
      }
      if (state.aiOpen) {
        state.aiOpen = false;
        render();
      }
    }
  });
  document.addEventListener("click", (e) => {
    const a11yMenu = document.querySelector("#a11y-menu");
    if (a11yMenu && a11yMenu.open && !a11yMenu.contains(e.target)) {
      a11yMenu.open = false;
    }
    const demoMenu = document.querySelector("#demo-switcher");
    if (demoMenu && demoMenu.open && !demoMenu.contains(e.target)) {
      demoMenu.open = false;
    }
    // Close in-shop AI search panel when clicking anywhere outside it (preserve last result)
    const clickedInsideShopAi = Boolean(e.target.closest && e.target.closest(".shop-ai-search"));
    const clickedInsideProductModal = Boolean(e.target.closest && e.target.closest("#product-dialog"));
    if (clickedInsideShopAi && e.target.closest && e.target.closest('[data-role="shop-ai-input"]')) {
      const inp = e.target.closest('[data-role="shop-ai-input"]');
      const sid = inp?.dataset?.shopId || "";
      if (sid) {
        const aiState = getShopAiState(sid);
        if (!aiState.open) {
          aiState.open = true;
          render();
          const restored = document.querySelector(`[data-role="shop-ai-input"][data-shop-id="${sid}"]`);
          if (restored) restored.focus();
        }
      }
      return;
    }
    if (!clickedInsideShopAi && !clickedInsideProductModal) {
      let changed = false;
      for (const ai of Object.values(state.shopAiByShop)) {
        if (ai && ai.open) {
          ai.open = false;
          changed = true;
        }
      }
      if (changed) render();
    }
  });
  document.addEventListener("focusin", (e) => {
    const input = e.target && e.target.matches && e.target.matches('[data-role="shop-ai-input"]') ? e.target : null;
    if (!input) return;
    const sid = input.dataset.shopId || "";
    if (!sid) return;
    const aiState = getShopAiState(sid);
    if (!aiState.open) {
      aiState.open = true;
      render();
      const restored = document.querySelector(`[data-role="shop-ai-input"][data-shop-id="${sid}"]`);
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
    }
  });
  for (const sz of ["sm", "md", "lg", "xl"]) {
    document.querySelector(`#font-${sz}`)?.addEventListener("click", () => {
      setFont(sz);
      saveA11yPrefs();
      say(`Text size set to ${sz === "sm" ? "90%" : sz === "md" ? "100%" : sz === "lg" ? "120%" : "140%"}.`);
    });
  }
  document.querySelector("#contrast")?.addEventListener("click", () => {
    const on = document.documentElement.classList.toggle("contrast");
    syncA11yToggle("#contrast", on);
    saveA11yPrefs();
    say(on ? "High contrast mode on." : "High contrast mode off.");
  });
  document.querySelector("#a11y-spacing")?.addEventListener("click", () => {
    const on = document.documentElement.classList.toggle("a11y-spacing");
    syncA11yToggle("#a11y-spacing", on);
    saveA11yPrefs();
    say(on ? "Readable text spacing on." : "Readable text spacing off.");
  });
  document.querySelector("#a11y-motion")?.addEventListener("click", () => {
    const on = document.documentElement.classList.toggle("a11y-reduced-motion");
    syncA11yToggle("#a11y-motion", on);
    saveA11yPrefs();
    say(on ? "Reduced motion on." : "Reduced motion off.");
  });
  const readBtn = document.querySelector("#a11y-read");
  if (readBtn) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      readBtn.hidden = true;
    } else {
      readBtn.addEventListener("click", () => toggleReadAloud());
    }
  }
  document.querySelector("#a11y-reset")?.addEventListener("click", () => {
    stopReadAloud();
    applyA11yPrefs({ font: "md", contrast: false, spacing: false, reducedMotion: false });
    saveA11yPrefs();
    say("Display settings reset to default.");
  });

  const dialog = document.querySelector("#inspect-dialog");
  if (dialog) {
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
      if (state.inspectKey) state.inspectKey = "";
    });
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
      dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dialog.close(); });
    }
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-go]");
    if (!button || button.type === "submit") return;
    go(button.dataset.go);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      const cardTrigger = event.target.closest(".card-media-stage[data-action]");
      if (cardTrigger) {
        event.preventDefault();
        cardTrigger.click();
      }
    }
  });
  document.addEventListener("change", onChange);
  document.addEventListener("input", (event) => {
    if (event.target && event.target.dataset && event.target.dataset.role === "shop-filter-query") {
      const inModal = Boolean(event.target.closest("#inspect-dialog"));
      const selStart = event.target.selectionStart ?? event.target.value.length;
      const selEnd = event.target.selectionEnd ?? event.target.value.length;
      if (state.view === "design") syncDetailsFormToDraft(current());
      state.shopFocusProductId = "";
      state.shopQuery = event.target.value;
      state.railCat = 0;
      render();
      const scope = inModal ? document.querySelector("#inspect-dialog") : document.querySelector("#main");
      const box = scope && scope.querySelector('[data-role="shop-filter-query"]');
      if (box) {
        box.focus();
        box.setSelectionRange(Math.min(selStart, box.value.length), Math.min(selEnd, box.value.length));
      }
    }
    if (event.target && event.target.dataset && event.target.dataset.role === "shop-ai-input") {
      const sid = event.target.dataset.shopId || "";
      if (sid) getShopAiState(sid).query = event.target.value;
    }
    if (event.target && event.target.dataset && event.target.dataset.role === "cart-delivery-address") {
      const sid = event.target.dataset.shopId || "";
      const shop = resolveShopByIdOrSlug(sid);
      if (shop) {
        getShopCart(shop).deliveryAddress = event.target.value;
        savePersistedCarts(state.cartsByShop);
      }
    }
    if (event.target && event.target.dataset && event.target.dataset.role === "cart-buyer-name") {
      const sid = event.target.dataset.shopId || "";
      const shop = resolveShopByIdOrSlug(sid);
      if (shop) {
        getShopCart(shop).buyerName = event.target.value;
        savePersistedCarts(state.cartsByShop);
      }
    }
    if (event.target && event.target.dataset && event.target.dataset.role === "cart-buyer-contact") {
      const sid = event.target.dataset.shopId || "";
      const shop = resolveShopByIdOrSlug(sid);
      if (shop) {
        getShopCart(shop).buyerContact = event.target.value;
        savePersistedCarts(state.cartsByShop);
      }
    }
    if (event.target && event.target.id === "theme-search") {
      state.themeSearch = event.target.value;
      render();
      const box = document.querySelector("#theme-search");
      if (box) {
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
      }
    }
    if (event.target && event.target.id === "product-search") {
      state.productSearch = event.target.value;
      render();
      const box = document.querySelector("#product-search");
      if (box) {
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
      }
    }
    if (event.target && event.target.id === "onboard-name") {
      state.onboardDraftName = event.target.value;
      const preview = document.querySelector(".live-url-preview strong");
      if (preview) {
        preview.textContent = `mainsite.com/${uniqueSlug(state.onboardDraftName || "myshop", current().id)}`;
      }
    }
  });
  document.addEventListener("submit", onSubmit);
  document.addEventListener("click", onAction);

  window.addEventListener("hashchange", () => {
    if (window.location.hash.startsWith("#/shop/")) {
      state.previewShop = null;
      resetShopBrowseFilters();
      state.liveSlug = decodeURIComponent(window.location.hash.slice("#/shop/".length)).trim();
      resetStoreCat();
      state.view = "live-shop";
      render();
    } else if (window.location.hash.startsWith("#/order/")) {
      state.orderToken = decodeURIComponent(window.location.hash.slice("#/order/".length)).trim();
      state.view = "order-status";
      render();
    } else if (window.location.hash === "#/account") {
      state.view = "account";
      render();
    }
  });
}

function buildStudioAiRunner() {
  return createAiToolRunner({
    listPublishedShops: () =>
      Object.values(state.shops)
        .filter((s) => s.status === "published" && s.published)
        .map((s) => ({ ...s.published, shopId: s.id, active: true })),
    getShopDraft: (shopId) => {
      const s = state.shops[shopId];
      if (!s) return null;
      return {
        ...s,
        shopId: s.id,
        design: { ...s.design },
        products: (s.products || []).map((p) => ({ ...p, productId: p.id })),
      };
    },
    getSellerReport: (actor, shopId) => {
      const s = state.shops[shopId];
      const normalizedOrders = Array.isArray(s?.orders) && s.orders.length > 0
        ? s.orders.map((o) => ({ ...o, shopId }))
        : (s?.sales || []).map((row, idx) => {
            const qty = Number.isSafeInteger(row.qty) && row.qty > 0 ? row.qty : 1;
            const unitCents = Number.isSafeInteger(row.unitCentsSnapshot)
              ? row.unitCentsSnapshot
              : Number.isSafeInteger(row.cents)
                ? row.cents
                : 0;
            const subtotal = Number.isSafeInteger(row.merchandiseSubtotalCents)
              ? row.merchandiseSubtotalCents
              : unitCents * qty;
            return {
              orderId: row.orderId || row.ref || `LEGACY-${shopId}-${idx + 1}`,
              shopId,
              status: ORDER_STATUSES.SELLER_CONFIRMED,
              qty,
              unitCentsSnapshot: unitCents,
              merchandiseSubtotalCents: Number.isSafeInteger(subtotal) ? subtotal : 0,
              deliveryFeeCents: Number.isSafeInteger(row.deliveryFeeCents) ? row.deliveryFeeCents : 0,
            };
          });
      const normalizedProducts = (s?.products || []).map((p) => ({
        ...p,
        shopId,
        productId: p.productId || p.id,
      }));
      return getSellerReport(actor, shopId, {
        orders: normalizedOrders,
        products: normalizedProducts,
      });
    },
  });
}

function renderAiDrawer() {
  const drawer = document.querySelector("#ai-drawer");
  const backdrop = document.querySelector("#ai-backdrop");
  const trigger = document.querySelector("#ai-open");
  if (trigger) trigger.setAttribute("aria-expanded", String(state.aiOpen));
  if (!drawer) return;

  drawer.classList.toggle("is-open", state.aiOpen);
  drawer.setAttribute("aria-hidden", String(!state.aiOpen));
  if (backdrop) {
    backdrop.classList.toggle("is-open", state.aiOpen);
    backdrop.setAttribute("aria-hidden", String(!state.aiOpen));
  }
  if (!state.aiOpen) return;

  const vis = getRoleVisibility(state.session);
  const shop = current();
  if (!vis.canSeeSellerCopilot && state.aiMode === "seller") {
    state.aiMode = "customer";
  }
  const contextLabel = state.aiMode === "customer"
    ? `Searching ${Object.values(state.shops).filter((s) => s.published).length} published neighbourhood shops`
    : vis.canSeeSellerCopilot && shop
      ? `Draft copilot for ${shop.name} (/${shop.slug})`
      : "Customer shopping assistant";

  const quickPrompts = state.aiMode === "customer"
    ? [
        "handmade mug under $200",
        "fresh organic fruit under $70",
        "black outerwear or carry tote",
      ]
    : [
        "check low stock and sales report",
        "warm terracotta clay with story sidebar",
        "midnight ink dark look with dual highlight",
      ];

  drawer.replaceChildren(
    h("div", { class: "ai-drawer-head" }, [
      h("div", { class: "ai-head-title" }, [
        h("span", { class: "ai-status-dot", "aria-hidden": "true" }),
        h("div", {}, [
          h("h2", {}, ["AI Helper"]),
          h("span", { class: "ai-msg-meta" }, ["Zero-cost · Scoped & Privacy-Safe"]),
        ]),
      ]),
      h("div", { class: "ai-head-actions" }, [
        state.aiMessages.length > 1
          ? h("button", { class: "chip", "data-action": "ai-clear", "aria-label": "Clear conversation" }, ["Clear"])
          : null,
        h("button", { class: "ai-close-btn", "data-action": "ai-close", "aria-label": "Close AI Helper" }, ["✕"]),
      ]),
    ]),
    vis.canSeeSellerCopilot
      ? h("div", { class: "ai-mode-bar", role: "group", "aria-label": "AI Assistant Mode" }, [
          h("button", {
            "data-action": "ai-mode",
            "data-id": "customer",
            "aria-pressed": String(state.aiMode === "customer"),
          }, ["Customer Shopping"]),
          h("button", {
            "data-action": "ai-mode",
            "data-id": "seller",
            "aria-pressed": String(state.aiMode === "seller"),
          }, ["Shop Owner Copilot"]),
        ])
      : null,
    h("div", { class: "ai-context-strip" }, [
      h("span", { class: "ai-context-text" }, [contextLabel]),
    ]),
    h("div", { class: "ai-thread", "aria-live": "polite" }, [
      ...state.aiMessages.map((msg, idx) => h("div", {
        class: `ai-msg ${msg.role === "user" ? "is-user" : "is-assistant"} ${idx === state.aiMessages.length - 1 ? "is-latest" : ""}`,
      }, [
        h("p", {}, [msg.reply]),
        msg.cards && msg.cards.length
          ? h("ul", { class: "ai-card-list" }, msg.cards.map((item) => h("li", { class: "ai-prod-card" }, [
              h("div", {}, [
                h("strong", {}, [item.name]),
                h("div", { class: "ai-msg-meta" }, [`${item.shopName} · ${formatHkd(item.cents)} · ${item.qty} in stock`]),
              ]),
              h("button", {
                class: "chip",
                "data-action": "ai-view-product",
                "data-slug": item.slug,
                "data-shop-id": item.shopId || "",
                "data-product-id": item.productId || "",
                "data-product-name": item.name || "",
              }, ["View item →"]),
            ])))
          : null,
        msg.report
          ? h("div", { class: "ai-report-grid" }, [
              ...(msg.report.stock
                ? [
                    h("div", { class: "ai-report-box" }, [
                      h("span", { class: "ai-msg-meta" }, ["Total SKUs / Low"]),
                      h("strong", { class: "num" }, [`${msg.report.stock.totalSkus} SKUs · ${msg.report.stock.lowStockCount} low`]),
                    ]),
                    h("div", { class: "ai-report-box" }, [
                      h("span", { class: "ai-msg-meta" }, ["Out / Sell-by"]),
                      h("strong", { class: "num" }, [`${msg.report.stock.outOfStockCount} out · ${msg.report.stock.expiringSoonCount} dated`]),
                    ]),
                  ]
                : []),
              ...(msg.report.sales
                ? [
                    h("div", { class: "ai-report-box" }, [
                      h("span", { class: "ai-msg-meta" }, ["Confirmed Orders"]),
                      h("strong", { class: "num" }, [`${msg.report.sales.confirmedOrders} orders (${msg.report.sales.unitsSold} units)`]),
                    ]),
                    h("div", { class: "ai-report-box" }, [
                      h("span", { class: "ai-msg-meta" }, ["Confirmed Sales"]),
                      h("strong", { class: "num" }, [formatHkd(msg.report.sales.earningsCents)]),
                    ]),
                  ]
                : []),
            ])
          : null,
        msg.draftPatch
          ? h("div", { class: "frame-toolbar" }, [
              h("button", {
                class: "primary",
                "data-action": "ai-apply-draft",
                "data-id": String(idx),
              }, ["Preview in Draft"]),
              h("button", { "data-action": "undo-frame" }, ["Undo frame"]),
            ])
          : null,
        msg.toolsUsed && msg.toolsUsed.length
          ? h("span", { class: "ai-msg-meta" }, [`Tools: ${msg.toolsUsed.join(", ")} (${msg.source || "local"})`])
          : null,
      ])),
      state.aiBusy
        ? h("div", { class: "ai-msg is-assistant ai-typing", role: "status", "aria-label": "AI Helper is thinking" }, [
            h("span", { class: "typing-dots", "aria-hidden": "true" }, [h("i", {}), h("i", {}), h("i", {})]),
            h("span", { class: "ai-msg-meta" }, ["Thinking..."]),
          ])
        : null,
    ]),
    h("div", { class: "ai-drawer-foot" }, [
      h("div", { class: "ai-prompts" }, [
        ...quickPrompts.map((p) => h("button", {
          class: "chip",
          "data-action": "ai-prompt",
          "data-key": p,
        }, [p])),
        state.aiMode === "customer"
          ? h("label", { class: "chip ai-photo-btn", title: "Upload a photo (max 2 MB) to find matching products" }, [
              h("span", {}, ["📷 Photo search"]),
              h("input", {
                type: "file",
                accept: "image/*",
                class: "visually-hidden",
                "data-role": "ai-photo-search",
                "aria-label": "Upload a product photo to search similar items",
              }),
            ])
          : null,
      ]),
      h("form", { id: "ai-form", class: "ai-form" }, [
        h("label", { for: "ai-input", class: "visually-hidden" }, ["Ask the AI Helper"]),
        h("input", {
          id: "ai-input",
          type: "text",
          maxlength: "280",
          placeholder: state.aiMode === "customer"
            ? "e.g. handmade mug under $200..."
            : "e.g. low stock, sales report, or warm clay sidebar...",
        }),
        h("button", { type: "submit", class: "primary", disabled: state.aiBusy }, [state.aiBusy ? "..." : "Ask"]),
      ]),
    ]),
  );
}

async function submitAiQuery(queryText) {
  const clean = String(queryText || "").trim();
  if (!clean || state.aiBusy) return;
  const epoch = state.sessionEpoch;
  const mode = state.role === "owner" ? state.aiMode : "customer";
  state.aiMode = mode;
  state.aiMessages.push({ role: "user", reply: clean });
  state.aiBusy = true;
  render();

  const isOwner = state.role === "owner" && Boolean(state.session?.shopId && state.shops[state.session.shopId]);
  const shop = isOwner ? state.shops[state.session.shopId] : null;
  const actor = state.role === "ngo" && state.session
    ? { role: ROLES.NGO_ADMIN, userId: state.session.id }
    : isOwner
      ? { role: ROLES.SELLER, userId: state.session.id, shopId: state.session.shopId }
      : { role: ROLES.CUSTOMER, userId: "guest-customer" };

  const res = await runHybridAssistant({
    mode,
    query: clean,
    actor,
    runner: buildStudioAiRunner(),
    currentShop: shop,
    workerEndpoint: typeof window !== "undefined" ? (window.NEIGHBOUR_AI_ENDPOINT || "") : "",
  });

  if (state.sessionEpoch !== epoch) return; // discard stale response after account switch / sign-out

  state.aiMessages.push({ role: "assistant", shopId: shop?.id || null, ...res });
  if (state.aiMessages.length > 20) state.aiMessages = state.aiMessages.slice(-20);
  state.aiBusy = false;
  render();
  const thread = document.querySelector(".ai-thread");
  if (thread) thread.scrollTop = thread.scrollHeight;
}

function syncDetailsFormToDraft(shop) {
  const form = document.querySelector("#details-form");
  if (!form || !shop) return;
  const titleEl = form.querySelector("#shop-title");
  const storyEl = form.querySelector("#shop-story");
  const pickupEl = form.querySelector("#shop-pickup");
  const feeEl = form.querySelector("#shop-fee");
  const deliveryNoteEl = form.querySelector("#shop-delivery-note");
  if (titleEl && titleEl.value.trim()) {
    const nextTitle = titleEl.value.trim();
    if (nextTitle !== shop.design.title) {
      shop.design.title = nextTitle;
      shop.name = nextTitle;
      shop.slug = uniqueSlug(nextTitle, shop.id);
    }
  }
  if (storyEl) shop.design.story = storyEl.value.trim();
  if (pickupEl && pickupEl.value.trim()) shop.design.pickup = pickupEl.value.trim();
  if (deliveryNoteEl && deliveryNoteEl.value.trim()) shop.design.deliveryNote = deliveryNoteEl.value.trim();
  if (feeEl) {
    const cents = centsFromPrice(feeEl.value);
    if (cents !== null) shop.design.deliveryFeeCents = cents;
  }
}

function onChange(event) {
  const input = event.target;
  const shop = current();
  if (input.dataset && input.dataset.role === "shop-sort") {
    if (state.view === "design") syncDetailsFormToDraft(shop);
    state.shopFocusProductId = "";
    state.shopSort = input.value || "featured";
    state.railCat = 0;
    render();
    return;
  }
  if (input.dataset && input.dataset.role === "cart-select-all") {
    const sid = input.dataset.shopId || "";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop) {
      const cart = getShopCart(shop);
      const byId = new Map((shop.products || []).map((p) => [String(p.productId || p.id), p]));
      for (const it of cart.items) {
        const prod = byId.get(String(it.productId));
        if (prod && prod.qty > 0 && !isSellByExpired(prod.sellBy)) {
          it.selected = Boolean(input.checked);
        }
      }
      savePersistedCarts(state.cartsByShop);
      render();
    }
    return;
  }
  if (input.dataset && input.dataset.role === "cart-select-item") {
    const sid = input.dataset.shopId || "";
    const pid = input.dataset.productId || "";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop && pid) {
      const cart = getShopCart(shop);
      const row = cart.items.find((it) => String(it.productId) === String(pid));
      if (row) {
        row.selected = Boolean(input.checked);
        savePersistedCarts(state.cartsByShop);
        render();
      }
    }
    return;
  }
  if (input.dataset && input.dataset.role === "shop-ai-photo") {
    const sid = input.dataset.shopId || "";
    const file = input.files && input.files[0];
    input.value = "";
    if (sid && file) runShopAiPhotoSearch(sid, file);
    return;
  }
  if (input.dataset && input.dataset.role === "ai-photo-search") {
    runAiPhotoSearch(input);
    return;
  }
  if (input.id === "photo") takePhoto(input, shop);
  if (input.id === "product-photo") takeProductPhoto(input);
  if (input.id === "qr-photo") takeQrPhoto(input, shop);
}

async function runAiPhotoSearch(input) {
  const file = input.files && input.files[0];
  input.value = "";
  if (!file || !file.type.startsWith("image/")) {
    say("Choose an image file for photo search.");
    return;
  }
  if (file.size > 2000000) {
    say("Choose a photo under 2 MB.");
    return;
  }
  const epoch = state.sessionEpoch;
  state.aiMode = "customer";
  state.aiMessages.push({ role: "user", reply: `📷 Photo search: ${file.name}` });
  state.aiBusy = true;
  render();

  const keywords = extractPhotoSearchKeywords(file.name);
  const colorTags = await extractDominantColorTags(file);
  if (epoch !== state.sessionEpoch) return;
  const detectedTags = [...new Set([...keywords, ...colorTags])];
  if (!detectedTags.length) detectedTags.push("handmade");

  const runner = buildStudioAiRunner();
  const baseActor = toContractActor(state.session);
  const customerActor = { role: "customer", userId: baseActor.userId || "guest", shopId: null };
  try {
    const res = runner.visualSearch(customerActor, { detectedTags });
    if (epoch !== state.sessionEpoch) return;
    const cards = (res.matches || []).slice(0, 6);
    state.aiMessages.push({
      role: "assistant",
      reply: cards.length
        ? `Found ${cards.length} matching item${cards.length === 1 ? "" : "s"} from your photo (${detectedTags.join(", ")}).`
        : "No exact match found from your photo in published shops. Try describing the item or color in text.",
      cards,
      toolsUsed: ["visualSearch"],
      source: "local",
    });
  } catch {
    if (epoch !== state.sessionEpoch) return;
    state.aiMessages.push({
      role: "assistant",
      reply: "Photo search couldn't match that image right now. Try typing a keyword like \"ceramic mug\" or \"linen\".",
      cards: [],
      toolsUsed: [],
      source: "local",
    });
  } finally {
    if (epoch === state.sessionEpoch) {
      state.aiBusy = false;
      render();
    }
  }
}

function syncSetupFormToDraft(shop) {
  const form = document.querySelector("#setup-form");
  if (!form || !shop) return;
  const slugInput = form.querySelector("#shop-slug");
  const noteInput = form.querySelector("#pay-note");
  const methodInputs = [...form.querySelectorAll("input[name='pay-method']")];
  if (slugInput && slugInput.value.trim()) shop.slug = uniqueSlug(slugInput.value, shop.id);
  if (noteInput && noteInput.value.trim()) shop.design.payCodeNote = noteInput.value.trim();
  if (methodInputs.length) {
    shop.design.paymentMethods = methodInputs.filter((el) => el.checked).map((el) => el.value);
  }
}

function takeQrPhoto(input, shop) {
  const file = input.files && input.files[0];
  const error = document.querySelector("#qr-photo-error");
  if (!file || !file.type.startsWith("image/")) {
    if (error) error.textContent = "Choose an image file.";
    return;
  }
  if (file.size > 2000000) {
    if (error) error.textContent = "Choose an image under 2 MB.";
    return;
  }
  if (error) error.textContent = "";
  const epoch = state.sessionEpoch;
  const targetShopId = shop.id;
  syncSetupFormToDraft(shop);
  state.uploadingMedia = true;
  fileToDurableImageDataUrl(file, 640).then((dataUrl) => {
    if (epoch !== state.sessionEpoch || !state.shops[targetShopId]) return;
    const targetShop = state.shops[targetShopId];
    targetShop.design.qrPhotoUrl = dataUrl;
    targetShop.hasCustomContent = true;
    targetShop.lastSaved = "QR image updated";
    say("Custom seller QR uploaded.");
    render();
  }).catch(() => {
    if (epoch === state.sessionEpoch && error) error.textContent = "Invalid or unreadable image file.";
  }).finally(() => {
    if (epoch === state.sessionEpoch) state.uploadingMedia = false;
  });
}

function takeProductPhoto(input) {
  const file = input.files && input.files[0];
  const error = document.querySelector("#product-photo-error");
  if (!file || !file.type.startsWith("image/")) {
    if (error) error.textContent = "Choose an image file.";
    return;
  }
  if (file.size > 2000000) {
    if (error) error.textContent = "Choose an image under 2 MB.";
    return;
  }
  if (error) error.textContent = "";
  const epoch = state.sessionEpoch;
  const activeShopId = state.active;
  state.uploadingMedia = true;
  fileToDurableImageDataUrl(file, 720).then((dataUrl) => {
    if (epoch !== state.sessionEpoch || state.active !== activeShopId) return;
    state.pendingProductPhoto = dataUrl;
    render();
  }).catch(() => {
    if (epoch === state.sessionEpoch && error) error.textContent = "Invalid or unreadable image file.";
  }).finally(() => {
    if (epoch === state.sessionEpoch) state.uploadingMedia = false;
  });
}

function takePhoto(input, shop) {
  const file = input.files && input.files[0];
  const error = document.querySelector("#photo-error");
  if (!file || !file.type.startsWith("image/")) {
    if (error) error.textContent = "Choose an image file.";
    return;
  }
  if (file.size > 2000000) {
    if (error) error.textContent = "Choose an image under 2 MB.";
    return;
  }
  if (error) error.textContent = "";
  const epoch = state.sessionEpoch;
  const targetShopId = shop.id;
  syncDetailsFormToDraft(shop);
  state.uploadingMedia = true;
  fileToDurableImageDataUrl(file, 900).then((dataUrl) => {
    if (epoch !== state.sessionEpoch || !state.shops[targetShopId]) return;
    const targetShop = state.shops[targetShopId];
    targetShop.photoUrl = dataUrl;
    targetShop.hasCustomContent = true;
    targetShop.lastSaved = "Draft updated";
    say("Hero photo updated.");
    render();
  }).catch(() => {
    if (epoch === state.sessionEpoch && error) error.textContent = "Invalid or unreadable image file.";
  }).finally(() => {
    if (epoch === state.sessionEpoch) state.uploadingMedia = false;
  });
}

const SKIN_TO_SEED_KEY = Object.freeze({
  muji: "clothing",
  nature: "fruits",
  mono: "mono",
  holiday: "holiday",
  water: "water",
  cartoon: "cartoon",
  pet: "pet",
  sage: "fruits",
  terracotta: "mugs",
  cobalt: "water",
  lavender: "cartoon",
  sand: "clothing",
  rose: "mugs",
  slate: "mono",
  matcha: "fruits",
  amber: "clothing",
  midnight: "mono",
});

function applyDonorSeedToShop(shop, nicheKey) {
  const donor = CATALOG_SEEDS[nicheKey] || CATALOG_SEEDS.clothing;
  shop.niche = nicheKey;
  shop.preset = donor.heroPhoto;
  shop.photoUrl = donor.heroPhoto;
  shop.name = donor.name;
  shop.design.title = donor.title;
  shop.design.story = donor.story;
  shop.design.pickup = donor.pickup;
  shop.design.deliveryFeeCents = donor.deliveryFeeCents;
  shop.design.deliveryNote = donor.deliveryNote;
  shop.products = donor.products.map((p) => ({ ...p }));
}

function applyPresetToShop(preset) {
  const shop = current();
  const donorKey = preset.niche || SKIN_TO_SEED_KEY[preset.skin] || "clothing";
  const donor = CATALOG_SEEDS[donorKey] || CATALOG_SEEDS.clothing;
  const targetSkin = preset.skin || donor.skin || "muji";
  applyThemeSkinOnly(shop, targetSkin);
  if (preset.axis === "product" && !shop.hasCustomContent) {
    applyDonorSeedToShop(shop, donorKey);
  }
  if (preset.axis === "layout") {
    const chosenFrame = normalizeFrameId(preset.variant);
    applyFrameChoice(shop, chosenFrame);
    shop.design.seenFrames = [...new Set([...(shop.design.seenFrames || []), chosenFrame])];
  }
  shop.lastSaved = "Draft saved just now";
}

function onAction(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id || "";
  const key = button.dataset.key || "";

  if (action === "quick-login") {
    const acc = findDemoAccount(id);
    if (acc) {
      const ok = applyAccountSession(acc);
      syncHash();
      say(ok ? `Signed in as ${acc.displayName}.` : (state.loginError || "Unable to sign in."));
      render();
    }
    return;
  }

  if (action === "sign-out") {
    signOutSession();
    return;
  }

  if (action === "go-login") {
    state.view = "login";
    state.previewShop = null;
    syncHash();
    render();
    return;
  }

  if (action === "ai-close") {
    state.aiOpen = false;
    render();
    return;
  }

  if (action === "ai-clear") {
    state.aiMessages = state.aiMessages.slice(0, 1);
    render();
    return;
  }

  if (action === "open-ai-customer") {
    state.aiMode = "customer";
    state.aiOpen = true;
    render();
    const input = document.querySelector("#ai-input");
    if (input) input.focus();
    return;
  }

  if (action === "preview-mood") {
    state.moodSkin = id || "";
    render();
    return;
  }

  if (action === "clear-theme-search") {
    state.themeSearch = "";
    render();
    return;
  }

  if (action === "shop-cat") {
    const inModal = Boolean(button.closest("#inspect-dialog"));
    const inDock = Boolean(button.closest(".rail-dock"));
    if (state.view === "design") syncDetailsFormToDraft(current());
    state.shopFocusProductId = "";
    state.shopCategory = id || "";
    state.railCat = 0;
    say(state.shopCategory ? `Filtered to ${state.shopCategory}.` : "Showing all items.");
    render();
    const scope = inModal ? document.querySelector("#inspect-dialog") : document.querySelector("#main");
    const container = scope && scope.querySelector(inDock ? ".rail-dock" : ".store-browse-cats");
    const nextBtn = container && [...container.querySelectorAll('[data-action="shop-cat"]')].find((el) => (el.dataset.id || "") === state.shopCategory);
    if (nextBtn) nextBtn.focus();
    return;
  }

  if (action === "shop-instock") {
    if (state.view === "design") syncDetailsFormToDraft(current());
    state.shopFocusProductId = "";
    state.shopInStockOnly = !state.shopInStockOnly;
    state.railCat = 0;
    render();
    return;
  }

  if (action === "remove-qr") {
    const shop = current();
    syncSetupFormToDraft(shop);
    shop.design.qrPhotoUrl = "";
    shop.lastSaved = "Custom QR removed";
    persistState();
    say("Custom QR removed.");
    render();
    return;
  }

  if (action === "shop-reset-filter") {
    if (state.view === "design") syncDetailsFormToDraft(current());
    resetShopBrowseFilters();
    render();
    return;
  }

  if (action === "ai-mode") {
    state.aiMode = id === "seller" && state.role === "owner" ? "seller" : "customer";
    render();
    return;
  }

  if (action === "ai-prompt") {
    submitAiQuery(key);
    return;
  }

  if (action === "ai-apply-draft") {
    const msg = state.aiMessages[Number(id)];
    const patch = msg?.draftPatch;
    if (patch && state.role === "owner" && state.session?.shopId && (!msg.shopId || msg.shopId === state.session.shopId)) {
      const shop = state.shops[state.session.shopId];
      if (!shop) return;
      applyThemeSkinOnly(shop, patch.skin);
      applyFrameChoice(shop, patch.frame);
      if (patch.story && (!shop.hasCustomContent || !shop.design.story)) {
        shop.design.story = patch.story;
        shop.hasCustomContent = true;
      }
      shop.lastSaved = "AI draft preview applied";
      state.aiOpen = false;
      state.view = "design";
      syncHash();
      say(`Previewing ${patch.skinLabel} + ${patch.frameLabel} in Draft. Live shop unchanged until Publish.`);
      render();
    }
    return;
  }

  if (action === "filter-orders") {
    state.orderFilter = id || "all";
    render();
    return;
  }

  if (action === "confirm-order") {
    const shop = current();
    const list = shop.pendingOrders || [];
    const idx = list.findIndex((o) => o.id === id && (o.status === "receipt_uploaded" || o.status === ORDER_STATUSES.UNPAID));
    if (idx !== -1) {
      const [ord] = list.splice(idx, 1);
      const total = orderTotalCents(ord);
      const canonical = (shop.orders || []).find((o) => (ord.orderId && o.orderId === ord.orderId) || o.id === ord.id);
      if (canonical) canonical.status = ORDER_STATUSES.SELLER_CONFIRMED;
      shop.sales.unshift({
        ref: ord.ref,
        product: ord.product,
        qty: ord.qty,
        cents: ord.cents,
        ...(Number.isInteger(ord.totalCents) ? { totalCents: ord.totalCents } : {}),
        method: ord.method,
        status: "seller_confirmed",
      });
      shop.lastSaved = `Confirmed ${ord.ref}`;
      say(`Confirmed payment for ${ord.ref} (${formatHkd(total)}). Added to confirmed sales.`);
      render();
    }
    return;
  }

  if (action === "cancel-unpaid-order") {
    const shop = current();
    const list = shop.pendingOrders || [];
    const idx = list.findIndex((o) => o.id === id && o.status === ORDER_STATUSES.UNPAID);
    if (idx !== -1) {
      const [ord] = list.splice(idx, 1);
      const canonical = (shop.orders || []).find((o) => (ord.orderId && o.orderId === ord.orderId) || o.id === ord.id);
      if (canonical) canonical.status = ORDER_STATUSES.CANCELLED;
      const targetShop = shop.published || shop;
      for (const item of ord.items || []) {
        releaseStockOnShop(targetShop, item.productId, item.qty);
        if (shop !== targetShop && Array.isArray(shop.products)) {
          const draftProd = shop.products.find((p) => String(p.productId || p.id) === String(item.productId));
          const pubProd = (targetShop.products || []).find((p) => String(p.productId || p.id) === String(item.productId));
          if (draftProd && pubProd) draftProd.qty = pubProd.qty;
        }
      }
      if (shop.published) syncPublishedShopSnapshot(shop);
      shop.lastSaved = `Cancelled ${ord.ref} & released stock`;
      say(`Cancelled unpaid order ${ord.ref} and restored reserved stock.`);
      render();
    }
    return;
  }

  if (action === "dispute-order") {
    const shop = current();
    const ord = (shop.pendingOrders || []).find((o) => o.id === id);
    if (ord && ord.status === "receipt_uploaded") {
      ord.status = "disputed";
      const canonical = (shop.orders || []).find((o) => (ord.orderId && o.orderId === ord.orderId) || o.id === ord.id);
      if (canonical) canonical.status = ORDER_STATUSES.DISPUTED;
      say(`Flagged ${ord.ref} as disputed. Excluded from confirmed sales.`);
      render();
    }
    return;
  }

  if (action === "copy-shop-url") {
    const shop = current();
    const url = publicShopUrl(shop.slug);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    state.copiedUrl = true;
    say(`Copied live customer link: ${url}`);
    render();
    setTimeout(() => {
      state.copiedUrl = false;
      render();
    }, 1800);
    return;
  }

  if (action === "filter-products") {
    state.productFilter = id || "all";
    render();
    return;
  }

  if (action === "step-stock") {
    const shop = current();
    const product = shop.products.find((p) => p.id === id);
    const delta = Number(key);
    if (product && Number.isInteger(delta)) {
      const next = Math.max(0, Math.min(9999, (product.qty || 0) + delta));
      const result = setProductStock(catalogActor(), shop, product.id, next);
      if (result.ok) {
        shop.hasCustomContent = true;
        shop.lastSaved = "Stock updated";
        say(`${product.name} stock set to ${next}.`);
        render();
      }
    }
    return;
  }

  if (action === "edit-product") {
    state.editingProductId = id || "";
    state.pendingProductPhoto = "";
    render();
    return;
  }

  if (action === "cancel-edit-product") {
    state.editingProductId = "";
    state.pendingProductPhoto = "";
    render();
    return;
  }

  if (action === "ask-delete-sku") {
    state.confirmDeleteSku = id;
    render();
    return;
  }

  if (action === "cancel-delete-sku") {
    state.confirmDeleteSku = "";
    render();
    return;
  }

  if (action === "confirm-delete-sku") {
    const shop = current();
    const result = deleteProduct(catalogActor(), shop, id);
    state.confirmDeleteSku = "";
    if (state.editingProductId === id) state.editingProductId = "";
    if (result.ok) {
      shop.hasCustomContent = true;
      shop.lastSaved = "Product removed";
      say("Product removed from draft catalog.");
    }
    render();
    return;
  }

  if (action === "toggle-promo") {
    const shop = current();
    const promo = (shop.sellerPromos || []).find((row) => row.promoId === id);
    if (promo) {
      setSellerPromoActive(catalogActor(), shop, id, !promo.active);
      shop.hasCustomContent = true;
      shop.lastSaved = "Promotion updated";
      render();
    }
    return;
  }

  if (action === "ask-delete-promo") {
    state.confirmDeletePromo = id;
    render();
    return;
  }

  if (action === "cancel-delete-promo") {
    state.confirmDeletePromo = "";
    render();
    return;
  }

  if (action === "confirm-delete-promo") {
    const shop = current();
    deleteSellerPromo(catalogActor(), shop, id);
    state.confirmDeletePromo = "";
    shop.hasCustomContent = true;
    shop.lastSaved = "Promotion removed";
    render();
    return;
  }

  if (action === "filter-axis") {
    const hub = document.querySelector(".direction-hub");
    runScoped(hub, () => {
      state.directionAxis = id;
      render();
    });
    return;
  }

  if (action === "switch-tryout") {
    const tryout = document.querySelector(".live-tryout-section");
    runScoped(tryout, () => {
      state.showcaseNiche = id;
      state.moodSkin = "";
      resetShopBrowseFilters();
      resetStoreCat();
      render();
    });
    return;
  }

  if (action === "use-skin") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    applyThemeSkinOnly(shop, id);
    shop.lastSaved = "Draft saved";
    say(`Theme changed to ${id}. Your frame and shop story stayed the same.`);
    render();
    return;
  }

  if (action === "use-frame") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    applyFrameChoice(shop, id);
    shop.design.seenFrames = [...new Set([...(shop.design.seenFrames || []), id])];
    resetStoreCat();
    shop.lastSaved = "Draft saved";
    say(`Frame changed to ${id}.`);
    render();
    return;
  }

  if (action === "shuffle-frame") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    const { frame, seenFrames } = nextShuffleFrame(shop.design.frame || shop.design.variant, shop.design.seenFrames || []);
    applyFrameChoice(shop, frame);
    shop.design.seenFrames = seenFrames;
    shop.lastSaved = "Draft saved";
    const recipe = FRAME_RECIPES.find((f) => f.id === frame);
    say(`Previewing ${recipe ? recipe.label : frame}. Live shop unchanged until Publish.`);
    render();
    const btn = document.querySelector("#btn-shuffle-frame");
    if (btn) btn.focus();
    return;
  }

  if (action === "undo-frame") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    if (undoFrameChoice(shop)) {
      shop.lastSaved = "Draft saved";
      say("Restored previous page frame.");
      render();
    }
    return;
  }

  if (action === "load-matching-photos") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    const activeSkin = shop.design.skin || shop.skin || "muji";
    const seedKey = SKIN_TO_SEED_KEY[activeSkin] || "clothing";
    const donor = CATALOG_SEEDS[seedKey] || CATALOG_SEEDS.clothing;
    shop.preset = donor.heroPhoto;
    shop.photoUrl = donor.heroPhoto;
    shop.products = shop.products.map((p, i) => ({
      ...p,
      photo: donor.products[i % donor.products.length].photo,
    }));
    shop.lastSaved = "Draft saved";
    say(`Loaded matching starter photos for the ${activeSkin} color theme.`);
    render();
    return;
  }

  if (action === "clear-cover") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    shop.photoUrl = "__none__";
    shop.hasCustomContent = true;
    shop.lastSaved = "Draft saved";
    render();
    return;
  }

  if (action === "restore-cover") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    shop.photoUrl = "";
    shop.lastSaved = "Draft saved";
    render();
    return;
  }

  if (action === "load-niche" && CATALOG_SEEDS[id]) {
    const shop = current();
    const donor = CATALOG_SEEDS[id];
    shop.niche = id;
    shop.skin = donor.skin || "muji";
    shop.preset = donor.heroPhoto;
    shop.design.skin = donor.skin || "muji";
    shop.design.title = donor.title;
    shop.design.story = donor.story;
    shop.products = donor.products.map((p) => ({ ...p }));
    ensureShopCatalog(shop);
    shop.lastSaved = "Loaded theme kit";
    render();
    return;
  }

  if (action === "use-variant" && ["rail", "split", "editorial", "catalog"].includes(id)) {
    const shop = current();
    shop.design.variant = id;
    shop.design.theme = id === "rail" || id === "editorial" ? "field" : "bloom";
    shop.lastSaved = "Draft saved";
    render();
    return;
  }

  if (action === "rail-step") {
    const stage = button.closest(".rail-stage");
    const track = stage && stage.querySelector(".rail-track");
    if (track) {
      const dir = Number(button.dataset.dir || "1");
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
        || document.documentElement.classList.contains("a11y-reduced-motion");
      track.scrollBy({ left: dir * 280, behavior: reduced ? "auto" : "smooth" });
    }
    return;
  }

  if (action === "rail-cat" || action === "store-cat") {
    state.storeCat = button.dataset.cat || "";
    state.shopCategory = state.storeCat;
    state.railCat = Number(button.dataset.idx || "0");
    render();
    return;
  }
  if (action === "tpl-tab" && BUILTIN_PAGES.includes(id)) {
    const host = button.closest(".tpl") || document.querySelector("#main");
    runScoped(host, () => {
      state.tplTab = id;
      render();
    });
    return;
  }

  if (action === "inspect-preset") {
    const preset = PRESET_GALLERY.find((p) => p.key === key);
    if (preset) {
      state.inspectKey = preset.key;
      state.inspectOverride = null;
      state.tplTab = "storefront";
      resetShopBrowseFilters();
      resetStoreCat();
      syncDialog();
      wireRails(document.querySelector("#inspect-dialog"));
    }
    return;
  }

  if (action === "inspect-brief-advice") {
    const advice = state.briefAdvice;
    if (advice && advice.presetKey) {
      state.inspectKey = advice.presetKey;
      state.inspectOverride = {
        skin: advice.skin,
        frame: advice.frame,
        skinLabel: advice.skinLabel,
      };
      state.tplTab = "storefront";
      resetShopBrowseFilters();
      resetStoreCat();
      syncDialog();
      wireRails(document.querySelector("#inspect-dialog"));
    }
    return;
  }

  if (action === "close-inspect") {
    closeInspect();
    return;
  }

  if (action === "fill-prompt") {
    const preset = PRESET_GALLERY.find((p) => p.key === key);
    if (preset) {
      state.brief = preset.prompt;
      state.suggestionKey = preset.key;
      closeInspect();
      render();
    }
    return;
  }

  if (action === "sample-brief") {
    if (key === "handmade-craft") {
      state.brief = "I sell handmade mud stoneware mugs, carved peachwood lucky amulets, pressed botanical earrings, and hammered stacking rings — warm terracotta vibe with a story sidebar.";
      state.briefAdvice = buildBriefAdvice(state.brief);
      state.suggestionKey = state.briefAdvice.presetKey;
      render();
      return;
    }
    const preset = PRESET_GALLERY.find((p) => p.key === key);
    if (preset) {
      state.brief = preset.prompt;
      state.suggestionKey = preset.key;
      state.briefAdvice = buildBriefAdvice(preset.prompt);
      render();
    }
    return;
  }

  if (action === "apply-brief-advice") {
    const advice = state.briefAdvice;
    if (advice && state.role === "owner") {
      const shop = current();
      // Preserve existing shop name, products, and stock — only update theme skin, layout frame, and story if empty
      applyThemeSkinOnly(shop, advice.skin);
      applyFrameChoice(shop, advice.frame);
      if (advice.draftStory && (!shop.hasCustomContent || !shop.design.story)) {
        shop.design.story = advice.draftStory;
      }
      shop.lastSaved = "AI theme match applied to draft";
      state.view = "design";
      syncHash();
      say(`Applied ${advice.skinLabel} + ${advice.frameLabel} to your draft without touching your products.`);
      render();
    }
    return;
  }

  if (action === "open-ai-from-brief") {
    state.aiMode = state.role === "owner" ? "seller" : "customer";
    state.aiOpen = true;
    render();
    if (state.brief.trim()) {
      submitAiQuery(state.brief.trim());
    }
    return;
  }

  if (action === "copy-customer-link") {
    const slug = button.dataset.slug || current().slug;
    const url = publicShopUrl(slug);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(url).then(() => {
        state.copiedUrl = true;
        say(`Copied customer link: ${url}`);
        render();
        setTimeout(() => {
          state.copiedUrl = false;
          render();
        }, 1800);
      }).catch(() => {
        say(`Customer link: ${url}`);
      });
    } else {
      say(`Customer link: ${url}`);
    }
    return;
  }

  if (action === "use-preset") {
    const preset = PRESET_GALLERY.find((p) => p.key === key);
    if (preset) {
      const override = state.inspectOverride;
      applyPresetToShop(preset);
      if (override) {
        const shop = current();
        if (override.skin) applyThemeSkinOnly(shop, override.skin);
        if (override.frame) applyFrameChoice(shop, override.frame);
      }
      closeInspect();
      state.view = "design";
      syncHash();
      render();
    }
    return;
  }

  if (action === "preview-subpage") {
    const preset = PRESET_GALLERY.find((p) => p.key === key);
    if (preset) {
      const override = state.inspectOverride;
      closeInspect();
      resetShopBrowseFilters();
      state.previewShop = sampleShopForPreset(preset);
      if (override) {
        if (override.skin) applyThemeSkinOnly(state.previewShop, override.skin);
        if (override.frame) applyFrameChoice(state.previewShop, override.frame);
      }
      state.liveSlug = state.previewShop.slug;
      state.view = "live-shop";
      render();
    }
    return;
  }

  if (action === "use-theme" && THEMES.has(id)) {
    const shop = current();
    shop.design.theme = id;
    shop.design.variant = id === "bloom" ? "savor" : "rail";
    shop.lastSaved = "Draft saved";
    closeInspect();
    state.view = "design";
    render();
    return;
  }

  if (action === "save-draft") {
    const shop = current();
    syncDetailsFormToDraft(shop);
    shop.hasCustomContent = true;
    shop.lastSaved = `Draft saved at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    say(`Draft saved for ${shop.name}. Live shop unchanged until Publish.`);
    render();
    return;
  }

  if (action === "publish-shop") {
    if (state.uploadingMedia) {
      say("Finishing image upload — click Publish again in a moment.");
      return;
    }
    const shop = current();
    syncSetupFormToDraft(shop);
    const readiness = evaluatePublishReadiness(shop);
    if (!readiness.ready) {
      state.publishError = `Cannot publish yet: ${readiness.missing.map((m) => m.label).join("; ")}.`;
      say(state.publishError);
      render();
      return;
    }
    state.publishError = "";
    shop.status = "published";
    shop.lastSaved = "Published live";
    shop.published = snapshotPublished(shop);
    sharedStore.publishShop({ ...shop.published, shopId: shop.id, slug: shop.slug });
    if (!persistState()) {
      say(state.storageWarning);
      render();
      return;
    }
    state.previewShop = null;
    resetShopBrowseFilters();
    state.liveSlug = shop.slug;
    state.view = "live-shop";
    syncHash();
    say(`Published at ${publicShopUrl(shop.slug)}`);
    render();
    return;
  }

  if (action === "ai-view-product") {
    const slug = button.dataset.slug || "";
    const shopId = button.dataset.shopId || "";
    const productId = button.dataset.productId || "";
    const productName = button.dataset.productName || "";
    state.previewShop = null;
    state.aiOpen = false;
    state.tplTab = "storefront";
    resetShopBrowseFilters();
    state.liveSlug = slug;
    state.view = "live-shop";
    if (productId) state.shopFocusProductId = productId;
    else if (productName) state.shopQuery = productName;
    syncHash();
    render();
    if (typeof window !== "undefined" && typeof window.openProductDetail === "function" && shopId && productId) {
      window.openProductDetail(shopId, productId);
    }
    return;
  }

  if (action === "demo-switch-customer-shop") {
    const slug = normalizeRawSlug(button.dataset.slug || "clothysell") || "clothysell";
    const demoMenu = document.querySelector("#demo-switcher");
    if (demoMenu) demoMenu.open = false;
    const prodDlg = document.querySelector("#product-dialog");
    if (prodDlg && prodDlg.open) prodDlg.close();
    closeInspect();
    stopReadAloud();
    state.aiOpen = false;
    state.previewShop = null;
    // Stay signed-in customer if already signed in as customer; otherwise switch to Guest customer
    if (state.session && toContractActor(state.session).role !== ROLES.CUSTOMER) {
      state.session = null;
      state.role = "guest";
      resetSessionTransientState();
    }
    state.aiMode = "customer";
    state.tplTab = "storefront";
    resetShopBrowseFilters();
    resetStoreCat();
    state.liveSlug = slug;
    state.view = "live-shop";
    syncHash();
    say(`Viewing /${slug} as Customer.`);
    render();
    return;
  }

  if (action === "demo-switch-owner-shop") {
    const shopId = button.dataset.shopId || "";
    const demoMenu = document.querySelector("#demo-switcher");
    if (demoMenu) demoMenu.open = false;
    const prodDlg = document.querySelector("#product-dialog");
    if (prodDlg && prodDlg.open) prodDlg.close();
    closeInspect();
    stopReadAloud();
    const shop = state.shops[shopId];
    if (!shop) {
      say("That store is no longer available.");
      render();
      return;
    }
    const existingAcc = findDemoAccount(shop.ownerEmail || "");
    const ownerAccount = existingAcc || {
      id: `acc-owner-${shop.id}`,
      email: shop.ownerEmail || `owner@${shop.slug}.hk`,
      role: "owner",
      shopId: shop.id,
      displayName: `${shop.name} Owner`,
      badge: "Shop Owner",
    };
    applyAccountSession(ownerAccount, { keepView: false });
    state.active = shop.id;
    state.aiOpen = false;
    state.previewShop = null;
    state.tplTab = "storefront";
    state.view = defaultOwnerLandingView(shop);
    syncHash();
    say(
      state.view === "live-shop"
        ? `Opened your live site for ${shop.name}. Use Customize, Products, or Payment & Publish above to edit.`
        : state.view === "design"
          ? `Opened your draft site editor for ${shop.name}. Customize and click Publish when ready.`
          : `Welcome! Set up your new store (${shop.name}) to start building.`,
    );
    render();
    return;
  }

  if (action === "approve-store-request") {
    const req = (state.storeRequests || []).find((r) => r.id === id && r.status === "pending");
    if (!req) return;
    req.status = "approved";
    const newId = `shop-${req.slug}`;
    if (!state.shops[newId]) {
      const seedShop = shopSeedFromNiche(newId, req.niche || "clothing", "bloom", "split-left", "published");
      seedShop.name = req.name;
      seedShop.slug = req.slug;
      seedShop.onboarded = true;
      seedShop.ownerEmail = req.applicantEmail;
      seedShop.design.title = req.name;
      seedShop.design.story = req.note;
      seedShop.design.qrPhotoUrl = demoSellerQrDataUrl(`${req.name} PayMe / FPS`);
      seedShop.published = snapshotPublished(seedShop);
      state.shops[newId] = seedShop;
      sharedStore.publishShop({ ...seedShop.published, shopId: seedShop.id, slug: seedShop.slug });
    }
    say(`Approved ${req.name} (/${req.slug}). Now available in both Customer View and Shop Owner View!`);
    render();
    return;
  }

  if (action === "reject-store-request") {
    const req = (state.storeRequests || []).find((r) => r.id === id && r.status === "pending");
    if (!req) return;
    req.status = "rejected";
    say(`Rejected store request for ${req.name}.`);
    render();
    return;
  }

  if (action === "demo-switch") {
    const mode = button.dataset.demoMode || "guest";
    const demoMenu = document.querySelector("#demo-switcher");
    if (demoMenu) demoMenu.open = false;
    const prodDlg = document.querySelector("#product-dialog");
    if (prodDlg && prodDlg.open) prodDlg.close();
    closeInspect();
    stopReadAloud();
    state.aiOpen = false;
    state.aiMessages = [];
    state.previewShop = null;
    const staySlug = state.liveSlug || current()?.published?.slug || "clothysell";

    if (mode === "guest") {
      state.session = null;
      state.role = "guest";
      resetSessionTransientState();
      state.aiMode = "customer";
      state.tplTab = "storefront";
      state.liveSlug = staySlug;
      state.view = "live-shop";
      syncHash();
      say("Switched to external Customer (Guest) view.");
      render();
      return;
    }
    if (mode === "customer") {
      const acc = findDemoAccount("buyer@neighbour.hk");
      if (acc) applyAccountSession(acc, { keepView: true });
      state.aiMode = "customer";
      state.tplTab = "storefront";
      state.liveSlug = staySlug;
      state.view = "live-shop";
      syncHash();
      say("Switched to signed-in Customer view (Alex Wong).");
      render();
      return;
    }
    if (mode === "owner-clothy" || mode === "owner-mud") {
      const email = mode === "owner-mud" ? "owner-mud@mudandcharm.hk" : "owner1@clothyoak.hk";
      const acc = findDemoAccount(email);
      if (acc) {
        const ok = applyAccountSession(acc, { keepView: false });
        if (!ok) {
          say(state.loginError || "This shop was removed by 2003 NGO.");
          state.view = "live-shop";
          syncHash();
          render();
          return;
        }
        const owned = state.shops[acc.shopId];
        state.tplTab = "storefront";
        state.liveSlug = owned?.published?.slug || owned?.slug || staySlug;
        state.view = "live-shop";
        syncHash();
        say(`Switched to Shop Owner view for ${owned?.name || "shop"}. Click "Customize this shop →" to edit theme, layout, or products.`);
        render();
      }
      return;
    }
    if (mode === "ngo") {
      const acc = findDemoAccount("admin@2003ngo.hk");
      if (acc) {
        applyAccountSession(acc, { keepView: false });
        state.aiMode = "customer";
        syncHash();
        say("Switched to 2003 NGO Admin console (private seller orders/sales blocked).");
        render();
      }
      return;
    }
  }

  if (action === "switch-live") {
    const demoMenu = document.querySelector("#demo-switcher");
    if (demoMenu) demoMenu.open = false;
    state.previewShop = null;
    state.aiOpen = false;
    state.tplTab = "storefront";
    resetShopBrowseFilters();
    state.liveSlug = button.dataset.slug || current().published?.slug || "";
    resetStoreCat();
    state.view = "live-shop";
    syncHash();
    render();
    return;
  }

  if (action === "ask-remove") {
    state.confirmRemove = id;
    render();
    return;
  }
  if (action === "cancel-remove") {
    state.confirmRemove = "";
    render();
    return;
  }
  if (action === "drop-shop") {
    if (Object.keys(state.shops).length < 2) return;
    delete state.shops[id];
    sharedStore.removePublished(id);
    if (!state.shops[state.active]) state.active = Object.keys(state.shops)[0];
    state.confirmRemove = "";
    render();
    return;
  }

  if (action === "close-shop-ai") {
    const sid = button.dataset.shopId || "";
    if (sid) getShopAiState(sid).open = false;
    render();
    return;
  }

  if (action === "reset-shop-ai") {
    const sid = button.dataset.shopId || "";
    if (sid) {
      const aiState = getShopAiState(sid);
      aiState.history = [];
      aiState.lastTopicQuery = "";
      aiState.query = "";
      aiState.open = true;
      render();
      const input = document.querySelector(`[data-role="shop-ai-input"][data-shop-id="${sid}"]`);
      if (input) input.focus();
    }
    return;
  }

  if (action === "shop-ai-prompt") {
    const sid = button.dataset.shopId || "";
    const prompt = button.dataset.prompt || "";
    if (sid && prompt) runShopAiQuery(sid, prompt);
    return;
  }

  if (action === "open-product-detail") {
    const shopId = button.dataset.shopId || current()?.id || "";
    const productId = button.dataset.productId || "";
    if (typeof window !== "undefined" && typeof window.openProductDetail === "function" && productId) {
      window.openProductDetail(shopId, productId);
    }
    return;
  }

  if (action === "close-product-detail") {
    const dlg = document.querySelector("#product-dialog");
    if (dlg && dlg.open) dlg.close();
    return;
  }

  if (action === "product-qty-inc" || action === "product-qty-dec") {
    const shopId = button.dataset.shopId || state.productDetailShopId || "";
    const productId = button.dataset.productId || state.productDetailProductId || "";
    const shop = resolveShopByIdOrSlug(shopId);
    const product = findShopProduct(shop, productId);
    const stock = productCartStock(product);
    const current = cartQtyInt(state.productDetailQty, 1);
    if (action === "product-qty-inc") state.productDetailQty = Math.min(stock || 1, current + 1);
    else state.productDetailQty = Math.max(1, current - 1);
    if (shopId && productId) openDefaultProductDetail(shopId, productId);
    return;
  }

  if (action === "quick-add-bag") {
    const shopId = button.dataset.shopId || "";
    const productId = button.dataset.productId || "";
    const addQty = cartQtyInt(button.dataset.qty, 1);
    const dlg = document.querySelector("#product-dialog");
    if (dlg && dlg.open) dlg.close();
    const shop = resolveShopByIdOrSlug(shopId);
    if (shop && productId) {
      const res = addToShopCart(shop, productId, addQty > 0 ? addQty : 1);
      if (res.ok) {
        say(`Added ${res.productName} to Shopping Cart (${res.totalCount}).`);
        if (typeof externalAddToCartHandler === "function") {
          externalAddToCartHandler(shopId, productId, addQty > 0 ? addQty : 1);
        }
      } else {
        say(res.error || "Could not add item.");
      }
      render();
      return;
    }
    return;
  }

  if (action === "open-cart-from-detail") {
    const dlg = document.querySelector("#product-dialog");
    if (dlg && dlg.open) dlg.close();
    state.tplTab = "payment";
    render();
    return;
  }

  if (action === "cart-fulfilment") {
    const sid = button.dataset.shopId || "";
    const mode = button.dataset.mode === "delivery" ? "delivery" : "pickup";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop) {
      const cart = getShopCart(shop);
      cart.fulfilment = mode;
      savePersistedCarts(state.cartsByShop);
      render();
    }
    return;
  }

  if (action === "cart-qty-inc" || action === "cart-qty-dec" || action === "cart-remove") {
    const sid = button.dataset.shopId || "";
    const pid = button.dataset.productId || "";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop && pid) {
      const cart = getShopCart(shop);
      const row = cart.items.find((it) => String(it.productId) === String(pid));
      if (action === "cart-remove") {
        setShopCartQty(shop, pid, 0);
        say("Removed item from Shopping Cart.");
      } else if (row) {
        const delta = action === "cart-qty-inc" ? 1 : -1;
        const res = setShopCartQty(shop, pid, row.qty + delta);
        if (res && res.ok === false) say(res.error || "Could not update quantity.");
      }
      render();
    }
    return;
  }

  if (action === "cart-step") {
    const sid = button.dataset.shopId || "";
    const step = button.dataset.step === "pay" ? "pay" : "cart";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop) {
      const cart = getShopCart(shop);
      if (step === "pay" && cart.fulfilment === "delivery" && !String(cart.deliveryAddress || "").trim()) {
        say("Please enter your delivery address before continuing to checkout.");
        const addrEl = document.querySelector(`[data-role="cart-delivery-address"][data-shop-id="${sid}"]`);
        if (addrEl) addrEl.focus();
        return;
      }
      cart.checkoutStep = step;
      savePersistedCarts(state.cartsByShop);
      render();
    }
    return;
  }

  if (action === "cart-pay-method") {
    const sid = button.dataset.shopId || "";
    const method = button.dataset.method || "";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop && method) {
      const cart = getShopCart(shop);
      cart.payMethod = method;
      savePersistedCarts(state.cartsByShop);
      render();
    }
    return;
  }

  if (action === "cart-place-order") {
    const sid = button.dataset.shopId || "";
    const shop = resolveShopByIdOrSlug(sid);
    if (shop) {
      let res;
      try {
        res = placeShopCartOrder(shop);
      } catch {
        res = { ok: false, error: "Could not place this order. Please try again." };
      }
      if (res.ok) {
        say(`Order ${res.order.ref} placed! Direct payment via ${res.order.method}.`);
      } else {
        say(res.error || "Could not place order.");
      }
      render();
    }
    return;
  }

  if (action === "open-account") {
    state.confirmDeleteAccount = false;
    state.view = "account";
    syncHash();
    render();
    return;
  }

  if (action === "ask-delete-account") {
    state.confirmDeleteAccount = true;
    render();
    return;
  }

  if (action === "cancel-delete-account") {
    state.confirmDeleteAccount = false;
    render();
    return;
  }

  if (action === "confirm-delete-account") {
    const actor = toContractActor(state.session);
    try {
      const res = deleteCustomerAccount(actor, actor.userId, {
        profiles: customerProfiles,
        orders: collectAllOrdersForTracking(),
      });
      persistCustomerProfiles();
      state.confirmDeleteAccount = false;
      state.session = null;
      state.view = "live-shop";
      if (!state.liveSlug) state.liveSlug = "clothysell";
      syncHash();
      say(`Account deleted (${res.anonymizedOrders} order record${res.anonymizedOrders === 1 ? "" : "s"} anonymized).`);
      render();
    } catch (err) {
      say(err?.message || "Unable to delete account.");
    }
    return;
  }
  if (action === "open-shop" && state.shops[id]) {
    state.active = id;
    state.role = "owner";
    state.view = "design";
    resetShopBrowseFilters();
    syncHash();
    render();
  }
}

function matchPresetFromText(raw) {
  const v = String(raw || "").toLowerCase();
  // 1. Product & category keywords ALWAYS take priority over color words
  //    (so "hiking product in grey color" matches Outdoor & Hiking + Grey color, not Noir Form!)
  if (/\b(pet|pets|cat|cats|dog|dogs|animal|paw|paws|puppy|kitten|leash)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-pet");
  if (/\b(cartoon|anime|sticker|stickers|toy|toys|plush|cute|pop|comic|illustration)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-cartoon");
  if (/\b(fish|seafood|prawn|oyster|sashimi|surf|dive|swim|coastal|beach|water sport|water-sport)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-water");
  if (/\b(christmas|xmas|holiday|festival|festive|gift|hamper|new year|winter)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-holiday");
  if (/\b(nature|outdoor|hike|hiking|camp|camping|trail|veggie|vegetable|fruit|fruits|farm|organic|harvest|cherry|orange)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-nature");
  if (/\b(muji|furniture|coffee|mug|mugs|ceramic|pottery|cloth|clothing|linen|handmade|craft)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-muji");
  if (/\b(streetwear|tech|architectural|gadget)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-mono");
  // 2. Layout keywords
  if (/\b(bento|grid|split)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "layout-bento");
  if (/\b(rail|horizontal|runway|lookbook)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "layout-showroom");
  // 3. Pure color/mood fallback when no product category was mentioned
  if (/\b(water|ocean|sea)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-water");
  if (/\b(black|white|grey|gray|mono|monochrome|cool|minimalist|dark)\b/.test(v)) return PRESET_GALLERY.find((p) => p.key === "style-mono");
  const fallbackTheme = suggestTheme(v);
  if (fallbackTheme === "bloom") return PRESET_GALLERY.find((p) => p.key === "style-nature");
  if (fallbackTheme === "field") return PRESET_GALLERY.find((p) => p.key === "style-muji");
  return PRESET_GALLERY[0];
}

function buildBriefAdvice(rawText) {
  const text = String(rawText || "").trim();
  const preset = matchPresetFromText(text) || PRESET_GALLERY[0];
  const sellerIntent = parseSellerIntent(text);
  const tagIntent = parseCustomerIntent(text);
  const isHandmadeCraft = /\b(mud|clay|amulet|charm|earring|earrings|ring|rings|jewelry|jewellery|shibori|candle)\b/i.test(text);

  const skinId = sellerIntent.skin || (isHandmadeCraft ? "terracotta" : preset.skin || "muji");
  const frameId = normalizeFrameId(sellerIntent.frame || (isHandmadeCraft ? "story-sidebar" : preset.variant || "split-left"));
  const skinMeta = THEME_SKINS_META.find((s) => s.id === skinId) || THEME_SKINS_META[0];
  const frameMeta = FRAME_RECIPES.find((f) => f.id === frameId) || FRAME_RECIPES[0];

  const tags = tagIntent.tags.length
    ? tagIntent.tags.slice(0, 6)
    : isHandmadeCraft
      ? ["handmade", "clay", "amulet", "earrings", "rings", "small-batch"]
      : [];

  const hasCustomSkin = Boolean(sellerIntent.skin && sellerIntent.skin !== preset.skin);
  const reason = isHandmadeCraft
    ? `Detected handmade craft items (${tags.join(", ")}). Paired ${skinMeta.label} warmth with ${frameMeta.label} so your maker story sits right beside your craft catalog.`
    : hasCustomSkin
      ? `Combined ${preset.name} with your requested ${skinMeta.label} color theme and ${frameMeta.label} layout.`
      : `Matched ${skinMeta.label} palette with ${frameMeta.label} based on your description (${preset.tagline}).`;

  const draftStory = isHandmadeCraft
    ? "Small-batch neighbourhood craft bench making handmade mud pottery, carved amulets, botanical earrings, and hammered rings with free local pickup and direct QR checkout."
    : "";

  return {
    presetKey: isHandmadeCraft ? "" : preset.key,
    presetName: isHandmadeCraft ? "Handmade Craft & Terracotta Studio" : preset.name,
    niche: isHandmadeCraft ? "handmade" : preset.niche,
    coverPhoto: isHandmadeCraft ? "./photos/craft-handmade-amulet.jpg" : preset.coverPhoto,
    skin: skinMeta.id,
    skinLabel: skinMeta.label,
    skinAccent: skinMeta.accent,
    frame: frameMeta.id,
    frameLabel: frameMeta.label,
    reason,
    draftStory,
    tags,
  };
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;

  if (form.dataset && form.dataset.role === "shop-ai-form") {
    event.preventDefault();
    const sid = form.dataset.shopId || "";
    const input = form.querySelector('[data-role="shop-ai-input"]');
    const q = (input?.value || "").trim();
    if (sid && q) runShopAiQuery(sid, q);
    return;
  }

  if (form.id === "account-profile-form") {
    event.preventDefault();
    const actor = toContractActor(state.session);
    if (!state.session || actor.role !== ROLES.CUSTOMER) return;
    const fd = new FormData(form);
    const displayName = String(fd.get("displayName") || "").trim().slice(0, 60);
    const email = String(fd.get("email") || "").trim().slice(0, 120);
    const phone = String(fd.get("phone") || "").trim().slice(0, 30);
    customerProfiles.set(actor.userId, { displayName, email, phone });
    persistCustomerProfiles();
    if (displayName) state.session.displayName = displayName;
    say("Customer profile saved.");
    render();
    return;
  }

  if (form.id === "login-form") {
    event.preventDefault();
    const email = (form.querySelector("#login-email")?.value || "").trim();
    const acc = findDemoAccount(email);
    if (!acc) {
      state.loginError = "Account not found. Try admin@2003ngo.hk, owner1@clothyoak.hk, or owner2@newmaker.hk.";
      render();
      return;
    }
    const ok = applyAccountSession(acc);
    syncHash();
    say(ok ? `Signed in as ${acc.displayName}.` : (state.loginError || "Unable to sign in."));
    render();
    return;
  }
  if (form.id === "onboarding-form") {
    event.preventDefault();
    const shop = current();
    const name = (form.querySelector("#onboard-name")?.value || "").trim();
    const story = (form.querySelector("#onboard-story")?.value || "").trim();
    mark("onboard-name", name ? "" : "Please enter your shop name.");
    if (!name) {
      form.querySelector("#onboard-name")?.focus();
      return;
    }
    shop.name = name;
    shop.design.title = name;
    shop.slug = uniqueSlug(name, shop.id);
    if (story) shop.design.story = story;
    shop.onboarded = true;
    shop.hasCustomContent = true;
    shop.lastSaved = "Shop created";
    state.onboardDraftName = "";
    state.view = "home";
    say(`Created ${name} at mainsite.com/${shop.slug}.`);
    render();
    return;
  }
  if (form.id === "ai-form") {
    event.preventDefault();
    const input = form.querySelector("#ai-input");
    const text = input ? input.value.trim() : "";
    if (input) input.value = "";
    submitAiQuery(text);
    return;
  }
  if (form.id === "brief-form") {
    event.preventDefault();
    const text = form.querySelector("#brief").value.trim();
    state.brief = text;
    if (text) {
      state.briefAdvice = buildBriefAdvice(text);
      state.suggestionKey = state.briefAdvice.presetKey;
      state.moodSkin = state.briefAdvice.skin;
      if (state.briefAdvice.niche && ["clothing", "fruits", "mono", "holiday", "water", "cartoon", "pet"].includes(state.briefAdvice.niche)) {
        state.showcaseNiche = state.briefAdvice.niche;
      }
    } else {
      state.briefAdvice = null;
      state.suggestionKey = "";
    }
    render();
    return;
  }
  if (form.id === "details-form") {
    event.preventDefault();
    saveDetails(form);
    return;
  }
  if (form.id === "product-form") {
    event.preventDefault();
    saveProduct(form);
    return;
  }
  if (form.id === "stock-form") {
    event.preventDefault();
    saveStock(form);
    return;
  }
  if (form.id === "promo-form") {
    event.preventDefault();
    savePromo(form);
    return;
  }
  if (form.id === "setup-form") {
    event.preventDefault();
    saveSetup(form);
    return;
  }
  if (form.id === "add-shop") {
    event.preventDefault();
    addShop(form);
    return;
  }
  if (form.dataset.shop) {
    event.preventDefault();
    renameShop(form);
  }
}

function mark(id, message) {
  const input = document.getElementById(id);
  const error = document.getElementById(`${id}-error`);
  if (!input || !error) return;
  if (message) {
    input.setAttribute("aria-invalid", "true");
    error.textContent = message;
  } else {
    input.removeAttribute("aria-invalid");
    error.textContent = "";
  }
}

function saveDetails(form) {
  const shop = current();
  const title = form.querySelector("#shop-title").value.trim();
  const feeCents = centsFromPrice(form.querySelector("#shop-fee").value);
  mark("shop-title", title ? "" : "Type the shop name.");
  mark("shop-fee", feeCents === null ? "Type a valid fee from 0 to 9999.99." : "");
  if (!title || feeCents === null) {
    (form.querySelector("[aria-invalid='true']") || form.querySelector("#shop-title")).focus();
    return;
  }
  shop.design.title = title;
  shop.name = title;
  shop.slug = uniqueSlug(title, shop.id);
  shop.design.story = form.querySelector("#shop-story").value.trim();
  shop.design.pickup = form.querySelector("#shop-pickup").value.trim() || shop.design.pickup;
  shop.design.deliveryFeeCents = feeCents;
  const deliveryNoteEl = form.querySelector("#shop-delivery-note");
  if (deliveryNoteEl && deliveryNoteEl.value.trim()) {
    shop.design.deliveryNote = deliveryNoteEl.value.trim();
  }
  shop.hasCustomContent = true;
  shop.lastSaved = "Draft saved just now";
  state.view = "products";
  render();
}

function saveProduct(form) {
  const shop = current();
  const name = form.querySelector("#product-name").value.trim();
  const category = (form.querySelector("#product-cat")?.value || "Featured").trim() || "Featured";
  const cents = centsFromPrice(form.querySelector("#product-price").value);
  const qty = stockQty(form.querySelector("#product-qty").value);
  const sellBy = form.querySelector("#sell-by").value;
  mark("product-name", name ? "" : "Type the product name.");
  mark("product-price", cents === null ? "Type a price from 0 to 9999.99." : "");
  mark("product-qty", qty === null ? "Type a whole number from 0 to 9999." : "");
  mark("sell-by", sellBy && isSellByExpired(sellBy) ? "Sell-by date cannot already be past." : "");
  if (!name || cents === null || qty === null || (sellBy && isSellByExpired(sellBy))) {
    form.querySelector("[aria-invalid='true']").focus();
    return;
  }
  const tags = [...form.querySelectorAll("input[name='product-tag']:checked")].map((el) => el.value);
  const payload = {
    name,
    description: form.querySelector("#product-desc")?.value || "",
    category,
    cents,
    qty,
    sellBy,
    photo: state.pendingProductPhoto || form.querySelector(".upload-preview-row img")?.getAttribute("src") || defaultPhotoFor(shop),
    tags,
    photoTags: [...tags],
  };
  const actor = catalogActor();
  const result = state.editingProductId
    ? updateProduct(actor, shop, state.editingProductId, payload)
    : createProduct(actor, shop, { ...payload, id: `p-${crypto.randomUUID()}` });
  if (!result.ok) {
    mark("product-name", result.error);
    return;
  }
  state.pendingProductPhoto = "";
  state.editingProductId = "";
  shop.hasCustomContent = true;
  shop.lastSaved = "Draft saved just now";
  render();
}

function saveStock(form) {
  const shop = current();
  const actor = catalogActor();
  let bad = null;
  for (const input of form.querySelectorAll("[data-sku]")) {
    const qty = stockQty(input.value);
    if (qty === null) {
      bad = bad || input;
      continue;
    }
    const result = setProductStock(actor, shop, input.dataset.sku, qty);
    if (!result.ok) {
      bad = bad || input;
    } else if (shop.published && Array.isArray(shop.published.products)) {
      const liveProd = shop.published.products.find((p) => (p.productId || p.id) === input.dataset.sku);
      if (liveProd) liveProd.qty = qty;
    }
  }
  if (bad) {
    bad.focus();
    return;
  }
  if (shop.published) {
    syncPublishedShopSnapshot(shop);
  }
  shop.hasCustomContent = true;
  shop.lastSaved = "Stock synced";
  render();
}

function savePromo(form) {
  const shop = current();
  const title = form.querySelector("#promo-title").value.trim();
  const badge = form.querySelector("#promo-badge").value.trim();
  const percentRaw = form.querySelector("#promo-percent").value.trim();
  const percentOff = /^\d+$/.test(percentRaw) ? Number(percentRaw) : NaN;
  const endsOn = form.querySelector("#promo-ends").value;
  const productIds = [...form.querySelectorAll("input[name='promo-product']:checked")].map((el) => el.value);
  mark("promo-title", title ? "" : "Type a promotion name.");
  mark("promo-percent", Number.isInteger(percentOff) && percentOff >= 1 && percentOff <= 90 ? "" : "Type a whole percent off from 1 to 90.");
  mark("promo-ends", endsOn && isSellByExpired(endsOn) ? "Promotion end date cannot already be past." : "");
  const errorBox = form.querySelector("#promo-form-error");
  if (!title || !Number.isInteger(percentOff) || percentOff < 1 || percentOff > 90 || (endsOn && isSellByExpired(endsOn))) {
    if (errorBox) errorBox.textContent = "Check the promotion name, percent off, and end date.";
    form.querySelector("[aria-invalid='true']")?.focus();
    return;
  }
  const result = createSellerPromo(catalogActor(), shop, {
    title,
    badge: badge || title,
    percentOff,
    endsOn,
    productIds,
  });
  if (!result.ok) {
    if (errorBox) errorBox.textContent = result.error;
    return;
  }
  if (errorBox) errorBox.textContent = "";
  shop.hasCustomContent = true;
  shop.lastSaved = "Promotion saved to draft";
  say("In-shop promotion saved to draft. Publish to show it on the live shop.");
  render();
}

function saveSetup(form) {
  const shop = current();
  const slugRaw = form.querySelector("#shop-slug").value.trim();
  const checked = [...form.querySelectorAll("input[name='pay-method']:checked")].map((el) => el.value);
  if (!checked.length) return;
  shop.slug = slugifyShop(slugRaw || shop.name);
  shop.design.paymentMethods = checked;
  shop.design.payCodeNote = form.querySelector("#pay-note").value.trim() || shop.design.payCodeNote;
  shop.status = "draft";
  shop.lastSaved = "Draft saved just now";
  render();
}

function addShop(form) {
  const name = form.querySelector("#new-shop").value.trim();
  mark("new-shop", name ? "" : "Type the shop name.");
  if (!name) {
    form.querySelector("#new-shop").focus();
    return;
  }
  const id = `s-${crypto.randomUUID()}`;
  const niche = /\b(mug|cup|clay|pottery)\b/i.test(name) ? "mugs" : /\b(fruit|farm|berry|organic|nature|hike)\b/i.test(name) ? "fruits" : "clothing";
  const targetSkin = (CATALOG_SEEDS[niche] || CATALOG_SEEDS.clothing).skin || "muji";
  const smartFrame = pickSmartStartingFrame(targetSkin, Object.values(state.shops));
  const created = shopSeedFromNiche(
    id,
    niche,
    smartFrame === "rail-shelf" || smartFrame.startsWith("editorial") ? "field" : "bloom",
    smartFrame,
    "draft",
    { includeDemoActivity: false, startEmptyProducts: true },
  );
  created.name = name;
  created.slug = uniqueSlug(name, id);
  created.design.title = name;
  state.shops[id] = created;
  render();
}

function renameShop(form) {
  const shop = state.shops[form.dataset.shop];
  if (!shop) return;
  const input = form.querySelector("input");
  const name = input.value.trim();
  if (!name) {
    input.focus();
    return;
  }
  const prevSlug = shop.published?.slug || shop.slug;
  shop.name = name;
  shop.design.title = name;
  shop.slug = uniqueSlug(name, shop.id);
  if (shop.published) {
    shop.published.name = shop.name;
    shop.published.slug = shop.slug;
    if (shop.published.design) shop.published.design.title = shop.design.title;
    sharedStore.publishShop({ ...shop.published, shopId: shop.id, slug: shop.slug });
  }
  if (state.liveSlug === prevSlug) state.liveSlug = shop.slug;
  syncHash();
  say(`Renamed shop to ${shop.name} (/${shop.slug}).`);
  render();
}

const A11Y_PREFS_KEY = "neighbour-studio-a11y-v1";
const VALID_FONT_SIZES = new Set(["sm", "md", "lg", "xl"]);

function syncA11yToggle(selector, on, labels = ["Off", "On"]) {
  const btn = document.querySelector(selector);
  if (!btn) return;
  btn.setAttribute("aria-pressed", String(Boolean(on)));
  const pill = btn.querySelector(".a11y-state");
  if (pill) pill.textContent = on ? labels[1] : labels[0];
}

function setFont(size) {
  const safe = VALID_FONT_SIZES.has(size) ? size : "md";
  document.documentElement.dataset.font = safe;
  for (const id of ["font-sm", "font-md", "font-lg", "font-xl"]) {
    const el = document.getElementById(id);
    if (el) el.setAttribute("aria-pressed", String(id === `font-${safe}`));
  }
}

function applyA11yPrefs(prefs = {}) {
  setFont(prefs.font || "md");
  const contrast = Boolean(prefs.contrast);
  const spacing = Boolean(prefs.spacing);
  const reducedMotion = Boolean(prefs.reducedMotion);
  document.documentElement.classList.toggle("contrast", contrast);
  document.documentElement.classList.toggle("a11y-spacing", spacing);
  document.documentElement.classList.toggle("a11y-reduced-motion", reducedMotion);
  syncA11yToggle("#contrast", contrast);
  syncA11yToggle("#a11y-spacing", spacing);
  syncA11yToggle("#a11y-motion", reducedMotion);
}

function loadA11yPrefs() {
  if (typeof globalThis.localStorage === "undefined") return { font: "md", contrast: false, spacing: false, reducedMotion: false };
  try {
    const raw = JSON.parse(globalThis.localStorage.getItem(A11Y_PREFS_KEY) || "{}");
    return {
      font: VALID_FONT_SIZES.has(raw?.font) ? raw.font : "md",
      contrast: Boolean(raw?.contrast),
      spacing: Boolean(raw?.spacing),
      reducedMotion: Boolean(raw?.reducedMotion),
    };
  } catch {
    return { font: "md", contrast: false, spacing: false, reducedMotion: false };
  }
}

function saveA11yPrefs() {
  if (typeof globalThis.localStorage === "undefined") return;
  try {
    globalThis.localStorage.setItem(
      A11Y_PREFS_KEY,
      JSON.stringify({
        font: document.documentElement.dataset.font || "md",
        contrast: document.documentElement.classList.contains("contrast"),
        spacing: document.documentElement.classList.contains("a11y-spacing"),
        reducedMotion: document.documentElement.classList.contains("a11y-reduced-motion"),
      }),
    );
  } catch {
    // Ignore restricted storage
  }
}

function stopReadAloud() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  syncA11yToggle("#a11y-read", false, ["Play", "Stop"]);
}

function toggleReadAloud() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  if (window.speechSynthesis.speaking) {
    stopReadAloud();
    say("Stopped reading aloud.");
    return;
  }
  const main = document.querySelector("#main");
  const text = (main?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 1400);
  if (!text) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "en-HK";
  utter.rate = 0.95;
  utter.onend = () => syncA11yToggle("#a11y-read", false, ["Play", "Stop"]);
  utter.onerror = () => syncA11yToggle("#a11y-read", false, ["Play", "Stop"]);
  syncA11yToggle("#a11y-read", true, ["Play", "Stop"]);
  window.speechSynthesis.speak(utter);
}

if (typeof document !== "undefined") {
  document.documentElement.classList.add("js");
  hydrateState();
  if (window.location.hash.startsWith("#/shop/")) {
    state.previewShop = null;
    state.liveSlug = decodeURIComponent(window.location.hash.slice("#/shop/".length)).trim();
    state.view = "live-shop";
  } else if (window.location.hash.startsWith("#/order/")) {
    state.orderToken = decodeURIComponent(window.location.hash.slice("#/order/".length)).trim();
    state.view = "order-status";
  } else if (window.location.hash === "#/account") {
    state.view = "account";
  }
  applyA11yPrefs(loadA11yPrefs());
  bind();
  render();
}
