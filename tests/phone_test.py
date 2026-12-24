# Run before every push (needs: python3 -m http.server 8770 in the repo, playwright). Phone-size run through each mode and each
# way it used to break: bad keys, Are.na refusing, no GitHub key, a source hanging.
import asyncio,sys,json
from playwright.async_api import async_playwright
OUT=sys.argv[1] if len(sys.argv)>1 else "/tmp"
async def page(p,b,init="",routes=()):
    c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); pg=await c.new_page(); pg.errs=[]
    pg.on("pageerror",lambda e:pg.errs.append(str(e)[:300])); 
    for u,f in routes: await pg.route(u,f)
    await pg.add_init_script(init); return pg
Q="""()=>{const c={};document.querySelectorAll('.it .s').forEach(s=>{const k=s.textContent.split(' · ')[0];c[k]=(c[k]||0)+1});const v=[...document.querySelectorAll('.it')].filter(d=>{const r=d.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0});return {cards:document.querySelectorAll('.it').length,src:c,onscreen:v.length,loaded:v.filter(d=>(d._vid&&d._vid.readyState>1)||d._im.naturalWidth>1).length,status:document.getElementById('status').textContent,more:document.getElementById('more').textContent}}"""
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(**({"executable_path":sys.argv[2]} if len(sys.argv)>2 else {})); U="http://localhost:8770/index.html"
        async def show(n,pg,w=0): 
            await pg.wait_for_timeout(w); r=await pg.evaluate(Q); print(n,json.dumps(r,ensure_ascii=False),"ERRORS" if pg.errs else "",pg.errs[:3]); await pg.screenshot(path=f"{OUT}/{n}.png")
        pg=await page(p,b); await pg.goto(U); await show("1_open_3s",pg,3000); await show("1_open_8s",pg,5000)
        for _ in range(12): await pg.evaluate("scrollBy(0,2500)"); await pg.wait_for_timeout(900)
        await show("2_foryou_scrolled",pg,1500)
        await pg.evaluate("scrollTo(0,0)"); await pg.wait_for_timeout(2500); await show("2b_back_at_top",pg)
        await pg.evaluate("document.querySelector('.it .m').click()"); await show("3_like",pg,6000)
        await pg.tap("#sur"); await show("4_surprise",pg,7000)
        await pg.fill("#q","skull"); await pg.tap("#go"); await show("5_search_skull",pg,8000)
        await pg.tap("#fy"); await pg.wait_for_timeout(2500); await pg.tap("#gif"); await show("6_gif",pg,7000)
        async def r429(r): await r.fulfill(status=429,headers={"Retry-After":"20","Access-Control-Allow-Origin":"*"},body="{}")
        async def hang(r): await asyncio.sleep(25); await r.abort()
        pg=await page(p,b,"localStorage.setItem('mode','\"surprise\"')",[("**/api.are.na/**",r429),("**/api.openverse.org/**",r429),("**/archive.org/**",hang)]); await pg.goto(U); await show("7_arena_flickr_refuse_archive_hangs",pg,8000)
        pg=await page(p,b,"localStorage.setItem('arenaKey','\"bad\"');localStorage.setItem('tok','\"bad\"')"); await pg.goto(U); await pg.wait_for_timeout(1500); await pg.tap("#gear"); await pg.wait_for_timeout(5000); print("keys:",(await pg.inner_text("#keys")).replace("\n"," | ")); await show("8_settings",pg)
        await b.close()
asyncio.run(main())
