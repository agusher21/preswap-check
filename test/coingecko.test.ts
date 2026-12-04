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
