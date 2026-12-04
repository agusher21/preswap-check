import test from "node:test";
import assert from "node:assert/strict";
import { runVerdict } from "../src/lib/verdict.ts";
import type { TokenMarket, TokenOnchain } from "../src/lib/coingecko";

function market(over: Partial<TokenMarket> = {}): TokenMarket {
  return {
    id: "test-token",
    name: "Test Token",
    symbol: "TEST",
    marketCapRank: 500,
    priceUsd: 1.0,
    marketCapUsd: 500_000_000,
    fdvUsd: 500_000_000,
    change24hPct: -2.0,
    change7dPct: 5.0,
    totalSupply: 500_000_000,
    circulatingSupply: 500_000_000,
    imageThumb: null,
    ...over,
  };
}

function onchain(over: Partial<TokenOnchain> = {}): TokenOnchain {
  return {
    liquidityUsd: 2_000_000,
    poolAgeDays: 400,
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    top10HoldersShare: 0.2,
    topPoolName: "Raydium",
    note: "all signals present",
    ...over,
  };
}

test("SAFE: established token with every check passing", () => {
  const r = runVerdict({ market: market(), onchain: onchain() });
  assert.equal(r.verdict, "SAFE");
  assert.equal(r.cappedByMissingData, false);
  assert.ok(r.checks.every((c) => c.status === "pass"));
  assert.equal(r.checks.length, 8);
});

test("CAUTION: thin-ish liquidity and a young pool", () => {
  const r = runVerdict({
    market: market({ marketCapUsd: 800_000 }),
    onchain: onchain({ liquidityUsd: 50_000, poolAgeDays: 3 }),
  });
  assert.equal(r.verdict, "CAUTION");
  const liq = r.checks.find((c) => c.id === "liquidity");
  const age = r.checks.find((c) => c.id === "pool-age");
  const mcap = r.checks.find((c) => c.id === "market-cap");
  assert.equal(liq?.status, "warn");
  assert.equal(age?.status, "warn");
  assert.equal(mcap?.status, "warn");
});

test("AVOID: mint authority still active + freeze authority present", () => {
  const r = runVerdict({
    market: market(),
    onchain: onchain({ mintAuthorityActive: true, freezeAuthorityActive: true }),
  });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.status, "fail");
  assert.equal(r.checks.find((c) => c.id === "freeze-authority")?.status, "fail");
});

test("AVOID: liquidity under $10,000", () => {
  const r = runVerdict({ market: market(), onchain: onchain({ liquidityUsd: 5_000 }) });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "liquidity")?.status, "fail");
});

test("AVOID: pool less than a day old", () => {
  const r = runVerdict({ market: market(), onchain: onchain({ poolAgeDays: 0.1 }) });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "pool-age")?.status, "fail");
});

test("AVOID: market cap under $100,000", () => {
  const r = runVerdict({
    market: market({ marketCapUsd: 50_000, fdvUsd: 50_000 }),
    onchain: onchain(),
  });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "market-cap")?.status, "fail");
});

test("CAUTION (capped): public mode — onchain signals unavailable, big listed token", () => {
  // This is what the live USDC smoke test hits today: no API key yet, so
  // liquidity / pool age / authorities are unknown. The verdict must NOT
  // claim SAFE on missing data.
  const r = runVerdict({ market: market(), onchain: null });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.cappedByMissingData, true);
  for (const id of ["mint-authority", "freeze-authority", "liquidity", "pool-age", "holders"]) {
    assert.equal(r.checks.find((c) => c.id === id)?.status, "unavailable", id);
  }
  assert.equal(r.checks.find((c) => c.id === "market-cap")?.status, "pass");
});

test("CAUTION: token not listed on CoinGecko at all", () => {
  const r = runVerdict({ market: null, onchain: null });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.checks.find((c) => c.id === "listed")?.status, "fail");
  assert.match(r.summary, /could not find/i);
});

test("CAUTION: FDV more than 5x market cap (supply still locked)", () => {
  const r = runVerdict({
    market: market({ marketCapUsd: 100_000_000, fdvUsd: 1_000_000_000 }),
    onchain: onchain(),
  });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.checks.find((c) => c.id === "supply")?.status, "warn");
});

test("CAUTION (warn only): 24h crash of -45% does not by itself mean AVOID", () => {
  const r = runVerdict({ market: market({ change24hPct: -45 }), onchain: onchain() });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.checks.find((c) => c.id === "price-24h")?.status, "warn");
});

test("CAUTION: top 10 holders own 70% of supply", () => {
  const r = runVerdict({ market: market(), onchain: onchain({ top10HoldersShare: 0.7 }) });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.checks.find((c) => c.id === "holders")?.status, "warn");
});

test("boundary: liquidity exactly $100,000 passes, $99,999 warns", () => {
  const pass = runVerdict({ market: market(), onchain: onchain({ liquidityUsd: 100_000 }) });
  assert.equal(pass.checks.find((c) => c.id === "liquidity")?.status, "pass");
  const warn = runVerdict({ market: market(), onchain: onchain({ liquidityUsd: 99_999 }) });
  assert.equal(warn.checks.find((c) => c.id === "liquidity")?.status, "warn");
});
