// CoinGecko data layer for Pre-Swap Check.
//
// Two modes, chosen by environment — never by hardcoded keys:
//   - COINGECKO_API_KEY set    -> Pro API (https://pro-api.coingecko.com/api/v3)
//     with `x-cg-pro-api-key` header. Onchain endpoints (pools, liquidity,
//     pool age, token attributes) are available.
//   - No key                    -> Public API (https://api.coingecko.com/api/v3).
//     Market data works. Onchain endpoints answer 401 without a key
//     (verified live 2026-12-04), so those signals come back unavailable
//     and the verdict engine caps the verdict at CAUTION — never faked.
//
// The hackathon Analyst key (requested via the Tally form, closes 12 Dec
// 2026 23:59 UTC) is a Pro key: drop it in .env as COINGECKO_API_KEY and
// the onchain checks light up with no code change.

export interface TokenMarket {
  id: string;
  name: string;
  symbol: string;
  marketCapRank: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  totalSupply: number | null;
  circulatingSupply: number | null;
  imageThumb: string | null;
}

export interface TokenOnchain {
  /** Best pool liquidity in USD (largest pool by reserve). null = unknown. */
  liquidityUsd: number | null;
  /** Age of the oldest pool in days. null = unknown. */
  poolAgeDays: number | null;
  /** True if the token creator can still mint new tokens. null = unknown. */
  mintAuthorityActive: boolean | null;
  /** True if someone can freeze holder accounts. null = unknown. */
  freezeAuthorityActive: boolean | null;
  /** Share of supply held by the top 10 holders (0..1). null = unknown. */
  top10HoldersShare: number | null;
  /** Name of the largest pool, e.g. "Raydium". */
  topPoolName: string | null;
  /** Raw note for debugging (which fields were missing). */
  note: string;
}

export type DataMode = "public" | "pro";

export interface FetchResult {
  mode: DataMode;
  market: TokenMarket | null; // null when CoinGecko has no listing for the mint
  onchain: TokenOnchain | null; // null when onchain data is unavailable
  onchainAvailable: boolean;
}

const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const UA = "PreSwapCheck/0.1 (Long Tail hackathon entry; contact: tonibanzai05@gmail.com)";

function baseAndHeaders(): { base: string; headers: Record<string, string>; mode: DataMode } {
  const key = process.env.COINGECKO_API_KEY;
  if (key) {
    return { base: PRO_BASE, headers: { "x-cg-pro-api-key": key, "User-Agent": UA }, mode: "pro" };
  }
  return { base: PUBLIC_BASE, headers: { "User-Agent": UA }, mode: "public" };
}

async function cgFetch(path: string): Promise<{ status: number; json: unknown }> {
  const { base, headers } = baseAndHeaders();
  const res = await fetch(`${base}${path}`, { headers, cache: "no-store" });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** Market data for a Solana mint via /coins/solana/contract/{address}. Works without a key. */
export async function fetchTokenMarket(mint: string): Promise<TokenMarket | null> {
  const { status, json } = await cgFetch(
    `/coins/solana/contract/${encodeURIComponent(mint)}`,
  );
  if (status === 404) return null; // CoinGecko has no listing for this mint
  if (status === 429) throw new Error("RATE_LIMITED");
  if (status !== 200 || typeof json !== "object" || json === null) {
    throw new Error(`COINGECKO_ERROR_${status}`);
  }
  const d = json as Record<string, unknown>;
  const md = (d.market_data ?? {}) as Record<string, unknown>;
  const price = md.current_price as Record<string, number> | undefined;
  const mcap = md.market_cap as Record<string, number> | undefined;
  const fdv = md.fully_diluted_valuation as Record<string, number> | undefined;
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    id: String(d.id ?? ""),
    name: String(d.name ?? ""),
    symbol: String(d.symbol ?? "").toUpperCase(),
    marketCapRank: num(d.market_cap_rank),
    priceUsd: num(price?.usd),
    marketCapUsd: num(mcap?.usd),
    fdvUsd: num(fdv?.usd),
    change24hPct: num(md.price_change_percentage_24h),
    change7dPct: num(md.price_change_percentage_7d),
    totalSupply: num(md.total_supply),
    circulatingSupply: num(md.circulating_supply),
    imageThumb: typeof d.image === "object" && d.image !== null
      ? String((d.image as Record<string, unknown>).thumb ?? "") || null
      : null,
  };
}

/**
 * Onchain data via /onchain/networks/solana/tokens/{address}.
 * Requires an API key: the public API answers 401 for onchain endpoints.
 * Returns null when no key is configured (caller marks checks unavailable).
 *
 * The onchain response shape (per CoinGecko docs) carries token attributes
 * and a `relationships.pools` list. We read liquidity + pool age from the
 * largest pool. Mint/freeze authority and holder concentration are NOT
 * fields the onchain token endpoint exposes as of Dec 2026, so they stay
 * null (unavailable) unless the response carries them — the parser looks
 * for them defensively and only trusts explicit values.
 */
export async function fetchTokenOnchain(mint: string): Promise<TokenOnchain | null> {
  const { mode } = baseAndHeaders();
  if (mode === "public") return null;
  const { status, json } = await cgFetch(
    `/onchain/networks/solana/tokens/${encodeURIComponent(mint)}`,
  );
  if (status === 404) return null;
  if (status === 429) throw new Error("RATE_LIMITED");
  if (status !== 200 || typeof json !== "object" || json === null) {
    throw new Error(`COINGECKO_ERROR_${status}`);
  }
  const data = (json as Record<string, unknown>).data as Record<string, unknown> | undefined;
  if (!data) return null;
  const attrs = (data.attributes ?? {}) as Record<string, unknown>;
  const rels = (data.relationships ?? {}) as Record<string, unknown>;
  const pools = (rels.pools as Record<string, unknown> | undefined)?.data as
    | Array<Record<string, unknown>>
    | undefined;

  // Pools live in the `included` array of the same response (JSON:API).
  const included = ((json as Record<string, unknown>).included ?? []) as Array<
    Record<string, unknown>
  >;
  let liquidityUsd: number | null = null;
  let poolAgeDays: number | null = null;
  let topPoolName: string | null = null;
  const missing: string[] = [];
  if (pools && pools.length > 0) {
    const poolAttrs = included
      .filter((i) => i.type === "pool")
      .map((i) => (i.attributes ?? {}) as Record<string, unknown>);
    let best: Record<string, unknown> | null = null;
    let bestLiq = -1;
    let oldest: number | null = null;
    for (const p of poolAttrs) {
      const liq = typeof p.reserve_in_usd === "number" ? p.reserve_in_usd : 0;
      if (liq > bestLiq) {
        bestLiq = liq;
        best = p;
      }
      const created = typeof p.pool_created_at === "string" ? Date.parse(p.pool_created_at) : NaN;
      if (!Number.isNaN(created) && (oldest === null || created < oldest)) oldest = created;
    }
    if (best) {
      liquidityUsd = bestLiq >= 0 ? bestLiq : null;
      topPoolName = typeof best.name === "string" ? best.name : null;
    }
    if (oldest !== null) poolAgeDays = (Date.now() - oldest) / 86_400_000;
  } else {
    missing.push("pools");
  }

  // Mint / freeze authority: look for explicit fields; absent = unknown.
  const boolOrNull = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
  const mintAuthorityActive = boolOrNull(
    attrs.mint_authority ?? attrs.mint_authority_active ?? (attrs as Record<string, unknown>).mintAuthority,
  );
  const freezeAuthorityActive = boolOrNull(
    attrs.freeze_authority ?? attrs.freeze_authority_active ?? (attrs as Record<string, unknown>).freezeAuthority,
  );
  if (mintAuthorityActive === null) missing.push("mint_authority");
  if (freezeAuthorityActive === null) missing.push("freeze_authority");
  missing.push("top10_holders"); // onchain token endpoint exposes no holder breakdown

  return {
    liquidityUsd,
    poolAgeDays,
    mintAuthorityActive,
    freezeAuthorityActive,
    top10HoldersShare: null,
    topPoolName,
    note: missing.length > 0 ? `unavailable from CoinGecko onchain API: ${missing.join(", ")}` : "all signals present",
  };
}

export async function fetchToken(mint: string): Promise<FetchResult> {
  const { mode } = baseAndHeaders();
  const market = await fetchTokenMarket(mint);
  let onchain: TokenOnchain | null = null;
  if (mode === "pro") {
    try {
      onchain = await fetchTokenOnchain(mint);
    } catch {
      onchain = null; // onchain failure must not kill the market-data verdict
    }
  }
  return { mode, market, onchain, onchainAvailable: onchain !== null };
}
