from playwright.sync_api import sync_playwright
X='/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
def gb(pg,txt): return pg.locator('#groups .gbtn', has=pg.locator('b', has_text=txt)).first
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for w,mob in [(1366,False),(390,True)]:
        tag='phone' if mob else 'desktop'
        pg=b.new_context(viewport={'width':w,'height':900},is_mobile=mob,has_touch=mob).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        pg.set_input_files('#fileIn',X); pg.wait_for_selector('.chip'); pg.wait_for_timeout(200); pg.click('#dlgSession [data-ses=lunch]')
        labels=pg.locator('#groups .gbtn b').all_inner_texts(); print(f'   {tag} buttons:', labels)
        ok(f'{tag}: Everyone + a button per lunch group, short names', labels[0]=='Everyone' and len(labels)>=6 and all(len(l)<=30 for l in labels))
        ok(f'{tag}: Everyone is selected at start', 'on' in pg.locator('#groups .gbtn.all').get_attribute('class'))
        pg.screenshot(path=f'test/shots/G_{tag}_start.png')
        total=pg.locator('#pool .chip').count()
        gb(pg,'Hoover').click(); pg.wait_for_timeout(100)
        n=pg.locator('#pool .chip').count()
        ok(f'{tag}: tapping Hoover shows only Hoover crew', 0<n<total and 'Hoover' in pg.inner_text('.onlybar') and 'on' in gb(pg,'Hoover').get_attribute('class'))
        pg.screenshot(path=f'test/shots/G_{tag}_hoover.png')
        if mob: pg.locator('#pool .chip').first.tap(); pg.tap('[data-act=gostations]'); pg.locator('.st').first.locator('.st-h').tap(); pg.wait_for_timeout(100); pg.tap('#tabs [data-act=tab-crew]')
        else: pg.locator('#pool .chip').first.drag_to(pg.locator('.st').first)
        ok(f'{tag}: button count goes down after placing', ('left' in gb(pg,'Hoover').inner_text()) or ('done' in gb(pg,'Hoover').inner_text()))
        pg.click('.onlybar [data-act=grp]'); pg.wait_for_timeout(100)
        ok(f'{tag}: "Show everyone" brings the full list back', pg.locator('#pool .chip').count()==total-1 and pg.locator('.onlybar').count()==0)
        gb(pg,'Hoover').click(); gb(pg,'Dine Line').click(); pg.wait_for_timeout(100)
        ok(f'{tag}: two taps = two groups listed', len(pg.evaluate('window.__crew.state.ui.sel'))>=2 and 'Hoover' in pg.inner_text('.onlybar') and 'Dine Line' in pg.inner_text('.onlybar'))
        gb(pg,'Dine Line').click(); pg.wait_for_timeout(100)
        ok(f'{tag}: tapping a picked group again removes only it', 'Dine Line' not in pg.inner_text('.onlybar') and 'Hoover' in pg.inner_text('.onlybar'))
        gb(pg,'Hoover').click(); pg.wait_for_timeout(100)
        ok(f'{tag}: removing the last group = everyone', pg.locator('.onlybar').count()==0 and 'on' in pg.locator('#groups .gbtn.all').get_attribute('class'))
        ok(f'{tag}: options tucked away', not pg.is_visible('#optLeads'))
        pg.click('#moreBtn'); ok(f'{tag}: "More options" shows them', pg.is_visible('#optLeads') and 'supervisors' in pg.inner_text('#opts'))
        if not mob:
            gb(pg,'Hoover').click(); gb(pg,'Lunch W.F.M').click(); gb(pg,'Quarantine').click(); pg.wait_for_timeout(100)
            ok('desktop: three groups at once', pg.inner_text('.onlybar').count(',')>=2)
            pg.click('#groups .gbtn.all'); ok('desktop: Everyone clears all picks', pg.locator('.onlybar').count()==0)
            # crew sheet covers started groups regardless of the filter
            gb(pg,'Hoover').click(); pg.evaluate("window.__crew.sheet({})")
            rows=pg.locator('#printSheet .ckr:not(.ckh)').count(); hoov=pg.evaluate("window.__crew.state.entries.filter(e=>e.blockKey===window.__crew.state.blocks.find(b=>/HOOVER/.test(b.title)).key).length")
            ok('crew sheet check-off = the group you started (not the whole ship)', rows==hoov)
            ok('board progress talks about started groups', 'groups you started' in pg.inner_text('.prog'))
        ok(f'{tag}: no sideways scroll', not pg.evaluate('document.documentElement.scrollWidth>innerWidth'))
        ok(f'{tag}: no JS errors', not errs); print(errs[:3]); pg.close()
    b.close()
print(sum(res),'/',len(res))
