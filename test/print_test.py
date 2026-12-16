from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1366,'height':768},accept_downloads=True).new_page()
    errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    pg.evaluate("w=>window.__crew.pick(w)", ['LUNCH W.F.M'])
    for i in range(10): pg.drag_and_drop('#pool .chip >> nth=0', f'.st >> nth={i%6}')
    # leads toggle shows leads as chips
    (pg.click('#moreBtn') if not pg.is_visible('#opts') else None); pg.check('#optLeads'); n=pg.locator('#pool .chip.lead').count(); print('lead chips visible:',n); assert n==2
    pg.uncheck('#optLeads')
    # hide via context menu + restore
    pg.locator('#pool .chip').first.click(button='right'); pg.click('[data-ctx=hide]')
    print('hidden info:', pg.inner_text('#hiddenInfo')); pg.click('[data-act=unhide]')
    # add person
    pg.click('[data-act=add]'); pg.fill('#addName','Test Person'); pg.fill('#addTag','Waiter'); pg.click('#addOk')
    print('manual added:', pg.locator('#pool .chip .n', has_text='Test Person').count())
    pg.evaluate("window.print=()=>{}"); pg.click('[data-act=exportmenu]'); pg.click('[data-act=print]')
    pg.emulate_media(media='print'); pg.screenshot(path='test/shots/7_print.png', full_page=True)
    pg.pdf(path='test/shots/print.pdf', landscape=True)
    print('errors:',errs)
    b.close()
