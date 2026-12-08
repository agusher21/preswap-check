// Deterministic pre-swap verdict engine.
//
// Input: normalized signals (see coingecko.ts). Every signal may be null,
// which means "CoinGecko did not give us this" — never guessed, never
// faked. A null on a CORE check makes that check "unavailable" and caps
// the verdict at CAUTION, because a SAFE verdict must be earned by data,
// not by absence of data.
//
// VERDICT THRESHOLDS (documented, reviewable, tunable in one place):
//   Core checks (a fail here = AVOID; unavailable here = cap at CAUTION):
//     1. mint authority   — FAIL if the creator can still mint new tokens,
//                           UNLESS the token is established (see below):
//                           then it is a disclosed WARN, not a fail.
//     2. freeze authority — same contextual rule as mint authority.
//     3. liquidity        — FAIL below $10,000 (too thin to exit safely),
//                           WARN below $100,000.
//     4. pool age         — FAIL below 1 day (minutes-old pools are the
//                           classic rug setup), WARN below 7 days.
//     5. market cap       — FAIL below $100,000, WARN below $1,000,000.
//   Secondary checks (WARN at most — they describe risk, not proof):
//     6. 24h price change — WARN at -30% or worse in a day.
//     7. supply unlocked  — WARN when FDV is more than 5x market cap
//                           (most tokens are still locked / unissued).
//     8. holder spread    — WARN when the top 10 holders own over 50%.
//   Special case:
//     - Token not listed on CoinGecko at all (no market data): verdict is
//       CAUTION with a plain explanation. Unknown is not proof of a scam,
//       but a first-time buyer should not treat an untracked token like a
//       listed one.
//
// Contextual mint/freeze rule (added 8 Dec 2026, approved by Toni):
//   A stablecoin issuer minting against reserves is not the same risk as
//   an anonymous dev minting a memecoin, so an ACTIVE mint/freeze
//   authority is a FAIL only for a NON-established token. For an
//   ESTABLISHED token (market cap >= $1B AND liquidity >= $1M AND oldest
//   pool >= 90 days — see THRESHOLDS) it is a WARN flagged
//   `issuerControl: true` on the check: the power is real and shown, but
//   it does not by itself make the token unsafe. An issuer-control warn
//   never blocks a SAFE verdict on its own; any OTHER warn still caps at
//   CAUTION, and a SAFE verdict that carries issuer-control warns says so
//   in its summary. Verified live 8 Dec 2026: USDC (established) has both
//   authorities active and reads SAFE; BONK has both revoked.
//
// Aggregation: any FAIL -> AVOID. Else any blocking WARN (a warn that is
// not an issuer-control warn) or any unavailable core check -> CAUTION.
// Else SAFE.

import type { TokenMarket, TokenOnchain } from "./coingecko";

export type Verdict = "SAFE" | "CAUTION" | "AVOID";
export type CheckStatus = "pass" | "warn" | "fail" | "unavailable";

export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  /** Plain-language explanation a first-time buyer can understand. */
  explanation: string;
  /** Short human-readable value, e.g. "$1.2M" or "3 days". */
  detail: string | null;
  /**
   * True when this warn is an issuer-control warn (active mint/freeze
   * authority on an established token). Such warns are disclosed but
   * never block a SAFE verdict on their own — see the header comment.
   */
  issuerControl?: boolean;
}

export interface VerdictResult {
  verdict: Verdict;
  /** One-sentence plain-language summary for the verdict card. */
  summary: string;
  checks: Check[];
  /** True when at least one core check could not be run (no API key yet). */
  cappedByMissingData: boolean;
}

export interface Signals {
  market: TokenMarket | null;
  onchain: TokenOnchain | null;
}

export const THRESHOLDS = {
  liquidityFailBelowUsd: 10_000,
  liquidityWarnBelowUsd: 100_000,
  poolAgeFailBelowDays: 1,
  poolAgeWarnBelowDays: 7,
  marketCapFailBelowUsd: 100_000,
  marketCapWarnBelowUsd: 1_000_000,
  drop24hWarnAtPct: -30,
  fdvToMcapWarnAbove: 5,
  top10HoldersWarnAbove: 0.5,
  /** "Established" bars for the contextual mint/freeze rule (see header). */
  establishedMcapUsd: 1_000_000_000,
  establishedLiquidityUsd: 1_000_000,
  establishedPoolAgeDays: 90,
} as const;

export function formatUsd(v: number | null): string {
  if (v === null) return "unknown";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function formatAge(days: number | null): string {
  if (days === null) return "unknown";
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  if (days < 30) return `${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`;
  if (days < 365) return `${(days / 30).toFixed(1)} months`;
  return `${(days / 365).toFixed(1)} years`;
}

export function runVerdict({ market, onchain }: Signals): VerdictResult {
  const checks: Check[] = [];
  let cappedByMissingData = false;

  // Token not listed on CoinGecko at all: we know nothing about it.
  if (market === null) {
    return {
      verdict: "CAUTION",
      summary:
        "We could not find this token in CoinGecko's listings. It may be brand new or not tracked yet — that is not proof it is a scam, but there is no public price or market history to check against. Do not treat it like a listed token.",
      checks: [
        {
          id: "listed",
          label: "Listed on CoinGecko",
          status: "fail",
          explanation:
            "CoinGecko has no page for this token, so there is no public price, market cap or trading history to check.",
          detail: "not listed",
        },
        {
          id: "mint-authority",
          label: "No new tokens can be printed",
          status: "unavailable",
          explanation: "We could not check this without a CoinGecko listing.",
          detail: null,
        },
        {
          id: "freeze-authority",
          label: "Accounts cannot be frozen",
          status: "unavailable",
          explanation: "We could not check this without a CoinGecko listing.",
          detail: null,
        },
        {
          id: "liquidity",
          label: "Enough money in the pool to sell",
          status: "unavailable",
          explanation: "We could not check this without a CoinGecko listing.",
          detail: null,
        },
        {
          id: "pool-age",
          label: "Pool has been around a while",
          status: "unavailable",
          explanation: "We could not check this without a CoinGecko listing.",
          detail: null,
        },
      ],
      cappedByMissingData: true,
    };
  }

  const coreUnavailable = (id: string, label: string, explanation: string): Check => {
    cappedByMissingData = true;
    return { id, label, status: "unavailable", explanation, detail: null };
  };

  // Signals the contextual mint/freeze rule needs (see header comment).
  const liq = onchain?.liquidityUsd ?? null;
  const age = onchain?.poolAgeDays ?? null;
  const established =
    market.marketCapUsd !== null &&
    market.marketCapUsd >= THRESHOLDS.establishedMcapUsd &&
    liq !== null &&
    liq >= THRESHOLDS.establishedLiquidityUsd &&
    age !== null &&
    age >= THRESHOLDS.establishedPoolAgeDays;

  // 1. Mint authority
  if (onchain?.mintAuthorityActive === true) {
    if (established) {
      checks.push({
        id: "mint-authority",
        label: "No new tokens can be printed",
        status: "warn",
        issuerControl: true,
        explanation:
          "The issuer can still print new tokens. For a token this large, liquid and old, that is normal issuer operation — a stablecoin issuer mints against reserves, for example — not the rug-pull lever it is for a small new token. The power is real, though, so it is shown here instead of hidden.",
        detail: "mint authority active (issuer)",
      });
    } else {
      checks.push({
        id: "mint-authority",
        label: "No new tokens can be printed",
        status: "fail",
        explanation:
          "The creator can still print new tokens whenever they want. New supply dilutes your share and is a classic rug-pull lever.",
        detail: "mint authority active",
      });
    }
  } else if (onchain?.mintAuthorityActive === false) {
    checks.push({
      id: "mint-authority",
      label: "No new tokens can be printed",
      status: "pass",
      explanation: "The mint authority is switched off, so nobody can print new tokens.",
      detail: "mint authority off",
    });
  } else {
    checks.push(
      coreUnavailable(
        "mint-authority",
        "No new tokens can be printed",
        "We could not read the mint authority from the Solana chain, so we do not know whether the creator can still print new tokens.",
      ),
    );
  }

  // 2. Freeze authority
  if (onchain?.freezeAuthorityActive === true) {
    if (established) {
      checks.push({
        id: "freeze-authority",
        label: "Accounts cannot be frozen",
        status: "warn",
        issuerControl: true,
        explanation:
          "The issuer can freeze token accounts. A frozen account cannot sell or move its tokens. For a token this large, liquid and old, that is normal issuer operation — for example, freezing accounts linked to crime — not the rug-pull lever it is for a small new token. The power is real, though, so it is shown here instead of hidden.",
        detail: "freeze authority active (issuer)",
      });
    } else {
      checks.push({
        id: "freeze-authority",
        label: "Accounts cannot be frozen",
        status: "fail",
        explanation:
          "Someone can freeze token accounts. A frozen account cannot sell or move its tokens.",
        detail: "freeze authority active",
      });
    }
  } else if (onchain?.freezeAuthorityActive === false) {
    checks.push({
      id: "freeze-authority",
      label: "Accounts cannot be frozen",
      status: "pass",
      explanation: "No freeze authority exists, so nobody can lock your tokens in place.",
      detail: "no freeze authority",
    });
  } else {
    checks.push(
      coreUnavailable(
        "freeze-authority",
        "Accounts cannot be frozen",
        "We could not read the freeze authority from the Solana chain, so we do not know whether accounts can be frozen.",
      ),
    );
  }

  // 3. Liquidity
  if (liq === null) {
    checks.push(
      coreUnavailable(
        "liquidity",
        "Enough money in the pool to sell",
        "CoinGecko did not report how much money sits in the trading pool. This check needs a CoinGecko API key.",
      ),
    );
  } else if (liq < THRESHOLDS.liquidityFailBelowUsd) {
    checks.push({
      id: "liquidity",
      label: "Enough money in the pool to sell",
      status: "fail",
      explanation:
        "The pool is very thin. Even a small sell can crash the price, and you may not be able to get out at anything near the shown price.",
      detail: formatUsd(liq),
    });
  } else if (liq < THRESHOLDS.liquidityWarnBelowUsd) {
    checks.push({
      id: "liquidity",
      label: "Enough money in the pool to sell",
      status: "warn",
      explanation:
        "The pool is on the small side. You can probably sell, but a larger sell could move the price against you.",
      detail: formatUsd(liq),
    });
  } else {
    checks.push({
      id: "liquidity",
      label: "Enough money in the pool to sell",
      status: "pass",
      explanation: "The pool is deep enough that a normal buy or sell should not move the price much.",
      detail: formatUsd(liq),
    });
  }

  // 4. Pool age
  if (age === null) {
    checks.push(
      coreUnavailable(
        "pool-age",
        "Pool has been around a while",
        "CoinGecko did not report when the trading pool was created. This check needs a CoinGecko API key.",
      ),
    );
  } else if (age < THRESHOLDS.poolAgeFailBelowDays) {
    checks.push({
      id: "pool-age",
      label: "Pool has been around a while",
      status: "fail",
      explanation:
        "The pool is less than a day old. Brand-new pools are where most rug pulls happen — there is no track record at all.",
      detail: formatAge(age),
    });
  } else if (age < THRESHOLDS.poolAgeWarnBelowDays) {
    checks.push({
      id: "pool-age",
      label: "Pool has been around a while",
      status: "warn",
      explanation: "The pool is only a few days old. It has survived a little while, but it is still very young.",
      detail: formatAge(age),
    });
  } else {
    checks.push({
      id: "pool-age",
      label: "Pool has been around a while",
      status: "pass",
      explanation: "The pool has been trading for a while, so it has a track record you can look at.",
      detail: formatAge(age),
    });
  }

  // 5. Market cap
  const mcap = market.marketCapUsd;
  if (mcap === null) {
    checks.push(
      coreUnavailable(
        "market-cap",
        "Big enough to take seriously",
        "CoinGecko did not report a market cap for this token.",
      ),
    );
  } else if (mcap < THRESHOLDS.marketCapFailBelowUsd) {
    checks.push({
      id: "market-cap",
      label: "Big enough to take seriously",
      status: "fail",
      explanation:
        "The whole token is worth very little. Tiny tokens can be moved by a single wallet and often have no real users.",
      detail: formatUsd(mcap),
    });
  } else if (mcap < THRESHOLDS.marketCapWarnBelowUsd) {
    checks.push({
      id: "market-cap",
      label: "Big enough to take seriously",
      status: "warn",
      explanation: "The token is small. Small tokens swing harder and are easier for one wallet to push around.",
      detail: formatUsd(mcap),
    });
  } else {
    checks.push({
      id: "market-cap",
      label: "Big enough to take seriously",
      status: "pass",
      explanation: "The token is large enough that one wallet cannot easily push the price around.",
      detail: formatUsd(mcap),
    });
  }

  // 6. 24h price change (secondary: a drop is a warning, not proof of a scam)
  const ch24 = market.change24hPct;
  if (ch24 === null) {
    checks.push({
      id: "price-24h",
      label: "No sharp crash in the last day",
      status: "unavailable",
      explanation: "CoinGecko did not report a 24-hour price change.",
      detail: null,
    });
  } else if (ch24 <= THRESHOLDS.drop24hWarnAtPct) {
    checks.push({
      id: "price-24h",
      label: "No sharp crash in the last day",
      status: "warn",
      explanation: `The price fell ${Math.abs(ch24).toFixed(1)}% in the last 24 hours. That can be a normal dip or the start of an exit — check what happened before buying.`,
      detail: `${ch24.toFixed(1)}%`,
    });
  } else {
    checks.push({
      id: "price-24h",
      label: "No sharp crash in the last day",
      status: "pass",
      explanation: "No sharp crash in the last 24 hours.",
      detail: `${ch24 >= 0 ? "+" : ""}${ch24.toFixed(1)}%`,
    });
  }

  // 7. Supply unlocked (FDV vs market cap)
  const fdv = market.fdvUsd;
  if (fdv !== null && mcap !== null && mcap > 0) {
    const ratio = fdv / mcap;
    if (ratio > THRESHOLDS.fdvToMcapWarnAbove) {
      checks.push({
        id: "supply",
        label: "Most tokens are already out there",
        status: "warn",
        explanation: `Only about ${(100 / ratio).toFixed(0)}% of the total supply is circulating. The rest can be released later and dilute your share.`,
        detail: `FDV ${formatUsd(fdv)} vs cap ${formatUsd(mcap)}`,
      });
    } else {
      checks.push({
        id: "supply",
        label: "Most tokens are already out there",
        status: "pass",
        explanation: "Most of the total supply is already circulating, so there is little dilution left to come.",
        detail: `FDV ${formatUsd(fdv)}`,
      });
    }
  } else {
    checks.push({
      id: "supply",
      label: "Most tokens are already out there",
      status: "unavailable",
      explanation: "CoinGecko did not report enough supply data to compare.",
      detail: null,
    });
  }

  // 8. Holder spread (onchain only)
  const top10 = onchain?.top10HoldersShare ?? null;
  if (top10 === null) {
    checks.push({
      id: "holders",
      label: "Ownership is spread out",
      status: "unavailable",
      explanation: "CoinGecko did not report how the supply is spread across holders. This check needs a CoinGecko API key.",
      detail: null,
    });
  } else if (top10 > THRESHOLDS.top10HoldersWarnAbove) {
    checks.push({
      id: "holders",
      label: "Ownership is spread out",
      status: "warn",
      explanation: `The top 10 holders own ${(top10 * 100).toFixed(0)}% of the supply. A few wallets selling at once can crash the price.`,
      detail: `${(top10 * 100).toFixed(0)}% in top 10`,
    });
  } else {
    checks.push({
      id: "holders",
      label: "Ownership is spread out",
      status: "pass",
      explanation: "Ownership is spread out, so no small group of wallets controls the price.",
      detail: `${(top10 * 100).toFixed(0)}% in top 10`,
    });
  }

  const hasFail = checks.some((c) => c.status === "fail");
  // A warn blocks SAFE unless it is an issuer-control warn (see header).
  const hasBlockingWarn = checks.some((c) => c.status === "warn" && !c.issuerControl);
  const issuerWarns = checks.filter((c) => c.status === "warn" && c.issuerControl);

  if (hasFail) {
    return {
      verdict: "AVOID",
      summary:
        "Do not buy this token. One or more safety checks failed — the risks below are the kind that lose people money.",
      checks,
      cappedByMissingData,
    };
  }
  if (hasBlockingWarn || cappedByMissingData) {
    return {
      verdict: "CAUTION",
      summary: cappedByMissingData
        ? "This token looks established, but we could not run all the on-chain safety checks (liquidity, pool age, mint and freeze authority). Treat it as 'probably fine, not proven safe' until those checks run."
        : "This token has some yellow flags. It is not an obvious scam, but read the warnings below before you buy — and only with money you can afford to lose.",
      checks,
      cappedByMissingData,
    };
  }
  const safeSummary =
    "This token passed every check we could run. It looks like a normal, established token — that still does not guarantee the price will go up, but there is no safety red flag here.";
  let summary = safeSummary;
  if (issuerWarns.length > 0) {
    const powers = [
      ...(issuerWarns.some((c) => c.id === "mint-authority") ? ["mint new tokens"] : []),
      ...(issuerWarns.some((c) => c.id === "freeze-authority") ? ["freeze accounts"] : []),
    ].join(" and ");
    summary = `${safeSummary} Note: the issuer can still ${powers} — normal for a token of this size and age, but worth knowing before you buy.`;
  }
  return {
    verdict: "SAFE",
    summary,
    checks,
    cappedByMissingData,
  };
}
