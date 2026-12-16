import json, sys, re
from playwright.sync_api import sync_playwright

URL = 'file:///home/claude/build/dist/CrewAssigner.html'
SAMPLE = '/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'
OUT = '/home/claude/build/test/shots'
import os; os.makedirs(OUT, exist_ok=True)

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(('console', m.type, m.text)) if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: errors.append(('pageerror', str(e))))
    page.goto(URL)
    page.screenshot(path=f'{OUT}/1_empty.png')
    assert page.is_visible('#empty'), 'empty state should show'

    page.set_input_files('#fileIn', SAMPLE)
    page.wait_for_selector('.chip'); page.wait_for_timeout(150); page.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
    st = page.evaluate('window.__crew.state')
    crew = [e for e in st['entries'] if not e['lead']]
    print('entries', len(st['entries']), 'crew', len(crew), 'blocks', len(st['blocks']))
    print('pill:', page.inner_text('#schedPill'))
    page.screenshot(path=f'{OUT}/2_loaded_all.png')

    picked = page.evaluate("w=>window.__crew.pick(w)", ['LUNCH W.F.M'])
    print('picked lunch groups:', picked)
    page.screenshot(path=f'{OUT}/3_lunch_filtered.png')
    chips = page.locator('#pool .chip').count()
    print('pool chips after filter:', chips)
    assert chips == 18, chips

    # drag first chip onto ST 1
    first_name = page.locator('#pool .chip .n').first.inner_text()
    page.drag_and_drop('#pool .chip >> nth=0', '.st >> nth=0')
    a = page.evaluate('Object.keys(window.__crew.state.assign).length')
    print('assigned after drag:', a, '(first chip:', first_name + ')')
    assert a == 1, 'drag/drop did not assign'
    assert page.locator('.st >> nth=0').locator('.chip').count() == 1

    # click-select two chips, then click a station
    page.locator('#pool .chip').nth(0).click()
    page.locator('#pool .chip').nth(1).click()
    assert page.is_visible('#selbar')
    page.locator('.st >> nth=1').locator('.st-h').click()
    a = page.evaluate('Object.keys(window.__crew.state.assign).length')
    print('assigned after click-select:', a)
    assert a == 3

    # drag one back to the pool
    page.drag_and_drop('.st >> nth=0 >> .chip', '#pool')
    a = page.evaluate('Object.keys(window.__crew.state.assign).length')
    print('assigned after drag back:', a)
    assert a == 2

    # undo
    page.click('#btnUndo')
    a = page.evaluate('Object.keys(window.__crew.state.assign).length')
    print('assigned after undo:', a)
    assert a == 3

    # fill a few more for a nicer screenshot
    for i in range(6):
        page.drag_and_drop('#pool .chip >> nth=0', f'.st >> nth={2 + (i % 4)}')
    page.screenshot(path=f'{OUT}/4_assigned.png')

    # export
    page.click('[data-act=exportmenu]')
    with page.expect_download() as dl:
        page.click('[data-act=xlsx]')
    d = dl.value
    path = f'{OUT}/export.xlsx'; d.save_as(path)
    print('download:', d.suggested_filename)

    # persistence
    before = page.evaluate('JSON.stringify(window.__crew.state.assign)')
    page.reload(); page.wait_for_selector('.chip, #empty.show')
    after = page.evaluate('JSON.stringify(window.__crew.state.assign)')
    print('persisted assignments:', before == after, len(json.loads(after)))
    assert before == after

    # stations dialog
    page.click('[data-act=stations]')
    page.fill('#stText', '# Section A\nST 1..4 | 2\nPlates\n# Section B\nSilver')
    page.click('#stSave')
    page.wait_for_timeout(200)
    print('stations now:', page.locator('.st').count(), 'zones:', page.locator('.zone h3').all_inner_texts())
    page.screenshot(path=f'{OUT}/5_stations_edit.png')

    # info dialog
    page.click('[data-act=exportmenu]'); page.click('[data-act=info]')
    page.screenshot(path=f'{OUT}/6_info.png')
    b.close()

print('ERRORS:', errors)
