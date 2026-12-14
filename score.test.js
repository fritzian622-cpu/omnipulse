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
