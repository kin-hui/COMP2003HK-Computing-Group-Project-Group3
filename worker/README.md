# Free AI Proxy Worker (Optional Upgrade for Neighbour Studio)

Neighbour Studio's built-in AI Assistant (`shop-studio/modules/ai-assistant.js`) works **100% offline/free out of the box** on GitHub Pages with zero backend setup.

When you want natural-language LLM phrasing on top of the same safe `contracts/ai-capabilities.js` tool runner, deploy this free Cloudflare Worker (**HK$0/month**, works in Hong Kong without VPN):

## Deploy in 3 Commands

```bash
cd worker
npx wrangler login
# Choose ONE free provider:
# Option A (Groq free tier — recommended):
npx wrangler secret put GROQ_API_KEY
# Option B (Cloudflare Workers AI — uncomment [ai] in wrangler.toml)
npx wrangler deploy
```

Then set `window.NEIGHBOUR_AI_ENDPOINT = "https://neighbour-studio-ai-proxy.<your-subdomain>.workers.dev"` (or leave empty to use the instant local fallback).

## Privacy & Security Guarantees
- API keys live only in Cloudflare Worker Secrets — never in GitHub Pages JS.
- Only short queries + valid skin/frame IDs are sent to the LLM; **zero** buyer PII, addresses, receipts, or private seller orders ever leave the app.
- All product filtering, HKD integer-cent sales totals, and `role`/`shopId` authorization are enforced by `contracts/ai-capabilities.js`.
