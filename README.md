# Crew Assigner (offline branch)

Crew Assigner reads the daily dining-crew schedule (.xls/.xlsx/.csv/.pdf) and lets managers place crew on stations by drag and drop (or tap on a phone). It prints crew sheets, a floor map and a check-off list, keeps a work history per person, and saves to a JSON database file.

This branch holds the **source of the offline single-file app**, and its sister app **ReCrew Scheduler** (`scheduler/`, built to `dist/ReCrewScheduler.html`), which makes the daily schedule that Crew Assigner reads. See `scheduler/README.md`. The online parts (Cloudflare Worker, crew and manager pages) are on `main`.

© All rights reserved · Created by Ahmet Saygin VAROL

## Build

```
npm install
npm run build
```
This writes `dist/CrewAssigner.html`: one self-contained file with every library inlined, which works with no internet. `dist/Open Crew Assigner.bat` opens it as an app window in Edge on Windows.

## Source

| File | What it does |
|---|---|
| `src/parser.js` | Reads messy schedule workbooks: page halves, group headers with times, numbered names, leads, roles, label-left shifts, formulas and stale values, hidden rows, crossed-out names, older-day sheets, two people in one cell, CAPITAL names, many time formats. Returns entries + blocks + meta + warnings. |
| `src/pdfsheet.js` | Turns a PDF export of the schedule back into a sheet grid (text + table lines) for the same parser. |
| `src/app.js` | The app: services (breakfast/lunch), sessions, stations, drag/tap placement, history and Repeat, remarks, must-staff stations (`*`), time-frame strip per station, floor map view, printouts, Excel export. |
| `src/floormap.js` | The dining room drawing and the position of each station on it. |
| `src/db.js` | The JSON database file (File System Access API; manual download/open on phones). |
| `src/sync.js` | Optional cloud sync engine, used with the Worker on `main`. Inactive until connected. |
| `src/app.html`, `src/app.css` | Markup and styles. |
| `build.js` | Inlines everything into `dist/CrewAssigner.html`. |

## Tests

- **Browser tests:** Playwright (Python) against `dist/CrewAssigner.html`, e.g. `python3 test/release_test.py`.
- **Parser tests:** Node scripts, e.g. `node test/audit.js <schedule.xlsx>` lists anything that looks like a name but wasn't read. `test/parser_robust_test.sh` checks the reader against messy variants of real files.

Real schedules contain crew names, so they are **not** in this public repository. Put your own files in `test/fixtures/` (ignored by git) and adjust the paths at the top of the tests. Some tests still point to the original development paths.
