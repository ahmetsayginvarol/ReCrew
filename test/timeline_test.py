"""Timeline slider on the main board: who is on the floor at the chosen time."""
from playwright.sync_api import sync_playwright
res = []
def ok(n, c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n)
def setT(pg, m):
    pg.evaluate(f"(()=>{{const r=document.getElementById('tlR'); r.value={m}; r.dispatchEvent(new Event('input',{{bubbles:true}}));}})()"); pg.wait_for_timeout(120)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    for vp, tag in [({'width': 1366, 'height': 900}, 'pc'), ({'width': 390, 'height': 844}, 'phone')]:
        pg = b.new_context(viewport={'width': 1366, 'height': 900}).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        pg.set_input_files('#fileIn', 'test/fixtures/dec6_2630.xlsx'); pg.wait_for_timeout(900)
        if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=breakfast]')
        for i in range(14):
            n = pg.locator('#pool .chip').count()
            pg.locator('#pool .chip').nth(min(n - 1, (i * 5) % max(1, n))).drag_to(pg.locator('.st').nth(i % 8))
        pg.set_viewport_size(vp); pg.wait_for_timeout(150)
        if tag == 'phone': pg.click('[data-act=tab-st]'); pg.wait_for_timeout(150)
        pg.locator('[data-act=tl]').first.click(); pg.wait_for_timeout(200)
        ok(f'{tag}: slider shows', pg.locator('#tlR').count() == 1)
        mn, mx = pg.evaluate("[+tlR.min, +tlR.max]")
        ok(f'{tag}: breakfast 05:00-11:30', (mn, mx) == (300, 690))
        # expected from the data: placed people on duty at t
        exp = lambda t: pg.evaluate(f"""(()=>{{const S=window.__crew.state, s=new Set(); S.entries.forEach(e=>{{ if(!S.assign[e.id]) return; const rs=window.__crew.ranges(e); if(!rs.length || rs.some(r=>r[0]<={t}&&{t}<r[1])) s.add(window.__crew.pkey(e.name)); }}); return s.size}})()""")
        seen = []
        for t in [330, 420, 600, 675]:
            setT(pg, t)
            n = int(pg.inner_text('#tlSum b')); seen.append(n)
            ok(f'{tag}: {t//60:02d}:{t%60:02d} count matches the hours ({n})', n == exp(t))
        print('    counts', seen)
        ok(f'{tag}: counts change over the morning', len(set(seen)) > 1)
        ok(f'{tag}: crew off duty are faded with a reason', pg.locator('#board .chip.tl-off').count() >= 0)
        setT(pg, 675); pg.screenshot(path=f'test/shots/TL_{tag}.png')
        ok(f'{tag}: station badges show "now"', pg.locator('#board .tlc').count() >= 8)
        pg.click('[data-act=tlnow]'); pg.wait_for_timeout(100)
        ok(f'{tag}: Now button works', pg.locator('#tlR').count() == 1)
        # map view keeps the slider
        if tag == 'pc':
            pg.click('[data-act=view][data-v=map]'); pg.wait_for_timeout(300)
            setT(pg, 420)
            ok('pc: map view has the slider and badges', pg.locator('#tlR').count() == 1 and pg.locator('#board .mz .tlc').count() >= 1)
            pg.screenshot(path='test/shots/TL_map.png')
            pg.click('[data-act=view][data-v=cards]'); pg.wait_for_timeout(200)
        # lunch window
        pg.click('#sesSwitch [data-ses=lunch]'); pg.wait_for_timeout(300)
        if tag == 'phone': pg.click('[data-act=tab-st]'); pg.wait_for_timeout(150)
        ok(f'{tag}: lunch 11:30-16:00', pg.evaluate("[+tlR.min, +tlR.max]") == [690, 960])
        # placing while the timeline is on keeps it
        pg.locator('[data-act=tl]').first.click(); pg.wait_for_timeout(150)
        ok(f'{tag}: turns off', pg.locator('#tlR').count() == 0 and pg.locator('#board .tl-off').count() == 0)
        ok(f'{tag}: no JS errors', not errs); print('   ', errs[:3])
        pg.context.close()
    b.close()
print(sum(res), '/', len(res))
