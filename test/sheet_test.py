from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1366,'height':768}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    pg.evaluate("w=>window.__crew.pick(w)", ['LUNCH W.F.M'])
    plan=[0,0,0,1,1,1,2,2,3,3,3,4,4,5,6,7,8]   # 17 placed, 1 left unplaced
    for st in plan: pg.drag_and_drop('#pool .chip >> nth=0', f'.st >> nth={st}')
    pg.evaluate("window.print=()=>{window.__printed=(window.__printed||0)+1}")
    pg.click('[data-act=exportmenu]'); pg.click('[data-act=print]')
    pg.fill('#prNote','Briefing at 10:45 by the Bordeaux entrance. Be at your station by 11:00.')
    pg.screenshot(path='test/shots/S_dialog.png')
    pg.click('#prGo'); pg.wait_for_timeout(300)
    print('print called:', pg.evaluate('window.__printed'), '| title during print:', pg.evaluate('document.title'))
    pg.emulate_media(media='print')
    pg.pdf(path='test/shots/Crew-sheet-sample.pdf', landscape=True, format='A4', print_background=True, prefer_css_page_size=True)
    pg.screenshot(path='test/shots/S_print.png', full_page=True)
    print('errors', errs); b.close()
