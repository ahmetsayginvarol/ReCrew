# Crew Assigner (offline branch)

Crew Assigner reads the daily dining-crew schedule (.xls/.xlsx/.csv/.pdf) and lets managers place crew on stations by drag and drop (or tap on a phone). It prints crew sheets, a floor map and a check-off list, keeps a work history per person, and saves to a JSON database file.

This branch holds the **source of the offline single-file app**, and its sister app **ReCrew Scheduler** (`scheduler/`, built to `dist/ReCrewScheduler.html`), which makes the daily schedule that Crew Assigner reads. See `scheduler/README.md`. The online parts (Cloudflare Worker, crew and manager pages) are on `main`.

© All rights reserved · Created by Ahmet Saygin VAROL

## With ReCrew Scheduler: one data file

Keep `CrewAssigner.html` in the same folder as `ReCrewScheduler.html` and its `recrew_db.js`. Then Crew Assigner works from the Scheduler's plan, with no Excel file in between:

- **The day's W.F.M crew come from recrew_db.** On opening, Crew Assigner reads `recrew_db.js` beside it (no question asked) and, when nothing is open, opens today's planned day (or the next one). Only the duties on the Scheduler's W.F.M page are read: not the MDR, not the Others page. Leads, personal hours and notes come along. **ReCrew day** in the top bar lists every planned day with its W.F.M headcount.
- **Changes in the Scheduler show up by themselves.** recrew_db is read again every 15 seconds and when the window is used again. Someone added, removed or given other hours there appears here, with everyone else's placements kept ("Updated from ReCrew Scheduler: 7 of 7 placements kept"). No date or service question is asked.
- **One database.** Crew Assigner's own database (stations, every breakfast and lunch, crew history, notes) is saved into the same `recrew_db.js`, in its own part (`"assigner"`). Each app writes only its own part and keeps the other's as it is, so the Scheduler's "changed elsewhere" check is not set off by Crew Assigner.
  - On a computer where the Scheduler was already given the folder, Crew Assigner uses it with no question (Edge may ask once a session to allow saving: click **Reconnect recrew_db**).
  - Elsewhere: Database file → **Use recrew_db (shared with ReCrew Scheduler)…** and pick the folder once. What was in this browser and in the file is merged, as when opening a database file.
  - Before that, Crew Assigner's work in recrew_db is still read on opening, so another computer sees the same placements.
- The Scheduler's ☰ menu has **Crew Assigner: W.F.M stations ↗**, which opens it from the same folder.
- An Excel or PDF schedule can still be opened as before; a day opened from a file does not follow recrew_db.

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
| `src/db.js` | The JSON database file (File System Access API; manual download/open on phones), or Crew Assigner's part of `recrew_db.js`. |
| `src/recrew.js` | ReCrew Scheduler's `recrew_db.js`: reads it beside the app, turns a planned day's W.F.M crew into the reader's entries and blocks, and saves Crew Assigner's part of the file. |
| `src/sync.js` | Optional cloud sync engine, used with the Worker on `main`. Inactive until connected. |
| `src/app.html`, `src/app.css` | Markup and styles. |
| `build.js` | Inlines everything into `dist/CrewAssigner.html`. |

## Tests

- **Browser tests:** Playwright (Python) against `dist/CrewAssigner.html`, e.g. `python3 test/release_test.py`.
- **With ReCrew Scheduler:** `node --test scheduler/test/assigner.test.js` runs both built apps on one `recrew_db.js` in Chromium.
- **Parser tests:** Node scripts, e.g. `node test/audit.js <schedule.xlsx>` lists anything that looks like a name but wasn't read. `test/parser_robust_test.sh` checks the reader against messy variants of real files.

Real schedules contain crew names, so they are **not** in this public repository. Put your own files in `test/fixtures/` (ignored by git) and adjust the paths at the top of the tests. Some tests still point to the original development paths.
