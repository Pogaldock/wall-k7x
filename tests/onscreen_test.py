# How long do the pictures IN FRONT OF YOU take? Phone size, phone-like connection. Flicks down, stops, and counts what is showing.
# Needs: python3 -m http.server 8770 in the repo. Usage: onscreen_test.py /usr/bin/google-chrome
import asyncio,json,sys
from playwright.async_api import async_playwright
Q="""()=>{const v=[...document.querySelectorAll('.it')].filter(d=>{const r=d.getBoundingClientRect();return r.top<innerHeight-20&&r.bottom>100});
const ok=d=>(d._vid&&d._vid.isConnected&&d._vid.readyState>1)||(d._im.src.slice(0,5)!=='data:'&&d._im.naturalWidth>1);
const g=v.filter(d=>d._anim);return {n:v.length,ok:v.filter(ok).length,gifs:g.length,moving:g.filter(d=>(d._vid&&d._vid.isConnected&&d._vid.readyState>1)||(d._im.src===d._anim&&d._im.naturalWidth>1)).length}}"""
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[1]) if len(sys.argv)>1 else await p.chromium.launch()
        for name,init in(("for you",""),("GIFs only","localStorage.setItem('gifOnly','true')")):
            c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); g=await c.new_page(); errs=[]; g.on("pageerror",lambda e:errs.append(str(e)[:200])); await g.add_init_script("localStorage.setItem('mode','\"foryou\"');"+init)
            s=await c.new_cdp_session(g); await s.send("Network.enable"); await s.send("Network.emulateNetworkConditions",{"offline":False,"latency":60,"downloadThroughput":20e6/8,"uploadThroughput":5e6/8})
            await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(9000); T={k:[0,0,0,0] for k in(500,1500,3000,6000)}
            for stop in range(8):
                for _ in range(4): await g.evaluate("scrollBy(0,innerHeight*.75)"); await g.wait_for_timeout(120)
                t=0
                for k in T:
                    await g.wait_for_timeout(k-t); t=k; r=await g.evaluate(Q)
                    for i,a in enumerate(("ok","n","moving","gifs")): T[k][i]+=r[a]
            print(name,"| showing on screen after stopping:",", ".join(f"{k/1000}s {100*v[0]//max(1,v[1])}%" for k,v in T.items()),"| GIFs moving:",", ".join(f"{k/1000}s {100*v[2]//max(1,v[3])}%" for k,v in T.items()),"| tiles",T[6000][1],"errors",errs[:2])
            await g.screenshot(path="/tmp/ph/on_"+name.split()[0]+".png"); await c.close()
        await b.close()
asyncio.run(main())
