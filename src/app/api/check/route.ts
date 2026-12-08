import { NextResponse } from "next/server";
import { fetchToken } from "@/lib/coingecko";
import { runVerdict } from "@/lib/verdict";

// GET /api/check?address=<solana mint>
// Returns the token's market data, onchain signals (when a CoinGecko API
// key is configured) and the plain-language verdict. No wallet, no signing,
// no funds move — this is a read-only check.
//
// Note (Next.js 16): no `export const dynamic` here — route handlers run
// at request time by default, and `dynamic` is incompatible with the
// cacheComponents config this scaffold uses.

// Tiny in-memory cache: the public CoinGecko API is rate-limited, and the
// same token gets checked repeatedly during a demo. 60 seconds is enough
// to be polite without going stale.
const cache = new Map<string, { at: number; body: unknown }>();
const CACHE_TTL_MS = 60_000;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const address = (url.searchParams.get("address") ?? "").trim();

  if (!address) {
    return NextResponse.json({ error: "Missing ?address= parameter." }, { status: 400 });
  }
  if (!BASE58.test(address)) {
    return NextResponse.json(
      {
        error:
          "That does not look like a Solana token address. A token address is 32–44 characters, letters and numbers only (no 0, O, I or l).",
      },
      { status: 400 },
    );
  }

  const cached = cache.get(address);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json(cached.body);
  }

  try {
    const { mode, market, onchain, onchainAvailable, authoritiesSource } = await fetchToken(address);
    const result = runVerdict({ market, onchain });
    const body = {
      address,
      token: market
        ? {
            id: market.id,
            name: market.name,
            symbol: market.symbol,
            rank: market.marketCapRank,
            priceUsd: market.priceUsd,
            marketCapUsd: market.marketCapUsd,
            fdvUsd: market.fdvUsd,
            change24hPct: market.change24hPct,
            change7dPct: market.change7dPct,
            totalSupply: market.totalSupply,
            circulatingSupply: market.circulatingSupply,
            imageThumb: market.imageThumb,
          }
        : null,
      onchain: onchain
        ? {
            liquidityUsd: onchain.liquidityUsd,
            poolAgeDays: onchain.poolAgeDays,
            mintAuthorityActive: onchain.mintAuthorityActive,
            freezeAuthorityActive: onchain.freezeAuthorityActive,
            top10HoldersShare: onchain.top10HoldersShare,
            topPoolName: onchain.topPoolName,
            note: onchain.note,
          }
        : null,
      verdict: result.verdict,
      summary: result.summary,
      checks: result.checks,
      dataSource: {
        coingecko: mode, // "public" (no key) or "pro" (COINGECKO_API_KEY set)
        onchain: onchainAvailable ? "available" : "unavailable",
        authorities: authoritiesSource, // "solana-rpc" when mint/freeze came from the chain
      },
      fetchedAt: new Date().toISOString(),
    };
    cache.set(address, { at: Date.now(), body });
    return NextResponse.json(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "UNKNOWN";
    if (msg === "RATE_LIMITED") {
      return NextResponse.json(
        { error: "CoinGecko is rate-limiting us right now. Please wait a minute and try again." },
        { status: 429 },
      );
    }
    return NextResponse.json(
      { error: "Could not reach CoinGecko. Check your connection and try again." },
      { status: 502 },
    );
  }
}
