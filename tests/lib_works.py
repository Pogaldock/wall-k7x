# lib still does everything: search, no-artist filter, picking, more-like-this and back, moving GIFs, new picks arriving, offline.
import asyncio,json,sys,os,hashlib,urllib.parse as U
from playwright.async_api import async_playwright
CF=sys.argv[1]+"/"; extra={}
def J(d): return json.dumps([{"name":f,"type":"file","sha":hashlib.sha1(open(CF+d+"/"+f,"rb").read()).hexdigest()} for f in sorted(os.listdir(CF+d)) if os.path.isfile(CF+d+"/"+f)]+[{"name":n,"type":"file","sha":n} for n in extra if d.endswith("inbox")])
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[2]); c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); down=[0]
        async def api(r):
            u=U.unquote(U.urlparse(r.request.url).path).split("/contents/")[-1]; f=CF+u; h={"access-control-allow-origin":"*"}
            if down[0]: return await r.abort()
            if r.request.method!="GET": return await r.fulfill(status=500,body="{}",headers=h)
            if os.path.basename(u) in extra: return await r.fulfill(status=200,body=extra[os.path.basename(u)],headers=h)
            if os.path.isdir(f): await r.fulfill(status=200,body=J(u),headers=h)
            elif os.path.isfile(f): await r.fulfill(status=200,body=open(f,"rb").read(),headers=h)
            else: await r.fulfill(status=404,body="{}",headers=h)
        await c.route("https://api.github.com/**",api); await c.add_init_script("localStorage.setItem('tok','\"t\"');localStorage.setItem('mode','\"foryou\"')")
        g=await c.new_page(); er=[]; g.on("pageerror",lambda e:er.append(str(e)[:200])); await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(7000); await g.click("#libBtn"); await g.wait_for_selector("#lgrid>div")
        n=lambda:g.locator("#lgrid>div").count(); info=lambda:g.inner_text("#linfo")
        await g.fill("#lq","skull"); await g.wait_for_timeout(1200); print("search:",await info(),"tiles",await n()); await g.fill("#lq",""); await g.wait_for_timeout(600)
        await g.click("#lun"); await g.wait_for_timeout(400); print("no artist:",await info()); await g.click("#lun"); await g.wait_for_timeout(400)
        for i in(2,5): await g.locator("#lgrid>div").nth(i).click(position={"x":40,"y":40})
        print("picked:",await g.inner_text("#lcount"),await g.evaluate("[...document.querySelectorAll('#lgrid>div.on')].map(d=>d.dataset.n)")); await g.click("#lclear")
        for _ in range(300):
            if not await g.evaluate("(()=>{const l=document.getElementById('lgrid');l.scrollBy(0,5000);return LB.i<LB.list.length})()"): break
            await g.wait_for_timeout(60)
        print("reaches the end:",await n(),"tiles; videos alive",await g.evaluate("document.querySelectorAll('#lgrid video').length"))
        y=await g.evaluate("lgrid.scrollTop=9000,lgrid.scrollTop"); await g.wait_for_timeout(500); await g.locator("#lgrid>div .m").nth(await g.evaluate("[...lgrid.children].findIndex(d=>d.getBoundingClientRect().top>300)")).click(); await g.wait_for_timeout(3500); print("like:",await g.inner_text("#status")); await g.click("#libBtn"); await g.wait_for_timeout(500); print("back at",y,"->",await g.evaluate("lgrid.scrollTop"))
        i=await g.evaluate("LB.list.findIndex(e=>/tumblr/.test(e.img)&&/gif$/i.test(e.img))"); await g.evaluate(f"lgrid.children[{i}].scrollIntoView()"); await g.wait_for_timeout(3000); print("Tumblr GIF tile",i,"moving:",await g.evaluate(f"(()=>{{const v=lgrid.children[{i}].querySelector('video');return v?[v.readyState,!v.paused,v.src.slice(-20)]:lgrid.children[{i}].querySelector('img').src.slice(-30)}})()"))
        extra["9999.json"]=json.dumps([{"img":"https://live.staticflickr.com/1/zz_test.jpg","src":"Flickr","credit":"T","title":"new one","q":"x","t":"2027-01-01T00:00:00Z","tags":[]}]); await g.click("#lclose"); await g.evaluate("LB.at=0;LB.top=undefined"); await g.click("#libBtn"); await g.wait_for_timeout(2500); print("new pick:",await info(),"| first:",await g.evaluate("LB.lib[0].title"))
        down[0]=1; await g.reload(); await g.wait_for_timeout(1500); await g.click("#libBtn"); await g.wait_for_timeout(1500); print("GitHub unreachable:",await info(),"tiles",await n(),"errors",er); await b.close()
asyncio.run(main())
