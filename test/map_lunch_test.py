import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1440,'height':900}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html'); pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(200); pg.click('#dlgSession [data-ses=lunch]')
    pg.click('[data-act=view][data-v=map]'); pg.wait_for_timeout(150)
    z=lambda n: pg.locator('.st', has=pg.locator('.nm', has_text=n)).first
    plan=['ST 1']*3+['ST 3-4']*3+['ST 5-6']*3+['ST 7']*3+['Plates']*2+['Line Port','Line Stb','Line IC','Greeter']+['Coffee Brew']*3+['Beverage']*3+['Dirty Silver']*2+['Segretario','Transport']
    for st in plan: pg.locator('#pool .chip').first.drag_to(z(st))
    pg.locator('#pool .chip').first.click(); z('ST 3-4').hover(); pg.wait_for_timeout(100)
    pg.screenshot(path='test/shots/MAP_lunch.png')
    pg.evaluate("()=>{window.print=()=>{}}")
    pg.click('[data-act=exportmenu]'); pg.click('[data-act=print]'); pg.check('#prMap'); pg.uncheck('#prUn'); pg.locator('#dlgPrint button.primary').first.click(); pg.wait_for_timeout(400)
    pg.emulate_media(media='print')
    ovf=pg.evaluate("()=>[...document.querySelectorAll('#printSheet .pmz')].filter(b=>b.scrollHeight>b.clientHeight+1||b.scrollWidth>b.clientWidth+1).length")
    # cards must not overlap each other
    ovl=pg.evaluate("""()=>{let n=0;document.querySelectorAll('#printSheet .pmz').forEach(z=>{const r=[...z.querySelectorAll('.pn')].map(e=>e.getBoundingClientRect());for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){const a=r[i],c=r[j];if(a.left<c.right-0.5&&c.left<a.right-0.5&&a.top<c.bottom-0.5&&c.top<a.bottom-0.5)n++}});return n}""")
    print('overflow', ovf, 'overlaps', ovl, pg.evaluate("()=>[...document.querySelectorAll('#printSheet .pmz')].map(b=>b.className.split(' ')[1]+':'+b.style.fontSize+(b.classList.contains('wrap')?'w':'')).join(' ')"))
    pg.pdf(path='test/shots/map_lunch.pdf', landscape=True, print_background=True, prefer_css_page_size=True)
    print('errors', errs); b.close()
    sys.exit(0 if not (ovf or ovl or errs) else 1)
