// 24/7 gold demo bot, run by .github/workflows/gold-bot.yml about every 5 minutes (practice money only).
//   node bot/gold_bot.js state.json
// Each run: 1) close any trade whose S/L or T/P a 1-minute candle touched since the last run,
// 2) check S/L, T/P and stop-out at the live price, 3) open a trade only if every goldSignal check passes.
const fs = require("fs");
const path = require("path");
const g = require("../gold.js");

const API = "https://data-api.binance.vision/api/v3", SYM = "PAXGUSDT";
const TFS = { M15: "15m", H1: "1h", H4: "4h" };
const file = process.argv[2];
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
const cfg = { ...g.GOLD_AUTO, ...readJSON(path.join(__dirname, "gold-bot-config.json")), on: true };
if (!TFS[cfg.tf]) cfg.tf = "H1";

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}
const bar = (r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4] });

async function main() {
  const now = Date.now();
  let st = readJSON(file);
  if (!st.acct) st = { acct: g.newGoldAccount(cfg.lev || 100, cfg.deposit || 10000), lastM1: Math.floor(now / 60000) * 60 - 60, autoBar: null, equity: [] };
  const a = st.acct, log = (msg, t = now) => { a.journal.unshift({ t, msg }); a.journal.length = Math.min(a.journal.length, 300); };
  if (!a.journal.length) log(`🤖 24/7 bot account opened: ${a.start.toFixed(2)} at 1:${a.lev}`);

  // 1) replay closed 1-minute candles (up to the last 1000 minutes) for S/L and T/P
  const m1 = (await get(`${API}/klines?symbol=${SYM}&interval=1m&limit=1000`)).map(bar).slice(0, -1);
  const rp = g.goldReplay(a, m1, st.lastM1 || 0);
  rp.ev.forEach((e) => log("🤖 " + e));
  st.lastM1 = rp.after;

  // 2) live price: S/L, T/P, stop-out
  const q = await get(`${API}/ticker/bookTicker?symbol=${SYM}`), bid = +q.bidPrice, ask = +q.askPrice;
  g.goldStep(a, bid, ask, now).forEach((e) => log("🤖 " + e));

  // 3) entries on closed candles of the bot's timeframe
  const bars = (await get(`${API}/klines?symbol=${SYM}&interval=${TFS[cfg.tf]}&limit=300`)).map(bar).slice(0, -1);
  const sig = g.goldSignal(a, bars, cfg, bid, ask, now, now, st.autoBar);
  if (sig.ok) {
    const err = g.goldOpen(a, { side: sig.side, lots: sig.lots, sl: sig.sl, tp: sig.tp }, bid, ask, now, "🤖 24/7 bot");
    st.autoBar = bars.at(-1).time;
    if (err) log(`🤖 ${sig.side} skipped: ${err}`);
    else {
      const p = a.pos.at(-1);
      p.auto = true; p.evidence = sig.checks.map((c) => `${c.label}: ${c.detail}`);
      log(`🤖 ${sig.side} ${p.lots.toFixed(2)} at ${p.open.toFixed(2)} · S/L ${p.sl.toFixed(2)} · T/P ${p.tp.toFixed(2)} (#${p.id}) — all ${sig.checks.length} checks passed`);
    }
  }

  const s = g.goldStats(a, bid, ask);
  st.equity.push({ t: now, equity: s.equity });
  st.equity = st.equity.slice(-2000);
  Object.assign(st, { lastRun: now, quote: { bid, ask, t: now }, cfg, signal: { side: sig.side, ok: sig.ok, checks: sig.checks } });
  fs.writeFileSync(file, JSON.stringify(st));
  console.log(`bid ${bid} ask ${ask} · balance ${s.balance} equity ${s.equity} · open ${a.pos.length} · ${sig.ok ? "ENTERED " + sig.side : "waiting: " + (sig.checks.find((c) => !c.pass) || {}).label}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
