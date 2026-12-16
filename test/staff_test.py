import sys
from playwright.sync_api import sync_playwright
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for vp,tag in [({'width':1440,'height':900},'desktop'),({'width':390,'height':844},'phone')]:
        ctx=b.new_context(viewport=vp, is_mobile=tag=='phone', has_touch=tag=='phone'); pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html'); pg.set_input_files('#fileIn','/home/claude/build/test/fixtures/dec6_2630.xlsx'); pg.wait_for_timeout(1200)
        pg.locator('#dlgSession [data-ses=breakfast]').click(); pg.wait_for_timeout(200)
        # place by name through the test hook: two 05:30-11:30, one 05:30-09:30, one 06:30-09:30
        r=pg.evaluate("""()=>{const S=window.__crew.state, B={}; S.blocks.forEach(b=>B[b.key]=b);
          const pick=re=>S.entries.find(e=>!e.lead&&re.test(B[e.blockKey].title)&&!Object.values(S.assign).length||(!e.lead&&re.test(B[e.blockKey].title)&&!S.assign[e.id]));
          const st=S.stations.find(s=>s.name==='ST 1').id; const ids=[];
          [/BREAKFAST HC ON DUTY @ 5:30 TILL 11:30/,/BREAKFAST HC ON DUTY @ 5:30 TILL 11:30/,/Buffet WFM @ 5:30/,/^FRESCOBALDI SALES OFF ONLY\\.$/].forEach(re=>{const e=S.entries.find(e=>!e.lead&&re.test(B[e.blockKey].title)&&!S.assign[e.id]&&!ids.includes(e.id)); if(e){S.assign[e.id]=st; ids.push(e.id)}});
          return ids.length}""")
        pg.evaluate("()=>{window.__crew.pick && 0}"); pg.locator('[data-act=view][data-v=cards]').first.dispatch_event('click'); pg.wait_for_timeout(300)
        card=pg.locator('.st', has=pg.locator('.nm', has_text='ST 1')).first
        t=card.locator('.stf').get_attribute('title') if card.locator('.stf').count() else ''
        print(tag, r, t)
        ok(tag+': strip shows 3 → 4 → 2 through breakfast', t=='On this station: 05:30–06:30 3 · 06:30–09:30 4 · 09:30–11:30 2')
        ok(tag+': numbers drawn', card.locator('.stf-s b').all_inner_texts()==['3','4','2'])
        one=pg.locator('.st', has=pg.locator('.nm', has_text='ST 3-4')).first
        ok(tag+': empty station has no strip', one.locator('.stf').count()==0)
        if tag=='desktop':
            pg.locator('[data-act=view][data-v=map]').first.click(); pg.wait_for_timeout(200)
            tt=pg.locator('.mz', has=pg.locator('.nm', has_text='ST 1')).first.get_attribute('title')
            ok('map tooltip has the time frames', 'On station: 05:30–06:30 3' in tt)
            pg.locator('[data-act=view][data-v=cards]').first.click()
        if tag=='phone': pg.evaluate("()=>document.body.setAttribute('data-tab','st')"); pg.wait_for_timeout(150)
        card.screenshot(path='/home/claude/build/test/shots/STAFF_%s.png'%tag)
        ok(tag+': no errors', not errs)
    b.close()
print('ALL OK' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)
