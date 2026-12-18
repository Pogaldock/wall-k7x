"""Ready-made small looping videos for Are.na GIFs (the wall plays these instead of the GIF: ~10-20x lighter, smooth).
  python tools/gifv.py <list of Are.na GIF urls or block ids, one per line>     -> gifv/<id>.mp4 + gifv/index.json
Source: Are.na's image service (360px animated copy), then H.264 360px, no sound, starts instantly (faststart)."""
import base64, json, os, re, subprocess, sys, tempfile, urllib.request
from concurrent.futures import ThreadPoolExecutor
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gifv"); os.makedirs(OUT, exist_ok=True)
IDX = os.path.join(OUT, "index.json"); index = json.load(open(IDX)) if os.path.exists(IDX) else {}
def one(u):
    m = re.search(r"cloudfront\.net/(\d+)/(original_[^?]+)", u)
    if not m: return None
    bid = m[1]
    if bid in index: return None
    for w in (360, 240):
        src = "https://images.are.na/" + base64.b64encode(json.dumps({"bucket": "arena_images", "key": f"{bid}/{m[2]}", "edits": {"resize": {"width": w, "fit": "inside", "withoutEnlargement": True}}}).encode()).decode()
        try:
            data = urllib.request.urlopen(urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()
            with tempfile.NamedTemporaryFile(suffix=".gif", delete=False) as f: f.write(data); g = f.name
            out = os.path.join(OUT, f"{bid}.mp4")
            r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", g, "-movflags", "+faststart", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "27",
                                "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", out], capture_output=True, text=True)
            os.remove(g)
            if r.returncode == 0 and os.path.getsize(out) > 0: return bid, f"{bid}.mp4", len(data), os.path.getsize(out)
        except Exception as e: pass
    return None
urls = [l.strip() for l in open(sys.argv[1]) if l.strip()]
urls = [u if u.startswith("http") else None for u in urls]; urls = [u for u in urls if u]
done = 0; gb = vb = 0
with ThreadPoolExecutor(6) as ex:
    for r in ex.map(one, urls):
        if r: index[r[0]] = r[1]; gb += r[2]; vb += r[3]; done += 1
json.dump(index, open(IDX, "w"), separators=(",", ":"))
print(f"{done} new videos ({gb/1e6:.1f} MB of GIF -> {vb/1e6:.1f} MB of video); {len(index)} ready in total")
