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

test("AVOID: mint authority still active + freeze authority present (small token)", () => {
  // Small, young and thin — NOT established on any bar (mcap $2M, liquidity
  // $500K, pool 30 days), so active authorities are a fail, not a warn.
  const r = runVerdict({
    market: market({ marketCapUsd: 2_000_000, fdvUsd: 2_000_000 }),
    onchain: onchain({
      liquidityUsd: 500_000,
      poolAgeDays: 30,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
    }),
  });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.status, "fail");
  assert.equal(r.checks.find((c) => c.id === "freeze-authority")?.status, "fail");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.issuerControl, undefined);
});

test("SAFE: established token with active mint+freeze reads SAFE with issuer-control warns", () => {
  // USDC-shaped fixture: $69B mcap, $298M liquidity, 221-day-old pools,
  // both authorities active. Established on all three bars, so the
  // authorities are disclosed warns (issuerControl), not fails.
  const r = runVerdict({
    market: market({ marketCapUsd: 69_000_000_000, fdvUsd: 69_000_000_000, change24hPct: 0.0 }),
    onchain: onchain({
      liquidityUsd: 298_000_000,
      poolAgeDays: 221,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      top10HoldersShare: 0.2,
    }),
  });
  assert.equal(r.verdict, "SAFE");
  assert.equal(r.cappedByMissingData, false);
  const mint = r.checks.find((c) => c.id === "mint-authority");
  const freeze = r.checks.find((c) => c.id === "freeze-authority");
  assert.equal(mint?.status, "warn");
  assert.equal(mint?.issuerControl, true);
  assert.equal(freeze?.status, "warn");
  assert.equal(freeze?.issuerControl, true);
  assert.match(r.summary, /issuer can still mint new tokens and freeze accounts/i);
});

test("CAUTION: established token with issuer-control warns plus a real warn", () => {
  // Same established fixture, but the price crashed 40% in a day — a
  // blocking warn, so issuer-control warns alone cannot keep it SAFE.
  const r = runVerdict({
    market: market({ marketCapUsd: 69_000_000_000, fdvUsd: 69_000_000_000, change24hPct: -40 }),
    onchain: onchain({
      liquidityUsd: 298_000_000,
      poolAgeDays: 221,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      top10HoldersShare: 0.2,
    }),
  });
  assert.equal(r.verdict, "CAUTION");
  assert.equal(r.checks.find((c) => c.id === "price-24h")?.status, "warn");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.issuerControl, true);
});

test("boundary: exactly $1B / $1M / 90 days counts as established", () => {
  const r = runVerdict({
    market: market({ marketCapUsd: 1_000_000_000, fdvUsd: 1_000_000_000 }),
    onchain: onchain({
      liquidityUsd: 1_000_000,
      poolAgeDays: 90,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      top10HoldersShare: 0.2,
    }),
  });
  assert.equal(r.verdict, "SAFE");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.status, "warn");
});

test("boundary: just below one established bar is not established", () => {
  const r = runVerdict({
    market: market({ marketCapUsd: 999_999_999, fdvUsd: 999_999_999 }),
    onchain: onchain({
      liquidityUsd: 1_000_000,
      poolAgeDays: 90,
      mintAuthorityActive: true,
      freezeAuthorityActive: true,
      top10HoldersShare: 0.2,
    }),
  });
  assert.equal(r.verdict, "AVOID");
  assert.equal(r.checks.find((c) => c.id === "mint-authority")?.status, "fail");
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
