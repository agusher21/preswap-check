# Pre-Swap Check — build notes (v1, 4 Dec 2026; v2, 8 Dec 2026)

## v2 — key landed, parser rewritten, contextual mint/freeze rule (8 Dec 2026)

- CoinGecko Analyst key ARRIVED by email (Brian, 2 Dec 2026; access to 31 Dec
  2026), verified live via the Pro API, set as `COINGECKO_API_KEY` in Vercel
  Production. Fresh production deploy reports `dataSource.coingecko: "pro"`.
- **Real Pro API shape (verified live 8 Dec 2026, NOT the documented shape):**
  token endpoint returns `attributes.total_reserve_in_usd` (string) and
  `relationships.top_pools` only — NO `relationships.pools`, NO `included`
  array. The v1 parser read those fields and found nothing, so liquidity /
  pool age came back null even in pro mode.
- **Pool age method:** oldest `pool_created_at` across pools-endpoint pages
  1–3 (max 60 pools). Top pools are polluted with brand-new spoof pools
  (STELLAR/USDC, $2.4B reserve, created the same day) — never use the top
  pool for age or liquidity. USDC oldest pool in the first 60: SOL/USDC,
  created 2026-05-01 (~221 days).
- **Mint/freeze authority:** CoinGecko's onchain endpoint exposes NO such
  fields, so they are read from the chain: Solana public RPC getAccountInfo
  on the mint, Mint layout (mintAuthority option bytes 0–3, freezeAuthority
  option bytes 46–49). Verified live 8 Dec 2026: USDC has BOTH authorities
  active; BONK has BOTH revoked. RPC failure → both null → verdict caps at
  CAUTION (never guessed). `/api/check` response `dataSource` now also
  carries `authorities: "solana-rpc"` when sourced.
- **Contextual mint/freeze rule (approved by Toni 8 Dec 2026):** active
  mint/freeze is FAIL only for a non-established token. Established =
  mcap >= $1B AND liquidity >= $1M AND oldest pool >= 90 days
  (THRESHOLDS.established*). For an established token, active authorities
  are warns flagged `issuerControl: true` — disclosed, never blocking SAFE
  on their own; any other warn still caps at CAUTION; a SAFE verdict with
  issuer-control warns discloses it in the summary. WHY: a stablecoin
  issuer minting against reserves is not the same risk as an anonymous dev
  minting a memecoin.
- Tests: 21/21 pass (16 verdict incl. established SAFE / established+warn
  CAUTION / small-token AVOID / established boundaries; 5 fetch-layer incl.
  a parser test on the real Pro shape). `npm run build` passes.
- Live verification after fresh deploy (8 Dec 2026 ~19:52 WIB, deployment
  preswap-check-adpgue41q, aliased to preswap-check-ten.vercel.app):
  USDC → **SAFE** (mode pro, onchain available, authorities solana-rpc;
  liquidity $298.04M, oldest pool 221.5 days, mint+freeze active with
  issuer-control warns, summary discloses issuer powers; holders
  unavailable, secondary only). BONK → **SAFE** as well, honestly earned,
  no threshold tuned for it: mcap $169.21M, liquidity $1.30M, oldest pool
  3.9 years, mint+freeze both revoked, 24h −0.8% — every check passes.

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
- `test/verdict.test.ts` (16 tests), `test/coingecko.test.ts` (5 tests) —
  Node 24 built-in runner, no extra test dependency.
- `README.md` (incl. "How CoinGecko API is used" section), `.env.example`,
  `.gitignore` covers `.env*`. No `.env` file exists; no keys anywhere.

## Test results (all verified 4 Dec 2026, ~12:55 WIB; v2 re-verified 8 Dec 2026)
- `npm test`: **21/21 pass** (16 verdict + 5 fetch-layer).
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
  actually carries mint/freeze authority fields. ANSWERED 8 Dec 2026: it
  does NOT — the parser now reads them from the Solana RPC instead, and the
  contextual mint/freeze rule (see v2 section) handles the USDC case.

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
1. ~~CoinGecko Analyst API key (Tally form SUBMITTED 4 Dec ~13:11 WIB) → unlocks onchain checks.~~ DONE 8 Dec 2026 — key arrived, set in Vercel Production, pro mode live, USDC reads SAFE.
2. ~~Public GitHub repo (fresh repo; nothing pushed).~~ DONE 4 Dec ~13:40 WIB — https://github.com/agusher21/preswap-check (PUBLIC, 2 commits, secret scan clean, .env.example force-added; no .env, no keys).
3. ~~Vercel deploy (public demo link for the submission).~~ DONE 4 Dec ~13:41 WIB — https://preswap-check-ten.vercel.app (production, scope tonibanzais-projects, no env vars). Verified live: page 200; /api/check USDC → CAUTION ($0.999056, mcap $68.23B, rank #4, onchain null, honest "no API key" summary); BONK → CAUTION ($177.4M, 24h −3.93%); "Data by CoinGecko" attribution present.
4. ~~Demo video ≤ 3 min (real motion, final-media gate).~~ DONE v1 4 Dec ~13:43 WIB — ~/workspace/long-tail-consumer-apps/preswap-check-demo-v1.mp4 (48.92s, 1280x720, h264+aac). Real-motion Playwright recording of the app (USDC + BONK checks, scrolling check list) + TTS narration in short human sentences + brown-noise room tone. Final-media check PASSED: no silence gaps ≥0.8s below −45dB; narration windows −17 to −19 dB, tone-only windows −29 to −31 dB; max −1.4 dB, no clipping.
   - RECORDING CAVEAT (honest): the VM's Chromium cannot tunnel through the egress proxy (verified with the binary directly: ERR_TUNNEL_CONNECTION_FAILED for http and https, with/without auth, IPv4 and IPv6 — while curl works). So v1 was recorded against a LOCAL production build of the exact same commit (same code, same build, real CoinGecko data via node fetch). Playwright video records the viewport only (no URL bar visible), and the live deployment was verified separately via curl. Re-record via the live browser if a live-URL take is wanted.
5. Submit via the Superteam Earn listing (deadline 16 Dec 06:59 WIB) — draft ready at ~/workspace/long-tail-consumer-apps/SUBMISSION-DRAFT.md. DO NOT submit or upload the video until the key lands and the post-key steps in the draft are done.
