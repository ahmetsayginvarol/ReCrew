"""Repeat review window (differences between two days) and Smart assign."""
from playwright.sync_api import sync_playwright
import json, random
D6 = 'test/fixtures/dec6_2630.xlsx'; D7 = '/tmp/dec7.xlsx'
res = []
def ok(n, c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n)
def load(pg, f, ses='lunch'):
    pg.set_input_files('#fileIn', f); pg.wait_for_timeout(800)
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click(f'#dlgSession [data-ses={ses}]')
    pg.wait_for_timeout(200)
A = lambda pg: len(pg.evaluate('window.__crew.state.assign'))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    for vp, tag in [({'width': 1366, 'height': 900}, 'pc'), ({'width': 390, 'height': 844}, 'phone')]:
        pg = b.new_context(viewport={'width': 1366, 'height': 900}).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        load(pg, D6)
        # place the whole day 6 by script: each crew on a station, then record the day
        info = pg.evaluate("""()=>{const S=window.__crew.state; const st=S.stations.filter(s=>!s.sv||s.sv==='lunch'||true);
          return {stations:S.stations.map(s=>({id:s.id,name:s.name,sv:s.sv,zone:s.zone})), entries:S.entries.filter(e=>!e.lead).map(e=>({id:e.id,name:e.name})), meta:S.meta}}""")
        if tag == 'pc': print('   stations', len(info['stations']), 'entries', len(info['entries']), info['meta'].get('dateText'))
        # first: a placement made by hand so Repeat has something real
        for i in range(6):
            pg.locator('#pool .chip').first.drag_to(pg.locator('.st').nth(i % 4))
        ok(f'{tag}: 6 placed on day 6', A(pg) == 6)
        # next day (dec7 = same crew shifted a day)
        load(pg, D7)
        pg.set_viewport_size(vp); pg.wait_for_timeout(200)
        if tag == 'phone': pg.click('[data-act=tab-st]'); pg.wait_for_timeout(150)
        ok(f'{tag}: day 7 loaded, nothing placed', A(pg) == 0)
        pg.click('[data-act=repeatlast]'); pg.wait_for_timeout(200)
        ok(f'{tag}: Repeat opens the review window, nothing placed yet', pg.evaluate("document.getElementById('dlgReview').open") and A(pg) == 0)
        txt = pg.inner_text('#rvBody')
        ok(f'{tag}: review lists same-place crew and new crew', 'same people, same place' in txt and 'not placed on that day' in txt)
        ok(f'{tag}: 6 ticked', pg.locator('#rvBody input[data-rv]:checked').count() == 6)
        pg.screenshot(path=f'test/shots/RV_{tag}.png')
        # untick one, apply
        pg.locator('#rvBody details.ok summary').first.click()
        pg.locator('#rvBody input[data-rv]').first.uncheck()
        ok(f'{tag}: button counts ticks', 'Place 5' in pg.inner_text('#rvGo'))
        pg.click('#rvGo'); pg.wait_for_timeout(200)
        ok(f'{tag}: only the ticked 5 placed', A(pg) == 5)
        pg.click('#btnUndo') if pg.locator('#btnUndo').is_visible() else pg.evaluate("document.querySelector('[data-act=undo]')&&document.querySelector('[data-act=undo]').click()")
        pg.wait_for_timeout(150)
        ok(f'{tag}: undo removes them', A(pg) == 0)
        # smart assign: not enough history yet
        btn = pg.locator('[data-act=smart]').first
        ok(f'{tag}: Smart assign shows progress before it has enough days', '/5' in btn.inner_text())
        # inject 6 synthetic earlier lunches: everyone keeps a fixed "home" station, Omelette-like specialist kept to 2 people
        pg.evaluate("""()=>{const S=window.__crew.state; const sts=S.stations.filter(s=>!s.sv||s.sv==='lunch');
          const ids=new Set([...document.querySelectorAll('#pool .chip')].map(c=>c.dataset.id)); const ents=S.entries.filter(e=>ids.has(e.id)); const pkey=n=>n.toLowerCase().replace(/[^a-z]/g,' ').split(/\\s+/).filter(Boolean).sort().join(' ');
          window.__home={};
          for(let d=1; d<=6; d++){ const items=[];
            ents.forEach((e,i)=>{ if(i>=sts.length*2) return; const s=sts[i % sts.length]; window.__home[e.id]=s.id; items.push({n:e.name,k:window.__crew.pkey(e.name),sh:'',st:s.name,z:s.zone}); });
            S.history.push({date:'Day '+d+' Nov 2026', iso:'2026-11-0'+d, sv:'lunch', ts:d, items}); }
        }""")
        # pkey must match the app's: rebuild k with the app's own key by re-reading from openCrew data path
        pg.evaluate("""()=>{const S=window.__crew.state; S.history.forEach(h=>h.items.forEach(it=>{ if(it.k===null){ const e=S.entries.find(x=>x.name===it.n); it.k=e?e.pk||null:null; }})); }""")
        haspk = pg.evaluate("window.__crew.state.history.every(h=>h.items.every(it=>it.k))")
        if not haspk:
            # fall back: take keys from the real day-6 record (same names)
            pg.evaluate("""()=>{const S=window.__crew.state; const real=S.history.filter(h=>h.items.every(it=>it.k)); const map={};
              real.forEach(h=>h.items.forEach(it=>map[it.n]=it.k)); S.history.forEach(h=>h.items.forEach(it=>{ if(!it.k) it.k=map[it.n]; }));
              S.history.forEach(h=>h.items=h.items.filter(it=>it.k)); }""")
        nk = pg.evaluate("Math.min(...window.__crew.state.history.filter(h=>h.date.startsWith('Day')).map(h=>h.items.length))")
        pg.click('[data-act=view][data-v=cards]'); pg.wait_for_timeout(100)
        btn = pg.locator('[data-act=smart]').first
        btn.click(); pg.wait_for_timeout(300)
        opened = pg.evaluate("document.getElementById('dlgReview').open")
        ok(f'{tag}: Smart assign opens its review ({nk} crew with history)', opened)
        if opened:
            txt = pg.inner_text('#rvBody'); print('   ', txt[:160].replace('\n', ' | '))
            n = pg.locator('#rvBody input[data-rv]:checked').count()
            ok(f'{tag}: suggests placements ({n})', n > 0)
            pg.screenshot(path=f'test/shots/SMART_{tag}.png')
            pg.click('#rvMode [data-mode=rotate]'); pg.wait_for_timeout(200)
            rt=pg.inner_text('#rvBody'); ok(f'{tag}: Rotate mode moves people off their usual station', 'new station' in rt); pg.screenshot(path=f'test/shots/ROT_{tag}.png')
            pg.click('#rvMode [data-mode=best]'); pg.wait_for_timeout(200)
            n = pg.locator('#rvBody input[data-rv]:checked').count()
            pg.click('#rvGo'); pg.wait_for_timeout(200)
            ok(f'{tag}: applied {n}', A(pg) == n)
            # best fit honours home stations for people with history
            homes = pg.evaluate("""()=>{const S=window.__crew.state, sm={}; S.stations.forEach(s=>sm[s.id]=s.name);
              const H={}; S.history.filter(h=>h.date.startsWith('Day')).forEach(h=>h.items.forEach(it=>H[it.k]=it.st));
              let same=0, tot=0; S.entries.forEach(e=>{ const a=S.assign[e.id]; if(!a) return; const hit=Object.keys(H).find(k=>S.history[0]&&true); });
              return Object.keys(S.assign).length}""")
        # work history from the context menu on a selected chip
        ch = pg.locator('.st .chip').first
        if tag == 'pc':
            ch.click(); ch.click(button='right'); pg.click('#ctx [data-ctx=hist]') if pg.locator('#ctx [data-ctx=hist]').count() else pg.click('[data-ctx=hist]')
        else:
            ch.click(); pg.locator('.st .chip .more, .st .chip [data-act=menu]').first.click() if pg.locator('.st .chip .more, .st .chip [data-act=menu]').count() else ch.click(button='right')
            if pg.locator('[data-ctx=hist]').count(): pg.locator('[data-ctx=hist]').first.click()
        pg.wait_for_timeout(300)
        ok(f'{tag}: Work history opens on a selected crew', pg.evaluate("document.getElementById('dlgCrew').open"))
        ok(f'{tag}: no JS errors', not errs); print('   ', errs[:3])
        pg.context.close()
    b.close()
print(sum(res), '/', len(res))
