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
if (typeof module !== "undefined") module.exports = { tokenScore };
