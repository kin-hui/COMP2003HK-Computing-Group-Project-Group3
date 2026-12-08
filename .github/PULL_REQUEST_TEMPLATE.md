## Summary
- Piece: P? (e.g. P3 Catalog / Stock)
- Owner: Member ?
- What changed:

## How to test
- [ ] `node shop-studio/check.mjs` passed
- [ ] Local preview steps (commands / URLs / clicks):

## Guardrails checked
- [ ] Did not modify `web/*`
- [ ] Did not change Lead-owned shared contracts/shell/tokens unless Lead agreed below
- [ ] Money stays integer HKD cents; no `innerHTML` with user input
- [ ] NGO privacy boundary respected (no admin access to receipts / private sales)
- [ ] AI-agent readiness declared (registered + tested capability in `contracts/ai-capabilities.js`, or marked `not agent-exposed` in piece README)

## Shared files touched (if any)
- List paths, or write `none`:

## Reviewer
- Request review from **@kin-hui** only (Lead merges to `main`)
