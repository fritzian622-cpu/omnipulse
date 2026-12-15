/* 1–100 token check, built only from real inputs:
   a DexScreener pair (liquidity, volume, age, buys/sells) and the mint's on-chain authorities from Solana RPC.
   It is a rough automated filter, not a safety guarantee or advice. */
function tokenScore(pair, auth, now = Date.now()) {
  const liq = pair?.liquidity?.usd || 0, vol = pair?.volume?.h24 || 0;
  const t = pair?.txns?.h24 || {}, trades = (t.buys || 0) + (t.sells || 0);
  const days = pair?.pairCreatedAt ? (now - pair.pairCreatedAt) / 864e5 : 0;
  const ramp = (v, full) => Math.max(0, Math.min(1, Math.log10(1 + v) / Math.log10(1 + full)));
  const parts = [
    ["Mint authority revoked", 20, auth ? (auth.mintAuthority === null ? 1 : 0) : null],
    ["Freeze authority revoked", 15, auth ? (auth.freezeAuthority === null ? 1 : 0) : null],
    ["Liquidity (full at $1M)", 25, ramp(liq, 1e6)],
    ["24h volume (full at $1M)", 15, ramp(vol, 1e6)],
    ["Pair age (full at 30 days)", 15, Math.min(1, days / 30)],
    ["Buy/sell balance, 24h", 10, trades ? Math.min(1, (t.buys / trades) / 0.5) : 0],
  ].map(([label, max, f]) => ({ label, max, pts: f == null ? null : Math.round(max * f) }));
  return { score: Math.max(1, parts.reduce((s, p) => s + (p.pts || 0), 0)), parts, complete: parts.every((p) => p.pts != null) };
}

/* Auto-trade entry gate: every check must pass, each from live data, or there is no buy. */
const AUTO_DEFAULTS = { on: false, tp: 35, sl: 10, size: 0.5, minScore: 85, maxPos: 3, minLiq: 50000, minVol: 100000, minAgeH: 24, waitMin: 30 };
function entryEvidence(pair, auth, cfg, fetchedAt, now = Date.now()) {
  const s = tokenScore(pair, auth, now), ch = pair?.priceChange || {}, h1 = pair?.txns?.h1 || {};
  const ageH = pair?.pairCreatedAt ? (now - pair.pairCreatedAt) / 36e5 : 0;
  const money = (v) => "$" + Math.round(v || 0).toLocaleString("en-US");
  const checks = [
    ["Fresh price (under 30 s old)", now - (fetchedAt || 0) < 30000, `${Math.round((now - (fetchedAt || 0)) / 1000)} s old`],
    ["Mint authority revoked", auth?.mintAuthority === null, auth ? (auth.mintAuthority === null ? "revoked" : "active") : "not checked yet"],
    ["Freeze authority revoked", auth?.freezeAuthority === null, auth ? (auth.freezeAuthority === null ? "revoked" : "active") : "not checked yet"],
    [`1–100 check ≥ ${cfg.minScore}`, s.complete && s.score >= cfg.minScore, `${s.score}/100${s.complete ? "" : " (incomplete)"}`],
    [`Liquidity ≥ ${money(cfg.minLiq)}`, (pair?.liquidity?.usd || 0) >= cfg.minLiq, money(pair?.liquidity?.usd)],
    [`24h volume ≥ ${money(cfg.minVol)}`, (pair?.volume?.h24 || 0) >= cfg.minVol, money(pair?.volume?.h24)],
    [`Pair older than ${cfg.minAgeH} h`, ageH >= cfg.minAgeH, `${Math.floor(ageH)} h`],
    ["Rising: 1h and 5m price up", ch.h1 > 0 && ch.m5 > 0, `1h ${ch.h1 ?? "—"}%, 5m ${ch.m5 ?? "—"}%`],
    ["More buys than sells, last hour", (h1.buys || 0) > (h1.sells || 0), `${h1.buys ?? 0} buys / ${h1.sells ?? 0} sells`],
  ].map(([label, pass, detail]) => ({ label, pass: !!pass, detail }));
  return { ok: checks.every((c) => c.pass), passed: checks.filter((c) => c.pass).length, checks, score: s.score };
}
/* Exit rule for an auto position: take profit or stop loss, measured from the entry price. */
function exitReason(entry, price, tp, sl) {
  if (!entry || !price) return null;
  const move = Math.round((price / entry - 1) * 1e4) / 100; // to 0.01%, so a drop of exactly SL% still triggers
  return move >= tp ? `Take profit +${move.toFixed(1)}%` : move <= -sl ? `Stop loss ${move.toFixed(1)}%` : null;
}
if (typeof module !== "undefined") module.exports = { tokenScore, entryEvidence, exitReason, AUTO_DEFAULTS };
