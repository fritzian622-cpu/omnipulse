// node score.test.js
const assert = require("assert");
const { tokenScore } = require("./score.js");
const now = Date.UTC(2026, 11, 15);
const strong = { liquidity: { usd: 2e6 }, volume: { h24: 5e6 }, pairCreatedAt: now - 90 * 864e5, txns: { h24: { buys: 600, sells: 500 } } };
const revoked = { mintAuthority: null, freezeAuthority: null };

assert.strictEqual(tokenScore(strong, revoked, now).score, 100);
assert.strictEqual(tokenScore(strong, { mintAuthority: "x", freezeAuthority: "y" }, now).score, 65);
const noRpc = tokenScore(strong, null, now);
assert.strictEqual(noRpc.score, 65); // unknown authorities earn nothing
assert.strictEqual(noRpc.complete, false);
assert.strictEqual(tokenScore({}, null, now).score, 1); // empty pair: floor of 1, never 0 or NaN
const fresh = tokenScore({ liquidity: { usd: 5000 }, volume: { h24: 1000 }, pairCreatedAt: now - 3600e3, txns: { h24: { buys: 1, sells: 9 } } }, revoked, now).score;
assert.ok(fresh > 35 && fresh < 70, fresh);
console.log("ok");

const { entryEvidence, exitReason, AUTO_DEFAULTS } = require("./score.js");
const good = { ...strong, priceChange: { m5: 0.4, h1: 2.1 }, txns: { ...strong.txns, h1: { buys: 60, sells: 40 } } };
const ev = entryEvidence(good, revoked, AUTO_DEFAULTS, now - 5000, now);
assert.ok(ev.ok && ev.passed === ev.checks.length, JSON.stringify(ev.checks.filter((c) => !c.pass)));
const fail = (pair, auth, at = now - 5000) => entryEvidence(pair, auth, AUTO_DEFAULTS, at, now).checks.filter((c) => !c.pass).map((c) => c.label);
assert.deepStrictEqual(fail(good, revoked, now - 60000), ["Fresh price (under 30 s old)"]);           // stale price blocks
assert.ok(fail(good, null).includes("Mint authority revoked"));                                       // unchecked authority blocks
assert.ok(fail({ ...good, priceChange: { m5: -0.1, h1: 3 } }, revoked).includes("Rising: 1h and 5m price up"));
assert.ok(fail({ ...good, txns: { ...good.txns, h1: { buys: 10, sells: 10 } } }, revoked).includes("More buys than sells, last hour"));
assert.ok(fail({ ...good, pairCreatedAt: now - 3600e3 }, revoked).includes("Pair older than 24 h"));
assert.strictEqual(entryEvidence({}, null, AUTO_DEFAULTS, 0, now).ok, false);                         // empty data never buys
assert.strictEqual(exitReason(1, 1.36, 35, 10), "Take profit +36.0%");
assert.strictEqual(exitReason(1, 0.9, 35, 10), "Stop loss -10.0%");
assert.strictEqual(exitReason(1, 1.2, 35, 10), null);
assert.strictEqual(exitReason(1, null, 35, 10), null);
console.log("auto ok");
