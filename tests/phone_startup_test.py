# Run before every push: phone-like start (a saved search loading slowly) then tap surprise. Needs: python3 -m http.server 8770 in the repo.
# Caught: the startup search crashing the loader before the surprise feed existed (every button "did nothing").
import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={"width":384,"height":832},is_mobile=True,has_touch=True)
        errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)[:200]))
        # slow every Flickr/Openverse answer by 8 s, like a busy phone connection
        async def slow(route):
            await asyncio.sleep(8); await route.continue_()
        await pg.route("**/api.openverse.org/**", slow)
        await pg.add_init_script("localStorage.setItem('lastQ', JSON.stringify('film'))")
        await pg.goto("http://localhost:8770/index.html"); await pg.wait_for_timeout(800)
        await pg.fill("#q","film"); await pg.tap("#go"); await pg.wait_for_timeout(300)
        await pg.tap("#sur"); await pg.wait_for_timeout(14000)
        print('cards after surprise tap',await pg.evaluate("document.querySelectorAll('.it').length"),'errors',errs)
        await b.close()
asyncio.run(main())
