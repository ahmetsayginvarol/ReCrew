from playwright.sync_api import sync_playwright
res=[]
def ok(n,c): res.append(c); print(('PASS ' if c else 'FAIL ')+n)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for vp,mob in [({'width':1366,'height':768},False),({'width':390,'height':844},True)]:
        pg=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        tag='phone' if mob else 'desktop'
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html#allrooms')
        pg.set_input_files('#fileIn','/tmp/sched_export.pdf'); pg.wait_for_selector('.chip',timeout=20000); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
        st=pg.evaluate('window.__crew.state')
        ok(f'{tag}: PDF loads 182 crew in 17 services', len([e for e in st['entries'] if not e['lead']])==182 and len(st['blocks'])==17)
        ok(f'{tag}: date + sea day read from PDF', st['meta']['dateText'].startswith('Wed') and st['meta']['sea']=='AT SEA')
        if not mob:
            pg.drag_and_drop('#pool .chip >> nth=0','.st >> nth=0'); ok('desktop: assign after PDF load', len(st['assign'])==0 and len(pg.evaluate('window.__crew.state.assign'))==1)
            # day 2 as PDF -> repeat banner
            pg.set_input_files('#fileIn','/tmp/pdfin/day2.pdf'); pg.wait_for_timeout(2500); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
            ok('desktop: next-day PDF offers repeat', pg.locator('.note.repeat').count()==1)
            pg.click('[data-act=repeatlast]'); pg.click('#rvGo'); ok('desktop: repeat works with PDF days', len(pg.evaluate('window.__crew.state.assign'))==1)
            # scanned (image-only) pdf -> friendly message
            pg.set_input_files('#fileIn','/tmp/scan.pdf'); pg.wait_for_timeout(2500); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
            ok('desktop: scanned PDF explained', 'scanned picture' in pg.inner_text('#toast'))
        ok(f'{tag}: no JS errors', not errs); print(errs[:3])
        pg.close()
    b.close()
print(sum(res),'/',len(res))
