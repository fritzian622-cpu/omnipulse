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

function goldOpen(a, { side, lots, sl, tp, meta }, bid, ask, now = Date.now(), from) {
  const open = side === "buy" ? ask : bid;
  const err = checkTicket(side, lots, open, sl, tp);
  if (err) return err;
  const need = goldMargin(lots, open, a.lev), st = goldStats(a, bid, ask);
  if (need > st.free) return `Not enough free margin: needs ${need.toFixed(2)}, free ${st.free.toFixed(2)}.`;
  a.pos.push({ id: a.next++, side, lots, open, sl: sl || null, tp: tp || null, t: now, from: from || "Market", ...meta });
  return "";
}

function goldPlace(a, { type, lots, price, sl, tp, meta, until }, bid, ask, now = Date.now()) {
  const side = type.startsWith("buy") ? "buy" : "sell", ref = side === "buy" ? ask : bid;
  if (!PENDING[type]) return "Unknown order type.";
  if (!(price > 0)) return "Enter the order price.";
  const ok = { buyLimit: price < ref, buyStop: price > ref, sellLimit: price > ref, sellStop: price < ref }[type];
  if (!ok) return `${PENDING[type]} price must be ${type === "buyLimit" || type === "sellStop" ? "below" : "above"} the current ${side === "buy" ? "ask" : "bid"} ${ref.toFixed(2)}.`;
  const err = checkTicket(side, lots, price, sl, tp);
  if (err) return err;
  a.orders.push({ id: a.next++, type, lots, price, sl: sl || null, tp: tp || null, t: now, ...(meta && { meta, until }) });
  return "";
}

function goldClose(a, id, bid, ask, reason = "Closed by you", now = Date.now()) {
  const i = a.pos.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const [p] = a.pos.splice(i, 1), close = p.side === "buy" ? bid : ask, profit = goldProfit(p, bid, ask);
  a.balance = r2(a.balance + profit);
  const h = { ...p, close, profit, closed: now, reason };
  keep(a.hist, h, Infinity); // every closed trade is kept, win or loss
  if (a.hist[200]) delete a.hist[200].evidence; // keep storage small: the "why it entered" notes stay on the latest 200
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
    const err = goldOpen(a, { side, lots: o.lots, sl, tp, meta: o.meta }, bid, ask, now, PENDING[o.type]);
    keep(a.ordHist, { ...o, state: err ? "Rejected" : "Filled", fill: err ? null : entry, done: now });
    ev.push(err ? `${PENDING[o.type]} #${o.id} cancelled: ${err}` : `${PENDING[o.type]} #${o.id} filled at ${entry.toFixed(2)}`);
  }
  for (const p of [...a.pos]) {
    const px = p.side === "buy" ? bid : ask;
    const sl = p.sl && (p.side === "buy" ? px <= p.sl : px >= p.sl), tp = p.tp && (p.side === "buy" ? px >= p.tp : px <= p.tp);
    if (sl || tp) { const h = goldClose(a, p.id, bid, ask, sl ? "Stop loss" : "Take profit", now); ev.push(`#${p.id} ${h.reason}: ${h.profit >= 0 ? "+" : ""}${h.profit.toFixed(2)}`); }
  }
  ev.push(...goldProtect(a, bid, ask));
  for (let st = goldStats(a, bid, ask); st.level != null && st.level < GOLD.stopOut; st = goldStats(a, bid, ask)) {
    const worst = a.pos.reduce((w, p) => (goldProfit(p, bid, ask) < goldProfit(w, bid, ask) ? p : w));
    const h = goldClose(a, worst.id, bid, ask, `Stop out (margin level ${st.level}%)`, now);
    ev.push(`#${h.id} ${h.reason}: ${h.profit.toFixed(2)}`);
  }
  return ev;
}


/* ---------- auto trade: evidence checks on closed candles ---------- */
const GOLD_AUTO = { on: false, tf: "H4", risk: 1, slAtr: 1.5, tpAtr: 3, maxSpread: 0.5, dailyLoss: 3, maxPos: 1, expiry: 12, newsBefore: 60, newsAfter: 30, pause: false };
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

// Agent trades only: once a trade is 1× its risk in profit the stop moves to the entry (it can no longer lose),
// at 2× it locks in 1× risk. Stops only ever tighten. buyPx/sellPx = best price reached for buys/sells.
function goldProtect(a, buyPx, sellPx, before = Infinity) {
  const ev = [];
  for (const p of a.pos) {
    if (!p.r || p.t >= before) continue; // replay: not in the minute it filled (the extreme may have come first)
    const up = p.side === "buy", gain = up ? buyPx - p.open : p.open - sellPx, lock = gain >= 2 * p.r ? p.r : gain >= p.r ? 0 : null;
    if (lock == null) continue;
    const sl = r2(up ? p.open + lock : p.open - lock);
    if (p.sl != null && (up ? sl <= p.sl : sl >= p.sl)) continue;
    p.sl = sl;
    ev.push(`#${p.id} stop moved to ${sl.toFixed(2)} (${lock ? "locks in profit" : "break-even: this trade can no longer lose"})`);
  }
  return ev;
}

// The auto-trade agent. bars: CLOSED candles, oldest first. Only in a clean trend (20 > 50 > 200 EMA, or the reverse) it
// places a LIMIT order on the pullback zone (20-EMA, at least ½ ATR from the price), so it fills at that exact price or not
// at all. Stop 1.5× ATR past the entry, target 3× ATR (2:1). It cancels its order when the trend flips, the move happened
// without a pullback, or the order is older than cfg.expiry candles. Returns {side, ok, checks, entry, sl, tp, lots, ev}.
// news: high-impact USD events [{t (ms), title}] or null if the calendar is unknown. No new orders, and waiting orders
// cancelled, from cfg.newsBefore min before an event to cfg.newsAfter min after: prices can jump straight through a stop.
function goldAgent(a, bars, cfg, bid, ask, quoteAt, now = Date.now(), news = null) {
  const checks = [], ev = [], add = (label, pass, detail) => checks.push({ label, pass: !!pass, detail }), f2 = (x) => x.toFixed(2);
  if (bars.length < 210) { add("Enough price history (210 candles)", false, `${bars.length} candles`); return { side: null, ok: false, checks, ev }; }
  const c = bars.map((b) => b.close), last = bars.at(-1), e20 = ema(c, 20), e50 = ema(c, 50), e200 = ema(c, 200), r = rsi(c), vol = atr(bars);
  const up = e50 > e200, side = up ? "buy" : "sell", type = up ? "buyLimit" : "sellLimit";
  const near = (news || []).find((e) => e.t - now <= cfg.newsBefore * 60e3 && now - e.t <= cfg.newsAfter * 60e3);
  const hhmm = (t) => new Date(t).toISOString().slice(11, 16) + " UTC";
  for (const o of a.orders.filter((x) => x.meta && x.meta.auto)) {
    const why = cfg.pause ? "war mode on" : o.type !== type ? "trend flipped" : near ? `news: ${near.title} at ${hhmm(near.t)}` : (up ? last.close < e50 : last.close > e50) ? "price crossed the 50-EMA: trend breaking" : (up ? bid >= o.tp : ask <= o.tp) ? "price reached the target without a pullback" : last.time >= o.until ? `no pullback within ${cfg.expiry} candles` : "";
    if (why && goldCancel(a, o.id, now)) ev.push(`${PENDING[o.type]} #${o.id} cancelled: ${why}`);
  }
  add("War mode off", !cfg.pause, cfg.pause ? "paused by you: no new orders until you turn it off (open trades keep their S/L and T/P)" : "off");
  add("Fresh price (under 10 s old)", now - quoteAt < 10e3, `${Math.round((now - quoteAt) / 1000)} s old`);
  add(`Clean ${up ? "uptrend: 20 > 50 > 200" : "downtrend: 20 < 50 < 200"} EMA`, up ? e20 > e50 && e50 > e200 : e20 < e50 && e50 < e200, `${f2(e20)} / ${f2(e50)} / ${f2(e200)}`);
  add(`Price ${up ? "above" : "below"} 50-EMA (trend not breaking)`, up ? last.close > e50 : last.close < e50, `close ${f2(last.close)}, 50-EMA ${f2(e50)}`);
  add(`RSI(14) ${up ? "≤ 70 (not overbought)" : "≥ 30 (not oversold)"}`, up ? r <= 70 : r >= 30, f2(r));
  const next = (news || []).filter((e) => e.t > now - cfg.newsAfter * 60e3).sort((x, y) => x.t - y.t)[0];
  add(`No big USD news ${cfg.newsBefore} min before / ${cfg.newsAfter} min after`, !near,
    !news ? "calendar unavailable" : near ? `${near.title} at ${hhmm(near.t)}` : next ? `next: ${next.title} in ${Math.round((next.t - now) / 3600e3)} h` : "none left this week");
  add(`Spread ≤ ${cfg.maxSpread}`, ask - bid <= cfg.maxSpread, f2(ask - bid));
  const lossToday = a.hist.filter((h) => today(h.closed) === today(now)).reduce((s, h) => s + h.profit, 0), limit = (a.start * cfg.dailyLoss) / 100;
  add(`Daily loss under ${cfg.dailyLoss}%`, lossToday > -limit, `today ${lossToday.toFixed(2)} (limit -${limit.toFixed(2)})`);
  const busy = a.pos.filter((p) => p.auto).length + a.orders.filter((o) => o.meta && o.meta.auto).length;
  add(`Agent trades + orders < ${cfg.maxPos}`, busy < cfg.maxPos, `${busy} now`);
  add("One plan per candle", a.autoBar !== last.time, a.autoBar === last.time ? "already planned this candle" : "free");
  const entry = r2(up ? Math.min(e20, ask - vol / 2) : Math.max(e20, bid + vol / 2)), dist = vol * cfg.slAtr;
  const sl = r2(up ? entry - dist : entry + dist), tp = r2(up ? entry + vol * cfg.tpAtr : entry - vol * cfg.tpAtr);
  const eq = goldStats(a, bid, ask).equity, lots = Math.min(GOLD.maxLot, Math.floor(((eq * cfg.risk) / 100 / (dist * GOLD.contract)) * 100) / 100);
  add(`Size for ${cfg.risk}% risk ≥ 0.01 lot`, lots >= GOLD.minLot, `${lots.toFixed(2)} lots (S/L ${f2(dist)} = ${cfg.slAtr}× ATR ${f2(vol)})`);
  const ok = checks.every((x) => x.pass);
  if (ok) {
    a.autoBar = last.time;
    const evidence = checks.map((x) => `${x.label}: ${x.detail}`), until = last.time + (last.time - bars.at(-2).time) * cfg.expiry;
    const err = goldPlace(a, { type, lots, price: entry, sl, tp, meta: { auto: true, r: r2(dist), evidence }, until }, bid, ask, now);
    ev.push(err ? `${PENDING[type]} skipped: ${err}` : `${PENDING[type]} ${lots.toFixed(2)} at ${f2(entry)} · S/L ${f2(sl)} · T/P ${f2(tp)} (#${a.next - 1}), all ${checks.length} checks passed`);
  }
  return { side, ok, checks, entry, sl, tp, lots, ev };
}


// 24/7 bot: replay closed 1-minute candles since the last run. Pending orders fill at their price, S/L and T/P close at
// their level. Cautious reading of a candle: if it touched both S/L and T/P, the stop loss counts; a trade is checked for
// its stop loss in the minute it filled but its target only from the next minute; stops tighten after the minute's checks.
// A trade opened at the live price is checked from its first whole minute (the live price covered the rest).
function goldReplay(a, candles, after) {
  const ev = [], hit = (p, c) => { const up = p.side === "buy"; return p.sl && (up ? c.low <= p.sl : c.high >= p.sl) ? "sl" : p.tp && (up ? c.high >= p.tp : c.low <= p.tp) ? "tp" : ""; };
  const shut = (p, at, reason, t) => { const h = goldClose(a, p.id, at, at, reason, t); ev.push(`#${h.id} ${reason} at ${at.toFixed(2)}: ${h.profit >= 0 ? "+" : ""}${h.profit.toFixed(2)}`); };
  for (const c of candles) {
    if (c.time <= after) continue;
    const end = (c.time + 60) * 1000;
    for (const p of [...a.pos]) {
      if (c.time * 1000 < p.t) continue; // this minute started before the trade opened
      const h = hit(p, c);
      if (h) shut(p, h === "sl" ? p.sl : p.tp, h === "sl" ? "Stop loss" : "Take profit", end);
    }
    for (const o of [...a.orders]) {
      if (c.time * 1000 < o.t || !{ buyLimit: c.low <= o.price, buyStop: c.high >= o.price, sellLimit: c.high >= o.price, sellStop: c.low <= o.price }[o.type]) continue;
      a.orders = a.orders.filter((x) => x !== o);
      const err = goldOpen(a, { side: o.type.startsWith("buy") ? "buy" : "sell", lots: o.lots, sl: o.sl, tp: o.tp, meta: o.meta }, o.price, o.price, end, PENDING[o.type]);
      keep(a.ordHist, { ...o, state: err ? "Rejected" : "Filled", fill: err ? null : o.price, done: end });
      ev.push(err ? `${PENDING[o.type]} #${o.id} cancelled: ${err}` : `${PENDING[o.type]} #${o.id} filled at ${o.price.toFixed(2)}`);
      const p = !err && a.pos.at(-1);
      if (p && hit(p, c) === "sl") shut(p, p.sl, "Stop loss", end);
    }
    ev.push(...goldProtect(a, c.high, c.low, end));
    after = c.time;
  }
  return { ev, after };
}

// Closed 1-minute candles after `after` (unix s), oldest first. get = a fetch-JSON function. Pages through long gaps
// (phone closed overnight, delayed bot runs). shortcut: stops after 30 pages (~3 weeks); older gaps are not replayed.
async function goldMinutes(get, api, sym, after, now = Date.now()) {
  const out = [], done = (t) => t + 60 <= now / 1000;
  for (let from = after + 60, page = 0; done(from) && page < 30; page++) {
    const rows = await get(`${api}/klines?symbol=${sym}&interval=1m&startTime=${from * 1000}&limit=1000`);
    const bars = rows.map((r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4] })).filter((b) => done(b.time));
    out.push(...bars);
    if (rows.length < 1000 || !bars.length) break;
    from = bars.at(-1).time + 60;
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { GOLD, PENDING, newGoldAccount, goldProfit, goldMargin, goldStats, checkTicket, goldOpen, goldPlace, goldClose, goldModify, goldCancel, goldStep, GOLD_AUTO, goldAgent, goldProtect, goldReplay, goldMinutes, ema, rsi, atr };
