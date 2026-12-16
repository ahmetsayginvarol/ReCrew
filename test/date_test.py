from playwright.sync_api import sync_playwright
D1='/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
def opn(pg,i): return pg.evaluate(f"document.getElementById('{i}').open")
def up(pg,f): pg.set_input_files('#fileIn',f); pg.wait_for_timeout(700)
def ses(pg,s='lunch'):
    if opn(pg,'dlgSession'): pg.click(f'#dlgSession [data-ses={s}]')
def meta(pg): return pg.evaluate('window.__crew.state.meta.dateText')
def hist(pg): return sorted((h['date'],len(h['items'])) for h in pg.evaluate('window.__crew.state.history'))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def fresh():
        pg=b.new_context(viewport={'width':1366,'height':900}).new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html'); return pg
    errs=[]
    pg=fresh(); up(pg,D1); ses(pg)
    for i in range(2): pg.locator('#pool .chip').first.drag_to(pg.locator('.st').nth(i))
    ok('day 1 is Wed 7 Oct with 2 placed', meta(pg).startswith('Wed, 7 Oct') and hist(pg)==[('Wed, 7 Oct 2026',2)])
    # new crew, old date
    up(pg,'/tmp/stale.xlsx')
    ok('stale date + different crew: asks "Is this a new day?"', opn(pg,'dlgDate') and 'new day' in pg.inner_text('#dateT') and pg.input_value('#dateIn')=='2026-10-08')
    pg.screenshot(path='test/shots/date_ask.png')
    pg.click('#dateUse'); pg.wait_for_timeout(500); ses(pg)
    ok('loaded as Thu 8 Oct', meta(pg).startswith('Thu, 8 Oct'))
    ok('7 Oct history untouched', ('Wed, 7 Oct 2026',2) in hist(pg))
    ok('new day starts empty, offers Repeat of 7 Oct', pg.locator('.st .chip').count()==0 and 'Wed, 7 Oct' in pg.inner_text('.note.repeat'))
    # corrected same-day path
    pg2=fresh(); up(pg2,D1); ses(pg2); pg2.locator('#pool .chip').first.drag_to(pg2.locator('.st').first)
    up(pg2,'/tmp/stale.xlsx'); pg2.click('#dateAlt'); pg2.wait_for_timeout(500); ses(pg2)
    ok('"Corrected schedule" keeps 7 Oct and its placement', meta(pg2).startswith('Wed, 7 Oct') and pg2.locator('.st .chip').count()==1)
    # identical re-upload: no question
    up(pg2,'/tmp/stale.xlsx'); ok('same file again: no question', not opn(pg2,'dlgDate')); ses(pg2)
    # older date
    up(pg,D1)
    ok('older date after a newer day: asks', opn(pg,'dlgDate') and 'Older' in pg.inner_text('#dateT'))
    pg.click('#dateAlt'); pg.wait_for_timeout(500); ses(pg)
    if pg.locator('[data-act=restoreown]').count(): pg.click('[data-act=restoreown]'); pg.wait_for_timeout(300)
    ok('"Open as 7 Oct" restores 7 Oct with its 2 placements', meta(pg).startswith('Wed, 7 Oct') and pg.locator('.st .chip').count()==2)
    # sheets disagree
    pg3=fresh(); up(pg3,'/tmp/mixed.xlsx'); ses(pg3)
    ok('sheets disagree: uses the latest (8 Oct) and says so', meta(pg3).startswith('Thu, 8 Oct') and 'different dates' in pg3.inner_text('#toast'))
    # hidden old sheet
    pg4=fresh(); up(pg4,'/tmp/hidden.xlsx'); ses(pg4)
    st=pg4.evaluate('window.__crew.state')
    ok('hidden sheet ignored (date and crew)', meta(pg4).startswith('Thu, 8 Oct') and not any('Ghost' in e['name'] for e in st['entries']))
    # no date
    pg5=fresh(); up(pg5,'/tmp/nodate.xlsx')
    ok('no date: asks which day', opn(pg5,'dlgDate') and 'Which day' in pg5.inner_text('#dateT'))
    pg5.fill('#dateIn','2026-10-08'); pg5.click('#dateUse'); pg5.wait_for_timeout(500); ses(pg5)
    ok('...and uses the chosen date', meta(pg5).startswith('Thu, 8 Oct'))
    # text date
    pg6=fresh(); up(pg6,'/tmp/textdate.xlsx'); ses(pg6); ok('date typed as text (9-Oct-26) is read', meta(pg6).startswith('Fri, 9 Oct'))
    # manual change after loading
    pg7=fresh(); up(pg7,D1); ses(pg7); pg7.locator('#pool .chip').first.drag_to(pg7.locator('.st').first)
    up(pg7,'/tmp/pdfin/day2.xlsx'); ses(pg7); pg7.locator('#pool .chip').first.drag_to(pg7.locator('.st').nth(3))
    pg7.click('[data-act=askses]') if pg7.locator('[data-act=askses]').count() else pg7.evaluate("document.getElementById('dlgSession').showModal()")
    pg7.evaluate("document.getElementById('dlgSession').open || document.getElementById('dlgSession').showModal()")
    ok('date shown in the service window', 'Thu, 8 Oct' in pg7.inner_text('#sesDate'))
    pg7.click('#dlgSession [data-act=chgdate]'); pg7.fill('#dateIn','2026-10-10'); pg7.click('#dateUse'); pg7.wait_for_timeout(400); ses(pg7)
    h=hist(pg7); print('   history after change:', h)
    ok('changing the date moves this schedule to Sat 10 Oct', meta(pg7).startswith('Sat, 10 Oct') and ('Sat, 10 Oct 2026',1) in h and not any(x[0].startswith('Thu') for x in h))
    ok('...and 7 Oct is untouched', ('Wed, 7 Oct 2026',1) in h)
    ok('no JS errors', not errs); print(errs[:3]); b.close()
print(sum(res),'/',len(res))
