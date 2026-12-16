from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.screenshot(path='test/shots/M0_empty.png')
    pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    pg.wait_for_timeout(300)
    pg.evaluate("w=>window.__crew.pick(w)", ['LUNCH W.F.M']); pg.wait_for_timeout(200)
    print('draggable chips on touch:', pg.locator('.chip[draggable=true]').count())
    pg.screenshot(path='test/shots/M1_crew.png')
    pg.locator('#pool .chip').nth(0).tap(); pg.locator('#pool .chip').nth(1).tap()
    pg.screenshot(path='test/shots/M2_selected.png')
    pg.tap('[data-act=gostations]'); pg.wait_for_timeout(200)
    pg.screenshot(path='test/shots/M3_stations.png')
    pg.locator('.st').nth(1).locator('.st-h').tap(); pg.wait_for_timeout(200)
    a=pg.evaluate('Object.keys(window.__crew.state.assign).length'); tab=pg.evaluate("document.body.dataset.tab")
    print('assigned:',a,'| back on tab:',tab)
    assert a==2 and tab=='crew'
    # ⋯ menu -> hide
    pg.locator('#pool .chip .mo').first.tap(); pg.wait_for_timeout(100); pg.screenshot(path='test/shots/M4_menu.png')
    pg.tap('[data-ctx=hide]'); print('hidden:', pg.inner_text('#hiddenInfo'))
    # unassign via x
    pg.tap('#tabs [data-act=tab-st]'); pg.locator('.st .chip .x').first.tap(); 
    print('after x:', pg.evaluate('Object.keys(window.__crew.state.assign).length'))
    pg.screenshot(path='test/shots/M5_stations_after.png')
    print('tabs:', pg.inner_text('#tabs').replace('\n',' '), '| hscroll:', pg.evaluate('document.documentElement.scrollWidth>innerWidth'))
    print('errors:',errs); b.close()
