import subprocess
from playwright.sync_api import sync_playwright
ST=open('/tmp/stations.txt').read()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for label,words in [('photo',['LUNCH W.F.M','HOOVER']),('busy',['HC SERVICE','LUNCH W.F.M','HOOVER','TEA TIME'])]:
        pg=b.new_context(viewport={'width':1366,'height':768}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('file:///home/claude/build/dist/CrewAssigner.html')
        pg.set_input_files('#fileIn','/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(150); pg.evaluate("(()=>{const d=document.getElementById('dlgSession'); if(d&&d.open) d.close();})()")
        pg.click('[data-act=stations]'); pg.fill('#stText',ST); pg.click('#stSave'); pg.wait_for_timeout(300)
        pg.evaluate("w=>window.__crew.pick(w)", words)
        pg.evaluate("""()=>{const S=window.__crew.state,st=S.stations,v=S.entries.filter(e=>!e.lead&&(!S.ui.sel||S.ui.sel.includes(e.blockKey)));
          v.slice(0,-2).forEach((e,i)=>{S.assign[e.id]=st[i<st.length?i:(i*5)%st.length].id})}""")
        pg.evaluate("window.__crew.sheet({})")
        info=pg.evaluate("[...document.querySelectorAll('#printSheet .pp')].map(p=>[p.style.getPropertyValue('--fs'),p.style.getPropertyValue('--cols'),p.style.zoom||'-'])")
        pg.emulate_media(media='print')
        for fmt in ['A4','Letter']:
            f=f'test/shots/neat_{label}_{fmt}.pdf'; pg.pdf(path=f,landscape=True,format=fmt,print_background=True,prefer_css_page_size=False,margin={'top':'0','bottom':'0','left':'0','right':'0'})
            pages=[l for l in subprocess.run(['pdfinfo',f],capture_output=True,text=True).stdout.splitlines() if l.startswith('Pages')][0]
            print(label,fmt,pages,info,errs)
        pg.close()
    b.close()
