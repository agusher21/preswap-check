# Pre-Swap Check — build notes (v1, 4 Dec 2026)

## What was built
Next.js 16.5.0 + TypeScript (App Router, Turbopack) at
`~/workspace/long-tail-consumer-apps/preswap-check/`.
One user (first-time Solana buyer), one job ("is this token safe to buy?").

- `src/lib/coingecko.ts` — data layer. Public API (`api.coingecko.com`) when no
  key; Pro API (`pro-api.coingecko.com`, `x-cg-pro-api-key` header) when
  `COINGECKO_API_KEY` is set. 60s in-memory cache per address in the route.
- `src/lib/verdict.ts` — deterministic verdict engine, 8 checks, thresholds in
  `THRESHOLDS` (documented in code + README). SAFE only when all core checks
  pass; any FAIL = AVOID; any WARN or unavailable core check = CAUTION.
- `src/app/api/check/route.ts` — GET /api/check?address=… (base58 validation,
  400/429/502 plain-language errors).
- `src/app/page.tsx` + `globals.css` — single screen: input, 3 sample chips
  (USDC / BONK / wSOL), verdict card, 4 key numbers, check-by-check list,
  "Data by CoinGecko" attribution, not-financial-advice footer.
- `test/verdict.test.ts` (12 tests), `test/coingecko.test.ts` (4 tests) —
  Node 24 built-in runner, no extra test dependency.
- `README.md` (incl. "How CoinGecko API is used" section), `.env.example`,
  `.gitignore` covers `.env*`. No `.env` file exists; no keys anywhere.

## Test results (all verified 4 Dec 2026, ~12:55 WIB)
- `npm test`: **16/16 pass** (12 verdict + 4 fetch-layer).
- `npm run build`: **passes** (Next 16.5.0, Turbopack).
- `npm run lint`: clean.
- Live smoke test vs production build (`npm start`, port 3100):
  - Page `/`: **200**, HTML contains title, samples, "Data by" attribution.
  - USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`): **CAUTION** —
    price $0.9991, mcap $68.24B, FDV $68.30B, 24h −0.02%, rank #4.
    Market-cap + 24h + supply checks pass; 5 onchain checks unavailable.
  - BONK (`DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`): **CAUTION** —
    rank #160, mcap $177.3M, 24h −3.2%. Same unavailable onchain checks.
  - Unknown mint (`1111…`): **CAUTION**, token null, "listed" check failed.
  - Invalid address: **400** with plain-language error. Missing param: **400**.
- Server stopped after testing (port 3100 closed). Dev server not left running.

## CRITICAL finding: public CoinGecko API cannot do the onchain checks
Verified live 4 Dec 2026 (~12:45 WIB):
- `GET /onchain/networks/solana/tokens/{address}` (and `/pools`) → **401**
  "Requests without API key are not allowed for this endpoint."
- `GET /coins/solana/contract/{address}` → **200, no key** (price, mcap, FDV,
  24h/7d change, supply, rank). `/simple/price`, `/search` also work keyless.
- So WITHOUT a key the app can provide: identity, price, market cap, FDV,
  24h change, supply ratio. It CANNOT provide: liquidity, pool age,
  mint/freeze authority, holder concentration. Those 5 checks render as
  "could not check" and cap the verdict at CAUTION — by design, never faked.
- Consequence for the demo: even USDC shows CAUTION today, with an honest
  explanation. Once the hackathon Analyst key arrives (Tally form, closes
  12 Dec 23:59 UTC), set `COINGECKO_API_KEY` and the onchain checks light up
  with no code change — USDC should then read SAFE.
- Open question for the key's arrival: whether the onchain token response
  actually carries mint/freeze authority fields. The parser looks for them
  defensively; if absent, those two checks stay "unavailable" even with a
  key (holders already marked unavailable — the endpoint exposes no holder
  breakdown). Re-verify live when the key lands.

## Build gotchas fixed (worth knowing)
- vitest 5.x conflicts with the scaffold's `@types/node@^20` (peer wants
  ^22/>=24) — used Node 24's built-in `node --test` instead, zero deps.
- Node ESM needs explicit `.ts` extensions on relative test imports.
- Next 16 + cacheComponents: `export const dynamic = "force-dynamic"` in a
  route handler FAILS the build — removed; handlers run per-request anyway.
- `next build` type-checks `test/` too — excluded via tsconfig.
- `pkill -f "next start"` SIGTERM'd my own exec (pattern matches own shell)
  — kill servers by PID, per the ops lesson.

## Still missing (next steps, need Toni's go)
1. CoinGecko Analyst API key (Tally form) → unlocks onchain checks.
2. Public GitHub repo (fresh repo; nothing pushed).
3. Vercel deploy (public demo link for the submission).
4. Demo video ≤ 3 min (real motion, final-media gate).
5. Submit via the Superteam Earn listing (deadline 16 Dec 06:59 WIB).
