# How long do the pictures IN FRONT OF YOU take? Phone size, phone-like connection. Flicks down, stops, and counts what is showing.
# Needs: python3 -m http.server 8770 in the repo. Usage: onscreen_test.py /usr/bin/google-chrome
import asyncio,json,sys
from playwright.async_api import async_playwright
Q="""()=>{const v=[...document.querySelectorAll('.it')].filter(d=>{const r=d.getBoundingClientRect();return r.top<innerHeight-20&&r.bottom>100});
const ok=d=>(d._vid&&d._vid.isConnected&&d._vid.readyState>1)||(d._im.src.slice(0,5)!=='data:'&&d._im.naturalWidth>1);
const g=v.filter(d=>d._anim);return {n:v.length,ok:v.filter(ok).length,gifs:g.length,moving:g.filter(d=>(d._vid&&d._vid.isConnected&&d._vid.readyState>1)||(d._im.src===d._anim&&d._im.naturalWidth>1)).length}}"""
import io
from PIL import Image,ImageStat
BOX="""()=>[...document.querySelectorAll('.it')].map(d=>{const r=d.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,d._anim||d._im.src,d._im.complete,d._im.naturalWidth]}).filter(r=>r[1]<innerHeight-40&&r[3]>150)"""
async def seen(g):   # look at the actual pixels: a tile that is one flat dark colour is not showing anything
    B=await g.evaluate(BOX); im=Image.open(io.BytesIO(await g.screenshot(type="jpeg",quality=80))).convert("L"); k=im.width/384; blank=[]
    for l,t,r,b,u,c,w in B:
        x=im.crop((int((l+3)*k),int(max(t+38,125)*k),int((r-40)*k),int(min(b-20,830)*k))) if min(b-20,830)-max(t+38,125)>14 else None
        if x and ImageStat.Stat(x).stddev[0]<1.6 and abs(ImageStat.Stat(x).mean[0]-20)<4: blank.append((u,c,w))
    return len(B),blank
async def main():
    HARD={"":"","no autoplay":"HTMLMediaElement.prototype.play=function(){return Promise.reject(new DOMException('x','NotAllowedError'))};Object.defineProperty(HTMLMediaElement.prototype,'autoplay',{set(){},get(){return false}});Object.defineProperty(HTMLMediaElement.prototype,'preload',{set(){this.setAttribute('preload','none')}});","video never comes":"HANG"}
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[1]) if len(sys.argv)>1 else await p.chromium.launch()
        for name,init in(("for you",""),("GIFs only","localStorage.setItem('gifOnly','true')"))+tuple((k,"localStorage.setItem('gifOnly','true');"+v) for k,v in HARD.items() if k):
            c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); g=await c.new_page(); errs=[]; g.on("pageerror",lambda e:errs.append(str(e)[:200])); await g.add_init_script("localStorage.setItem('mode','\"foryou\"');"+init.replace("HANG",""))
            if "HANG" in init:
                async def hang(r): await asyncio.sleep(600)
                await c.route("**/*.mp4",hang)
            s=await c.new_cdp_session(g); await s.send("Network.enable"); await s.send("Network.emulateNetworkConditions",{"offline":False,"latency":60,"downloadThroughput":20e6/8,"uploadThroughput":5e6/8})
            await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(9000); T={k:[0,0,0,0] for k in(500,1500,3000,6000)}; P={k:[0,0] for k in T}; BL=[]
            for stop in range(8):
                for _ in range(4): await g.evaluate("scrollBy(0,innerHeight*.75)"); await g.wait_for_timeout(120)
                t=0
                for k in T:
                    await g.wait_for_timeout(k-t); t=k; r=await g.evaluate(Q)
                    for i,a in enumerate(("ok","n","moving","gifs")): T[k][i]+=r[a]
                    n,bl=await seen(g); P[k][0]+=n-len(bl); P[k][1]+=n; BL+=[(k,)+x for x in bl]
            print(name,"REALLY VISIBLE:",", ".join(f"{k/1000}s {100*v[0]//max(1,v[1])}%" for k,v in P.items()),"| showing on screen after stopping:",", ".join(f"{k/1000}s {100*v[0]//max(1,v[1])}%" for k,v in T.items()),"| GIFs moving:",", ".join(f"{k/1000}s {100*v[2]//max(1,v[3])}%" for k,v in T.items()),"| tiles",T[6000][1],"errors",errs[:2])
            json.dump(BL,open("/tmp/ph/blank_"+name.split()[0]+".json","w"))
            await g.screenshot(path="/tmp/ph/on_"+name.split()[0]+".png"); await c.close()
        await b.close()
asyncio.run(main())
