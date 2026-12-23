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
// auto signal: steady uptrend with small pullbacks -> buy, all checks pass, SL/TP from ATR, size from risk
const T0 = 1e9, now = Date.now();
const mk = (n, f) => Array.from({ length: n }, (_, i) => { const base = 3000 + i * 0.5 + f(i); return { time: T0 + i * 3600, open: base - 0.6, high: base + 1, low: base - 1.2, close: base }; });
let bars = mk(260, (i) => (i % 3 === 0 ? -2 : 0)); // zig-zag so RSI stays below 70
a = g.newGoldAccount(100);
let sig = g.goldSignal(a, bars, g.GOLD_AUTO, 3130, 3130.2, now, now);
assert.strictEqual(sig.side, "buy");
assert.ok(sig.ok, JSON.stringify(sig.checks.filter((c) => !c.pass)));
assert.ok(sig.sl < 3130.2 && sig.tp > 3130.2);
const risk = (3130.2 - sig.sl) * sig.lots * 100;
assert.ok(risk <= 100 && risk > 50, "risk about 1% of 10,000: " + risk);
// any failed check blocks it
assert.ok(!g.goldSignal(a, bars, g.GOLD_AUTO, 3130, 3131, now, now).ok); // spread 1.0 > 0.5
assert.ok(!g.goldSignal(a, bars, g.GOLD_AUTO, 3130, 3130.2, now - 20e3, now).ok); // stale price
assert.ok(!g.goldSignal(a, bars, g.GOLD_AUTO, 3130, 3130.2, now, now, bars.at(-1).time).ok); // same candle
assert.ok(!g.goldSignal(a, bars.slice(0, 100), g.GOLD_AUTO, 3130, 3130.2, now, now).ok); // too little history
a.hist.push({ closed: now, profit: -400 }); // daily loss limit 3% of 10,000 = 300
assert.ok(!g.goldSignal(a, bars, g.GOLD_AUTO, 3130, 3130.2, now, now).ok);

// bot replay: S/L or T/P touched by a 1-minute candle closes at that level; both touched -> stop loss
a = g.newGoldAccount(100);
g.goldOpen(a, { side: "buy", lots: 0.1, sl: 2990, tp: 3020 }, 3000, 3000, 1000 * 60 * 100);
g.goldOpen(a, { side: "sell", lots: 0.1, sl: 3010, tp: 2980 }, 3000, 3000, 1000 * 60 * 100);
const c = (m, low, high) => ({ time: m * 60, open: 3000, high, low, close: 3000 });
let rp = g.goldReplay(a, [c(98, 2900, 3100), c(100, 2995, 3005), c(101, 2989, 3011)], 0); // minute 98 is before the open: ignored
assert.deepStrictEqual(a.hist.map((h) => [h.side, h.reason, h.close]).sort(), [["buy", "Stop loss", 2990], ["sell", "Stop loss", 3010]]);
assert.strictEqual(rp.after, 101 * 60);
assert.strictEqual(g.goldReplay(a, [c(101, 0, 9999)], rp.after).ev.length, 0); // already-seen candles skipped

console.log("gold ok");
