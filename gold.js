/* Gold demo trading engine: pure functions, no DOM, so node can test it (gold.test.js).
   Standard gold CFD terms: 1 lot = 100 oz, margin = lots x 100 x price / leverage, stop-out at 50% margin level.
   Buys open at the ask and close at the bid; sells open at the bid and close at the ask. */
const GOLD = { contract: 100, start: 10000, stopOut: 50, minLot: 0.01, maxLot: 100 };
const PENDING = { buyLimit: "Buy Limit", sellLimit: "Sell Limit", buyStop: "Buy Stop", sellStop: "Sell Stop" };

const newGoldAccount = (lev = 100, start = GOLD.start) => ({ balance: start, start, lev, next: 1, pos: [], orders: [], hist: [], ordHist: [], journal: [] });
const keep = (list, item, max = 200) => { list.unshift(item); list.length = Math.min(list.length, max); };
const r2 = (x) => Math.round(x * 100) / 100;
const goldProfit = (p, bid, ask) => r2((p.side === "buy" ? bid - p.open : p.open - ask) * p.lots * GOLD.contract);
const goldMargin = (lots, price, lev) => r2((lots * GOLD.contract * price) / lev);

function goldStats(a, bid, ask) {
  const float = r2(a.pos.reduce((s, p) => s + goldProfit(p, bid, ask), 0));
  const margin = r2(a.pos.reduce((s, p) => s + goldMargin(p.lots, p.open, a.lev), 0));
  const equity = r2(a.balance + float);
  return { balance: a.balance, float, equity, margin, free: r2(equity - margin), level: margin ? r2((equity / margin) * 100) : null };
}

// side "buy"|"sell", entry = the price it opens at. Returns an error message, or "" if valid.
function checkTicket(side, lots, entry, sl, tp) {
  if (!(lots >= GOLD.minLot && lots <= GOLD.maxLot) || Math.abs(lots * 100 - Math.round(lots * 100)) > 1e-9) return `Lots must be ${GOLD.minLot}–${GOLD.maxLot} in steps of 0.01.`;
  if (!(entry > 0)) return "No live price yet.";
  if (sl && (side === "buy" ? sl >= entry : sl <= entry)) return `Stop loss must be ${side === "buy" ? "below" : "above"} ${entry.toFixed(2)}.`;
  if (tp && (side === "buy" ? tp <= entry : tp >= entry)) return `Take profit must be ${side === "buy" ? "above" : "below"} ${entry.toFixed(2)}.`;
  return "";
}

function goldOpen(a, { side, lots, sl, tp }, bid, ask, now = Date.now(), from) {
  const open = side === "buy" ? ask : bid;
  const err = checkTicket(side, lots, open, sl, tp);
  if (err) return err;
  const need = goldMargin(lots, open, a.lev), st = goldStats(a, bid, ask);
  if (need > st.free) return `Not enough free margin: needs ${need.toFixed(2)}, free ${st.free.toFixed(2)}.`;
  a.pos.push({ id: a.next++, side, lots, open, sl: sl || null, tp: tp || null, t: now, from: from || "Market" });
  return "";
}

function goldPlace(a, { type, lots, price, sl, tp }, bid, ask, now = Date.now()) {
  const side = type.startsWith("buy") ? "buy" : "sell", ref = side === "buy" ? ask : bid;
  if (!PENDING[type]) return "Unknown order type.";
  if (!(price > 0)) return "Enter the order price.";
  const ok = { buyLimit: price < ref, buyStop: price > ref, sellLimit: price > ref, sellStop: price < ref }[type];
  if (!ok) return `${PENDING[type]} price must be ${type === "buyLimit" || type === "sellStop" ? "below" : "above"} the current ${side === "buy" ? "ask" : "bid"} ${ref.toFixed(2)}.`;
  const err = checkTicket(side, lots, price, sl, tp);
  if (err) return err;
  a.orders.push({ id: a.next++, type, lots, price, sl: sl || null, tp: tp || null, t: now });
  return "";
}

function goldClose(a, id, bid, ask, reason = "Closed by you", now = Date.now()) {
  const i = a.pos.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const [p] = a.pos.splice(i, 1), close = p.side === "buy" ? bid : ask, profit = goldProfit(p, bid, ask);
  a.balance = r2(a.balance + profit);
  const h = { ...p, close, profit, closed: now, reason };
  keep(a.hist, h);
  return h;
}

// Change SL/TP of an open position; levels are checked against the price it would close at now.
function goldModify(a, id, sl, tp, bid, ask) {
  const p = a.pos.find((x) => x.id === id);
  if (!p) return "Position not found.";
  const px = p.side === "buy" ? bid : ask, below = p.side === "buy";
  if (sl && (below ? sl >= px : sl <= px)) return `Stop loss must be ${below ? "below" : "above"} the current price ${px.toFixed(2)}.`;
  if (tp && (below ? tp <= px : tp >= px)) return `Take profit must be ${below ? "above" : "below"} the current price ${px.toFixed(2)}.`;
  p.sl = sl || null; p.tp = tp || null;
  return "";
}

function goldCancel(a, id, now = Date.now()) {
  const o = a.orders.find((x) => x.id === id);
  if (!o) return false;
  a.orders = a.orders.filter((x) => x !== o);
  keep(a.ordHist, { ...o, state: "Cancelled", done: now });
  return true;
}

// Run on every price update: fill pending orders, then take profit / stop loss, then stop-out. Returns what happened.
function goldStep(a, bid, ask, now = Date.now()) {
  const ev = [];
  for (const o of [...a.orders]) {
    const hit = { buyLimit: ask <= o.price, buyStop: ask >= o.price, sellLimit: bid >= o.price, sellStop: bid <= o.price }[o.type];
    if (!hit) continue;
    a.orders = a.orders.filter((x) => x !== o);
    const side = o.type.startsWith("buy") ? "buy" : "sell", entry = side === "buy" ? ask : bid;
    // a gap past SL/TP can make them invalid at the fill price: drop the bad level rather than refuse the fill
    const sl = o.sl && (side === "buy" ? o.sl < entry : o.sl > entry) ? o.sl : null, tp = o.tp && (side === "buy" ? o.tp > entry : o.tp < entry) ? o.tp : null;
    const err = goldOpen(a, { side, lots: o.lots, sl, tp }, bid, ask, now, PENDING[o.type]);
    keep(a.ordHist, { ...o, state: err ? "Rejected" : "Filled", fill: err ? null : entry, done: now });
    ev.push(err ? `${PENDING[o.type]} #${o.id} cancelled: ${err}` : `${PENDING[o.type]} #${o.id} filled at ${entry.toFixed(2)}`);
  }
  for (const p of [...a.pos]) {
    const px = p.side === "buy" ? bid : ask;
    const sl = p.sl && (p.side === "buy" ? px <= p.sl : px >= p.sl), tp = p.tp && (p.side === "buy" ? px >= p.tp : px <= p.tp);
    if (sl || tp) { const h = goldClose(a, p.id, bid, ask, sl ? "Stop loss" : "Take profit", now); ev.push(`#${p.id} ${h.reason}: ${h.profit >= 0 ? "+" : ""}${h.profit.toFixed(2)}`); }
  }
  for (let st = goldStats(a, bid, ask); st.level != null && st.level < GOLD.stopOut; st = goldStats(a, bid, ask)) {
    const worst = a.pos.reduce((w, p) => (goldProfit(p, bid, ask) < goldProfit(w, bid, ask) ? p : w));
    const h = goldClose(a, worst.id, bid, ask, `Stop out (margin level ${st.level}%)`, now);
    ev.push(`#${h.id} ${h.reason}: ${h.profit.toFixed(2)}`);
  }
  return ev;
}


/* ---------- auto trade: evidence checks on closed candles ---------- */
const GOLD_AUTO = { on: false, tf: "H1", risk: 1, slAtr: 1.5, tpAtr: 3, maxSpread: 0.5, dailyLoss: 3, maxPos: 1 };
function ema(vals, n) { const k = 2 / (n + 1); let e = vals.slice(0, n).reduce((s, v) => s + v, 0) / n; for (let i = n; i < vals.length; i++) e = vals[i] * k + e * (1 - k); return e; }
function rsi(closes, n = 14) { // Wilder's RSI
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; d > 0 ? (g += d) : (l -= d); }
  g /= n; l /= n;
  for (let i = n + 1; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
function atr(bars, n = 14) {
  const tr = bars.slice(1).map((b, i) => Math.max(b.high - b.low, Math.abs(b.high - bars[i].close), Math.abs(b.low - bars[i].close)));
  let a = tr.slice(0, n).reduce((s, v) => s + v, 0) / n;
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
const today = (t) => new Date(t).toDateString();

// bars: CLOSED candles, oldest first ({open,high,low,close}). Returns {side, ok, checks, sl, tp, lots}.
function goldSignal(a, bars, cfg, bid, ask, quoteAt, now = Date.now(), lastEntryBar = null) {
  const checks = [], add = (label, pass, detail) => checks.push({ label, pass: !!pass, detail });
  if (bars.length < 210) { add("Enough price history (210 candles)", false, `${bars.length} candles`); return { side: null, ok: false, checks }; }
  const c = bars.map((b) => b.close), last = bars.at(-1), e20 = ema(c, 20), e50 = ema(c, 50), e200 = ema(c, 200), r = rsi(c), vol = atr(bars);
  const side = e50 > e200 ? "buy" : "sell", up = side === "buy", entry = up ? ask : bid;
  const f2 = (x) => x.toFixed(2);
  add("Fresh price (under 10 s old)", now - quoteAt < 10e3, `${Math.round((now - quoteAt) / 1000)} s old`);
  add(`Trend: 50-EMA ${up ? "above" : "below"} 200-EMA`, true, `${f2(e50)} vs ${f2(e200)} → ${up ? "uptrend, looking to buy" : "downtrend, looking to sell"}`);
  add(`Price ${up ? "above" : "below"} 20-EMA`, up ? last.close > e20 : last.close < e20, `close ${f2(last.close)}, 20-EMA ${f2(e20)}`);
  add(`RSI(14) ${up ? "50–70" : "30–50"} (momentum, not stretched)`, up ? r >= 50 && r <= 70 : r >= 30 && r <= 50, f2(r));
  add(`Last candle closed ${up ? "up" : "down"}`, up ? last.close > last.open : last.close < last.open, `${f2(last.open)} → ${f2(last.close)}`);
  add(`Spread ≤ ${cfg.maxSpread}`, ask - bid <= cfg.maxSpread, f2(ask - bid));
  const lossToday = a.hist.filter((h) => today(h.closed) === today(now)).reduce((s, h) => s + h.profit, 0), limit = (a.start * cfg.dailyLoss) / 100;
  add(`Daily loss under ${cfg.dailyLoss}%`, lossToday > -limit, `today ${lossToday.toFixed(2)} (limit -${limit.toFixed(2)})`);
  const open = a.pos.filter((p) => p.auto).length;
  add(`Open auto trades < ${cfg.maxPos}`, open < cfg.maxPos, `${open} open`);
  add("One entry per candle", lastEntryBar !== last.time, lastEntryBar === last.time ? "already traded this candle" : "free");
  const dist = vol * cfg.slAtr, sl = r2(up ? entry - dist : entry + dist), tp = r2(up ? entry + vol * cfg.tpAtr : entry - vol * cfg.tpAtr);
  const eq = goldStats(a, bid, ask).equity, lots = Math.floor(((eq * cfg.risk) / 100 / (dist * GOLD.contract)) * 100) / 100;
  add(`Size for ${cfg.risk}% risk ≥ 0.01 lot`, lots >= GOLD.minLot, `${lots.toFixed(2)} lots (S/L ${f2(dist)} away = ${cfg.slAtr}× ATR ${f2(vol)})`);
  return { side, ok: checks.every((x) => x.pass), checks, sl, tp, lots: Math.min(lots, GOLD.maxLot), entry };
}


// 24/7 bot: replay closed 1-minute candles since the last run and close at the S/L or T/P price a candle touched.
// If one candle touched both, the stop loss is assumed first (the cautious reading of a candle).
function goldReplay(a, candles, after) {
  const ev = [];
  for (const c of candles) {
    if (c.time <= after) continue;
    for (const p of [...a.pos]) {
      if ((c.time + 60) * 1000 <= p.t) continue; // this minute ended before the trade opened
      const up = p.side === "buy", sl = p.sl && (up ? c.low <= p.sl : c.high >= p.sl), tp = p.tp && (up ? c.high >= p.tp : c.low <= p.tp);
      if (!sl && !tp) continue;
      const at = sl ? p.sl : p.tp, h = goldClose(a, p.id, at, at, sl ? "Stop loss" : "Take profit", (c.time + 60) * 1000);
      ev.push(`#${h.id} ${h.reason} at ${at.toFixed(2)}: ${h.profit >= 0 ? "+" : ""}${h.profit.toFixed(2)}`);
    }
    after = c.time;
  }
  return { ev, after };
}

if (typeof module !== "undefined") module.exports = { GOLD, PENDING, newGoldAccount, goldProfit, goldMargin, goldStats, checkTicket, goldOpen, goldPlace, goldClose, goldModify, goldCancel, goldStep, GOLD_AUTO, goldSignal, goldReplay, ema, rsi, atr };
