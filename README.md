# Pre-Swap Check

**Is this Solana token safe to buy?** — a one-screen, plain-language safety check for
first-time Solana buyers. Paste a token address, get a verdict: **SAFE / CAUTION / AVOID**,
with every check explained in plain words.

Built for the **Long Tail hackathon (CoinGecko × Superteam)** — Consumer Apps track.
Submission deadline: **15 Dec 2026, 23:59 UTC** (16 Dec 06:59 WIB). Winners 22 Dec 2026.

## One user, one job

- **User:** a first-time Solana buyer.
- **Job:** "is this token safe to buy?"
- This is not a dashboard. One screen, one question, one answer — plus the reasons.

## How it works

1. The user pastes a Solana token mint address (or taps a sample: USDC, BONK, wrapped SOL).
2. `GET /api/check?address=...` fetches the token from the CoinGecko API:
   - **Market data** — name, symbol, price, market cap, FDV, 24h change, supply
     (`/coins/solana/contract/{address}` — works on the public API, no key).
   - **Onchain data** — pool liquidity, pool age, mint/freeze authority, holder spread
     (`/onchain/networks/solana/tokens/{address}` — requires an API key).
3. The deterministic verdict engine (`src/lib/verdict.ts`) scores 8 transparent checks
   and returns SAFE / CAUTION / AVOID. Every check is shown as its own row
   (pass / warning / failed / could not check) with a plain-language explanation.

## Verdict rules

Thresholds live in `THRESHOLDS` in `src/lib/verdict.ts` and are documented there.

| Check | Fail (AVOID) | Warning (CAUTION) |
|---|---|---|
| Mint authority | Creator can still print tokens | — |
| Freeze authority | Accounts can be frozen | — |
| Liquidity | Below $10,000 | Below $100,000 |
| Pool age | Under 1 day | Under 7 days |
| Market cap | Below $100,000 | Below $1,000,000 |
| 24h price change | — | Down 30% or more |
| Supply unlocked | — | FDV over 5× market cap |
| Holder spread | — | Top 10 hold over 50% |

**Honesty rule:** a check CoinGecko did not answer is shown as "could not check" —
never guessed. If any *core* check (mint, freeze, liquidity, pool age, market cap)
is unavailable, the verdict is capped at CAUTION. A token CoinGecko has never
listed gets CAUTION with "not listed" as the reason — unknown is not proof of a
scam, but it is not proof of safety either.

## How CoinGecko API is used

CoinGecko data is the core of the product — every number on screen comes from it:

- `GET /coins/solana/contract/{address}` — token identity, price, market cap, FDV,
  24h/7d change, total and circulating supply. (Public API, no key.)
- `GET /onchain/networks/solana/tokens/{address}` — pools (liquidity, pool age),
  token attributes. (Pro API — only when `COINGECKO_API_KEY` is set; the public
  API answers 401 for onchain endpoints, verified live 2026-12-04.)
- Solana network ID used for onchain queries: `solana`.
- Data is attributed wherever shown ("Data by CoinGecko", linked) per the
  [CoinGecko attribution guide](https://docs.coingecko.com/reference/attribution).

## Setup

```bash
npm install
npm run dev      # http://localhost:3000
```

Optional — unlock the on-chain checks (liquidity, pool age, mint/freeze authority):

```bash
cp .env.example .env   # then put your key in .env
```

| Variable | Required? | Notes |
|---|---|---|
| `COINGECKO_API_KEY` | No | Pro API key. When set, the app uses `pro-api.coingecko.com` and the onchain checks light up. When absent, it uses the public API and those checks show as unavailable. **Never commit a real key.** |

## Tests

```bash
npm test    # node:test — verdict engine (13 tests) + CoinGecko fetch layer (4 tests)
npm run build
```

## Project status

- [x] Scaffold, verdict engine, API route, UI, tests, live smoke test vs public API
- [ ] CoinGecko Analyst API key (Tally form, closes 12 Dec 2026 23:59 UTC) — unlocks onchain checks
- [ ] Public GitHub repo
- [ ] Deploy (Vercel)
- [ ] Demo video (≤ 3 min, real motion)
- [ ] Submit via Superteam Earn listing

## Notes for judges

- `src/lib/coingecko.ts` — data layer, public vs Pro endpoint selection, onchain parser.
- `src/lib/verdict.ts` — the whole verdict engine in one file, thresholds at the top.
- `src/app/api/check/route.ts` — the API route (60s cache per address, plain error messages).
- `test/` — unit tests with mocked data; no network needed to run them.
