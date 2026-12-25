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
            st=await g.evaluate("typeof EYE=='undefined'?'':JSON.stringify({eye:EYE.state,why:EYE.why,looked:LIKE.tested,passed:LIKE.passed,slack:LIKE.slack,kinds:LIKE.M.length,twins:LIKE.twins,err:LIKE.err,top:[...LIKE.src.values()].filter(s=>s.n).sort((a,b)=>b.p-a.p).slice(0,6).map(s=>s.k+':'+s.q+' '+s.p+'/'+s.n)})")
            json.dump(R,open(f"{O}/{n}.json","w")); print(n,len(R),"shown |",await g.inner_text("#status"),"|",st,flush=True); await g.screenshot(path=f"{O}/{n}-b.png")
        if CMP:
            for i in json.load(open(O+"/../q.json")): await run(i,f"(()=>{{const e=LB.lib.find(x=>x.fp=='{i}');document.getElementById('libv').classList.remove('on');LIKE.fromLib(e)}})()",30)
        else:
            tab=lambda t:g.click(f"#ltabs button:text-is('{t}')")
            await tab("Theme"); await g.wait_for_timeout(800); await g.screenshot(path=O+"/theme.png"); print("unsorted:",await g.locator(".cov").first.inner_text()); await g.locator(".cov").first.click(); await g.wait_for_timeout(1500); await g.screenshot(path=O+"/unsorted.png"); print(await g.inner_text("#linfo")); await g.click("#lun")
            await g.locator(".cov:has-text('Op art')").click(); await g.wait_for_timeout(1200); await g.screenshot(path=O+"/folder.png"); await run("folder","document.getElementById('llike').click()")
            await g.click("#libBtn"); await g.wait_for_timeout(1200); print("back in:",await g.inner_text("#linfo"))
            for i in range(4): await g.locator("#lgrid>div").nth(i).click(position={"x":30,"y":30})
            await g.wait_for_timeout(2500); await g.screenshot(path=O+"/picked.png"); await run("picked","document.getElementById('lmore').click()",25)
            h=await g.evaluate("[pending.length,LIKE.no.length]"); await g.evaluate("scrollTo(0,0)"); await g.wait_for_timeout(500); await g.locator(".it .x").first.click(); print("× remembered:",h,await g.evaluate("LIKE.no.length"))
            await g.click("#libBtn"); await g.wait_for_timeout(800); await g.click("#lboard"); await g.wait_for_timeout(2500); await g.screenshot(path=O+"/board.png"); await run("board","document.getElementById('blike').click()",20)
            print("wide",await g.evaluate("document.documentElement.scrollWidth"))
        print("errors",er[:6]); await b.close()
asyncio.run(main())
