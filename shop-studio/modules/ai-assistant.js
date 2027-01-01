/**
 * Free Hybrid AI Assistant Module (P2 + P3 + P4 + P6)
 *
 * Works 100% offline/free on GitHub Pages via deterministic intent extraction
 * wired into `contracts/ai-capabilities.js` (`createAiToolRunner`), and can
 * optionally upgrade its natural-language parser to a free Cloudflare Worker
 * (Workers AI or Groq free tier) without ever exposing API keys or PII.
 */

import { ALL_VALID_TAGS } from "../../contracts/ai-capabilities.js";
import { ROLES } from "../../contracts/types-and-events.js";
import { THEME_SKINS_META, FRAME_RECIPES } from "./frames.js";

const TAG_SYNONYMS = Object.freeze({
  // product types
  cup: ["mugs", "ceramic"],
  cups: ["mugs", "ceramic"],
  mug: ["mugs", "ceramic"],
  mugs: ["mugs", "ceramic"],
  coffee: ["mugs", "daily"],
  teapot: ["mugs", "ceramic"],
  pottery: ["mugs", "handmade", "ceramic"],
  shirt: ["apparel", "linen"],
  coat: ["apparel", "wool"],
  jacket: ["apparel"],
  clothes: ["apparel"],
  clothing: ["apparel"],
  bag: ["carry", "canvas"],
  tote: ["carry", "canvas"],
  fruit: ["produce", "fresh"],
  fruits: ["produce", "fresh"],
  veggie: ["produce", "fresh", "vegetarian"],
  organic: ["produce", "local-farm"],
  farm: ["produce", "local-farm"],
  hike: ["outdoor", "outdoor-trip"],
  hiking: ["outdoor", "outdoor-trip"],
  camp: ["outdoor", "outdoor-trip"],
  fish: ["seafood", "fresh"],
  seafood: ["seafood", "fresh"],
  prawn: ["seafood", "fresh"],
  oyster: ["seafood", "fresh"],
  surf: ["outdoor", "blue"],
  dive: ["outdoor", "blue"],
  beach: ["outdoor", "blue"],
  ocean: ["blue"],
  coastal: ["blue"],
  water: ["blue"],
  xmas: ["christmas", "gift"],
  holiday: ["christmas", "gift"],
  hamper: ["christmas", "gift"],
  present: ["gift"],
  cat: ["pet"],
  dog: ["pet"],
  puppy: ["pet"],
  kitten: ["pet"],
  sticker: ["stickers"],
  plush: ["stickers", "gift"],
  toy: ["gift"],
  // colors & materials
  navy: ["blue"],
  cobalt: ["blue"],
  charcoal: ["black", "grey"],
  dark: ["black"],
  silver: ["grey", "steel"],
  oat: ["beige"],
  cream: ["beige"],
  clay: ["ceramic", "stoneware", "clay"],
  mud: ["ceramic", "stoneware", "clay", "mugs"],
  amulet: ["amulet", "handmade", "wood", "gift"],
  amulets: ["amulet", "handmade", "wood", "gift"],
  charm: ["amulet", "handmade", "gift"],
  lucky: ["amulet", "gift"],
  earring: ["earrings", "jewelry", "handmade"],
  earrings: ["earrings", "jewelry", "handmade"],
  ring: ["rings", "jewelry", "handmade"],
  rings: ["rings", "jewelry", "handmade"],
  jewelry: ["jewelry", "handmade"],
  jewellery: ["jewelry", "handmade"],
  brass: ["brass", "jewelry"],
  silver: ["silver", "jewelry"],
  candle: ["candle", "home", "handmade", "wax"],
  candles: ["candle", "home", "handmade", "wax"],
  beeswax: ["candle", "wax", "handmade"],
  shibori: ["carry", "blue", "linen", "handmade"],
  pouch: ["carry", "handmade"],
  wooden: ["handmade", "wood"],
  craft: ["handmade"],
  elderly: ["elder-made"],
  senior: ["elder-made"],
});

const SKIN_KEYWORDS = Object.freeze([
  ["midnight", /\b(midnight|dark|night|navy dark|black theme)\b/],
  ["terracotta", /\b(terracotta|clay|earthenware|sienna|rust)\b/],
  ["sage", /\b(sage|eucalyptus|botanical|moss)\b/],
  ["cobalt", /\b(cobalt|gallery blue|royal blue)\b/],
  ["lavender", /\b(lavender|lilac|purple|violet|plum)\b/],
  ["sand", /\b(sand|desert|limestone|espresso)\b/],
  ["rose", /\b(rose|blush|pink|berry)\b/],
  ["slate", /\b(slate|nordic|steel grey|cool grey)\b/],
  ["matcha", /\b(matcha|kyoto|tea green)\b/],
  ["amber", /\b(amber|honey|golden|ochre|yellow)\b/],
  ["water", /\b(water|ocean|sea|coastal|marine|aqua|blue)\b/],
  ["nature", /\b(nature|forest|farm|harvest|outdoor|green)\b/],
  ["mono", /\b(mono|monochrome|minimal|grey|black and white)\b/],
  ["holiday", /\b(holiday|christmas|xmas|festive|cranberry|pine)\b/],
  ["cartoon", /\b(cartoon|pop|playful|anime|sticker|fun)\b/],
  ["pet", /\b(pet|paws|cat|dog|biscuit)\b/],
  ["muji", /\b(muji|warm|oak|linen|beige|wooden|japandi)\b/],
]);

const FRAME_KEYWORDS = Object.freeze([
  ["story-sidebar", /\b(sidebar|side bar|left column)\b/],
  ["poster-split", /\b(poster|tall hero|portrait cover)\b/],
  ["asymmetric-bento", /\b(bento|spotlight|featured hero)\b/],
  ["list-story", /\b(journal|list view|rows with story)\b/],
  ["compact-rows", /\b(compact|price menu|quick menu|menu list)\b/],
  ["gallery-masonry", /\b(lookbook|masonry|2-col gallery|portrait grid)\b/],
  ["hero-centered", /\b(centered|center hero|centered showcase)\b/],
  ["strip-minimal", /\b(minimal strip|clean strip|minimal header)\b/],
  ["market-board", /\b(market board|market|ticker board)\b/],
  ["duo-feature", /\b(duo|dual|two featured|2 hero)\b/],
  ["rail-shelf", /\b(shelf|rail|horizontal|swipe|carousel)\b/],
  ["catalog-first", /\b(products first|catalog first|instant grid|quick shop)\b/],
  ["editorial-story", /\b(story card|about card)\b/],
  ["editorial-banner", /\b(big cover|panoramic|full bleed|banner)\b/],
  ["split-right", /\b(photo left|story right|mirrored split)\b/],
  ["split-left", /\b(split|beside my story|50\/50)\b/],
]);

export function parseBudgetCents(query) {
  const m = String(query || "").match(/(?:under|below|less than|max|budget|<=?)\s*(?:hk\$|\$|hkd)?\s*(\d+(?:\.\d{1,2})?)/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val < 0 || val > 99999) return null;
  return Math.round(val * 100);
}

export function parseCustomerIntent(query) {
  const raw = String(query || "").trim();
  const lower = raw.toLowerCase();
  const maxPriceCents = parseBudgetCents(lower);
  const tags = new Set();

  const words = lower.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (ALL_VALID_TAGS.has(w)) tags.add(w);
    if (TAG_SYNONYMS[w]) {
      for (const mapped of TAG_SYNONYMS[w]) {
        if (ALL_VALID_TAGS.has(mapped)) tags.add(mapped);
      }
    }
  }

  // Keep meaningful non-stopword search text only if no controlled tags matched
  const stop = new Set([
    "i", "want", "need", "looking", "for", "a", "an", "the", "some", "any", "please",
    "recommend", "suggest", "show", "me", "find", "product", "products", "item", "items",
    "under", "below", "less", "than", "max", "budget", "hk", "hkd", "hk$", "dollars", "with", "in", "to", "buy",
  ]);
  const contentWords = words.filter((w) => !stop.has(w) && !/^\d+(?:\.\d+)?$/.test(w) && !tags.has(w) && !TAG_SYNONYMS[w]);

  return {
    tags: [...tags],
    maxPriceCents,
    text: tags.length ? "" : contentWords.join(" ").trim(),
    raw,
  };
}

export function parseSellerIntent(query) {
  const raw = String(query || "").trim();
  const lower = raw.toLowerCase();

  const wantsStock = /\b(stock|inventory|low stock|running low|out of stock|expir|sell-by|restock|sku|skus)\b/.test(lower);
  const wantsSales = /\b(sale|sales|sell|sold|earn|earning|earnings|revenue|order|orders|income|how much|report|summary)\b/.test(lower);

  let skin = "";
  for (const [id, re] of SKIN_KEYWORDS) {
    if (re.test(lower)) {
      skin = id;
      break;
    }
  }

  let frame = "";
  for (const [id, re] of FRAME_KEYWORDS) {
    if (re.test(lower)) {
      frame = id;
      break;
    }
  }

  let draftStory = "";
  const sellMatch = raw.match(/(?:i sell|we sell|we make|i make|my shop is|about)\s+(.{6,160})/i);
  if (sellMatch) {
    const cleaned = sellMatch[1].replace(/\b(make it|give me|use|with a|theme|layout|frame|look)\b.*$/i, "").trim().replace(/[.,;]+$/, "");
    if (cleaned.length >= 6) {
      draftStory = `Neighbourhood shop offering ${cleaned} — handmade and curated for our local community with free pickup and direct QR checkout.`;
    }
  }

  const wantsBuild = Boolean(skin || frame || draftStory || /\b(build|design|theme|color|colour|layout|frame|look|style|page|story|rewrite)\b/.test(lower));

  return { wantsStock, wantsSales, wantsBuild, skin, frame, draftStory, raw };
}

function formatHkd(cents) {
  return `HK$${(Number(cents || 0) / 100).toFixed(2)}`;
}

async function fetchOptionalWorkerIntent(endpoint, mode, query) {
  if (!endpoint || typeof fetch !== "function") return null;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        query: String(query || "").slice(0, 300),
        validSkins: THEME_SKINS_META.map((s) => s.id),
        validFrames: FRAME_RECIPES.map((f) => f.id),
      }),
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Execute one AI assistant turn safely through `createAiToolRunner`.
 * Never scrapes DOM, never bypasses role/shopId checks, never auto-publishes.
 */
export async function runHybridAssistant({ mode, query, actor, runner, currentShop = null, workerEndpoint = "" }) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) {
    return {
      reply: "Ask me for product suggestions, a shop look/story draft, or your stock & sales report.",
      cards: [],
      draftPatch: null,
      report: null,
      toolsUsed: [],
      source: "local",
    };
  }

  const remote = await fetchOptionalWorkerIntent(workerEndpoint, mode, cleanQuery);
  const source = remote ? "worker-llm" : "local";

  /* =========================================================
     MODE 1: CUSTOMER PRODUCT SUGGESTIONS (Public Catalog Only)
     ========================================================= */
  if (mode === "customer") {
    const localIntent = parseCustomerIntent(cleanQuery);
    const intent = remote
      ? {
          tags: Array.isArray(remote.tags) ? remote.tags.filter((t) => ALL_VALID_TAGS.has(t)) : localIntent.tags,
          maxPriceCents: Number.isSafeInteger(remote.maxPriceCents) ? remote.maxPriceCents : localIntent.maxPriceCents,
          text: typeof remote.text === "string" ? remote.text : localIntent.text,
        }
      : localIntent;

    const searchActor = { role: ROLES.CUSTOMER, userId: actor?.userId || "guest" };
    let res = runner.searchCatalog(searchActor, {
      query: intent.text,
      tags: intent.tags,
      maxCents: intent.maxPriceCents,
    });

    // If strict AND-tag filter returned 0 hits, relax to best-matching single tag or price-only
    if (res.count === 0 && intent.tags.length > 1) {
      res = runner.searchCatalog(searchActor, {
        tags: [intent.tags[0]],
        maxCents: intent.maxPriceCents,
      });
    }
    if (res.count === 0 && intent.maxPriceCents !== null) {
      res = runner.searchCatalog(searchActor, {
        maxCents: intent.maxPriceCents,
      });
    }

    const items = (res.matches || []).slice(0, 6);
    const budgetNote = intent.maxPriceCents !== null ? ` under ${formatHkd(intent.maxPriceCents)}` : "";
    const tagNote = intent.tags.length ? ` matching [${intent.tags.join(", ")}]` : "";
    const reply = items.length > 0
      ? `Found ${res.count} published in-stock item${res.count === 1 ? "" : "s"}${tagNote}${budgetNote}:`
      : `No published in-stock items matched${tagNote}${budgetNote}. Try a broader word like "mug", "fruit", "blue", "pet", or "gift under $200".`;

    return {
      reply,
      cards: items,
      draftPatch: null,
      report: null,
      toolsUsed: ["customer.searchCatalog"],
      source,
    };
  }

  /* =========================================================
     MODE 2: SHOP OWNER COPILOT (Page Builder + Stock/Sales)
     ========================================================= */
  if (actor?.role !== ROLES.SELLER || !actor?.shopId) {
    return {
      reply: "Shop Owner AI tools (draft page builder, private stock & confirmed sales reports) are restricted to the authenticated shop owner. NGO Admin cannot access private seller reports.",
      cards: [],
      draftPatch: null,
      report: null,
      toolsUsed: [],
      source,
      blocked: true,
    };
  }

  const localSeller = parseSellerIntent(cleanQuery);
  const sellerIntent = remote
    ? {
        wantsStock: Boolean(remote.wantsStock ?? localSeller.wantsStock),
        wantsSales: Boolean(remote.wantsSales ?? localSeller.wantsSales),
        wantsBuild: Boolean(remote.wantsBuild ?? localSeller.wantsBuild),
        skin: typeof remote.skin === "string" && remote.skin ? remote.skin : localSeller.skin,
        frame: typeof remote.frame === "string" && remote.frame ? remote.frame : localSeller.frame,
        draftStory: typeof remote.draftStory === "string" && remote.draftStory ? remote.draftStory : localSeller.draftStory,
      }
    : localSeller;

  const toolsUsed = [];
  const replyParts = [];
  const report = {};
  let draftPatch = null;

  if (sellerIntent.wantsStock) {
    const stock = runner.stockSummary(actor, {});
    toolsUsed.push("seller.stockSummary");
    report.stock = {
      totalSkus: stock.totalProducts,
      outOfStockCount: stock.outOfStock.length,
      lowStockCount: stock.lowStock.length,
      expiringSoonCount: stock.perishable.length,
    };
    replyParts.push(
      `Stock summary: ${report.stock.totalSkus} SKUs (${report.stock.outOfStockCount} out of stock, ${report.stock.lowStockCount} low stock <= 2, ${report.stock.expiringSoonCount} with sell-by dates).`,
    );
  }

  if (sellerIntent.wantsSales) {
    const sales = runner.salesSummary(actor, {});
    toolsUsed.push("seller.salesSummary");
    report.sales = {
      confirmedOrders: sales.confirmedOrders,
      unitsSold: sales.unitsSold,
      merchandiseEarningsCents: sales.merchandiseEarningsCents ?? sales.confirmedSalesCents,
      deliveryFeesCollectedCents: sales.deliveryFeesCollectedCents ?? 0,
      totalSettledCents: sales.totalSettledCents ?? sales.confirmedSalesCents,
      earningsCents: sales.confirmedSalesCents,
      expiredSellByCount: (sales.expiringSellByAlerts || []).filter((a) => a.expired).length,
    };
    const deliveryPart = report.sales.deliveryFeesCollectedCents > 0
      ? ` (${formatHkd(report.sales.merchandiseEarningsCents)} items + ${formatHkd(report.sales.deliveryFeesCollectedCents)} delivery)`
      : "";
    const expiredPart = report.sales.expiredSellByCount > 0
      ? ` Alert: ${report.sales.expiredSellByCount} item${report.sales.expiredSellByCount === 1 ? " has" : "s have"} passed sell-by date.`
      : "";
    replyParts.push(
      `Confirmed sales: ${report.sales.confirmedOrders} order${report.sales.confirmedOrders === 1 ? "" : "s"}, ${report.sales.unitsSold} unit${report.sales.unitsSold === 1 ? "" : "s"} sold, ${formatHkd(report.sales.earningsCents)} confirmed${deliveryPart} (unconfirmed receipts excluded).${expiredPart}`,
    );
  }

  if (sellerIntent.wantsBuild || (!sellerIntent.wantsStock && !sellerIntent.wantsSales)) {
    const chosenSkin = sellerIntent.skin || currentShop?.design?.skin || "muji";
    const chosenFrame = sellerIntent.frame || currentShop?.design?.frame || "story-sidebar";
    const preview = runner.previewAppearance(actor, {
      skin: chosenSkin,
      frame: chosenFrame,
    });
    toolsUsed.push("seller.previewAppearance");
    const skinMeta = THEME_SKINS_META.find((s) => s.id === preview.draftSkin);
    const frameMeta = FRAME_RECIPES.find((f) => f.id === preview.draftFrame);
    draftPatch = {
      skin: preview.draftSkin,
      skinLabel: skinMeta ? skinMeta.label : preview.draftSkin,
      frame: preview.draftFrame,
      frameLabel: frameMeta ? frameMeta.label : preview.draftFrame,
      story: sellerIntent.draftStory || "",
    };
    replyParts.push(
      `Draft suggestion ready: "${draftPatch.skinLabel}" color theme + "${draftPatch.frameLabel}" layout${draftPatch.story ? " + updated About story" : ""}. Click "Preview in Draft" below — your live shop stays untouched until you Publish.`,
    );
  }

  return {
    reply: replyParts.join(" "),
    cards: [],
    draftPatch,
    report: Object.keys(report).length ? report : null,
    toolsUsed,
    source,
  };
}
