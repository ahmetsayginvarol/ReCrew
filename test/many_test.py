from playwright.sync_api import sync_playwright
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for w,h,mob in [(1366,768,False),(1280,650,False),(390,844,True)]:
        tag=f'{w}x{h}'
        pg=b.new_context(viewport={'width':w,'height':h},is_mobile=mob,has_touch=mob).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html'); pg.set_input_files('#fileIn','/tmp/manygroups.xlsx'); pg.wait_for_timeout(800)
        if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=lunch]')
        labels=pg.locator('#groups .gbtn b').all_inner_texts()
        ok(f'{tag}: duplicate halves merged ({len(labels)-1} groups for 14 headers)', len(labels)-1==14)
        ok(f'{tag}: time-only header shown once', any(l.startswith('12:00 AM') for l in labels))
        g=pg.locator('#groups .gbtn', has=pg.locator('b', has_text='Report in Bordeaux')).first
        print('   ', g.inner_text().replace('\n',' | '))
        ok(f'{tag}: merged button counts both halves (4 left)', '4 left' in g.inner_text())
        g.click(); pg.wait_for_timeout(250)
        chips=pg.locator('#pool .chip')
        ok(f'{tag}: list shows that group\'s 4 people', chips.count()==4)
        jump=pg.locator('#toList')
        if jump.is_visible():
            ok(f'{tag}: "See the names" button offered', '4 names' in jump.inner_text()); jump.click(); pg.wait_for_timeout(600)
        r=chips.first.bounding_box()
        ok(f'{tag}: names on screen (directly or after one tap)', r and 0 < r['y'] < h-40)
        ok(f'{tag}: search stays at the top', pg.locator('#q').bounding_box()['y'] < 120)
        pg.screenshot(path=f'test/shots/many_{tag}.png')
        if not mob:
            chips.first.drag_to(pg.locator('.st').first); pg.wait_for_timeout(150)
            ok(f'{tag}: drag from the list still works', pg.locator('.st .chip').count()==1)
        pg.click('.onlybar [data-act=grp]'); pg.wait_for_timeout(150)
        ok(f'{tag}: everyone again: full list reachable by scrolling', pg.locator('#pool .chip').count()>=70 and pg.evaluate("document.getElementById('side').scrollHeight>document.getElementById('side').clientHeight"))
        ok(f'{tag}: no JS errors', not errs); print(errs[:2]); pg.close()
    b.close()
print(sum(res),'/',len(res))
