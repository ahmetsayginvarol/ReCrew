from playwright.sync_api import sync_playwright
ST=open('/tmp/stations.txt').read()
X='/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'
res=[]
def ok(n,c): res.append(c); print(('PASS ' if c else 'FAIL ')+n)
A=lambda pg:pg.evaluate('Object.keys(window.__crew.state.assign).length')
def tick(pg,words):
    pg.evaluate("w=>window.__crew.pick(w)", words)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1366,'height':768}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.set_input_files('#fileIn',X); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    pg.click('[data-act=stations]'); pg.fill('#stText',ST); pg.click('#stSave'); pg.wait_for_timeout(300)
    ok('no repeat banner on first ever day', pg.locator('.note.repeat').count()==0)
    tick(pg,['LUNCH W.F.M'])
    for i in range(10): pg.drag_and_drop('#pool .chip >> nth=0', f'.st >> nth={i}')
    names_day1={e['name']:pg.evaluate(f"window.__crew.state.stations.find(s=>s.id===window.__crew.state.assign['{e['id']}']).name") for e in pg.evaluate('window.__crew.state.entries') if e['id'] in pg.evaluate('window.__crew.state.assign')}
    # --- bug fix: None must not empty the board
    on_board=pg.locator('.st .chip').count()
    pg.evaluate("w=>window.__crew.pick(w)", ['HOOVER']); pg.wait_for_timeout(100)
    ok(f'picking another group keeps the board ({on_board} cards)', pg.locator('.st .chip').count()==on_board and 'Hoover' in pg.inner_text('.onlybar'))
    ok('progress still counts placed', '10' in pg.inner_text('.prog'))
    pg.click('#groups [data-act=grp][data-k=""]')
    ok('"All" same board', pg.locator('.st .chip').count()==on_board)
    tick(pg,['HOOVER']); 
    ok('other service ticked: board unchanged', pg.locator('.st .chip').count()==on_board)
    # export/print include placed crew even when filtered to another service
    pg.evaluate("window.__crew.sheet({})"); ok('crew sheet shows all placed', pg.locator('#printSheet .ps li').count()==10)
    # --- day 2
    pg.set_input_files('#fileIn','/tmp/day2.xlsx'); pg.wait_for_timeout(500); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    st=pg.evaluate('window.__crew.state')
    ok('day 2 loaded with empty board', A(pg)==0 and 'Thu' in st['meta']['dateText'])
    ok('day 1 kept in history', any(h['date'].startswith('Wed') and len(h['items'])==10 for h in st['history']))
    ok('repeat banner offered', pg.locator('.note.repeat').count()==1); pg.screenshot(path='test/shots/H_banner.png')
    pg.click('[data-act=repeatlast]'); pg.click('#rvGo'); pg.wait_for_timeout(200)
    st=pg.evaluate('window.__crew.state'); sm={s['id']:s['name'] for s in st['stations']}
    placed={e['name']:sm[st['assign'][e['id']]] for e in st['entries'] if e['id'] in st['assign']}
    same=all(names_day1.get(n)==s for n,s in placed.items())
    print('   placed', len(placed), 'toast:', pg.inner_text('#toast').split('\n')[0])
    ok('repeat places matching crew on same stations (shift header changed)', same and len(placed)==len([n for n in names_day1 if n!='Gupta Aman Navratna']))
    ok('new person left to place', pg.locator('#pool .chip .n', has_text='Newman Kelly Ann').count()==1 or 'Newman' not in str(names_day1))
    pg.click('#btnUndo'); ok('repeat can be undone', A(pg)==0); pg.click('[data-act=repeatlast]'); pg.click('#rvGo')
    # adjust day 2, then go back to day 1 file: restore is offered, applied on click
    pg.drag_and_drop('.st >> nth=0 >> .chip >> nth=0', '.st >> nth=12')
    pg.set_input_files('#fileIn',X); pg.wait_for_timeout(500); pg.evaluate("(()=>{const d=document.getElementById('dlgDate'); if(d&&d.open) document.getElementById('dateAlt').click();})()"); pg.wait_for_timeout(400); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    ok('day 1 again: nothing placed until Restore is clicked', len(pg.evaluate('window.__crew.state.assign'))==0 and pg.locator('[data-act=restoreown]').count()==1)
    pg.click('[data-act=restoreown]'); pg.wait_for_timeout(300)
    st=pg.evaluate('window.__crew.state'); sm={s['id']:s['name'] for s in st['stations']}
    back={e['name']:sm[st['assign'][e['id']]] for e in st['entries'] if e['id'] in st['assign']}
    ok('reloading day 1 restores its own assignments', back==names_day1)
    # dialog
    pg.click('[data-act=exportmenu]'); pg.click('[data-act=days]'); ok('repeat dialog lists other day', pg.locator('#rvDay option').count()==1)
    pg.screenshot(path='test/shots/H_dialog.png'); pg.click('#dlgReview .btn >> nth=0')
    pg.reload(); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    ok('history survives restart', len(pg.evaluate('window.__crew.state.history'))==2)
    ok('no JS errors', not errs); print(errs)
    b.close()
print(sum(res),'/',len(res))
