// 24/7 gold demo bot, run by .github/workflows/gold-bot.yml about every 5 minutes (practice money only).
//   node bot/gold_bot.js state.json
// Each run: 1) replay 1-minute candles since the last run: fill pending orders at their price, S/L, T/P, break-even,
// 2) the same at the live price plus stop-out, 3) goldAgent cancels stale orders and places a new limit order if every check passes.
const fs = require("fs");
const path = require("path");
const g = require("../gold.js");

const API = "https://data-api.binance.vision/api/v3", SYM = "PAXGUSDT";
const TFS = { M15: "15m", H1: "1h", H4: "4h" };
const file = process.argv[2];
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
const cfg = { ...g.GOLD_AUTO, ...readJSON(path.join(__dirname, "gold-bot-config.json")), on: true };
if (!TFS[cfg.tf]) cfg.tf = "H4";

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
  for (const p of a.pos) if (p.auto && !p.r && p.sl) p.r = Math.abs(p.sl - p.open); // trades from before the agent get break-even protection too
  if (!a.journal.length) log(`24/7 bot account opened: ${a.start.toFixed(2)} at 1:${a.lev}`);

  // 1) replay every closed 1-minute candle since the last run, however late GitHub started this one
  const after = st.lastM1 || Math.floor(now / 60000) * 60 - 60;
  const rp = g.goldReplay(a, await g.goldMinutes(get, API, SYM, after, now), after);
  rp.ev.forEach((e) => log("Bot: " + e));
  st.lastM1 = rp.after;

  // 2) live price: S/L, T/P, stop-out
  const q = await get(`${API}/ticker/bookTicker?symbol=${SYM}`), bid = +q.bidPrice, ask = +q.askPrice;
  g.goldStep(a, bid, ask, now).forEach((e) => log("Bot: " + e));

  // 3) the agent, on closed candles of the bot's timeframe
  const bars = (await get(`${API}/klines?symbol=${SYM}&interval=${TFS[cfg.tf]}&limit=300`)).map(bar).slice(0, -1);
  // high-impact USD events from the free weekly calendar, refreshed hourly (its host asks for few requests)
  if (!st.newsAt || now - st.newsAt > 3600e3) {
    try {
      const cal = await get("https://nfs.faireconomy.media/ff_calendar_thisweek.json");
      st.news = cal.filter((e) => e.country === "USD" && e.impact === "High").map((e) => ({ t: Date.parse(e.date), title: e.title, forecast: e.forecast, previous: e.previous }));
      st.newsAt = now;
    } catch (e) { console.error("calendar: " + e.message); } // keep the last copy
  }
  const sig = g.goldAgent(a, bars, cfg, bid, ask, now, now, st.news || null);
  sig.ev.forEach((e) => log("Bot: " + e));

  const s = g.goldStats(a, bid, ask);
  st.equity.push({ t: now, equity: s.equity });
  st.equity = st.equity.slice(-2000);
  Object.assign(st, { lastRun: now, quote: { bid, ask, t: now }, cfg, signal: { side: sig.side, ok: sig.ok, checks: sig.checks } });
  fs.writeFileSync(file, JSON.stringify(st));
  console.log(`bid ${bid} ask ${ask} · balance ${s.balance} equity ${s.equity} · open ${a.pos.length} · ${sig.ok ? "PLACED " + sig.side + " limit" : "waiting: " + (sig.checks.find((c) => !c.pass) || {}).label}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
