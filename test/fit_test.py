import subprocess
from playwright.sync_api import sync_playwright
def lunch(pg, words):
    pg.evaluate("w=>window.__crew.pick(w)", words)
cases=[('small',['LUNCH W.F.M'],None),('medium',['HC SERVICE','LUNCH W.F.M','HOOVER','TEA TIME'],None),('all184',None,'# Dining room\nST 1..30\n# Support\nPlates\nSilver\nCoffee\nHand wash\nBuckets\nHost')]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,words,stations in cases:
        pg=b.new_context(viewport={'width':1366,'height':768}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
        if stations: pg.click('[data-act=stations]'); pg.fill('#stText',stations); pg.click('#stSave'); pg.wait_for_timeout(300)
        if words: lunch(pg,words)
        # spread everyone visible (minus one) over the stations, unevenly
        pg.evaluate("""()=>{const S=window.__crew.state;const st=S.stations;const v=S.entries.filter(e=>!e.lead&&!S.hidden[e.id]&&(!S.ui.sel||S.ui.sel.includes(e.blockKey)));
          v.slice(0,-1).forEach((e,i)=>{S.assign[e.id]=st[(i*7)%st.length].id});}""")
        pg.evaluate("window.__crew.sheet({})")
        info=pg.evaluate("[...document.querySelectorAll('#printSheet .pp')].map(p=>({fs:p.style.getPropertyValue('--fs'),cols:p.style.getPropertyValue('--cols'),zoom:p.style.zoom||'-'}))")
        pg.emulate_media(media='print')
        for fmt in ['A4','Letter']:
            f=f'test/shots/fit_{name}_{fmt}.pdf'; pg.pdf(path=f,landscape=True,format=fmt,print_background=True)
            pages=[l for l in subprocess.run(['pdfinfo',f],capture_output=True,text=True).stdout.splitlines() if l.startswith('Pages')][0]
            print(f'{name:7} {fmt:6} {pages}  fit={info}  errors={errs}')
        pg.close()
    b.close()
