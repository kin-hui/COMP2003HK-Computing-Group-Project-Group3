/**
 * Optional Free AI Proxy — Cloudflare Worker (HK$0/month)
 *
 * Works in Hong Kong without VPN using EITHER:
 * 1. Cloudflare Workers AI binding (`env.AI` — 10,000 free neurons/day), OR
 * 2. Groq Free Tier (`env.GROQ_API_KEY` — fast Llama-3.3-70B JSON mode).
 *
 * SECURITY:
 * - Never receives customer PII, phone numbers, addresses, or payment receipts.
 * - Never calculates HKD totals or enforces permissions (contracts/ai-capabilities.js does that).
 * - Only translates a short English prompt into strict JSON intent.
 */

const ALLOWED_ORIGINS = new Set([
  "https://kin-hui.github.io",
  "http://localhost:8767",
  "http://127.0.0.1:8767",
]);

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
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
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
