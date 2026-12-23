// Replays real PAXG/USDT history through the same agent and replay code the bot uses.
//   node bot/backtest.js [days=120] [tf=H1]   (1-minute candles are cached in bot/.cache/, not committed)
const fs = require("fs"), path = require("path"), g = require("../gold.js");
const API = "https://data-api.binance.vision/api/v3/klines?symbol=PAXGUSDT", SEC = { M15: 900, H1: 3600, H4: 14400 };
const days = +(process.argv[2] || 120), tf = process.argv[3] || "H1", step = SEC[tf];
const bar = (r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4] });

async function minutes(from, to) {
  const f = path.join(__dirname, ".cache", `m1-${from}-${to}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f));
  const out = [];
  for (let t = from; t < to; ) {
    const rows = await (await fetch(`${API}&interval=1m&limit=1000&startTime=${t * 1000}`)).json();
    if (!rows.length) break;
    out.push(...rows.map(bar).filter((b) => b.time < to));
    t = out.at(-1).time + 60;
  }
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(out));
  return out;
}
const group = (m1, sec) => { const out = []; for (const b of m1) { const t = b.time - (b.time % sec), l = out.at(-1); if (l && l.time === t) { l.high = Math.max(l.high, b.high); l.low = Math.min(l.low, b.low); l.close = b.close; } else out.push({ ...b, time: t }); } return out; };

function run(m1, cfg, fromT, toT) {
  const a = g.newGoldAccount(cfg.lev || 100, cfg.deposit || 10000), bars = group(m1, step);
  let k = 0, lastM1 = 0;
  for (let i = 210; i < bars.length; i++) {
    const t = bars[i].time; // bar i-1 just closed at t
    if (t < fromT || t >= toT) continue;
    while (k < m1.length && m1[k].time < t) k++;
    lastM1 = g.goldReplay(a, m1.slice(Math.max(0, k - step / 60), k), lastM1).after;
    const px = m1[k - 1].close, bid = px, ask = px + 0.02;
    g.goldStep(a, bid, ask, t * 1000);
    g.goldAgent(a, bars.slice(i - 300 < 0 ? 0 : i - 300, i), cfg, bid, ask, t * 1000, t * 1000);
  }
  const end = m1.filter((b) => b.time < toT).at(-1).close;
  for (const p of [...a.pos]) g.goldClose(a, p.id, end, end, "End of test", toT * 1000);
  const h = a.hist, win = h.filter((x) => x.profit > 0), loss = h.filter((x) => x.profit < 0);
  let peak = a.start, eq = a.start, dd = 0;
  for (const x of [...h].reverse()) { eq += x.profit; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak); }
  return { trades: h.length, wins: win.length, losses: loss.length, breakEven: h.length - win.length - loss.length, profit: +(a.balance - a.start).toFixed(2), maxDrawdownPct: +(dd * 100).toFixed(1) };
}

(async () => {
  const to = Math.floor(Date.now() / 3600e3) * 3600, from = to - days * 86400 - 300 * step;
  const m1 = await minutes(from, to), mid = to - Math.floor(days / 2) * 86400;
  const cfg = { ...g.GOLD_AUTO, ...JSON.parse(fs.readFileSync(path.join(__dirname, "gold-bot-config.json"))), tf, ...JSON.parse(process.argv[4] || "{}") };
  console.log(tf, `${days} days`, "first half:", JSON.stringify(run(m1, cfg, 0, mid)));
  console.log(tf, `${days} days`, "second half:", JSON.stringify(run(m1, cfg, mid, to)));
  console.log(tf, `${days} days`, "all:", JSON.stringify(run(m1, cfg, 0, to)));
})();
