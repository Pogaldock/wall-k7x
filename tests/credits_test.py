# Needs: python3 -m http.server 8770 in the repo. Taps live images of every source and prints the credit that gets saved; then opens lib with real records.
import asyncio,json,sys,collections
from playwright.async_api import async_playwright
CF=sys.argv[1]; LIB=open(CF+"/phone-picks/library.jsonl",encoding="utf-8-sig").read().strip().split("\n")[-400:]; CR=open(CF+"/phone-picks/credits.json").read()
async def m():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path="/usr/bin/google-chrome"); c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); g=await c.new_page(); errs=[]; g.on("pageerror",lambda e:errs.append(str(e)))
        await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(2500)
        for name,js in dict(flickr="S.flickr.fetch('x-ray',1,{})",tumblr="S.tumblr.fetch('hagiharatakuya',1,{})",tumblr_reblogs="S.tumblr.fetch('zegalba',1,{})",wellcome="S.wellcome.fetch('william blake',1,{})",archive="S.archive.fetch('poster',1,{})",arena="S.board.fetch('no-flash-pls',1,{})",feed="POOL.all().then(()=>[...POOL.by.values()].filter(x=>x.src!='Tumblr').slice(0,60).map(POOL.norm))").items():
            r=await g.evaluate("async()=>{try{const L=await "+js+";queue.length=0;const out=[];for(const it of L.slice(0,40)){const d=card(it);out.push([d.querySelector('.s').textContent,who(it)])}const d=card(L[0]);d.onclick();return {n:L.length,named:out.filter(o=>o[1].artist).length,ex:out.slice(0,3),saved:queue[0]}}catch(e){return String(e)}}"); print("\n##",name,json.dumps(r,ensure_ascii=False)[:1500] if isinstance(r,dict) else r)
        async def api(r):
            u=r.request.url; await r.fulfill(status=200,body="\n".join(LIB) if "library.jsonl" in u else CR if "credits.json" in u else "[]",headers={"access-control-allow-origin":"*"})
        await g.route("https://api.github.com/**",api); await g.evaluate("queue.length=0;save();localStorage.setItem('tok',JSON.stringify('test'))"); await g.reload(); await g.wait_for_timeout(1500); await g.click("#libBtn"); await g.wait_for_timeout(5000); await g.screenshot(path="/tmp/ph/lib_credit.png")
        print("\nlib:",await g.inner_text("#lun")); n=await g.locator("#lgrid div").count(); await g.click("#lun"); await g.wait_for_timeout(800); print(n,"->",await g.locator("#lgrid div").count(),await g.inner_text("#lun")); await g.click("#lun"); await g.locator("#lgrid div").nth(1).click(); await g.wait_for_timeout(300); print("tap says:",await g.inner_text("#toast")); print("errors",errs); await b.close()
asyncio.run(m())
