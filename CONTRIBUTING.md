# Contributing — COMP2003HK Group 3

> For humans **and** AI coding agents (Cursor, Claude Code, Copilot, Codex, Windsurf).  
> Read [`AGENTS.md`](AGENTS.md) first, then your piece README under `modules/`.

## Who merges to `main`

| Who | How code reaches `main` |
| --- | --- |
| **Teammates (Members 2–4)** | Feature branch → Pull Request → **Lead (`kin-hui`) reviews and merges** |
| **Lead (Kenson / `kin-hui`)** | May push/merge directly from Lead sessions; **no teammate peer approval required** |

Teammates do **not** approve or merge PRs into `main`. **`main` is enforced by an active GitHub Branch Ruleset** (no direct pushes, force pushes, or deletions; 1 required approval + Code Owner `@kin-hui` review; Repository Admin `@kin-hui` bypass enabled). The Lead is the only human approver because shared contracts, privacy, money, and theme/frame rules are easy to break without the full project context.

## Teammate + AI agent workflow (mandatory)

1. **Read before editing**
   - [`AGENTS.md`](AGENTS.md)
   - Your piece: `modules/pN-*/README.md`
   - Shared contracts: [`contracts/types-and-events.js`](contracts/types-and-events.js)
2. **Branch from latest `main`**
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feat/<piece>-<short-topic>
   ```
   Examples: `feat/p3-sell-by`, `feat/p5-receipt-upload`, `feat/p8-abuse-inbox`
3. **Edit only owned files** for your piece. Do not change another piece’s modules, `web/*`, or Lead-owned shared files unless the Lead asked you to in the PR description.
4. **Run checks before every PR** (must exit `0`):
   ```bash
   node shop-studio/check.mjs
   ```
5. **Push branch and open a Pull Request** into `main`. Use the PR template. Assign / request review from **`kin-hui`**.
6. **Wait for Lead merge.** After merge, GitHub Pages redeploys automatically.

## Lead-owned / shared files (require Lead review)

Do not change these in a teammate PR without Lead agreement in the PR body:

- `contracts/types-and-events.js`, `contracts/ai-capabilities.js`
- `shop-studio/tokens.css`, `shop-studio/base.css`
- `shop-studio/studio.js` (shell / router / shared state)
- `shop-studio/modules/frames.js` (themes & frames — P2 / Lead)
- `AGENTS.md`, `CONTRIBUTING.md`, `.github/**`
- Anything under `web/*` (**never modify** — locked earlier mall demo)

## Hard product guardrails (agents must enforce)

- Money = **integer HKD cents** only (`centsFromPrice` / `formatHkd`). No float money math.
- DOM = `h()` / `textContent` only. No `innerHTML` with user data.
- Identity = immutable **`shopId`**. Slugs are public addresses; unknown/removed slug → Not Found.
- Privacy = NGO Admin never sees receipts, private orders, buyer lists, or seller earnings.
- Themes (`skin`) change mood only; frames (`frame`) change layout only. Do not couple them.
- **AI-Agent Readiness:** Follow [`docs/AI-AGENT-READINESS.md`](docs/AI-AGENT-READINESS.md). Use controlled `TAG_TAXONOMY` tags for product search and scoped capabilities in `contracts/ai-capabilities.js` (never DOM scraping). Every new feature must declare a tested capability or **`not agent-exposed`** in its piece README.
- Zero build step for the frontend prototype. No unapproved bundlers or secret keys in client JS.

## What “done” means for a teammate PR

- [ ] `node shop-studio/check.mjs` passes
- [ ] Only owned piece files changed (or Lead-approved shared changes listed in PR)
- [ ] PR describes: piece ID, what changed, how to test, risks
- [ ] Live buyer/`#/shop/<slug>` behaviour still respects draft vs published rules where relevant
- [ ] Requested review from **`kin-hui`**

## Commit Message Practice (Helpful Guideline, Especially for AI Agents)

To make it easy to track what changed in `git log --oneline` without slowing teammates down:

- **Clear descriptions over rigid rules** — write a short, specific commit message describing what changed (e.g., `feat(p4): add stock decrement lock`, `adding more variation of colors and layouts`, `fix(themes): match Water starter photos`) rather than vague messages like `update` or `wip`.
- **No need for 1 commit per tiny action** — group related edits naturally into a commit that makes sense for the task; AI agents should follow this practice automatically.
- **Quick sanity check** — run `node shop-studio/check.mjs` before pushing code changes.

## Asking the Lead for help

Ping **`kin-hui`** on the PR with:

1. Branch or PR link  
2. Piece ID (`P3` … `P8`)  
3. What you changed and how you tested  
4. Any shared-file touch you need approved  

The Lead may use their own Cursor session to review, request fixes, commit follow-ups, and merge.
