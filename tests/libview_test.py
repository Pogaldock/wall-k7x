# The organised library: every view, search, colours, map, picking, boards, random, PNG. Real files, pretend GitHub.
# Usage (http.server 8770 running): libview_test.py <clip-fetch folder> <chrome> <out folder>
import asyncio,json,sys,os,hashlib,urllib.parse as U
from playwright.async_api import async_playwright
CF=sys.argv[1]+"/"; O=sys.argv[3]; put={}
def J(d): return json.dumps([{"name":f,"type":"file","sha":hashlib.sha1(open(CF+d+"/"+f,"rb").read()).hexdigest()} for f in sorted(os.listdir(CF+d)) if os.path.isfile(CF+d+"/"+f)])
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[2]); c=await b.new_context(viewport={"width":384,"height":780},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True,accept_downloads=True)
        async def api(r):
            u=U.unquote(U.urlparse(r.request.url).path).split("/contents/")[-1]; f=CF+u; h={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"}
            if r.request.method=="PUT": put[u]=r.request.post_data; return await r.fulfill(status=200,body="{}",headers=h)
            if os.path.isdir(f): await r.fulfill(status=200,body=J(u),headers=h)
            elif os.path.isfile(f): await r.fulfill(status=200,body=open(f,"rb").read(),headers=h)
            else: await r.fulfill(status=404,body="{}",headers=h)
        await c.route("https://api.github.com/**",api); await c.add_init_script("localStorage.setItem('tok','\"t\"');localStorage.setItem('mode','\"foryou\"')")
        g=await c.new_page(); er=[]; g.on("pageerror",lambda e:er.append(str(e)[:300])); g.on("dialog",lambda d:asyncio.ensure_future(d.accept("skulls and light" if d.type=="prompt" else ""))); await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(9000); n=[0]
        async def shot(t,w=1800): await g.wait_for_timeout(w); n[0]+=1; await g.screenshot(path=f"{O}/v{n[0]:02d}.png"); print(n[0],t,"|",await g.inner_text("#linfo") if await g.is_visible("#linfo") else "")
        tab=lambda t:g.click(f"#ltabs button:text-is('{t}')")
        await g.click("#libBtn"); await shot("theme",3500); await tab("Content"); await shot("content"); await tab("Vibe"); await shot("vibe"); await tab("Colour"); await shot("colour")
        await tab("Content"); await g.locator(".cov:has-text('Hands')").click(); await shot("hands"); await g.click("#ldots button[aria-label=blue]"); await shot("hands blue"); await g.click("#ldots button[aria-label=blue]")
        await g.locator("#lgrid>div").nth(1).click(position={"x":30,"y":30}); a=await g.inner_text("#linfo"); await g.click("#lnot"); await g.wait_for_timeout(500); print("  not here:",a,"->",await g.inner_text("#linfo"),"saved",list(put)); await g.click("#lun")
        await tab("Newest"); await g.fill("#lq","snak"); await shot("typing",900); await g.fill("#lq","lonely"); await shot("lonely"); await g.fill("#lq",""); await g.wait_for_timeout(500); await tab("Map"); await shot("map",3500)
        await g.mouse.move(190,450)
        for _ in range(9): await g.mouse.wheel(0,-240)
        await shot("map zoomed",3500); await g.mouse.click(190,450); await g.wait_for_timeout(600); print("  map pick:",await g.inner_text("#lcount")); await g.click("#lclear")
        await tab("Theme"); await g.locator(".cov:has-text('Op art')").click(); await g.wait_for_timeout(800); await g.click("#lnew")
        for i in range(7): await g.locator("#lgrid>div").nth(i).click(position={"x":30,"y":30})
        await shot("picking"); await g.click("#lboard"); await shot("board",3500); await g.click("#bshape"); await shot("full shapes",2500); await g.click("#btitle"); await g.wait_for_timeout(200); print("  name:",await g.inner_text("#btitle"))
        await g.click("#bshape"); 
        async with g.expect_download(timeout=90000) as dl: await g.click("#bpng")
        d=await dl.value; await d.save_as(O+"/board.png"); print("  png:",d.suggested_filename,await g.evaluate("BD.last"))
        await g.click("#bclose"); await g.click("#lun"); await g.click("#lrnd"); await g.click("#rnums button:text-is('30')"); await shot("random",500); await g.click("#rgo"); await shot("30 random",4000)
        await g.mouse.click(80,250); await g.wait_for_timeout(500); await g.click("#broll"); await shot("rolled",3500); await g.click("#bkeep"); await g.click("#bclose"); await tab("Boards"); await shot("boards"); await g.wait_for_timeout(2500); print("  saved to repo:",list(put),"wide",await g.evaluate("document.documentElement.scrollWidth"),"errors",er); await b.close()
asyncio.run(main())
