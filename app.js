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
const key = u => u.replace(/^https?:\/\//, "").replace(/\?.*$/, "").replace(/(staticflickr\.com\/.*?\/\d+_[0-9a-f]+)(_[a-z0-9])?\.(jpe?g|png|gif)$/i, "$1").replace(/^.*?\/(\d+)\/original_/, "arena/$1/original_").replace(/^\d+\.media\.tumblr\.com\/(.*?)(_\d{2,4}(sq)?)?\.(jpe?g|png|gifv?|pnj|webp)$/i, "tumblr/$1").replace(/\/s\d+x\d+[^/]*\//, "/").replace(/iiif\.wellcomecollection\.org\/image\/([^/]+)\/.*/, "wellcome/$1");

// ---------- network ----------
// Every source answers on its own: a slow or refused one rests for a moment while the others keep the wall filling.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = n => Math.floor(Math.random() * n), pickOne = a => a[rnd(a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const k = rnd(i + 1); [a[i], a[k]] = [a[k], a[i]]; } return a; };
const jget = async (u, opt = {}, ms = 12000) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fetch(u, { ...opt, signal: c.signal }); } finally { clearTimeout(t); } };
const sizeTo = (u, big) => u;   // (kept simple: each source hands out its own small and full sizes)

// Are.na. Boards and their images come from its current API (v3); finding boards by word still uses the old free search,
// because the new one is for paying members. The answers say which limit applies ("tier"), so a key that isn't accepted shows up.
const AR = { wait: 0, tier: "", found: new Map(), buf: {}, len: {}, mir: null };
async function arenaGet(path) {
  if (Date.now() < AR.wait) throw new Error("resting");
  const k = LS.get("arenaKey", ""); let r;
  try { r = await jget("https://api.are.na/" + path, k ? { headers: { Authorization: "Bearer " + k } } : {}); }
  catch (e) { AR.wait = Date.now() + 15000; throw new Error("not reachable"); }
  const h = n => r.headers.get(n); if (h("X-RateLimit-Tier")) AR.tier = h("X-RateLimit-Tier");
  const reset = Math.max(3, Math.min(60, (+h("X-RateLimit-Reset") || 0) - Date.now() / 1000 || 20));
  if (r.status === 429) { AR.wait = Date.now() + 1000 * Math.min(60, +h("Retry-After") || reset); throw new Error("busy"); }
  if (h("X-RateLimit-Remaining") !== null && +h("X-RateLimit-Remaining") < 2) AR.wait = Date.now() + 1000 * reset;   // stop just before the limit
  if (!r.ok) throw new Error("Are.na " + r.status);
  return r.json();
}
AR.mirror = () => AR.mir = AR.mir || fetch("feed/index.json").then(r => r.json()).then(j => j.channels || []).catch(() => []);
async function arenaSearch(q) {   // boards for a word; remembered, so scrolling never asks twice
  if (AR.found.has(q)) return AR.found.get(q);
  let L;
  try { L = ((await arenaGet("v2/search/channels?per=24&q=" + encodeURIComponent(q))).channels || []).map(c => ({ slug: c.slug, title: c.title || "", length: c.length || 0 })); }
  catch (e) { const ws = q.toLowerCase().split(/\s+/); L = (await AR.mirror()).filter(c => ws.some(w => (c.title + " " + c.slug + " " + c.terms.join(" ")).toLowerCase().includes(w))); if (!L.length) throw e; return L; }
  L = L.filter(c => c.length >= 6 && !FILLER.test(c.title.toLowerCase().trim())); AR.found.set(q, L); return L;
}
const txt = v => typeof v === "string" ? v : v && (v.plain || v.markdown) || "";
function arenaItem(b, board, title) {
  const im = b.image; if (!im) return null; const full = im.src || (im.original && im.original.url); if (!full) return null;
  const gif = /gif/i.test(im.content_type || "") || /\.gif(\?|$)/i.test(full), big = (im.file_size || 0) > 4e6;
  return { thumb: gif ? arenaStill(full) : (im.small && im.small.src) || (im.display && im.display.url) || full, anim: gif && gifOnly ? (big ? arenaSmallGif(full) : full.split("?")[0]) : "", gif, img: full,
    ar: im.width && im.height ? im.width / im.height : 0, page: (b.source && b.source.url) || `https://www.are.na/block/${b.id}`, src: "Are.na", credit: (b.source && b.source.title) || b.title || "",
    arenaId: b.id, title: b.title || "", desc: txt(b.description).slice(0, 300), cap: [b.source && b.source.title, b.title, txt(b.description)].filter((x, i, a) => x && a.indexOf(x) === i).join(" | ").slice(0, 900), tags: title ? [title] : [], board };
}
async function arenaBoard(slug, title, anywhere, many) {   // 100 images per request, handed out 20 at a time
  const B = AR.buf[slug] = AR.buf[slug] || { items: [], page: 0, end: false };
  if (!B.items.length && !B.end) {
    const pages = Math.max(1, Math.ceil((AR.len[slug] || 100) / 100)); B.page = anywhere ? 1 + rnd(pages) : B.page + 1;
    try { const j = await arenaGet(`v3/channels/${slug}/contents?per=100&page=${B.page}`); AR.len[slug] = j.meta.total_count; if (!anywhere && !j.meta.has_more_pages) B.end = true;
      B.items = (j.data || []).map(b => arenaItem(b, slug, title || slug.replace(/-[a-z0-9_]{9,}$/, "").replace(/-/g, " "))).filter(Boolean); }
    catch (e) { const r = await fetch(`feed/ch/${slug}.json`).catch(() => null); if (!r || !r.ok) throw e; if (B.mir && !anywhere) throw e; B.mir = true;
      B.items = (await r.json()).contents.map(b => arenaItem(b, slug, title || "")).filter(Boolean); }
    if (anywhere) shuffle(B.items);
  }
  return B.items.splice(0, many || 20);
}
async function boardsOf(id) { return ((await arenaGet(`v3/blocks/${id}/connections?per=50`)).data || []).map(c => ({ slug: c.slug, title: (c.title || "").trim(), length: (c.counts || {}).contents || 0, open: c.visibility !== "private" })); }
// the names of all the boards an image is saved on = how other people labelled it
async function boardsFor(id) { try { return (await boardsOf(id)).map(c => c.title).filter(Boolean); } catch (e) { return []; } }

// Openverse (the open archive Flickr photos are searched through). With a confirmed key: 10,000 searches a day. Without: 10.
const OV = { why: "", wait: 0 };
async function ovToken(force) {
  const id = LS.get("ovId", ""), sec = LS.get("ovSecret", ""); if (!id || !sec) { OV.why = "not registered"; return ""; }
  const t = LS.get("ovTok", null); if (!force && t && t.exp > Date.now() + 60000) return t.tok;
  try {
    const r = await jget("https://api.openverse.org/v1/auth_tokens/token/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: sec }) });
    if (!r.ok) { OV.why = "key refused (" + r.status + ")"; return ""; }
    const j = await r.json(); LS.set("ovTok", { tok: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }); OV.why = ""; return j.access_token;
  } catch (e) { OV.why = "not reachable"; return ""; }
}
async function ov(url) {
  if (Date.now() < OV.wait) throw new Error("resting");
  let tok = await ovToken(), r; const go = t => jget(url + "&page_size=" + (t ? 50 : 20), t ? { headers: { Authorization: "Bearer " + t } } : {});
  r = await go(tok); if (r.status === 401 && tok) { tok = await ovToken(true); r = await go(tok); }
  if (r.status === 429) { OV.wait = Date.now() + 1000 * Math.min(1800, +r.headers.get("Retry-After") || (tok ? 60 : 1800)); OV.limit = true; throw new Error("limit reached"); }
  if (!r.ok) throw new Error("Flickr " + r.status); OV.limit = false; return r.json();
}

// ---------- the taste-checked pool ----------
// Files made twice a day on GitHub (tools/feed.py): images from Tumblr, Flickr, Wellcome and the Internet Archive that an image
// model found close to your picks. Plain files next to the app: no key, no limits, they open at once.
const LIVE = { d: null, get() { return this.d = this.d || fetch("feed/live.json").then(r => r.json()).catch(() => ({ tumblr: {}, flickr: {}, wellcome: ["x-ray", "anatomy"], archive: ["texture", "vhs"] })); } };
const POOL = { idx: null, left: [], buf: [], by: new Map(), seen: null,
  norm(x) { return { ...x, ar: x.ar || 0, anim: x.gif && x.src === "Tumblr" ? x.thumb : "", desc: "" }; },
  async open() { if (this.idx) return; this.idx = await fetch("feed/pool/index.json", { cache: "no-cache" }).then(r => r.json()).catch(() => ({ files: 0 }));
    this.seen = new Set(LS.get("poolSeen", [])); this.left = shuffle([...Array(this.idx.files).keys()]); this.at = Date.now(); },
  async more() { if (!this.left.length) return false; const n = this.left.pop(); const L = await fetch(`feed/pool/${n}.json?${this.idx.built}`).then(r => r.json()).catch(() => []);
    for (const x of L) { this.by.set(x.id, x); this.buf.push(x); } return true; },
  async all() { await this.open(); while (this.left.length) await Promise.all([this.more(), this.more(), this.more(), this.more()]); },
  async next(n) {   // weighted by what you keep and hide; images shown before don't come back
    await this.open();
    if (Date.now() - this.at > 6e5) { this.at = Date.now(); const j = await fetch("feed/pool/index.json", { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j && j.built !== this.idx.built) { this.idx = j; this.left = shuffle([...Array(j.files).keys()]); } }
    const ok = x => !this.seen.has(x.id) && (!gifOnly || x.gif);
    this.buf = this.buf.filter(ok); while (this.buf.length < n * 6 && await this.more()) this.buf = this.buf.filter(ok);
    const scored = this.buf.map(x => [Math.pow(Math.random(), 1 / TW.of(x)), x]).sort((a, b) => b[0] - a[0]).slice(0, n).map(s => s[1]), out = new Set(scored);
    this.buf = this.buf.filter(x => !out.has(x)); for (const x of scored) this.seen.add(x.id); LS.set("poolSeen", [...this.seen].slice(-9000)); return scored.map(this.norm);
  }
};
// What you keep pushes its source and its kind of image up, × pushes them down. Remembered on this phone.
const TW = { w: null, keys: it => [it.sub && "s|" + it.src + "|" + it.sub, it.board && "s|b|" + it.board, it.g !== undefined && "g|" + it.g].filter(Boolean),
  load() { return this.w = this.w || LS.get("tasteW", {}); },
  rate(it, d) { const w = this.load(); for (const k of this.keys(it)) w[k] = Math.max(-4, Math.min(8, (w[k] || 0) + d * (k[0] === "g" ? .4 : 1))); LS.set("tasteW", w); },
  of(it) { const w = this.load(); return Math.exp(.22 * this.keys(it).reduce((a, k) => a + (w[k] || 0), 0)); } };

// ---------- who made it ----------
// artist only when the source itself says so. A blog, board or site is where it was FOUND, never the artist (except blogs run by the artist).
const OWNBLOG = {"annafridacharlotte": "Frida Johansson", "hagiharatakuya": "Hagihara Takuya", "mrdiv": "mrdiv", "artoftheglitch": "Art of the Glitch", "dailydrawbot": "Daily DrawBot (mostly Just van Rossum)", "bigblueboo": "Charlie Deck (bigblueboo)", "adampizurny": "adampizurny", "conkerart": "ConkerArt", "echophon": "Yancy Way (echophon)", "stuz0r": "stuz0r", "dvdp": "davidope", "chrispiascik": "Chris Piascik", "muntasirmohamed": "Muntasir Mohamed", "mltdesigns": "mlt_", "philomena-famulok": "Philomena Famulok", "pi-slices": "Pi-Slices", "hatoyamoshimi": "Tom Mimo"};
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
const ccName = (l, v) => !l ? "" : /pdm|public/i.test(l) ? "Public domain" : /cc0/i.test(l) ? "CC0" : ("CC " + l.replace(/^cc[- ]/i, "").toUpperCase() + (v ? " " + v : ""));
function who(it) {
  const c = String(it.credit || ""), cap = String(it.cap || "").replace(/\s+/g, " ").trim().slice(0, 900); let artist = it.by || "", license = it.lic || "", posted = "";
  if (it.src === "Flickr") { const [a, ...l] = c.split(" · "); posted = "Flickr"; artist = artist || a.trim(); license = license || l.join(" · "); }
  else if (it.src === "Tumblr") { posted = c; const o = OWNBLOG[c.replace(".tumblr.com", "")]; if (o && !/\b(via|by|source|inspired)\b/i.test(cap)) artist = o; }
  else if (it.src === "Wellcome") posted = "Wellcome Collection";
  else if (it.src === "Internet Archive") { posted = "Internet Archive"; artist = artist || c; }
  else posted = hostOf(it.page) || it.src;
  return { artist, license, posted, caption: cap };
}
const creditLine = w => [w.artist || (w.posted ? "found on " + w.posted : ""), w.license].filter(Boolean).join(" · ");

// ---------- sources ----------
// Each fetch(what, page, opt) gives a list of images. opt.anywhere = jump to a random place.
const S = {
  pool: { label: "For you", async fetch(q, p) { if (q === "feed") return POOL.next(24);
    await POOL.all(); const ws = q.toLowerCase().split(/\s+/); return [...POOL.by.values()].filter(x => ws.every(w => (x.title + " " + x.tags.join(" ") + " " + x.credit).toLowerCase().includes(w))).slice((p - 1) * 30, p * 30).map(POOL.norm); } },
  arena: { label: "Are.na", async fetch(q, p) { const L = await arenaSearch(q); if (mode === "search") suggestChannels(L); if (!L.length) return []; const b = L[(p - 1) % Math.min(12, L.length)]; const out = await arenaBoard(b.slug, b.title); return out.length || p > 40 ? out : null; } },
  board: { label: "Are.na", fetch: (slug, p, o) => arenaBoard(slug, "", o && o.anywhere, o && o.many) },
  flickr: { label: "Flickr", async fetch(q, p, o) {
    const j = await ov(`https://api.openverse.org/v1/images/?source=flickr&page=${o && o.anywhere ? 1 + rnd(4) : p}&` + (q[0] === "@" ? "creator=" + encodeURIComponent(q.slice(1)) : "q=" + encodeURIComponent(q)));
    const small = u => /staticflickr\.com/.test(u) && !/_o\.\w+$/.test(u) ? u.replace(/(_[a-z])?\.(jpe?g|png|gif)$/i, "_n.$2") : null;
    return (j.results || []).map(x => ({ thumb: small(x.url) || x.thumbnail || x.url, img: x.url, page: x.foreign_landing_url, src: "Flickr", credit: [x.creator, ccName(x.license, x.license_version)].filter(Boolean).join(" · "), by: x.creator || "", lic: ccName(x.license, x.license_version), sub: x.creator || "",
      ar: x.width && x.height ? x.width / x.height : 0, ov: x.id, title: x.title || "", tags: (x.tags || []).map(t => t.name).filter(Boolean) })); } },
  // Tumblr: a random place in a blog's whole archive (or its posts with a tag)
  tumblr: { label: "Tumblr", total: {}, async fetch(blog, p, o = {}) {
    const n = 24, t = this.total[blog], st = o.tag ? (p - 1) * n : rnd(Math.max(1, (t || 300) - n));
    const r = await jget(`https://${blog}.tumblr.com/api/read/json?num=${n}&type=photo&start=${st}` + (o.tag ? "&tagged=" + encodeURIComponent(o.tag) : "")); if (!r.ok) throw new Error("Tumblr " + r.status);
    const s = await r.text(), j = JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)); if (!o.tag) this.total[blog] = +j["posts-total"] || 1;
    const out = []; for (const q of j.posts || []) { const root = q["reblogged-root-name"] || q["reblogged-from-name"] || blog, page = q["url-with-slug"] || q.url, base = { page, src: "Tumblr", credit: root + ".tumblr.com", sub: blog, root, title: (q.slug || "").replace(/-/g, " "), tags: q.tags || [], cap: new DOMParser().parseFromString(q["photo-caption"] || q["regular-body"] || "", "text/html").body.textContent.trim().slice(0, 400) };
      const ph = (q.photos && q.photos.length ? q.photos : [q]).slice(0, 4).filter(x => x["photo-url-1280"]);
      for (const x of ph) { const img = x["photo-url-1280"], gif = /\.gif/i.test(img), th = (gif ? x["photo-url-250"] : x["photo-url-400"]) || x["photo-url-500"] || img; out.push({ ...base, img, thumb: th, gif, anim: gif ? th : "", ar: +(x.width || q.width) / +(x.height || q.height) || 0 }); }
      if (!ph.length) for (const m of [...new DOMParser().parseFromString(q["regular-body"] || "", "text/html").querySelectorAll("img")].slice(0, 4)) {
        const v = (m.getAttribute("srcset") || "").split(/,\s+/).map(e => e.trim().split(/\s+/)).map(([u, w]) => [parseInt(w) || 0, u]).filter(e => e[1]).sort((a, b) => a[0] - b[0]), img = v.length ? v[v.length - 1][1] : m.getAttribute("src"); if (!img) continue;
        const gif = /\.gif/i.test(img), th = (v.find(e => e[0] >= (gif ? 240 : 400)) || [0, m.getAttribute("src")])[1]; out.push({ ...base, img, thumb: th, gif, anim: gif ? th : "", ar: 0 }); } }
    return out; } },
  wellcome: { label: "Wellcome", pages: {}, item(x, q) { const t = x.thumbnail.url.replace("/info.json", ""), s = x.source || {}; return { thumb: t + "/full/400,/0/default.jpg", img: t + "/full/max/0/default.jpg", page: `https://wellcomecollection.org/works/${s.id || ""}/images?id=${x.id}`, src: "Wellcome", credit: "Wellcome Collection", by: (s.contributors || []).slice(0, 3).map(c => c.agent && c.agent.label).filter(Boolean).join("; "), lic: ccName((x.thumbnail.license || {}).id), sub: q, ar: x.aspectRatio || 0, title: s.title || "", tags: q ? [q] : [] }; },
    async fetch(q, p, o) { const pg = o && o.anywhere ? 1 + rnd(Math.min(60, this.pages[q] || 3)) : p; const j = await (await jget(`https://api.wellcomecollection.org/catalogue/v2/images?query=${encodeURIComponent(q)}&pageSize=20&include=source.contributors&page=${pg}`)).json(); this.pages[q] = j.totalPages || 1; return (j.results || []).map(x => this.item(x, q)); } },
  archive: { label: "Internet Archive", n: {}, async files(id, title, credit, q, max) {
      const J = await (await jget("https://archive.org/metadata/" + id)).json(), M = J.metadata || {}, F = J.files || [], mk = [].concat(M.creator || credit || []).join("; ").slice(0, 140), ds = new DOMParser().parseFromString([].concat(M.description || []).join(" "), "text/html").body.textContent.trim().slice(0, 300), has = new Set(F.map(f => f.name)), e = n => `https://archive.org/download/${id}/` + n.split("/").map(encodeURIComponent).join("/");
      return shuffle(F.filter(f => /\.(jpe?g|png|gif)$/i.test(f.name) && !/(_thumb|__ia_thumb|_itemimage)/.test(f.name) && f.size > 15000 && f.size < 15e6)).slice(0, max).map(f => { const th = f.name.replace(/\.\w+$/, "_thumb.jpg"), gif = /\.gif$/i.test(f.name);
        return { img: e(f.name), thumb: e(f.size < 450000 || !has.has(th) ? f.name : th), page: "https://archive.org/details/" + id, src: "Internet Archive", credit: mk, lic: M.licenseurl || "", cap: ds, sub: q, item: id, gif, ar: +f.width / +f.height || 0, title: title || "", tags: q ? [q] : [] }; }); },
    async fetch(q, p, o) { const pg = o && o.anywhere ? 1 + rnd(Math.max(1, Math.min(40, Math.floor((this.n[q] || 60) / 6)))) : p;
      const j = await (await jget(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(`mediatype:image AND (${q}) AND NOT collection:(arkivkopia OR no-preview OR stream_only)`)}&fl[]=identifier&fl[]=title&fl[]=creator&rows=6&output=json&sort[]=downloads+desc&page=${pg}`)).json(); this.n[q] = j.response.numFound;
      return (await Promise.all((j.response.docs || []).map(d => this.files(d.identifier, String(d.title || ""), typeof d.creator === "string" ? d.creator : "", q, 4).catch(() => [])))).flat(); } },
  like: { label: "Similar", fetch: () => LIKE.next() }
};

// ---------- surprise: random on purpose ----------
// No taste weighting: any blog, any board, any archive, random words, random places inside them. Boards found on the way join in.
const WORDS = "machine,ritual,swamp,plastic,signal,velvet,rust,arcade,moth,tunnel,neon,ceramic,static,dentist,carnival,concrete,jellyfish,motel,satellite,puppet,mineral,smoke,uniform,aquarium,wire,mannequin,storm,laboratory,balloon,market,mirror,parade,fossil,vending,fur,chrome,garden,barcode,ladder,ghost,sugar,engine,mask,ice,cassette,ladybird,desert,stage,knot,orchid,elevator,wax,comet,sticker,radar,lace,basement,tooth,kite,shrine".split(",");
const SUR = { len: {}, pool: ["digicam-pix", "cyberdecks-digicams-tactile-devices-and-dead-gadgets", "my-digicam-archive", "rlm-vhs-collection", "vault-of-vhs-archive-ltr633prqkm", "vhs-scans", "motion-yo-dml5knuq", "ernst-haas-wdgw9gqcsle", "on-the-go-2ntnngzbqgs", "frasurbane", "gen-x-soft-club", "cyber-gen-x-corporate", "soft-countriana", "vectorheart-eqxlv27j7xo", "neo-gothic", "no-flash-pls", "qrarse-tyx0", "mason-lindroth-72-11", "post-literate-worlds", "photos-jpcxr6y-g58"], n: 0,
  init() { for (const sl of LS.get("surPool", [])) if (!this.pool.includes(sl)) this.pool.push(sl); },
  async discover() { const ids = [...document.querySelectorAll(".it[data-arena]")].map(d => d.dataset.arena); if (!ids.length) return;
    try { for (const c of await boardsOf(pickOne(ids))) if (c.length >= 40 && c.open && !FILLER.test(c.title.toLowerCase()) && !this.pool.includes(c.slug)) { this.pool.push(c.slug); AR.len[c.slug] = c.length; }
      LS.set("surPool", this.pool.slice(20).slice(-400)); } catch (e) {} },
  async plan() { const L = await LIVE.get(), any = { anywhere: true }, blogs = Object.keys(L.tumblr); if (++this.n % 3 === 0) this.discover();
    const P = [["board", pickOne(this.pool), any], ["board", pickOne(this.pool), any], ["archive", pickOne(Math.random() < .5 ? L.archive : WORDS), any], ["wellcome", pickOne(Math.random() < .5 ? L.wellcome : WORDS), any], ["flickr", pickOne(WORDS), any]];
    if (blogs.length) P.push(["tumblr", pickOne(blogs), any], ["tumblr", pickOne(blogs), any]); return shuffle(P).slice(0, 5); } };

// ---------- for you: taste, without an end ----------
// Checked images first (the pool), mixed with live ones from the blogs that fit you best and boards/words from your library.
const FY = { labels: null, recent: [],
  async load() {   // labels of your library, read into memory only (needs the GitHub key; the feed works without)
    if (this.labels) return this.labels; const w = new Map(), bump = (id, v) => w.set(id, (w.get(id) || 0) + v);
    if (LS.get("tok", "")) try { const r = await gh("contents/phone-picks/library.jsonl", { headers: { Accept: "application/vnd.github.raw+json" } });
      if (r.ok) for (const l of (await r.text()).split("\n")) try { const e = JSON.parse(l); for (const t of e.tags || []) { const k = String(t).toLowerCase().replace(/[^\p{L}\p{N} '&-]+/gu, " ").replace(/\s+/g, " ").trim(); if (!junkTag(k) && /[a-z]{3}/.test(k) && k.split(" ").length < 5) bump((e.src === "Are.na" ? "arena|" : "flickr|") + k, 1); } } catch (e) {} } catch (e) {}
    this.labels = [...w].filter(x => x[1] > 1); return this.labels; },
  pickW(L) { let r = Math.random() * L.reduce((a, x) => a + x[1], 0); for (const x of L) if ((r -= x[1]) <= 0) return x[0]; return L[0] && L[0][0]; },
  async plan() { const L = await LIVE.get(); if (!this.asked) { this.asked = true; this.load(); }
    const blogs = Object.entries(L.tumblr).filter(b => b[1] >= .55).map(([b, v]) => [b, v * v * TW.of({ src: "Tumblr", sub: b })]), P = [["pool", "feed"]], dry = POOL.idx && !POOL.left.length && POOL.buf.length < 24;
    for (let i = 0; i < (dry ? 8 : 3); i++) { const L = blogs.filter(b => !this.recent.includes(b[0])); if (!L.length) break; const b = this.pickW(L); this.recent.push(b); if (this.recent.length > Math.min(24, blogs.length - 4)) this.recent.shift(); P.push(["tumblr", b, { anywhere: true }]); }   // several blogs, a few images each, no repeats for a while
    for (let i = 0; i < (dry ? 3 : 1); i++) { const lab = this.labels && this.labels.length ? this.pickW(this.labels.map(([k, v]) => [k, Math.pow(v, .8)])) : null; if (lab) P.push([lab.slice(0, lab.indexOf("|")), lab.slice(lab.indexOf("|") + 1)]); }
    return P; } };

// ---------- more like this: one picture or a whole group (rebuilt 25 Dec 2026, evening) ----------
// 1. WHERE to look: first the Are.na boards your pictures already sit on (people collected the same thing there by hand), the ones holding most of your group first. Then boards with names like those, then blogs and searches.
// 2. WHAT to show: every picture is 192 numbers (like/README.md). A group is described by what makes it different from everything else, and each picture found gets a score for that. Best first; below the bar = not shown.
// The feed's numbers: feed/vec.bin. The library's: clip-fetch phone-picks/like.bin. Which boards hold which picks: clip-fetch phone-picks/boards-of.json.
const D_ = 192;
const VEC = { pool: null, lib: null, w: null, mu: null,
  read(b) { const u = new Uint8Array(b), m = new Map(), R = 6 + D_; for (let o = 0; o + R <= u.length; o += R) { let k = ""; for (let i = 0; i < 6; i++) k += u[o + i].toString(16).padStart(2, "0"); m.set(k, VEC.unit(new Int8Array(b, o + 6, D_))); } return m; },
  unit(a) { let n = 0; for (const v of a) n += v * v; n = Math.sqrt(n) || 1; const o = new Float32Array(D_); for (let i = 0; i < D_; i++) o[i] = a[i] / n; return o; },
  dot(a, b) { let s = 0; for (let i = 0; i < D_; i++) s += a[i] * b[i]; return s; },
  async load() { if (!this.w) { const f = new Float32Array(await fetch("like/scale.bin?" + BUILD).then(r => r.arrayBuffer())); this.w = f.slice(0, D_); this.mu = f.slice(D_, 2 * D_); }
    await POOL.all(); const at = POOL.idx.built; if (this.at !== at) { const b = await fetch("feed/vec.bin?" + at).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null); if (b) { this.pool = this.read(b); this.at = at; } }
    if (!this.lib && LS.get("tok", "")) { const c = await this.saved(); if (c) this.lib = this.read(c); else await this.fresh("").catch(() => {}); } this.lib = this.lib || new Map(); this.pool = this.pool || new Map(); },
  async saved() { try { const r = await (await caches.open("lib1")).match("/__lib/like192"); return r ? r.arrayBuffer() : null; } catch (e) { return null; } },
  async fresh(sha) { if (sha && LS.get("likeSha", "") === sha && await this.saved()) return; const r = await gh("contents/phone-picks/like.bin", { headers: { Accept: "application/vnd.github.raw+json" } }); if (!r.ok) return; const b = await r.arrayBuffer(); if (b.byteLength % (6 + D_)) return; this.lib = this.read(b); try { await (await caches.open("lib1")).put("/__lib/like192", new Response(b)); LS.set("likeSha", sha); } catch (e) {} } };
// which boards a picked picture sits on: from the saved list, else asked once and remembered
const WHERE = { d: null, live: null,
  async load() { if (this.d) return; this.live = (await LIBC.get("whereLive")) || {}; this.d = (await LIBC.get("where")) || { b: [], of: {} }; if (!this.d.b.length && LS.get("tok", "")) await this.fresh("").catch(() => {}); },
  async fresh(sha) { const c = await LIBC.get("where"); if (sha && c && c.sha === sha) return; const d = JSON.parse(await ghRaw("phone-picks/boards-of.json")); d.sha = sha; this.d = d; await LIBC.set("where", d); },
  async of(it) { const L = this.d.of[it.fp]; if (L) return L.map(i => this.d.b[i]); if (!it.arenaId) return []; if (this.live[it.arenaId]) return this.live[it.arenaId];
    const B = (await boardsOf(it.arenaId)).filter(b => b.open && b.length > 5 && b.length < 15000).map(b => [b.slug, b.title, b.length]); this.live[it.arenaId] = B; clearTimeout(this.t); this.t = setTimeout(() => LIBC.set("whereLive", this.live), 1500); return B; } };
// The ready-made stock (clip-fetch phone-picks/stock, made by pipeline/look/stock.py): images from the boards the library sits on, already looked at. Ranking all of it takes a moment, so a group starts at once.
const STOCK = { S: [], n: 0, names: new Set(),
  async load() { if (this.on || !LS.get("tok", "")) return this.on; return this.on = (async () => { let L; const C = await caches.open("lib1").catch(() => null);
    try { const r = await gh("contents/phone-picks/stock"); L = r.ok ? (await r.json()).filter(f => /^s-\d+\.json$/.test(f.name)).map(f => f.name) : null; if (L) LS.set("stockL", L); } catch (e) {} L = L || LS.get("stockL", []); L.reverse(); this.of = L.length;   // shards never change once written: each is downloaded once
    const go = async () => { for (let f; (f = L.shift());) { if (this.names.has(f)) continue; try { const k = "/__lib/stock/" + f; let r = C && await C.match(k); if (!r) { r = await gh("contents/phone-picks/stock/" + f, { headers: { Accept: "application/vnd.github.raw+json" } }); if (!r.ok) continue; if (C) await C.put(k, r.clone()).catch(() => {}); }
      const d = await r.json(), b = atob(d.k), K = new Int8Array(b.length); for (let i = 0; i < b.length; i++) K[i] = b.charCodeAt(i); const N = new Float32Array(d.m.length); for (let i = 0; i < N.length; i++) { let q = 0; for (let j = i * D_, e = j + D_; j < e; j++) q += K[j] * K[j]; N[i] = 1 / Math.sqrt(q || 1); }
      this.S.push({ K, N, m: d.m }); this.names.add(f); this.n += N.length; if (mode === "like" && LIKE.M.length) LIKE.more(this.S.length - 1); await sleep(0); } catch (e) {} } }; await Promise.all([go(), go(), go()]); if (!this.n) this.on = null; })(); },
  // called while the wall sits idle and when lib opens, so the first tap finds everything in place
  async warm() { this.load(); VEC.load().catch(() => {}); WHERE.load().catch(() => {}); try { if ((await (await caches.open("like")).keys()).some(k => k.url.endsWith("eye.onnx?eye2"))) EYE.open(); } catch (e) {} },
  rank(M, bar, from = 0) { const out = []; for (let s = from; s < this.S.length; s++) { const { K, N } = this.S[s]; for (let i = 0; i < N.length; i++) { let b = -99; for (const m of M) { const v = m.v; let d = 0; for (let j = 0, o = i * D_; j < D_; j++, o++) d += K[o] * v[j]; d = d * N[i] - m.m; if (d > b) b = d; } if (b >= bar) out.push([b, s, i]); } } return out; },
  vec(s, i) { return VEC.unit(this.S[s].K.subarray(i * D_, i * D_ + D_)); },
  item(s, i) { const [id, f, ar, gif, title, url, st] = this.S[s].m[i], key = id + "/" + f; return arenaItem({ id, title, description: "", source: url ? { url, title: st } : null, image: { src: "https://d2w9rnfcy7mm78.cloudfront.net/" + key, content_type: gif ? "image/gif" : "", width: ar * 100, height: ar ? 100 : 0,
    small: { src: "https://images.are.na/" + btoa(JSON.stringify({ bucket: "arena_images", key, edits: { resize: { width: 400, height: 400, fit: "inside", withoutEnlargement: true }, webp: { quality: 75 }, stripExif: true, jpeg: { quality: 75 }, rotate: null } })) } } }, "", ""); } };
const EYE = { w: null, id: 0, wait: new Map(), busy: 0, state: "",
  open() { if (this.w) return; this.w = []; this.load = [0, 0]; this.state = "loading"; this.add(0); },   // the second one starts when the first has the files
  add(n) { let w; try { w = new Worker("like/worker.js?v=" + BUILD, { type: "module" }); } catch (e) { if (!n) this.state = "off"; return; } this.w[n] = w;
    w.onmessage = ({ data: m }) => { if (m.ready) { this.state = "on"; w.ok = 1; if (!n && (navigator.hardwareConcurrency || 4) >= 6) this.add(1); return; } if (m.fail) { this.why = m.fail; if (!n) this.off(); return; } const o = this.wait.get(m.id); this.busy--; this.load[n]--; if (!o) return; o.got(m.i, m.z); if (!--o.n) { this.wait.delete(m.id); o.end(); } }; w.onerror = e => { this.why = e.message || "worker"; if (!n) this.off(); }; },
  off() { this.state = "off"; for (const o of this.wait.values()) o.end(); this.wait.clear(); this.busy = 0; },
  stop() { for (const w of this.w || []) w.postMessage({ stop: this.id }); },
  look(urls, got) { this.open(); if (this.state === "off" || !urls.length) return Promise.resolve(); return new Promise(end => { const id = ++this.id; this.busy += urls.length; this.wait.set(id, { n: urls.length, got, end }); const two = this.w[1] && this.w[1].ok, P = two ? [[], []] : [[]]; urls.forEach((u, i) => { const n = two && this.load[1] < this.load[0] ? 1 : 0; this.load[n]++; P[n].push([u, i]); }); P.forEach((L, n) => { if (L.length) this.w[n].postMessage({ id, urls: L.map(x => x[0]), at: L.map(x => x[1]) }); }); }); } };
const LIKE = { items: [], M: [], q: [], src: new Map(), no: [], name: "", n: 0,
  // a library entry, with where it came from worked out
  item(e) { const page = e.page || "", host = (/^https?:\/\/([a-z0-9-]+)\.tumblr\.com/i.exec(page) || /tumblr\.com\/(?:blog\/)?(?:view\/)?([a-z0-9-]+)\/\d+/i.exec(page) || [])[1], blog = host && !/^(www|media|\d+)$/.test(host) ? host.toLowerCase() : "";
    const it = { ...e, tags: e.tags || [], arenaId: arenaIdOf(e.img) || (/are\.na\/block\/(\d+)/.exec(page) || [])[1] || "", root: blog, blog, sub: e.src === "Flickr" ? e.artist || (/^found on/.test(e.credit || "") ? "" : String(e.credit || "").split(" · ")[0].trim()) : e.src === "Tumblr" ? blog : (e.tags || [])[0] || "" };
    if (e.src === "Flickr" && it.sub) it.ov = it.ov || "lib"; return it; },
  start(it) { this.go([it], ""); },
  fromLib(e) { this.go([this.item(e)], ""); },
  group(L, name) { this.go(L.map(e => this.item(e)), name); },
  go(items, name) { EYE.stop(); EYE.open(); this.items = items; this.name = name; this.M = []; this.q = []; this.no = []; this.src = new Map(); this.finds = []; this.got = []; this.sq = []; this.ready_ = 0; this.old = this.old || new Set(LS.get("likeOld", [])); this.twins = 0; this.asked = 0; this.t0 = Date.now(); this.n = this.tested = this.passed = this.slack = this.dry = 0; const r = this.ready = this.prepare(items).catch(e => { this.err = String(e && e.stack || e); }); STOCK.load(); setMode("like"); clearInterval(this.tick); this.tick = setInterval(() => { if (mode !== "like") { clearInterval(this.tick); return; } this.mark(); this.live(); }, 900); return r; },
  async prepare(items) {
    const my = this.items, core = this.name && items.length > 90 ? items.slice(0, 90) : items; await Promise.all([VEC.load(), LOOK.cached(), WHERE.load()]); const Z = [], miss = [];   // a folder is in order of how well each fits: its first 90 say what it is
    await Promise.all(items.map(async it => { it.fp = it.fp || await fpOf(it.img); }));
    for (const it of core) { const z = VEC.pool.get(it.id) || it.z || VEC.lib.get(it.fp); if (z) Z.push(z); else miss.push(it); }
    const boards = this.boards(core);
    if (miss.length && (Z.length < 12 || miss.length > Z.length)) await EYE.look(shuffle([...miss]).slice(0, 40).map(it => /media\.tumblr/.test(it.img) ? tumblrSmall(it) : stillOf(it)), (i, z) => { if (z) Z.push(z); });   // not sorted yet: looked at now
    if (my !== this.items) return; if (Z.length && VEC.pool.size) { this.learn(Z); this.rank(); this.more(0); } else this.q = items.flatMap(it => (POOL.by.get(it.id) || it).sim || []);
    await Promise.race([boards, sleep(4000)]); if (my !== this.items) return; this.others(core); },
  // a mixed group is split into up to 3 kinds, each scored on its own
  split(Z, k) { if (k < 2) return [Z]; const mean = L => { const o = new Float32Array(D_); for (const z of L) for (let i = 0; i < D_; i++) o[i] += z[i]; return VEC.unit(o); }, all = mean(Z), P = [Z.reduce((a, z) => VEC.dot(z, all) > VEC.dot(a, all) ? z : a)];
    while (P.length < k) P.push(Z.reduce((a, z) => { const d = Math.max(...P.map(p => VEC.dot(p, z))); return d < a[0] ? [d, z] : a; }, [9, Z[0]])[1]); let G;
    for (let r = 0; r < 12; r++) { G = P.map(() => []); for (const z of Z) { let b = 0, v = -9; P.forEach((p, i) => { const d = VEC.dot(p, z); if (d > v) { v = d; b = i; } }); G[b].push(z); } G.forEach((g, i) => { if (g.length) P[i] = mean(g); }); }
    const out = G.filter(g => g.length >= Math.max(3, Z.length * .06)); return out.length ? out : [Z]; },
  model(Z) { const P = [...VEC.pool.values()]; return this.split(Z, Z.length < 24 ? 1 : Z.length < 60 ? 2 : 3).map(G => { const v = new Float32Array(D_); for (const z of G) for (let i = 0; i < D_; i++) v[i] += z[i] / G.length; for (let i = 0; i < D_; i++) v[i] = (v[i] - VEC.mu[i]) * VEC.w[i];
    let a = 0, b = 0; for (const p of P) { const d = VEC.dot(p, v); a += d; b += d * d; } a /= P.length; const sd = Math.sqrt(Math.max(1e-9, b / P.length - a * a)); return { v: v.map(x => x / sd), m: a / sd, n: G.length }; }); },
  z(M, z) { let b = -99; for (const m of M) b = Math.max(b, VEC.dot(z, m.v) - m.m); return b; },   // how far above an ordinary picture, in steps of ordinary spread
  learn(Z) { this.M = this.model(Z); this.pz = [...VEC.pool].filter(([k]) => POOL.by.has(k)).map(([k, z]) => [this.z(this.M, z), k]).sort((a, b) => b[0] - a[0]);
    if (Z.length >= 6) { const S = []; for (let r = 0; r < 3; r++) { const L = shuffle([...Z]), h = L.length >> 1, M = this.model(L.slice(0, h)); for (const z of L.slice(h)) S.push(this.z(M, z)); } S.sort((a, b) => a - b); this.lo = Math.max(2.2, Math.min(3.2, S[S.length >> 2])); this.hi = Math.max(2.8, Math.min(3.8, S[S.length >> 1])); }   // the bar = how well the group's own pictures recognise each other
    else { this.lo = 2.3; this.hi = 3; } },   // measured on 27 boards made by people: around 3 is where matches stop being good, whatever the subject
  rank() { this.q = this.pz.filter(x => x[0] >= this.hi).map(x => x[1]); this.pz = new Map(this.pz.map(x => [x[1], x[0]])); },
  put(k, q, pr, o, x) { if (!q) return; const id = k + "|" + q, s = this.src.get(id); if (s) { s.pr = Math.max(s.pr, pr); return; } this.src.set(id, { k, q, o, pr, n: 0, p: 0, ...x }); },
  async boards(items) {   // the boards that hold most of the group, small ones counting more: 4 of 15 says more than 12 of 9000
    const C = this.C = new Map(), my = this.items; let first = 1; const count = B => { for (const [slug, title, len] of B) { const c = C.get(slug) || { slug, title, len, n: 0 }; c.n++; C.set(slug, c); } }, rate = () => {
      if (my !== this.items) return; const min = items.length > 12 ? 2 : 1; let S = [...C.values()].filter(c => c.n >= min && c.len > 5); if (S.length < 6) S = [...C.values()].filter(c => c.len > 5); S.forEach(c => { c.w = (c.n - .7) / Math.pow(c.len + 60, .6); }); S.sort((a, b) => b.w - a.w); const top = (S[0] || {}).w || 1;
      for (const c of S.slice(0, 60)) { AR.len[c.slug] = c.len; this.put("board", c.slug, .12 + .5 * c.w / top, { anywhere: true, many: 40 }, { len: c.len }); }
      this.names(S.slice(0, 40)); };
    const know = items.filter(it => WHERE.d.of[it.fp]), ask = shuffle(items.filter(it => !WHERE.d.of[it.fp] && it.arenaId)).slice(0, know.length > 15 ? 6 : 24);
    for (const it of know) count(await WHERE.of(it)); if (know.length) rate(); for (let i = 0; i < ask.length; i += 6) { await Promise.all(ask.slice(i, i + 6).map(it => WHERE.of(it).then(count).catch(() => {}))); if (my !== this.items) return; rate(); } },
  names(S) {   // short board names are what people call this look: used to find more boards
    for (const c of S) { const t = String(c.title || "").toLowerCase().replace(/[^\p{L}\p{N} '&-]+/gu, " ").replace(/\s+/g, " ").trim(); if (t.length < 4 || t.split(" ").length > 3 || FILLER.test(t) || junkTag(t) || /^(typo|type|graphic|logo|brand|web|poster|draw|illustration)/.test(t) || this.finds.some(f => f.t === t || f.t.startsWith(t.slice(0, 7)))) continue; if (this.finds.length < 10) this.finds.push({ t }); } },
  others(core) { const n = core.length;
    for (const it of shuffle([...core]).slice(0, 80)) this.from(it, .12); this.q.slice(0, 12).forEach(k => { const x = POOL.by.get(k); if (x) this.from(x, .08); });
    for (const w of this.words()) { if (!this.finds.some(f => f.t === w)) this.finds.push({ t: w }); this.put("flickr", w, .07); this.put("wellcome", w, .05, { anywhere: true }); this.put("archive", w, .05, { anywhere: true }); } },
  from(it, pr) { const any = { anywhere: true };
    if (it.src === "Tumblr" || it.blog) for (const b of new Set([it.root || (it.src === "Tumblr" ? String(it.credit || "").replace(".tumblr.com", "") : ""), it.src === "Tumblr" ? it.sub : "", it.blog])) if (/^[a-z0-9-]+$/i.test(b || "")) this.put("tumblr", b, pr, any);
    if (it.src === "Flickr" && it.ov && it.sub) this.put("flickr", "@" + it.sub, pr); if (it.src === "Wellcome") this.put("wellcomeLike", (/[?&]id=(\w+)/.exec(it.page) || [])[1], pr * 2); if (it.src === "Internet Archive") this.put("archiveItem", (/details\/([^/?#]+)/.exec(it.page) || [])[1], pr); },
  words() {   // what these pictures show, as search words
    const W = new Map(), I = new Set(this.items.map(it => LOOK.at.get(it.fp)).filter(i => i !== undefined)); if (LOOK.words && I.size) for (const w in LOOK.words) { let s = 0; LOOK.words[w].forEach((i, r) => { if (I.has(i)) s += 1 - r / 60; }); if (s > 0) W.set(w, s * (w.length > 3 ? 1 : .5)); }
    const out = this.name && !/^\d|board|unsorted/i.test(this.name) ? this.name.toLowerCase().replace(/[“”"·]/g, " ").split(/ & | and |,/).map(x => x.trim()).filter(Boolean).slice(0, 2) : []; for (const [w] of [...W].sort((a, b) => b[1] - a[1]).slice(0, 5)) if (!out.includes(w)) out.push(w);
    if (!W.size) for (const it of this.items.slice(0, 5)) for (const t of (it.tags || []).slice(0, 3)) { const k = String(t).toLowerCase(); if (!junkTag(k) && !out.includes(k)) out.push(k); } return out.slice(0, 6); },
  hide(it) { const z = it.z || VEC.pool.get(it.id); if (z) this.no.push(z); },   // × while looking for more: nothing closer to that one either
  have(z) { for (const v of VEC.lib.values()) if (VEC.dot(z, v) > .95) return true; for (const v of this.got) if (VEC.dot(z, v) > .95) return true; return false; },   // the same picture posted again somewhere else: already yours, or already shown
  not(z) { return this.no.some(n => VEC.dot(z, n) > .6); },
  full: () => mode === "like" && (pending.length > 60 || document.body.offsetHeight - scrollY > innerHeight * 9),   // enough ready below: rest until he scrolls
  // ready ones: the stock and the feed together, best first. What he already saw in an earlier look comes after everything new
  more(from) { const L = STOCK.rank(this.M, this.lo, from); for (const x of L) if (this.old.has(STOCK.S[x[1]].m[x[2]][0])) x[0] -= 6; this.sq = this.sq.concat(L).sort((a, b) => b[0] - a[0]); },
  next() { const out = [], big = this.items.length > 5, B = EYE.state !== "off" && [...this.src.values()].some(s => s.k === "board"), empty = !this.sq.length && this.passed < 12, wait = B && empty && Date.now() - this.t0 < (big ? 14000 : 6000), cut = big && (B || this.sq.length) ? 1.6 : .8;
    while (out.length < 24) { const a = this.sq[0], k = this.q[0], s = k === undefined ? -99 : (this.pz.get ? this.pz.get(k) : 9) - cut; if (a && a[0] >= s) { if (a[0] < this.lo + .5 && EYE.state !== "off" && this.M.length) { if (out.length > 7) break; }   // the weaker end of the stock comes in small helpings, so fresh finds get in between
        this.sq.shift(); const z = STOCK.vec(a[1], a[2]); if (this.not(z) || this.have(z)) continue; this.got.push(z); const it = STOCK.item(a[1], a[2]); if (!it) continue; it.z = z; it._s = a[0]; out.push(it); this.ready_++; continue; }
      if (k === undefined || (wait && (big || s + cut < this.hi + 1.5))) break; this.q.shift(); const x = POOL.by.get(k), z = VEC.pool.get(k); if (x && !(z && this.not(z))) out.push({ ...POOL.norm(x), _s: s }); } return out; },
  plan() { return this.ready.then(() => [["like", "x"]]); },
  mark() { let ch = 0; for (const d of document.querySelectorAll(".it[data-arena]:not([data-sn])")) if (d.getBoundingClientRect().top < innerHeight) { d.dataset.sn = 1; const id = +d.dataset.arena; if (id && !this.old.has(id)) { this.old.add(id); ch = 1; } } if (ch) { const L = [...this.old].slice(-8000); LS.set("likeOld", L); } },
  // live search, always running underneath while he looks: stops only when plenty is waiting
  live() { if (EYE.state === "off" || !this.M.length || EYE.busy > 90 || pending.length > 160 || document.hidden) return; this.n++; const my = runId;
    const f = this.finds.find(f => !f.on); if (f && this.n > 3 && this.n % 3 === 0) { f.on = 1; arenaSearch(f.t).then(L => L.filter(b => b.length < 6000).slice(0, 6).forEach((b, i) => { AR.len[b.slug] = b.length; this.put("board", b.slug, .3 - i * .02, { anywhere: true, many: 40 }, { len: b.length }); })).catch(() => { f.on = 0; }); }
    const val = s => (s.p + 5 * s.pr) / (s.n + 5) * (.85 + Math.random() * .3), S = [...this.src.values()].filter(s => !s.on && !(s.out > 1) && !(s.n >= 30 && s.p / s.n < .05)).map(s => [val(s), s]).sort((a, b) => b[0] - a[0]).map(x => x[1]), B = S.filter(s => s.k === "board"), O = S.filter(s => s.k !== "board"), pick = B.slice(0, 3).concat(O.slice(0, B.length > 2 ? (this.n % 4 === 0 ? 1 : 0) : 4 - B.length));
    for (const s of pick) { const k = s.k, id = k + "|" + s.q, src = S_(k); if (!src || (rest[src.label] || 0) > Date.now()) continue; s.on = 1; setTimeout(() => { s.on = 0; }, 7000); s.pg = (s.pg || 0) + 1;
      src.fetch(s.q, s.pg, s.o).then(L => { if (my !== runId || mode !== "like") return; if (!L || !L.length) { s.out = (s.out || 0) + 1; return; } this.check(L.filter(x => !gifOnly || x.gif), k, s.q, s.o, my); }).catch(() => { rest[src.label] = Date.now() + 5000; }); } },
  async check(L, k, q, o, my) { const s = this.src.get(k + "|" + q) || {}; L = L.filter(it => { const u = key(it.img); return !seenNow.has(u) && !known.has(u) && !hidden.has(u) && !this.seen(u); }).slice(0, 40); if (!L.length) { s.out = (s.out || 0) + 1; s.on = 0; return; }
    await EYE.look(L.map(it => it.thumb || it.img), (i, z) => { if (my !== runId || mode !== "like") return; s.on = 0; if (!z) return; this.tested++; if (!seenNow.size) $("status").textContent = say(); s.n++; if (++this.dry > (this.passed < 30 ? 50 : 120) && this.slack < .8) { this.slack += .2; this.dry = 0; }   // nothing for a long while: a little less strict
      const v = this.z(this.M, z), bar = (k === "board" ? this.lo : this.hi) - this.slack; if (this.old.has(+L[i].arenaId)) { s.p++; return; } if (v < bar || this.not(z)) return; this.dry = 0; s.p++; if (this.have(z)) { this.twins++; return; } this.got.push(z); this.passed++; const it = L[i]; it.z = z; it._s = v; if (add([it])) { loadMore.dry = 0; $("status").textContent = say(); }
      if (v > this.hi + .5) { this.from(it, .15); if (it.arenaId && this.asked < 12 && Date.now() - (this.askAt || 0) > 4000) { this.asked++; this.askAt = Date.now(); boardsOf(it.arenaId).then(B => { for (const b of B) if (b.open && b.length > 5 && b.length < 1500) { AR.len[b.slug] = b.length; this.put("board", b.slug, .1 + 6 / (b.length + 60), { anywhere: true, many: 40 }, { len: b.length }); } }).catch(() => {}); } } }); },
  seen(u) { const S = this.src.seen || (this.src.seen = new Set()); if (S.has(u)) return true; S.add(u); return false; } };
const S_ = k => S[k];
S.wellcomeLike = { label: "Wellcome", async fetch(id, p) { if (p > 1 || !id) return []; const j = await (await jget(`https://api.wellcomecollection.org/catalogue/v2/images/${id}?include=withSimilarFeatures`)).json(); return (j.withSimilarFeatures || []).map(x => S.wellcome.item(x, "")); } };
S.archiveItem = { label: "Internet Archive", fetch: (id, p) => p > 1 || !id ? [] : S.archive.files(id, "", "", "", 40) };

// ---------- keywords + suggestions ----------
// Active words: green, tap to switch off. Suggestions: tags photographers put on the Flickr photos you're looking at
// (most common first) and names of Are.na boards that match (yellow). Tap a suggestion to add it; the wall reloads.
let flickrTags = new Map(), arenaBoards = [], keptLabels = new Map();   // keptLabels: labels of images kept this session (not stored)
function setQueries(qs) { $("q").value = qs.join(", "); renderChips(); search(); }
function renderChips() {
  const qs = currentQueries(); document.querySelector("header").classList.toggle("feed", mode !== "search"); if (mode !== "search") { $("active").innerHTML = $("chips").innerHTML = ""; return; }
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
let cols = [], pending = [], loading = false, runId = 0, exhausted = {}, gifOnly = LS.get("gifOnly", false);
const currentQueries = () => $("q").value.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
function resetWall() {
  const w = $("wall"); w.querySelectorAll(".it").forEach(vidDrop); w.innerHTML = ""; seenNow.clear(); pending = [];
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
const GP = { max: 24, on: new Set(), vis: new Set(), ok: 0, fail: 0, err: "", vid: 0 };
const BUILD = "1798240013";
let GIFV = {}; fetch("gifv/index.json", { cache: "no-store" }).then(r => r.ok ? r.json() : {}).then(j => { GIFV = j || {}; }).catch(() => {});
const arenaIdOf = u => (/cloudfront\.net\/(\d+)\//.exec(u || "") || [])[1];
if (/debug/.test(location.search)) setInterval(() => { let el = document.getElementById("gifdbg"); if (!el) { el = document.createElement("div"); el.id = "gifdbg"; document.body.append(el); }
  el.textContent = `b${BUILD.slice(-4)} · ${GP.on.size}/${GP.vis.size} on · ${GP.vid} video${VID.off ? " OFF (" + VID.why + ")" : ""} · ${GP.ok}✓ ${GP.fail}✗ · ${Object.keys(GIFV).length} ready${GP.err ? " · " + GP.err : ""}`; }, 1000);
const loaded = new Map();   // anim url -> { p: Promise<bool> (fully downloaded and decodable), im, done }
function preload(u) { if (!loaded.has(u)) { const o = { done: false }, im = o.im = new Image(); im.referrerPolicy = "no-referrer"; im.decoding = "async"; loaded.set(u, o);
  o.p = new Promise(res => { im.onload = () => { GP.ok++; o.done = true; res(true); }; im.onerror = () => { if (loaded.get(u) === o) { GP.fail++; GP.err = "a GIF failed"; loaded.delete(u); } res(false); }; im.src = u; }); } return loaded.get(u).p; }
function dropPreload(u) { const o = loaded.get(u); if (o && !o.done) { loaded.delete(u); o.im.src = ""; } }   // scrolled past before it arrived: free the line
// Tumblr keeps a video copy of its GIFs at the same address ending in .mp4: about 5x lighter and it plays before it has fully arrived
// (76 of 80 checked, 24 Dec 2026). When there is none, the GIF itself is used.
const vidOf = d => { const id = arenaIdOf(d._orig || d._anim); return id && GIFV[id] ? "gifv/" + GIFV[id] : /media\.tumblr\.com\/.*\.gif$/i.test(d._anim || "") ? d._anim.replace(/\.gif$/i, ".mp4") : ""; };
// A picture ALWAYS comes first (24 Dec 2026: on the real phone the videos stayed black). Tumblr has no still for its GIFs, so the first
// ~64 KB of the GIF is fetched, its first frame drawn, and that is the still. Movement comes after and may fail without a black tile.
const FF = { url: new Map(), async get(u, signal) { if (FF.url.has(u)) return FF.url.get(u);
  for (const n of [65535, 393215, 0]) { const r = await fetch(u, { headers: n ? { Range: "bytes=0-" + n } : {}, signal, referrerPolicy: "no-referrer" }); if (!r.ok) throw new Error("still " + r.status);
    const b = new Blob([await r.arrayBuffer()], { type: r.headers.get("content-type") || "image/gif" }); let src = null, tmp = "";
    try { src = await createImageBitmap(b); } catch (e) { try { tmp = URL.createObjectURL(b); const im = new Image(); im.src = tmp; await im.decode(); src = im; } catch (e2) {} }
    const w = src && (src.naturalWidth || src.width), h = src && (src.naturalHeight || src.height);
    if (w && h) { const c = document.createElement("canvas"), k = Math.min(1, 300 / w); c.width = Math.max(1, w * k | 0); c.height = Math.max(1, h * k | 0); c.getContext("2d").drawImage(src, 0, 0, c.width, c.height); if (src.close) src.close(); if (tmp) URL.revokeObjectURL(tmp);
      const j = await new Promise(res => c.toBlob(res, "image/jpeg", .82)); if (j) { const o = URL.createObjectURL(j); FF.url.set(u, o); return o; } }
    if (tmp) URL.revokeObjectURL(tmp); if (r.status === 200) break; }
  throw new Error("no first frame"); } };
// How many videos this phone manages: starts at 8; if videos won't play here they are switched off for a day and the GIFs themselves are used.
const VID = { max: 8, good: 0, bad: 0, why: "", off: Date.now() - LS.get("vidOff", 0) < 864e5, live() { let n = 0; for (const d of GP.on) if (d._vid) n++; return n; },
  fail(d, why) { VID.bad++; VID.why = why; d._novid = true; vidDrop(d); d._gl = 0; if (VID.bad >= 3 && VID.bad > VID.good) { VID.off = true; LS.set("vidOff", Date.now()); } GP.on.delete(d); ORD.soon(); } };
function vidDrop(d) { const v = d._vid; if (!v) return; d._vid = null; if (v.isConnected) { v.remove(); GP.vid = Math.max(0, GP.vid - 1); } v.onerror = v.onloadeddata = null; v.pause(); v.removeAttribute("src"); v.load(); }
const useVid = d => !d._novid && !VID.off && !!vidOf(d);
function gifStart(d) {
  if (useVid(d) && (d._vid || VID.live() <= VID.max)) {
    if (!d._vid) { const v = document.createElement("video"), t0 = Date.now(); v.muted = true; v.defaultMuted = true; v.loop = true; v.playsInline = true; v.preload = "auto"; v.className = "gifcv"; d._gl = 1;
      v.onloadeddata = () => { d._gl = 0; ORD.soon(); }; v.onplaying = () => { if (!v._ok) { v._ok = 1; VID.good++; } };
      v.onerror = () => { if (d._vid === v) VID.fail(d, "error " + (v.error || {}).code); }; v.src = vidOf(d); d._vid = v;
      const look = () => { if (d._vid !== v || v._ok || !GP.on.has(d)) return; const s = Date.now() - t0;   // slow line: wait; arrived but not playing: this phone can't
        if (v.readyState >= 1 && s > 3500) VID.fail(d, "arrived, not playing " + v.readyState); else if (s > 9000) VID.fail(d, "never arrived"); else setTimeout(look, 900); }; setTimeout(look, 1500); }
    if (!d._vid.isConnected) { d._im.after(d._vid); GP.vid++; }
    const v = d._vid; v.play().catch(e => { if (e.name === "NotAllowedError" && d._vid === v) VID.fail(d, "autoplay is blocked"); }); return;
  }
  const want = d._anim, end = () => { d._gl = 0; ORD.soon(); }; d._gl = 1;
  preload(want).then(ok => { if (ok && GP.on.has(d) && d._im.src !== want) { d._sl = 0; d._im.src = want; } end(); });
}
function gifStop(d) { d._gl = 0; if (d._anim) dropPreload(d._anim); if (d._vid) { if (d._vid.readyState < 2) vidDrop(d); else if (d._vid.isConnected) { d._vid.pause(); if (d._still !== BLANK) { d._vid.remove(); GP.vid = Math.max(0, GP.vid - 1); } } } if (d._im.src !== d._still) d._im.src = d._still; }
// Loading order (24 Dec 2026): what is ON SCREEN always starts at once; what is further away waits until the screen is done, nearest
// first (what you are scrolling towards before what you left). Before this, everything within 3 screens started together and only the
// 24 GIFs that arrived first could play, so the ones in front of you stayed black until you had scrolled past.
const ORD = { t: 0, y: 0, dir: 1, near: new Set(),
  soon() { if (!ORD.t) ORD.t = setTimeout(() => { ORD.t = 0; ORD.run(); }, 60); },
  dist(d) { if (d.classList.contains("it") && ($("libv").classList.contains("on") || $("reel").classList.contains("on"))) return 1e6;   // the wall rests while lib or reel is open
    const r = d.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) return 0; const below = r.top >= innerHeight, px = below ? r.top - innerHeight : -r.bottom; return 1 + px * ((below ? 1 : -1) === ORD.dir ? 1 : 3); },
  run() {
    const by = set => { const L = []; for (const d of set) d.isConnected ? L.push([ORD.dist(d), d]) : set.delete(d); return L.sort((a, b) => a[0] - b[0]); };
    // still pictures
    const N = by(ORD.near), need = d => d._im.src === BLANK && !d._sl && (d._still !== BLANK || (d._ff && !(d._fail > 2))); let busyOn = 0, far = N.filter(x => x[0] && x[1]._sl);
    for (const [k, d] of N) if (!k) { if (need(d)) stillStart(d, true); if (d._sl) busyOn++; }
    if (busyOn > 2) { for (const [, d] of far) stillDrop(d); far = []; }   // the screen needs the line: drop what is off screen
    else { let n = far.length; for (const [k, d] of N) { if (n >= 8) break; if (k && need(d)) { stillStart(d, false); n++; } } }
    // GIFs
    const V = by(GP.vis), on = V.filter(x => !x[0]), want = new Set(V.slice(0, Math.max(GP.max, on.length)).map(x => x[1]));
    for (const d of [...GP.on]) if (!want.has(d)) { gifStop(d); GP.on.delete(d); }
    if (busyOn > 1) return;                                                        // every picture on screen first, then movement
    let heavy = 0; for (const d of GP.on) if (d._gl && !d._vid) heavy++;
    for (const [, d] of on) if (!GP.on.has(d)) { const v = useVid(d) && VID.live() < VID.max; if (!v && heavy >= 3) continue; GP.on.add(d); gifStart(d); if (!v) heavy++; }
    const waiting = on.filter(x => x[1]._gl).length; let ahead = 0;
    for (const [k, d] of V) if (k && d._gl) { if (waiting) { gifStop(d); GP.on.delete(d); } else ahead++; }
    if (!waiting && on.every(x => GP.on.has(x[1]))) for (const [k, d] of V) { if (ahead >= 2 || GP.on.size >= GP.max || VID.live() >= VID.max) break; if (k && !GP.on.has(d)) { GP.on.add(d); gifStart(d); if (d._gl) ahead++; } }
  } };
function stillStart(d, now) { d._sl = 1; d._im.fetchPriority = now ? "high" : "low"; if (d._still !== BLANK) { d._im.src = d._still; return; }
  const a = d._ac = new AbortController(), t = setTimeout(() => a.abort(), 12000);
  FF.get(d._ff, a.signal).then(u => { d._still = u; if (d._ac === a && d._im.src === BLANK) d._im.src = u; }).catch(e => { if (d._ac !== a) return; d._sl = 0; d._fail = (d._fail || 0) + 1; d._why = String(e.message || e).slice(0, 60); ORD.soon(); }).finally(() => { clearTimeout(t); if (d._ac === a) d._ac = null; }); }
function stillDrop(d) { d._sl = 0; if (d._ac) { const a = d._ac; d._ac = null; a.abort(); } if (d._im.src === d._still) d._im.src = BLANK; }
addEventListener("scroll", () => { if (Math.abs(scrollY - ORD.y) > 4) ORD.dir = scrollY > ORD.y ? 1 : -1; ORD.y = scrollY; ORD.soon(); }, { passive: true });
setInterval(() => ORD.soon(), 700);
const gpUpdate = () => ORD.soon();
const gifIO = new IntersectionObserver(es => { for (const e of es) e.isIntersecting ? GP.vis.add(e.target) : GP.vis.delete(e.target); gpUpdate(); }, { rootMargin: "100% 0px 100% 0px", threshold: 0.01 });
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
// an endless wall must not fill the phone's memory: pictures more than ~3 screens away are let go and come back when you scroll there
const farIO = new IntersectionObserver(es => { for (const e of es) { const d = e.target; if (e.isIntersecting) ORD.near.add(d); else { ORD.near.delete(d); stillDrop(d); if (!GP.on.has(d)) vidDrop(d); if (!GP.on.has(d)) d._im.src = BLANK; } } ORD.soon(); }, { rootMargin: "300% 0px 300% 0px" });
function card(it) {
  const d = document.createElement("div"); d.className = "it"; if (it.arenaId) d.dataset.arena = it.arenaId;
  const im = new Image(); im.decoding = "async"; im.referrerPolicy = "no-referrer"; d._ar = it.ar > .2 && it.ar < 6 ? it.ar : 0; im.style.aspectRatio = d._ar || 1;
  d._still = it.anim && it.anim === it.thumb ? BLANK : it.thumb; if (d._still === BLANK) d._ff = it.anim; d._im = im; im.src = BLANK; farIO.observe(d);
  im.onload = () => { if (im.src !== BLANK && d._sl) { d._sl = 0; ORD.soon(); } if (im.src !== BLANK && im.src.slice(0, 5) !== "data:" && !d._ar) { d._ar = im.naturalWidth / im.naturalHeight; im.style.aspectRatio = d._ar; } };
  im.onerror = () => { if (d._still !== BLANK && im.src !== it.img) { d._still = im.src = it.img; } else { ORD.near.delete(d); GP.vis.delete(d); GP.on.delete(d); ORD.soon(); gifIO.unobserve(d); farIO.unobserve(d); d.remove(); } };
  const x = document.createElement("button"); x.className = "x"; x.textContent = "×";
  x.onclick = e => { e.stopPropagation(); TW.rate(it, -1); if (mode === "like") LIKE.hide(it); hidden.add(key(it.img)); LS.set("hidden", [...hidden]); vidDrop(d); d.remove(); ORD.soon(); };
  const s = document.createElement("div"); s.className = "s"; const W = who(it), cl = creditLine(W); s.textContent = (cl.includes(it.src) ? "" : it.src + " · ") + cl;
  const m = document.createElement("button"); m.className = "m"; m.textContent = "≈"; m.setAttribute("aria-label", "more like this"); m.onclick = e => { e.stopPropagation(); LIKE.start(it); };
  d.append(im, x, m, s);
  if (it.anim) { d._anim = it.anim; d._orig = it.img; gifIO.observe(d); }
  d.onclick = () => {
    if (d.classList.contains("kept")) {                      // second tap: un-keep (only if not synced yet)
      const i = queue.findIndex(k => k.img === it.img);
      if (i >= 0) { queue.splice(i, 1); kept = kept.filter(k => k.img !== it.img); keptSet.delete(it.img); save(); d.classList.remove("kept"); toast("removed"); }
      else toast("already in the library");
      return;
    }
    const rec = { img: it.img, thumb: it.thumb, ov: it.ov || "", page: it.page, src: it.src, credit: cl, ...W, title: it.title || "", desc: it.desc || "",
      tags: [...(it.tags || [])], q: currentQueries().join(", "), t: new Date().toISOString() };
    learnKept(it.tags || []); TW.rate(it, 1);
    if (it.arenaId) boardsFor(it.arenaId).then(bs => { rec.tags = [...new Set([...rec.tags, ...bs])]; save(); learnKept(bs); });
    kept.push({ img: rec.img }); queue.push(rec); keptSet.add(it.img); save(); d.classList.add("kept");
    if (queue.length >= 20) sync(true);
  };
  return d;
}
function save() { LS.set("kept", kept); LS.set("queue", queue); $("kept").textContent = `${kept.length} kept · ${queue.length} to sync`; }
function add(items) {
  let n = 0;
  for (const it of items) {
    const k = key(it.img);
    // the same page saved many times on Are.na = same picture: allow one image per source page
    const pk = it.src === "Are.na" && it.page && !/are\.na\/block\//.test(it.page) ? "page:" + it.page.replace(/[?#].*$/, "").replace(/\/$/, "") : null;
    if (seenNow.has(k) || (pk && seenNow.has("p" + pk)) || hidden.has(k) || known.has(k) || keptSet.has(it.img)) continue;   // no duplicates, ever
    seenNow.add(k); if (pk) seenNow.add("p" + pk); n++;
    if (it._s !== undefined) { let j = pending.length; while (j > 0 && (pending[j - 1]._s === undefined || pending[j - 1]._s < it._s)) j--; pending.splice(j, 0, it); }   // more like this: best first
    else pending.splice(Math.max(0, pending.length - rnd(16)), 0, it);   // mix the sources
  }
  return n;
}
// sources take turns so the wall stays mixed; items only ever append under the shortest column
function drain() {
  if (!pending.length) return;
  for (let i = 0; i < 4 && pending.length; i++) {
    const who = x => x.src + "|" + (x.board || x.credit || ""), k = pending.slice(0, 80).findIndex(x => !drain.last.includes(who(x)));   // one blog or board never floods the screen
    if (k < 0 && mode !== "like" && pending.length < 80 && loading) break;   // more is on its way: wait for something else
    const it = pending.splice(Math.max(0, k), 1)[0]; drain.last.push(who(it)); if (drain.last.length > 9) drain.last.shift(); shortest().appendChild(card(it)); }
}
drain.last = [];
setInterval(drain, 90);

// ---------- loading: never ends, never waits for the slowest ----------
let mode = "search"; const rest = {};   // rest: a source that failed is left alone until this time
async function searchPlan() { const qs = currentQueries(), L = await LIVE.get(), blogs = Object.entries(L.tumblr).sort((a, b) => b[1] - a[1]).map(b => b[0]).slice(0, 40), P = [];
  for (const q of qs) { P.push(["pool", q], ["arena", q], ["flickr", q], ["wellcome", q], ["archive", q]); const n = (SRCH.n[q] = (SRCH.n[q] || 0) + 1); for (const b of blogs.slice((n - 1) * 4 % 40, (n - 1) * 4 % 40 + 4)) P.push(["tumblr", b, { tag: q, page: 1 + Math.floor((n - 1) / 10) }]); }
  return P; }
const SRCH = { n: {} };
async function loadMore() {
  if (loading) { loadMore.pend = true; return; } loading = true; const my = runId;
  try { await loadMoreInner(my); } catch (e) { $("status").textContent = "loading failed: " + e.message; }
  finally { loading = false; if (loadMore.pend || my !== runId) { loadMore.pend = false; setTimeout(loadMore, 0); } }
}
async function loadMoreInner(my) {
  let plan = await (mode === "foryou" ? FY.plan() : mode === "surprise" ? SUR.plan() : mode === "like" ? LIKE.plan() : searchPlan()); if (my !== runId) return;
  if (gifOnly) plan = plan.filter(([k]) => /^(pool|arena|board|tumblr|like|archive|archiveItem)$/.test(k));
  plan = plan.filter(([k, q]) => !exhausted[k + "|" + q] && !((rest[S[k].label] || 0) > Date.now())); let got = 0; const bad = new Set();
  const jobs = plan.map(async ([k, q, o]) => { const id = k + "|" + q + (o && o.tag ? "#" + o.tag : ""), s = S[k]; s.page = s.page || {}; const p = (o && o.page) || (s.page[id] = (s.page[id] || 0) + 1);
    try { let L = await s.fetch(q, p, o); if (my !== runId) return; if (L && !L.length && !o && k !== "pool") exhausted[k + "|" + q] = true; L = (L || []).filter(x => !gifOnly || x.gif); 
      if (k !== "pool" && k !== "like" && mode !== "search") L = shuffle(L).slice(0, mode === "foryou" && k === "tumblr" ? 4 : mode === "surprise" ? 6 : 12); if (mode === "search") learnTags(L.filter(x => x.src === "Flickr")); got += add(L); $("status").textContent = say(); }
    catch (e) { bad.add(s.label); rest[s.label] = Date.now() + (s.label === "Tumblr" ? 4000 : 15000); } });
  await Promise.race([Promise.all(jobs), sleep(7000)]); if (my !== runId) return;
  const over = mode === "search" && !plan.length; $("more").textContent = over ? "that's everything for these words" : "loading more…";
  $("status").textContent = say() + (bad.size && !seenNow.size ? " · " + [...bad].join(", ") + " not answering, trying again" : "");
  if (!over && !got) { loadMore.dry = (loadMore.dry || 0) + 1; if (LIKE.full()) return; if (loadMore.dry < 40) setTimeout(() => my === runId && loadMore(), Math.min(8000, 600 * loadMore.dry)); else $("more").textContent = navigator.onLine ? "nothing new right now, scroll to try again" : "you're offline"; } else loadMore.dry = 0;
  if (document.body.offsetHeight < innerHeight * 2.5 && got) setTimeout(() => my === runId && loadMore(), 400);
}
const say = () => ({ foryou: "for you", surprise: "surprise", like: LIKE.items.length > 1 ? `≈ ${LIKE.name || `your ${LIKE.items.length}`}` : "≈ the one you tapped", search: currentQueries().join(", ") })[mode] + (mode === "like" && !seenNow.size ? EYE.state === "loading" ? " · getting ready (first time: 45 MB)…" : ` · looking…` : ` · ${seenNow.size} images`);
function restart() { runId++; exhausted = {}; SRCH.n = {}; loadMore.dry = 0; for (const s of Object.values(S)) s.page = {}; for (const b of Object.values(AR.buf)) { b.page = 0; b.end = false; b.items = []; b.mir = false; } flickrTags = new Map(); tagPeople = new Map(); arenaBoards = []; resetWall(); scrollTo(0, 0); renderChips(); loadMore(); }
function setMode(m) { mode = m; $("fy").classList.toggle("on", m === "foryou"); $("sur").classList.toggle("on", m === "surprise"); if (m !== "search") { $("q").value = ""; if (m !== "like") LS.set("mode", m); } $("q").placeholder = "search everything"; restart(); }
function search() { if (!currentQueries().length) return; LS.set("lastQ", $("q").value); $("q").blur(); setMode("search"); }
// infinite scroll: ask for more well before the bottom
addEventListener("scroll", () => { if (innerHeight + scrollY > document.body.offsetHeight - 3000 && pending.length < 12) { if ((loadMore.dry || 0) >= 40) loadMore.dry = 0; loadMore(); } }, { passive: true });

// ---------- library sync (private GitHub repo) ----------
const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${LS.get("repo", "Pogaldock/clip-fetch")}/${path}`,
  { ...opt, headers: { Authorization: "Bearer " + LS.get("tok", ""), Accept: "application/vnd.github+json", ...(opt.headers || {}) } });
const b64 = s => btoa(unescape(encodeURIComponent(s)));
let syncing = false;   // one sync at a time: two at once used to send the same batch twice and could drop picks made in between
async function sync(quiet) {
  if (syncing) { sync.again = true; return; }
  if (!queue.length) { if (!quiet) toast("nothing to sync"); return; }
  if (!LS.get("tok", "")) { if (!quiet) { $("set").classList.add("on"); $("setmsg").textContent = "add your GitHub key first"; } return; }
  const batch = queue.slice(); syncing = true;
  const name = `phone-picks/inbox/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  try {
    const r = await gh(`contents/${name}`, { method: "PUT", body: JSON.stringify({ message: `phone picks: ${batch.length}`, content: b64(JSON.stringify(batch, null, 1)) }) });
    if (!r.ok) throw new Error("GitHub " + r.status);
    { const sent = new Set(batch); queue = queue.filter(x => !sent.has(x)); } for (const b of batch) known.add(key(b.img)); LS.set("known", [...known]); save();
    toast(`synced ${batch.length}`); $("setmsg").textContent = `synced ${batch.length} to the library`;
  } catch (e) { if (!quiet) toast("sync failed: " + e.message); $("setmsg").textContent = "sync failed: " + e.message; }
  finally { syncing = false; if (sync.again) { sync.again = false; if (queue.length >= 20) sync(true); } }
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

// ---------- are the keys really working? ----------
// Are.na and Openverse don't complain about a bad key, they just drop you to the tiny guest limit. So ask them, and say it plainly.
async function checkKeys() {
  const out = {}, show = () => { const el = $("keys"); if (el) el.innerHTML = [["Are.na", out.a], ["Flickr search", out.f], ["Library (GitHub)", out.g]].map(([n, s]) => `<p style="margin:6px 0;font-size:14px"><b style="color:${!s ? "#888" : s[0] ? "#0f0" : "#ff7a5c"}">${!s ? "…" : s[0] ? "✓" : "✗"} ${n}</b><br><span style="color:#aaa;font-size:13px">${esc(s ? s[1] : "checking")}</span></p>`).join(""); };
  show();
  const A = async () => { const k = LS.get("arenaKey", ""); if (!k) return out.a = [false, "no key on this phone: 30 requests a minute instead of 120"];
    const r = await jget("https://api.are.na/v3/me", { headers: { Authorization: "Bearer " + k } }); out.a = r.ok ? [true, `key works (${r.headers.get("X-RateLimit-Tier") || "member"}, ${r.headers.get("X-RateLimit-Limit") || "120"} requests a minute)`] : r.status === 401 ? [false, "Are.na doesn't accept this key. Make a new one with the link below and paste it again"] : [false, "Are.na answered " + r.status + ", try again in a minute"]; };
  const F = async () => { const t = await ovToken(true); if (!t) return out.f = [false, OV.why === "not registered" ? "no key on this phone: only 10 searches a day. Type your email below and tap Register" : "Openverse: " + OV.why + ". Tap Register again below"];
    const j = await (await jget("https://api.openverse.org/v1/rate_limit/", { headers: { Authorization: "Bearer " + t } })).json(); if (j.verified !== false) { OV.wait = 0; delete rest.Flickr; } out.f = j.verified === false ? [false, "registered, but the email isn't confirmed: click the link in Openverse's email (check spam)"] : [true, `key works (${j.requests_today ?? 0} searches used today)`]; };
  const G = async () => { if (!LS.get("tok", "")) return out.g = [false, "no key on this phone: picks can't sync and lib can't open"]; const r = await gh("contents/phone-picks/known.json", { method: "GET" });
    out.g = r.ok ? [true, "key works"] : r.status === 401 ? [false, "the key has expired or was removed: make a new one on GitHub and paste it below"] : [false, r.status === 404 ? "the key works but can't see the library repo" : "GitHub answered " + r.status]; };
  await Promise.all([[A, "a"], [F, "f"], [G, "g"]].map(async ([fn, k]) => { try { await fn(); } catch (e) { out[k] = [false, "couldn't check: no connection to it right now"]; } show(); })); return out;
}
{ const h = document.createElement("div"); h.id = "keys"; const t = $("set").querySelector("h3"); t.after(h); $("gear").addEventListener("click", checkKeys); $("save").addEventListener("click", checkKeys); $("ovreg").addEventListener("click", () => setTimeout(checkKeys, 2500)); }

// ---------- the two feeds ----------
SUR.init();
$("fy").onclick = () => setMode("foryou");       // tapping again starts a fresh one
$("sur").onclick = () => setMode("surprise");
$("gif").classList.toggle("on", gifOnly);
$("gif").onclick = () => { gifOnly = !gifOnly; LS.set("gifOnly", gifOnly); $("gif").classList.toggle("on", gifOnly); restart(); };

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
const stillOf = e => { const u = e.img || ""; if (/cloudfront\.net/.test(u)) return arenaStill(u); if (/iiif\.wellcome/.test(u)) return u.replace("/full/max/", "/full/300,/");
  if (/staticflickr/.test(u)) return u.replace(/(_[a-z])?\.(jpe?g|png)$/i, (m, a, x) => a === "_o" ? m : "_n." + x); if (/media\.tumblr\.com/.test(u)) return u.replace(/_1280\.(\w+)$/, (m, x) => "_" + (/gif/i.test(x) ? 250 : 400) + "." + x); return u; };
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
// Opening is instant: the whole list is kept on the phone (LIBC) and shown at once; what changed on GitHub is fetched behind it.
// Only files that are new or changed are downloaded (GitHub's folder listing gives a fingerprint, "sha", for each file).
const LIBC = { async get(k) { try { const r = await (await caches.open("lib1")).match("/__lib/" + k); return r ? await r.json() : null; } catch (e) { return null; } },
  async set(k, v) { try { await (await caches.open("lib1")).put("/__lib/" + k, new Response(JSON.stringify(v))); } catch (e) {} } };
const rows = t => t.split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(e => e && e.img && e.file);
const KEEP = ["img", "thumb", "ov", "page", "src", "credit", "credit_was", "artist", "license", "posted", "caption", "title", "desc", "tags", "keywords", "added", "folder", "file", "waiting", "fp"];
const slim = e => { const o = {}; for (const k of KEEP) if (e[k] !== undefined && e[k] !== "") o[k] = e[k]; return o; };
const libText = e => e._t || (e._t = " " + [e.artist, e.posted, e.caption, e.keywords, (e.tags || []).join(" "), e.title, e.desc, e.folder].join(" ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ");
function libRefresh(say = () => {}) {   // one at a time; resolves true when the list changed
  if (LB.busy) { LB.say = say; return LB.busy; } LB.say = say;
  return LB.busy = (async () => {
    const list = async p => { const r = await gh("contents/" + p); if (r.status === 404) return []; if (!r.ok) throw new Error("GitHub " + r.status); return r.json(); };
    const [root, inbox, old] = await Promise.all([list("phone-picks"), list("phone-picks/inbox"), LIBC.get("files")]), O = old || {}, F = { sha: {}, inbox: {} };
    const sha = n => (root.find(f => f.name === n) || {}).sha || "", same = n => sha(n) && O.sha && O.sha[n] === sha(n) && O[n];
    const lib = same("library.jsonl") ? Promise.resolve(O["library.jsonl"]) : ghRaw("phone-picks/library.jsonl").then(t => rows(t).map(slim)), cr = same("credits.json") ? Promise.resolve(O["credits.json"]) : ghRaw("phone-picks/credits.json").then(JSON.parse).catch(() => ({}));
    const L = inbox.filter(f => /\.json$/.test(f.name)), todo = []; let n = 0, failed = 0;
    for (const f of L) { const k = f.name + "|" + f.sha; if (O.inbox && O.inbox[k]) F.inbox[k] = O.inbox[k]; else todo.push([f.name, k]); }
    const total = todo.length, one = async () => { for (let t; (t = todo.shift());) { try { F.inbox[t[1]] = [].concat(JSON.parse(await ghRaw("phone-picks/inbox/" + t[0]))).filter(e => e && e.img).map(e => slim({ ...e, keywords: e.q, added: e.t })); } catch (e) { failed++; } LB.say(++n, total); } };
    await Promise.all(Array.from({ length: 24 }, one)); F["library.jsonl"] = await lib; F["credits.json"] = await cr; F.sha = { "library.jsonl": sha("library.jsonl"), "credits.json": sha("credits.json") };
    const C = F["credits.json"], have = new Set(), out = []; let waiting = 0;
    for (const e of F["library.jsonl"]) { const k = e.folder + "/" + e.file; if (!have.has(k)) { have.add(k); have.add(key(e.img)); out.push({ ...e }); } }
    for (const e of Object.values(F.inbox).flat()) if (!have.has(key(e.img))) { have.add(key(e.img)); out.push({ ...e, folder: "waiting", file: e.img, waiting: true }); waiting++; }
    const fps = await Promise.all(out.map(e => fpOf(e.img)));
    out.forEach((e, i) => { e.fp = fps[i]; const r = C[fps[i]] || {}; e.artist = r.artist || e.artist || ""; e.license = r.license || e.license || ""; e.posted = r.posted || e.posted || e.found_on || hostOf(e.page) || e.src; e.caption = r.caption || e.caption || ""; });
    out.sort((a, c) => String(c.added || "").localeCompare(String(a.added || "")));
    const sig = [out.length, waiting, F.sha["library.jsonl"], F.sha["credits.json"], failed].join("|"), changed = !LB.lib || LB.sig !== sig; LB.at = Date.now(); LOOK.load(root).catch(() => {}); VEC.fresh(sha("like.bin")).catch(() => {}); if (sha("boards-of.json")) WHERE.fresh(sha("boards-of.json")).catch(() => {});
    if (changed) { LB.next = { lib: out, waiting, sig }; if (!failed) { await LIBC.set("files", F); await LIBC.set("list", { lib: out.map(slim), waiting, sig }); } }
    return changed;
  })().finally(() => { LB.busy = null; });
}
function libUse(x) {   // picks still on this phone (not synced yet) come first
  const mine = queue.filter(e => e && e.img), h = new Set(mine.map(e => key(e.img)));
  LB.sig = x.sig; LB.waiting = x.waiting + mine.length; LB.next = null; LB.nq = queue.length;
  LB.lib = mine.map(e => ({ ...e, keywords: e.q, added: e.t, folder: "waiting", file: e.img, waiting: true })).reverse().concat(x.lib.filter(e => !h.has(key(e.img))));
}
setTimeout(() => STOCK.load(), 6000);
async function openLib() {
  STOCK.warm();
  if (!LS.get("tok", "")) { $("set").classList.add("on"); $("setmsg").textContent = "add your GitHub key first (the library tab reads your library)"; return; }
  $("libv").classList.add("on"); ORD.soon();
  if (LB.lib && LB.top !== undefined) { $("lgrid").scrollTop = LB.top; LB.top = undefined; return; }   // back from "more like this": same place
  if (!LB.lib) { $("linfo").textContent = "loading your library…"; const c = await LIBC.get("list"); if (!LB.lib && LB.next) libUse(LB.next); if (c && c.lib && !LB.lib) libUse(c); }
  await LOOK.cached(); if (LB.lib) { if (LB.next) libUse(LB.next); renderLib(); if (Date.now() - (LB.at || 0) < 60000 && LB.nq === queue.length) return; }
  const first = !LB.lib;
  try { const ch = await libRefresh((n, t) => { if (!LB.lib) $("linfo").textContent = `loading your library… ${n} of ${t}`; });
    if ((ch || first) && LB.next) { if (first || (LV.view === "Newest" && $("lgrid").scrollTop < 60)) { libUse(LB.next); renderLib(); } else libInfo(); } }   // never moves the page under your finger
  catch (e) { if (!LB.lib) $("linfo").textContent = "couldn't load: " + e.message; }
}
setTimeout(() => { if (LS.get("tok", "")) libRefresh().catch(() => {}); }, 3500);   // got ready while you scroll the wall
const fpOf = async u => [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(u.split("?")[0])))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
const refOf = e => e.folder + "/" + e.file;
function libCount() { const n = LB.sel.length; $("lbar").hidden = !n && !LB.making; $("lcount").textContent = n ? `${n} picked` : "tap the images you want"; $("lnot").hidden = !(n && LV.open && LV.view !== "Colour" && LV.open !== "Unsorted"); $("lmore").hidden = !n; $("llike").hidden = !(!n && LB.n > 1 && LV.view !== "Boards" && LV.view !== "Map" && (LV.open || LV.col || $("lq").value.trim())); $("lboard").style.opacity = n ? 1 : .4; LS.set("libSel", LB.sel); }
function libInfo() {
  const q = $("lq").value.trim(), more = LB.next ? LB.next.lib.length - LB.lib.length : 0;
  $("linfo").textContent = `${LV.open ? LV.open + " · " : ""}${LB.n} ${LB.n === 1 ? "image" : "images"}${LV.col ? " · " + LV.col : ""}${q ? ` for “${q}”` : ""}${!LV.open && LV.view === "Newest" && LB.waiting ? ` · ${LB.waiting} not in Drive yet` : ""}${LB.next ? ` · ${more > 0 ? more + " new" : "updated"}: tap here` : ""}`;
  $("linfo").onclick = LB.next ? () => { libUse(LB.next); renderLib(); } : null;
}
// ---------- how the library is organised (24-25 Dec 2026) ----------
// Every picture was looked at on its own (clip-fetch pipeline/look): what is in it, its theme, its vibe, its colours, look-alikes, search words.
// One picture can be in several folders. In a folder the best matches come first. "not here" takes a picture out of a folder for good.
const LOOK = { d: null, words: null, sha: "", at: new Map(), fix: LS.get("lookFix", {}),
  async load(root) { const sh = n => (root.find(f => f.name === n) || {}).sha || "", want = sh("look.json") + sh("words.json"); if (!want || want === LOOK.sha) return;
    const [d, w] = await Promise.all([ghRaw("phone-picks/look.json"), ghRaw("phone-picks/words.json")]); LOOK.use({ sha: want, d: JSON.parse(d), w: JSON.parse(w) }); await LIBC.set("look", { sha: want, d: LOOK.d, w: LOOK.words });
    if ($("libv").classList.contains("on") && LV.view !== "Newest" && LB.lib) renderLib(); },
  use(x) { LOOK.d = x.d; LOOK.words = x.w; LOOK.sha = x.sha; LOOK.at = new Map(x.d.ids.map((k, i) => [k, i])); LB.byI = null; },
  async cached() { if (!LOOK.d) { const c = await LIBC.get("look"); if (c && c.d && !LOOK.d) LOOK.use(c); } },
  by() { if (LB.byI && LB.byI.lib === LB.lib) return LB.byI.m; const m = []; for (const e of LB.lib) { const i = LOOK.at.get(e.fp); if (i !== undefined && !m[i]) m[i] = e; } LB.byI = { lib: LB.lib, m }; return m; },
  folders(v) { if (!LOOK.d) return []; const F = (n, L) => ({ n, L: L.filter(i => !(LOOK.fix[n] || []).includes(LOOK.d.ids[i])) });
    if (v === "Content") return LOOK.d.content.map(([g, S]) => ({ g, S: S.map(x => F(...x)) }));
    return [{ g: "", S: (v === "Theme" ? LOOK.d.theme : v === "Vibe" ? LOOK.d.vibe : LOOK.d.colour).map(x => F(...x)) }]; },
  find(q) {   // what the pictures show: each word gives its best matches; a folder's name counts too
    if (!LOOK.words) return []; const W = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2), pts = new Map(); let used = 0;
    for (const w of W) { const L = LOOK.words[w] || LOOK.words[w.replace(/s$/, "")] || LOOK.words[w + "s"] || LOOK.words[w.length > 2 && Object.keys(LOOK.words).find(x => x.startsWith(w))] || []; const f = LOOK.named().filter(x => x.n.toLowerCase().split(/[^a-z0-9]+/).some(p => p === w || p === w + "s" || p + "s" === w)).flatMap(x => x.L.slice(0, 120));
      if (L.length || f.length) used++; const got = new Map(); L.forEach((i, r) => got.set(i, 1 + (40 - r) / 40)); f.forEach((i, r) => got.set(i, Math.max(got.get(i) || 0, 1 + (120 - r) / 240))); for (const [i, p] of got) { const o = pts.get(i) || [0, 0]; pts.set(i, [o[0] + 1, o[1] + p]); } }
    return [...pts].filter(x => used < 2 || x[1][0] >= Math.min(2, used) || pts.size < 12).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).map(x => x[0]); },
  unsorted(v) { const S = new Set(LOOK.folders(v).flatMap(g => g.S.flatMap(x => x.L))); return LB.lib.filter(e => !S.has(LOOK.at.get(e.fp))); },   // new ones, and ones that fit nowhere clearly
  named() { return ["Theme", "Content", "Vibe"].flatMap(v => LOOK.folders(v).flatMap(g => g.S.map(x => ({ ...x, v })))); } };
const LV = { view: LS.get("libView", "Theme"), open: null, col: "" }, DOT = { red: "#e5202a", orange: "#ff8a1f", yellow: "#ffd91f", green: "#22b14c", blue: "#1f6bff", purple: "#8a3ff0", pink: "#ff5fb0", brown: "#80502d", black: "#000", white: "#fff", grey: "#888", mixed: "conic-gradient(red,#fd0,#0c4,#08f,#90f,#f08,red)" };
function libPool(all) {   // the pictures in front of you: view + open folder + colour + search. `all` ignores the folder
  const q = $("lq").value.trim(), m = LOOK.d ? LOOK.by() : []; let L;
  if (LV.open === "Unsorted" && !all && LOOK.d) L = LOOK.unsorted(LV.view);
  else if (LV.open && !all && LOOK.d) { const f = LOOK.folders(LV.view).flatMap(g => g.S).find(x => x.n === LV.open); L = (f ? f.L : []).map(i => m[i]).filter(Boolean); if (LV.view === "Colour") L.sort((a, b) => String(b.added || "").localeCompare(String(a.added || ""))); }
  else L = LB.lib;
  if (LV.col && LOOK.d) { const c = new Set((LOOK.d.colour.find(x => x[0] === LV.col) || [, []])[1]); L = L.filter(e => c.has(LOOK.at.get(e.fp))); }
  if (q) { const S = new Set(L), seen = LOOK.find(q).map(i => m[i]).filter(e => e && S.has(e)), h = new Set(seen); L.forEach(libText); L = seen.concat(L.filter(e => !h.has(e) && matches(q, e))); }
  if (LB.un && LV.view === "Newest") L = L.filter(e => !e.artist); return L;
}
function libHead() {
  const T = $("ltabs"); T.innerHTML = ""; for (const v of ["Newest", "Theme", "Content", "Vibe", "Colour", "Map", "Boards"]) { const b = document.createElement("button"); b.textContent = v; b.className = v === LV.view ? "go" : ""; b.onclick = () => { LV.view = v; LV.open = null; LS.set("libView", v); renderLib(); }; T.append(b); if (v === LV.view) setTimeout(() => { const x = b.offsetLeft - (T.clientWidth - b.offsetWidth) / 2; T.scrollLeft = x; }); }
  const D = $("ldots"); D.hidden = LV.view === "Boards" || (LV.view === "Colour" && !LV.open); const sx = D.scrollLeft; D.innerHTML = ""; for (const k in DOT) { const b = document.createElement("button"); b.style.background = DOT[k]; b.className = LV.col === k ? "on" : ""; b.setAttribute("aria-label", k); b.onclick = () => { LV.col = LV.col === k ? "" : k; renderLib(); }; D.append(b); } D.scrollLeft = sx;
  const u = $("lun"); u.hidden = !(LV.open || LV.view === "Newest"); if (LV.open) { u.textContent = "‹ back"; u.className = ""; u.onclick = () => { LV.open = null; renderLib(); }; } else { u.className = "y"; u.textContent = LB.un ? "show all" : "no artist"; u.onclick = () => { LB.un = !LB.un; renderLib(); }; }
}
function libClear() { const g = $("lgrid"); g.querySelectorAll(":scope > div").forEach(d => { libIO.unobserve(d); gifIO.unobserve(d); GP.vis.delete(d); GP.on.delete(d); vidDrop(d); }); libMore.disconnect(); g.innerHTML = ""; g.scrollTop = 0; const c = $("lcov"); c.querySelectorAll("span").forEach(d => covIO.unobserve(d)); c.innerHTML = ""; if (LB.map) { LB.map.stop(); LB.map = null; } }
function renderLib() {
  if (!LB.lib) return; libHead(); libClear(); const v = LV.view, grid = v === "Newest" || !!LV.open; $("lgrid").hidden = !grid; $("lcov").hidden = grid || v === "Map"; $("lmap").hidden = v !== "Map" || grid;
  if (v !== "Newest" && v !== "Boards" && !LOOK.d) { $("linfo").textContent = "sorting is loading…"; LOOK.cached().then(() => LOOK.d ? renderLib() : libRefresh().catch(() => {})); return; }
  if (v === "Boards") return boardList();
  if (v === "Map" && !LV.open) return libMap();
  if (grid) { LB.list = libPool(); LB.n = LB.list.length; LB.i = 0; libInfo(); libBuild(); return libCount(); }
  const P = new Set(libPool(true)), m = LOOK.by(), C = $("lcov"), q = $("lq").value.trim(), T = (C.clientWidth - 26) / (innerWidth >= 700 ? 4 : 2) / 2; LB.n = P.size; libInfo(); libCount(); let any = 0;
  const E = LOOK.unsorted(v).filter(e => P.has(e)), nw = E.filter(e => !LOOK.at.has(e.fp)).length, un = E.length ? coverOf("Unsorted", E, E.length + (E.length === 1 ? " image" : " images") + (nw ? ` · ${nw} new` : ""), () => { LV.open = "Unsorted"; renderLib(); }) : null; if (un) { any = 1; const box = document.createElement("section"); box.append(un); C.append(box); }
  for (const g of LOOK.folders(v)) { const box = !g.g && un ? un.parentNode : document.createElement("section"), S = g.S.map(x => ({ n: x.n, E: x.L.map(i => m[i]).filter(e => e && P.has(e)) })).filter(x => x.E.length); if (!S.length) continue; any = 1;
    if (g.g) { const h = document.createElement("h2"); h.textContent = g.g; C.append(h); } if (q) S.sort((a, b) => b.E.length - a.E.length);
    for (const x of S) box.append(coverOf(x.n, x.E, x.E.length + (x.E.length === 1 ? " image" : " images"), () => { LV.open = x.n; renderLib(); })); C.append(box); }
  if (!any) { const p = document.createElement("p"); p.textContent = "Nothing matches. Try another word or colour."; C.append(p); }
}
const covIO = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { covIO.unobserve(e.target); const d = e.target, it = d._e; const put = u => { d.style.backgroundImage = `url("${u}")`; }; if (d._ff) FF.get(d._ff).then(put).catch(() => {}); else put(stillOf(it)); } }, { root: $("lcov"), rootMargin: "60% 0px" });
function coverOf(name, E, sub, go) { const b = document.createElement("button"), w = document.createElement("div"); b.className = "cov"; const used = new Set(); for (const e of E) { if (used.size === 4) break; if (used.has(e.img)) continue; used.add(e.img); const s = document.createElement("span"); s._e = e; if (/media\.tumblr/.test(e.img) && isGif(e)) s._ff = tumblrSmall(e); w.append(s); covIO.observe(s); } const t = document.createElement("b"), i = document.createElement("small"); t.textContent = name; i.textContent = sub; b.append(w, t, i); b.onclick = go; return b; }
const tumblrSmall = e => { const st = stillOf(e); return st !== e.img ? st : /\.gif$/i.test(e.thumb || "") ? e.thumb : e.img; };
// what you could type: folders and words that match, while you type
function libHints() { const q = $("lq").value.trim().toLowerCase(), H = $("lhint"); H.innerHTML = ""; if (q.length < 2 || !LOOK.words || LV.view === "Boards") { H.hidden = true; return; } const last = q.split(/\s+/).pop(), out = [];
  for (const f of LOOK.named()) if (f.L.length && f.n.toLowerCase().includes(last)) out.push([f.n, f.v]); const W = Object.keys(LOOK.words).filter(w => w.startsWith(last) && w !== last).slice(0, 10).map(w => [w, ""]);
  for (const [n, v] of out.slice(0, 5).concat(W).slice(0, 12)) { const b = document.createElement("button"); b.textContent = v ? n + " folder" : n; if (v) b.className = "f"; b.onclick = () => { if (v) { LV.view = v; LV.open = n; $("lq").value = ""; } else $("lq").value = q.replace(/\S+$/, n); H.hidden = true; $("lq").blur(); renderLib(); }; H.append(b); } H.hidden = !H.children.length; }

// ---------- one surface you can pinch: used by the map and by the boards ----------
function zoomer(c, W, H, paint, tap, pad = [0, 0], fill = 1) {
  let k = 1, x = 0, y = 0, moved = 0, q = 0, dead = 0, lastTap = 0; const D = Math.min(devicePixelRatio || 1, 3), P = new Map(), V = {};
  const cw = () => c.clientWidth, ch = () => c.clientHeight, k0 = () => Math.min(cw() / W, (ch() - pad[0] - pad[1]) / H);
  const fit = () => { c.width = cw() * D; c.height = ch() * D; k = k0() * fill; x = (cw() - W * k) / 2; y = pad[0] + (ch() - pad[0] - pad[1] - H * k) / 2; go(); };
  const go = () => { if (!q && !dead) q = requestAnimationFrame(() => { q = 0; const g = c.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height); g.setTransform(k * D, 0, 0, k * D, x * D, y * D); g.imageSmoothingQuality = "high"; paint(g, { k, px: k * D, x0: -x / k, y0: -y / k, x1: (cw() - x) / k, y1: (ch() - y) / k }); }); };
  const at = (px, py, f) => { const n = Math.max(k0() * .7, Math.min(k0() * 60 + 4, k * f)); x = px - (px - x) * n / k; y = py - (py - y) * n / k; k = n; go(); };
  c.onpointerdown = e => { try { c.setPointerCapture(e.pointerId); } catch (_) {} P.set(e.pointerId, [e.offsetX, e.offsetY]); if (P.size === 1) moved = 0; };
  c.onpointermove = e => { const o = P.get(e.pointerId); if (!o) return; const n = [e.offsetX, e.offsetY]; if (P.size === 1) { x += n[0] - o[0]; y += n[1] - o[1]; moved += Math.abs(n[0] - o[0]) + Math.abs(n[1] - o[1]); } else { const b = [...P].find(p => p[0] !== e.pointerId)[1]; x += (n[0] - o[0]) / 2; y += (n[1] - o[1]) / 2; moved = 99; at((n[0] + b[0]) / 2, (n[1] + b[1]) / 2, Math.hypot(n[0] - b[0], n[1] - b[1]) / (Math.hypot(o[0] - b[0], o[1] - b[1]) || 1)); } P.set(e.pointerId, n); go(); };
  c.onpointerup = c.onpointercancel = e => { P.delete(e.pointerId); if (moved < 9 && !P.size && e.type === "pointerup") { const n = Date.now(), px = e.offsetX, py = e.offsetY; if (n - lastTap < 280) { lastTap = 0; clearTimeout(V.t); at(px, py, k > k0() * 2.5 ? k0() * fill / k : 3); if (k <= k0() * fill * 1.02) fit(); } else { lastTap = n; V.t = setTimeout(() => tap((px - x) / k, (py - y) / k, k), 290); } } };
  c.onwheel = e => { e.preventDefault(); at(e.offsetX, e.offsetY, Math.exp(-e.deltaY * .0015)); };
  const rz = () => { if (Math.abs(c.width - cw() * D) > 2 && cw()) fit(); }; addEventListener("resize", rz); fit();
  return Object.assign(V, { go, fit, size(w, h) { W = w; H = h; fit(); }, stop() { dead = 1; clearTimeout(V.t); removeEventListener("resize", rz); c.onpointerdown = c.onpointermove = c.onpointerup = c.onpointercancel = c.onwheel = null; } });
}
// pictures for a canvas: asked for by size, the nearest ones kept
const PIX = { m: new Map(), get(u, done) { let o = PIX.m.get(u); if (!o) { if (PIX.busy > 9) return null; PIX.busy++; const im = new Image(); im.referrerPolicy = "no-referrer"; o = { im, ok: 0 }; PIX.m.set(u, o); const end = () => { PIX.busy--; done(); }; im.onload = () => { o.ok = 1; end(); }; im.onerror = () => { o.bad = 1; end(); }; im.src = u; if (PIX.m.size > 260) for (const k of PIX.m.keys()) { PIX.m.delete(k); if (PIX.m.size <= 220) break; } } else { PIX.m.delete(u); PIX.m.set(u, o); } return o.ok ? o.im : null; }, busy: 0 };
const cropDraw = (g, im, x, y, w, h) => { const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, r = Math.max(w / iw, h / ih), sw = w / r, sh = h / r; g.drawImage(im, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h); };
async function libMap() {
  const c = $("lmap"), d = LOOK.d, m = LOOK.by(), P = new Set(libPool(true)), S = 100, X = d.xy, sh = LB.sheets || (LB.sheets = {}); LB.n = P.size; libInfo(); libCount(); $("linfo").textContent = `${P.size} images · look-alikes sit together · pinch or double tap to zoom`;
  const x0 = Math.min(...X.map(p => p[0])), y0 = Math.min(...X.map(p => p[1])), W = (Math.max(...X.map(p => p[0])) - x0 + 1) * S, H = (Math.max(...X.map(p => p[1])) - y0 + 1) * S, at = new Map(X.map((p, i) => [(p[0] - x0) + "," + (p[1] - y0), i])), part = P.size < LB.lib.length; const where = []; let base = 0; d.sheets.forEach(([f, n]) => { for (let i = 0; i < n; i++) where[base + i] = [f, i % d.cols * d.cell, Math.floor(i / d.cols) * d.cell]; base += n; });
  const paint = (g, v) => { const a = Math.max(0, Math.floor(v.x0 / S)), b = Math.min(W / S, Math.ceil(v.x1 / S)), e = Math.max(0, Math.floor(v.y0 / S)), f = Math.min(H / S, Math.ceil(v.y1 / S)), big = v.px * S > 85; const mx = (a + b) / 2, my = (e + f) / 2, want = [];
    for (let x = a; x < b; x++) for (let y = e; y < f; y++) { const i = at.get(x + "," + y); if (i === undefined || !m[i]) continue; const on = !part || P.has(m[i]); g.globalAlpha = on ? 1 : .1; const w = where[i], s = w && sh[w[0]]; if (s) g.drawImage(s, w[1], w[2], d.cell, d.cell, x * S + 1, y * S + 1, S - 2, S - 2); if (LB.sel.includes(refOf(m[i]))) { g.globalAlpha = 1; g.strokeStyle = "#0f0"; g.lineWidth = 7; g.strokeRect(x * S + 4, y * S + 4, S - 8, S - 8); } if (big && on) want.push([Math.hypot(x - mx, y - my), x, y, m[i]]); }
    g.globalAlpha = 1; want.sort((p, r) => p[0] - r[0]); for (const [, x, y, it] of want.slice(0, 90)) { const im = PIX.get(/media\.tumblr/.test(it.img) ? tumblrSmall(it) : stillOf(it), () => LB.map && LB.map.go()); if (im) { cropDraw(g, im, x * S + 1, y * S + 1, S - 2, S - 2); if (LB.sel.includes(refOf(it))) { g.strokeStyle = "#0f0"; g.lineWidth = 7; g.strokeRect(x * S + 4, y * S + 4, S - 8, S - 8); } } } };
  const z = LB.map = zoomer(c, W, H, paint, (x, y, k) => { const i = at.get(Math.floor(x / S) + "," + Math.floor(y / S)); if (i === undefined || !m[i]) return; if (k * S < 34) { toast("zoom in first, then tap to pick"); return; } libPick(m[i]); z.go(); }, [0, 0], 1.7);
  for (const [f] of d.sheets) { if (LB.map !== z) return; if (sh[f]) continue; try { let b = null; const cc = await caches.open("lib1"), k = "/__lib/" + f, hit = await cc.match(k); if (hit) b = await hit.blob(); else { const r = await gh("contents/phone-picks/look/" + f, { headers: { Accept: "application/vnd.github.raw+json" } }); if (!r.ok) continue; b = new Blob([await r.arrayBuffer()], { type: "image/jpeg" }); await cc.put(k, new Response(b)); } sh[f] = await createImageBitmap(b); z.go(); } catch (e) {} }
}
// tiles are built as you scroll; a picture starts when its tile is on screen or within a screen and a half, and lets go if you fly past it
const libIO = new IntersectionObserver(es => { for (const e of es) { const d = e.target, im = d._im;
  if (e.isIntersecting) { if (im.src === BLANK && d._still === BLANK && d._ff && !d._sl) stillStart(d, true); else if (im.src === BLANK && d._still !== BLANK) { const r = d.getBoundingClientRect(); im.fetchPriority = r.top < innerHeight && r.bottom > 0 ? "high" : "low"; im.src = d._still; } }
  else { if (d._ac) stillDrop(d); if (!im.complete) im.src = BLANK; if (d._vid && !GP.on.has(d)) vidDrop(d); } } }, { root: $("lgrid"), rootMargin: "150% 0px" });
const libMore = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) libBuild(); }, { root: $("lgrid"), rootMargin: "300% 0px" });
function libBuild() {
  const g = $("lgrid"), f = document.createDocumentFragment(), part = LB.list.slice(LB.i, LB.i + 90); LB.i += part.length; let last;
  for (const e of part) {
    const d = document.createElement("div"), r = refOf(e), n = LB.sel.indexOf(r);
    if (n >= 0) { d.classList.add("on"); d.dataset.n = n + 1; } const gif = isGif(e) || /\.gif$/i.test(e.thumb || ""); if (gif) d.classList.add("gif");
    const im = d._im = new Image(), tg = gif && /media\.tumblr\.com/.test(e.img); im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.src = BLANK;
    d._still = tg ? BLANK : stillOf(e);
    if (tg) { const st = stillOf(e); d._anim = st !== e.img ? st : /\.gif$/i.test(e.thumb || "") ? e.thumb : e.img; d._orig = e.img; d._ff = d._anim; }   // Tumblr GIF: first frame, then its light video copy
    im.onload = () => { if (im.src !== BLANK) d._sl = 0; }; im.onerror = () => { if (im.src !== e.img && !tg) d._still = im.src = e.img; else { GP.vis.delete(d); GP.on.delete(d); d.remove(); } }; d.append(im);
    const c = document.createElement("i"); c.className = e.artist ? "c" : "c no"; c.textContent = e.artist || "? " + e.posted; d.append(c);
    d.onclick = () => libPick(e);
    const m = document.createElement("button"); m.className = "m"; m.textContent = "≈"; m.setAttribute("aria-label", "more like this");
    m.onclick = ev => { ev.stopPropagation(); LB.top = g.scrollTop; $("libv").classList.remove("on"); toast("finding more like it…"); LIKE.fromLib(e); }; d.append(m);
    d._r = r; f.appendChild(d); last = d; libIO.observe(d); if (tg) gifIO.observe(d);
  }
  g.appendChild(f); libMore.disconnect(); if (last && LB.i < LB.list.length) libMore.observe(last);
}
function libPick(e) { const r = refOf(e), i = LB.sel.indexOf(r); if (i < 0) { toast(creditLine(e)); LB.sel.push(r); } else LB.sel.splice(i, 1); renderNums(); libCount(); }
function renderNums() { $("lgrid").querySelectorAll("div").forEach(d => { const n = LB.sel.indexOf(d._r); d.classList.toggle("on", n >= 0); if (n >= 0) d.dataset.n = n + 1; }); }
$("libBtn").onclick = openLib; $("lclose").onclick = () => { $("libv").classList.remove("on"); ORD.soon(); };
$("lclear").onclick = () => { LB.sel = []; LB.making = false; renderNums(); libCount(); if (LB.map) LB.map.go(); };
// more like a whole group: what you picked, the open folder / search, or a board
function likeGroup(L, name) { if (!L.length) return; if ($("libv").classList.contains("on")) { LB.top = $("lgrid").scrollTop; $("libv").classList.remove("on"); } if (!STOCK.n) toast("finding more like " + (L.length === 1 ? "it…" : "these…")); LIKE.group(L, name); }
$("lmore").onclick = () => { const by = new Map(LB.lib.map(e => [refOf(e), e])), L = LB.sel.map(r => by.get(r)).filter(Boolean); likeGroup(L, ""); };
$("llike").onclick = () => likeGroup(libPool(), [LV.open, LV.col, $("lq").value.trim() && `“${$("lq").value.trim()}”`].filter(Boolean).join(" · "));
$("lcopy").onclick = async () => {
  if (!LB.sel.length) { toast("pick some images first"); return; }
  const text = "refs from my wall library:\n" + LB.sel.join("\n");
  try { await navigator.clipboard.writeText(text); toast(`copied ${LB.sel.length} refs`); }
  catch (e) { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); toast(`copied ${LB.sel.length} refs`); }
};
let lqT; $("lq").addEventListener("input", () => { clearTimeout(lqT); lqT = setTimeout(() => { if (LB.lib) { renderLib(); libHints(); } }, 250); });

// ---------- mood boards: picked or random, one page you can zoom, saved as one big PNG ----------
const BD = { all: LS.get("boards", []), cur: null, z: null, n: LS.get("rndN", 9), from: "all",
  slim: e => ({ img: e.img, thumb: e.thumb || "", src: e.src, page: e.page || "", credit: e.credit || "", artist: e.artist || "", license: e.license || "", posted: e.posted || "", title: e.title || "", fp: e.fp || "", ref: refOf(e) }),
  save() { LS.set("boards", BD.all); clearTimeout(BD.t); BD.t = setTimeout(() => ghPut("phone-picks/boards.json", BD.all).catch(() => {}), 2500); },
  async pull() { if (BD.pulled || !LS.get("tok", "")) return; BD.pulled = 1; try { const L = JSON.parse(await ghRaw("phone-picks/boards.json")), h = new Set(BD.all.map(b => b.id)), gone = new Set(LS.get("boardsGone", [])); const add = L.filter(b => !h.has(b.id) && !gone.has(b.id)); if (add.length) { BD.all = BD.all.concat(add).sort((a, b) => b.id - a.id); LS.set("boards", BD.all); if (LV.view === "Boards") renderLib(); } } catch (e) {} } };
async function ghPut(path, obj) { const p = "contents/" + path, r = await gh(p), sha = r.ok ? (await r.json()).sha : undefined, b = new TextEncoder().encode(JSON.stringify(obj, null, 1)); let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); const w = await gh(p, { method: "PUT", body: JSON.stringify({ message: path.split("/").pop(), content: btoa(t), ...(sha ? { sha } : {}) }) }); if (!w.ok) throw new Error("GitHub " + w.status); }
function boardList() { const C = $("lcov"); BD.pull(); $("linfo").textContent = BD.all.length ? `${BD.all.length} ${BD.all.length === 1 ? "board" : "boards"}` : ""; libCount(); if (!BD.all.length) { const p = document.createElement("p"); p.textContent = "No boards yet. Press + board and tap images, or press random."; C.append(p); return; } const s = document.createElement("section"); for (const b of BD.all) s.append(coverOf(b.name, b.items, b.items.length + " images", () => boardShow(b))); C.append(s); }
function boardLay(b, S = 300, gap = 6) { const E = b.items, n = E.length, cols = b.cols || Math.max(1, Math.round(Math.sqrt(n * .75))), O = []; if (b.grid !== false) { E.forEach((e, i) => O.push([e, i % cols * (S + gap), Math.floor(i / cols) * (S + gap), S, S])); return { O, W: Math.min(n, cols) * (S + gap) - gap, H: Math.ceil(n / cols) * (S + gap) - gap }; }
  const h = Array(cols).fill(0); for (const e of E) { const c = h.indexOf(Math.min(...h)), u = S / (e.ar || 1); O.push([e, c * (S + gap), h[c], S, u]); h[c] += u + gap; } return { O, W: Math.min(n, cols) * (S + gap) - gap, H: Math.max(...h) - gap }; }
const bigOf = e => { const u = e.img || "", m = /cloudfront\.net\/(\d+)\/(original_[^?]+)/.exec(u); if (m) return "https://images.are.na/" + btoa(JSON.stringify({ bucket: "arena_images", key: m[1] + "/" + m[2], edits: { resize: { width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }, toFormat: "jpeg", jpeg: { quality: 90 } } })); if (/iiif\.wellcome/.test(u)) return u.replace("/full/max/", "/full/!1600,1600/"); return u; };
const smallOf = e => /media\.tumblr/.test(e.img) ? tumblrSmall(e) : stillOf(e);
function boardShow(b) {
  BD.cur = b; $("board").hidden = false; $("btitle").textContent = b.random && !BD.all.includes(b) ? `${b.items.length} random` : b.name; $("bshape").textContent = b.grid === false ? "squares" : "full shapes"; $("broll").hidden = !b.random; const mine = BD.all.includes(b); $("bkeep").hidden = mine; $("bdel").hidden = !mine;
  if (BD.z) BD.z.stop(); let l = boardLay(b), re = 0; const relay = () => { if (re || b.grid !== false) return; re = setTimeout(() => { re = 0; if (BD.cur !== b) return; l = boardLay(b); BD.z.size(l.W, l.H); }, 150); };
  const redraw = () => BD.z && BD.z.go(), paint = (g, v) => { for (const [e, x, y, w, h] of l.O) { if (x > v.x1 || x + w < v.x0 || y > v.y1 || y + h < v.y0) continue; g.fillStyle = "#151515"; g.fillRect(x, y, w, h); const big = v.px * w > 430 ? PIX.get(bigOf(e), redraw) : null, im = big || PIX.get(smallOf(e), redraw); if (im) { const ar = im.naturalWidth / im.naturalHeight; if (!e.ar || Math.abs(e.ar - ar) > .03) { e.ar = Math.round(ar * 1000) / 1000; relay(); } cropDraw(g, im, x, y, w, h); } if (b.keep && b.keep.has(e)) { g.strokeStyle = "#0f0"; g.lineWidth = 8; g.strokeRect(x + 4, y + 4, w - 8, h - 8); } } };
  BD.z = zoomer($("bcan"), l.W, l.H, paint, (x, y) => { const o = l.O.find(o => x >= o[1] && x <= o[1] + o[3] && y >= o[2] && y <= o[2] + o[4]); if (!o) return; if (b.random && !BD.all.includes(b)) { b.keep.has(o[0]) ? b.keep.delete(o[0]) : b.keep.add(o[0]); BD.z.go(); toast(b.keep.size ? `${b.keep.size} kept · roll again swaps the rest` : "nothing kept"); } else toast(creditLine(o[0])); }, [62, 118]);
}
const mix = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
function rndPick(n, not = []) { const h = new Set(not.map(e => key(e.img))), out = []; for (const e of mix(BD.from === "all" ? LB.lib : libPool())) { const k = key(e.img); if (h.has(k)) continue; h.add(k); out.push(BD.slim(e)); if (out.length >= n) break; } return out; }
function rndSheet() { $("rnd").hidden = false; const set = v => { BD.n = Math.max(1, Math.min(200, Math.round(+v) || 1)); LS.set("rndN", BD.n); draw(); }, draw = () => { $("rbig").textContent = BD.n; if (+$("rsl").value !== BD.n) $("rsl").value = BD.n; $("rnums").querySelectorAll("button").forEach(b => b.classList.toggle("go", +b.textContent === BD.n)); }; const N = $("rnums"); if (!N.children.length) for (const n of [1, 3, 4, 6, 9, 12, 16, 20, 25, 30, 36, 49, 64, 81, 100, 150, 200]) { const b = document.createElement("button"); b.textContent = n; b.onclick = () => set(n); N.append(b); } $("rsl").oninput = () => set($("rsl").value); $("rless").onclick = () => set(BD.n - 1); $("rmore").onclick = () => set(BD.n + 1); draw();
  const here = [LV.open || "", LV.col, $("lq").value.trim() && `“${$("lq").value.trim()}”`].filter(Boolean).join(" · "); BD.from = here ? "here" : "all"; const F = $("rfrom"); F.innerHTML = ""; for (const [k, t] of [["all", "my whole library"], ...(here ? [["here", here]] : [])]) { const b = document.createElement("button"); b.textContent = t; b.className = BD.from === k ? "go" : ""; b.onclick = () => { BD.from = k; F.querySelectorAll("button").forEach(x => x.classList.toggle("go", x === b)); }; F.append(b); } }
$("lrnd").onclick = () => { if (LB.lib) rndSheet(); }; $("rno").onclick = () => { $("rnd").hidden = true; };
$("rgo").onclick = () => { const L = rndPick(BD.n); $("rnd").hidden = true; if (!L.length) { toast("nothing to pick from"); return; } boardShow({ id: Date.now(), name: `Random ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, items: L, random: true, keep: new Set() }); };
$("broll").onclick = () => { const b = BD.cur, K = b.keep || (b.keep = new Set()), R = rndPick(b.items.length, b.items); const c = { ...b, id: Date.now(), items: b.items.map(e => K.has(e) ? e : R.pop() || e), keep: K }; boardShow(c); };
$("lnew").onclick = () => { LB.making = true; LB.sel = []; if (LV.view === "Boards") { LV.view = "Newest"; renderLib(); } renderNums(); libCount(); if (LB.map) LB.map.go(); toast("tap the images you want, in any view"); };
$("lboard").onclick = () => { const by = new Map(LB.lib.map(e => [refOf(e), e])), L = LB.sel.map(r => by.get(r)).filter(Boolean).map(BD.slim); if (!L.length) { toast("tap some images first"); return; } const b = { id: Date.now(), name: `Board ${BD.all.length + 1}`, items: L }; BD.all.unshift(b); BD.save(); LB.sel = []; LB.making = false; renderNums(); libCount(); boardShow(b); };
$("bshape").onclick = () => { const b = BD.cur; b.grid = b.grid === false; if (BD.all.includes(b)) BD.save(); boardShow(b); };
$("bkeep").onclick = () => { const b = BD.cur; delete b.keep; BD.all.unshift(b); BD.save(); boardShow(b); toast("kept in Boards"); };
$("btitle").onclick = () => { const b = BD.cur; if (!BD.all.includes(b)) return; const n = prompt("Name this board", b.name); if (n && n.trim()) { b.name = n.trim().slice(0, 60); BD.save(); $("btitle").textContent = b.name; } };
$("bdel").onclick = () => { const b = BD.cur; if (!confirm(`Delete “${b.name}”? The images stay in your library.`)) return; BD.all = BD.all.filter(x => x !== b); LS.set("boardsGone", [...LS.get("boardsGone", []), b.id].slice(-300)); BD.save(); boardClose(); };
function boardClose() { if (BD.z) { BD.z.stop(); BD.z = null; } BD.cur = null; $("board").hidden = true; if (LV.view === "Boards") renderLib(); }
$("bclose").onclick = boardClose;
$("blike").onclick = () => { const b = BD.cur, L = b.items, n = BD.all.includes(b) ? b.name : "this board"; boardClose(); likeGroup(L, n); };
$("bpng").onclick = async () => {   // full-size pictures, one by one, drawn on one big page
  const b = BD.cur, B = $("bpng"); if (BD.png) return; BD.png = 1; const old = B.textContent, l0 = boardLay(b), S0 = 300, k = Math.min(1500 / S0, 11000 / Math.max(l0.W, l0.H), Math.sqrt(48e6 / (l0.W * l0.H))); let done = 0, bad = 0;
  try { const c = document.createElement("canvas"); c.width = Math.round(l0.W * k); c.height = Math.round(l0.H * k); const g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = "high"; const Q = [...l0.O], tick = () => { B.textContent = `${done} of ${l0.O.length}`; }; tick();
    const get = async u => { const r = await fetch(u, { mode: "cors", cache: "reload", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30000) }); if (!r.ok) throw 0; const bl = await r.blob(); try { return await createImageBitmap(bl); } catch (e) { const o = URL.createObjectURL(bl), im = new Image(); im.src = o; await im.decode(); URL.revokeObjectURL(o); return im; } };
    await Promise.all(Array.from({ length: 4 }, async () => { for (let o; (o = Q.shift());) { let im = null; for (const u of [bigOf(o[0]), smallOf(o[0]), o[0].thumb]) { if (!u) continue; try { im = await get(u); break; } catch (e) {} } if (im) { cropDraw(g, im, Math.round(o[1] * k), Math.round(o[2] * k), Math.round(o[3] * k), Math.round(o[4] * k)); if (im.close) im.close(); } else bad++; done++; tick(); } }));
    B.textContent = "saving…"; const bl = await new Promise(r => c.toBlob(r, "image/png")); if (!bl) throw new Error("too big for this phone"); const a = document.createElement("a"); a.href = URL.createObjectURL(bl); a.download = (b.name || "board").replace(/[^\w -]+/g, "").trim().replace(/ +/g, "-").toLowerCase() + `-${c.width}x${c.height}.png`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); BD.last = { w: c.width, h: c.height, mb: bl.size / 1e6, bad }; toast(`saved ${c.width} × ${c.height} PNG${bad ? ` · ${bad} image${bad > 1 ? "s" : ""} didn't load` : ""}`); }
  catch (e) { toast("couldn't save: " + (e.message || "error")); } B.textContent = old; BD.png = 0;
};
$("lnot").onclick = () => { const by = new Map(LB.lib.map(e => [refOf(e), e])), f = LV.open, K = LB.sel.map(r => (by.get(r) || {}).fp).filter(Boolean); LOOK.fix[f] = [...new Set([...(LOOK.fix[f] || []), ...K])]; LS.set("lookFix", LOOK.fix); ghPut("phone-picks/look-fixes.json", LOOK.fix).catch(() => {}); LB.sel = []; const y = $("lgrid").scrollTop; renderLib(); while (LB.i < LB.list.length && $("lgrid").scrollHeight < y + $("lgrid").clientHeight) libBuild(); $("lgrid").scrollTop = y; toast(`taken out of ${f}`); };

// ---------- start: straight into the feed you used last (never an empty page) ----------
setMode(LS.get("mode", "foryou") === "surprise" ? "surprise" : "foryou");

// ---------- how it really runs on this phone: one small file in your private repo (phone-picks/diag.json), so black tiles can be diagnosed ----------
const DIAG = { sent: 0, tick: 0, blank: new Map(), async send(why, L) { DIAG.sent = Date.now(); LS.set("diagB", BUILD);
  const c = navigator.connection || {}, body = { why, t: new Date().toISOString(), build: BUILD, ua: navigator.userAgent, saveData: !!c.saveData, net: c.effectiveType, mbps: c.downlink, memory: navigator.deviceMemory, tiles: document.querySelectorAll(".it").length, playing: GP.on.size, video: { live: VID.live(), good: VID.good, bad: VID.bad, off: VID.off, why: VID.why }, gifs: { ok: GP.ok, fail: GP.fail }, black: L };
  try { const p = "contents/phone-picks/diag.json", r = await gh(p), sha = r.ok ? (await r.json()).sha : undefined; await gh(p, { method: "PUT", body: JSON.stringify({ message: "phone report", content: btoa(unescape(encodeURIComponent(JSON.stringify(body, null, 1)))), ...(sha ? { sha } : {}) }) }); } catch (e) {} },
  look() { if (document.hidden || !LS.get("tok", "") || $("libv").classList.contains("on")) { DIAG.blank.clear(); return; } DIAG.tick++; const now = Date.now(), L = [];
    for (const d of ORD.near) if (!ORD.dist(d) && d._im.src === BLANK && !(d._vid && d._vid._ok)) { if (!DIAG.blank.has(d)) DIAG.blank.set(d, now); else if (now - DIAG.blank.get(d) > 6000) L.push({ gif: d._anim || "", loading: d._sl || 0, tries: d._fail || 0, why: d._why || "", video: d._vid ? [d._vid.readyState, d._vid.networkState, d._vid.paused] : null }); }
    for (const d of DIAG.blank.keys()) if (!d.isConnected || d._im.src !== BLANK) DIAG.blank.delete(d);
    if (L.length > 2 && now - DIAG.sent > 9e5) DIAG.send("black tiles", L.slice(0, 12)); else if (DIAG.tick === 15 && LS.get("diagB", "") !== BUILD) DIAG.send("first run of this version", L.slice(0, 12)); } };
setInterval(() => DIAG.look(), 2000);
