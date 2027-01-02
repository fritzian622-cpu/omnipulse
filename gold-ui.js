/* Gold demo terminal UI. Engine: gold.js. Live prices: Binance public market data for PAXGUSDT (CORS-enabled, no key). */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (v) => (v == null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const px = (v) => (v ? v.toFixed(2) : "—");
const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const API = "https://data-api.binance.vision/api/v3", SYM = "PAXGUSDT";
const TFS = { M1: "1m", M5: "5m", M15: "15m", M30: "30m", H1: "1h", H4: "4h", D1: "1d", W1: "1w" };
const KEY = "op.gold";

const BOT_URL = "https://raw.githubusercontent.com/fritzian622-cpu/omnipulse/bot-data/gold-bot.json";
let view = localStorage.getItem("op.gold.view") === "bot" ? "bot" : "phone", bot = null, botErr = "";
let botLive = null; // the bot's account brought up to this second: replayed minutes since its last run + live price (display only)
const shown = () => (view === "bot" ? botLive || bot?.acct || newGoldAccount() : acct); // the account on screen; trading always uses acct
const phoneOnly = () => { if (view !== "bot") return false; toast("This is the 24/7 bot's account: it trades by itself. Switch to Phone demo to trade by hand."); return true; };
let acct = load(), bid = 0, ask = 0, prevBid = 0, lastQuote = 0, tf = localStorage.getItem("op.gold.tf") || "H1", histTab = "pos";
function load() { try { const a = JSON.parse(localStorage.getItem(KEY)); if (a && a.pos) return a; } catch {} return newGoldAccount(100); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch { toast("Could not save on this phone (storage full). Download your trades from History → CSV."); } }
function log(msg) { acct.journal.unshift({ t: Date.now(), msg }); acct.journal.length = Math.min(acct.journal.length, 300); }
function toast(msg) { const t = $("toast"); t.textContent = msg; t.style.display = "block"; clearTimeout(toast.h); toast.h = setTimeout(() => (t.style.display = "none"), 3500); }
async function getJSON(url) { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }

/* ---------- pages ---------- */
const PAGES = { quotes: "Quotes", chart: "", trade: "Trade", history: "History", journal: "Journal" };
function route() {
  const page = location.hash.slice(1) in PAGES ? location.hash.slice(1) : "quotes";
  for (const k in PAGES) $("v-" + k).classList.toggle("on", k === page);
  document.querySelectorAll("nav a").forEach((a) => (a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $("title").innerHTML = page === "history" ? "History<small>XAUUSD</small>" : PAGES[page];
  $("hdx").innerHTML = (page === "chart" || page === "trade" ? `<button class="icon" id="war-btn" aria-pressed="${!!autoCfg.pause}" aria-label="War mode ${autoCfg.pause ? "on: tap to resume auto trade" : "off: tap to pause auto trade"}" style="${autoCfg.pause ? "background:#7a1d1d;border-radius:8px" : ""}">${icon("shield", 20)}</button><button class="icon" id="auto-btn" aria-label="Auto trade">${icon("bot", 20)}</button>` : "") + (page === "trade" ? `<button class="icon" id="new-order" aria-label="New order">${icon("plus", 20)}</button>` : "");
  if (page === "trade") $("new-order").onclick = () => !phoneOnly() && orderSheet();
  $("seg").hidden = !["trade", "history", "journal"].includes(page);
  if ($("auto-btn")) $("auto-btn").onclick = autoSheet;
  if ($("war-btn")) $("war-btn").onclick = () => { autoCfg.pause = !autoCfg.pause; saveAuto(); log(`War mode ${autoCfg.pause ? "on: auto trade paused" : "off: auto trade resumed"}`); save(); if (autoCfg.on) runAuto(); toast(autoCfg.pause ? "War mode on: no new auto trades. Open trades keep their S/L and T/P." : "War mode OFF: auto trade resumed"); route(); render(); };
  if (page === "chart") chartInit();
  render();
}
addEventListener("hashchange", route);

function render() {
  const A = shown(), st = goldStats(A, bid, ask), open = A.pos.length;
  // winning or losing at a glance: open profit in green/red while trades are open, otherwise equity
  $("n-eq").textContent = open ? money(st.float) : money(st.equity);
  $("n-eq").className = "num " + (open ? (st.float >= 0 ? "pos" : "neg") : "");
  if ($("v-trade").classList.contains("on")) $("title").innerHTML = `Trade${open ? `<small class="num ${st.float >= 0 ? "pos" : "neg"}">${st.float >= 0 ? "+" : ""}${money(st.float)} USD</small>` : ""}`;
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === view));
  $("botinfo").hidden = view !== "bot";
  if (view === "bot") $("botinfo").innerHTML = botLine();
  renderChartPos(A);
  $("q-bid").textContent = px(bid); $("q-ask").textContent = px(ask);
  $("c-bid").innerHTML = bigPx(bid); $("c-ask").innerHTML = bigPx(ask);
  const dir = bid > prevBid ? "up" : bid < prevBid ? "down" : $("q-bid").dataset.dir || "";
  for (const id of ["q-bid", "q-ask"]) { $(id).className = "px num flash " + dir; $(id).dataset.dir = dir; }
  $("q-time").textContent = lastQuote ? `${new Date(lastQuote).toLocaleTimeString()} · spread ${(ask - bid).toFixed(2)}` : "connecting…";
  const miss = lastSig?.checks.find((c) => !c.pass);
  $("auto-chip").innerHTML = autoCfg.on && autoCfg.pause ? "War mode · auto trade paused" : autoCfg.on && !folded ? `Auto on · ${autoCfg.tf} · ${lastSig ? (miss ? `waiting: ${esc(miss.label)}` : "all checks passed") : "loading candles…"}` : "";
  if ($("auto-live")) $("auto-live").innerHTML = checksHtml();
  if ($("v-trade").classList.contains("on")) renderTrade(st);
  if ($("v-history").classList.contains("on")) renderHistory();
  if ($("v-journal").classList.contains("on")) renderJournal();
}
const bigPx = (v) => { if (!v) return "—"; const s = v.toFixed(2); return `${s.slice(0, -2)}<i>${s.slice(-2)}</i>`; }; // last two digits large, as traders read them

function renderTrade(st) {
  const acct = shown();
  const line = (k, v, cls = "") => `<div><span>${k}:</span><i></i><span class="num ${cls}">${v}</span></div>`;
  $("acct").innerHTML = line("Balance", money(st.balance)) + line("Equity", money(st.equity)) +
    (acct.pos.length ? line("Margin", money(st.margin)) + line("Free margin", money(st.free)) + line("Margin level (%)", st.level == null ? "—" : money(st.level)) + line("Profit", money(st.float), st.float >= 0 ? "pos" : "neg") : line("Free margin", money(st.free)));
  const pos = acct.pos.map((p) => { const pl = goldProfit(p, bid, ask);
    return `<div class="row" data-pos="${p.id}" role="button" tabindex="0"><span class="t">${p.auto ? icon("bot", 14) + " " : ""}XAUUSD, <em class="${p.side === "buy" ? "up" : "down"}">${p.side} ${p.lots.toFixed(2)}</em></span><span class="r num ${pl >= 0 ? "pos" : "neg"}">${money(pl)}</span>
      <span class="m num">${px(p.open)} → ${px(p.side === "buy" ? bid : ask)}${p.sl ? ` · S/L ${px(p.sl)}` : ""}${p.tp ? ` · T/P ${px(p.tp)}` : ""} · #${p.id}</span></div>`; }).join("");
  const ord = acct.orders.map((o) => `<div class="row" data-ord="${o.id}" role="button" tabindex="0"><span class="t">XAUUSD, <em class="${o.type.startsWith("buy") ? "up" : "down"}">${PENDING[o.type].toLowerCase()} ${o.lots.toFixed(2)}</em></span><span class="r num">${px(o.price)}</span>
      <span class="m num">placed ${when(o.t)}${o.sl ? ` · S/L ${px(o.sl)}` : ""}${o.tp ? ` · T/P ${px(o.tp)}` : ""} · #${o.id}</span></div>`).join("");
  $("positions").innerHTML = (pos ? `<div class="sub">Positions</div>${pos}` : "") + (ord ? `<div class="sub">Orders</div>${ord}` : "") +
    (!pos && !ord ? `<div class="empty"><span>${icon("inbox", 48)}</span>No open positions. Tap + or use Sell / Buy on the chart</div>` : "");
  document.querySelectorAll("[data-pos]").forEach((r) => (r.onclick = () => !phoneOnly() && posSheet(+r.dataset.pos)));
  document.querySelectorAll("[data-ord]").forEach((r) => (r.onclick = () => !phoneOnly() && ordSheet(+r.dataset.ord)));
}

function renderHistory() {
  const acct = shown();
  document.querySelectorAll("[data-h]").forEach((b) => b.setAttribute("aria-selected", b.dataset.h === histTab));
  let rows = "", total = "";
  if (histTab === "pos") {
    const sum = acct.hist.reduce((s, h) => s + h.profit, 0), n = acct.hist.length, won = acct.hist.filter((h) => h.profit > 0).length, lost = acct.hist.filter((h) => h.profit < 0).length;
    total = `<div class="totals">Profit: <b class="num ${sum >= 0 ? "pos" : "neg"}">${money(sum)}</b> · Deposit: <b class="num">${money(acct.start)}</b> · Balance: <b class="num">${money(acct.balance)}</b><br>
      Trades: <b class="num">${n}</b> · Won <b class="num pos">${won}</b> · Lost <b class="num neg">${lost}</b> · Even <b class="num">${n - won - lost}</b>${n ? ` · Win rate <b class="num">${Math.round((won / n) * 100)}%</b>` : ""}
      ${n ? `<br><button type="button" id="h-csv" class="chip">${icon("download", 16)} Download all ${n} trades (CSV)</button>${n > 300 ? ` Showing the latest 300.` : ""}` : ""}</div>`;
    rows = acct.hist.slice(0, 300).map((h) => `<div class="row"><span class="t">XAUUSD, <em class="${h.side === "buy" ? "up" : "down"}">${h.side} ${h.lots.toFixed(2)}</em></span><span class="r num ${h.profit >= 0 ? "pos" : "neg"}">${money(h.profit)}</span>
      <span class="m num">${h.auto ? "auto · " : ""}${px(h.open)} → ${px(h.close)} · ${esc(h.reason)}<br>${when(h.t)} → ${when(h.closed)} · #${h.id}</span>
      ${h.evidence ? `<details class="m"><summary>Why it entered</summary><ul class="ev">${h.evidence.map((e) => `<li><span class="up">${icon("check", 14)}</span> ${esc(e)}</li>`).join("")}</ul></details>` : ""}</div>`).join("");
  } else if (histTab === "ord") {
    rows = acct.ordHist.map((o) => `<div class="row"><span class="t">XAUUSD, <em class="${o.type.startsWith("buy") ? "up" : "down"}">${PENDING[o.type].toLowerCase()} ${o.lots.toFixed(2)}</em></span><span class="r">${esc(o.state)}</span>
      <span class="m num">at ${px(o.price)}${o.fill ? ` · filled ${px(o.fill)}` : ""} · ${when(o.done)} · #${o.id}</span></div>`).join("");
  } else {
    const deals = [...acct.pos.map((p) => ({ t: p.t, side: p.side, lots: p.lots, price: p.open, dir: "in", id: p.id })),
      ...acct.hist.flatMap((h) => [{ t: h.t, side: h.side, lots: h.lots, price: h.open, dir: "in", id: h.id }, { t: h.closed, side: h.side === "buy" ? "sell" : "buy", lots: h.lots, price: h.close, dir: "out", id: h.id, profit: h.profit }])].sort((a, b) => b.t - a.t);
    rows = deals.map((d) => `<div class="row"><span class="t">XAUUSD, <em class="${d.side === "buy" ? "up" : "down"}">${d.side} ${d.dir}</em></span><span class="r num ${d.profit == null ? "" : d.profit >= 0 ? "pos" : "neg"}">${d.profit == null ? "" : money(d.profit)}</span>
      <span class="m num">${d.lots.toFixed(2)} at ${px(d.price)} · ${when(d.t)} · position #${d.id}</span></div>`).join("");
  }
  $("hist").innerHTML = total + (rows || `<div class="empty"><span>${icon("inbox", 48)}</span>Empty history</div>`);
  if ($("h-csv")) $("h-csv").onclick = () => downloadCsv(acct);
}
function downloadCsv(A) { // every closed trade, oldest first
  const iso = (t) => new Date(t).toISOString(), cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["#", "side", "lots", "open time", "open price", "close time", "close price", "stop loss", "take profit", "profit", "result", "reason", "by"].join(","),
    ...[...A.hist].reverse().map((h) => [h.id, h.side, h.lots, iso(h.t), h.open, iso(h.closed), h.close, h.sl ?? "", h.tp ?? "", h.profit, h.profit > 0 ? "win" : h.profit < 0 ? "loss" : "even", h.reason, h.auto ? "auto" : h.from].map(cell).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `gold-${view === "bot" ? "bot" : "demo"}-trades-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
document.querySelectorAll("[data-h]").forEach((b) => (b.onclick = () => { histTab = b.dataset.h; renderHistory(); }));

function renderJournal() {
  const acct = shown();
  $("journal").innerHTML = acct.journal.length ? acct.journal.map((j) => `<div class="row" style="cursor:default"><span class="t" style="font-weight:500">${esc(j.msg)}</span><span class="m num">${when(j.t)}</span></div>`).join("")
    : `<div class="empty"><span>${icon("journal", 48)}</span>Every order, fill, take profit and stop loss is logged here</div>`;
}

/* ---------- sheets (order, modify, menu) ---------- */
const num = (id) => { const v = parseFloat($(id).value); return isNaN(v) ? 0 : v; };
function openSheet(html, bind) { $("sheet-body").innerHTML = html; bind(); $("sheet").showModal(); }
function done(err, ok) { if (err) { $("s-err").textContent = err; return; } $("sheet").close(); save(); toast(ok); render(); chartLines(); }

function orderSheet(side) {
  openSheet(`<h2>New order <small>XAUUSD</small></h2>
    <label>Type<select id="s-type"><option value="market">Market execution</option>${Object.entries(PENDING).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
    <div class="two"><label>Volume (lots)<input id="s-lots" class="num" inputmode="decimal" value="${$("lot").value}"></label><label id="s-pl" hidden>Price<input id="s-price" class="num" inputmode="decimal"></label></div>
    <div class="two"><label>Stop loss<input id="s-sl" class="num" inputmode="decimal" placeholder="none"></label><label>Take profit<input id="s-tp" class="num" inputmode="decimal" placeholder="none"></label></div>
    <div class="info num" id="s-info"></div><div class="err" id="s-err"></div>
    <div class="act" id="s-mkt"><button type="button" class="s" id="s-sell">Sell by market</button><button type="button" class="b" id="s-buy">Buy by market</button></div>
    <button type="button" class="wide" id="s-place" hidden>Place order</button><button class="g wide" style="background:#2a2f36;color:var(--text)">Cancel</button>`, () => {
    const info = () => {
      const lots = num("s-lots"), type = $("s-type").value, pend = type !== "market";
      $("s-pl").hidden = !pend; $("s-mkt").hidden = pend; $("s-place").hidden = !pend;
      const entry = pend ? num("s-price") : ask, sl = num("s-sl"), tp = num("s-tp"), oz = lots * GOLD.contract;
      $("s-info").innerHTML = `Bid ${px(bid)} · Ask ${px(ask)} · margin ≈ ${money(goldMargin(lots, entry || ask, acct.lev))} at 1:${acct.lev}` +
        (sl && entry ? `<br>Risk to S/L ≈ ${money(Math.abs(entry - sl) * oz)}` : "") + (tp && entry ? ` · reward to T/P ≈ ${money(Math.abs(tp - entry) * oz)}` : "");
    };
    ["s-type", "s-lots", "s-price", "s-sl", "s-tp"].forEach((id) => ($(id).oninput = info));
    $("s-type").onchange = () => { if ($("s-type").value !== "market" && !$("s-price").value) $("s-price").value = px($("s-type").value.startsWith("buy") ? ask : bid); info(); };
    const market = (side) => { const t = { side, lots: num("s-lots"), sl: num("s-sl"), tp: num("s-tp") }, err = goldOpen(acct, t, bid, ask);
      if (!err) log(`${side} ${t.lots.toFixed(2)} XAUUSD at ${px(side === "buy" ? ask : bid)} (#${acct.next - 1})`); done(err, `${side.toUpperCase()} ${t.lots.toFixed(2)} filled at ${px(side === "buy" ? ask : bid)}`); };
    $("s-sell").onclick = () => market("sell"); $("s-buy").onclick = () => market("buy");
    $("s-place").onclick = () => { const t = { type: $("s-type").value, lots: num("s-lots"), price: num("s-price"), sl: num("s-sl"), tp: num("s-tp") }, err = goldPlace(acct, t, bid, ask);
      if (!err) log(`${PENDING[t.type]} ${t.lots.toFixed(2)} at ${px(t.price)} placed (#${acct.next - 1})`); done(err, `${PENDING[t.type]} placed at ${px(t.price)}`); };
    if (side) $("s-type").value = "market";
    info();
  });
}

function posSheet(id) {
  const p = acct.pos.find((x) => x.id === id);
  if (!p) return;
  openSheet(`<h2>#${p.id} ${p.side} ${p.lots.toFixed(2)} <small>XAUUSD at ${px(p.open)}</small></h2>
    <div class="two"><label>Stop loss<input id="s-sl" class="num" inputmode="decimal" value="${p.sl ?? ""}" placeholder="none"></label><label>Take profit<input id="s-tp" class="num" inputmode="decimal" value="${p.tp ?? ""}" placeholder="none"></label></div>
    <div class="info num" id="s-info">Profit now ${money(goldProfit(p, bid, ask))}</div><div class="err" id="s-err"></div>
    <div class="act"><button type="button" class="b" id="s-mod">Modify</button><button type="button" class="s" id="s-close">Close ${money(goldProfit(p, bid, ask))}</button></div>
    <button class="wide" style="background:#2a2f36;color:var(--text)">Back</button>`, () => {
    $("s-mod").onclick = () => { const err = goldModify(acct, id, num("s-sl"), num("s-tp"), bid, ask); if (!err) log(`#${id} modified: S/L ${px(num("s-sl"))}, T/P ${px(num("s-tp"))}`); done(err, `#${id} modified`); };
    $("s-close").onclick = () => { const h = goldClose(acct, id, bid, ask); if (h) log(`#${id} closed at ${px(h.close)}: ${money(h.profit)}`); done(h ? "" : "Already closed.", h ? `#${id} closed: ${money(h.profit)}` : ""); };
  });
}

function ordSheet(id) {
  const o = acct.orders.find((x) => x.id === id);
  if (!o) return;
  openSheet(`<h2>#${o.id} ${PENDING[o.type]} ${o.lots.toFixed(2)} <small>at ${px(o.price)}</small></h2><div class="err" id="s-err"></div>
    <button type="button" class="wide" id="s-del" style="background:var(--sell);color:#fff">Delete order</button><button class="wide" style="background:#2a2f36;color:var(--text)">Back</button>`, () => {
    $("s-del").onclick = () => { goldCancel(acct, id); log(`#${id} ${PENDING[o.type]} deleted`); done("", `Order #${id} deleted`); };
  });
}

$("menu").onclick = () => openSheet(`<h2>Menu</h2><div class="menu">
    <a href="index.html">← Back to OmniPulse radar</a>
    <a href="https://github.com/fritzian622-cpu/omnipulse/edit/main/bot/gold-bot-config.json" target="_blank" rel="noopener">24/7 bot war mode: ${bot?.cfg?.pause ? "ON (set \"pause\" to false to resume)" : "OFF (set \"pause\" to true to pause)"}</a>
    <button type="button" id="m-reset">Reset demo account…</button></div>
    <p class="info">Practice money only: nothing here touches a real broker or real money. Leverage 1:${acct.lev}, stop-out at ${GOLD.stopOut}% margin level.</p>
    <button class="wide" style="background:#2a2f36;color:var(--text)">Close</button>`, () => {
  $("m-reset").onclick = () => openSheet(`<h2>Reset demo account</h2>
      <div class="two"><label>Deposit (USD)<select id="r-dep">${[1000, 5000, 10000, 50000, 100000].map((d) => `<option ${d === 10000 ? "selected" : ""}>${d}</option>`).join("")}</select></label>
      <label>Leverage<select id="r-lev">${[30, 50, 100, 200, 500].map((l) => `<option value="${l}" ${l === acct.lev ? "selected" : ""}>1:${l}</option>`).join("")}</select></label></div>
      <p class="info">This deletes all positions, orders and history.</p><div class="err" id="s-err"></div>
      <div class="act"><button class="g" style="background:#2a2f36">Cancel</button><button type="button" class="s" id="r-go">Reset</button></div>`, () => {
    $("r-go").onclick = () => { acct = newGoldAccount(+$("r-lev").value, +$("r-dep").value); log(`Demo account opened: ${money(acct.start)} at 1:${acct.lev}`); done("", "Demo account reset"); };
  });
});

/* ---------- one-click trading from the chart bar ---------- */
const lots = () => Math.round(Math.max(GOLD.minLot, Math.min(GOLD.maxLot, parseFloat($("lot").value) || 0)) * 100) / 100;
$("lot").onchange = () => ($("lot").value = lots().toFixed(2));
$("lot-dn").onclick = () => ($("lot").value = Math.max(GOLD.minLot, lots() - 0.01).toFixed(2));
$("lot-up").onclick = () => ($("lot").value = Math.min(GOLD.maxLot, lots() + 0.01).toFixed(2));
for (const side of ["sell", "buy"]) $("b-" + side).onclick = () => {
  if (phoneOnly()) return;
  const err = goldOpen(acct, { side, lots: lots() }, bid, ask);
  if (err) return toast(err);
  log(`${side} ${lots().toFixed(2)} XAUUSD at ${px(side === "buy" ? ask : bid)} (#${acct.next - 1})`);
  save(); toast(`${side.toUpperCase()} ${lots().toFixed(2)} filled at ${px(side === "buy" ? ask : bid)}`); render(); chartLines();
};
$("q-gold").onclick = () => (location.hash = "#chart");

/* ---------- chart ---------- */
const ch = { chart: null, series: null, lines: [], at: 0, key: "", last: null };
const TZ = -new Date().getTimezoneOffset() * 60; // library labels in UTC; shift to local time
function chartInit() {
  $("tfs").innerHTML = Object.keys(TFS).map((k) => `<button data-tf="${k}" aria-pressed="${k === tf}">${k}</button>`).join("");
  document.querySelectorAll("[data-tf]").forEach((b) => (b.onclick = () => { tf = b.dataset.tf; localStorage.setItem("op.gold.tf", tf); chartInit(); }));
  $("c-tf").textContent = tf;
  if (!window.LightweightCharts) { $("cmsg").textContent = "The chart library didn't load; check your connection and reload."; return; }
  if (!ch.chart) {
    ch.chart = LightweightCharts.createChart($("chart"), {
      autoSize: true, layout: { background: { color: "#000" }, textColor: "#C9D1D9", fontFamily: "Roboto Condensed, Inter, sans-serif", fontSize: 12 },
      grid: { vertLines: { color: "#1a1f26" }, horzLines: { color: "#1a1f26" } },
      rightPriceScale: { borderColor: "#2a2f36" }, timeScale: { borderColor: "#2a2f36", timeVisible: true, secondsVisible: false },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    });
    ch.series = ch.chart.addCandlestickSeries({ upColor: "#3B82F6", downColor: "#EF5350", borderVisible: false, wickUpColor: "#3B82F6", wickDownColor: "#EF5350", priceFormat: { type: "price", precision: 2, minMove: 0.01 } });
  }
  loadCandles(true);
}
async function loadCandles(fit) {
  if (!ch.series) return;
  const want = tf;
  try {
    const rows = await getJSON(`${API}/klines?symbol=${SYM}&interval=${TFS[want]}&limit=500`);
    if (want !== tf) return;
    const bars = rows.map((r) => ({ time: r[0] / 1000 + TZ, open: +r[1], high: +r[2], low: +r[3], close: +r[4] }));
    ch.series.setData(bars);
    ch.last = { ...bars.at(-1) };
    if (fit || ch.key !== want) ch.chart.timeScale().setVisibleLogicalRange({ from: bars.length - 100, to: bars.length + 5 });
    ch.key = want; ch.at = Date.now(); $("cmsg").textContent = "";
    chartLines();
  } catch { $("cmsg").textContent = "Couldn't load candles; retrying…"; ch.at = Date.now() - 20e3; }
}
// Build the forming candle from each price tick (charts plot the bid); start a new candle the moment its period begins.
const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }; // W1 is Monday-based: left to the history sync
function liveBar(price) {
  const sec = TF_SEC[tf], start = sec && Math.floor(Date.now() / 1000 / sec) * sec + TZ;
  if (start > ch.last.time) ch.last = { time: start, open: price, high: price, low: price, close: price };
  else { ch.last.close = price; ch.last.high = Math.max(ch.last.high, price); ch.last.low = Math.min(ch.last.low, price); }
  ch.series.update(ch.last);
}
function chartLines() { // entry, S/L and T/P lines for open positions and pending orders
  if (!ch.series) return;
  ch.lines.forEach((l) => ch.series.removePriceLine(l));
  const add = (price, color, title, style = 2) => price && ch.lines.push(ch.series.createPriceLine({ price, color, title, lineStyle: style, lineWidth: 1, axisLabelVisible: true }));
  ch.lines = [];
  const acct = shown();
  for (const p of acct.pos) { const pl = goldProfit(p, bid, ask); add(p.open, p.side === "buy" ? "#3B82F6" : "#EF5350", `${pl >= 0 ? "+" : ""}${money(pl)}`, 0); add(p.sl, "#EF5350", "S/L"); add(p.tp, "#22C55E", "T/P"); }
  for (const o of acct.orders) add(o.price, "#E6A700", PENDING[o.type].toLowerCase());
  // arrows where trades opened (▲ buy / ▼ sell) and closed (●), on the candle of that minute
  const sec = TF_SEC[tf], at = (t) => Math.floor(t / 1000 / sec) * sec + TZ, mk = [];
  if (sec) {
    for (const p of [...acct.pos, ...acct.hist.slice(0, 50)]) {
      const up = p.side === "buy";
      mk.push({ time: at(p.t), position: up ? "belowBar" : "aboveBar", color: up ? "#3B82F6" : "#EF5350", shape: up ? "arrowUp" : "arrowDown" });
      if (p.closed) mk.push({ time: at(p.closed), position: up ? "aboveBar" : "belowBar", color: p.profit >= 0 ? "#22C55E" : "#EF5350", shape: "circle" });
    }
  }
  ch.series.setMarkers(mk.sort((x, y) => x.time - y.time));
}


/* ---------- auto trade: goldAgent places limit orders on pullbacks; S/L and T/P on every trade, stop to break-even at 1× risk ---------- */
const AUTO_TFS = ["M15", "H1", "H4"];
const savedAuto = JSON.parse(localStorage.getItem("op.gold.auto") || "{}");
if (!("expiry" in savedAuto)) delete savedAuto.tf; // settings saved before the agent: move to its tested timeframe
let autoCfg = { ...GOLD_AUTO, ...savedAuto, newsBefore: GOLD_AUTO.newsBefore, newsAfter: GOLD_AUTO.newsAfter }, autoBars = [], autoAt = 0, autoTf = "", lastSig = null;
const saveAuto = () => localStorage.setItem("op.gold.auto", JSON.stringify(autoCfg));
async function autoCandles() {
  const want = autoCfg.tf;
  try {
    const rows = await getJSON(`${API}/klines?symbol=${SYM}&interval=${TFS[want]}&limit=300`);
    if (want !== autoCfg.tf) return;
    autoBars = rows.slice(0, -1).map((r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4] })); // drop the candle still forming
    autoTf = want; autoAt = Date.now();
  } catch { autoAt = Date.now() - 20e3; } // retry in ~10 s
}
function runAuto() {
  if (autoTf !== autoCfg.tf || Date.now() - autoAt > 30e3) { autoCandles(); if (autoTf !== autoCfg.tf) return; }
  lastSig = goldAgent(acct, autoBars, autoCfg, bid, ask, lastQuote, Date.now(), bot?.news || null); // calendar comes via the 24/7 bot (no CORS on the feed)
  if (!lastSig.ev.length) return;
  lastSig.ev.forEach((e) => log("Auto: " + e)); save(); toast(lastSig.ev.at(-1)); chartLines();
}
const checksHtml = () => !autoCfg.on ? `<p class="info">Turn it on to see the live checks.</p>` : !lastSig ? `<p class="info">Loading ${autoCfg.tf} candles…</p>` :
  `<ul class="ev">${lastSig.checks.map((c) => `<li><span class="${c.pass ? "up" : "down"}">${icon(c.pass ? "check" : "x", 14)}</span> ${esc(c.label)} <span class="num">· ${esc(c.detail)}</span></li>`).join("")}</ul>
   ${lastSig.ok ? "" : `<p class="info">No order until every check passes. ${lastSig.sl ? `If it planned now: ${lastSig.side} limit ${lastSig.lots.toFixed(2)} lots at ${px(lastSig.entry)}, S/L ${px(lastSig.sl)}, T/P ${px(lastSig.tp)}.` : ""}</p>`}`;
const AUTO_FIELDS = [["risk", "Risk per trade (% of equity)", 0.1, 10, 0.1], ["slAtr", "Stop loss (× ATR)", 0.5, 10, 0.1], ["tpAtr", "Take profit (× ATR)", 0.5, 20, 0.1],
  ["maxSpread", "Max spread ($)", 0.01, 5, 0.01], ["dailyLoss", "Daily loss limit (% of deposit)", 0.5, 50, 0.5], ["maxPos", "Max open auto trades", 1, 5, 1]];
function autoSheet() {
  openSheet(`<h2>Auto trade <small>XAUUSD · practice money</small></h2>
    <button type="button" class="wide" id="a-tog" style="background:${autoCfg.on ? "var(--sell)" : "var(--accent)"};color:${autoCfg.on ? "#fff" : "#001b18"}">${autoCfg.on ? "⏸ Stop auto trade" : "▶ Start auto trade"}</button>
    <button type="button" class="wide" id="a-war" style="background:${autoCfg.pause ? "#7a1d1d" : "#2a2f36"};color:#fff">${autoCfg.pause ? "War mode on: tap to resume" : "War mode: pause auto trade"}</button>
    <p class="info">War mode stops new orders and cancels waiting ones (open trades keep their stop loss and take profit). Use it when big surprise news hits, like a war post, that isn't on the calendar. This switch is for this phone. The 24/7 bot's war mode is <b>${bot?.cfg?.pause ? "ON" : "OFF"}</b>: change <code>"pause"</code> to ${bot?.cfg?.pause ? "false" : "true"} in <a href="https://github.com/fritzian622-cpu/omnipulse/edit/main/bot/gold-bot-config.json" target="_blank" rel="noopener">the bot settings on GitHub</a> and tap Commit.</p>
    <label>Timeframe<select id="a-tf">${AUTO_TFS.map((t) => `<option ${t === autoCfg.tf ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <div class="two">${AUTO_FIELDS.map(([k, l, mn, mx, st]) => `<label>${l}<input id="a-${k}" class="num" type="number" inputmode="decimal" min="${mn}" max="${mx}" step="${st}" value="${autoCfg[k]}"></label>`).join("")}</div>
    <p class="info">Trend-following agent: only in a clean trend (20, 50 and 200 EMA lined up) it places a limit order on the pullback zone, so it fills at that exact price or not at all, and cancels it if the trend flips or breaks, the move happens without it, or ${autoCfg.expiry} candles pass. Every trade has a stop loss (1.5× ATR) and take profit (3× ATR), sized so the stop loses your risk %. At 1× risk in profit the stop moves to the entry, so the trade can no longer lose; at 2× it locks in profit. It also skips (and cancels its order) when price crosses the 50-EMA against the trend, a sign the trend is breaking. Tested on 300 days of real gold: H4 made about +10% (20 wins, 28 losses, 15 break-even, worst dip 4.3%); M15 and H1 lost money. It also pauses around big US news (CPI, jobs, Fed, GDP…): no new orders from 1 hour before to 30 minutes after, and waiting orders are cancelled, because gold can jump straight through a stop. Losing streaks still happen. No strategy wins every trade. This one runs only while this page is open; for trading with your phone off, see the 24/7 bot account on the Trade screen.</p>
    <div id="auto-live">${checksHtml()}</div>
    <button class="wide" style="background:#2a2f36;color:var(--text)">Close</button>`, () => {
    $("a-tog").onclick = () => { autoCfg.on = !autoCfg.on; saveAuto(); log(`Auto trade ${autoCfg.on ? "started" : "stopped"} (${autoCfg.tf}, risk ${autoCfg.risk}%)`); save(); if (autoCfg.on) runAuto(); autoSheet(); render(); };
    $("a-war").onclick = () => { autoCfg.pause = !autoCfg.pause; saveAuto(); log(`War mode ${autoCfg.pause ? "on: auto trade paused" : "off: auto trade resumed"}`); save(); if (autoCfg.on) runAuto(); autoSheet(); render(); };
    $("a-tf").onchange = () => { autoCfg.tf = $("a-tf").value; lastSig = null; saveAuto(); if (autoCfg.on) runAuto(); render(); };
    for (const [k, , mn, mx] of AUTO_FIELDS) $("a-" + k).onchange = () => { const v = parseFloat($("a-" + k).value); autoCfg[k] = isNaN(v) ? GOLD_AUTO[k] : Math.min(mx, Math.max(mn, v)); $("a-" + k).value = autoCfg[k]; saveAuto(); };
  });
}

/* ---------- live loop ---------- */
// Every closed minute, replay 1-minute candles for S/L, T/P and pending fills: catches spikes between the 1-second polls
// and everything that happened while the phone slept or the page was closed, at the exact S/L / T/P price.
let syncing = false, botLiveKey = "";
async function syncMinutes() {
  const last = Math.floor(Date.now() / 60e3) * 60 - 60; // start of the last closed minute
  if (acct.lastM1 == null || !(acct.pos.length || acct.orders.length)) acct.lastM1 = last;
  else if (acct.lastM1 < last) {
    const rp = goldReplay(acct, await goldMinutes(getJSON, API, SYM, acct.lastM1), acct.lastM1);
    acct.lastM1 = rp.after;
    if (rp.ev.length) { rp.ev.forEach(log); toast(rp.ev.join(" · ")); chartLines(); }
    save();
  }
  if (bot && bot.lastM1 && botLiveKey !== `${bot.lastRun}:${last}`) {
    const b = structuredClone(bot.acct);
    goldReplay(b, await goldMinutes(getJSON, API, SYM, bot.lastM1), bot.lastM1);
    botLive = b; botLiveKey = `${bot.lastRun}:${last}`;
  }
}
async function poll() {
  if (syncing) return; // never judge S/L at the live price before the minutes before it are replayed
  try {
    syncing = true; await syncMinutes().finally(() => (syncing = false));
    const q = await getJSON(`${API}/ticker/bookTicker?symbol=${SYM}`);
    prevBid = bid; bid = +q.bidPrice; ask = +q.askPrice; lastQuote = Date.now();
    if (botLive) goldStep(botLive, bid, ask);
    const ev = goldStep(acct, bid, ask);
    if (ev.length) { ev.forEach(log); save(); toast(ev.join(" · ")); chartLines(); }
    if (autoCfg.on) runAuto();
    if (ch.last && $("v-chart").classList.contains("on")) { liveBar(bid); chartLines(); if (Date.now() - ch.at > 60e3) loadCandles(false); }
  } catch { $("q-time").textContent = "price feed unavailable, retrying…"; }
  render();
}
async function fetchBot() {
  try { const r = await fetch(BOT_URL + "?t=" + Math.floor(Date.now() / 60e3), { cache: "no-store" }); if (!r.ok) throw new Error(r.status === 404 ? "not run yet" : "HTTP " + r.status); bot = await r.json(); botErr = ""; }
  catch (e) { botErr = e.message; }
  render(); if (view === "bot") chartLines();
}
function botLine() {
  if (!bot) return botErr ? `The 24/7 bot hasn't reported yet (${esc(botErr)}). It runs on GitHub about every 5 minutes.` : "Loading the 24/7 bot…";
  const ago = Math.round((Date.now() - bot.lastRun) / 60e3), miss = bot.signal?.checks.find((c) => !c.pass);
  if (bot.cfg?.pause) return `24/7 bot in war mode: no new orders (open trades keep their S/L and T/P) · last run ${ago <= 0 ? "just now" : ago + " min ago"} · to resume, set "pause": false in bot/gold-bot-config.json on GitHub`;
  return `Runs on GitHub about every 5 min, even with your phone off · last run ${ago <= 0 ? "just now" : ago + " min ago"}${ago > 30 ? " (GitHub can delay runs)" : ""} · ${bot.signal?.ok ? "entered on last run" : miss ? "waiting: " + esc(miss.label) : ""}`;
}
// open positions with live profit, shown over the chart so you don't need the Trade tab
let folded = localStorage.getItem("op.gold.fold") !== "0"; // chart overlay folded to one small pill
function renderChartPos(A) {
  if (!$("v-chart").classList.contains("on")) return;
  const total = A.pos.reduce((s, p) => s + goldProfit(p, bid, ask), 0), sign = total >= 0 ? "+" : "";
  const fold = `<button type="button" id="c-fold" aria-expanded="${!folded}" aria-label="${folded ? "Show" : "Hide"} trades on the chart">${folded ? `▸ ${view === "bot" ? "bot · " : ""}${A.pos.length} open${A.pos.length ? ` <b class="num ${total >= 0 ? "pos" : "neg"}">${sign}${money(total)}</b>` : ""}` : "▾ hide"}</button>`;
  $("c-pos").innerHTML = folded ? fold : fold + (A.pos.length ? `${A.pos.map((p) => { const pl = goldProfit(p, bid, ask);
      return `<button type="button" data-cpos="${p.id}">${p.auto ? icon("bot", 14) + " " : ""}<em class="${p.side === "buy" ? "up" : "down"}">${p.side} ${p.lots.toFixed(2)}</em> <span class="num">${px(p.open)} → ${px(p.side === "buy" ? bid : ask)}</span> <b class="num ${pl >= 0 ? "pos" : "neg"}">${pl >= 0 ? "+" : ""}${money(pl)}</b></button>`; }).join("")}
      ${A.pos.length > 1 ? `<div class="num">Total <b class="${total >= 0 ? "pos" : "neg"}">${total >= 0 ? "+" : ""}${money(total)}</b></div>` : ""}${view === "bot" ? `<div>24/7 bot account</div>` : ""}` : view === "bot" ? `<div>24/7 bot: no open trades</div>` : "");
  document.querySelectorAll("[data-cpos]").forEach((b) => (b.onclick = () => !phoneOnly() && posSheet(+b.dataset.cpos)));
  $("c-fold").onclick = () => { folded = !folded; localStorage.setItem("op.gold.fold", folded ? "1" : "0"); render(); };
}
async function spot() { try { const d = await getJSON("https://api.gold-api.com/price/XAU"); $("q-spot").textContent = `${px(d.price)} USD`; } catch {} }

if (!acct.journal.length) { log(`Demo account opened: ${money(acct.start)} at 1:${acct.lev}`); save(); }
route();
poll(); setInterval(poll, 1000);
spot(); setInterval(spot, 60e3);
fetchBot(); setInterval(fetchBot, 60e3);
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => { view = b.dataset.view; localStorage.setItem("op.gold.view", view); render(); chartLines(); if (view === "bot") fetchBot(); }));
