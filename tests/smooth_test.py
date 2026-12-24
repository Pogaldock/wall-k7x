# Scroll smoothness with the processor slowed 4x (roughly a phone on battery saver). Usage: smooth_test.py /usr/bin/google-chrome
import asyncio,sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=sys.argv[1]); c=await b.new_context(viewport={"width":384,"height":832},device_scale_factor=2,is_mobile=True,has_touch=True,service_workers="block",ignore_https_errors=True); g=await c.new_page(); await g.add_init_script("localStorage.setItem('mode','\"foryou\"');localStorage.setItem('gifOnly','true');window.LT=[];new PerformanceObserver(l=>l.getEntries().forEach(e=>LT.push(e.duration))).observe({entryTypes:['longtask']})")
        await g.goto("http://localhost:8770/index.html"); await g.wait_for_timeout(8000); s=await c.new_cdp_session(g); await s.send("Emulation.setCPUThrottlingRate",{"rate":4})
        r=await g.evaluate("""async()=>{LT.length=0;const F=[];let l=performance.now();const t0=l;await new Promise(res=>{const f=n=>{F.push(n-l);l=n;scrollBy(0,14);n-t0<12000?requestAnimationFrame(f):res()};requestAnimationFrame(f)});F.sort((a,b)=>a-b);return {frames:F.length,median:F[F.length>>1]|0,p95:F[F.length*.95|0]|0,worst:F[F.length-1]|0,stalls:LT.filter(x=>x>100).length,stallms:LT.reduce((a,b)=>a+b,0)|0}}"""); print(r); await b.close()
asyncio.run(main())
