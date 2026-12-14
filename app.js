const view = document.getElementById("view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clock = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const usd6 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = { format: (v) => (Math.abs(v) >= 1 ? usd2 : usd6).format(v) }; // sub-$1 coins need the extra digits
const big = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2, style: "currency", currency: "USD" });

/* ---------- routing ---------- */
let timer;
function route() {
  clearInterval(timer);
  const page = (location.hash.slice(1) || "markets");
  document.querySelectorAll("nav a").forEach((a) => a.hash === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  ({ markets, speeches, display: settings }[page] || markets)();
}
addEventListener("hashchange", route);

/* ---------- markets: live from CoinGecko's public API ---------- */
let lastOk = 0;
const pct = (v) => { const ch = v == null ? null : +v.toFixed(2); return `<td class="num ${ch > 0 ? "up" : ch < 0 ? "down" : ""}">${ch == null ? "—" : (ch > 0 ? "+" : "") + ch.toFixed(2) + "%"}</td>`; };
function markets() {
  view.innerHTML = `<div class="section-head"><h1>Markets</h1><span class="muted" id="updated"></span></div>
    <div id="mk-state"></div>
    <section class="card"><h2>Stocks &amp; indices</h2><div id="st-table"><p class="muted">Loading quotes…</p></div></section><br>
    <section class="card"><h2>Cryptocurrencies</h2><div id="mk-table"><p class="muted">Loading live prices…</p></div></section>
    <p class="muted">Stocks: Yahoo Finance via yfinance, may be delayed. Crypto: CoinGecko public API. Refreshed every 60 s.</p>`;
  const load = () => { loadMarkets(); loadStocks(); };
  load();
  timer = setInterval(load, 60000);
}
async function loadMarkets() {
  const state = document.getElementById("mk-state");
  try {
    let rows, snap;
    try {
      const r = await fetch("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=20&price_change_percentage=24h");
      if (!r.ok) throw new Error(r.status === 429 ? "rate limited by CoinGecko" : `HTTP ${r.status}`);
      rows = await r.json();
      lastOk = Date.now();
    } catch (e) {
      if (lastOk) throw e;
      // hosts that block outside requests (e.g. a claude.ai artifact) ship a dated snapshot of real prices
      snap = await fetch("data/crypto.json").then((r) => r.ok ? r.json() : Promise.reject(e));
      rows = snap.rows;
    }
    state.innerHTML = snap ? `<div class="state warn">Live prices can't load here. Showing a snapshot from ${new Date(snap.as_of * 1000).toLocaleString()}; run the full app for live prices.</div>` : "";
    document.getElementById("updated").textContent = snap ? "" : "Updated " + new Date().toLocaleTimeString();
    document.getElementById("mk-table").innerHTML = `<table><thead><tr><th>Name</th><th>Price</th><th>24h</th><th class="hide-sm">Market cap</th><th class="hide-sm">Volume 24h</th></tr></thead><tbody>${rows.map((c) => {
      return `<tr><td>${c.image ? `<img src="${esc(c.image)}" alt="">` : ""}${esc(c.name)}<span class="sym">${esc(c.symbol)}</span></td>
        <td class="num">${usd.format(c.current_price)}</td>
        ${pct(c.price_change_percentage_24h)}
        <td class="num hide-sm">${big.format(c.market_cap)}</td><td class="num hide-sm">${big.format(c.total_volume)}</td></tr>`;
    }).join("")}</tbody></table>`;
  } catch (e) {
    if (!document.getElementById("mk-state")) return; // user left the page
    state.innerHTML = lastOk
      ? `<div class="state warn">Showing prices from ${new Date(lastOk).toLocaleTimeString()}: the latest refresh failed (${esc(e.message)}). Retrying in 60 s.</div>`
      : `<div class="state error">Live prices are unavailable right now (${esc(e.message)}). Retrying in 60 s.</div>`;
    if (!lastOk) document.getElementById("mk-table").innerHTML = "";
  }
}

async function loadStocks() {
  const box = document.getElementById("st-table");
  try {
    const r = await fetch("api/stocks").then((r) => r.ok ? r : fetch("data/stocks.json")); // same dated-snapshot fallback
    const d = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
    if (!document.getElementById("st-table")) return;
    const old = Date.now() / 1000 - d.as_of > 1800; // the hosted copy refreshes every 15 min, server.py every minute
    box.innerHTML = `${old ? `<div class="state warn">Stock quotes are out of date: last updated ${new Date(d.as_of * 1000).toLocaleString()}.</div>` : `<p class="muted">Updated ${new Date(d.as_of * 1000).toLocaleTimeString()}</p>`}
      <table><thead><tr><th>Name</th><th>Price</th><th>Change</th></tr></thead><tbody>${d.quotes.map((q) =>
        `<tr><td>${esc(q.name)}<span class="sym">${esc(q.symbol)}</span></td><td class="num">${q.price == null ? "—" : q.symbol.startsWith("^") ? q.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : usd.format(q.price)}</td>${pct(q.change_pct)}</tr>`).join("")}</tbody></table>`;
  } catch (e) {
    if (box) box.innerHTML = `<div class="state error">Stock quotes are unavailable (${esc(e.message)}). They need the app to run through <code>python3 server.py</code>.</div>`;
  }
}

/* ---------- VIP speeches ---------- */
const TOPICS = { crypto: "Cryptocurrency", stocks: "Stocks & companies", economy: "Economy", policy: "Politics & policy", regulation: "Regulation" };
const TIER = { official: 1, news: 0.95, other: 0.85 }; // source reliability weight
const f = { top: "3", speaker: "", topic: "" };
let feed;

async function speeches() {
  view.innerHTML = `<div class="section-head"><h1>VIP Speeches</h1><span class="muted">Key moments from public speeches</span></div><div id="sp"><p class="muted">Loading highlights…</p></div>`;
  try {
    const r = await fetch("data/highlights.json", { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    feed = await r.json();
  } catch (e) {
    document.getElementById("sp").innerHTML = `<div class="state error">Could not load the highlights feed (${esc(e.message)}).</div>`;
    return;
  }
  if (!feed.highlights?.length) {
    document.getElementById("sp").innerHTML = `<div class="state">No speech highlights yet. Run <code>python pipeline/build_highlights.py &lt;video URL&gt; --speaker "Name"</code> to add a speech; see README.md.</div>`;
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

  document.getElementById("sp").innerHTML = `
    ${age > 7 ? `<div class="state warn">This feed was last updated ${Math.floor(age)} days ago.</div><br>` : ""}
    <div class="chips" role="group" aria-label="How many">${chip("top", "3", "Top 3")}${chip("top", "5", "Top 5")}${chip("top", "10", "Top 10")}${chip("top", "all", "All important moments")}</div>
    <div class="chips" role="group" aria-label="Topic">${chip("topic", "", "All topics")}${Object.entries(TOPICS).map(([k, v]) => chip("topic", k, v)).join("")}
      <select id="speaker" aria-label="Speaker"><option value="">All speakers</option>${speakers.map((s) => `<option ${s === f.speaker ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></div>
    <p class="muted">Ranked by AI importance score, weighted by source reliability. Scores and summaries are AI-generated (${esc(feed.model)}); quotes are checked word for word against the video's captions.</p>
    ${list.length ? `<div class="feed">${list.map((h) => card(h, videos[h.video_id])).join("")}</div>` : `<div class="state">No highlights match these filters.</div>`}`;

  document.querySelectorAll(".chip").forEach((b) => b.onclick = () => { f[b.dataset.k] = b.dataset.v; renderFeed(); });
  document.getElementById("speaker").onchange = (e) => { f.speaker = e.target.value; renderFeed(); };
  document.querySelectorAll("[data-play]").forEach((b) => b.onclick = () => play(b));
}

function card(h, v = {}) {
  const at = `https://www.youtube.com/watch?v=${encodeURIComponent(h.video_id)}&t=${h.t}s`;
  const when = v.published ? new Date(v.published).toLocaleString() : v.upload_date ? v.upload_date.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3") : null;
  return `<article class="card hl">
    <div class="media" id="m-${esc(h.id)}"><img src="${esc(v.thumbnail)}" alt="Thumbnail: ${esc(v.title)}" loading="lazy"><span class="at">${clock(h.t)}</span></div>
    <div class="meta"><span class="label">${esc(h.speaker)}</span><span class="score">Importance <b class="num">${h.score}</b><span class="ai" title="AI-generated score">AI</span></span></div>
    <h3>${esc(h.headline)}</h3>
    <div class="meta muted">${when ? `<span>Published ${esc(when)}</span>` : ""}<span>At ${clock(h.t)}</span>${v.duration ? `<span>Length ${clock(v.duration)}</span>` : ""}</div>
    <div class="tags">${h.topics.map((t) => `<span>${esc(TOPICS[t] || t)}</span>`).join("")}${h.assets.map((a) => `<span>${esc(a)}</span>`).join("")}</div>
    <p>${esc(h.summary)} <span class="ai">AI summary</span></p>
    <div class="actions">
      ${v.embeddable ? `<button class="btn primary" data-play="${esc(h.id)}" data-v="${esc(h.video_id)}" data-t="${h.t}">▶ Watch Highlight</button>` : `<a class="btn primary" href="${at}" target="_blank" rel="noopener">▶ Watch Highlight</a>`}
      <a class="btn" href="${esc(v.url || at)}" target="_blank" rel="noopener">Watch Original Video</a>
    </div>
    <details><summary>Expand Summary</summary>
      <p class="label">Direct quote · ${esc(h.speaker)} at <a href="${at}" target="_blank" rel="noopener">${clock(h.t)}</a></p>
      <blockquote>“${esc(h.quote)}”</blockquote>
      <p class="label">AI interpretation, not the speaker's words</p>
      <p>${esc(h.why_it_matters)}</p>
    </details>
    <details><summary>Read Transcript</summary>
      <p class="muted">${esc(v.captions === "uploaded" ? "Captions uploaded with the video" : "Automatic captions; may contain errors")}. Speaker: ${esc(h.speaker)}.</p>
      <ul class="lines">${h.transcript.map((l) => `<li class="${l.t === h.t ? "hit" : ""}"><a href="https://www.youtube.com/watch?v=${encodeURIComponent(h.video_id)}&t=${l.t}s" target="_blank" rel="noopener">${clock(l.t)}</a><span>${esc(l.text)}</span></li>`).join("")}</ul>
      <a href="${esc(v.url || at)}" target="_blank" rel="noopener">Full video and captions at the source (${esc(v.channel || "YouTube")})</a>
    </details>
  </article>`;
}

function play(btn) {
  // Starts only on click, never on page load; privacy-enhanced embed opened at the highlight.
  const box = document.getElementById("m-" + btn.dataset.play);
  box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(btn.dataset.v)}?start=${btn.dataset.t}&autoplay=1&rel=0" title="Speech video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
}

/* ---------- settings: saved in localStorage, applied as CSS variables ---------- */
const FONTS = { Inter: '"Inter", system-ui, sans-serif', Roboto: '"Roboto", system-ui, sans-serif', Arial: "Arial, Helvetica, sans-serif",
  "Open Sans": '"Open Sans", system-ui, sans-serif', "IBM Plex Sans": '"IBM Plex Sans", system-ui, sans-serif', "System default": "system-ui, -apple-system, 'Segoe UI', sans-serif" };
const SIZES = { Small: "14px", Medium: "16px", Large: "18px", "Extra Large": "20px" };
const SCALES = { Smaller: "0.9", Normal: "1", Larger: "1.15", Largest: "1.3" };
const KEY = "omnipulse.display";
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

function settings() {
  const s = saved();
  const opts = (map, cur, def) => Object.entries(map).map(([k, v]) => `<option value='${esc(v)}' ${(cur ?? map[def]) === v ? "selected" : ""}>${esc(k)}</option>`).join("");
  view.innerHTML = `<h1>Settings</h1>
    <section class="card"><h2>Display</h2>
      <form class="form" id="disp">
        <label>Font <select name="--font">${opts(FONTS, s["--font"], "Inter")}</select></label>
        <label>Text size <select name="--base">${opts(SIZES, s["--base"], "Medium")}</select></label>
        <label>Heading size <select name="--head-scale">${opts(SCALES, s["--head-scale"], "Normal")}</select></label>
        <label>Price and number size <select name="--num-scale">${opts(SCALES, s["--num-scale"], "Normal")}</select></label>
        <div><button type="button" class="btn" id="reset">Reset to defaults</button></div>
      </form>
      <div class="preview"><p class="label">Preview (sample formatting, not market data)</p><h2>Heading</h2><p><span class="num">$1,234.56</span> <span class="num up">+1.23%</span> <span class="num down">−1.23%</span></p><p class="muted">Body text and labels appear like this.</p></div>
      <p class="muted">Saved on this device and kept when you reopen the app.</p>
    </section>`;
  const form = document.getElementById("disp");
  form.onchange = () => {
    const next = Object.fromEntries([...form.elements].filter((e) => e.name).map((e) => [e.name, e.value]));
    localStorage.setItem(KEY, JSON.stringify(next));
    Object.entries(next).forEach(([k, v]) => document.documentElement.style.setProperty(k, v));
  };
  document.getElementById("reset").onclick = () => { localStorage.removeItem(KEY); document.documentElement.removeAttribute("style"); settings(); };
}

route();
