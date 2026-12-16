import sys
from playwright.sync_api import sync_playwright
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
URL='file:///home/claude/build/dist/CrewAssigner.html'
def ses(pg,s='lunch'):
    for d in ['dlgDate','dlgSession']:
        if pg.evaluate(f"document.getElementById('{d}').open"): pg.locator(f'#{d} [data-ses={s}], #{d} button.primary').first.click(); pg.wait_for_timeout(300)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1440,'height':900}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto(URL); pg.set_input_files('#fileIn','/home/claude/build/test/fixtures/dec6_2630.xlsx'); pg.wait_for_timeout(1200); ses(pg)
    c=pg.locator('#pool .chip').first; name=c.locator('.n').inner_text()
    c.click(button='right'); pg.click('#ctx [data-ctx=rmk]'); pg.wait_for_timeout(100)
    ok('remark window opens with the name', pg.evaluate("document.getElementById('dlgRemark').open") and pg.inner_text('#rmkWho')==name)
    pg.fill('#rmkText','Training at 10 am'); pg.click('[data-act=rmksave]'); pg.wait_for_timeout(200)
    chip=lambda: pg.locator('.chip', has=pg.locator('.n', has_text=name)).first
    ok('yellow box on the name in the list', chip().locator('.rmk').inner_text()=='Training at 10 am')
    chip().drag_to(pg.locator('.st', has=pg.locator('.nm', has_text='ST 1')).first)
    ok('box stays when placed on a station', pg.locator('.st .chip', has=pg.locator('.n', has_text=name)).locator('.rmk').count()==1)
    pg.click('#sesSwitch [data-ses=breakfast]'); pg.wait_for_timeout(200); pg.fill('#q', name.split(',')[0].split()[0]); pg.wait_for_timeout(150)
    if pg.locator('#pool .chip', has=pg.locator('.n', has_text=name)).count(): ok('same remark at breakfast', pg.locator('#pool .chip', has=pg.locator('.n', has_text=name)).first.locator('.rmk').count()==1)
    pg.fill('#q',''); pg.click('#sesSwitch [data-ses=lunch]'); pg.wait_for_timeout(200)
    # print
    pg.evaluate("()=>{window.print=()=>{}}"); pg.click('[data-act=exportmenu]'); pg.click('[data-act=print]'); pg.check('#prMap'); pg.locator('#dlgPrint button.primary').first.click(); pg.wait_for_timeout(400)
    sh=pg.inner_text('#printSheet')
    ok('on crew sheet, map page and check-off', sh.count('Training at 10 am')==3)
    # edit by tapping the box
    pg.locator('.st .chip .rmk').first.click(); pg.wait_for_timeout(100)
    ok('click on the box opens it again', pg.evaluate("document.getElementById('dlgRemark').open") and pg.input_value('#rmkText')=='Training at 10 am')
    pg.click('#rmkDel'); pg.wait_for_timeout(150)
    ok('remove works', pg.locator('.rmk').count()==0)
    # day remark vs keep: next day's file
    c=pg.locator('#pool .chip').first; n2=c.locator('.n').inner_text(); c.click(button='right'); pg.click('#ctx [data-ctx=rmk]'); pg.fill('#rmkText','Only today'); pg.click('[data-act=rmksave]')
    c=pg.locator('#pool .chip').nth(1); n3=c.locator('.n').inner_text(); c.click(button='right'); pg.click('#ctx [data-ctx=rmk]'); pg.fill('#rmkText','Light duty'); pg.check('#rmkKeep'); pg.click('[data-act=rmksave]'); pg.wait_for_timeout(200)
    pg.reload(); pg.wait_for_timeout(700); ses(pg)
    ok('remarks survive a restart', pg.locator('.rmk').count()==2)
    st=pg.evaluate("window.__crew.state")
    import openpyxl, datetime, shutil
    wb=openpyxl.load_workbook('/home/claude/build/test/fixtures/dec6_2630.xlsx')
    for ws in wb.worksheets:
        for row in ws.iter_rows(max_row=6):
            for x in row:
                if isinstance(x.value, datetime.datetime): x.value=x.value+datetime.timedelta(days=1)
    wb.save('/tmp/dec7.xlsx')
    pg.set_input_files('#fileIn','/tmp/dec7.xlsx'); pg.wait_for_timeout(1300); ses(pg)
    txt=[t for t in pg.locator('.rmk').all_inner_texts()]
    ok('next day: day remark gone, "keep" remark still there (%s)'%txt, txt==['Light duty'])
    # phone: long press menu not needed, tap box edits; menu button has the option
    ok('no errors', not errs); print(errs)
    m=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True).new_page(); m.goto(URL); m.set_input_files('#fileIn','/home/claude/build/test/fixtures/dec6_2630.xlsx'); m.wait_for_timeout(1200); ses(m)
    m.locator('#pool .chip .mo').first.tap(); m.wait_for_timeout(100); m.tap('#ctx [data-ctx=rmk]'); m.fill('#rmkText','Training 10:00'); m.tap('[data-act=rmksave]'); m.wait_for_timeout(200)
    ok('phone: add remark from the ⋯ menu', m.locator('#pool .chip .rmk').first.inner_text()=='Training 10:00')
    m.locator('#pool .chip').first.screenshot(path='/home/claude/build/test/shots/RMK_phone.png')
    b.close()
print('ALL OK' if all(res) else 'SOME FAILED'); sys.exit(0 if all(res) else 1)
