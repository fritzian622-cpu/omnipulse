// Run: node gold.test.js
const assert = require("assert");
const g = require("./gold.js");

// margin and profit: 1 lot = 100 oz
let a = g.newGoldAccount(100);
assert.strictEqual(g.goldMargin(1, 3000, 100), 3000);
assert.strictEqual(g.goldOpen(a, { side: "buy", lots: 0.1 }, 3000, 3000.5), "");
assert.strictEqual(a.pos[0].open, 3000.5); // buys at the ask
assert.strictEqual(g.goldProfit(a.pos[0], 3010.5, 3011), 100); // +$10 x 10 oz
let s = g.goldStats(a, 3010.5, 3011);
assert.deepStrictEqual([s.equity, s.margin], [10100, 300.05]);

// ticket validation
assert.match(g.checkTicket("buy", 0.001, 3000), /Lots/);
assert.match(g.checkTicket("buy", 0.1, 3000, 3005), /Stop loss must be below/);
assert.match(g.checkTicket("sell", 0.1, 3000, 0, 3005), /Take profit must be below/);
assert.match(g.goldOpen(a, { side: "buy", lots: 50 }, 3000, 3000.5), /Not enough free margin/);

// take profit and stop loss close at the right side of the spread
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "buy", lots: 0.1, sl: 2990, tp: 3020 }, 3000, 3000);
g.goldOpen(a, { side: "sell", lots: 0.1, sl: 3010, tp: 2980 }, 3000, 3000);
assert.deepStrictEqual(g.goldStep(a, 3005, 3005), []);
let ev = g.goldStep(a, 3020, 3020.4); // buy TP (bid 3020) and sell SL (ask 3020.4 >= 3010)
assert.strictEqual(ev.length, 2);
assert.deepStrictEqual(a.hist.map((h) => [h.reason, h.profit]).sort(), [["Stop loss", -204], ["Take profit", 200]]);
assert.strictEqual(a.balance, 9996);

// pending orders: validation and fills
a = g.newGoldAccount(100);
assert.match(g.goldPlace(a, { type: "buyLimit", lots: 0.1, price: 3010 }, 3000, 3000.5), /below the current ask/);
assert.strictEqual(g.goldPlace(a, { type: "buyLimit", lots: 0.1, price: 2990, tp: 3000 }, 3000, 3000.5), "");
assert.strictEqual(g.goldPlace(a, { type: "sellStop", lots: 0.1, price: 2995 }, 3000, 3000.5), "");
ev = g.goldStep(a, 2994, 2994.5); // sell stop hits (bid <= 2995); buy limit not yet (ask 2994.5 > 2990)
assert.deepStrictEqual([a.pos.length, a.orders.length], [1, 1]);
ev = g.goldStep(a, 2989.5, 2990);
assert.ok(ev.some((e) => e.includes("Buy Limit") && e.includes("filled")));
assert.strictEqual(a.pos.find((p) => p.side === "buy").tp, 3000);

// stop-out closes the worst position once margin level < 50%
a = g.newGoldAccount(500);
g.goldOpen(a, { side: "buy", lots: 10 }, 3000, 3000); // margin 6000
assert.deepStrictEqual(g.goldStep(a, 2993.1, 2993.1), []); // -6,900: equity 3,100 = 51.7% level, still open
ev = g.goldStep(a, 2992.9, 2992.9); // -7,100: equity 2,900 = 48.3% < 50% -> stop out
assert.strictEqual(a.pos.length, 0);
assert.ok(ev[0].includes("Stop out"));

// modify SL/TP against the live exit price; cancel and fill go to order history
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "sell", lots: 0.1 }, 3000, 3000.5);
assert.match(g.goldModify(a, 1, 2999, 0, 3000, 3000.5), /Stop loss must be above the current price 3000.50/);
assert.strictEqual(g.goldModify(a, 1, 3010, 2990, 3000, 3000.5), "");
assert.deepStrictEqual([a.pos[0].sl, a.pos[0].tp], [3010, 2990]);
g.goldPlace(a, { type: "buyStop", lots: 0.1, price: 3010 }, 3000, 3000.5);
assert.ok(g.goldCancel(a, 2));
assert.deepStrictEqual([a.orders.length, a.ordHist[0].state], [0, "Cancelled"]);
g.goldPlace(a, { type: "sellLimit", lots: 0.1, price: 3005 }, 3000, 3000.5);
g.goldStep(a, 3005, 3005.5);
assert.deepStrictEqual([a.ordHist[0].state, a.ordHist[0].fill], ["Filled", 3005]);

// indicators on known series
assert.ok(Math.abs(g.ema([1, 2, 3, 4, 5], 5) - 3) < 1e-9);
assert.strictEqual(g.rsi(Array.from({ length: 30 }, (_, i) => i)), 100); // only gains
// agent: clean uptrend -> buy LIMIT below the price, S/L and T/P from ATR, size from 1% risk; one plan at a time
const T0 = 1e9, now = Date.now(), cfg = { ...g.GOLD_AUTO };
const mk = (n, f) => Array.from({ length: n }, (_, i) => { const base = 3000 + i * 0.5 + f(i); return { time: T0 + i * 3600, open: base - 0.6, high: base + 1, low: base - 1.2, close: base }; });
let bars = mk(260, (i) => (i % 3 === 0 ? -2 : 0));
a = g.newGoldAccount(100);
let sig = g.goldAgent(a, bars, cfg, 3130, 3130.2, now, now);
assert.ok(sig.ok, JSON.stringify(sig.checks.filter((c) => !c.pass)));
let o = a.orders[0];
assert.strictEqual(o.type, "buyLimit");
assert.ok(o.price < 3130.2 && o.sl < o.price && o.tp > o.price && Math.abs((o.tp - o.price) / (o.price - o.sl) - 2) < 0.01, JSON.stringify(o));
const risk = (o.price - o.sl) * o.lots * 100;
assert.ok(risk <= 100 && risk > 50, "risk about 1% of 10,000: " + risk);
assert.ok(!g.goldAgent(a, bars, cfg, 3130, 3130.2, now, now).ok); // already has an order
assert.ok(!g.goldAgent(g.newGoldAccount(100), bars, cfg, 3130, 3131, now, now).ok); // spread
assert.ok(!g.goldAgent(g.newGoldAccount(100), bars, cfg, 3130, 3130.2, now - 20e3, now).ok); // stale price
assert.ok(!g.goldAgent(g.newGoldAccount(100), bars.slice(0, 100), cfg, 3130, 3130.2, now, now).ok); // short history
let b = g.newGoldAccount(100); b.hist.push({ closed: now, profit: -400 });
assert.ok(!g.goldAgent(b, bars, cfg, 3130, 3130.2, now, now).ok); // daily loss limit
// cancels its order when the target is reached without a fill, or after cfg.expiry candles
sig = g.goldAgent(a, bars, cfg, o.tp + 1, o.tp + 1.2, now, now);
assert.deepStrictEqual([a.orders.length, a.ordHist[0].state], [0, "Cancelled"]);
b = g.newGoldAccount(100); g.goldAgent(b, bars, cfg, 3130, 3130.2, now, now);
const later = [...bars, ...mk(272, (i) => (i % 3 === 0 ? -2 : 0)).slice(260)];
const ex = g.goldAgent(b, later, cfg, b.orders[0].price + 1, b.orders[0].price + 1.2, now, now);
assert.ok(ex.ev[0].includes("no pullback within 12 candles"), ex.ev.join());

// news: blocked and waiting order cancelled within 60 min before / 30 min after a big USD event
b = g.newGoldAccount(100);
assert.ok(g.goldAgent(b, bars, cfg, 3130, 3130.2, now, now, [{ t: now + 3 * 3600e3, title: "CPI m/m" }]).ok);
let nw = g.goldAgent(b, bars, cfg, 3130, 3130.2, now, now + 1, [{ t: now + 30 * 60e3, title: "CPI m/m" }]);
assert.ok(!nw.ok && nw.ev[0].includes("news: CPI m/m"), nw.ev.join());
assert.ok(!g.goldAgent(g.newGoldAccount(100), bars, cfg, 3130, 3130.2, now, now, [{ t: now - 20 * 60e3, title: "NFP" }]).ok);

// war mode: no new orders, waiting agent order cancelled
b = g.newGoldAccount(100); g.goldAgent(b, bars, cfg, 3130, 3130.2, now, now);
nw = g.goldAgent(b, bars, { ...cfg, pause: true }, 3130, 3130.2, now, now + 1);
assert.ok(!nw.ok && nw.ev[0].includes("war mode on") && b.orders.length === 0, nw.ev.join());

// protection: at 1× risk in profit the stop goes to entry, at 2× it locks 1× risk; only tightens; manual trades untouched
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "sell", lots: 0.1, sl: 3010, tp: 2970, meta: { auto: true, r: 10 } }, 3000, 3000);
g.goldOpen(a, { side: "sell", lots: 0.1, sl: 3010, tp: 2970 }, 3000, 3000);
g.goldStep(a, 2995, 2995);
assert.deepStrictEqual(a.pos.map((p) => p.sl), [3010, 3010]);
g.goldStep(a, 2990, 2990);
assert.deepStrictEqual(a.pos.map((p) => p.sl), [3000, 3010]);
g.goldStep(a, 2979, 2979);
assert.strictEqual(a.pos[0].sl, 2990);
g.goldStep(a, 2985, 2985);
assert.strictEqual(a.pos[0].sl, 2990); // never loosens
g.goldStep(a, 2990, 2990);
assert.deepStrictEqual([a.hist[0].reason, a.hist[0].profit], ["Stop loss", 100]); // locked-in profit

// replay fills a limit order at its exact price; a fill-minute that also touched the stop counts as a loss
a = g.newGoldAccount(100);
g.goldPlace(a, { type: "sellLimit", lots: 0.1, price: 3010, sl: 3020, tp: 2990, meta: { auto: true, r: 10 } }, 3000, 3000, 0);
const m = (n, low, high) => ({ time: n * 60, open: 3000, high, low, close: 3000 });
g.goldReplay(a, [m(1, 2999, 3005), m(2, 3004, 3011)], 0);
assert.deepStrictEqual([a.pos[0].open, a.pos[0].sl, a.ordHist[0].state], [3010, 3020, "Filled"]);
g.goldReplay(a, [m(3, 2999, 3009), m(4, 2985, 3005)], 2 * 60);
assert.deepStrictEqual([a.hist[0].reason, a.hist[0].close, a.balance], ["Take profit", 2990, 10200]);
a = g.newGoldAccount(100);
g.goldPlace(a, { type: "sellLimit", lots: 0.1, price: 3010, sl: 3020, tp: 2990 }, 3000, 3000, 0);
g.goldReplay(a, [m(1, 3000, 3025)], 0);
assert.deepStrictEqual([a.hist[0].reason, a.hist[0].profit], ["Stop loss", -100]);

// bot replay: S/L or T/P touched by a 1-minute candle closes at that level; both touched -> stop loss
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "buy", lots: 0.1, sl: 2990, tp: 3020 }, 3000, 3000, 1000 * 60 * 100);
g.goldOpen(a, { side: "sell", lots: 0.1, sl: 3010, tp: 2980 }, 3000, 3000, 1000 * 60 * 100);
const c = (m, low, high) => ({ time: m * 60, open: 3000, high, low, close: 3000 });
let rp = g.goldReplay(a, [c(98, 2900, 3100), c(100, 2995, 3005), c(101, 2989, 3011)], 0); // minute 98 is before the open: ignored
assert.deepStrictEqual(a.hist.map((h) => [h.side, h.reason, h.close]).sort(), [["buy", "Stop loss", 2990], ["sell", "Stop loss", 3010]]);
assert.strictEqual(rp.after, 101 * 60);
assert.strictEqual(g.goldReplay(a, [c(101, 0, 9999)], rp.after).ev.length, 0); // already-seen candles skipped

// a trade opened mid-minute is not judged on that minute's earlier prices
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "buy", lots: 0.1, sl: 2990, tp: 3020 }, 3000, 3000, (5 * 60 + 30) * 1000);
g.goldReplay(a, [m(5, 2980, 3001), m(6, 2995, 3005)], 0);
assert.strictEqual(a.pos.length, 1);
g.goldReplay(a, [m(7, 2989, 3005)], 6 * 60);
assert.deepStrictEqual([a.hist[0].reason, a.hist[0].close], ["Stop loss", 2990]);

// goldMinutes pages through long gaps and drops the minute still forming
(async () => {
  const urls = [], rows = (from, n) => Array.from({ length: n }, (_, i) => [(from + i * 60) * 1000, "1", "2", "0.5", "1.5"]);
  const get = async (u) => { urls.push(u); const from = +u.match(/startTime=(\d+)/)[1] / 1000; return rows(from, Math.min(1000, (2500 * 60 - from) / 60 + 1)); };
  const out = await g.goldMinutes(get, "X", "S", -60, 2500 * 60 * 1000);
  assert.strictEqual(urls.length, 3);
  assert.deepStrictEqual([out.length, out[0].time, out.at(-1).time], [2500, 0, 2499 * 60]);
  // every closed trade is kept (no 200 cap); notes trimmed on old ones
a = g.newGoldAccount(100);
for (let i = 0; i < 250; i++) { g.goldOpen(a, { side: i % 2 ? "buy" : "sell", lots: 0.01, meta: { evidence: ["x"] } }, 3000, 3000); g.goldClose(a, a.pos[0].id, 3001, 3001); }
assert.deepStrictEqual([a.hist.length, a.hist.filter((h) => h.evidence).length, a.hist.at(-1).id], [250, 200, 1]);
  console.log("gold ok");
})();
