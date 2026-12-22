"""Search shows placed crew (blinking on the stations); hover card with source list and history."""
from playwright.sync_api import sync_playwright
res = []
def ok(n, c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1366, 'height': 900}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.set_input_files('#fileIn', 'test/fixtures/dec6_2630.xlsx'); pg.wait_for_timeout(900)
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=lunch]')
    for i in range(6): pg.locator('#pool .chip').first.drag_to(pg.locator('.st').nth(i))
    # some earlier lunches for the first placed person
    pg.evaluate("""()=>{const S=window.__crew.state; const e=S.entries.find(x=>S.assign[x.id]); const k=window.__crew.pkey(e.name);
      for(let d=1; d<=5; d++) S.history.push({date:'Mon, '+d+' Dec 2026', iso:'2026-12-0'+d, sv:'lunch', ts:d, items:[{n:e.name,k:k,sh:'',st:d<4?'ST 1':'Plates',z:''}]}); window.__hp=e; }""")
    pg.click('#sesSwitch [data-ses=breakfast]'); pg.wait_for_timeout(150); pg.click('#sesSwitch [data-ses=lunch]'); pg.wait_for_timeout(150)
    name = pg.evaluate("window.__hp.name"); st = pg.evaluate("window.__crew.state.stations.find(s=>s.id===window.__crew.state.assign[window.__hp.id]).name")
    q = name.split()[0][:5]
    pg.fill('#q', q); pg.wait_for_timeout(300)
    ok('placed crew listed under "Already placed"', name in pg.inner_text('.qplaced') and st in pg.inner_text('.qplaced'))
    ok('placed crew blinks on the station', pg.locator(f'#board .chip.qhit[data-id="{pg.evaluate("window.__hp.id")}"]').count() == 1)
    pg.screenshot(path='test/shots/HV_search.png')
    pg.click('.qplaced .qp'); pg.wait_for_timeout(300)
    ok('tap jumps to the chip', pg.locator('#board .chip.qfind').count() == 1)
    pg.fill('#q', ''); pg.wait_for_timeout(200)
    ok('clearing search stops the blinking', pg.locator('#board .chip.qhit').count() == 0)
    # hover on the station chip
    c = pg.locator(f'#board .chip[data-id="{pg.evaluate("window.__hp.id")}"]')
    c.hover(); bb = c.bounding_box(); pg.mouse.move(bb['x'] + 30, bb['y'] + 12); pg.wait_for_timeout(700)
    hv = pg.inner_text('#hov')
    ok('hover card shows on a station chip', pg.evaluate("document.getElementById('hov').classList.contains('show')"))
    print('   CARD', repr(hv[:400]))
    ok('card has list, station and history', 'From the list' in hv and st in hv and '5 lunches' in hv.lower() and 'ST 1' in hv and '×3' in hv)
    pg.screenshot(path='test/shots/HV_station.png')
    pg.mouse.move(700, 10); pg.wait_for_timeout(300)
    ok('card hides when the mouse leaves', not pg.evaluate("document.getElementById('hov').classList.contains('show')"))
    lc = pg.locator('#pool .chip').nth(3); lc.hover(); bb = lc.bounding_box(); pg.mouse.move(bb['x'] + 30, bb['y'] + 12); pg.wait_for_timeout(700)
    hv = pg.inner_text('#hov')
    ok('hover card on a list chip (not placed)', 'not placed yet' in hv and 'No earlier days' in hv)
    pg.screenshot(path='test/shots/HV_list.png')
    # drag still works with the card around
    pg.locator('#pool .chip').nth(3).drag_to(pg.locator('.st').nth(7)); pg.wait_for_timeout(200)
    ok('drag still places', pg.evaluate("Object.keys(window.__crew.state.assign).length") == 7)
    ok('card hidden after drag', not pg.evaluate("document.getElementById('hov').classList.contains('show')"))
    # map view chips too
    pg.click('[data-act=view][data-v=map]'); pg.wait_for_timeout(300)
    pg.fill('#q', q); pg.wait_for_timeout(300)
    ok('map view: placed crew blink', pg.locator('#board .chip.mini.qhit').count() >= 1)
    pg.fill('#q', ''); pg.locator('#board .chip.mini').first.hover(); pg.wait_for_timeout(700)
    ok('map view: hover card', pg.evaluate("document.getElementById('hov').classList.contains('show')"))
    ok('no JS errors', not errs); print('   ', errs[:3])
    b.close()
print(sum(res), '/', len(res))
