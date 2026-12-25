# How fast a group opens and whether non-stop scrolling runs dry. Usage: SECS=60 STEP=900 scroll_test.py <clip-fetch folder> <chrome> <out folder> <port>
# "More like this" for one picture, a folder, picked pictures and a board. Real files and real sites, pretend GitHub.
# Usage: like_test.py <clip-fetch folder> <chrome> <out folder> <port> [compare]   (http.server running on that port)
import asyncio,json,sys,os,hashlib,urllib.parse as U
from playwright.async_api import async_playwright
CF=sys.argv[1]+"/"; O=sys.argv[3]; PORT=sys.argv[4]; CMP="compare" in sys.argv
def J(d): return json.dumps([{"name":f,"type":"file","sha":hashlib.sha1(open(CF+d+"/"+f,"rb").read()).hexdigest()} for f in sorted(os.listdir(CF+d)) if os.path.isfile(CF+d+"/"+f)])
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[2]); c=await b.new_context(viewport={"width":384,"height":780},device_scale_factor=1.5,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True)
        async def api(r):
            u=U.unquote(U.urlparse(r.request.url).path).split("/contents/")[-1]; f=CF+u; h={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"}
            if os.path.isdir(f): await r.fulfill(status=200,body=J(u),headers=h)
            elif os.path.isfile(f): await r.fulfill(status=200,body=open(f,"rb").read(),headers=h)
            else: await r.fulfill(status=404,body="{}",headers=h)
        await c.route("https://api.github.com/**",api); await c.add_init_script("localStorage.setItem('tok','\"t\"');localStorage.setItem('mode','\"foryou\"')")
        g=await c.new_page(); er=[]; g.on("pageerror",lambda e:er.append(str(e)[:300])); g.on("console",lambda m:er.append(m.text[:200]) if m.type=="error" and "ERR_" not in m.text and "status of" not in m.text else None); await g.goto(f"http://localhost:{PORT}/index.html"); await g.wait_for_timeout(4000)
        await g.click("#libBtn"); await g.wait_for_function("LB.lib&&LOOK.d",timeout=60000); await g.wait_for_timeout(1500)
        async def run(n,js,secs=40):
            await g.evaluate(js); await g.wait_for_timeout(3500); await g.screenshot(path=f"{O}/{n}-a.png"); t=3.5
            while t<secs: await g.evaluate("scrollBy(0,900)"); await g.wait_for_timeout(1500); t+=1.5
            R=await g.evaluate("[...document.querySelectorAll('.it')].map(d=>({s:d._still.slice(0,5)=='data:'?d._ff:d._still,c:d.querySelector('.s').textContent}))")
            st=await g.evaluate("typeof EYE=='undefined'?'':JSON.stringify({eye:EYE.state,why:EYE.why,looked:LIKE.tested,passed:LIKE.passed,slack:LIKE.slack,groups:LIKE.C.length,err:LIKE.err,top:[...LIKE.src.values()].filter(s=>s.n).sort((a,b)=>b.p-a.p).slice(0,6).map(s=>s.k+':'+s.q+' '+s.p+'/'+s.n)})")
            json.dump(R,open(f"{O}/{n}.json","w")); print(n,len(R),"shown |",await g.inner_text("#status"),"|",st,flush=True); await g.screenshot(path=f"{O}/{n}-b.png")
        if CMP:
            for i in json.load(open(O+"/../q.json")): await run(i,f"(()=>{{const e=LB.lib.find(x=>x.fp=='{i}');document.getElementById('libv').classList.remove('on');LIKE.fromLib(e)}})()",30)
        else:
            import os as _o
            for n,js in json.load(open("tests/scroll_runs.json")): 
                import time as _t; t0=_t.time(); await g.evaluate(js); first=full=None
                while _t.time()-t0<20:
                    c=await g.evaluate("(()=>{const V=[...document.querySelectorAll('.it')].filter(d=>d.getBoundingClientRect().top<innerHeight);return [V.length,V.filter(d=>{const i=d.querySelector('img');return i&&i.complete&&i.naturalWidth>0}).length,document.body.offsetHeight>innerHeight]})()")
                    if c[0] and first is None: first=_t.time()-t0
                    if c[2] and c[0]>8 and c[1]>=c[0]*.9: full=_t.time()-t0; break
                    await g.wait_for_timeout(100)
                print(n,'first tiles',first and round(first,1),'s | screen full of loaded pictures',full and round(full,1),'s | stock',await g.evaluate("STOCK.n+' in '+STOCK.S.length"),'| ready',await g.evaluate("LIKE.sq.length")); await g.screenshot(path=f'{O}/{n}-first.png')
                log=[]; dry=0; T=_t.time(); import os as _o2
                while _t.time()-T<int(_o2.environ.get("SECS","60")):
                    r=await g.evaluate("(()=>{const y=innerHeight+scrollY,b=Math.min(...[...document.querySelectorAll('.col')].map(c=>c.getBoundingClientRect().bottom+scrollY).filter(x=>x>0));scrollBy(0,innerHeight*.9);return [document.querySelectorAll('.it').length,Math.round((b-y)/innerHeight*10)/10,LIKE.sq.length,LIKE.passed]})()"); log.append([round(_t.time()-T,1)]+r)
                    if r[1]<0.2: dry+=1
                    await g.wait_for_timeout(int(_o2.environ.get("STEP","900")))
                print(n,'scrolling a full screen every',_o2.environ.get("STEP","900"),'ms:',len(log),'screens, waited at the bottom',dry,'times | [s, shown, screens ready below, stock left, live finds]',log[::max(1,len(log)//10)]); await g.screenshot(path=f'{O}/{n}-deep.png')
                R=await g.evaluate("[...document.querySelectorAll('.it')].map(d=>({s:d._still.slice(0,5)=='data:'?d._ff:d._still}))"); json.dump(R,open(f"{O}/{n}.json","w"))
        print("errors",er[:6]); await b.close()
asyncio.run(main())
