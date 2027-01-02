const view = document.getElementById("view");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clock = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const usd6 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = { format: (v) => v == null || isNaN(v) ? "—" : (Math.abs(v) >= 1 ? usd2 : usd6).format(v) }; // sub-$1 tokens need significant digits
const big = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2, style: "currency", currency: "USD" });
const bigf = (v) => v == null ? "—" : big.format(v);
const signed = (v, d = 2) => v == null || isNaN(v) ? "—" : (v > 0 ? "+" : "") + v.toFixed(d) + "%";
const cls = (v) => v > 0 ? "up" : v < 0 ? "down" : "";
const pct = (v) => `<td class="num ${cls(v)}">${signed(v)}</td>`;
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
async function getJSON(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(r.status === 429 ? "rate limited" : `HTTP ${r.status}`);
  return r.json();
}

/* ---------- live data: DexScreener (prices, pairs), Solana RPC (mint authorities), CoinGecko (SOL) ---------- */
// PublicNode answers browsers; Solana's own node often refuses them (403) but is kept as a second try
const DS = "https://api.dexscreener.com", RPCS = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"];
const DEFAULT_WATCH = [ // well-known Solana tokens, all looked up live
  "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", // Fartcoin
  "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump", // Peanut the Squirrel
  "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", // OFFICIAL TRUMP
  "CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump", // Goatseus Maximus
  "GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump", // Act I
];
let watch = store.get("op.watch", DEFAULT_WATCH);
let selected = store.get("op.sel", watch[0]);
const pairs = {}, fetched = {}, hist = {}, auths = store.get("op.auth", {}), top10 = {};
let pump = [], solUsd = null, lastTick = 0, tickErr = "", ticks = 0, amount = 0.5;

async function loadPairs(mints) {
  for (let i = 0; i < mints.length; i += 30) { // the endpoint takes 30 addresses at a time
    const want = new Set(mints.slice(i, i + 30));
    const list = await getJSON(`${DS}/tokens/v1/solana/${[...want].join(",")}`);
    const by = {};
    for (const p of list) if (want.has(p.baseToken.address)) (by[p.baseToken.address] ||= []).push(p);
    for (const [m, l] of Object.entries(by)) {
      pairs[m] = l.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0]; // deepest pool sets the price
      fetched[m] = Date.now();
      const h = (hist[m] ||= []);
      h.push({ t: Date.now(), p: +pairs[m].priceUsd });
      if (h.length > 360) h.shift();
    }
  }
}
async function rpc(method, params) {
  let err;
  for (const url of RPCS) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const d = await r.json(); // nodes can answer 403 with a valid body, so read the body, not the status
      if (!d.error) return d.result;
      err = new Error(d.error.message);
    } catch (e) { err = e; }
  }
  throw err;
}
async function loadAuth(m) {
  const v = (await rpc("getAccountInfo", [m, { encoding: "jsonParsed" }]))?.value;
  const info = v?.data?.parsed?.info;
  if (!info) throw new Error("not a token mint");
  auths[m] = { mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null, supply: info.supply, decimals: info.decimals };
  store.set("op.auth", auths);
}
async function loadTop10(m) {
  if (!auths[m]) await loadAuth(m);
  const accts = (await rpc("getTokenLargestAccounts", [m])).value;
  const supply = auths[m].supply / 10 ** auths[m].decimals;
  top10[m] = accts.slice(0, 10).reduce((s, a) => s + (a.uiAmount || 0), 0) / supply * 100;
}

async function tick(force) {
  if (document.hidden && !force) return;
  ticks++;
  try {
    const jobs = [loadPairs([...new Set([...watch, selected, ...Object.keys(paper.pos), ...pump])])];
    if (force || ticks % 3 === 1) jobs.push(loadPump());
    if (force || ticks % 6 === 1) jobs.push(getJSON("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd").then((d) => { solUsd = d.solana.usd; }));
    const res = await Promise.allSettled(jobs);
    if (res[0].status === "rejected") throw res[0].reason;
    lastTick = Date.now(); tickErr = "";
    // fill in mint authorities a couple at a time so the public RPC isn't flooded
    const need = [selected, ...watch, ...pump].filter((m) => !auths[m] && pairs[m]).slice(0, 2);
    await Promise.allSettled(need.map(loadAuth));
    if (auto.on) runAuto();
  } catch (e) { tickErr = e.message || "network error"; }
  renderLive();
}
// coins named after a news topic: DexScreener search, Solana only, created in the last 48 h, most traded first
let news = [], newsQ = store.get("op.newsq", "iran trump"), newsErr = "";
async function loadNews() {
  try {
    const words = newsQ.split(/[\s,]+/).filter(Boolean).slice(0, 4), now = Date.now(), best = {};
    for (const w of words) for (const p of (await getJSON(`${DS}/latest/dex/search?q=${encodeURIComponent(w)}`)).pairs || [])
      if (p.chainId === "solana" && p.pairCreatedAt && now - p.pairCreatedAt < 48 * 3600e3 && (p.volume?.h24 || 0) > (best[p.baseToken.address]?.volume?.h24 || -1)) best[p.baseToken.address] = p;
    const mints = Object.values(best).sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0)).slice(0, 20).map((p) => p.baseToken.address);
    if (mints.length) await loadPairs(mints);
    news = mints.filter((m) => pairs[m]); newsErr = "";
  } catch (e) { newsErr = e.message || "network error"; }
  renderLive();
}
async function loadPump() {
  const list = await getJSON(`${DS}/token-profiles/latest/v1`);
  const mints = [...new Set(list.filter((t) => t.chainId === "solana" && t.tokenAddress.endsWith("pump")).map((t) => t.tokenAddress))].slice(0, 20);
  await loadPairs(mints);
  pump = mints.filter((m) => pairs[m]);
}

/* ---------- paper trading (this device only; no fees or slippage modelled) ---------- */
const START = 10000;
let paper = store.get("op.paper", { cash: START, pos: {}, log: [] });
const priceOf = (m) => pairs[m] ? +pairs[m].priceUsd : null;
function paperStats() {
  let value = 0, unreal = 0;
  for (const [m, p] of Object.entries(paper.pos)) { const v = p.qty * (priceOf(m) ?? p.cost / p.qty); value += v; unreal += v - p.cost; }
  const realized = paper.log.reduce((s, l) => s + (l.pnl || 0), 0), equity = paper.cash + value;
  return { equity, net: equity - START, unreal, realized };
}
function paperBuy(m, sol) {
  const price = priceOf(m), cost = sol * solUsd;
  if (!price || !solUsd) return "No live price yet; try again in a few seconds.";
  if (cost > paper.cash) return "Not enough paper cash.";
  const p = (paper.pos[m] ||= { qty: 0, cost: 0, sym: pairs[m].baseToken.symbol });
  p.qty += cost / price; p.cost += cost; paper.cash -= cost;
  paper.log.unshift({ t: Date.now(), side: "BUY", sym: p.sym, qty: cost / price, price, usd: cost });
  store.set("op.paper", paper);
}
function paperSell(m, reason) {
  const p = paper.pos[m], price = priceOf(m);
  if (!p || !price) return "No live price yet; try again in a few seconds.";
  const got = p.qty * price;
  paper.cash += got; delete paper.pos[m];
  paper.log.unshift({ t: Date.now(), side: "SELL", sym: p.sym, qty: p.qty, price, usd: got, pnl: got - p.cost, reason: reason || "Manual sell" });
  store.set("op.paper", paper);
}

/* ---------- auto trade (paper): buys only when every evidence check passes; sells at take profit or stop loss ---------- */
let auto = { ...AUTO_DEFAULTS, ...store.get("op.auto", {}) }, lastScan = [], autoNote = "";
const cool = store.get("op.cool", {}); // sell time per mint; saved so a reload keeps the no-rebuy wait
const openDet = new Set(); // <details> the viewer opened, kept open across the 10 s re-render
function runAuto() {
  for (const [m, p] of Object.entries(paper.pos)) {
    const why = exitReason(p.auto?.entry ?? p.cost / p.qty, priceOf(m), auto.tp, auto.sl); // manual buys get TP/SL too
    if (why) { paperSell(m, "Auto: " + why); cool[m] = Date.now(); store.set("op.cool", cool); }
  }
  const open = Object.values(paper.pos).filter((p) => p.auto).length;
  lastScan = [...new Set([...watch, ...pump])].filter((m) => pairs[m] && !paper.pos[m] && !(Date.now() - cool[m] < auto.waitMin * 60e3))
    .map((m) => ({ m, ...entryEvidence(pairs[m], auths[m], auto, fetched[m]) }))
    .sort((a, b) => b.passed - a.passed || b.score - a.score);
  autoNote = open >= auto.maxPos ? `Holding ${open} auto positions (your maximum), so no new buys.` : "";
  const pick = !autoNote && lastScan.find((c) => c.ok);
  if (!pick) return;
  const err = paperBuy(pick.m, auto.size);
  if (err) { autoNote = err; return; }
  paper.pos[pick.m].auto = { entry: priceOf(pick.m), tp: auto.tp, sl: auto.sl };
  Object.assign(paper.log[0], { reason: `Auto buy: all ${pick.checks.length} checks passed`, evidence: pick.checks.map((c) => `${c.label}: ${c.detail}`) });
  store.set("op.paper", paper);
  lastScan = lastScan.filter((c) => c.m !== pick.m);
}
const keepOpen = (key) => `data-det="${esc(key)}" ${openDet.has(key) ? "open" : ""}`;
function bindDetails() {
  document.querySelectorAll("details[data-det]").forEach((d) => (d.ontoggle = () => d.open ? openDet.add(d.dataset.det) : openDet.delete(d.dataset.det)));
}

/* ---------- shared bits ---------- */
const sym = (m) => pairs[m]?.baseToken.symbol || m.slice(0, 4) + "…";
const scoreOf = (m) => pairs[m] ? tokenScore(pairs[m], auths[m]) : null;
function statusTag(p) {
  if (p.dexId === "pumpfun") return `<span class="tag curve">On bonding curve</span>`;
  if (p.dexId === "pumpswap") return `<span class="tag grad">Graduated to PumpSwap</span>`;
  return `<span class="tag">${esc(p.dexId.charAt(0).toUpperCase() + p.dexId.slice(1))}</span>`;
}
const scoreTag = (s) => s ? `<span class="tag score" title="${s.complete ? "" : "Mint authorities not checked yet"}">${s.score}/100${s.complete ? "" : "*"}</span>` : "";
function flash(btn, text) { const old = btn.textContent; btn.textContent = text; setTimeout(() => (btn.textContent = old), 1500); }
async function copy(btn, text) { try { await navigator.clipboard.writeText(text); flash(btn, "Copied"); } catch { flash(btn, "Copy failed"); } }
function select(m) { selected = m; store.set("op.sel", m); if (!pairs[m]) tick(true); renderLive(); }

function renderStatus() {
  const age = lastTick ? Math.round((Date.now() - lastTick) / 1000) : null;
  const live = age != null && age < 40 && !tickErr;
  $("status").innerHTML = `<span class="pill ${live ? "live" : lastTick ? "stale" : tickErr ? "off" : ""}">● ${live ? "LIVE" : lastTick ? "STALE" : tickErr ? "OFFLINE" : "CONNECTING"}</span>
    ${auto.on ? `<a class="pill live" href="#paper">${icon("bot", 14)} Auto on</a>` : ""}<span class="pill">SOL <b>${solUsd ? usd.format(solUsd) : "—"}</b></span>
    <button class="pill" id="sync">↻ Sync</button>
    <span class="muted mono">${age != null ? `Updated ${age}s ago` : ""}${tickErr ? ` · last refresh failed: ${esc(tickErr)}` : ""}</span>`;
  $("sync").onclick = () => tick(true);
  const n = Object.keys(paper.pos).length;
  $("npos").hidden = !n; $("npos").textContent = n;
}
setInterval(renderStatus, 1000);

/* ---------- routing ---------- */
const TABS = { radar: "All radar", pump: "Pump.fun live", news: "News coins", speeches: "VIP speeches", markets: "Stocks and crypto", ai: "AI assistant" };
let tabTimer;
function route() {
  clearInterval(tabTimer);
  const page = location.hash.slice(1) || "radar";
  document.querySelectorAll("nav.bottom a").forEach((a) => {
    const on = a.hash === "#" + page || (a.hash === "#radar" && page in TABS);
    on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  });
  if (page === "paper") return paperPage();
  if (page === "display") return settings();
  radarShell(page in TABS ? page : "radar");
}
addEventListener("hashchange", route);

/* ---------- radar ---------- */
function radarShell(tab) {
  view.innerHTML = `
    <section class="panel" id="pnl"></section>
    <div class="ticker" id="ticker"></div>
    <form class="row" id="find"><input id="q" placeholder="Search a coin or paste a Solana mint address" autocomplete="off" aria-label="Search coin or mint"><button class="primary">Look up</button></form>
    <div id="find-msg"></div>
    <section class="panel loaded" id="loaded"></section>
    <div class="chips" role="tablist">${Object.entries(TABS).map(([k, v]) => `<a class="btn chip" role="tab" href="#${k}" ${k === tab ? 'aria-current="page"' : ""}>${v}</a>`).join("")}</div>
    <div id="tab"></div>`;
  $("find").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("q").value.trim(), msg = $("find-msg");
    if (!q) return;
    msg.innerHTML = `<p class="muted">Looking up…</p>`;
    try {
      let m = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q) ? q : null;
      if (m) await loadPairs([m]);
      else {
        const hit = (await getJSON(`${DS}/latest/dex/search?q=${encodeURIComponent(q)}`)).pairs?.filter((p) => p.chainId === "solana")
          .sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))[0]; // volume, not liquidity: copycats park liquidity but don't trade
        if (hit) { m = hit.baseToken.address; await loadPairs([m]); }
      }
      if (!m || !pairs[m]) throw new Error("No Solana trading pair found for that.");
      if (!watch.includes(m)) { watch.push(m); store.set("op.watch", watch); }
      msg.innerHTML = ""; $("q").value = "";
      select(m);
    } catch (err) { msg.innerHTML = `<div class="state error">${esc(err.message)}</div>`; }
  };
  const box = $("tab");
  if (tab === "news") { clearInterval(tabTimer); loadNews(); tabTimer = setInterval(loadNews, 30000); }
  if (tab === "radar" || tab === "pump" || tab === "news") box.innerHTML = (tab === "news" ? `<form class="row" id="nq"><input id="nqi" value="${esc(newsQ)}" aria-label="News topic words" placeholder="Topic words, e.g. iran trump"><button class="primary">Find coins</button></form>
    <div class="state error">Coins named after breaking news are usually made to trap buyers: most crash 90%+ within an hour, and "$0 liquidity" means you can buy but can't sell. Paper-trade only.</div>` : "") + `<div class="section-head"><h2>${tab === "pump" ? "Newest Pump.fun tokens with a profile on DexScreener" : tab === "news" ? "New coins (last 48 h) named after this news" : "Your radar"}</h2><span class="muted" id="count"></span></div><div class="grid" id="list"></div><section class="panel" id="detail"><div id="dhead"></div>
    <div class="chips" id="tf" role="group" aria-label="Chart timeframe">${Object.keys(TF).map((k) => `<button class="chip" data-tf="${k}" aria-pressed="${k === tf}">${k}</button>`).join("")}</div>
    <div id="tvc" class="tvc" role="img" aria-label="Candlestick price chart"></div><div class="muted mono" id="tvnote"></div><div id="dbody"></div></section>`;
  if ($("nq")) $("nq").onsubmit = (e) => { e.preventDefault(); newsQ = $("nqi").value.trim() || "iran trump"; store.set("op.newsq", newsQ); news = []; renderLive(); loadNews(); };
  if (tab === "speeches") speeches(box);
  if (tab === "markets") marketsTab(box);
  if (tab === "ai") aiTab(box);
  box.dataset.tab = tab;
  renderLive();
}

function renderLive() {
  renderStatus();
  if ($("pnl")) {
    const s = paperStats();
    $("pnl").innerHTML = `<div class="pnl"><div><div class="label">Net paper PnL</div><span class="big num ${cls(s.net)}">${s.net < 0 ? "-" : ""}${usd2.format(Math.abs(s.net))}</span>
      <span class="tag ${cls(s.net)}">${signed(s.net / START * 100)}</span> <span class="muted mono">Equity ${usd2.format(s.equity)}</span></div>
      <div class="side"><div><div class="label">Unrealized</div><span class="num ${cls(s.unreal)}">${usd2.format(s.unreal)}</span></div><div><div class="label">Realized</div><span class="num ${cls(s.realized)}">${usd2.format(s.realized)}</span></div></div></div>`;
  }
  if ($("ticker")) {
    $("ticker").innerHTML = watch.filter((m) => pairs[m]).map((m) => `<button data-sel="${esc(m)}"><span class="sym">$${esc(sym(m))}</span> <span class="num">${usd.format(priceOf(m))}</span> <span class="num ${cls(pairs[m].priceChange?.h24)}">${signed(pairs[m].priceChange?.h24, 1)}</span></button>`).join("")
      || `<span class="muted">${tickErr ? "Live prices are unavailable right now." : "Loading live prices…"}</span>`;
  }
  if ($("loaded")) renderLoaded();
  if ($("list")) {
    const tab = $("tab").dataset.tab, mints = tab === "pump" ? pump : tab === "news" ? news : watch;
    $("count").textContent = `${mints.filter((m) => pairs[m]).length} live`;
    $("list").innerHTML = mints.filter((m) => pairs[m]).map((m) => coinCard(m, tab)).join("")
      || `<div class="state">${tab === "news" && newsErr ? `Can't reach DexScreener (${esc(newsErr)}). Retrying every 30 s.` : tickErr ? `Can't reach DexScreener (${esc(tickErr)}). Retrying every 10 s.` : "Loading…"}</div>`;
    renderDetail();
  }
  if ($("positions")) renderPositions();
  if ($("scan")) renderScan();
  bindDetails();
  document.querySelectorAll("[data-sel]").forEach((b) => (b.onclick = () => select(b.dataset.sel)));
  document.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copy(b, b.dataset.copy)));
  document.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = () => { const err = paperBuy(b.dataset.buy, amount); err ? flash(b, err) : (flash(b, "Bought (paper)"), renderLive()); }));
  document.querySelectorAll("[data-sell]").forEach((b) => (b.onclick = () => { const err = paperSell(b.dataset.sell); err ? flash(b, err) : renderLive(); }));
  document.querySelectorAll("[data-watch]").forEach((b) => (b.onclick = () => { const m = b.dataset.watch; watch.includes(m) ? (watch = watch.filter((x) => x !== m)) : watch.push(m); store.set("op.watch", watch); renderLive(); }));
}

function coinCard(m, tab) {
  const p = pairs[m];
  return `<article class="card coin ${m === selected ? "sel" : ""}">
    <div class="top"><div><a class="sym" href="${esc(p.url)}" target="_blank" rel="noopener">$${esc(p.baseToken.symbol)} ↗</a><div class="muted">${esc(p.baseToken.name)}</div></div>${scoreTag(scoreOf(m))}</div>
    <div>${statusTag(p)}</div>
    <div class="muted mono">Mcap ${bigf(p.marketCap ?? p.fdv)} · Liq ${bigf(p.liquidity?.usd || 0)} · ${usd.format(+p.priceUsd)} · <span class="${cls(p.priceChange?.h24)}">${signed(p.priceChange?.h24, 1)}</span></div>
    ${(p.liquidity?.usd || 0) < 1000 ? `<div class="tag neg">Almost no liquidity: you could not sell</div>` : ""}
    <div class="acts"><button data-copy="${esc(m)}">CA</button><button data-sel="${esc(m)}">Chart</button>
      ${tab === "pump" || tab === "news" ? `<button data-watch="${esc(m)}">${watch.includes(m) ? "Watching" : "Watch"}</button>` : ""}<button data-buy="${esc(m)}">Paper buy</button></div>
  </article>`;
}

function autoLine(m, held) {
  if (!auto.on) return "";
  if (held) { const e = held.auto?.entry ?? held.cost / held.qty;
    return `<div class="est">Auto will sell at ${usd.format(e * (1 + auto.tp / 100))} (take profit +${auto.tp}%) or ${usd.format(e * (1 - auto.sl / 100))} (stop loss −${auto.sl}%)</div>`; }
  const c = lastScan.find((x) => x.m === m);
  const wait = Math.ceil((cool[m] + auto.waitMin * 60e3 - Date.now()) / 60e3);
  if (wait > 0) return `<div class="est">Auto sold this token; it won't buy it again for ${wait} min</div>`;
  if (!c) return `<div class="est">Auto: checking this token…</div>`;
  const miss = c.checks.find((x) => !x.pass);
  return `<div class="est">Auto: ${c.passed}/${c.checks.length} checks passed · ${miss ? `won't buy yet: ${esc(miss.label)} (${esc(miss.detail)})` : "buying"}</div>`;
}
function renderLoaded() {
  const m = selected, p = pairs[m], s = scoreOf(m), held = paper.pos[m];
  if (!p) { $("loaded").innerHTML = `<p class="muted">${tickErr ? "Live data unavailable." : "Loading token…"}</p>`; return; }
  const est = solUsd ? amount * solUsd / +p.priceUsd : null;
  $("loaded").innerHTML = `<div class="head"><div><div class="row"><b>Loaded token</b><a class="sym" href="${esc(p.url)}" target="_blank" rel="noopener">$${esc(p.baseToken.symbol)} ↗</a>${scoreTag(s)}${statusTag(p)}</div>
      <div class="muted">${esc(p.baseToken.name)} · Live Mcap <b class="up">${bigf(p.marketCap ?? p.fdv)}</b> · Liquidity ${bigf(p.liquidity?.usd)}</div></div>
      <div class="row"><button data-copy="${esc(m)}">Copy mint</button><a class="btn" href="https://pump.fun/coin/${encodeURIComponent(m)}" target="_blank" rel="noopener">Open on Pump.fun ↗</a><a class="btn" href="#paper">${icon("bot", 16)} Auto trade${auto.on ? ": on" : ""}</a></div></div>
    <div class="row" style="justify-content:space-between;margin-top:10px">
      <div class="amounts" role="group" aria-label="Paper buy size">${[0.25, 0.5, 1, 2].map((a) => `<button data-amt="${a}" aria-pressed="${a === amount}">${a} SOL</button>`).join("")}</div>
      <div class="row">${held ? `<button data-sell="${esc(m)}">Sell all (paper)</button>` : ""}<button class="primary" data-buy="${esc(m)}">Paper buy ${amount} SOL${solUsd ? ` (~${usd2.format(amount * solUsd)})` : ""}</button></div></div>
    ${autoLine(m, held)}
    <div class="est">Est. receive: <b>${est ? est.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—"} $${esc(p.baseToken.symbol)}</b> at ${usd.format(+p.priceUsd)} · Paper trade: no real money, fees or slippage${held ? ` · You hold ${held.qty.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : ""}</div>`;
  document.querySelectorAll("[data-amt]").forEach((b) => (b.onclick = () => { amount = +b.dataset.amt; renderLive(); }));
}

/* ---------- candle chart: GeckoTerminal OHLCV (free, CORS) drawn with TradingView Lightweight Charts ---------- */
const TF = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4], "1D": ["day", 1] };
let tf = TF[store.get("op.tf")] ? store.get("op.tf") : "15m";
const cv = { el: null, chart: null, candles: null, vol: null, key: "", at: 0, busy: false, last: null };
const TZ = -new Date().getTimezoneOffset() * 60; // the library labels in UTC; shift so the axis shows local time
async function drawChart() {
  const el = $("tvc"), m = selected, p = pairs[m], note = $("tvnote");
  if (!el || !p) return;
  if (!window.LightweightCharts) { note.textContent = "The chart library didn't load; check your connection and reload."; return; }
  const css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim();
  const theme = document.documentElement.dataset.theme || "dark";
  if (cv.el !== el || cv.theme !== theme) { // new panel or theme: build a fresh chart in the current colours
    if (cv.chart) cv.chart.remove();
    cv.chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: v("--text-2"), fontFamily: "JetBrains Mono, monospace", fontSize: 11 },
      grid: { vertLines: { color: v("--border") }, horzLines: { color: v("--border") } },
      rightPriceScale: { borderColor: v("--border"), scaleMargins: { top: 0.08, bottom: 0.25 } },
      timeScale: { borderColor: v("--border"), timeVisible: true, secondsVisible: false },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    });
    cv.candles = cv.chart.addCandlestickSeries({ upColor: v("--up"), downColor: v("--down"), borderVisible: false, wickUpColor: v("--up"), wickDownColor: v("--down") });
    cv.vol = cv.chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    cv.chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    cv.el = el; cv.theme = theme; cv.key = "";
  }
  const key = p.pairAddress + tf, price = +p.priceUsd;
  if (key === cv.key && Date.now() - cv.at < 30e3) { // between fetches: move the last candle with the live price
    const last = cv.last;
    if (last && price) { last.close = price; last.high = Math.max(last.high, price); last.low = Math.min(last.low, price); cv.candles.update(last); }
    return;
  }
  if (cv.busy) return;
  cv.busy = true;
  const want = tf;
  try {
    const [unit, agg] = TF[want];
    const d = await getJSON(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${p.pairAddress}/ohlcv/${unit}?aggregate=${agg}&limit=300`);
    if (selected !== m || tf !== want) return; // switched token or timeframe while loading; the next call draws it
    const rows = (d.data?.attributes?.ohlcv_list || []).slice().reverse();
    if (!rows.length) throw new Error("no candles");
    const digits = Math.min(10, Math.max(2, 3 - Math.floor(Math.log10(price || rows.at(-1)[4]))));
    cv.candles.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 10 ** -digits } });
    const bars = rows.map(([t, o, h, l, c]) => ({ time: t + TZ, open: o, high: h, low: l, close: c }));
    cv.candles.setData(bars);
    cv.vol.setData(rows.map(([t, o, , , c, vol]) => ({ time: t + TZ, value: vol, color: (c >= o ? v("--up") : v("--down")) + "66" })));
    cv.last = { ...bars.at(-1) };
    if (key !== cv.key) cv.chart.timeScale().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 3 }); // latest 120 candles; pinch or drag for more
    cv.key = key; cv.at = Date.now();
    note.innerHTML = `${want} candles · ${bars.length} bars · your local time · updated ${new Date().toLocaleTimeString()} · data <a href="https://www.geckoterminal.com/solana/pools/${esc(p.pairAddress)}" target="_blank" rel="noopener">GeckoTerminal</a> · chart <a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noopener">TradingView</a>`;
  } catch (e) {
    console.warn("chart", e);
    cv.candles.setData([]); cv.vol.setData([]); cv.key = key; cv.at = Date.now(); cv.last = null;
    note.textContent = `No ${want} price history for this pair yet (${e.message === "no candles" ? "too new or not tracked" : "history service busy, retrying in 30 s"}).`;
  } finally { cv.busy = false; }
  if (tf !== want || selected !== m) drawChart();
}

function renderDetail() {
  const m = selected, p = pairs[m], box = $("detail");
  if (!box) return;
  box.hidden = !p;
  if (!p) return;
  const s = tokenScore(p, auths[m]), a = auths[m], ch = p.priceChange || {};
  const t = p.txns?.h24 || {};
  document.querySelectorAll("[data-tf]").forEach((b) => (b.onclick = () => { tf = b.dataset.tf; store.set("op.tf", tf); document.querySelectorAll("[data-tf]").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawChart(); }));
  $("dhead").innerHTML = `<div class="section-head" style="margin-top:0"><h2>$${esc(p.baseToken.symbol)} live</h2><span class="num">${usd.format(+p.priceUsd)}</span></div>
    <div class="row mono" style="font-size:.8rem">${["m5", "h1", "h6", "h24"].map((k) => `<span class="pill">${k} <b class="${cls(ch[k])}">${signed(ch[k], 1)}</b></span>`).join("")}</div>`;
  drawChart();
  $("dbody").innerHTML = `
    <div class="muted mono">24h volume ${bigf(p.volume?.h24)} · ${t.buys ?? "—"} buys / ${t.sells ?? "—"} sells · Pair opened ${p.pairCreatedAt ? new Date(p.pairCreatedAt).toLocaleDateString() : "—"}</div>
    <h3 style="margin-top:12px">1–100 check: ${s.score}/100${s.complete ? "" : " (incomplete)"}</h3>
    <ul class="check">${s.parts.map((x) => `<li><span>${esc(x.label)}</span><b class="mono">${x.pts == null ? "not checked yet" : `${x.pts}/${x.max}`}</b></li>`).join("")}
      <li><span>Top 10 holders' share (includes pools)</span><b class="mono">${top10[m] != null ? top10[m].toFixed(1) + "%" : "—"}</b></li></ul>
    <div class="row"><button id="deep">Run on-chain check</button><span class="muted" id="deep-msg">${a ? `Mint authority ${a.mintAuthority === null ? "revoked" : "ACTIVE"} · Freeze authority ${a.freezeAuthority === null ? "revoked" : "ACTIVE"}` : ""}</span></div>
    <p class="muted">An automated filter from live DexScreener and Solana data. It can't spot every scam and isn't financial advice.</p>`;
  $("deep").onclick = async () => {
    $("deep-msg").textContent = "Checking on-chain…";
    const r = await Promise.allSettled([loadAuth(m), loadTop10(m)]);
    renderDetail();
    if (r[1].status === "rejected") $("deep-msg").textContent += " · Top-holder data needs a paid Solana node, so it isn't shown.";
  };
}

/* ---------- Paper lab page ---------- */
function paperPage() {
  view.innerHTML = `<div class="section-head"><h1>Paper lab</h1><button id="reset-paper">Reset to $10,000</button></div>
    <section class="panel" id="pnl"></section>
    <section class="panel"><div class="section-head" style="margin-top:0"><h2>Auto trade</h2><button id="auto-toggle"></button></div>
      <form class="autof" id="autof">${AUTO_FIELDS.map(([k, label, min, max, step]) => `<label>${label}<input type="number" name="${k}" value="${auto[k]}" min="${min}" max="${max}" step="${step}" inputmode="decimal"></label>`).join("")}</form>
      <p class="muted">Buys only when <b>every</b> evidence check passes on live data, at most one buy per 10 s refresh, from your radar and the Pump.fun list. Each auto position sells by itself at your take profit or stop loss. Runs only while this app is open on your device. Paper money only.</p>
      <div id="auto-note"></div><h3>Evidence checks on candidates</h3><div id="scan"></div></section>
    <section class="panel"><h2>Open positions</h2><div id="positions"></div></section>
    <section class="panel"><h2>History</h2><div id="history"></div></section>
    <p class="muted">Practice trading with live prices. No real money moves; fees and slippage aren't modelled. Saved on this device.</p>`;
  $("reset-paper").onclick = () => { paper = { cash: START, pos: {}, log: [] }; store.set("op.paper", paper); paperPage(); };
  $("autof").onchange = () => {
    for (const [k, , min, max] of AUTO_FIELDS) {
      const el = $("autof").elements[k], v = Math.min(max, Math.max(min, +el.value || min)); // clamp bad input instead of trading on it
      auto[k] = v; el.value = v;
    }
    store.set("op.auto", auto);
  };
  $("auto-toggle").onclick = () => { auto.on = !auto.on; store.set("op.auto", auto); if (auto.on) runAuto(); renderLive(); };
  renderLive();
}
const AUTO_FIELDS = [ // name, label, min, max, step
  ["tp", "Take profit %", 1, 1000, 1], ["sl", "Stop loss %", 1, 99, 1], ["size", "Buy size (SOL)", 0.01, 100, 0.01],
  ["maxPos", "Max open auto positions", 1, 20, 1], ["minScore", "Min 1–100 check", 1, 100, 1],
  ["minLiq", "Min liquidity ($)", 0, 1e9, 1000], ["minVol", "Min 24h volume ($)", 0, 1e10, 1000], ["minAgeH", "Min pair age (hours)", 0, 10000, 1], ["waitMin", "Wait before re-buying (min)", 0, 1440, 1],
];
function renderScan() {
  const t = $("auto-toggle");
  t.textContent = auto.on ? "⏸ Stop auto trade" : "▶ Start auto trade";
  t.className = auto.on ? "" : "primary";
  $("auto-note").innerHTML = autoNote ? `<div class="state warn">${esc(autoNote)}</div>` : "";
  if (!auto.on && !lastScan.length) { $("scan").innerHTML = `<p class="muted">Start auto trade to scan your radar and the Pump.fun list.</p>`; return; }
  $("scan").innerHTML = lastScan.slice(0, 8).map((c) => `<details class="card" style="margin:6px 0" ${keepOpen("scan" + c.m)}>
      <summary><span class="sym">$${esc(sym(c.m))}</span> <span class="tag ${c.ok ? "grad" : ""}">${c.passed}/${c.checks.length} checks</span> ${c.ok ? "· ready to buy" : `· waiting on: ${esc(c.checks.find((x) => !x.pass).label)}`}</summary>
      <ul class="check">${c.checks.map((x) => `<li><span><span class="${x.pass ? "up" : "down"}">${icon(x.pass ? "check" : "x", 14)}</span> ${esc(x.label)}</span><b class="mono">${esc(x.detail)}</b></li>`).join("")}</ul></details>`).join("")
    || `<p class="muted">No candidates loaded yet.</p>`;
}
function renderPositions() {
  const rows = Object.entries(paper.pos);
  $("positions").innerHTML = rows.length ? `<table><thead><tr><th>Token</th><th>Value</th><th>PnL</th><th></th></tr></thead><tbody>${rows.map(([m, p]) => {
    const v = p.qty * (priceOf(m) ?? p.cost / p.qty), pl = (v - p.cost) / p.cost * 100;
    return `<tr><td><span class="sym">$${esc(p.sym)}</span><div class="muted">cost ${usd2.format(p.cost)}</div>${auto.on ? `<div class="muted mono">TP ${usd.format((p.auto?.entry ?? p.cost / p.qty) * (1 + auto.tp / 100))} · SL ${usd.format((p.auto?.entry ?? p.cost / p.qty) * (1 - auto.sl / 100))}</div>` : ""}</td><td class="num">${usd2.format(v)}</td>${pct(pl)}<td><button data-sell="${esc(m)}">Sell</button></td></tr>`;
  }).join("")}</tbody></table>` : `<p class="muted">No open positions. Use Paper buy on the Radar.</p>`;
  $("history").innerHTML = paper.log.length ? `<table><thead><tr><th>Trade</th><th>Price</th><th>Amount</th><th class="hide-sm">PnL</th></tr></thead><tbody>${paper.log.slice(0, 50).map((l) =>
    `<tr><td><b class="${l.side === "BUY" ? "up" : "down"}">${l.side}</b> <span class="sym">$${esc(l.sym)}</span><div class="muted">${new Date(l.t).toLocaleString()}</div>${l.reason ? `<div class="muted">${esc(l.reason)}</div>` : ""}${l.evidence ? `<details ${keepOpen("log" + l.t)}><summary>Evidence</summary><ul class="check">${l.evidence.map((e) => `<li><span class="up">${icon("check", 14)}</span> ${esc(e)}</li>`).join("")}</ul></details>` : ""}</td><td class="num">${usd.format(l.price)}</td><td class="num">${usd2.format(l.usd)}</td><td class="num hide-sm ${cls(l.pnl)}">${l.pnl == null ? "" : usd2.format(l.pnl)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No trades yet.</p>`;
}

/* ---------- Stocks & crypto tables ---------- */
function marketsTab(box) {
  box.innerHTML = `<section class="panel"><h2>Stocks &amp; indices</h2><div id="st-table"><p class="muted">Loading quotes…</p></div></section>
    <section class="panel"><h2>Top 20 cryptocurrencies</h2><div id="mk-state"></div><div id="mk-table"><p class="muted">Loading live prices…</p></div></section>
    <p class="muted">Stocks: Yahoo Finance via yfinance, may be delayed. Crypto: CoinGecko. Refreshed every 60 s.</p>`;
  const load = () => { loadMarkets(); loadStocks(); };
  load();
  tabTimer = setInterval(load, 60000);
}
let lastOk = 0;
async function loadMarkets() {
  const state = $("mk-state");
  try {
    const rows = await getJSON("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=20&price_change_percentage=24h");
    lastOk = Date.now();
    if (!$("mk-table")) return;
    state.innerHTML = `<p class="muted">Updated ${new Date().toLocaleTimeString()}</p>`;
    $("mk-table").innerHTML = `<table><thead><tr><th>Name</th><th>Price</th><th>24h</th><th class="hide-sm">Market cap</th></tr></thead><tbody>${rows.map((c) =>
      `<tr><td><img src="${esc(c.image)}" alt="">${esc(c.name)}<span class="sym">${esc(c.symbol.toUpperCase())}</span></td><td class="num">${usd.format(c.current_price)}</td>${pct(c.price_change_percentage_24h)}<td class="num hide-sm">${bigf(c.market_cap)}</td></tr>`).join("")}</tbody></table>`;
  } catch (e) {
    if (!state) return;
    state.innerHTML = lastOk ? `<div class="state warn">Showing prices from ${new Date(lastOk).toLocaleTimeString()}: the latest refresh failed (${esc(e.message)}).</div>`
      : `<div class="state error">Live prices are unavailable right now (${esc(e.message)}). Retrying in 60 s.</div>`;
  }
}
async function loadStocks() {
  const box = $("st-table");
  try {
    const r = await fetch("api/stocks").then((r) => r.ok ? r : fetch("data/stocks.json")); // server.py, else the hosted 15-min snapshot
    const d = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
    if (!$("st-table")) return;
    const old = Date.now() / 1000 - d.as_of > 1800;
    $("st-table").innerHTML = `${old ? `<div class="state warn">Stock quotes are out of date: last updated ${new Date(d.as_of * 1000).toLocaleString()}.</div>` : `<p class="muted">Updated ${new Date(d.as_of * 1000).toLocaleTimeString()}</p>`}
      <table><thead><tr><th>Name</th><th>Price</th><th>Change</th></tr></thead><tbody>${d.quotes.map((q) =>
        `<tr><td>${esc(q.name)}<span class="sym">${esc(q.symbol)}</span></td><td class="num">${q.price == null ? "—" : q.symbol.startsWith("^") ? q.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : usd.format(q.price)}</td>${pct(q.change_pct)}</tr>`).join("")}</tbody></table>`;
  } catch (e) {
    if (box) box.innerHTML = `<div class="state error">Stock quotes are unavailable (${esc(e.message)}). They need the app to run through <code>python3 server.py</code> or the GitHub Pages deploy.</div>`;
  }
}

/* ---------- VIP speeches ---------- */
const TOPICS = { crypto: "Cryptocurrency", stocks: "Stocks & companies", economy: "Economy", policy: "Politics & policy", regulation: "Regulation" };
const TIER = { official: 1, news: 0.95, other: 0.85 }; // source reliability weight
const f = { top: "3", speaker: "", topic: "" };
let feed;
async function speeches(box) {
  box.innerHTML = `<div class="section-head"><h2>VIP Speeches</h2><span class="muted">Key moments from public speeches</span></div><div id="sp"><p class="muted">Loading highlights…</p></div>`;
  try {
    const r = await fetch("data/highlights.json", { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    feed = await r.json();
  } catch (e) {
    if ($("sp")) $("sp").innerHTML = `<div class="state error">Could not load the highlights feed (${esc(e.message)}).</div>`;
    return;
  }
  if (!$("sp")) return;
  if (!feed.highlights?.length) {
    $("sp").innerHTML = `<div class="state">No speech highlights yet. Run <code>python pipeline/build_highlights.py &lt;video URL&gt; --speaker "Name"</code> to add a real speech; see README.md.</div>`;
    return;
  }
  renderFeed();
}
function renderFeed() {
  const videos = Object.fromEntries(feed.videos.map((v) => [v.id, v]));
  const speakers = [...new Set(feed.highlights.map((h) => h.speaker))].sort();
  const rank = (h) => h.score * (TIER[videos[h.video_id]?.source_tier] ?? TIER.other);
  let list = feed.highlights.filter((h) => (!f.speaker || h.speaker === f.speaker) && (!f.topic || h.topics.includes(f.topic)));
  list.sort((a, b) => rank(b) - rank(a));
  if (f.top !== "all") list = list.slice(0, +f.top);
  const chip = (key, val, text) => `<button class="chip" data-k="${key}" data-v="${val}" aria-pressed="${f[key] === val}">${text}</button>`;
  const age = (Date.now() - new Date(feed.generated_at)) / 864e5;
  $("sp").innerHTML = `
    ${age > 7 ? `<div class="state warn">This feed was last updated ${Math.floor(age)} days ago.</div>` : ""}
    <div class="chips" role="group" aria-label="How many">${chip("top", "3", "Top 3")}${chip("top", "5", "Top 5")}${chip("top", "10", "Top 10")}${chip("top", "all", "All important moments")}</div>
    <div class="chips" role="group" aria-label="Topic">${chip("topic", "", "All topics")}${Object.entries(TOPICS).map(([k, v]) => chip("topic", k, v)).join("")}</div>
    <select id="speaker" aria-label="Speaker"><option value="">All speakers</option>${speakers.map((s) => `<option ${s === f.speaker ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
    <p class="muted">Ranked by AI importance score, weighted by source reliability. Scores and summaries are AI-generated (${esc(feed.model)}); quotes are checked word for word against the video's captions or the official transcript.</p>
    ${list.length ? `<div class="feed">${list.map((h) => card(h, videos[h.video_id])).join("")}</div>` : `<div class="state">No highlights match these filters.</div>`}`;
  document.querySelectorAll("#sp .chip").forEach((b) => (b.onclick = () => { f[b.dataset.k] = b.dataset.v; renderFeed(); }));
  $("speaker").onchange = (e) => { f.speaker = e.target.value; renderFeed(); };
  document.querySelectorAll("[data-play]").forEach((b) => (b.onclick = () => play(b)));
  document.querySelectorAll("[data-say]").forEach((b) => (b.onclick = () => {
    const h = feed.highlights.find((x) => x.id === b.dataset.say);
    try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(`Quote from ${h.speaker}: ${h.quote}`)); } catch { flash(b, "Not supported"); }
  }));
}
function card(h, v = {}) {
  const hasT = h.t != null; // written transcripts have no time marks: never guess one
  const at = `https://www.youtube.com/watch?v=${encodeURIComponent(h.video_id)}${hasT ? `&t=${h.t}s` : ""}`;
  const when = v.published ? new Date(v.published).toLocaleString() : v.upload_date ? v.upload_date.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3") : null;
  return `<article class="card hl">
    <div class="media" id="m-${esc(h.id)}"><img src="${esc(v.thumbnail)}" alt="Thumbnail: ${esc(v.title)}" loading="lazy">${hasT ? `<span class="at">${clock(h.t)}</span>` : ""}</div>
    <div class="meta"><span class="label">${esc(h.speaker)}</span><span class="score">Importance <b class="num">${h.score}</b><span class="ai" title="AI-generated score">AI</span></span></div>
    <h3>${esc(h.headline)}</h3>
    <div class="meta muted">${when ? `<span>Published ${esc(when)}</span>` : ""}<span>${hasT ? `At ${clock(h.t)}` : "Timestamp unavailable"}</span>${v.duration ? `<span>Length ${clock(v.duration)}</span>` : ""}</div>
    <div class="tags">${h.topics.map((t) => `<span>${esc(TOPICS[t] || t)}</span>`).join("")}${h.assets.map((a) => `<span>${esc(a)}</span>`).join("")}</div>
    <p>${esc(h.summary)} <span class="ai">AI summary</span></p>
    <div class="actions">
      ${v.embeddable ? `<button class="btn primary" data-play="${esc(h.id)}" data-v="${esc(h.video_id)}" data-t="${h.t ?? 0}">▶ Watch ${hasT ? "Highlight" : "Video"}</button>` : `<a class="btn primary" href="${at}" target="_blank" rel="noopener">▶ Watch ${hasT ? "Highlight" : "Video"}</a>`}
      <a class="btn" href="${esc(v.url || at)}" target="_blank" rel="noopener">Watch Original Video</a>
      <button data-say="${esc(h.id)}" title="Reads the quote in your device's own voice">${icon("volume", 16)} Listen</button>
    </div>
    <details><summary>Expand Summary</summary>
      <p class="label">Direct quote · ${esc(h.speaker)} ${hasT ? `at <a href="${at}" target="_blank" rel="noopener">${clock(h.t)}</a>` : `· from the <a href="${esc(v.transcript_url)}" target="_blank" rel="noopener">official transcript</a>`}</p>
      <blockquote>“${esc(h.quote)}”</blockquote>
      <p class="label">AI interpretation, not the speaker's words</p>
      <p>${esc(h.why_it_matters)}</p>
    </details>
    <details><summary>Read Transcript</summary>
      <p class="muted">${v.captions === "official" ? `Excerpt from the <a href="${esc(v.transcript_url)}" target="_blank" rel="noopener">official written transcript</a> (no timestamps)` : esc(v.captions === "uploaded" ? "Captions uploaded with the video" : "Automatic captions; may contain errors")}. Speaker: ${esc(h.speaker)}.</p>
      <ul class="lines">${h.transcript.map((l) => l.t == null ? `<li class="${l.hit ? "hit" : ""}"><span>${esc(l.text)}</span></li>` : `<li class="${l.t === h.t ? "hit" : ""}"><a href="https://www.youtube.com/watch?v=${encodeURIComponent(h.video_id)}&t=${l.t}s" target="_blank" rel="noopener">${clock(l.t)}</a><span>${esc(l.text)}</span></li>`).join("")}</ul>
      <a href="${esc(v.url || at)}" target="_blank" rel="noopener">Full video and captions at the source (${esc(v.channel || "YouTube")})</a>
    </details>
  </article>`;
}
function play(btn) {
  // Starts only on click, never on page load; privacy-enhanced embed opened at the highlight.
  $("m-" + btn.dataset.play).innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(btn.dataset.v)}?start=${btn.dataset.t}&autoplay=1&rel=0" title="Speech video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
}

/* ---------- AI assistant: Claude, with the viewer's own API key ---------- */
const AI_CHIPS = {
  "Audit loaded coin": "Audit the loaded token: what do its liquidity, volume, age, buy/sell balance, authorities and 1–100 check say, and what are the main risks?",
  "Explain the score": "Explain the loaded token's 1–100 check part by part, and what it can't tell me.",
  "Compare my radar": "Compare the tokens on my radar using only the numbers given. Which look healthiest and which riskiest, and why?",
  "Review paper portfolio": "Review my paper portfolio: concentration, unrealized PnL and what I'm exposed to.",
  "Speech catalysts": "Summarize the speech highlights given and which assets they mention. If there are none, say so.",
};
const SYSTEM = `You are the analysis assistant inside OmniPulse, a market dashboard. Use only the JSON data in the user's message; if something isn't in it, say it isn't available. Never invent prices, holders, quotes, news or events. The 1–100 check is a heuristic from liquidity, 24h volume, pair age, buy/sell balance and mint/freeze authorities. Be neutral and plain-spoken, under 200 words unless asked for more. This is not financial advice: don't tell the user to buy or sell; describe what the numbers show and the risks.`;
function aiContext() {
  const brief = (m) => pairs[m] && { symbol: pairs[m].baseToken.symbol, name: pairs[m].baseToken.name, mint: m, dex: pairs[m].dexId, priceUsd: +pairs[m].priceUsd,
    marketCap: pairs[m].marketCap ?? pairs[m].fdv, liquidityUsd: pairs[m].liquidity?.usd, volume24h: pairs[m].volume?.h24, priceChangePct: pairs[m].priceChange,
    txns24h: pairs[m].txns?.h24, pairOpened: pairs[m].pairCreatedAt && new Date(pairs[m].pairCreatedAt).toISOString(), check: tokenScore(pairs[m], auths[m]), top10HoldersPct: top10[m] ?? null };
  return { asOf: new Date().toISOString(), solUsd, loaded: brief(selected), radar: watch.map(brief).filter(Boolean),
    paper: { ...paperStats(), cash: paper.cash, positions: Object.entries(paper.pos).map(([m, p]) => ({ symbol: p.sym, qty: p.qty, cost: p.cost, value: p.qty * (priceOf(m) ?? 0) })) },
    speechHighlights: (feed?.highlights || []).slice(0, 8).map((h) => ({ speaker: h.speaker, headline: h.headline, quote: h.quote, summary: h.summary, assets: h.assets })) };
}
function aiTab(box) {
  const key = store.get("op.key", "");
  box.innerHTML = `<section class="panel"><div class="section-head" style="margin-top:0"><h2>AI assistant</h2><span class="pill">Claude Opus 5.5</span></div>
    ${key ? `<div class="row"><span class="muted">Your Anthropic API key is saved on this device.</span><button id="forget">Remove key</button></div>`
      : `<form class="row" id="keyform"><input id="key" type="password" placeholder="Paste your Anthropic API key (sk-ant-…)" autocomplete="off" aria-label="Anthropic API key"><button class="primary">Save key</button></form>
         <p class="muted">Get one at console.anthropic.com. It stays on this device and is sent only to Anthropic.</p>`}
    <div class="chips">${Object.keys(AI_CHIPS).map((k) => `<button class="chip" data-ask="${esc(k)}">${k}</button>`).join("")}</div>
    <form class="row" id="askform"><input id="ask" placeholder="Ask about the loaded coin, your radar or portfolio" aria-label="Question"><button class="primary" ${key ? "" : "disabled"}>Ask</button></form>
    <div class="console" id="out">&gt; Ready. Claude sees the live data on this screen: loaded token, radar, paper portfolio and speech highlights.</div>
    <p class="muted">AI answers can be wrong and aren't financial advice.</p></section>`;
  if ($("keyform")) $("keyform").onsubmit = (e) => { e.preventDefault(); const k = $("key").value.trim(); if (k) { store.set("op.key", k); aiTab(box); } };
  if ($("forget")) $("forget").onclick = () => { localStorage.removeItem("op.key"); aiTab(box); };
  document.querySelectorAll("[data-ask]").forEach((b) => (b.onclick = () => { $("ask").value = AI_CHIPS[b.dataset.ask]; if (key) ask(AI_CHIPS[b.dataset.ask]); }));
  $("askform").onsubmit = (e) => { e.preventDefault(); const q = $("ask").value.trim(); if (q && key) ask(q); };
}
async function ask(q) {
  const out = $("out"), key = store.get("op.key", "");
  out.textContent = `> ${q}\n\nThinking…`;
  let Anthropic;
  try {
    ({ default: Anthropic } = await import("https://esm.sh/@anthropic-ai/sdk@1.14.0"));
    const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true }); // the key is the viewer's own
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5", max_tokens: 16000, output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: `<data>${JSON.stringify(aiContext())}</data>\n\n${q}` }],
    });
    if (!$("out")) return;
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    out.textContent = `> ${q}\n\n` + (msg.stop_reason === "refusal" ? "Claude declined this request." : text || "(no answer)");
  } catch (e) {
    if (!$("out")) return;
    out.textContent = `> ${q}\n\n` + (!Anthropic ? "Couldn't load the Anthropic SDK. Check your connection."
      : e instanceof Anthropic.APIConnectionError ? "Couldn't reach Anthropic. Check your connection and try again."
      : e instanceof Anthropic.AuthenticationError ? "Your API key was rejected. Remove it and paste a valid key."
      : e instanceof Anthropic.RateLimitError ? "Rate limited by Anthropic. Try again in a minute."
      : e instanceof Anthropic.APIError ? `Anthropic API error${e.status ? " " + e.status : ""}: ${e.message}`
      : `Couldn't reach Anthropic (${e.message}).`);
  }
}

/* ---------- settings ---------- */
const FONTS = { Inter: '"Inter", system-ui, sans-serif', Roboto: '"Roboto", system-ui, sans-serif', Arial: "Arial, Helvetica, sans-serif",
  "Open Sans": '"Open Sans", system-ui, sans-serif', "IBM Plex Sans": '"IBM Plex Sans", system-ui, sans-serif', "System default": "system-ui, -apple-system, 'Segoe UI', sans-serif" };
const SIZES = { Small: "14px", Medium: "16px", Large: "18px", "Extra Large": "20px" };
const SCALES = { Smaller: "0.9", Normal: "1", Larger: "1.15", Largest: "1.3" };
const KEY = "omnipulse.display";
function settings() {
  const s = store.get(KEY, {});
  const opts = (map, cur, def) => Object.entries(map).map(([k, v]) => `<option value='${esc(v)}' ${(cur ?? map[def]) === v ? "selected" : ""}>${esc(k)}</option>`).join("");
  view.innerHTML = `<h1>Settings</h1>
    <section class="panel"><h2>Display</h2>
      <form class="form" id="disp">
        <label>Font <select name="--font">${opts(FONTS, s["--font"], "Inter")}</select></label>
        <label>Text size <select name="--base">${opts(SIZES, s["--base"], "Medium")}</select></label>
        <label>Heading size <select name="--head-scale">${opts(SCALES, s["--head-scale"], "Normal")}</select></label>
        <label>Price and number size <select name="--num-scale">${opts(SCALES, s["--num-scale"], "Normal")}</select></label>
        <div><button type="button" id="reset">Reset to defaults</button></div>
      </form>
      <p class="label" style="margin-top:16px">Preview (sample formatting, not market data)</p><h2>Heading</h2><p><span class="num">$1,234.56</span> <span class="num up">+1.23%</span> <span class="num down">−1.23%</span></p>
      <p class="muted">Use the sun or moon button at the top to switch light and dark. Saved on this device.</p></section>`;
  const form = $("disp");
  form.onchange = () => {
    const next = Object.fromEntries([...form.elements].filter((e) => e.name).map((e) => [e.name, e.value]));
    store.set(KEY, next);
    Object.entries(next).forEach(([k, v]) => document.documentElement.style.setProperty(k, v));
  };
  $("reset").onclick = () => { localStorage.removeItem(KEY); document.documentElement.removeAttribute("style"); settings(); };
}

$("theme").onclick = () => {
  const light = document.documentElement.dataset.theme !== "light";
  light ? (document.documentElement.dataset.theme = "light") : delete document.documentElement.dataset.theme;
  try { localStorage.setItem("op.theme", light ? "light" : "dark"); } catch {}
  $("theme").innerHTML = icon(light ? "moon" : "sun");
  renderLive(); // redraws the chart in the new colours
};
$("theme").innerHTML = icon(document.documentElement.dataset.theme === "light" ? "moon" : "sun");
route();
tick(true);
setInterval(tick, 10000);
