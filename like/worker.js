// Looks at images on the phone. In: {id, urls}. Out: {id, i, z} per image (z = 192 numbers, or null when it could not be read).
import * as ort from "./ort.wasm.bundle.min.mjs";
const V = "eye2", D = 192;
async function file(n) { const c = await caches.open("like").catch(() => null), k = n + "?" + V, h = c && await c.match(k); if (h) return h.arrayBuffer(); const r = await fetch(n); if (!r.ok) throw new Error(n + " " + r.status); const b = await r.arrayBuffer(); if (c) c.put(k, new Response(b)).catch(() => {}); return b; }
const ready = (async () => {
  const [m, w, a] = await Promise.all([file("eye.onnx"), file("ort-wasm-simd-threaded.wasm"), file("map.bin")]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = w; return { s: await ort.InferenceSession.create(m, { executionProviders: ["wasm"] }), A: new Float32Array(a) };
})();
ready.then(() => { postMessage({ ready: 1 }); caches.open("like").then(async c => { for (const k of await c.keys()) if (!k.url.endsWith("?" + V)) c.delete(k); }).catch(() => {}); }, e => postMessage({ fail: String(e.message || e) }));
const can = s => { const c = new OffscreenCanvas(s, s), g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; return g; }, G = can(224), S = can(48);
const px = (g, s, im) => { g.fillStyle = "#fff"; g.fillRect(0, 0, s, s); g.drawImage(im, 0, 0, s, s); return g.getImageData(0, 0, s, s).data; };
const lin = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }), f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116, cl = (v, m) => v < 0 ? 0 : v > m ? m : v;
function colour(d) { const h = new Float32Array(245), n = d.length / 4; for (let i = 0; i < d.length; i += 4) { const r = lin[d[i]], g = lin[d[i + 1]], b = lin[d[i + 2]], x = f((.4124564 * r + .3575761 * g + .1804375 * b) / .95047), y = f(.2126729 * r + .7151522 * g + .072175 * b), z = f((.0193339 * r + .119192 * g + .9503041 * b) / 1.08883);
    h[cl(Math.floor((116 * y - 16) / 20), 4) * 49 + cl(Math.floor((500 * (x - y) + 98) / 28), 6) * 7 + cl(Math.floor((200 * (y - z) + 98) / 28), 6)]++; } return h.map(v => Math.sqrt(v / n)); }
const mu = [.4815, .4578, .4082], sd = [.2686, .2613, .2758];
async function look(im) {
  const { s, A } = await ready, d = px(G, 224, im), t = new Float32Array(3 * 224 * 224), N = 224 * 224; for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) t[c * N + i] = (d[i * 4 + c] / 255 - mu[c]) / sd[c];
  const e = (await s.run({ pixel_values: new ort.Tensor("float32", t, [1, 3, 224, 224]) })).image_embeds.data, h = colour(px(S, 48, im)); let q = 0; for (const v of e) q += v * v; q = Math.sqrt(q) || 1;
  const o = A.slice(757 * D); for (let i = 0; i < 757; i++) { const v = i < 512 ? e[i] / q : h[i - 512]; if (v) for (let j = 0; j < D; j++) o[j] += v * A[i * D + j]; } let n = 0; for (const v of o) n += v * v; n = Math.sqrt(n) || 1; return o.map(v => v / n);
}
let line = Promise.resolve(), stop = 0;   // pictures are fetched several at a time, looked at one by one
onmessage = ({ data: m }) => { if ("stop" in m) { stop = m.stop; return; } const L = m.urls.map((u, i) => [u, m.at ? m.at[i] : i]); const go = async () => { for (let t; (t = L.shift());) { let im = null; if (m.id > stop) try { const r = await fetch(t[0], { signal: AbortSignal.timeout(12000), referrerPolicy: "no-referrer" }); if (r.ok) im = await createImageBitmap(await r.blob()); } catch (e) {}
    await (line = line.then(async () => { let z = null; if (im && m.id > stop) try { z = await look(im); } catch (e) {} if (im) im.close(); postMessage({ id: m.id, i: t[1], z }); })); } }; for (let i = 0; i < 8; i++) go(); };
