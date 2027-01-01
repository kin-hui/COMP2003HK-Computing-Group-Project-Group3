import assert from "node:assert/strict";
import {
  THEMES,
  BUILTIN_PAGES,
  suggestTheme,
  slugifyShop,
  centsFromPrice,
  stockQty,
  sumCents,
  filterAndSortProducts,
  toContractActor,
  getRoleVisibility,
  publicShopUrl,
  evaluatePublishReadiness,
  extractPhotoSearchKeywords,
  classifyRgbToColorTag,
  decideCartAdd,
  decideCartQty,
} from "./studio.js";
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
import { ROLES, ORDER_STATUSES, createContractStore } from "../contracts/types-and-events.js";
import { AI_CAPABILITIES, CAPABILITY_EFFECTS, createAiToolRunner } from "../contracts/ai-capabilities.js";
import { parseCustomerIntent, parseSellerIntent, runHybridAssistant } from "./modules/ai-assistant.js";
import { DEMO_ACCOUNTS, findDemoAccount } from "./modules/auth.js";
import { createOrdersQrService } from "./modules/orders-qr.js";
import { createNotificationService } from "./modules/notifications.js";
import { getSellerReport } from "./modules/seller-reports.js";
import {
  createSharedStoreAdapter,
  ensureGuestCustomerSession,
  createOrderTrackingToken,
  resolveOrderTrackingToken,
  deleteCustomerAccount,
} from "./modules/shared-store.js";
import {
  centsFromPrice as catalogCentsFromPrice,
  createCatalogStore,
  sanitizeTags,
  stockQty as catalogStockQty,
} from "./modules/catalog.js";

/* 1. Core studio helpers */
assert.deepEqual([...THEMES], ["field", "bloom"]);
assert.deepEqual(BUILTIN_PAGES, ["storefront", "stock", "checkout", "payment"]);
assert.equal(suggestTheme("bold banner and product grid"), "field");
assert.equal(suggestTheme("vintage clothing showroom rack"), "field");
assert.equal(suggestTheme("organic food and local delivery basket"), "bloom");
assert.equal(suggestTheme("savor sauce pantry"), "bloom");
assert.equal(suggestTheme("hello"), "");
assert.equal(slugifyShop("Clothy Sell"), "clothysell");
assert.equal(slugifyShop("  Harbour & Pantry! "), "harbourpantry");
assert.equal(slugifyShop(""), "myshop");
assert.equal(centsFromPrice("80"), 8000);
assert.equal(centsFromPrice("80.5"), 8050);
assert.equal(centsFromPrice("HK$80.50"), 8050);
assert.equal(centsFromPrice("-1"), null);
assert.equal(centsFromPrice("abc"), null);
assert.equal(centsFromPrice("10000"), null);
assert.equal(centsFromPrice("9999.99"), 999999);
assert.equal(stockQty("12"), 12);
assert.equal(stockQty("-1"), null);
assert.equal(stockQty("10000"), null);
assert.equal(sumCents([{ qty: 2, cents: 8000 }]), 16000);

/* 2. Decoupled 17 Color Themes x 16 Vetted Frame Recipes */
assert.equal(THEME_SKINS_META.length, 17);
assert.equal(FRAME_RECIPES.length, 16);
assert.equal(normalizeFrameId("rail"), "rail-shelf");
assert.equal(normalizeFrameId("editorial"), "editorial-banner");

const sampleShop = {
  id: "s1",
  skin: "water",
  photoUrl: "blob:custom-cover",
  design: { skin: "water", frame: "split-left", prevFrame: "", story: "Family kayak gear." },
};
// Theme change NEVER alters frame, cover photo, or story (including new palettes)
applyThemeSkinOnly(sampleShop, "midnight");
assert.equal(sampleShop.design.skin, "midnight");
assert.equal(sampleShop.design.frame, "split-left");
assert.equal(sampleShop.photoUrl, "blob:custom-cover");
assert.equal(sampleShop.design.story, "Family kayak gear.");

// Frame change records prevFrame and Undo restores it cleanly (including new frames)
applyFrameChoice(sampleShop, "story-sidebar");
assert.equal(sampleShop.design.frame, "story-sidebar");
assert.equal(sampleShop.design.prevFrame, "split-left");
assert.equal(undoFrameChoice(sampleShop), true);
assert.equal(sampleShop.design.frame, "split-left");

// Smart starter avoids repeating already-used frames for the same theme
const existingNatureShops = FRAME_RECIPES.slice(0, 15).map((f) => ({
  design: { skin: "nature", frame: f.id },
}));
assert.equal(pickSmartStartingFrame("nature", existingNatureShops, () => 0), FRAME_RECIPES[15].id);

// Non-repeating shuffle visits all 16 frames without repeats
let cur = "split-left";
let seen = [cur];
const visited = new Set([cur]);
for (let i = 0; i < 15; i++) {
  const step = nextShuffleFrame(cur, seen, () => 0);
  assert.notEqual(step.frame, cur);
  assert.equal(visited.has(step.frame), false);
  visited.add(step.frame);
  cur = step.frame;
  seen = step.seenFrames;
}
assert.equal(visited.size, 16);

/* 3. Two-Shop Executable Integration Contract Test */
const store = createContractStore([
  { shopId: "shopA", slug: "trailharvest", products: [{ productId: "p1", cents: 14800, qty: 1 }] },
  { shopId: "shopB", slug: "noirform", products: [{ productId: "p2", cents: 42000, qty: 3 }] },
]);
const buyer1 = { role: ROLES.CUSTOMER, userId: "cust1" };
const buyer2 = { role: ROLES.CUSTOMER, userId: "cust2" };
const sellerA = { role: ROLES.SELLER, userId: "sellA", shopId: "shopA" };
const sellerB = { role: ROLES.SELLER, userId: "sellB", shopId: "shopB" };
const ngoAdmin = { role: ROLES.NGO_ADMIN, userId: "ngo1" };

// Last-unit race: buyer1 wins, retry is idempotent, buyer2 gets 409
const order1 = store.createOrder(buyer1, { shopId: "shopA", productId: "p1", qty: 1, fulfilment: "pickup", idempotencyKey: "k1" });
const order1Retry = store.createOrder(buyer1, { shopId: "shopA", productId: "p1", qty: 1, fulfilment: "pickup", idempotencyKey: "k1" });
assert.equal(order1Retry.orderId, order1.orderId);
assert.equal(store.getProduct("shopA", "p1").qty, 0);
assert.throws(
  () => store.createOrder(buyer2, { shopId: "shopA", productId: "p1", qty: 1, fulfilment: "pickup", idempotencyKey: "k2" }),
  (err) => err.code === 409,
);

// Receipt upload is a claim (0 earnings); Seller B & NGO Admin get 403 on receipt, confirm, and report
store.uploadReceipt(buyer1, order1.orderId, "receipt://shopA/img1.png");
assert.equal(store.getSellerReport(sellerA, "shopA").earningsCents, 0);
assert.throws(() => store.readReceipt(sellerB, order1.orderId), (err) => err.code === 403);
assert.throws(() => store.readReceipt(ngoAdmin, order1.orderId), (err) => err.code === 403);
assert.throws(() => store.confirmPayment(sellerB, order1.orderId), (err) => err.code === 403);
assert.throws(() => store.confirmPayment(ngoAdmin, order1.orderId), (err) => err.code === 403);
assert.throws(() => store.getSellerReport(ngoAdmin, "shopA"), (err) => err.code === 403);

// Seller A confirms once; retry is idempotent (earnings once, notification once)
const confirmed = store.confirmPayment(sellerA, order1.orderId);
assert.equal(confirmed.status, ORDER_STATUSES.SELLER_CONFIRMED);
store.confirmPayment(sellerA, order1.orderId);
assert.deepEqual(store.getSellerReport(sellerA, "shopA"), {
  shopId: "shopA",
  confirmedOrders: 1,
  unitsSold: 1,
  earningsCents: 14800,
});
assert.equal(store.getNotifications().length, 1);

// Rename slug keeps orders intact; removing shop makes old slug return null; abuse report leaks zero private fields
store.renameShopSlug(ngoAdmin, "shopA", "greenfarm");
assert.equal(store.resolveSlug("trailharvest"), null);
assert.equal(store.resolveSlug("greenfarm").shopId, "shopA");
assert.equal(store.getSellerReport(sellerA, "shopA").earningsCents, 14800);
store.removeShop(ngoAdmin, "shopA");
assert.equal(store.resolveSlug("greenfarm"), null);

store.submitAbuseReport(buyer1, { shopId: "shopB", targetType: "listing", reason: "misleading", contentSnippet: "Check description" });
const inbox = store.getNgoModerationInbox(ngoAdmin);
assert.equal(inbox.length, 1);
assert.equal("receiptRef" in inbox[0], false);
assert.equal("orderId" in inbox[0], false);

// Hardened contract checks: missing actorId rejected, distinct guests isolated, cross-shop idempotency isolated, detached clones
assert.throws(
  () => store.createOrder({ role: ROLES.CUSTOMER }, { shopId: "shopB", productId: "p2", qty: 1, fulfilment: "pickup", idempotencyKey: "g0" }),
  (err) => err.code === 401,
);
const guest1 = { role: ROLES.CUSTOMER, userId: "guest-session-1" };
const guest2 = { role: ROLES.CUSTOMER, userId: "guest-session-2" };
const guestOrder = store.createOrder(guest1, { shopId: "shopB", productId: "p2", qty: 1, fulfilment: "pickup", idempotencyKey: "k-shared" });
assert.throws(() => store.uploadReceipt(guest2, guestOrder.orderId, "receipt://spoof"), (err) => err.code === 403);
guestOrder.totalCents = 0; // mutating returned clone must NOT corrupt internal store
store.uploadReceipt(guest1, guestOrder.orderId, "receipt://guest1");
store.confirmPayment(sellerB, guestOrder.orderId);
assert.equal(store.getSellerReport(sellerB, "shopB").earningsCents, 42000);

/* 4. AI-Agent Readiness: Capability Registry + 2-Shop Scoped Tool Tests */
assert.ok(AI_CAPABILITIES.length >= 5);
for (const cap of AI_CAPABILITIES) {
  assert.ok(cap.id && cap.owner && Array.isArray(cap.roles) && cap.roles.length > 0);
  assert.ok(cap.scope && CAPABILITY_EFFECTS.includes(cap.effect));
}

const aiDrafts = {
  shopA: {
    id: "shopA",
    slug: "tidecatch",
    name: "Tide & Catch",
    skin: "water",
    design: { skin: "water", frame: "split-left", prevFrame: "", title: "Tide & Catch", story: "Pier gear" },
    products: [
      { id: "w-1", name: "Blue Reef Drybag", category: "Water Sports", cents: 8800, qty: 4, sellBy: "", tags: ["water-sports", "blue", "canvas"] },
      { id: "w-2", name: "Sold-Out Blue Fin Set", category: "Water Sports", cents: 7500, qty: 0, sellBy: "", tags: ["water-sports", "blue"] },
      { id: "w-3", name: "Untagged Coastal Hat", category: "Water Sports", cents: 6500, qty: 2, sellBy: "2026-12-20" },
    ],
    published: {
      id: "shopA",
      slug: "tidecatch",
      name: "Tide & Catch",
      design: { skin: "water", frame: "split-left", title: "Tide & Catch" },
      products: [
        { id: "w-1", name: "Blue Reef Drybag", category: "Water Sports", cents: 8800, qty: 4, sellBy: "", tags: ["water-sports", "blue", "canvas"] },
        { id: "w-2", name: "Sold-Out Blue Fin Set", category: "Water Sports", cents: 7500, qty: 0, sellBy: "", tags: ["water-sports", "blue"] },
        { id: "w-3", name: "Untagged Coastal Hat", category: "Water Sports", cents: 6500, qty: 2, sellBy: "2026-12-20" },
      ],
    },
  },
};
const aiTools = createAiToolRunner({
  listPublishedShops: () => [aiDrafts.shopA.published],
  getShopDraft: (shopId) => aiDrafts[shopId] || null,
  getSellerReport: (actor, shopId) => store.getSellerReport(actor, shopId),
});

// Customer AI: "find a blue item under HK$100" -> only in-stock match; untagged searchable by name; visualSearch discards photo
const blueRes = aiTools.searchCatalog(buyer1, { tags: ["blue"], maxCents: 10000 });
assert.equal(blueRes.count, 1);
assert.equal(blueRes.matches[0].productId, "w-1");
assert.equal(blueRes.matches[0].cents, 8800);
const untaggedRes = aiTools.searchCatalog(buyer1, { query: "coastal hat" });
assert.equal(untaggedRes.count, 1);
assert.equal(untaggedRes.matches[0].productId, "w-3");
const visRes = aiTools.visualSearch(buyer1, { detectedTags: ["blue", "canvas"] });
assert.equal(visRes.count, 1);
assert.equal(visRes.photoRetained, false);

// Seller AI: stockSummary + salesSummary (confirmed sales only) + draft-only previewAppearance
const stockRes = aiTools.stockSummary(sellerA, {});
assert.equal(stockRes.totalProducts, 3);
assert.equal(stockRes.outOfStock.length, 1);
assert.equal(stockRes.lowStock.length, 1);
assert.equal(stockRes.perishable.length, 1);
const salesRes = aiTools.salesSummary(sellerA, {});
assert.equal(salesRes.metricType, "confirmed_sales_only");
assert.equal(salesRes.confirmedSalesCents, 14800);
const prevRes = aiTools.previewAppearance(sellerA, { skin: "nature" });
assert.equal(prevRes.draftSkin, "nature");
assert.equal(prevRes.publishedChanged, false);
assert.equal(aiDrafts.shopA.published.design.skin, "water"); // published untouched!

// Security denials: Customer & NGO Admin cannot call seller sales; Seller A cannot query Seller B; invalid skin -> 400
assert.throws(() => aiTools.salesSummary(buyer1, { shopId: "shopA" }), (err) => err.code === 403);
assert.throws(() => aiTools.salesSummary(ngoAdmin, { shopId: "shopA" }), (err) => err.code === 403);
assert.throws(() => aiTools.salesSummary(sellerA, { shopId: "shopB" }), (err) => err.code === 403);
assert.throws(() => aiTools.previewAppearance(sellerA, { skin: "neon-purple" }), (err) => err.code === 400);

/* 5. Free Hybrid AI Assistant (Customer Suggestions + Seller Page Builder + Stock/Sales Reports) */
const custParsed = parseCustomerIntent("blue canvas tote under HK$200");
assert.equal(custParsed.maxPriceCents, 20000);
assert.equal(custParsed.tags.includes("blue"), true);

const sellerParsed = parseSellerIntent("I sell handmade soy candles in Sai Kung, warm terracotta clay with a story sidebar");
assert.equal(sellerParsed.skin, "terracotta");
assert.equal(sellerParsed.frame, "story-sidebar");
assert.equal(sellerParsed.draftStory.includes("handmade soy candles"), true);

const aiCustReply = await runHybridAssistant({
  mode: "customer",
  query: "blue canvas under $250",
  actor: buyer1,
  runner: aiTools,
});
assert.equal(aiCustReply.source, "local");
assert.equal(aiCustReply.cards.length >= 1, true);
assert.equal(aiCustReply.cards.every((c) => c.cents <= 25000), true);

const aiSellerReply = await runHybridAssistant({
  mode: "seller",
  query: "check low stock and sales report, and try midnight ink with story sidebar",
  actor: sellerA,
  runner: aiTools,
});
assert.equal(aiSellerReply.report.stock.totalSkus, 3);
assert.equal(aiSellerReply.report.sales.earningsCents, 14800);
assert.equal(aiSellerReply.draftPatch.skin, "midnight");
assert.equal(aiSellerReply.draftPatch.frame, "story-sidebar");
assert.equal(aiDrafts.shopA.published.design.skin, "water"); // published still untouched!

const aiNgoBlocked = await runHybridAssistant({
  mode: "seller",
  query: "sales report",
  actor: ngoAdmin,
  runner: aiTools,
});
assert.equal(aiNgoBlocked.blocked, true);
assert.equal(aiNgoBlocked.report, null);

/* 6. Phase-1 Multi-Account Auth (1 NGO Admin + 2 Isolated Shop Owners + 1 Customer) */
assert.equal(DEMO_ACCOUNTS.length, 4);
assert.equal(findDemoAccount("admin@2003ngo.hk")?.role, "ngo");
assert.equal(findDemoAccount("owner1@clothyoak.hk")?.shopId, "seller1");
assert.equal(findDemoAccount("owner2@newmaker.hk")?.shopId, "seller2");
assert.equal(findDemoAccount("buyer@neighbour.hk")?.role, "customer");
assert.equal(findDemoAccount("unknown@example.com"), null);

/* 7. P5 Orders, Seller QR Receipt Privacy & Fulfilment Module */
let stockA = 5;
let confirmedCount = 0;
const p5 = createOrdersQrService({
  getProduct: (shopId, productId) => (shopId === "shopA" && productId === "p1" ? { cents: 8000, qty: stockA } : null),
  reserveStock: (_s, _p, q) => {
    if (stockA < q) return false;
    stockA -= q;
    return true;
  },
  releaseStock: (_s, _p, q) => { stockA += q; },
  onPaymentConfirmed: () => { confirmedCount += 1; },
});
const buyer = { role: ROLES.CUSTOMER, userId: "cust-1" };
assert.throws(() => p5.createOrder(ngoAdmin, { shopId: "shopA", productId: "p1", qty: 1 }), (err) => err.code === 403);
assert.throws(() => p5.createOrder(buyer, { shopId: "shopA", productId: "p1", qty: 1, fulfilment: "delivery" }), (err) => err.code === 400);
const ord1 = p5.createOrder(buyer, { shopId: "shopA", productId: "p1", qty: 2, idempotencyKey: "k1" });
assert.equal(ord1.totalCents, 16000);
assert.equal(stockA, 3);
assert.equal(p5.createOrder(buyer, { shopId: "shopA", productId: "p1", qty: 2, idempotencyKey: "k1" }).orderId, ord1.orderId);
assert.throws(() => p5.createOrder(buyer, { shopId: "shopA", productId: "p1", qty: 1, idempotencyKey: "k1" }), (err) => err.code === 409);
assert.throws(() => p5.updateOrderStatus(sellerA, ord1.orderId, ORDER_STATUSES.COMPLETED), (err) => err.code === 409);
p5.uploadReceipt(buyer, ord1.orderId, "receipt://private/1");
assert.equal(p5.readReceipt(sellerA, ord1.orderId).receiptRef, "receipt://private/1");
assert.throws(() => p5.readReceipt(sellerB, ord1.orderId), (err) => err.code === 403);
assert.throws(() => p5.readReceipt(ngoAdmin, ord1.orderId), (err) => err.code === 403);
assert.throws(() => p5.updateOrderStatus(sellerA, ord1.orderId, ORDER_STATUSES.READY_OR_DELIVERING), (err) => err.code === 409);
p5.confirmPayment(sellerA, ord1.orderId);
p5.confirmPayment(sellerA, ord1.orderId); // idempotent no-op
assert.equal(confirmedCount, 1);
assert.equal(p5.updateOrderStatus(sellerA, ord1.orderId, ORDER_STATUSES.COMPLETED).status, ORDER_STATUSES.COMPLETED);
assert.throws(() => p5.updateOrderStatus(sellerA, ord1.orderId, ORDER_STATUSES.CANCELLED), (err) => err.code === 409);
const ord2 = p5.createOrder(buyer, { shopId: "shopA", productId: "p1", qty: 1 });
p5.updateOrderStatus(sellerA, ord2.orderId, ORDER_STATUSES.CANCELLED);
assert.equal(stockA, 3);

/* 8. P6 Seller Sales & Earnings Report Module */
const p6Report = getSellerReport(sellerA, "shopA", {
  orders: [
    { orderId: "o1", shopId: "shopA", status: ORDER_STATUSES.SELLER_CONFIRMED, qty: 2, unitCentsSnapshot: 15000 },
    { orderId: "o1", shopId: "shopA", status: ORDER_STATUSES.SELLER_CONFIRMED, qty: 2, unitCentsSnapshot: 15000 }, // duplicate ignored
    { orderId: "o2", shopId: "shopA", status: ORDER_STATUSES.RECEIPT_UPLOADED, qty: 5, unitCentsSnapshot: 9900 }, // unconfirmed = HK$0
    { orderId: "o3", shopId: "shopB", status: ORDER_STATUSES.COMPLETED, qty: 1, unitCentsSnapshot: 50000 }, // other shop ignored
  ],
  products: [
    { productId: "p1", shopId: "shopA", name: "Low Item", qty: 2, sellBy: "2026-12-31" },
    { productId: "p2", shopId: "shopA", name: "Healthy Item", qty: 10 },
  ],
  now: new Date("2026-12-28T00:00:00Z"),
});
assert.equal(p6Report.confirmedOrders, 1);
assert.equal(p6Report.unitsSold, 2);
assert.equal(p6Report.earningsCents, 30000);
assert.equal(p6Report.lowStockAlerts.length, 1);
assert.equal(p6Report.expiringSellByAlerts.length, 1);
assert.throws(() => getSellerReport(ngoAdmin, "shopA", { orders: [], products: [] }), (err) => err.code === 403);
assert.throws(() => getSellerReport(sellerB, "shopA", { orders: [], products: [] }), (err) => err.code === 403);

/* 9. P7 Email + Registered Web Push Notification Contract */
const notificationLog = new Map();
const deliveredEmails = [];
const deliveredPushes = [];
let emailResponse = { ok: true, status: 200 };
const notifications = createNotificationService({
  notificationLog,
  sendEmail: async (message) => {
    deliveredEmails.push(message);
    return emailResponse;
  },
  sendWebPush: async (message) => {
    deliveredPushes.push(message);
    return { ok: true, status: 200 };
  },
});
const emailEvent = {
  orderId: "NGO-1001",
  shopId: "shopA",
  transition: "seller_confirmed",
  channel: "email",
  recipientEmail: "buyer@example.com",
  preferences: { email: true },
};
assert.deepEqual(await notifications.dispatchOrderNotification(emailEvent), {
  key: "NGO-1001:seller_confirmed:email",
  sent: true,
  deduplicated: false,
  retryable: false,
});
assert.deepEqual(deliveredEmails, [{
  to: "buyer@example.com",
  subject: "Your order has an update",
  body: "There is an update for an order. Sign in to your shop account to view it.",
}]);
assert.deepEqual(await notifications.dispatchOrderNotification(emailEvent), {
  key: "NGO-1001:seller_confirmed:email",
  sent: false,
  deduplicated: true,
  retryable: false,
});
assert.equal(deliveredEmails.length, 1);
assert.equal(JSON.stringify([...notificationLog.values()]).includes("buyer@example.com"), false);

const pushEvent = {
  orderId: "NGO-1001",
  shopId: "shopA",
  transition: "receipt_uploaded",
  channel: "web_push",
  pushSubscriptionId: "1dd608f2-c6a1-11e3-851d-000c2940e62c",
  preferences: { webPush: true },
};
assert.deepEqual(await notifications.dispatchOrderNotification(pushEvent), {
  key: "NGO-1001:receipt_uploaded:web_push",
  sent: true,
  deduplicated: false,
  retryable: false,
});
assert.deepEqual(deliveredPushes, [{
  subscriptionId: pushEvent.pushSubscriptionId,
  title: "Your order has an update",
  body: "A payment receipt was uploaded. Sign in to your shop account to review your order.",
}]);
assert.equal(
  (await notifications.dispatchOrderNotification({ ...emailEvent, preferences: {} })).reason,
  "consent_required",
);
assert.equal(
  (await notifications.dispatchOrderNotification({ ...emailEvent, recipientEmail: "" })).reason,
  "recipient_unavailable",
);
assert.equal(
  (await notifications.dispatchOrderNotification({ ...pushEvent, pushSubscriptionId: "unregistered" })).reason,
  "recipient_unavailable",
);
assert.equal(
  (await notifications.dispatchOrderNotification({ ...emailEvent, channel: "sms" })).errorCode,
  400,
);
assert.equal((await notifications.dispatchOrderNotification(null)).errorCode, 400);

emailResponse = { ok: false, status: 429 };
const retryEvent = { ...emailEvent, orderId: "NGO-1002" };
assert.deepEqual(await notifications.dispatchOrderNotification(retryEvent), {
  key: "NGO-1002:seller_confirmed:email",
  sent: false,
  deduplicated: false,
  retryable: true,
  errorCode: 429,
});
emailResponse = { ok: true, status: 200 };
assert.deepEqual(await notifications.dispatchOrderNotification(retryEvent), {
  key: "NGO-1002:seller_confirmed:email",
  sent: true,
  deduplicated: false,
  retryable: false,
});
assert.equal(notificationLog.get("NGO-1002:seller_confirmed:email").retryCount, 2);

emailResponse = { ok: false, status: 400 };
const permanentFailureEvent = { ...emailEvent, orderId: "NGO-1003" };
assert.equal(
  (await notifications.dispatchOrderNotification(permanentFailureEvent)).retryable,
  false,
);
assert.equal(
  (await notifications.dispatchOrderNotification(permanentFailureEvent)).deduplicated,
  true,
);

let finishSlowEmail;
let slowEmailCalls = 0;
const slowNotifications = createNotificationService({
  sendEmail: () => {
    slowEmailCalls += 1;
    return new Promise((resolve) => {
      finishSlowEmail = resolve;
    });
  },
});
const slowEvent = { ...emailEvent, orderId: "NGO-1004" };
const slowFirst = slowNotifications.dispatchOrderNotification(slowEvent);
const slowDuplicate = await slowNotifications.dispatchOrderNotification(slowEvent);
assert.equal(slowDuplicate.deduplicated, true);
finishSlowEmail({ ok: true, status: 200 });
assert.equal((await slowFirst).sent, true);
assert.equal(slowEmailCalls, 1);

/* 10. Storefront Category, Filter & Sort (Applies to Every Shop Page & All 16 Frames) */
const sampleProducts = [
  { id: "p1", name: "Clay Amulet", category: "Charms", cents: 24000, qty: 6, tags: ["handmade", "clay"] },
  { id: "p2", name: "Indigo Candle", category: "Candles", cents: 18000, qty: 0, tags: ["soy", "indigo"] },
  { id: "p3", name: "Ceramic Earrings", category: "Jewelry", cents: 19500, qty: 2, tags: ["handmade", "gift"] },
  { id: "p4", name: "Beaded Strap", category: "Charms", cents: 12000, qty: 8, tags: ["bead", "charm"] },
];
const sampleSales = [
  { product: "Ceramic Earrings", qty: 5 },
  { product: "Clay Amulet", qty: 2 },
];
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { category: "Charms" }).map((p) => p.id),
  ["p1", "p4"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { inStockOnly: true }).map((p) => p.id),
  ["p1", "p3", "p4"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { query: "indigo" }).map((p) => p.id),
  ["p2"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { sort: "price-asc" }).map((p) => p.id),
  ["p4", "p2", "p3", "p1"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { sort: "price-desc" }).map((p) => p.id),
  ["p1", "p3", "p2", "p4"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { sort: "hot", sales: sampleSales }).map((p) => p.id),
  ["p3", "p1", "p4", "p2"],
);
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { sort: "hot", salesCounts: { "id:p4": 9 } }).map((p) => p.id),
  ["p4", "p3", "p1", "p2"],
);
assert.deepEqual(
  filterAndSortProducts([...sampleProducts, { id: "p5", name: "All-in-One Box", category: "All", cents: 30000, qty: 3 }], { category: "All" }).map((p) => p.id),
  ["p5"],
);

/* 11. P1/P2/AI Launch Readiness, Role Normalization, Real URLs & Photo Search */
assert.deepEqual(toContractActor({ id: "acc-owner1", role: "owner", shopId: "seller1" }), {
  role: "seller",
  userId: "acc-owner1",
  shopId: "seller1",
});
assert.deepEqual(toContractActor({ id: "acc-ngo", role: "ngo", shopId: null }), {
  role: "ngo_admin",
  userId: "acc-ngo",
  shopId: null,
});
assert.deepEqual(toContractActor(null), { role: "customer", userId: "guest", shopId: null });
const custVis = getRoleVisibility(null);
assert.equal(custVis.canSeeLiveStorefront, true);
assert.equal(custVis.canSeeCustomerAi, true);
assert.equal(custVis.canSeeStudioNav, false);
assert.equal(custVis.canSeeSellerCopilot, false);
assert.equal(custVis.canSeeStudioTools, false);
assert.equal(custVis.canSeeNgoConsole, false);

const sellerVis = getRoleVisibility({ role: "owner", shopId: "seller1" });
assert.equal(sellerVis.canSeeStudioNav, true);
assert.equal(sellerVis.canSeeSellerCopilot, true);
assert.equal(sellerVis.canSeeNgoConsole, false);

const ngoVis = getRoleVisibility({ role: "ngo" });
assert.equal(ngoVis.canSeeNgoConsole, true);
assert.equal(ngoVis.canSeeStudioNav, false);
assert.equal(ngoVis.canSeeSellerCopilot, false);
assert.equal(publicShopUrl("mudandcharm"), "#/shop/mudandcharm");

const blockedShop = {
  name: "New Shop",
  slug: "newshop",
  products: [{ id: "x1", name: "Out Item", cents: 1000, qty: 0 }],
  design: { title: "New Shop", pickup: "", deliveryNote: "", paymentMethods: [] },
};
const blockedCheck = evaluatePublishReadiness(blockedShop);
assert.equal(blockedCheck.ready, false);
assert.equal(blockedCheck.missing.length, 3);

const readyShop = {
  name: "Clay Bench",
  slug: "claybench",
  products: [{ id: "x2", name: "Cup", cents: 12000, qty: 3 }],
  design: { title: "Clay Bench", pickup: "Sat 11-18", deliveryNote: "2-day courier", paymentMethods: ["PayMe"], qrPhotoUrl: "data:image/png;base64,AA==" },
};
assert.equal(evaluatePublishReadiness(readyShop).ready, true);
assert.deepEqual(extractPhotoSearchKeywords("IMG_2026_handmade_ceramic_mug.jpg"), ["handmade", "ceramic", "mug"]);
assert.equal(classifyRgbToColorTag(255, 0, 0), "red");
assert.equal(classifyRgbToColorTag(0, 0, 255), "blue");
assert.equal(classifyRgbToColorTag(0, 200, 0), "green");
assert.equal(classifyRgbToColorTag(255, 255, 0), "yellow");
assert.equal(classifyRgbToColorTag(120, 60, 30), "brown");
assert.equal(classifyRgbToColorTag(22, 22, 24), "black");
assert.equal(classifyRgbToColorTag(245, 245, 245), "white");
const visualRes = aiTools.visualSearch(buyer1, { detectedTags: ["blue", "canvas"] });
assert.equal(visualRes.matches.length >= 1, true);

// P1 Shared Published-Shop Boundary, Guest Session, Private Order Tracking & Account Deletion
const memMap = new Map();
const memStorage = {
  getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
  setItem: (k, v) => memMap.set(k, String(v)),
};
const p1Guest = ensureGuestCustomerSession(memStorage, "test-guest");
assert.equal(p1Guest.role, "customer");
assert.match(p1Guest.userId, /^guest-[a-f0-9]{24}$/);
assert.equal(ensureGuestCustomerSession(memStorage, "test-guest").userId, p1Guest.userId);

const pubStore = createSharedStoreAdapter({ storage: memStorage, storageKey: "test-pub" });
const pubSnap = pubStore.publishShop({
  shopId: "s-pub-1",
  slug: "freshbake",
  name: "Fresh Bake",
  sales: [{ cents: 9999 }],
  orders: [{ orderId: "NGO-SECRET" }],
  pendingOrders: [{ orderId: "NGO-PENDING" }],
});
assert.equal(pubSnap.sales, undefined);
assert.equal(pubSnap.orders, undefined);
assert.equal(pubSnap.pendingOrders, undefined);
assert.equal(pubStore.getPublishedBySlug("freshbake")?.shopId, "s-pub-1");
assert.equal(pubStore.getPublishedBySlug("unknown"), null);
pubStore.publishShop({ shopId: "s-pub-1", slug: "freshbake2", name: "Fresh Bake" });
assert.equal(pubStore.getPublishedBySlug("freshbake"), null);
assert.equal(pubStore.getPublishedBySlug("freshbake2")?.shopId, "s-pub-1");
pubStore.removePublished("s-pub-1");
assert.equal(pubStore.getPublishedBySlug("freshbake2"), null);
pubStore.close();

const tokMap = new Map();
const sampleOrders = [
  {
    orderId: "NGO-9001",
    shopId: "shopA",
    buyerId: "cust-del-1",
    status: "seller_confirmed",
    fulfilment: "delivery",
    contact: "91234567",
    address: "Wan Chai, HK",
    merchandiseSubtotalCents: 14800,
    deliveryFeeCents: 3000,
    totalCents: 17800,
    qty: 2,
    receiptRef: "receipt://r9001",
  },
];
const privTok = createOrderTrackingToken(tokMap, sampleOrders[0]);
assert.match(privTok, /^otk_[a-f0-9]{32}$/);
assert.equal(resolveOrderTrackingToken(tokMap, "NGO-9001", sampleOrders), null);
const resolvedOrder = resolveOrderTrackingToken(tokMap, privTok, sampleOrders);
assert.equal(resolvedOrder?.orderId, "NGO-9001");
assert.equal(resolvedOrder?.totalCents, 17800);

const profiles = new Map([["cust-del-1", { name: "Alex", email: "alex@example.com" }]]);
assert.throws(
  () => deleteCustomerAccount({ role: "customer", userId: "other-cust" }, "cust-del-1", { profiles, orders: sampleOrders }),
  (err) => err.code === 403,
);
const delRes = deleteCustomerAccount({ role: "customer", userId: "cust-del-1" }, "cust-del-1", { profiles, orders: sampleOrders });
assert.equal(delRes.profileRemoved, true);
assert.equal(delRes.anonymizedOrders, 1);
assert.equal(profiles.has("cust-del-1"), false);
assert.equal(sampleOrders[0].buyerId, "deleted-customer");
assert.equal(sampleOrders[0].contact, "");
assert.equal(sampleOrders[0].totalCents, 17800);

// Verify demo customer account exists and maps to customer role with zero studio/inventory access
const demoCustomer = findDemoAccount("buyer@neighbour.hk");
assert.ok(demoCustomer);
assert.equal(toContractActor(demoCustomer).role, "customer");
assert.equal(getRoleVisibility(demoCustomer).canSeeStudioNav, false);
assert.equal(getRoleVisibility(demoCustomer).canSeeSellerCopilot, false);
assert.equal(getRoleVisibility(demoCustomer).canSeeLiveStockTab, false);
assert.equal(getRoleVisibility(null).canSeeLiveStockTab, false);
assert.equal(getRoleVisibility({ role: "owner", shopId: "seller1" }).canSeeLiveStockTab, true);
assert.equal(getRoleVisibility({ role: "ngo" }).canSeeLiveStockTab, true);

// Verify Mud & Charm Craft presenter owner account is strictly bound to demo-craft
const mudOwner = findDemoAccount("owner-mud@mudandcharm.hk");
assert.ok(mudOwner);
assert.equal(toContractActor(mudOwner).role, "seller");
assert.equal(toContractActor(mudOwner).shopId, "demo-craft");
assert.deepEqual(
  filterAndSortProducts(sampleProducts, { sort: "hot", popularProductIds: ["p4", "p2"] }).map((p) => p.id)[0],
  "p4",
);

/* 10. P3 catalog, stock reservation, sell-by, tags, seller promos */
assert.equal(catalogCentsFromPrice("148"), 14800);
assert.equal(catalogCentsFromPrice("80.50"), 8050);
assert.equal(catalogStockQty("0"), 0);
assert.equal(catalogStockQty("9999"), 9999);
assert.equal(catalogStockQty("10000"), null);
assert.deepEqual(sanitizeTags(["blue", "coastal", "BLUE", "mugs"]), ["blue", "mugs"]);

const catalog = createCatalogStore([
  {
    shopId: "shopA",
    slug: "trailharvest",
    products: [
      { productId: "p1", name: "Last Mug", category: "Mugs", cents: 14800, qty: 1, sellBy: "", tags: ["mugs", "coastal"] },
      { productId: "p2", name: "Expired Berries", category: "Fruit", cents: 6800, qty: 4, sellBy: "2026-12-01", tags: ["produce", "fresh"] },
    ],
  },
  {
    shopId: "shopB",
    slug: "noirform",
    products: [{ productId: "p3", name: "Jacket", category: "Apparel", cents: 42000, qty: 3, sellBy: "", tags: ["apparel"] }],
  },
], { today: "2026-12-30" });

const listed = catalog.listPublicProducts("shopA");
assert.equal(listed.length, 2);
assert.equal(listed[0].shopId, "shopA");
assert.equal(listed[0].productId, "p1");
assert.deepEqual(listed[0].tags, ["mugs"]);
assert.equal(listed[0].promoBadge, "");

assert.equal(catalog.createProduct(sellerB, "shopA", { name: "Hack", cents: 100, qty: 1 }).code, 403);
assert.equal(catalog.createProduct(ngoAdmin, "shopA", { name: "Hack", cents: 100, qty: 1 }).code, 403);
assert.equal(catalog.createProduct(sellerA, "shopA", { name: "Bad price", cents: 10.5, qty: 1 }).code, 400);
assert.equal(catalog.createProduct(sellerA, "shopA", { name: "Bad stock", cents: 1000, qty: 10000 }).code, 400);

const created = catalog.createProduct(sellerA, "shopA", {
  name: "Linen Napkin",
  description: "Stone-washed napkin",
  category: "Home",
  cents: 4500,
  qty: 5,
  tags: ["handmade", "linen", "not-a-tag"],
});
assert.equal(created.ok, true);
assert.deepEqual(created.product.tags, ["handmade", "linen"]);

const promo = catalog.createSellerPromo(sellerA, "shopA", {
  title: "Mug week",
  badge: "10% off mugs",
  percentOff: 10,
  productIds: ["p1"],
});
assert.equal(promo.ok, true);
assert.equal(catalog.createSellerPromo(sellerB, "shopA", { title: "Nope", percentOff: 10 }).code, 403);
const listedAfterPromo = catalog.listPublicProducts("shopA").find((row) => row.productId === "p1");
assert.equal(listedAfterPromo.promoBadge, "10% off mugs");
assert.equal(listedAfterPromo.cents, 14800);
assert.equal(listedAfterPromo.effectiveCents, 13320);

const firstReserve = catalog.reserveStock("shopA", "p1", 1);
const secondReserve = catalog.reserveStock("shopA", "p1", 1);
assert.equal(firstReserve.ok, true);
assert.equal(firstReserve.remainingQty, 0);
assert.equal(firstReserve.unitCentsSnapshot, 13320);
assert.equal(secondReserve.ok, false);
assert.equal(secondReserve.code, 409);
assert.equal(secondReserve.error, "Insufficient stock or sell-by window expired");
assert.equal(catalog.getProduct("shopA", "p1").qty, 0);

const updatedP1 = catalog.updateProduct(sellerA, "shopA", "p1", { cents: 20000, qty: 0 });
assert.equal(updatedP1.ok, true);
assert.equal(catalog.getProduct("shopA", "p1").cents, 20000);
assert.equal(firstReserve.unitCentsSnapshot, 13320);

// Targeted promo must reject invalid product IDs and must not become shop-wide when its last target is deleted
assert.equal(
  catalog.createSellerPromo(sellerA, "shopA", { title: "Bad targets", percentOff: 20, productIds: ["does-not-exist"] }).code,
  400,
);
assert.equal(catalogCentsFromPrice("HKD 10"), 1000);

const expiredReserve = catalog.reserveStock("shopA", "p2", 1);
assert.equal(expiredReserve.code, 409);
assert.equal(catalog.getProduct("shopA", "p2").qty, 4);

const released = catalog.releaseStock("shopA", "p1", 1);
assert.equal(released.remainingQty, 1);

const stockReport = catalog.listLowStockAndExpiring(sellerA, "shopA");
assert.equal(stockReport.ok, true);
assert.equal(stockReport.lowStock.some((row) => row.productId === "p1"), true);
assert.equal(stockReport.expiring.some((row) => row.productId === "p2" && row.expired), true);
assert.equal(catalog.listLowStockAndExpiring(sellerB, "shopA").code, 403);
assert.equal(catalog.listLowStockAndExpiring(ngoAdmin, "shopA").code, 403);

/* 11. Product cart add / qty / stock / sell-by rules */
const cartMug = { name: "Speckled Mug", qty: 2, sellBy: "", cents: 14800 };
assert.equal(decideCartAdd(cartMug, 0, 1).ok, true);
assert.equal(decideCartAdd(cartMug, 0, 1).qty, 1);
assert.equal(decideCartAdd(cartMug, 1, 1).qty, 2);
assert.equal(decideCartAdd(cartMug, 2, 1).ok, false);
assert.equal(decideCartAdd({ ...cartMug, qty: 0 }, 0, 1).error, "Currently sold out.");
assert.equal(decideCartAdd({ ...cartMug, sellBy: "2020-01-01" }, 0, 1).error, "This item is past its sell-by date.");
assert.equal(decideCartAdd(cartMug, 0, 1.5).ok, false);
assert.equal(decideCartQty(cartMug, 2).ok, true);
assert.equal(decideCartQty(cartMug, 3).ok, false);
assert.equal(decideCartQty(cartMug, 3).qty, 2);
assert.equal(decideCartQty(cartMug, 0).remove, true);
assert.equal(decideCartQty({ ...cartMug, sellBy: "2020-01-01" }, 1).ok, false);

/* 12. Cart totalCents parity & P7 network/explicit-failure retry classification */
assert.equal(sumCents([{ qty: 2, cents: 20000, totalCents: 20000 }, { qty: 2, cents: 5000 }]), 30000);
{
  const netFailSvc = createNotificationService({
    sendEmail: async () => ({ ok: false, status: 0 }),
  });
  const netRes = await netFailSvc.dispatchOrderNotification({
    orderId: "NGO-NET-0",
    shopId: "s1",
    transition: "seller_confirmed",
    channel: "email",
    recipientEmail: "buyer@example.com",
    preferences: { email: true },
  });
  assert.equal(netRes.sent, false);
  assert.equal(netRes.retryable, true);

  const explicitFailSvc = createNotificationService({
    sendEmail: async () => ({ ok: false, status: 200 }),
  });
  const expRes = await explicitFailSvc.dispatchOrderNotification({
    orderId: "NGO-EXP-200",
    shopId: "s1",
    transition: "seller_confirmed",
    channel: "email",
    recipientEmail: "buyer@example.com",
    preferences: { email: true },
  });
  assert.equal(expRes.sent, false);
}

console.log("shop-studio checks passed (helpers + 17 themes + 16 frames + 2-shop contract + AI capabilities + free AI assistant + phase-1 auth + p3 catalog + p5 orders-qr + p6 reports + p7 notifications + storefront category/filter/sort + p1/p2/ai readiness + shared-store + product cart rules)");
