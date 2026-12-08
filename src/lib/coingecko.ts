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
//
// REAL onchain response shape (verified live against the Pro API, 8 Dec 2026):
//   - GET /onchain/networks/solana/tokens/{mint} returns `data.attributes`
//     with `total_reserve_in_usd` (string) and `relationships.top_pools`
//     (ids only). There is NO `relationships.pools` list and NO `included`
//     array — an earlier parser that read those fields found nothing.
//   - GET /onchain/networks/solana/tokens/{mint}/pools?page=N returns up
//     to 20 pools per page with `pool_created_at`, `reserve_in_usd` and
//     `name`. Pool age is the OLDEST pool across pages 1-3 (max 60 pools):
//     the top pools are polluted with brand-new spoof pools (e.g. a
//     STELLAR/USDC pool with a $2.4B reserve created the same day), so the
//     largest/top pool must NEVER be used for age or liquidity.
//   - Mint/freeze authority is NOT a field the onchain token endpoint
//     exposes at all, so those two signals are read from the chain itself:
//     Solana public RPC getAccountInfo on the mint (see
//     fetchMintAuthorities). Verified live 8 Dec 2026: USDC has BOTH
//     authorities active; BONK has BOTH revoked.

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
  /** Total reserve across all pools for this token, in USD. null = unknown.
   *  Read from `total_reserve_in_usd` on the onchain token endpoint. */
  liquidityUsd: number | null;
  /** Age of the OLDEST pool in days (first 60 pools). null = unknown.
   *  Never the top pool: top pools are polluted with brand-new spoof pools. */
  poolAgeDays: number | null;
  /** True if the token creator can still mint new tokens. null = unknown.
   *  Read from the Solana chain (see fetchMintAuthorities), NOT CoinGecko. */
  mintAuthorityActive: boolean | null;
  /** True if someone can freeze holder accounts. null = unknown.
   *  Read from the Solana chain (see fetchMintAuthorities), NOT CoinGecko. */
  freezeAuthorityActive: boolean | null;
  /** Share of supply held by the top 10 holders (0..1). null = unknown. */
  top10HoldersShare: number | null;
  /** Name of the largest-reserve pool, e.g. "SOL / USDC". */
  topPoolName: string | null;
  /** Raw note for debugging (which fields were missing). */
  note: string;
}

export type DataMode = "public" | "pro";

/** Where the mint/freeze authority signals came from, if anywhere. */
export type AuthoritiesSource = "solana-rpc" | "unavailable";

export interface FetchResult {
  mode: DataMode;
  market: TokenMarket | null; // null when CoinGecko has no listing for the mint
  onchain: TokenOnchain | null; // null when onchain data is unavailable
  onchainAvailable: boolean;
  authoritiesSource: AuthoritiesSource;
}

const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const SOLANA_RPC = "https://api.mainnet-beta.solana.com";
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

/** Parse a CoinGecko numeric field, which may be a number or a numeric string. */
function parseNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Pool list for a token, pages 1-3 of the pools endpoint (max 60 pools).
 * Each pool carries `pool_created_at`, `reserve_in_usd` and `name`.
 * A 404 page means "no more pools" and counts as empty; any other
 * failure throws, so a verdict is never built on a partial pool list.
 */
async function fetchPoolsPages(mint: string): Promise<Array<Record<string, unknown>>> {
  const pages = await Promise.all(
    [1, 2, 3].map(async (page) => {
      const { status, json } = await cgFetch(
        `/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=${page}`,
      );
      if (status === 404) return [];
      if (status === 429) throw new Error("RATE_LIMITED");
      if (status !== 200 || typeof json !== "object" || json === null) {
        throw new Error(`COINGECKO_ERROR_${status}`);
      }
      const data = (json as Record<string, unknown>).data;
      return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    }),
  );
  return pages.flat();
}

/**
 * Mint / freeze authority straight from the Solana chain.
 *
 * CoinGecko's onchain endpoint does not expose these fields (verified live
 * 8 Dec 2026), so they are read from the mint account itself via the free
 * public Solana RPC — no key, read-only getAccountInfo. Mint account
 * layout (82 bytes): mintAuthority is a COption at bytes 0-3 (u32 tag,
 * 1 = present, pubkey at 4-35); freezeAuthority is a COption at bytes
 * 46-49. Any failure (network, bad response, no account, short data)
 * returns null for both — never guessed.
 */
async function fetchMintAuthorities(mint: string): Promise<{
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
}> {
  const none = { mintAuthorityActive: null, freezeAuthorityActive: null };
  try {
    const res = await fetch(SOLANA_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getAccountInfo",
        params: [mint, { encoding: "base64" }],
      }),
      cache: "no-store",
    });
    if (!res.ok) return none;
    const json = (await res.json()) as Record<string, unknown>;
    const value = (json.result as Record<string, unknown> | null)?.value as
      | Record<string, unknown>
      | null;
    if (!value) return none;
    const data = value.data as [string, string] | undefined;
    if (!Array.isArray(data) || typeof data[0] !== "string") return none;
    const raw = Buffer.from(data[0], "base64");
    if (raw.length < 82) return none;
    return {
      mintAuthorityActive: raw.readUInt32LE(0) === 1,
      freezeAuthorityActive: raw.readUInt32LE(46) === 1,
    };
  } catch {
    return none;
  }
}

/**
 * Onchain data, from the real Pro API shape (verified live 8 Dec 2026).
 * Requires an API key: the public API answers 401 for onchain endpoints.
 * Returns null when no key is configured (caller marks checks unavailable).
 *
 *   - Liquidity: `total_reserve_in_usd` from the token endpoint.
 *   - Pool age: oldest `pool_created_at` across pools pages 1-3.
 *   - Mint/freeze authority: from the Solana RPC (see above).
 *   - Holder spread: no CoinGecko onchain endpoint exposes a holder
 *     breakdown as of Dec 2026, so it stays null (unavailable).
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

  // Liquidity: total reserve across all pools for this token.
  const liquidityUsd = parseNum(attrs.total_reserve_in_usd);

  // Pool age + top pool name from the pools endpoint (pages 1-3).
  // Age uses the OLDEST pool, never the top pool (spoof pools are new).
  const pools = await fetchPoolsPages(mint);
  let poolAgeDays: number | null = null;
  let topPoolName: string | null = null;
  let bestLiq = -1;
  let oldest: number | null = null;
  for (const pool of pools) {
    const pAttrs = (pool.attributes ?? {}) as Record<string, unknown>;
    const liq = parseNum(pAttrs.reserve_in_usd) ?? 0;
    if (liq > bestLiq) {
      bestLiq = liq;
      topPoolName = typeof pAttrs.name === "string" ? pAttrs.name : null;
    }
    const created = typeof pAttrs.pool_created_at === "string" ? Date.parse(pAttrs.pool_created_at) : NaN;
    if (!Number.isNaN(created) && (oldest === null || created < oldest)) oldest = created;
  }
  if (oldest !== null) poolAgeDays = (Date.now() - oldest) / 86_400_000;

  const authorities = await fetchMintAuthorities(mint);

  const missing: string[] = [];
  if (liquidityUsd === null) missing.push("liquidity");
  if (poolAgeDays === null) missing.push("pool_age");
  if (authorities.mintAuthorityActive === null) missing.push("mint_authority (Solana RPC)");
  if (authorities.freezeAuthorityActive === null) missing.push("freeze_authority (Solana RPC)");
  missing.push("top10_holders"); // no CoinGecko endpoint exposes a holder breakdown

  return {
    liquidityUsd,
    poolAgeDays,
    mintAuthorityActive: authorities.mintAuthorityActive,
    freezeAuthorityActive: authorities.freezeAuthorityActive,
    top10HoldersShare: null,
    topPoolName,
    note: missing.length > 0 ? `unavailable: ${missing.join(", ")}` : "all signals present",
  };
}

export async function fetchToken(mint: string): Promise<FetchResult> {
  const { mode } = baseAndHeaders();
  const market = await fetchTokenMarket(mint);
  let onchain: TokenOnchain | null = null;
  let authoritiesSource: AuthoritiesSource = "unavailable";
  if (mode === "pro") {
    try {
      onchain = await fetchTokenOnchain(mint);
      if (onchain && onchain.mintAuthorityActive !== null) {
        authoritiesSource = "solana-rpc";
      }
    } catch {
      onchain = null; // onchain failure must not kill the market-data verdict
    }
  }
  return { mode, market, onchain, onchainAvailable: onchain !== null, authoritiesSource };
}
