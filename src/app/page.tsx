"use client";

import { useState } from "react";

type CheckStatus = "pass" | "warn" | "fail" | "unavailable";
type Verdict = "SAFE" | "CAUTION" | "AVOID";

interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  explanation: string;
  detail: string | null;
}

interface TokenInfo {
  name: string;
  symbol: string;
  rank: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  change24hPct: number | null;
  imageThumb: string | null;
}

interface CheckResponse {
  address: string;
  token: TokenInfo | null;
  verdict: Verdict;
  summary: string;
  checks: Check[];
  dataSource: { coingecko: string; onchain: string; authorities?: string };
  error?: string;
}

const SAMPLES = [
  { label: "USDC — the dollar stablecoin", address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { label: "BONK — the dog memecoin", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "Wrapped SOL", address: "So11111111111111111111111111111111111111112" },
];

const VERDICT_COPY: Record<Verdict, { title: string; color: string; bg: string }> = {
  SAFE: { title: "Looks safe", color: "#15803d", bg: "#dcfce7" },
  CAUTION: { title: "Be careful", color: "#a16207", bg: "#fef9c3" },
  AVOID: { title: "Avoid this one", color: "#b91c1c", bg: "#fee2e2" },
};

const STATUS_ICON: Record<CheckStatus, string> = {
  pass: "✓",
  warn: "!",
  fail: "✕",
  unavailable: "?",
};

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "Pass",
  warn: "Warning",
  fail: "Failed",
  unavailable: "Could not check",
};

function fmtUsd(v: number | null): string {
  if (v === null || v === undefined) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
}

export default function Home() {
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runCheck(addr: string) {
    const a = addr.trim();
    if (!a) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/check?address=${encodeURIComponent(a)}`);
      const json = (await res.json()) as CheckResponse;
      if (!res.ok) {
        setError(json.error ?? "Something went wrong. Please try again.");
        return;
      }
      setResult(json);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  const v = result ? VERDICT_COPY[result.verdict] : null;

  return (
    <main className="page">
      <header className="hero">
        <h1>Is this token safe to buy?</h1>
        <p className="sub">
          Paste a Solana token address. We check it with CoinGecko data and tell you in plain
          words — no charts, no jargon.
        </p>
      </header>

      <form
        className="check-form"
        onSubmit={(e) => {
          e.preventDefault();
          runCheck(address);
        }}
      >
        <label htmlFor="address">Solana token address</label>
        <div className="input-row">
          <input
            id="address"
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="e.g. EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" disabled={loading || !address.trim()}>
            {loading ? "Checking…" : "Check it"}
          </button>
        </div>
        <p className="hint">
          The address is the long code you see on a token page or in your wallet — not the token
          name. Copy it from the coin&apos;s page and paste it here.
        </p>
      </form>

      <section className="samples">
        <span>Try one:</span>
        {SAMPLES.map((s) => (
          <button
            key={s.address}
            type="button"
            className="sample-chip"
            onClick={() => {
              setAddress(s.address);
              runCheck(s.address);
            }}
          >
            {s.label}
          </button>
        ))}
      </section>

      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      {result && v && (
        <section className="result">
          <div className="verdict-card" style={{ background: v.bg, borderColor: v.color }}>
            <div className="verdict-head">
              <span className="verdict-badge" style={{ background: v.color }}>
                {result.verdict}
              </span>
              <h2 style={{ color: v.color }}>{v.title}</h2>
            </div>
            {result.token ? (
              <p className="token-line">
                <strong>
                  {result.token.name} ({result.token.symbol})
                </strong>
                {result.token.rank ? ` · #${result.token.rank} by market cap` : ""}
              </p>
            ) : (
              <p className="token-line">
                <strong>Unknown token</strong> · not listed on CoinGecko
              </p>
            )}
            <p className="summary">{result.summary}</p>
          </div>

          {result.token && (
            <div className="numbers">
              <div>
                <span>Price</span>
                <strong>
                  {result.token.priceUsd !== null
                    ? result.token.priceUsd < 0.01
                      ? `$${result.token.priceUsd.toFixed(6)}`
                      : `$${result.token.priceUsd.toFixed(4)}`
                    : "—"}
                </strong>
              </div>
              <div>
                <span>Market cap</span>
                <strong>{fmtUsd(result.token.marketCapUsd)}</strong>
              </div>
              <div>
                <span>Full value (FDV)</span>
                <strong>{fmtUsd(result.token.fdvUsd)}</strong>
              </div>
              <div>
                <span>Last 24 hours</span>
                <strong>
                  {result.token.change24hPct !== null
                    ? `${result.token.change24hPct >= 0 ? "+" : ""}${result.token.change24hPct.toFixed(1)}%`
                    : "—"}
                </strong>
              </div>
            </div>
          )}

          <h3>Why this verdict — check by check</h3>
          <ul className="checks">
            {result.checks.map((c) => (
              <li key={c.id} className={`check check-${c.status}`}>
                <span className="check-icon" aria-hidden>
                  {STATUS_ICON[c.status]}
                </span>
                <div>
                  <div className="check-top">
                    <strong>{c.label}</strong>
                    <span className="check-status">{STATUS_LABEL[c.status]}</span>
                    {c.detail && <span className="check-detail">{c.detail}</span>}
                  </div>
                  <p>{c.explanation}</p>
                </div>
              </li>
            ))}
          </ul>

          {result.dataSource.onchain === "unavailable" && (
            <p className="note">
              On-chain checks (liquidity, pool age, mint and freeze authority, holder spread)
              need a CoinGecko API key. This check ran on public CoinGecko data only, so the
              verdict stays at “Be careful” until those checks can run.
            </p>
          )}
        </section>
      )}

      <footer>
        <p>
          Data by{" "}
          <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">
            CoinGecko
          </a>
          . This is not financial advice — it is a safety check, not a buy recommendation. Always
          do your own research.
        </p>
        <p className="fine">
          Built for the Long Tail hackathon (CoinGecko × Superteam) · Consumer Apps track · Solana
        </p>
      </footer>
    </main>
  );
}
