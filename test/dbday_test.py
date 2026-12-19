import json,sys
exec(open('/home/claude/build/test/db_test.py').read().split('res=[]')[0])
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
def load(pg,f,ses='lunch'):
    pg.set_input_files('#fileIn',f); pg.wait_for_timeout(700)
    for _ in range(3):
        if pg.evaluate("document.getElementById('dlgDate').open"): pg.locator('#dlgDate button.primary').first.click(); pg.wait_for_timeout(400)
        if pg.evaluate("document.getElementById('dlgSession').open"): pg.click(f'#dlgSession [data-ses={ses}]')
def st(pg): return pg.evaluate("""()=>{const S=window.__crew.state;const a=S.assign;const poolIds=[...document.querySelectorAll('#pool .chip')].map(c=>c.dataset.id);
  const placedNames=new Set(S.entries.filter(e=>a[e.id]).map(e=>e.name.toLowerCase().replace(/[^a-z]/g,'')));
  const ent={};S.entries.forEach(e=>ent[e.id]=e);
  return {date:S.meta&&S.meta.dateText, n:S.entries.length, assigned:Object.keys(a).length, board:document.querySelectorAll('#board .chip').length,
   poolPlacedSame:poolIds.filter(i=>ent[i]&&placedNames.has(ent[i].name.toLowerCase().replace(/[^a-z]/g,''))).length,
   offer:document.querySelectorAll('[data-act=restoreown]').length, repeat:document.querySelectorAll('[data-act=repeatlast]').length}}""")
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1366,'height':768}); ctx.add_init_script(MOCK)
    pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e))); pg.goto(URL); pg.wait_for_timeout(300)
    load(pg,D1); pg.click('#dbPill'); pg.click('[data-act=dbnew]'); pg.wait_for_timeout(500)
    # day 1: place 20 via the HC group (people listed twice)
    for i in range(20): pg.locator('#pool .chip').first.drag_to(pg.locator('.st').nth(i%6))
    pg.wait_for_timeout(1300); s=st(pg); print(s)
    ok('placed person not offered again in the list (other entry of same name)', s['poolPlacedSame']==0)
    for g in pg.locator('#groups .gbtn').all()[1:]:
        g.click(); pg.wait_for_timeout(80)
        if st(pg)['poolPlacedSame']: break
        g.click()
    ok('with a group selected: no already-placed names', st(pg)['poolPlacedSame']==0)
    shared=pg.evaluate("localStorage.getItem('MOCK:crew-db.json')")
    # new browser (nothing open), connect file holding an older day -> board stays empty
    c2=b.new_context(viewport={'width':1366,'height':768}); c2.add_init_script(MOCK); q=c2.new_page(); q.on('pageerror',lambda e:errs.append(str(e))); q.goto(URL); q.wait_for_timeout(300)
    q.evaluate("t=>{localStorage.setItem('MOCK:crew-db.json',t)}", shared)
    q.click('#dbPill'); q.click('[data-act=dbopen]'); q.wait_for_timeout(700); s=st(q); print(s)
    ok('connecting the file does not put an earlier day on the board', s['n']==0 and s['assigned']==0)
    ok('history came in', len(q.evaluate('window.__crew.state.history'))>=1)
    load(q,D2); s=st(q); print(s)
    ok('today loaded empty, Repeat offered', s['assigned']==0 and s['repeat']==1)
    q.click('[data-act=repeatlast]'); q.click('#rvGo'); q.wait_for_timeout(300); s=st(q); print(s)
    ok('Repeat places crew on click', s['assigned']>0 and s['poolPlacedSame']==0)
    # today open, then connect file -> today's board unchanged
    c3=b.new_context(viewport={'width':1366,'height':768}); c3.add_init_script(MOCK); r=c3.new_page(); r.goto(URL); r.wait_for_timeout(300)
    load(r,D2); r.evaluate("t=>{localStorage.setItem('MOCK:crew-db.json',t)}", shared)
    r.evaluate("()=>{window.__crew.state.savedAt=1}")  # make the file look newer
    r.click('#dbPill'); r.click('[data-act=dbopen]'); r.wait_for_timeout(700); s=st(r); print(s)
    ok('file newer but a different day: today stays, nothing placed', s['date'].startswith('Thu') and s['assigned']==0)
    # same day uploaded again later -> offered, not applied
    H="()=>window.__crew.state.history.map(h=>h.date+'/'+h.sv+'/'+h.items.length)"
    print('before', pg.evaluate(H)); load(pg,D2); print('afterD2', pg.evaluate(H))
    pg.set_input_files('#fileIn',D1); pg.wait_for_timeout(700)
    if pg.evaluate("document.getElementById('dlgDate').open"): pg.click('#dateAlt'); pg.wait_for_timeout(400)
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=lunch]')
    s=st(pg); print(s, pg.evaluate("()=>({o:window.__crew.state.offerOwn, d:window.__crew.state.meta.dateText, h:window.__crew.state.history.map(h=>h.date+'/'+h.sv+'/'+h.items.length)})"))
    ok('earlier-worked day: restore offered, not applied', s['assigned']==0 and s['offer']==1)
    pg.click('[data-act=restoreown]'); pg.wait_for_timeout(300); s=st(pg); print(s)
    ok('restore on click', s['assigned']>=15 and s['offer']==0)
    ok('no page errors', not errs); print(errs)
    b.close()
print('ALL OK' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)
