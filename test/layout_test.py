import sys
from playwright.sync_api import sync_playwright
sizes=[(1920,1080),(1366,768),(1100,620),(960,600),(800,600),(640,560)]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for w,h in sizes:
        pg=b.new_context(viewport={'width':w,'height':h}).new_page()
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip')
        pg.wait_for_timeout(200)
        r=pg.evaluate("""()=>{const q=s=>document.querySelector(s).getBoundingClientRect();
          const s=q('#side'),bd=q('#board'),t=q('#top'),m=q('#main');
          return {side:[s.left,s.right,s.top,s.bottom].map(Math.round),board:[bd.left,bd.right,bd.top,bd.bottom].map(Math.round),top:[t.bottom,t.width,document.querySelector('#top').scrollWidth].map(Math.round),main:[m.top,m.bottom].map(Math.round),docH:document.documentElement.scrollHeight,vw:innerWidth,vh:innerHeight}}""")
        print(w,h,r)
        pg.screenshot(path=f'test/shots/L_{w}x{h}.png')
        pg.close()
    b.close()
