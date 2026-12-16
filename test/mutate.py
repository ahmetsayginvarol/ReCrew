# Messy-variant harness: applies one mutation at a time to a real schedule and checks that the same crew are read.
import sys, subprocess, copy, re, random, openpyxl
from openpyxl.utils import get_column_letter
SRC = sys.argv[1]; OUT = '/tmp/mut'
def names(path):
    out = subprocess.run(['node', 'test/names.js', path], capture_output=True, text=True, cwd='/home/claude/build')
    if out.returncode: return None, out.stderr[-400:]
    rows = [l for l in out.stdout.splitlines() if l]
    return rows, ''
base, _ = names(SRC)
basen = sorted(set(l.split('|')[0] + '|' + l.split('|')[1] for l in base))
def insert_rows(ws, idx, n=1):
    # openpyxl does not move merged ranges or row heights when inserting rows
    ms = [m for m in ws.merged_cells.ranges]; spans = [(m.min_row, m.min_col, m.max_row, m.max_col) for m in ms]
    for m in ms: ws.unmerge_cells(str(m))
    hid = {r: d.hidden for r, d in ws.row_dimensions.items()}
    ws.insert_rows(idx, n)
    for r0, c0, r1, c1 in spans:
        if r0 >= idx: r0 += n; r1 += n
        elif r1 >= idx: r1 += n
        ws.merge_cells(start_row=r0, start_column=c0, end_row=r1, end_column=c1)
    for r in list(ws.row_dimensions.keys()): ws.row_dimensions[r].hidden = False
    for r, h in hid.items():
        if h: ws.row_dimensions[r + n if r >= idx else r].hidden = True
def headers(ws):
    # cells that the base parse used as block titles
    titles = set(l.split('|')[2] for l in base)
    for row in ws.iter_rows():
        for c in row:
            if isinstance(c.value, str) and re.sub(r'\s+', ' ', c.value).lower().replace('(', '').replace(')', '').strip() in titles: yield c
def is_name_cell(c, nm):
    return isinstance(c.value, str) and re.sub(r'[^a-z]', '', c.value.lower().split('(')[0]) in nm
def M_blank_top(wb):
    for ws in wb.worksheets: insert_rows(ws, 1, 2)
def M_unmerge_headers(wb):
    for ws in wb.worksheets:
        for m in list(ws.merged_cells.ranges):
            if m.min_row > 4: ws.unmerge_cells(str(m))
def M_unmerge_all(wb):
    for ws in wb.worksheets:
        for m in list(ws.merged_cells.ranges): ws.unmerge_cells(str(m))
def M_spaces(wb):
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and not c.value.startswith('='): c.value = '  ' + c.value.replace(' ', '  ') + '  '
def M_caps_names(wb):
    nm = set(l.split('|')[1] for l in base)
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if is_name_cell(c, nm): c.value = c.value.upper()
def M_lower_headers(wb):
    for ws in wb.worksheets:
        for c in headers(ws): c.value = c.value.lower()
def M_bracket_headers(wb):
    for ws in wb.worksheets:
        for c in headers(ws):
            if not c.value.strip().startswith('('): c.value = '(' + c.value.strip() + ')'
def M_dot_numbers(wb):
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, (int, float)) and 1 <= c.value <= 40 and c.column in (1, 4, 5): c.value = '%d.' % c.value
def M_text_numbers(wb):
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, (int, float)) and 1 <= c.value <= 40 and c.column in (1, 4, 5): c.value = str(int(c.value))
def M_military(wb):
    for ws in wb.worksheets:
        for c in headers(ws):
            c.value = re.sub(r'\b(\d{1,2})[:.](\d{2})\b', lambda m: '%02d%s' % (int(m.group(1)), m.group(2)), c.value)
def M_ampm(wb):
    for ws in wb.worksheets:
        for c in headers(ws):
            def f(m):
                h, mi = int(m.group(1)), m.group(2)
                return '%d:%s%s' % (h % 12 or 12, mi, 'am' if h < 12 else 'pm')
            c.value = re.sub(r'\b(\d{1,2}):(\d{2})\b(?!\s*(am|pm))', f, c.value, flags=re.I)
def M_hidden_old(wb):
    for ws in wb.worksheets:
        insert_rows(ws, 12, 1); ws.cell(12, 2).value = 'Oldname Should Notappear'; ws.row_dimensions[12].hidden = True
def M_strip_index(wb):
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, (int, float)) and 1 <= c.value <= 40 and c.column in (1, 4, 5): c.value = None
def M_blank_between(wb):
    for ws in wb.worksheets:
        for c in list(headers(ws)):
            pass
        insert_rows(ws, 25, 1)
def M_name_dash_notes(wb):
    nm = set(l.split('|')[1] for l in base); k = 0
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if is_name_cell(c, nm) and k % 4 == 0: c.value = c.value.strip() + ' - (sick bay)'
                if is_name_cell(c, nm): k += 1
def M_last_first(wb):
    nm = set(l.split('|')[1] for l in base); k = 0
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if is_name_cell(c, nm) and ',' not in c.value and '(' not in c.value and k % 3 == 0:
                    p = c.value.split(); c.value = p[0] + ', ' + ' '.join(p[1:])
                if is_name_cell(c, nm): k += 1
MUTS = [M_blank_top, M_unmerge_headers, M_unmerge_all, M_spaces, M_caps_names, M_lower_headers, M_bracket_headers, M_dot_numbers,
        M_text_numbers, M_military, M_ampm, M_hidden_old, M_strip_index, M_blank_between, M_name_dash_notes, M_last_first]
only = sys.argv[2:] 
print('base crew', len(base), 'unique', len(basen))
for M in MUTS:
    if only and M.__name__ not in only: continue
    wb = openpyxl.load_workbook(SRC); M(wb); p = '%s/%s.xlsx' % (OUT, M.__name__); wb.save(p)
    got, err = names(p)
    if got is None: print('%-20s CRASH %s' % (M.__name__, err)); continue
    gn = sorted(set(l.split('|')[0] + '|' + l.split('|')[1] for l in got))
    miss = [x for x in basen if x not in gn]; extra = [x for x in gn if x not in basen]
    if M is M_hidden_old: extra = [x for x in extra]
    print('%-20s crew %3d  missing %2d  extra %2d %s %s' % (M.__name__, len(got), len(miss), len(extra), miss[:4], extra[:3]))
