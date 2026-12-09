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
   - **Onchain data** — pool liquidity and pool age
     (`/onchain/networks/solana/tokens/{address}` for total reserve, plus
     `/onchain/networks/solana/tokens/{address}/pools` for the oldest pool —
     requires an API key) and mint/freeze authority, read from the Solana
     chain itself (public RPC, no key) because CoinGecko does not expose
     those fields.
3. The deterministic verdict engine (`src/lib/verdict.ts`) scores 8 transparent checks
   and returns SAFE / CAUTION / AVOID. Every check is shown as its own row
   (pass / warning / failed / could not check) with a plain-language explanation.

## Screenshots

Stills from the demo video (real checks, live data, 8 Dec 2026):

![USDC reads SAFE](public/screenshots/usdc-safe.png)
*USDC — SAFE. $69.52B market cap, $297M pool liquidity, pool 7.4 months old. Issuer mint/freeze shown as warnings, not hidden.*

![BONK reads SAFE](public/screenshots/bonk-safe.png)
*BONK — SAFE. Mint and freeze both revoked, pool 3.9 years old.*

![Unknown token reads CAUTION](public/screenshots/unknown-caution.png)
*An address CoinGecko has never listed — CAUTION, "not listed", no guessing.*

## Verdict rules

Thresholds live in `THRESHOLDS` in `src/lib/verdict.ts` and are documented there.

| Check | Fail (AVOID) | Warning (CAUTION) |
|---|---|---|
| Mint authority | Creator can still print tokens (small token) | Active, but token is established (see below) |
| Freeze authority | Accounts can be frozen (small token) | Active, but token is established (see below) |
| Liquidity | Below $10,000 | Below $100,000 |
| Pool age | Under 1 day | Under 7 days |
| Market cap | Below $100,000 | Below $1,000,000 |
| 24h price change | — | Down 30% or more |
| Supply unlocked | — | FDV over 5× market cap |
| Holder spread | — | Top 10 hold over 50% |

**Contextual mint/freeze rule (added 8 Dec 2026):** a stablecoin issuer
minting against reserves is not the same risk as an anonymous dev minting a
memecoin. So an active mint/freeze authority is a FAIL only for a
non-established token. A token counts as **established** when its market cap
is at least **$1B** AND its liquidity is at least **$1M** AND its oldest pool
is at least **90 days** old. For an established token, an active authority is
a warning flagged as issuer control — the power is real and shown on the
check, with an explanation that it is normal issuer operation — but it does
not by itself block a SAFE verdict. Any *other* warning still caps the
verdict at CAUTION, and a SAFE verdict that carries issuer-control warnings
says so in its summary. Verified live 8 Dec 2026: USDC (established) has
both authorities active and reads SAFE; BONK has both revoked.

**Honesty rule:** a check CoinGecko did not answer is shown as "could not check" —
never guessed. If any *core* check (mint, freeze, liquidity, pool age, market cap)
is unavailable, the verdict is capped at CAUTION. A token CoinGecko has never
listed gets CAUTION with "not listed" as the reason — unknown is not proof of a
scam, but it is not proof of safety either.

## How CoinGecko API is used

CoinGecko data is the core of the product — every number on screen comes from it:

- `GET /coins/solana/contract/{address}` — token identity, price, market cap, FDV,
  24h/7d change, total and circulating supply. (Public API, no key.)
- `GET /onchain/networks/solana/tokens/{address}` — total reserve across
  pools (`total_reserve_in_usd`). (Pro API — only when `COINGECKO_API_KEY`
  is set; the public API answers 401 for onchain endpoints, verified live
  2026-12-04.)
- `GET /onchain/networks/solana/tokens/{address}/pools?page=N` — pool list
  (pages 1–3, max 60 pools) with `pool_created_at`, `reserve_in_usd` and
  `name`. Pool age is the OLDEST pool in those pages: the top pools are
  polluted with brand-new spoof pools, so the largest pool is never used
  for age. (Pro API, same key requirement; shape verified live 2026-12-08.)
- Solana public RPC `getAccountInfo` on the mint (free, no key) — mint and
  freeze authority, read from the 82-byte mint account. CoinGecko's onchain
  endpoint does not expose these fields (verified live 2026-12-08). If the
  RPC call fails, both read as unknown and the verdict caps at CAUTION.
- Solana network ID used for onchain queries: `solana`.
- Data is attributed wherever shown ("Data by CoinGecko", linked) per the
  [CoinGecko attribution guide](https://docs.coingecko.com/reference/attribution).

## How Solana is used

- Every token checked is a Solana mint address; the app only accepts Solana
  addresses and all onchain queries use Solana network ID `solana`.
- Mint and freeze authority are read from the Solana chain itself via the
  public RPC `getAccountInfo` on the mint account (free, no key) — CoinGecko
  does not expose these fields, so the chain is the source of truth.
- Pool liquidity and pool age come from CoinGecko's onchain endpoints on the
  Solana network; pool age is the OLDEST pool, because the top pools are
  polluted with brand-new spoof pools.
- No wallet connection, no transaction, no signing — the app reads public
  Solana data only.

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
npm test    # node:test — verdict engine (16 tests) + CoinGecko fetch layer (5 tests)
npm run build
```

## Project status

- [x] Scaffold, verdict engine, API route, UI, tests, live smoke test vs public API
- [x] CoinGecko Analyst API key — arrived by email 8 Dec 2026 (Brian, CoinGecko; access to 31 Dec 2026), set as `COINGECKO_API_KEY` in Vercel Production; live API reports mode `pro`
- [x] Onchain parser rewritten to the real Pro API shape + mint/freeze from Solana RPC + contextual mint/freeze rule (8 Dec 2026) — USDC reads SAFE live
- [x] Public GitHub repo — https://github.com/agusher21/preswap-check (4 Dec 2026)
- [x] Deploy (Vercel) — https://preswap-check-ten.vercel.app (production, verified live 4 Dec 2026)
- [x] Demo video v1 (≤ 3 min, real motion) — `../preswap-check-demo-v1.mp4` (48.92s, final-media check passed; recorded in public mode — re-record after the key lands, do NOT upload v1)
- [ ] Submit via Superteam Earn listing (draft: `../SUBMISSION-DRAFT.md`)

## Notes for judges

- `src/lib/coingecko.ts` — data layer, public vs Pro endpoint selection, onchain parser.
- `src/lib/verdict.ts` — the whole verdict engine in one file, thresholds at the top.
- `src/app/api/check/route.ts` — the API route (60s cache per address, plain error messages).
- `test/` — unit tests with mocked data; no network needed to run them.
