import sys, json
from playwright.sync_api import sync_playwright
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
URL='file:///home/claude/build/dist/CrewAssigner.html#allrooms'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1440,'height':900}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto(URL); pg.set_input_files('#fileIn','/home/claude/build/test/fixtures/dec6_2630.xlsx'); pg.wait_for_timeout(1200)
    pg.click('#dlgSession [data-ses=lunch]'); pg.wait_for_timeout(200)
    # turn this into an old save: joined side stations, 4 crew on ST 1-2, history with ST 1-2 / ST 7-8
    pg.evaluate("""()=>{const S=window.__crew.state;
      const old=['ST 1-2','ST 3-4','ST 5-6','ST 7-8'].map((n,i)=>({id:'o'+i,name:n,zone:'STATIONS',cap:4}));
      S.stations=old.concat(S.stations.filter(s=>s.zone!=='STATIONS')); delete S.stMig3;
      const crew=S.entries.filter(e=>!e.lead&&window.__crew.state.assigns).slice(0,0);
      const ids=[...document.querySelectorAll('#pool .chip')].map(c=>c.dataset.id); const lunch=ids.map(i=>S.entries.find(e=>e.id===i)).filter((e,i,a)=>a.findIndex(x=>x.name===e.name)===i).slice(0,6); S.assigns.lunch={}; lunch.slice(0,4).forEach(e=>S.assigns.lunch[e.id]='o0'); S.assigns.lunch[lunch[4].id]='o3';
      S.history=[{date:'Sat, 5 Dec 2026',iso:'2026-12-05',ts:1,sv:'lunch',items:lunch.slice(0,4).map(e=>({n:e.name,k:e.name.toLowerCase().replace(/[^a-z]/g,''),sh:'',st:'ST 1-2',z:'STATIONS'})).concat([{n:lunch[4].name,k:lunch[4].name.toLowerCase().replace(/[^a-z]/g,''),sh:'',st:'ST 7-8',z:'STATIONS'}])}];
      localStorage.setItem('crewAssigner.v1', JSON.stringify(S)); window.__first=lunch[0].name;}""")
    first=pg.evaluate("window.__first")
    pg.reload(); pg.wait_for_timeout(800)
    for d in ['dlgSession']:
        if pg.evaluate(f"document.getElementById('{d}').open"): pg.click('#dlgSession [data-ses=lunch]')
    S=pg.evaluate("window.__crew.state")
    names=[s['name'] for s in S['stations'] if s['zone']=='STATIONS']
    ok('saved list split: '+', '.join(names), names==['ST 1','ST 2','ST 3-4','ST 5-6','ST 7','ST 8'])
    ok('number per station halved (4 -> 2)', all(s['cap']==2 for s in S['stations'] if s['name'] in ('ST 1','ST 2','ST 7','ST 8')))
    card=lambda n: pg.locator('.st', has=pg.locator('.nm', has_text=n)).first
    ok('today\'s ST 1-2 crew kept on ST 1', card('ST 1').locator('.chip').count()==4 and card('ST 2').locator('.chip').count()==0)
    ok('ST 7-8 crew kept on ST 7', pg.locator('.st', has=pg.locator('.nm', has_text='ST 7')).count()==1 and card('ST 7').locator('.chip').count()==1)
    ok('note tells the manager', 'ST 1, ST 2, ST 7 and ST 8' in (pg.locator('#toast').inner_text() if pg.locator('#toast').count() else ''))
    # history badges: old ST 1-2 counts for ST 1 and ST 2
    pg.fill('#q', first.split(',')[0].split()[0].lower()); pg.wait_for_timeout(150)
    pg.evaluate("()=>{const S=window.__crew.state; Object.keys(S.assign).forEach(k=>delete S.assign[k]);}"); pg.click('#sesSwitch [data-ses=breakfast]'); pg.wait_for_timeout(150); pg.click('#sesSwitch [data-ses=lunch]'); pg.wait_for_timeout(200)
    pg.fill('#q',''); pg.wait_for_timeout(100)
    chip=pg.locator('#pool .chip', has=pg.locator('.n', has_text=first.split(',')[0])).first; chip.click(); pg.wait_for_timeout(150)
    ok('old ST 1-2 history shows on ST 1 and ST 2', card('ST 1').locator('.fit').inner_text()=='1×' and card('ST 2').locator('.fit').inner_text()=='1×')
    chip.click()
    # repeat the old day: ST 1-2 crew shared out over ST 1 and ST 2
    pg.evaluate("()=>{const d=window.__crew.state.history[0]; }")
    pg.locator('[data-act=days]').first.evaluate("e=>e.click()") if pg.locator('[data-act=days]').count() else None
    pg.wait_for_timeout(200)
    if pg.evaluate("document.getElementById('dlgDays').open"):
        pg.locator('#dlgDays button.primary').first.click(); pg.wait_for_timeout(300)
    a,b2=card('ST 1').locator('.chip').count(), card('ST 2').locator('.chip').count()
    ok('Repeat of an old day shares ST 1-2 crew over ST 1 and ST 2 (%d/%d)'%(a,b2), a==2 and b2==2)
    pg.locator('[data-act=view][data-v=map]').first.click(); pg.wait_for_timeout(200)
    zn=pg.locator('.mz .nm').all_inner_texts()
    ok('map has ST 1, ST 2, ST 7, ST 8 areas', all(x in zn for x in ['ST 1','ST 2','ST 7','ST 8']) and 'ST 1-2' not in zn)
    pg.screenshot(path='/home/claude/build/test/shots/SPLIT_map.png')
    ok('no errors', not errs); print(errs)
    b.close()
print('ALL OK' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)
