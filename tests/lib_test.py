# How long until lib shows pictures? Real library files, a pretend GitHub with phone-like delay (300 ms), 20 Mbps.
# Needs: python3 -m http.server 8770. Usage: lib_test.py <clip-fetch folder> <chrome path>
import asyncio,json,sys,os,io,time,hashlib,urllib.parse as U
from playwright.async_api import async_playwright
from PIL import Image,ImageStat
CF=sys.argv[1]+"/"; J=lambda d:json.dumps([{"name":f,"type":"file","sha":hashlib.sha1(open(CF+d+"/"+f,"rb").read()).hexdigest()} for f in sorted(os.listdir(CF+d)) if os.path.isfile(CF+d+"/"+f)])
BOX="[...document.querySelectorAll('#lgrid>div')].map(d=>{const r=d.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,(d.querySelector('img')||{}).src]}).filter(r=>r[1]<innerHeight-60&&r[3]>230)"
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[2]); c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); calls=[]
        async def api(r):
            u=U.unquote(U.urlparse(r.request.url).path).split("/contents/")[-1]; calls.append(u); await asyncio.sleep(.3); f=CF+u
            if os.path.isdir(f): await r.fulfill(status=200,body=J(u),headers={"access-control-allow-origin":"*"})
            elif os.path.isfile(f): await r.fulfill(status=200,body=open(f,"rb").read(),headers={"access-control-allow-origin":"*"})
            else: await r.fulfill(status=404,body="{}",headers={"access-control-allow-origin":"*"})
        await c.route("https://api.github.com/**",api); await c.add_init_script("localStorage.setItem('tok','\"test\"');localStorage.setItem('mode','\"foryou\"')")
        async def seen(g):
            B=await g.evaluate(BOX); im=Image.open(io.BytesIO(await g.screenshot(type="jpeg",quality=80))).convert("L"); k=im.width/384; bl=[]
            for l,t,r,bt,u in B:
                y0,y1=max(t+4,232),min(bt-44,826)
                if y1-y0<14: continue
                s=ImageStat.Stat(im.crop((int((l+3)*k),int(y0*k),int((r-4)*k),int(y1*k))))
                if s.stddev[0]<1.6 and abs(s.mean[0]-17)<5: bl.append(u)
            return len(B),bl
        async def openit(name,wait):
            g=await c.new_page(); er=[]; g.on("pageerror",lambda e:er.append(str(e)[:200])); s=await c.new_cdp_session(g); await s.send("Network.enable"); await s.send("Network.emulateNetworkConditions",{"offline":False,"latency":60,"downloadThroughput":20e6/8,"uploadThroughput":5e6/8})
            await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(wait); calls.clear(); t=time.time(); await g.click("#libBtn")
            try: await g.wait_for_function("document.querySelectorAll('#lgrid>div').length>8",timeout=90000)
            except Exception: print(name,"NEVER OPENED",er); return g,er
            a=time.time()-t; 
            while time.time()-t<60:
                n,bl=await seen(g)
                if n and len(bl)<=n*.1: break
                await g.wait_for_timeout(150)
            print(f"{name}: tiles after {a:.1f}s, 90% of pictures visible after {time.time()-t:.1f}s |",await g.inner_text("#linfo"),"| tiles built",await g.evaluate("document.querySelectorAll('#lgrid>div').length"),"| github calls",len(calls),"errors",er); return g,er
        g,_=await openit("first time ever, straight away",1500); await g.wait_for_timeout(9000); print("   later:",await g.inner_text("#linfo")); await g.close()
        g,er=await openit("next time",1500); T={k:[0,0] for k in(500,1500,3000)}; BL=[]
        for i in range(8):
            for _ in range(4): await g.evaluate("document.getElementById('lgrid').scrollBy(0,700)"); await g.wait_for_timeout(120)
            t=0
            for k in T: await g.wait_for_timeout(k-t); t=k; n,bl=await seen(g); T[k][0]+=n-len(bl); T[k][1]+=n; BL+=bl if k==3000 else []
        print("scrolling lib, visible after stopping:",", ".join(f"{k/1000}s {100*v[0]//max(1,v[1])}%" for k,v in T.items()),"errors",er); print("still blank at 3s:",[x[:90] for x in BL[:6]]); await g.screenshot(path="/tmp/ph/lib2.png"); await b.close()
asyncio.run(main())
