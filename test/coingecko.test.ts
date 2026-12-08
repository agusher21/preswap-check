import test from "node:test";
import assert from "node:assert/strict";
import { fetchTokenMarket, fetchTokenOnchain } from "../src/lib/coingecko.ts";

// The CoinGecko fetch layer, tested against a stubbed fetch so no network
// or API key is needed. The live shape of the contract endpoint was
// verified against the real public API on 2026-12-04 (USDC mint).

const USDC_PAYLOAD = {
  id: "usd-coin",
  symbol: "usdc",
  name: "USDC",
  market_cap_rank: 4,
  market_data: {
    current_price: { usd: 0.999085 },
    market_cap: { usd: 68240192555 },
    fully_diluted_valuation: { usd: 68304155832 },
    price_change_percentage_24h: -0.02646,
    price_change_percentage_7d: -0.0429,
    total_supply: 68366719983.08371,
    circulating_supply: 68302698118.38308,
  },
  image: { thumb: "https://example.com/usdc-thumb.png" },
};

function stubFetch(status: number, body: unknown) {
  return async () => {
    return new Response(JSON.stringify(body), { status });
  };
}

test("fetchTokenMarket parses the contract endpoint payload", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubFetch(200, USDC_PAYLOAD) as typeof fetch;
  try {
    const m = await fetchTokenMarket("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    assert.ok(m);
    assert.equal(m.id, "usd-coin");
    assert.equal(m.name, "USDC");
    assert.equal(m.symbol, "USDC");
    assert.equal(m.marketCapRank, 4);
    assert.equal(m.priceUsd, 0.999085);
    assert.equal(m.marketCapUsd, 68240192555);
    assert.equal(m.fdvUsd, 68304155832);
    assert.equal(m.change24hPct, -0.02646);
    assert.equal(m.totalSupply, 68366719983.08371);
  } finally {
    globalThis.fetch = orig;
  }
});

test("fetchTokenMarket returns null on 404 (unlisted mint)", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubFetch(404, { error: "coin not found" }) as typeof fetch;
  try {
    const m = await fetchTokenMarket("11111111111111111111111111111111");
    assert.equal(m, null);
  } finally {
    globalThis.fetch = orig;
  }
});

test("fetchTokenMarket throws RATE_LIMITED on 429", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubFetch(429, { status: { error_code: 429 } }) as typeof fetch;
  try {
    await assert.rejects(fetchTokenMarket("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), /RATE_LIMITED/);
  } finally {
    globalThis.fetch = orig;
  }
});

test("fetchTokenOnchain returns null without an API key (public mode)", async () => {
  // No COINGECKO_API_KEY in the test env, and no fetch call must happen:
  // the public API answers 401 for onchain endpoints, so we short-circuit.
  const orig = globalThis.fetch;
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response("{}", { status: 401 });
  }) as typeof fetch;
  try {
    delete process.env.COINGECKO_API_KEY;
    const o = await fetchTokenOnchain("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    assert.equal(o, null);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = orig;
  }
});

test("fetchTokenOnchain parses the real Pro shape: total_reserve_in_usd, pools pages, Solana RPC authorities", async () => {
  // Live shape verified 8 Dec 2026: token endpoint carries
  // total_reserve_in_usd + relationships.top_pools only (no `included`,
  // no mint/freeze fields); pool age comes from the pools endpoint
  // (oldest pool, not the top pool — top pools are polluted with new
  // spoof pools); authorities come from the Solana RPC mint account.
  const origFetch = globalThis.fetch;
  const origKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "test-key-never-real";

  // 82-byte Solana Mint account: mint authority present, freeze authority present.
  const mintAccount = Buffer.alloc(82);
  mintAccount.writeUInt32LE(1, 0);
  mintAccount.writeUInt32LE(1, 46);
  const rpcBody = {
    jsonrpc: "2.0",
    result: { value: { data: [mintAccount.toString("base64"), "base64"] } },
    id: 1,
  };
  const tokenBody = {
    data: {
      id: "solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      type: "token",
      attributes: {
        address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        name: "USD Coin",
        symbol: "USDC",
        total_reserve_in_usd: "298047447.542877",
        price_usd: "1.0015",
      },
      relationships: { top_pools: { data: [{ id: "solana_spoof", type: "pool" }] } },
    },
  };
  const poolsPage1 = {
    data: [
      {
        id: "solana_spoof",
        type: "pool",
        attributes: {
          name: "STELLAR / USDC",
          reserve_in_usd: "2400000000",
          pool_created_at: "2026-12-08T00:00:00Z",
        },
      },
      {
        id: "solana_sol",
        type: "pool",
        attributes: {
          name: "SOL / USDC",
          reserve_in_usd: "150000000",
          pool_created_at: "2026-05-01T00:00:00Z",
        },
      },
    ],
  };

  globalThis.fetch = (async (url: unknown) => {
    const u = String(url);
    if (u.includes("api.mainnet-beta.solana.com")) {
      return new Response(JSON.stringify(rpcBody), { status: 200 });
    }
    if (u.includes("/pools?page=1")) {
      return new Response(JSON.stringify(poolsPage1), { status: 200 });
    }
    if (u.includes("/pools?page=")) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (u.includes("/onchain/networks/solana/tokens/")) {
      return new Response(JSON.stringify(tokenBody), { status: 200 });
    }
    throw new Error(`unexpected fetch: ${u}`);
  }) as typeof fetch;

  try {
    const o = await fetchTokenOnchain("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    assert.ok(o);
    assert.equal(o.liquidityUsd, 298047447.542877);
    assert.equal(o.mintAuthorityActive, true);
    assert.equal(o.freezeAuthorityActive, true);
    // Top pool name comes from the largest reserve (the spoof pool), but
    // pool age comes from the OLDEST pool (SOL/USDC, 2026-05-01).
    assert.equal(o.topPoolName, "STELLAR / USDC");
    const expectedAge = (Date.now() - Date.parse("2026-05-01T00:00:00Z")) / 86_400_000;
    assert.ok(o.poolAgeDays !== null && Math.abs(o.poolAgeDays - expectedAge) < 0.01);
    assert.equal(o.top10HoldersShare, null);
    assert.match(o.note, /top10_holders/);
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = origKey;
  }
});
