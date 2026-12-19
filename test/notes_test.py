"""Notes for the next day: edited in the print window, printed on the crew sheet and floor map."""
from playwright.sync_api import sync_playwright
D6 = 'test/fixtures/dec6_2630.xlsx'
res = []
def ok(n, c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_context(viewport={'width': 1366, 'height': 900}).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
    pg.evaluate("window.print = () => { window.__printed = (window.__printed||0) + 1 }")
    pg.set_input_files('#fileIn', D6); pg.wait_for_timeout(800)
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=lunch]')
    for i in range(10): pg.locator('#pool .chip').first.drag_to(pg.locator('.st').nth(i % 6))
    def open_print():
        pg.click('[data-act=exp]') if pg.locator('[data-act=exp]').count() else None
        pg.evaluate("document.querySelector('[data-act=print]').click()"); pg.wait_for_timeout(200)
        if pg.evaluate("document.getElementById('dlgNeed').open"): pg.click('[data-act=needprint]'); pg.wait_for_timeout(200)
    open_print()
    ok('print window has the notes box', pg.locator('#ntList .nt-row').count() == 1)
    ok('sign list is short (24)', pg.locator('#ntList .nt-i option').count() == 24)
    pg.locator('.nt-i').nth(0).select_option('⏰'); pg.locator('.nt-t').nth(0).fill('Clocks go back 1 hour tonight')
    pg.click('[data-act=ntadd]'); pg.locator('.nt-i').nth(1).select_option('🥂'); pg.locator('.nt-t').nth(1).fill('Formal night: black ties, white gloves')
    pg.click('[data-act=ntadd]'); pg.locator('.nt-t').nth(2).fill('Briefing 06:15 at the Eclipse entrance')
    pg.click('[data-act=ntadd]'); pg.locator('.nt-i').nth(3).select_option('🚨'); pg.locator('.nt-t').nth(3).fill('Crew drill 10:30')
    pg.click('[data-act=ntadd]')   # an empty line is ignored
    pg.check('#prMap')
    pg.screenshot(path='test/shots/NT_dialog.png')
    pg.click('#prGo'); pg.wait_for_timeout(600)
    print("    printed:", pg.evaluate("window.__printed")); ok("print ran", (pg.evaluate("window.__printed") or 0) >= 1)
    sheet = pg.inner_text('#printSheet')
    ok('crew sheet has the notes', pg.locator('#printSheet .pp.p1 .pnote li').count() == 4)
    ok('floor map has the notes under the map', pg.locator('#printSheet .pp.pm > .pnote.pm-n li').count() == 4 and pg.locator('#printSheet .pside .pnote').count() == 0)
    ok('title defaults to Tomorrow + date', 'TOMORROW' in sheet.upper())
    print('   ', pg.inner_text('#printSheet .pp.p1 .pnote h3'))
    # kept: reopen shows the lines again
    open_print()
    ok('notes kept when the window is opened again', pg.locator('#ntList .nt-row').count() == 4 and pg.locator('.nt-t').nth(1).input_value().startswith('Formal'))
    pg.fill('#ntTitle', 'Sea day tomorrow')
    pg.click('#dlgPrint .btn >> text=Cancel'); pg.wait_for_timeout(200)
    ok('custom title kept after Cancel', pg.evaluate("Object.values(window.__crew.state.notes)[0].title") == 'Sea day tomorrow')
    # look at the pages
    pg.emulate_media(media='print')
    pg.evaluate("window.__crew.sheet({map:true})"); pg.wait_for_timeout(500)
    pg.set_viewport_size({'width': 1123, 'height': 794})
    pgs = pg.locator('#printSheet .pp')
    for i in range(min(pgs.count(), 2)):
        pgs.nth(i).screenshot(path=f'test/shots/NT_page{i+1}.png')
        h = pgs.nth(i).bounding_box()['height']; print('    page', i + 1, 'height px', round(h), 'mm', round(h/3.7795))
    # clear removes them from the printout
    pg.emulate_media(media='screen'); pg.set_viewport_size({'width': 1366, 'height': 900})
    open_print(); pg.click('[data-act=ntclear]'); pg.click('#prGo'); pg.wait_for_timeout(500)
    ok('cleared notes print nothing', pg.locator('#printSheet .pnote').count() == 0)
    # phone layout of the editor
    pg.set_viewport_size({'width': 390, 'height': 844}); open_print()
    pg.locator('.nt-i').nth(0).select_option('⚠️'); pg.locator('.nt-t').nth(0).fill('Galley closed 14:00-15:00')
    pg.screenshot(path='test/shots/NT_phone.png', full_page=False)
    ok('no JS errors', not errs); print('   ', errs[:3])
    b.close()
print(sum(res), '/', len(res))
