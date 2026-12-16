import sys
from playwright.sync_api import sync_playwright
ok=True
def check(c,m):
    global ok
    print(('PASS ' if c else 'FAIL ')+m); ok = ok and c
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    # desktop: drag + click-to-place on the map
    pg=b.new_context(viewport={'width':1440,'height':900}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html'); pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(200); pg.click('#dlgSession [data-ses=breakfast]')
    pg.click('[data-act=view][data-v=map]'); pg.wait_for_timeout(150)
    check(pg.locator('.mz').count()==18, 'breakfast map has 18 areas incl. Omelette/Danish')
    check(pg.locator('.zone .st').count()==4 or pg.locator('.zone .st').count()==3, 'logistics shown as support cards: %d'%pg.locator('.zone .st').count())
    z=lambda n: pg.locator('.mz', has=pg.locator('.nm', has_text=n)).first
    for st in ['ST 1','ST 1','ST 3-4','Plates','Omelette','Danish','Greeter','Coffee Brew','Beverage','Hand Wash Port','Line Port','ST 7']:
        pg.locator('#pool .chip').first.drag_to(z(st))
    check(z('ST 1').locator('.chip.mini').count()==2, 'drag onto ST 1-2 places 2')
    check('ok' in z('Omelette').get_attribute('class'), 'Omelette turns green')
    check('empty' in z('Line Stb').get_attribute('class'), 'Line Stb stays empty/red')
    # click-to-place: select a name, click area
    pg.locator('#pool .chip').first.click(); z('Line Stb').click(); pg.wait_for_timeout(100)
    check(z('Line Stb').locator('.chip.mini').count()==1, 'tap-select then click area places')
    # move a mini chip between areas by drag
    z('ST 1').locator('.chip.mini').first.drag_to(z('ST 5-6'))
    check(z('ST 5-6').locator('.chip.mini').count()==1 and z('ST 1').locator('.chip.mini').count()==1, 'drag mini chip between areas')
    pg.reload(); pg.wait_for_selector('.mz', timeout=5000)
    check(pg.locator('.mz').count()==18, 'map view remembered after reload')
    pg.screenshot(path='test/shots/MAP_desktop.png')
    # lunch: no omelette/danish
    pg.click('#sesSwitch [data-ses=lunch]') if pg.locator('#sesSwitch [data-ses=lunch]').count() else None
    pg.wait_for_timeout(200)
    names=pg.locator('.mz .nm').all_inner_texts()
    check('Omelette' not in names and 'Danish' not in names and len(names)==16, 'lunch map hides breakfast-only areas (%d)'%len(names))
    pg.click('#sesSwitch [data-ses=breakfast]') if pg.locator('#sesSwitch [data-ses=breakfast]').count() else None
    pg.wait_for_timeout(200)
    # print with map page
    pg.evaluate("()=>{window.print=()=>{}}")
    pg.click('[data-act=exportmenu]'); pg.click('[data-act=print]'); pg.wait_for_timeout(100)
    check(pg.locator('#prMapRow').is_visible(), 'print dialog offers the map page')
    pg.check('#prMap'); pg.locator('#dlgPrint button.primary').first.click(); pg.wait_for_timeout(400)
    check(pg.locator('#printSheet .pp.pm').count()==1, 'map page built')
    check(pg.locator('#printSheet .pp').count()==3, 'cards + map + check-off pages')
    pg.emulate_media(media='print'); pg.wait_for_timeout(200)
    hs=pg.evaluate("()=>[...document.querySelectorAll('#printSheet .pp')].map(p=>p.getBoundingClientRect().height*(+p.style.zoom||1))")
    mm=pg.evaluate("()=>{const d=document.createElement('div');d.style.height='100mm';document.body.appendChild(d);const h=d.getBoundingClientRect().height/100;d.remove();return h}")
    check(all(h<=210*mm for h in hs), 'every page fits one sheet: '+', '.join('%.0fmm'%(h/mm) for h in hs))
    ovf=pg.evaluate("()=>[...document.querySelectorAll('#printSheet .pmz')].filter(b=>b.scrollHeight>b.clientHeight+1||b.scrollWidth>b.clientWidth+1).length")
    check(ovf==0, 'no names cut off inside map areas')
    pg.pdf(path='test/shots/map_sheet.pdf', landscape=True, print_background=True, prefer_css_page_size=True)
    pg.emulate_media(media='screen')
    check(not errs, 'no page errors %s'%errs)
    # phone: tap flow on the map
    ph=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True).new_page(); perr=[]; ph.on('pageerror',lambda e:perr.append(str(e)))
    ph.goto('file:///home/claude/build/dist/CrewAssigner.html'); ph.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); ph.wait_for_timeout(600)
    if ph.locator('#dlgSession[open]').count(): ph.tap('#dlgSession [data-ses=breakfast]')
    ph.evaluate("()=>{window.__crew.state.ui.view='map'}")
    ph.locator('[data-act=view][data-v=map]').first.dispatch_event('click'); ph.wait_for_timeout(200)
    ph.locator('#pool .chip').first.tap(); ph.wait_for_timeout(150)
    ph.screenshot(path='test/shots/MAP_phone_sel.png')
    ph.locator('[data-act=gostations]').tap(); ph.wait_for_timeout(200)
    zz=ph.locator('.mz', has=ph.locator('.nm', has_text='Greeter')).first
    zz.scroll_into_view_if_needed(); zz.tap(); ph.wait_for_timeout(200)
    check(zz.locator('.chip.mini').count()==1, 'phone: tap name then tap Greeter area places')
    ph.screenshot(path='test/shots/MAP_phone.png', full_page=False)
    check(not perr, 'phone no errors %s'%perr)
    b.close()
print('ALL OK' if ok else 'SOME FAILED'); sys.exit(0 if ok else 1)
