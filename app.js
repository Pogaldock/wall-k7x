// Wall (phone): Are.na + Flickr (via Openverse) in one scrolling wall.
// Tap = keep (queued, synced to the private library repo). x = hide for good. Kept/hidden never show again.
const $ = id => document.getElementById(id);
// The page and this script can arrive from different moments (a browser can keep the page a few minutes): if the page is
// older than the script, build the buttons the script needs instead of failing, so every other button keeps working.
(() => {
  const want = [["sur", "surprise"], ["fy", "for you"], ["gif", "GIF"], ["fold", "tags ▾"], ["reelBtn", "reel"], ["libBtn", "lib"], ["gear", "⚙"]];
  let bar = document.querySelector(".tools");
  if (!bar) { bar = document.createElement("div"); bar.className = "tools"; bar.style.cssText = "display:flex;gap:6px;padding-top:6px;overflow-x:auto";
    const row = document.querySelector("header .row"); row.after(bar); }
  for (const [id, label] of want) { let b = $(id); if (!b) { b = document.createElement("button"); b.id = id; b.textContent = label; } if (b.parentElement !== bar) bar.appendChild(b); }
})();
const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
let kept = LS.get("kept", []).map(k => ({ img: k.img }));   // only the image address of everything kept (to avoid repeats); labels never stay on the phone
let queue = LS.get("queue", []);          // kept but not yet synced
let hidden = new Set(LS.get("hidden", []));
let known = new Set(LS.get("known", []));  // image URLs already in the library (from the laptop + earlier syncs)
const keptSet = new Set(kept.map(k => k.img));
const seenNow = new Set();
const toast = t => { const d = $("toast"); d.textContent = t; d.style.display = "block"; clearTimeout(toast.t); toast.t = setTimeout(() => d.style.display = "none", 1500); };
// same picture at a different size = same key (query params, Flickr size suffixes like _b/_m/_o, Are.na resize wrappers)
const key = u => u.replace(/^https?:\/\//, "").replace(/\?.*$/, "").replace(/(staticflickr\.com\/.*?\/\d+_[0-9a-f]+)(_[a-z0-9])?\.(jpe?g|png|gif)$/i, "$1").replace(/^.*?\/(\d+)\/original_/, "arena/$1/original_");

// ---------- your own free keys (stay only on this phone) ----------
// Are.na: a personal key moves you from the guest limit (30 a minute, shared by your whole home connection) to 120 a minute on your account
// A dropped connection (phone switching mast or wifi, the page waking from the background) makes fetch fail outright with no
// answer from the site. Those are almost always gone a second later, so try again quietly (after 1.5 s, then 4 s) before
// showing anything. A real answer from the site (even "too many") is returned as it is, never retried here.
async function netFetch(url, opts, tries = 3) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, opts); }
    catch (e) { if (i >= tries - 1) throw new Error(await whyFailed(url)); if (!navigator.onLine) await new Promise(r => addEventListener("online", r, { once: true }));
      await new Promise(r => setTimeout(r, i ? 4000 : 1500)); }
  }
}
// After the retries: tell apart "the site answered but refused" from "the site can't be reached from this phone".
// A no-cors request needs no permission from the site, so it only fails when the site is truly unreachable.
async function whyFailed(url) {
  if (!navigator.onLine) return "NET:phone offline";
  try { await fetch(new URL(url).origin + "/", { mode: "no-cors", cache: "no-store" }); return "NET:the site answered but refused (usually its rate limit for this connection)"; }
  catch (x) { return "NET:can't be reached from this phone (network, private DNS or an ad-blocker blocking it)"; }
}
// Are.na sits behind Cloudflare, which sometimes refuses the phone's shared 5G address. Then the wall answers from its own
// daily copy of the boards (feed/, built by a free GitHub job, served by GitHub), in the same shape as Are.na's answers.
let arenaOff = 0;   // when Are.na last refused: skip it for 5 minutes and use the copy straight away
const MIR = { idx: null, async index() { if (!this.idx) this.idx = fetch("feed/index.json").then(r => r.json()).catch(() => ({ channels: [] })); return this.idx; } };
const jsonRes = o => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
async function arenaMirror(url) {
  const u = new URL(url), path = u.pathname.replace(/^\/v2\//, ""), per = +(u.searchParams.get("per") || 30), page = +(u.searchParams.get("page") || 1);
  let m = /^channels\/([^/]+)\/contents$/.exec(path);
  if (m) { const r = await fetch("feed/ch/" + m[1] + ".json"); if (!r.ok) return jsonRes({ contents: [] });
    const j = await r.json(); return jsonRes({ contents: j.contents.slice((page - 1) * per, page * per) }); }
  if (/^search/.test(path)) {   // the copy's boards whose name, or the words that found them, match the search
    const q = (u.searchParams.get("q") || "").toLowerCase().split(/\s+/).filter(Boolean), { channels } = await MIR.index();
    const score = c => q.filter(w => (c.title + " " + c.slug + " " + c.terms.join(" ")).toLowerCase().includes(w)).length;
    return jsonRes({ channels: channels.map(c => [score(c), c]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).map(x => x[1]) }); }
  return jsonRes({ channels: [], contents: [] });   // "which boards is this image in": not in the copy
}
const arena = async (url) => {
  if (Date.now() - arenaOff < 300000) return arenaMirror(url);
  const k = LS.get("arenaKey", "");
  try { const r = await netFetch(url, k ? { headers: { Authorization: "Bearer " + k } } : {}, 2);   // one quick retry, then the copy
    if (r.status !== 429 && r.status < 500) return r; }
  catch (e) { if (!/^NET:/.test(e.message)) throw e; }
  arenaOff = Date.now(); viaMirror = true; return arenaMirror(url);
};
let viaMirror = false;
// Openverse: a registered app gets its own allowance instead of the anonymous 200 a day per connection.
// Its access token expires, so the app asks for a fresh one with your app id + secret whenever needed.
async function ovToken(force) {
  const id = LS.get("ovId", ""), sec = LS.get("ovSecret", ""); if (!id || !sec) return "";
  const t = LS.get("ovTok", null);
  if (!force && t && t.exp > Date.now() + 60000) return t.tok;
  try {
    const r = await fetch("https://api.openverse.org/v1/auth_tokens/token/", { method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: sec }) });
    if (!r.ok) return "";
    const j = await r.json(); LS.set("ovTok", { tok: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }); return j.access_token;
  } catch (e) { return ""; }
}
async function ov(url) {
  let tok = await ovToken();
  let r = await netFetch(url, tok ? { headers: { Authorization: "Bearer " + tok } } : {});
  if (r.status === 401 && tok) { tok = await ovToken(true); r = await netFetch(url, tok ? { headers: { Authorization: "Bearer " + tok } } : {}); }
  return r;
}

// ---------- sources ----------
const S = {
  // Are.na: its search no longer returns images to anonymous visitors, only boards. So: find the boards that match,
  // then show their images (hand-curated), one board per page of scrolling. The board's name becomes a label.
  arena: { label: "Are.na", page: {}, boards: {}, async fetch(q, p) {
    if (!this.boards[q]) {
      const r = await arena(`https://api.are.na/v2/search?per=20&q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error("Are.na " + r.status);
      const j = await r.json();
      suggestChannels(j.channels || []);
      this.boards[q] = (j.channels || []).filter(c => c.length >= 6 && !FILLER.test((c.title || "").toLowerCase().trim()))
        .sort((a, b) => b.length - a.length).slice(0, 12);
    }
    const bs = this.boards[q]; if (!bs.length) return [];
    const ch = bs[(p - 1) % bs.length], pg = Math.floor((p - 1) / bs.length) + 1;
    // GIF mode: bigger pages (most blocks aren't GIFs) and keep only animated GIFs, shown animated
    const r = await arena(`https://api.are.na/v2/channels/${ch.slug}/contents?per=${gifOnly ? 100 : 30}&page=${pg}`);
    if (!r.ok) throw new Error("Are.na " + r.status);
    const j = await r.json();
    const title = (ch.title || "").trim();
    const isGif = b => /gif/i.test(b.image.content_type || "") || /\.gif(\?|$)/i.test(b.image.original.url || "");
    return (j.contents || []).filter(b => b.image && (!gifOnly || isGif(b))).map(b => ({ thumb: !isGif(b) ? b.image.display.url : gifOnly ? gifSrc(b) : arenaStill(b.image.original.url), anim: "", img: b.image.original.url,
      page: (b.source && b.source.url) || `https://www.are.na/block/${b.id}`, src: "Are.na", credit: (b.source && b.source.title) || b.title || "",
      arenaId: b.id, title: b.title || "", desc: (b.description || "").slice(0, 300), tags: title ? [title] : [] }));
  }},
  // For you, taste feed: images scored against your own picks by an image model (built on GitHub's machines, stored in your
  // private repo as phone-picks/foryou.json, read with your key). Best first, with some randomness so every visit differs.
  taste: { label: "For you", page: {}, items: null, at: 0, async fetch() {
    if (!this.items) {
      const r = await gh("contents/phone-picks/foryou.json", { headers: { Accept: "application/vnd.github.raw+json" } });
      if (!r.ok) { this.items = []; return []; }
      const j = await r.json(); this.items = (j.items || []).filter(it => !keptSet.has(it.img));
      // keep the order roughly by score but shuffle within neighbourhoods of ~40, so it never repeats the same sequence
      const a = this.items; for (let i = 0; i < a.length; i++) { const k = Math.min(a.length - 1, i + Math.floor(Math.random() * 40)); [a[i], a[k]] = [a[k], a[i]]; }
    }
    const out = this.items.slice(this.at, this.at + 18); this.at += 18;
    return out.map(c => { const gif = /gif/i.test(c.ct || "") || /\.gif(\?|$)/i.test(c.img);
      return { thumb: gif ? arenaStill(c.img) : c.thumb, anim: "", img: c.img, page: c.page, src: "Are.na", credit: c.credit || "", arenaId: c.id,
        title: c.title || "", desc: "", tags: c.boardTitle ? [c.boardTitle] : [], board: c.board }; });
  }},
  // Surprise: a random page of a board from the pool (good boards to start with + boards discovered on the way)
  surprise: { label: "Are.na", page: {}, async fetch(slug) {
    const n = SUR.len[slug], pages = n ? Math.max(1, Math.ceil(n / 30)) : 4, pg = 1 + Math.floor(Math.random() * pages);
    let r = await arena(`https://api.are.na/v2/channels/${slug}/contents?per=30&page=${pg}`);
    if (!r.ok) throw new Error("Are.na " + r.status);
    let j = await r.json();
    if (!(j.contents || []).length && pg > 1) { SUR.len[slug] = 30; j = await (await arena(`https://api.are.na/v2/channels/${slug}/contents?per=30&page=1`)).json(); }
    if (j.length) SUR.len[slug] = j.length;
    const title = (j.title || slug).trim();
    const isGif = b => /gif/i.test(b.image.content_type || "") || /\.gif(\?|$)/i.test(b.image.original.url || "");
    const out = (j.contents || []).filter(b => b.image && (!gifOnly || isGif(b))).map(b => ({ thumb: !isGif(b) ? b.image.display.url : gifOnly ? gifSrc(b) : arenaStill(b.image.original.url), anim: "", img: b.image.original.url,
      page: (b.source && b.source.url) || `https://www.are.na/block/${b.id}`, src: "Are.na", credit: (b.source && b.source.title) || b.title || "",
      arenaId: b.id, title: b.title || "", desc: (b.description || "").slice(0, 300), tags: title ? [title] : [] }));
    for (let i = out.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [out[i], out[k]] = [out[k], out[i]]; }
    for (const it of out) it.board = slug;
    return out.slice(0, 14);
  }},
  flickr: { label: "Flickr", page: {}, async fetch(q, p) {
    const r = await ov(`https://api.openverse.org/v1/images/?source=flickr&page_size=20&page=${p}&` + (q.startsWith("@") ? `creator=${encodeURIComponent(q.slice(1))}` : `q=${encodeURIComponent(q)}`));
    if (r.status === 401) throw new Error("Flickr: asked for too many at once");
    if (r.status === 429) throw new Error(LS.get("ovId", "") ? "Flickr: too many searches, wait a minute" : "Flickr: daily limit for unregistered use reached (register Openverse in ⚙ to lift it)");
    if (!r.ok) throw new Error("Flickr " + r.status);
    const j = await r.json();
    // thumbnails straight from Flickr (small "_n" size) are much faster than the archive's thumbnail server
    const small = u => /staticflickr\.com/.test(u) && !/_o\.\w+$/.test(u) ? u.replace(/(_[a-z])?\.(jpe?g|png|gif)$/i, "_n.$2") : null;
    return (j.results || []).map(x => ({ thumb: small(x.url) || x.thumbnail || x.url, img: x.url, page: x.foreign_landing_url, src: "Flickr", credit: (x.creator || "") + (x.license ? " · CC " + x.license.toUpperCase() : ""),
      ov: x.id, title: x.title || "", tags: (x.tags || []).map(t => t.name).filter(Boolean) }));
  }}
};

// ---------- surprise me (pool and picking; its button is wired further down) ----------
const SUR = { on: false, n: 0, len: {}, used: new Map(), w: LS.get("surW", {}),
  rate(sl, d) { this.w[sl] = Math.max(-.8, Math.min(6, (this.w[sl] || 0) + d)); LS.set("surW", this.w); if (d > 0 && !this.pool.includes(sl)) this.pool.push(sl); },
  pool: ["digicam-pix", "cyberdecks-digicams-tactile-devices-and-dead-gadgets", "my-digicam-archive", "rlm-vhs-collection", "vault-of-vhs-archive-ltr633prqkm",
    "vhs-scans", "motion-yo-dml5knuq", "ernst-haas-wdgw9gqcsle", "on-the-go-2ntnngzbqgs", "frasurbane", "gen-x-soft-club", "cyber-gen-x-corporate",
    "soft-countriana", "vectorheart-eqxlv27j7xo", "neo-gothic", "no-flash-pls", "qrarse-tyx0", "mason-lindroth-72-11", "post-literate-worlds", "photos-jpcxr6y-g58"],
  seeds() {
    this.n++;
    const fresh = this.pool.filter(sl => !(this.n - (this.used.get(sl) || -99) < 5));
    const from = fresh.length >= 3 ? fresh : this.pool, picked = new Set();
    // boards you keep from come up more, boards you hide from less (never zero: everything can still surprise you)
    const wt = sl => Math.max(.2, 1 + (this.w[sl] || 0));
    for (let guard = 0; picked.size < Math.min(3, from.length) && guard < 50; guard++) {
      const tot = from.reduce((a, sl) => a + wt(sl), 0); let r = Math.random() * tot;
      for (const sl of from) { r -= wt(sl); if (r <= 0) { picked.add(sl); break; } }
    }
    for (const sl of picked) this.used.set(sl, this.n);
    if (this.n % 3 === 0) this.discover();
    return [...picked].map(sl => ["surprise", sl]);
  },
  init() { for (const sl of LS.get("surPool", [])) if (!this.pool.includes(sl)) this.pool.push(sl); },
  async discover() {
    const ids = [...document.querySelectorAll(".it[data-arena]")].map(d => d.dataset.arena); if (!ids.length) return;
    const id = ids[Math.floor(Math.random() * ids.length)];
    try { const j = await (await arena(`https://api.are.na/v2/blocks/${id}/channels?per=20`)).json();
      for (const c of j.channels || []) if (c.length >= 40 && c.status !== "private" && !FILLER.test((c.title || "").toLowerCase().trim()) && !this.pool.includes(c.slug)) { this.pool.push(c.slug); this.len[c.slug] = c.length; LS.set("surPool", this.pool.slice(20)); }
    } catch (e) {}
  }
};

// Are.na: the names of all the boards an image is saved on = how other people labelled it
async function boardsFor(id) {
  try { const j = await (await arena(`https://api.are.na/v2/blocks/${id}/channels?per=50`)).json(); return (j.channels || []).map(c => (c.title || "").trim()).filter(Boolean); }
  catch (e) { return []; }
}

// ---------- keywords + suggestions ----------
// Active words: green, tap to switch off. Suggestions: tags photographers put on the Flickr photos you're looking at
// (most common first) and names of Are.na boards that match (yellow). Tap a suggestion to add it; the wall reloads.
let flickrTags = new Map(), arenaBoards = [], keptLabels = new Map();   // keptLabels: labels of images kept this session (not stored)
function setQueries(qs) { $("q").value = qs.join(", "); renderChips(); search(); }
function renderChips() {
  const qs = currentQueries();
  const a = $("active"); a.innerHTML = "";
  for (const w of qs) {
    const b = document.createElement("button"); b.className = "chip on"; b.textContent = w;
    b.onclick = () => setQueries(currentQueries().filter(x => x !== w));
    a.appendChild(b);
  }
  const c = $("chips"); c.innerHTML = "";
  const liked = [...keptLabels.entries()].filter(([t]) => !qs.includes(t)).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([t]) => ({ w: t, kept: true }));
  const likedSet = new Set(liked.map(x => x.w));
  const tags = [...flickrTags.entries()].filter(([t]) => !likedSet.has(t)).filter(([t, n]) => n >= 2 && !qs.includes(t)).sort((x, y) => y[1] - x[1]).slice(0, 24).map(([t]) => ({ w: t }));
  const boards = arenaBoards.filter(t => !qs.includes(t) && !likedSet.has(t)).slice(0, 10).map(w => ({ w, ar: true }));
  const list = [...liked]; for (let i = 0; i < Math.max(tags.length, boards.length); i++) { if (tags[i]) list.push(tags[i]); if (i % 2 === 0 && boards[i / 2]) list.push(boards[i / 2]); }
  for (const s of list) {
    const b = document.createElement("button"); b.className = "chip" + (s.ar ? " ar" : "") + (s.kept ? " liked" : ""); b.textContent = (s.kept ? "★ " : "") + s.w;
    b.onclick = () => setQueries([...currentQueries(), s.w]);
    c.appendChild(b);
  }
  if (list.length > 8) {   // "more" opens the rest
    const m = document.createElement("button"); m.className = "chip more"; m.textContent = c.classList.contains("open") ? "less" : "more ▾";
    m.onclick = () => { c.classList.toggle("open"); renderChips(); };
    c.appendChild(m);
  }
}
const FILLER = /^(art|arts|design|photo|photos|picture|pictures|image|images|inspo|inspiration|inspirations|aesthetic|aesthetics|random|stuff|misc|things|moodboard|mood|references?|refs?|saved|untitled|my channel|channel|collection|favorites?|favourites?|likes?|cool|nice|good|interesting|visual|visuals|color|colour|black and white|bw|b&w|blackandwhite|vsco|instagram|tumblr|pinterest|art and design|graphic|graphics|graphic design|photography|web|internet|new|old|other|general|archive|archives|research|ideas|idea|project|projects|work|portfolio|personal|me|mine|blog|test)$/i;
const junkTag = t => FILLER.test(t) || t.length < 3 || t.length > 28 || /\d/.test(t) && /[a-z]/.test(t) && !/\d0s$/.test(t) || /^\d+$/.test(t) ||
  /^(canon|nikon|sony|fuji|fujifilm|eos|iphone|explore|flickr|photo|photography|image|uploaded|geotagged|april|may|june|july|august|september|october|november|december|january|february|march)$/i.test(t);
// a tag only counts if at least two different photographers used it (drops place names, camera codes, personal tags)
let tagPeople = new Map();
function learnTags(items) {
  for (const it of items) {
    const who = (it.credit || "").split(" · ")[0];
    for (const t of new Set((it.tags || []).map(x => x.toLowerCase().trim()))) {
      if (junkTag(t)) continue;
      if (!tagPeople.has(t)) tagPeople.set(t, new Set());
      tagPeople.get(t).add(who);
      flickrTags.set(t, tagPeople.get(t).size);
    }
  }
  renderChips();
}
// labels of what you keep count most: they describe what you actually liked, not just what you typed
function learnKept(labels) {
  for (const l of labels) { const k = String(l).toLowerCase().trim(); if (!k || junkTag(k) || !/[a-z]{3}/.test(k)) continue; keptLabels.set(k, (keptLabels.get(k) || 0) + 1); }
  renderChips();
}
function suggestChannels(chs) {
  const names = chs.map(c => (c.title || "").toLowerCase().trim()).filter(t => t && t.length >= 3 && t.length < 32 && /[a-z]{3}/.test(t) && !FILLER.test(t));
  arenaBoards = [...new Set([...names, ...arenaBoards])].slice(0, 20);
  renderChips();
}

// ---------- wall ----------
let cols = [], pending = [], loading = false, runId = 0, exhausted = {}, forYou = false, gifOnly = LS.get("gifOnly", false);
const currentQueries = () => $("q").value.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
function resetWall() {
  const w = $("wall"); w.innerHTML = ""; seenNow.clear(); pending = [];
  const n = innerWidth < 500 ? 3 : Math.max(4, Math.floor(innerWidth / 200));   // 3 columns on a phone
  cols = Array.from({ length: n }, () => { const c = document.createElement("div"); c.className = "col"; w.appendChild(c); return c; });
}
const shortest = () => cols.reduce((a, c) => c.offsetHeight < a.offsetHeight ? c : a, cols[0]);
// Are.na serves GIFs only at full size (often 5-10 MB). Its image service makes a small still JPEG of the first frame.
function arenaStill(u) { const m = /cloudfront\.net\/(\d+)\/(original_[^?]+)/.exec(u || ""); if (!m) return u;
  return "https://images.are.na/" + btoa(JSON.stringify({ bucket: "arena_images", key: m[1] + "/" + m[2], edits: { resize: { width: 360, fit: "inside" }, toFormat: "jpeg" } })); }
// The same service also shrinks an animated GIF and keeps it animated: a 400px-wide copy is ~10x lighter to download and decode
function arenaSmallGif(u) { const m = /cloudfront\.net\/(\d+)\/(original_[^?]+)/.exec(u || ""); if (!m) return u;
  return "https://images.are.na/" + btoa(JSON.stringify({ bucket: "arena_images", key: m[1] + "/" + m[2], edits: { resize: { width: 240, fit: "inside", withoutEnlargement: true } } })); }
// GIF wall (18 Dec 2026, back to the method that worked): each GIF is shown straight from Are.na's own file server, the
// original file, like before 17 Dec. Their resize service (images.are.na) makes each new size on demand: 4-25 s the first
// time, often fails (413/504), and a resized GIF is usually NOT smaller (905 KB original -> 980 KB at 400 px). So it is
// only used for the rare huge GIF (over 4 MB), where a 240 px copy is worth the wait.
const gifSrc = b => (b.image.original.file_size || 0) > 4e6 ? arenaSmallGif(b.image.original.url) : b.image.original.url.split("?")[0];
// Reel mode (your library), rebuilt 18 Dec 2026 for speed:
// - a GIF that has a ready-made small looping video (gifv/, made by .github/workflows/gifv.yml) plays as <video>: tiny, instant, smooth
// - any other GIF plays natively as <img>, from a 240px copy (half the weight of 400px), downloaded by the browser itself
//   (parallel, kept in its cache, nothing re-downloaded when you scroll back), started ONE SCREEN AHEAD of where you are,
//   and swapped in only once it has fully arrived (the still frame stays until then: never a blank or half-drawn tile)
// - only tiles on or near the screen animate (max 30), the rest go back to their still frame (phones freeze GIFs when too many play)
const GP = { max: 30, on: new Set(), vis: new Set(), ok: 0, fail: 0, err: "", vid: 0 };
const BUILD = "1797579000";
let GIFV = {}; fetch("gifv/index.json", { cache: "no-store" }).then(r => r.ok ? r.json() : {}).then(j => { GIFV = j || {}; }).catch(() => {});
const arenaIdOf = u => (/cloudfront\.net\/(\d+)\//.exec(u || "") || [])[1];
setInterval(() => { let el = document.getElementById("gifdbg"); if (!el) { el = document.createElement("div"); el.id = "gifdbg"; document.body.append(el); }
  el.textContent = `b${BUILD.slice(-4)} · ${GP.on.size}/${GP.vis.size} on · ${GP.vid} video · ${GP.ok}✓ ${GP.fail}✗ · ${Object.keys(GIFV).length} ready${GP.err ? " · " + GP.err : ""}`; }, 1000);
const loaded = new Map();   // anim url -> Promise<bool> (fully downloaded and decodable)
function preload(u) { if (!loaded.has(u)) loaded.set(u, new Promise(res => { const im = new Image(); im.referrerPolicy = "no-referrer"; im.decoding = "async";
  im.onload = () => { GP.ok++; res(true); }; im.onerror = () => { GP.fail++; GP.err = "a GIF failed"; loaded.delete(u); res(false); }; im.src = u; })); return loaded.get(u); }
function gifStart(d) {
  const id = arenaIdOf(d._orig || d._anim);
  if (id && GIFV[id]) {   // ready-made video
    if (!d._vid) { const v = document.createElement("video"); v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.preload = "auto"; v.className = "gifcv"; v.src = "gifv/" + GIFV[id]; d._vid = v; }
    if (!d._vid.isConnected) d.append(d._vid); d._vid.play().catch(() => {}); GP.vid++; return;
  }
  const want = d._anim; preload(want).then(ok => { if (ok && GP.on.has(d) && d._im.src !== want) d._im.src = want; });
}
function gifStop(d) { if (d._vid) { d._vid.pause(); d._vid.remove(); GP.vid = Math.max(0, GP.vid - 1); } if (d._im.src !== d._still) d._im.src = d._still; }
function gpUpdate() {
  for (const d of [...GP.vis]) if (!d.isConnected) GP.vis.delete(d);
  for (const d of [...GP.on]) if (!GP.vis.has(d)) { gifStop(d); GP.on.delete(d); }
  for (const d of GP.vis) { if (GP.on.size >= GP.max) break; if (!GP.on.has(d)) { GP.on.add(d); gifStart(d); } }
}
const gifIO = new IntersectionObserver(es => { for (const e of es) e.isIntersecting ? GP.vis.add(e.target) : GP.vis.delete(e.target); gpUpdate(); }, { rootMargin: "100% 0px 100% 0px", threshold: 0.01 });
function card(it) {
  const d = document.createElement("div"); d.className = "it"; if (it.arenaId) d.dataset.arena = it.arenaId;
  const im = new Image(); im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.src = it.thumb;
  im.onerror = () => { if (im.src !== it.img) im.src = it.img; else d.remove(); };
  const x = document.createElement("button"); x.className = "x"; x.textContent = "×";
  x.onclick = e => { e.stopPropagation(); if (forYou) fy.less(it); if (it.board) SUR.rate(it.board, -.5); hidden.add(key(it.img)); LS.set("hidden", [...hidden]); d.remove(); };
  const s = document.createElement("div"); s.className = "s"; s.textContent = it.src + (it.credit ? " · " + it.credit : "");
  d.append(im, x, s);
  if (it.anim) { d._still = it.thumb; d._anim = it.anim; d._orig = it.img; d._im = im; gifIO.observe(d); }
  d.onclick = () => {
    if (d.classList.contains("kept")) {                      // second tap: un-keep (only if not synced yet)
      const i = queue.findIndex(k => k.img === it.img);
      if (i >= 0) { queue.splice(i, 1); kept = kept.filter(k => k.img !== it.img); keptSet.delete(it.img); save(); d.classList.remove("kept"); toast("removed"); }
      else toast("already in the library");
      return;
    }
    const rec = { img: it.img, thumb: it.thumb, ov: it.ov || "", page: it.page, src: it.src, credit: it.credit, title: it.title || "", desc: it.desc || "",
      tags: [...(it.tags || [])], q: currentQueries().join(", "), t: new Date().toISOString() };
    learnKept(it.tags || []); if (forYou) fy.more(it); if (it.board) SUR.rate(it.board, 1);
    if (it.arenaId) boardsFor(it.arenaId).then(bs => { rec.tags = [...new Set([...rec.tags, ...bs])]; save(); learnKept(bs); });
    kept.push({ img: rec.img }); queue.push(rec); keptSet.add(it.img); save(); d.classList.add("kept");
    if (queue.length >= 20) sync(true);
  };
  return d;
}
function save() { LS.set("kept", kept); LS.set("queue", queue); $("kept").textContent = `${kept.length} kept · ${queue.length} to sync`; }
function add(items) {
  for (const it of items) {
    const k = key(it.img);
    // the same page saved many times on Are.na = same picture: allow one image per source page
    const pk = it.page && !/are\.na\/block\//.test(it.page) ? "page:" + it.page.replace(/[?#].*$/, "").replace(/\/$/, "") : null;
    if (seenNow.has(k) || (pk && seenNow.has(pk)) || hidden.has(k) || known.has(k) || keptSet.has(it.img)) continue;   // no duplicates, ever
    seenNow.add(k); if (pk) seenNow.add(pk); pending.push(it);
  }
}
// sources take turns so the wall stays mixed; items only ever append under the shortest column
function drain() {
  if (!pending.length) return;
  for (let i = 0; i < 4 && pending.length; i++) shortest().appendChild(card(pending.shift()));
}
setInterval(drain, 90);

async function loadMore() {
  if (loading) { loadMore.pend = true; return; } loading = true;
  try { await loadMoreInner(); } catch (e) { $("status").textContent = "loading failed: " + e.message; }
  finally { loading = false; if (loadMore.pend) { loadMore.pend = false; setTimeout(loadMore, 0); } }
}
async function loadMoreInner() {
  const my = runId, qs = (forYou || SUR.on) ? [] : currentQueries(); let errs = [];
  const batches = [];
  const plan = (SUR.on ? SUR.seeds() : forYou ? await fy.seeds() : qs.flatMap(q => Object.keys(S).filter(k => k !== "surprise" && k !== "taste").map(k => [k, q]))).filter(([k]) => !gifOnly || k === "arena" || k === "surprise");
  if (my !== runId || ((forYou || SUR.on) && !plan.length)) { loading = false; return; }
  for (const [k, q] of plan) { const s = S[k];
    const id = k + "|" + q; if (exhausted[id]) continue;
    const p = (s.page[q] || 0) + 1; s.page[q] = p;
    batches.push(s.fetch(q, p).then(items => { if (!items.length) exhausted[id] = true; return items; })
      .catch(e => { errs.push(s.label + (e.message.startsWith("NET:") ? " " + e.message.slice(4) + ", showing the rest" : /fetch/i.test(e.message) ? " couldn't be reached, showing the rest" : ": " + e.message)); return []; }));
  }
  const res = await Promise.all(batches);
  if (my !== runId) { loading = false; return; }
  // interleave: one from each batch in turn
  const mixed = []; let any = true;
  for (let i = 0; any; i++) { any = false; for (const b of res) if (b[i]) { mixed.push(b[i]); any = true; } }
  learnTags(mixed.filter(x => x.src === "Flickr"));
  add(mixed);
  $("status").textContent = `${seenNow.size} images` + (viaMirror ? " · Are.na refused this connection: showing the wall's own copy of its boards" : "") + (errs.length ? " · " + [...new Set(errs)].join(" · ") : "");
  $("more").textContent = batches.length || forYou || SUR.on ? "scroll for more" : "that's everything for these words";
  loading = false;
  // a site said "too busy": undo the page count for the failed sources and try again in a minute, without hammering it
  if (errs.length) {
    for (const [k, q] of plan) { const s = S[k]; if (errs.some(e => e.startsWith(s.label)) && s.page[q] > 0) s.page[q]--; }
    clearTimeout(loadMore.retry);
    const net = errs.some(e => /reached|refused|offline/.test(e)), again = () => { clearTimeout(loadMore.retry); if (my === runId) loadMore(); };
    loadMore.retry = setTimeout(again, net ? 10000 : 60000);
    if (net) { addEventListener("online", again, { once: true }); document.addEventListener("visibilitychange", () => { if (!document.hidden) again(); }, { once: true }); }
    $("status").textContent += net ? " · trying again in 10 s" : " · trying again in a minute";
  }
}
function search() {
  const qs = currentQueries(); if (!qs.length) return;
  setForYou(false); if (SUR.on) setSurprise(false);
  runId++; exhausted = {}; for (const s of Object.values(S)) { s.page = {}; if (s.boards) s.boards = {}; } flickrTags = new Map(); tagPeople = new Map(); arenaBoards = [];
  LS.set("lastQ", $("q").value);
  resetWall(); loadMore();
  $("q").blur();
}
// infinite scroll: fetch the next page of every keyword when you get near the bottom
addEventListener("scroll", () => { if (innerHeight + scrollY > document.body.offsetHeight - 1800 && pending.length < 10) loadMore(); }, { passive: true });

// ---------- library sync (private GitHub repo) ----------
const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${LS.get("repo", "Pogaldock/clip-fetch")}/${path}`,
  { ...opt, headers: { Authorization: "Bearer " + LS.get("tok", ""), Accept: "application/vnd.github+json", ...(opt.headers || {}) } });
const b64 = s => btoa(unescape(encodeURIComponent(s)));
async function sync(quiet) {
  if (!queue.length) { if (!quiet) toast("nothing to sync"); return; }
  if (!LS.get("tok", "")) { if (!quiet) { $("set").classList.add("on"); $("setmsg").textContent = "add your GitHub key first"; } return; }
  const batch = queue.slice();
  const name = `phone-picks/inbox/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  try {
    const r = await gh(`contents/${name}`, { method: "PUT", body: JSON.stringify({ message: `phone picks: ${batch.length}`, content: b64(JSON.stringify(batch, null, 1)) }) });
    if (!r.ok) throw new Error("GitHub " + r.status);
    queue = queue.slice(batch.length); for (const b of batch) known.add(key(b.img)); LS.set("known", [...known]); save();
    toast(`synced ${batch.length}`); $("setmsg").textContent = `synced ${batch.length} to the library`;
  } catch (e) { if (!quiet) toast("sync failed: " + e.message); $("setmsg").textContent = "sync failed: " + e.message; }
}
// pull the list of images the library already has (laptop picks + all syncs), so they never show up again
async function pullKnown() {
  if (!LS.get("tok", "")) return;
  try {
    const r = await gh("contents/phone-picks/known.json", { headers: { Accept: "application/vnd.github.raw+json" } });
    if (!r.ok) return;
    const raw = await r.json(); const list = Array.isArray(raw) ? raw : (raw.value || []); for (const u of list) known.add(key(u)); LS.set("known", [...known]);
  } catch (e) {}
}

// ---------- ui ----------
$("go").onclick = () => { renderChips(); search(); };
$("q").onkeydown = e => { if (e.key === "Enter") { renderChips(); search(); } };

// fold the keyword chips away so the images get the screen; the choice is remembered
function setFold(f) { document.querySelector("header").classList.toggle("folded", f); $("fold").textContent = f ? "tags ▸" : "tags ▾"; LS.set("folded", f); }
$("fold").onclick = () => setFold(!document.querySelector("header").classList.contains("folded"));
setFold(LS.get("folded", false));
$("gear").onclick = () => { $("akey").value = LS.get("arenaKey", ""); ovShow(); $("tok").value = LS.get("tok", ""); $("repo").value = LS.get("repo", "Pogaldock/clip-fetch"); $("nhid").textContent = hidden.size; $("set").classList.add("on"); };
$("close").onclick = () => $("set").classList.remove("on");
$("save").onclick = () => { LS.set("arenaKey", $("akey").value.trim()); LS.set("tok", $("tok").value.trim()); LS.set("repo", $("repo").value.trim()); $("setmsg").textContent = "saved"; pullKnown(); };
$("sync").onclick = () => sync(false);
$("unhide").onclick = () => { hidden.clear(); LS.set("hidden", []); $("nhid").textContent = 0; };
addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") sync(true); });   // sync when you leave the app
save(); pullKnown();
$("q").value = LS.get("lastQ", "");
renderChips(); if ($("q").value) search();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- Openverse sign-up from the phone ----------
function ovShow() { $("ovstate").textContent = LS.get("ovId", "") ? "Registered on this phone. If you haven't yet, click the link in Openverse's email." : "Not registered yet."; }
$("ovreg").onclick = async () => {
  const email = $("ovmail").value.trim(); if (!/.+@.+\..+/.test(email)) { $("ovstate").textContent = "Type your email first."; return; }
  if (LS.get("ovId", "") && !confirm("Already registered. Register a new one?")) return;
  $("ovstate").textContent = "registering...";
  try {
    const r = await fetch("https://api.openverse.org/v1/auth_tokens/register/", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "image-wall-" + Math.random().toString(36).slice(2, 8), description: "Personal image picker for browsing openly licensed images", email }) });
    const j = await r.json();
    if (!r.ok || !j.client_id) { $("ovstate").textContent = "Openverse said no: " + JSON.stringify(j).slice(0, 160); return; }
    LS.set("ovId", j.client_id); LS.set("ovSecret", j.client_secret); LS.set("ovTok", null);
    $("ovstate").textContent = "Done. Now open the email from Openverse and click the link inside. Until then the old limit still applies.";
  } catch (e) { $("ovstate").textContent = "Couldn't reach Openverse: " + e.message; }
};
$("ovcheck").onclick = async () => {
  const tok = await ovToken(true); if (!tok) { $("ovstate").textContent = "No working key yet."; return; }
  try { const j = await (await fetch("https://api.openverse.org/v1/rate_limit/", { headers: { Authorization: "Bearer " + tok } })).json();
    $("ovstate").textContent = "Key works. Level: " + (j.rate_limit_model || "?") + " · used today: " + (j.requests_today ?? "?") + (j.verified === false ? " · email not confirmed yet" : ""); }
  catch (e) { $("ovstate").textContent = "Check failed: " + e.message; }
};

// ---------- surprise me ----------
// Boards found by searching Are.na for photography/video looks (biggest, on-topic ones), then the feed wanders:
// every few scrolls it takes an image on screen and adds the other boards it is saved on.

SUR.init();
function setSurprise(on) { SUR.on = on; $("sur").classList.toggle("on", on); if (on) { setForYou(false); $("q").value = ""; $("q").placeholder = "surprise me: scroll"; renderChips(); } }
$("sur").onclick = () => {
  if (SUR.on) return;
  setSurprise(true); runId++; exhausted = {}; for (const s of Object.values(S)) { s.page = {}; if (s.boards) s.boards = {}; }
  resetWall(); loadMore(); loadMore.again = setTimeout(() => loadMore(), 2500);
};

// ---------- for you ----------
// A feed built from everything you've kept: the labels in your library index (Flickr tags, Are.na board names,
// your search words, photographers) are read into memory only, never saved on the phone or shown.
// Each scroll picks a few labels at random, weighted by how often they appear in your picks, plus some rarely used ones
// so it keeps surprising you. Keeping an image pushes its labels up, × pushes them down (this session only).
const fy = {
  w: null, used: new Map(), n: 0,
  async load() {
    if (this.w) return this.w;
    const STOP = /^(person|people|man|woman|men|women|girl|boy|face|selfie|me|friends?|family|day|night|today|trip|travel|holiday|vacation|canon|nikon|sony|iphone|flickr|explore|explored|bestof\w*)$/;
    const w = new Map(), bump = (k, kind, v) => {
      // tidy: strip decoration (✱, quotes, mojibake), drop beat names from the laptop picker ("hook: ...") and long phrases
      k = String(k || "").toLowerCase().replace(/[^\p{L}\p{N}@ '&.-]+/gu, " ").replace(/\s+/g, " ").trim();
      if (!k || (kind !== "fl@" && (junkTag(k) || STOP.test(k) || !/[a-z]{3}/.test(k) || /:/.test(String(arguments[0])) || k.split(" ").length > 4))) return;
      const id = kind + "|" + k; w.set(id, (w.get(id) || 0) + v); };
    const addEntry = (e, recent) => {
      const v = recent ? 1.5 : 1;
      for (const t of e.tags || []) bump(t, e.src === "Are.na" ? "ar" : "fl", v);
      for (const q of String(e.keywords || e.q || "").split(",")) bump(q, "both", 0.5 * v);
      if (e.src === "Flickr" && e.credit) bump(String(e.credit).split(/\s*(?:·|Â·|â\S*)\s*(?:cc|$)/i)[0], "fl@", 0.7 * v);
    };
    if (LS.get("tok", "")) {
      try {
        const r = await gh("contents/phone-picks/library.jsonl", { headers: { Accept: "application/vnd.github.raw+json" } });
        if (r.ok) { const lines = (await r.text()).split("\n").filter(Boolean); lines.forEach((l, i) => { try { addEntry(JSON.parse(l), i > lines.length - 150); } catch (e) {} }); }
      } catch (e) {}
    }
    for (const e of queue) addEntry(e, true);
    this.w = w; return w;
  },
  labelsOf(it) { const out = (it.tags || []).map(t => (it.src === "Are.na" ? "ar|" : "fl|") + String(t).toLowerCase().trim());
    if (it.src === "Flickr" && it.credit) out.push("fl@|" + String(it.credit).split(/\s*(?:·|Â·|â\S*)\s*(?:cc|$)/i)[0].toLowerCase().trim()); return out; },
  more(it) { if (!this.w) return; for (const id of this.labelsOf(it)) this.w.set(id, (this.w.get(id) || 0) + 2); },
  less(it) { if (!this.w) return; for (const id of this.labelsOf(it)) if (this.w.has(id)) this.w.set(id, this.w.get(id) * 0.5); },
  pick(entries) {
    const tot = entries.reduce((a, [, v]) => a + v, 0); let r = Math.random() * tot;
    for (const e of entries) { r -= e[1]; if (r <= 0) return e[0]; } return entries[entries.length - 1][0];
  },
  async seeds() {
    const w = await this.load(); this.n++;
    const taste = S.taste.items === null || S.taste.at < S.taste.items.length ? [["taste", "feed"]] : [];   // the taste feed comes first while it lasts
    if (!w.size) { $("status").textContent = "for you needs your GitHub key in ⚙ (to read your library)"; return taste; }
    // labels used in the last few scrolls rest for a bit, so the feed moves on
    const fresh = [...w].filter(([id]) => !(this.n - (this.used.get(id) || -99) < 4));
    const pool = fresh.length >= 6 ? fresh : [...w];
    const top = pool.map(([id, v]) => [id, Math.pow(v, 0.8)]);
    const tail = pool.filter(([, v]) => v <= 1.5).map(([id]) => [id, 1]);
    const picked = new Set();
    for (let i = 0; i < 4 && picked.size < pool.length; i++) picked.add(i === 3 && tail.length ? this.pick(tail) : this.pick(top));
    const plan = [];
    for (const id of picked) {
      this.used.set(id, this.n);
      const [kind, word] = [id.slice(0, id.indexOf("|")), id.slice(id.indexOf("|") + 1)];
      if (kind === "ar") plan.push(["arena", word]);
      else if (kind === "fl") plan.push(["flickr", word]);
      else if (kind === "fl@") plan.push(["flickr", "@" + word]);
      else plan.push(["arena", word], ["flickr", word]);
    }
    return [...taste, ...plan.slice(0, taste.length ? 2 : plan.length)];   // with the taste feed: a little live searching on the side
  }
};
function setForYou(on) {
  forYou = on; $("fy").classList.toggle("on", on);
  if (on) { $("q").value = ""; $("q").placeholder = "for you"; renderChips(); }
  else $("q").placeholder = "keywords, comma separated";
}
$("fy").onclick = () => {
  if (forYou) return;
  if (SUR.on) setSurprise(false); setForYou(true); runId++; exhausted = {}; for (const s of Object.values(S)) { s.page = {}; if (s.boards) s.boards = {}; }
  resetWall(); loadMore(); loadMore.again = setTimeout(() => loadMore(), 2500);
};

// GIF button: only animated GIFs (Are.na boards; Flickr has none), shown moving
$("gif").classList.toggle("on", gifOnly);
$("gif").onclick = () => { gifOnly = !gifOnly; LS.set("gifOnly", gifOnly); $("gif").classList.toggle("on", gifOnly);
  for (const k in S) { S[k].page = {}; } exhausted = {}; $("go").click(); };


// ---------- REEL MODE: one list of every search term in the reel, your library on the right ----------
// Beats and their terms come from the reel pipeline (pipeline/picker/beats.json in the private repo); your library is phone-picks/library.jsonl.
// Each theme of the script is a box on the left with its keywords. Tap a box to see what matches it; tap a keyword to narrow.
// Tap an image = it goes in the selected box. Hold an image and drag it = drop it in any box. Tap a picked image again to take it out.
// "wall" on a keyword searches the main wall for it, for things your library doesn't have yet. GIFs play while on screen.
// Picks save to reels/<project>/picks.json in the repo: {"themes":{"<theme>":[{"file","term"}]}}.
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
const R = { beats: null, lib: [], picks: { themes: {} }, sha: null, term: "*", theme: null, project: "" };
async function ghRaw(path) { const r = await gh("contents/" + path, { headers: { Accept: "application/vnd.github.raw+json" } }); if (!r.ok) throw new Error(path + " " + r.status); return r.text(); }
const isGif = e => /\.gif(\?|$)/i.test(e.img || "") || /\.gif$/i.test(e.file || "");
async function openReel() {
  if (!LS.get("tok", "")) { $("set").classList.add("on"); $("setmsg").textContent = "add your GitHub key first (reel mode reads your library)"; return; }
  $("reel").classList.add("on"); $("rinfo").textContent = "loading your library…";
  try {
    const b = JSON.parse(await ghRaw("pipeline/picker/beats.json")); R.beats = b.beats || []; R.project = b.project || "reel"; $("rname").textContent = R.project;
    R.lib = (await ghRaw("phone-picks/library.jsonl")).split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(e => e && e.img);
    R.lib.forEach(e => e._t = " " + [e.keywords, (e.tags || []).join(" "), e.title, e.desc, e.folder].join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ");
    try { const r = await gh(`contents/reels/${R.project}/picks.json`); if (r.ok) { const j = await r.json(); R.sha = j.sha; R.picks = JSON.parse(decodeURIComponent(escape(atob(j.content.replace(/\n/g, ""))))); } } catch (e) {}
    const local = LS.get("reelThemes:" + R.project, null); if (local) R.picks.themes = local;
    R.picks.themes = R.picks.themes || {};
    if (R.picks.pool && R.picks.pool.length) { (R.picks.themes["unsorted"] = R.picks.themes["unsorted"] || []).push(...R.picks.pool); delete R.picks.pool; }
    if (!R.theme && R.beats[0]) R.theme = R.beats[0].beat;
    R.term = "all";
    R.lib.sort((a, c) => String(c.added || "").localeCompare(String(a.added || "")));   // newest first, GIFs and images together
    renderReel();
  } catch (e) { $("rinfo").textContent = "couldn't load: " + e.message; }
}
const norm = s => " " + String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
function matches(term, e) {   // the whole phrase, or every word of it (a word also matches its plural)
  const t = norm(term); if (e._t.includes(t)) return true;
  const ws = t.trim().split(" ").filter(w => w.length > 2); return ws.length > 0 && ws.every(w => e._t.includes(" " + w + " ") || e._t.includes(" " + w + "s "));
}
const allTerms = () => [...new Set((R.beats || []).flatMap(b => b.queries || []))];
const allPicks = () => Object.values(R.picks.themes).flat();
const whereIs = f => Object.keys(R.picks.themes).find(k => R.picks.themes[k].some(p => p.file === f));
function libFor(term) {
  if (term === "*") return R.lib.filter(e => allTerms().some(t => matches(t, e)));
  if (term === "gifs") return R.lib.filter(isGif);
  if (term === "all") return R.lib.slice();
  if (term === "theme") { const b = (R.beats || []).find(x => x.beat === R.theme); const f = new Set((R.picks.themes[R.theme] || []).map(p => p.file));
    return R.lib.filter(e => f.has(e.file) || (b && (b.queries || []).some(q => matches(q, e)))); }
  return R.lib.filter(e => matches(term, e));
}
const byFile = () => { const m = {}; R.lib.forEach(e => m[e.file] = e); return m; };
function renderTerms() {
  const F = byFile(), names = [...(R.beats || []).map(b => b.beat), ...(R.picks.themes.unsorted ? ["unsorted"] : [])];
  let h = ["all:whole library (newest first)", "*:suggested for the themes"].map(x => { const [k, l] = x.split(":");
    return `<div class="t${R.term === k ? " on" : ""}" data-t="${k}"><span>${l}</span><em>${libFor(k).length}</em></div>`; }).join("");
  for (const name of names) {
    const b = (R.beats || []).find(x => x.beat === name) || { beat: name, queries: [] }, got = R.picks.themes[name] || [];
    h += `<div class="box${R.theme === name ? " on" : ""}" data-b="${esc(name)}"><h4>${esc(name)} <i>${got.length || ""}</i>${b.queries && b.queries.length ? `<span class="sug">suggested</span>` : ""}</h4>`
      + `<div class="kw">${(b.queries || []).map(q => { const n = libFor(q).length; return `<u class="${n ? "" : "zero"}${R.term === q ? " on" : ""}" data-t="${esc(q)}">${esc(q)}<em>${n}</em><b data-w="${esc(q)}">wall</b></u>`; }).join("")}</div>`
      + `<div class="mini">${got.slice(-8).map(p => F[p.file] ? `<img src="${esc(stillOf(F[p.file]))}" referrerpolicy="no-referrer" loading="lazy">` : "").join("")}</div></div>`;
  }
  $("rterms").innerHTML = h;
  const ri = $("rinfo"); if (ri && R.theme) ri.textContent = ri.textContent.replace(/tap = into “[^”]*”/, `tap = into “${R.theme.slice(0, 24)}”`);
  $("rterms").querySelectorAll(".t").forEach(x => x.onclick = () => { R.term = x.dataset.t; renderReel(); $("rgrid").scrollTop = 0; });
  $("rterms").querySelectorAll(".box").forEach(x => x.onclick = ev => {
    const w = ev.target.closest("[data-w]"); if (w) { ev.stopPropagation(); $("reel").classList.remove("on"); $("q").value = w.dataset.w; renderChips(); search(); return; }
    const kw = ev.target.closest("u"), sug = ev.target.closest(".sug"); R.theme = x.dataset.b;
    if (kw || sug) { R.term = kw ? kw.dataset.t : "theme"; renderReel(); $("rgrid").scrollTop = 0; } else renderTerms(); });
}
// GIFs: a small animated copy while the tile is on screen, the still frame otherwise
const gifSmall = u => { const m = /cloudfront\.net\/(\d+)\/(original_[^?]+)/.exec(u || ""); if (!m) return u;
  return "https://images.are.na/" + btoa(JSON.stringify({ bucket: "arena_images", key: m[1] + "/" + m[2], edits: { resize: { width: 240, fit: "inside", withoutEnlargement: true } } })); };
const stillOf = e => /cloudfront\.net/.test(e.img) ? arenaStill(e.img) : e.img;
function putIn(theme, e, term) {   // move an image into a theme (or take it out if it's already there)
  const was = whereIs(e.file); if (was) R.picks.themes[was] = R.picks.themes[was].filter(p => p.file !== e.file);
  if (was !== theme) (R.picks.themes[theme] = R.picks.themes[theme] || []).push({ file: e.file, term: term || "" });
  for (const k of Object.keys(R.picks.themes)) if (!R.picks.themes[k].length) delete R.picks.themes[k];
  LS.set("reelThemes:" + R.project, R.picks.themes); savePicksSoon(); renderTerms();
  $("rgrid").querySelectorAll("div").forEach(d => d._e && d.classList.toggle("on", !!whereIs(d._e.file)));
  const ri = $("rinfo"); ri.textContent = ri.textContent.replace(/^\d+ placed/, allPicks().length + " placed");
  const n = (R.picks.themes[theme] || []).length; toast(was === theme ? "taken out" : `→ ${theme.slice(0, 30)} (${n})`);
}
// hold-and-drag on touch and mouse: hold 250 ms without moving, then a ghost follows the finger; drop on a box
let drag = null;
function startDrag(d, e, x, y) { const g = document.createElement("img"); g.src = d.querySelector("img").src; g.className = "ghost"; document.body.append(g);
  drag = { e, g }; moveDrag(x, y); navigator.vibrate && navigator.vibrate(15); }
function moveDrag(x, y) { if (!drag) return;
  const T = $("rterms"), r = T.getBoundingClientRect(); if (x < r.right) { if (y < r.top + 50) T.scrollTop -= 14; else if (y > r.bottom - 50) T.scrollTop += 14; }   // reach boxes off screen
  drag.g.style.left = x - 40 + "px"; drag.g.style.top = y - 40 + "px";
  const box = document.elementFromPoint(x, y)?.closest?.(".box"); $("rterms").querySelectorAll(".box").forEach(b => b.classList.toggle("over", b === box)); drag.box = box; }
function endDrag() { if (!drag) return; const { e, g, box } = drag; g.remove(); drag = null; $("rterms").querySelectorAll(".box.over").forEach(b => b.classList.remove("over"));
  if (box) putIn(box.dataset.b, e, ""); }
document.addEventListener("pointermove", ev => { if (drag) { ev.preventDefault(); moveDrag(ev.clientX, ev.clientY); } }, { passive: false });
document.addEventListener("touchmove", ev => { if (drag) ev.preventDefault(); }, { passive: false });
document.addEventListener("pointerup", () => { if (drag) setTimeout(endDrag, 0); });
function renderReel() {
  renderTerms();
  const q = $("rq").value.trim();
  const list = q ? R.lib.filter(e => matches(q, e)) : libFor(R.term);
  const term = q || (["*", "gifs", "all", "theme"].includes(R.term) ? "" : R.term);
  const label = q ? `“${q}”` : R.term === "theme" ? `theme “${R.theme}”` : R.term === "gifs" ? "all your GIFs" : R.term === "all" ? "your whole library" : R.term === "*" ? "suggestions for all themes" : `“${R.term}”`;
  $("rinfo").textContent = `${allPicks().length} placed · showing ${list.length} for ${label} · tap = into “${(R.theme || "").slice(0, 24)}”, hold & drag = any box`;
  const g = $("rgrid"); g.innerHTML = ""; GP.vis.forEach(d => { if (!document.body.contains(d)) gifIO.unobserve(d); });
  if (!list.length) { g.innerHTML = `<div class="sep">nothing in your library for this yet: tap “wall” next to the keyword to find some</div>`; return; }
  for (const e of list.slice(0, 2500)) {
    const d = document.createElement("div"); d._e = e; if (whereIs(e.file)) d.classList.add("on"); if (isGif(e)) d.classList.add("gif");
    const im = new Image(); im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.draggable = false; im.src = stillOf(e);
    if (isGif(e)) { d._im = im; d._still = stillOf(e); d._anim = gifSmall(e.img); d._orig = e.img; }
    im.onerror = () => { if (im.src !== e.img) im.src = e.img; else d.remove(); }; d.append(im);
    let hold = null, sx = 0, sy = 0, dragged = false;
    d.onpointerdown = ev => { sx = ev.clientX; sy = ev.clientY; dragged = false; hold = setTimeout(() => { dragged = true; startDrag(d, e, sx, sy); }, 250); };
    d.onpointermove = ev => { if (hold && !drag && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) { clearTimeout(hold); hold = null; } };
    d.onpointerup = d.onpointercancel = () => { clearTimeout(hold); hold = null; };
    d.oncontextmenu = ev => ev.preventDefault();
    d.onclick = () => { if (dragged) return; if (!R.theme) { toast("tap a theme box first"); return; } putIn(whereIs(e.file) || R.theme, e, term); };
    g.appendChild(d); if (isGif(e)) gifIO.observe(d);
  }
  gpUpdate();
}
let pickTimer; function savePicksSoon() { clearTimeout(pickTimer); pickTimer = setTimeout(savePicks, 1500); }
async function savePicks() {
  const body = { message: `reel picks: ${R.project}`, content: b64(JSON.stringify(R.picks, null, 1)) }; if (R.sha) body.sha = R.sha;
  try { const r = await gh(`contents/reels/${R.project}/picks.json`, { method: "PUT", body: JSON.stringify(body) }); if (r.ok) { R.sha = (await r.json()).content.sha; toast("picks saved"); }
    else if (r.status === 409 || r.status === 422) { const g = await gh(`contents/reels/${R.project}/picks.json`); if (g.ok) { R.sha = (await g.json()).sha; savePicks(); } } } catch (e) { toast("not saved yet, will retry"); savePicksSoon(); }
}
$("reelBtn").onclick = openReel; $("rclose").onclick = () => $("reel").classList.remove("on");
let rqT; $("rq").addEventListener("input", () => { clearTimeout(rqT); rqT = setTimeout(renderReel, 250); });

// ---------- library tab: browse everything you've kept, tap to pick, copy the list to paste to Claude ----------
// Copies one line per image: its library path (folder/file), which Claude can find in Drive and the library index.
const LB = { lib: null, sel: LS.get("libSel", []) };
async function openLib() {
  if (!LS.get("tok", "")) { $("set").classList.add("on"); $("setmsg").textContent = "add your GitHub key first (the library tab reads your library)"; return; }
  $("libv").classList.add("on");
  if (!LB.lib) {
    $("linfo").textContent = "loading your library…";
    try {
      LB.lib = (await ghRaw("phone-picks/library.jsonl")).split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(e => e && e.img && e.file);
      const seen = new Set(); LB.lib = LB.lib.filter(e => { const k = e.folder + "/" + e.file; if (seen.has(k)) return false; seen.add(k); return true; });
      LB.lib.forEach(e => e._t = " " + [e.keywords, (e.tags || []).join(" "), e.title, e.desc, e.folder].join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ");
      LB.lib.sort((a, c) => String(c.added || "").localeCompare(String(a.added || "")));
    } catch (e) { $("linfo").textContent = "couldn't load: " + e.message; return; }
  }
  renderLib();
}
const refOf = e => e.folder + "/" + e.file;
function libCount() { $("lcount").textContent = LB.sel.length ? `${LB.sel.length} picked` : "tap images to pick them"; LS.set("libSel", LB.sel); }
function renderLib() {
  const q = $("lq").value.trim(); const list = q ? LB.lib.filter(e => matches(q, e)) : LB.lib;
  $("linfo").textContent = `${list.length} of ${LB.lib.length} images${q ? ` for “${q}”` : ""} · newest first`;
  const g = $("lgrid"); g.innerHTML = "";
  for (const e of list.slice(0, 3000)) {
    const d = document.createElement("div"), r = refOf(e), n = LB.sel.indexOf(r);
    if (n >= 0) { d.classList.add("on"); d.dataset.n = n + 1; } if (isGif(e)) d.classList.add("gif");
    const im = new Image(); im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.src = stillOf(e);
    im.onerror = () => { if (im.src !== e.img) im.src = e.img; else d.remove(); }; d.append(im);
    d.onclick = () => { const i = LB.sel.indexOf(r); if (i >= 0) LB.sel.splice(i, 1); else LB.sel.push(r); renderNums(); libCount(); };
    d._r = r; g.appendChild(d);
  }
  libCount();
}
function renderNums() { $("lgrid").querySelectorAll("div").forEach(d => { const n = LB.sel.indexOf(d._r); d.classList.toggle("on", n >= 0); if (n >= 0) d.dataset.n = n + 1; }); }
$("libBtn").onclick = openLib; $("lclose").onclick = () => $("libv").classList.remove("on");
$("lclear").onclick = () => { LB.sel = []; renderNums(); libCount(); };
$("lcopy").onclick = async () => {
  if (!LB.sel.length) { toast("pick some images first"); return; }
  const text = "refs from my wall library:\n" + LB.sel.join("\n");
  try { await navigator.clipboard.writeText(text); toast(`copied ${LB.sel.length} refs`); }
  catch (e) { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); toast(`copied ${LB.sel.length} refs`); }
};
let lqT; $("lq").addEventListener("input", () => { clearTimeout(lqT); lqT = setTimeout(() => LB.lib && renderLib(), 250); });
