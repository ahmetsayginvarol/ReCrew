import json
from playwright.sync_api import sync_playwright
D1='/mnt/user-data/uploads/2e4e61cd-IP_MDR_schedules.xlsx'; D2='/tmp/pdfin/day2.xlsx'
URL='file:///home/claude/build/dist/CrewAssigner.html#allrooms'
MOCK="""
(()=>{ if (window.__noFsa) return;
class H{constructor(n){this.name=n;this.kind='file'}
 async getFile(){const t=localStorage.getItem('MOCK:'+this.name)||'';return {text:async()=>t}}
 async createWritable(){let b='';const n=this.name;return {write:async d=>{b+=d},close:async()=>{localStorage.setItem('MOCK:'+n,b);window.__writes=(window.__writes||0)+1}}}
 async queryPermission(){return localStorage.getItem('MOCK:perm')||'prompt'}
 async requestPermission(){localStorage.setItem('MOCK:perm','granted');return 'granted'}}
window.showSaveFilePicker=async o=>{localStorage.setItem('MOCK:connected',o.suggestedName);return new H(o.suggestedName)};
window.showOpenFilePicker=async()=>{const n=localStorage.getItem('MOCK:openName')||'crew-db.json';localStorage.setItem('MOCK:connected',n);return [new H(n)]};
if (localStorage.getItem('MOCK:connected')) window.__crewTestHandle=new H(localStorage.getItem('MOCK:connected'));
})();"""
res=[]
def ok(n,c): res.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n)
def load(pg,f,ses='lunch'):
    pg.set_input_files('#fileIn',f); pg.wait_for_timeout(700)
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click(f'#dlgSession [data-ses={ses}]')
def fileData(pg,name='crew-db.json'):
    t=pg.evaluate(f"localStorage.getItem('MOCK:{name}')"); return json.loads(t) if t else None
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1366,'height':768},accept_downloads=True); ctx.add_init_script(MOCK)
    pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(300)
    ok('starts with no database file', 'No database file' in pg.inner_text('#dbPill'))
    load(pg,D1)
    pg.click('#dbPill'); ok('database dialog opens', pg.evaluate("document.getElementById('dlgDb').open")); pg.screenshot(path='test/shots/DB_dialog.png')
    pg.click('[data-act=dbnew]'); pg.wait_for_timeout(500)
    d=fileData(pg); ok('new file written in the right format', d and d['app']=='CrewAssigner' and len(d['data']['entries'])==188)
    ok('status shows file + saved', 'crew-db.json' in pg.inner_text('#dbPill') and 'saved' in pg.inner_text('#dbPill'))
    pg.locator('#pool .chip').first.drag_to(pg.locator('.st').first); pg.wait_for_timeout(1300)
    d=fileData(pg); ok('change saved into the file automatically', len(d['data']['assigns']['lunch'])==1 and any(h['sv']=='lunch' for h in d['data']['history']))
    # restart: browser asks again -> reconnect banner
    pg.evaluate("localStorage.setItem('MOCK:perm','prompt')"); pg.reload(); pg.wait_for_timeout(800)
    ok('after restart: asks to reconnect', 'Reconnect' in pg.inner_text('#dbPill') and pg.locator('#dbNote .note').count()==1)
    pg.screenshot(path='test/shots/DB_reconnect.png')
    if pg.evaluate("document.getElementById('dlgSession').open"): pg.click('#dlgSession [data-ses=lunch]')
    pg.click('#dbNote [data-act=dbre]'); pg.wait_for_timeout(500)
    ok('reconnected and saving', 'saved' in pg.inner_text('#dbPill') and pg.locator('#dbNote .note').count()==0)
    print('   storage before reload:', pg.evaluate("Object.keys(localStorage).map(k=>k+':'+localStorage.getItem(k).length).join(', ')"), pg.url)
    pg.reload(); pg.wait_for_timeout(800)
    print('   storage after reload:', pg.evaluate("Object.keys(localStorage).map(k=>k+':'+localStorage.getItem(k).length).join(', ')"), pg.url)
    print('   pill after reload:', repr(pg.inner_text('#dbPill')), pg.evaluate('document.getElementById("dbPill").className'), pg.evaluate('window.__crew.state.meta && window.__crew.state.meta.dateText'))
    ok('permission remembered: connects silently', 'saved' in pg.inner_text('#dbPill'))
    # --- a second computer with its own history opens the same file
    ctx2=b.new_context(viewport={'width':1366,'height':768}); ctx2.add_init_script(MOCK); pg2=ctx2.new_page(); pg2.on('pageerror',lambda e:errs.append(str(e)))
    pg2.goto(URL); load(pg2,D2); pg2.locator('#pool .chip').first.drag_to(pg2.locator('.st').nth(2)); pg2.wait_for_timeout(300)
    shared=pg.evaluate("localStorage.getItem('MOCK:crew-db.json')")
    pg2.evaluate("t=>{localStorage.setItem('MOCK:crew-db.json',t)}", shared)
    pg2.click('#dbPill'); pg2.click('[data-act=dbopen]'); pg2.wait_for_timeout(600)
    hist=pg2.evaluate('window.__crew.state.history'); dates=sorted(h['date'] for h in hist)
    ok('merge keeps both computers\' days', any(x.startswith('Wed') for x in dates) and any(x.startswith('Thu') for x in dates))
    ok("newest work kept (this computer's Thu)", pg2.evaluate('window.__crew.state.meta.dateText').startswith('Thu'))
    d=json.loads(pg2.evaluate("localStorage.getItem('MOCK:crew-db.json')")); ok('merged result written back to the file', len(d['data']['history'])==2)
    # --- phone / other browser: manual download + open
    ctx3=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,accept_downloads=True); ctx3.add_init_script("window.__noFsa=true; delete window.showSaveFilePicker; delete window.showOpenFilePicker;")
    m=ctx3.new_page(); m.on('pageerror',lambda e:errs.append(str(e))); m.goto(URL); m.wait_for_timeout(300)
    ok('phone: no automatic saving offered', not m.evaluate("!!window.showSaveFilePicker"))
    m.set_input_files('#fileIn', files=[{'name':'crew-db.json','mimeType':'application/json','buffer':pg2.evaluate("localStorage.getItem('MOCK:crew-db.json')").encode()}]); m.wait_for_timeout(500)
    ok('phone: opening the database file brings the history', len(m.evaluate('window.__crew.state.history'))==2)
    if m.evaluate("document.getElementById('dlgSession').open"): m.click('#dlgSession [data-ses=lunch]')
    m.click('[data-act=exportmenu]'); m.click('#expMenu [data-act=db]'); m.screenshot(path='test/shots/DB_phone.png')
    with m.expect_download() as dl: m.click('[data-act=dbdown]')
    got=json.loads(open(dl.value.path()).read()); ok('phone: download gives a full database file', got['app']=='CrewAssigner' and len(got['data']['history'])==2)
    # older project file still opens
    old={'v':1,'entries':[],'blocks':[],'stations':[],'assign':{},'hidden':{},'history':[{'date':'Mon, 5 Oct 2026','iso':'2026-10-05','ts':1,'items':[{'n':'Old Person','k':'oldperson','sh':'','st':'ST 1-2','z':''}]}]}
    m.set_input_files('#fileIn', files=[{'name':'old.json','mimeType':'application/json','buffer':json.dumps(old).encode()}]); m.wait_for_timeout(400)
    ok('older project file merges in', len(m.evaluate('window.__crew.state.history'))==3)
    ok('no JS errors', not errs); print(errs[:3]); b.close()
print(sum(res),'/',len(res))
