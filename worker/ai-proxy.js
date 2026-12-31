/**
 * Free AI Proxy + Shared Published-Shop KV Store — Cloudflare Worker (HK$0/month)
 *
 * Works in Hong Kong without VPN using:
 * 1. AI Intent Proxy (POST /): Cloudflare Workers AI (`env.AI`) OR Groq Free Tier (`env.GROQ_API_KEY`).
 * 2. Shared Published-Shop Store (GET/PUT/DELETE /api/published-shops): Cloudflare KV (`env.PUBLISHED_SHOPS`)
 *    so external customers in separate browsers immediately see published shops at #/shop/<slug>.
 *
 * SECURITY:
 * - Never receives or stores customer PII, phone numbers, addresses, private receipts, or seller sales.
 * - Strips any private fields before persisting published storefront snapshots.
 * - Optional write protection via `env.PUBLISH_API_TOKEN` with constant-time comparison.
 */

const ALLOWED_ORIGINS = new Set([
  "https://kin-hui.github.io",
  "http://localhost:8767",
  "http://127.0.0.1:8767",
]);

const MAX_SNAPSHOT_BYTES = 250 * 1024;
const PRIVATE_KEYS = new Set(["sales", "orders", "pendingOrders", "receipts", "buyerId", "contact", "address"]);

const SYSTEM_PROMPT = `You are a strict JSON intent parser for 2003 NGO Neighbour Studio.
Return ONLY valid JSON with no markdown fences and no extra text.
For mode="customer", return:
{"tags":["valid_tag"],"maxPriceCents":null,"text":""}
For mode="seller", return:
{"wantsStock":false,"wantsSales":false,"wantsBuild":false,"skin":"","frame":"","draftStory":""}
Only choose skin from validSkins and frame from validFrames. Never invent prices or products.`;

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : "https://kin-hui.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Publish-Token",
    "Cache-Control": "no-store",
  };
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function requireWriteAuth(request, env) {
  // Fail closed: require PUBLISH_API_TOKEN secret to be configured for remote KV writes
  if (!env.PUBLISH_API_TOKEN) return { ok: false, status: 503, error: "Publish write token not configured" };
  const provided = request.headers.get("X-Publish-Token") || "";
  if (!timingSafeEqualStr(provided, String(env.PUBLISH_API_TOKEN))) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true };
}

function sanitizePublishedSnapshot(raw, shopId) {
  const slug = typeof raw?.slug === "string" ? raw.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "") : "";
  if (!slug || slug.length > 40) return null;
  const clean = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (!PRIVATE_KEYS.has(k)) clean[k] = v;
  }
  clean.shopId = shopId;
  clean.slug = slug;
  clean.active = true;
  clean.updatedAt = new Date().toISOString();
  return clean;
}

async function handlePublishedShops(request, env, url, headers) {
  const kv = env.PUBLISHED_SHOPS;
  if (!kv) {
    return Response.json({ error: "Published-shop KV store not bound" }, { status: 503, headers });
  }

  const path = url.pathname.replace(/\/+$/, "");

  // GET /api/published-shops
  if (request.method === "GET" && path === "/api/published-shops") {
    const listed = await kv.list({ prefix: "shop:" });
    const shops = [];
    for (const key of listed.keys) {
      const snap = await kv.get(key.name, "json");
      if (snap && snap.active !== false) shops.push(snap);
    }
    return Response.json({ shops }, { status: 200, headers });
  }

  // GET /api/published-shops/by-slug/:slug
  const bySlugMatch = path.match(/^\/api\/published-shops\/by-slug\/([a-z0-9-]{1,40})$/i);
  if (request.method === "GET" && bySlugMatch) {
    const slug = bySlugMatch[1].toLowerCase();
    const shopId = await kv.get(`slug:${slug}`);
    if (!shopId) return Response.json({ error: "Shop not found" }, { status: 404, headers });
    const snap = await kv.get(`shop:${shopId}`, "json");
    if (!snap || snap.active === false || snap.slug !== slug) {
      return Response.json({ error: "Shop not found" }, { status: 404, headers });
    }
    return Response.json({ shop: snap }, { status: 200, headers });
  }

  // PUT / DELETE /api/published-shops/:shopId
  const byIdMatch = path.match(/^\/api\/published-shops\/([a-zA-Z0-9_-]{1,64})$/);
  if (!byIdMatch) {
    return Response.json({ error: "Not found" }, { status: 404, headers });
  }
  const shopId = byIdMatch[1];

  if (request.method === "PUT") {
    const auth = requireWriteAuth(request, env);
    if (!auth.ok) {
      return Response.json({ error: auth.error }, { status: auth.status, headers });
    }
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).length > MAX_SNAPSHOT_BYTES) {
      return Response.json({ error: "Snapshot too large" }, { status: 413, headers });
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400, headers });
    }
    const clean = sanitizePublishedSnapshot(parsed, shopId);
    if (!clean) {
      return Response.json({ error: "Invalid shop snapshot or slug" }, { status: 400, headers });
    }
    const claimedOwner = await kv.get(`slug:${clean.slug}`);
    if (claimedOwner && claimedOwner !== shopId) {
      return Response.json({ error: "Slug already claimed by another shop" }, { status: 409, headers });
    }
    const existing = await kv.get(`shop:${shopId}`, "json");
    if (existing && existing.slug && existing.slug !== clean.slug) {
      await kv.delete(`slug:${existing.slug}`);
    }
    await kv.put(`shop:${shopId}`, JSON.stringify(clean));
    await kv.put(`slug:${clean.slug}`, shopId);
    return Response.json({ ok: true, shop: clean }, { status: 200, headers });
  }

  if (request.method === "DELETE") {
    const auth = requireWriteAuth(request, env);
    if (!auth.ok) {
      return Response.json({ error: auth.error }, { status: auth.status, headers });
    }
    const existing = await kv.get(`shop:${shopId}`, "json");
    if (existing && existing.slug) {
      await kv.delete(`slug:${existing.slug}`);
    }
    await kv.delete(`shop:${shopId}`);
    return Response.json({ ok: true, removed: shopId }, { status: 200, headers });
  }

  return Response.json({ error: "Method not allowed" }, { status: 405, headers });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/published-shops")) {
      return handlePublishedShops(request, env, url, headers);
    }

    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400, headers });
    }

    const mode = body.mode === "seller" ? "seller" : "customer";
    const query = String(body.query || "").trim().slice(0, 300);
    if (!query) {
      return Response.json({ error: "Empty query" }, { status: 400, headers });
    }

    const userPrompt = JSON.stringify({
      mode,
      query,
      validSkins: Array.isArray(body.validSkins) ? body.validSkins.slice(0, 25) : [],
      validFrames: Array.isArray(body.validFrames) ? body.validFrames.slice(0, 25) : [],
    });

    try {
      let rawText = "";

      if (env.GROQ_API_KEY) {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.GROQ_API_KEY}`,
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            temperature: 0.1,
            max_tokens: 220,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: userPrompt },
            ],
          }),
        });
        if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
        const data = await res.json();
        rawText = data?.choices?.[0]?.message?.content || "{}";
      } else if (env.AI) {
        const out = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
          max_tokens: 220,
          temperature: 0.1,
        });
        rawText = out?.response || "{}";
      } else {
        return Response.json({ error: "No free AI provider configured" }, { status: 503, headers });
      }

      const parsed = JSON.parse(rawText);
      return Response.json(parsed, { status: 200, headers });
    } catch {
      // Frontend automatically falls back to local deterministic parser
      return Response.json({ fallback: true }, { status: 502, headers });
    }
  },
};
