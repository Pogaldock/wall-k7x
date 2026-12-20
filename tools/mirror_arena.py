# Mirror of the Are.na boards the wall uses, as plain files on GitHub Pages.
# Why: Are.na (like Openverse) sits behind Cloudflare, which sometimes refuses the phone's shared 5G address; the wall
# then falls back to these files, which come from GitHub and never get refused. Runs daily on GitHub's free machines.
# Writes feed/index.json (boards: slug, title, length, terms that found it) and feed/ch/<slug>.json (first 100 blocks, slimmed).
import json, os, time, urllib.request, urllib.parse
UA = {"User-Agent": "SYMBIOZE-wall-mirror"}
T0 = time.time(); BUDGET = 20 * 60   # stop safely before the job's 30-minute limit, keeping what was copied
fails = 0
def get(u):
    global fails
    if time.time() - T0 > BUDGET or fails > 25: return None    # out of time, or Are.na is refusing this machine: keep the rest as is
    for i in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=15) as r: return json.load(r)
        except Exception as e:
            print("retry", u, e); time.sleep(3)
    fails += 1; return None
cfg = json.load(open("feed/terms.json"))
boards = {}
for slug in cfg["seeds"]: boards[slug] = {"slug": slug, "terms": ["surprise"]}
for t in cfg["terms"]:
    j = get("https://api.are.na/v2/search/channels?per=20&q=" + urllib.parse.quote(t)) or {}
    chs = [c for c in j.get("channels", []) if c.get("length", 0) >= 20 and c.get("status") != "private"]
    for c in sorted(chs, key=lambda c: -c["length"])[:6]:
        b = boards.setdefault(c["slug"], {"slug": c["slug"], "terms": []}); b["terms"].append(t)
    time.sleep(.4)
os.makedirs("feed/ch", exist_ok=True); keep = set()
for slug, b in boards.items():
    j = get(f"https://api.are.na/v2/channels/{slug}/contents?per=100&page=1")
    if not j: continue
    info = get(f"https://api.are.na/v2/channels/{slug}?per=1") or {}
    b["title"] = info.get("title") or slug; b["length"] = info.get("length", 0)
    out = []
    for x in j.get("contents", []):
        im = x.get("image")
        if not im: continue
        out.append({"id": x["id"], "title": x.get("title") or "", "description": (x.get("description") or "")[:300],
                    "source": {"url": (x.get("source") or {}).get("url"), "title": (x.get("source") or {}).get("title")} if x.get("source") else None,
                    "image": {"content_type": im.get("content_type"), "display": {"url": im["display"]["url"]}, "original": {"url": im["original"]["url"]}}})
    if out:
        json.dump({"contents": out}, open(f"feed/ch/{slug}.json", "w"), separators=(",", ":")); keep.add(slug)
    time.sleep(.4)
old = {}
try: old = {c["slug"]: c for c in json.load(open("feed/index.json"))["channels"]}
except Exception: pass
for slug in list(boards):   # boards that couldn't be refreshed this time keep their previous copy
    if slug not in keep and slug in old and os.path.exists(f"feed/ch/{slug}.json"): boards[slug] = old[slug]; keep.add(slug)
for slug, c in old.items():
    if slug not in boards and os.path.exists(f"feed/ch/{slug}.json"): boards[slug] = c; keep.add(slug)
idx = [b for b in boards.values() if b["slug"] in keep]
json.dump({"built": time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime()), "channels": idx}, open("feed/index.json", "w"), separators=(",", ":"))
print(len(idx), "boards mirrored")
