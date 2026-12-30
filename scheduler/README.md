# ReCrew Scheduler

ReCrew Scheduler builds the daily breakfast and lunch crew schedule: the main dining room (MDR), the W.F.M / Horizon Court duties, and other duties (Quarantine team, BellBox pantry, water station…). It checks MLC rest rules on every change, prints a designed PDF for the notice board, and saves an Excel file that Crew Assigner reads as it is.

Dinner is not planned here; it has its own schedule. Its hours (16:40–23:00 by default, and movable per person and day on the board) still count in the rest checks.

It is one offline file, `dist/ReCrewScheduler.html`. It opens from disk in Edge with no install and no internet. `dist/Open ReCrew Scheduler.bat` opens it in its own app window. Data is kept in **recrew_db**, a file next to the app (see below), and a copy in the browser (IndexedDB).

## recrew_db: the data file

**Crew Assigner uses the same file.** Keep `CrewAssigner.html` in this folder: it opens the day's W.F.M crew straight from recrew_db, follows changes made here, and keeps its own stations, placements and history in the same file (its own part, `"assigner"`, which the Scheduler writes back untouched). ☰ → **Crew Assigner: W.F.M stations ↗** opens it. See the main README.

- **Where:** `recrew_db.js` in the same folder as `ReCrewScheduler.html`. Its content is JSON after `window.RECREW_DB =`.
  - Why `.js` and not `.json`: a page opened from disk may read a file beside it only as a script. A `.json` file there cannot be read without the user picking it. The `.js` file is read at start with no question asked.
- **At start:** the app reads `recrew_db.js` beside it and compares it with the browser's copy; the newer one is used.
  - If there is none, it asks: **Create new recrew_db** (pick the app's folder; what the browser has goes into it) or **Locate recrew_db…** (pick the folder that holds one), or **Not now** (browser only).
- **Saving:** every change is saved to the file as well, about a quarter of a second after the change.
  - Writing needs the folder, given once per computer with the folder picker. Edge remembers it. On later starts Edge may want one click to allow saving: the button at the top then reads **Allow saving**.
  - The button at the top shows the state: ● recrew_db (saving), Allow saving, not saving (read from the folder, but not given on this computer yet), No recrew_db, changed (see below).
- **History:** the first save of each day first keeps the file as it was in `recrew_db_history/recrew_db_<date>.json`. The last 30 days are kept. ☰ → Open a backup opens one.
- **Two places at once:** if someone saved recrew_db after this window read it (another computer on a shared folder, another window), saving stops and the app asks: open theirs, or keep mine.
- **Moving to another computer:** copy the folder (app, `recrew_db.js`, history). The app there reads the data at once; give it the folder once to save.
- `recrew_db*` files are git-ignored: they hold real names.

## Phase 1: what is in it

- **Master list import** (☰ → Import the crew master list, or Roster):
  - The header row is found by itself. Each column is matched by its heading: crew number, name or surname + given names, position, department, sign-on, sign-off, cabin, nationality.
  - Headings like the ship's crew list are known: StaffNo, Surname, Forenames, Dept4, Job4 (the position; Rank4 is left out), Date On (sign-on), Date Leave (sign-off). A number after a heading ("Dept4") is ignored when matching.
  - Any correction you make is remembered for the next list. A column you mark "not used" stays unused; headings the app simply did not know are not remembered, so they are picked up once it learns them.
  - "My crew" is a saved filter on department and position. Your ticks are saved as soon as you press Next, even if you then cancel, and ticks for a position nobody holds on this list are kept for the next one.
  - A re-import shows new joiners, leavers, changes and possible renames or new numbers before anything changes. Notes, days off, dinner settings and confirmed name spellings survive every re-import.
- **Schedule import** (☰ → Import schedules: pick one file or many old ones at once). Every file is read with Crew Assigner's reader and becomes a day on the board; a workbook whose sheets carry different dates gives one day per date. One review screen shows everything before anything changes:
  1. **Days:** date, sea or port, and port from each file, editable. A day already planned is kept unless you tick "replace". Two files of the same date: the first one is used.
  2. **Duties:** every heading of the files, grouped by name and hours. Headings written differently are one duty: times, "@", "from … till", "REPORT", remarks in brackets and spellings (W.F.M = WFM, BBX = BellBox, Fresco Baldi = Frescobaldi) don't count. A duty the files split in time (HC Service 11:30-13:30, then 13:30-15:30) stays two duties. Each group goes to a duty of ours: the same name (the one whose hours fit), the station duty for a station chart, one part of a combined heading ("(BREAKFAST HC ON DUTY …) & (BBX Pantry …)"), the line above a role ("WAITERS" under "TEA TIME HC ON DUTY"), or a similar name. Otherwise it becomes a new duty. You can change each one to another duty, a new one, or "leave out". Your choices are remembered for the next files.
  3. **Template hours:** for each duty and kind of day, the hours most people worked across the files. Where they differ from Templates, you see the evidence ("17 of 54 places on 2 days; also 05:30-11:30 ×37") and choose: update the template, or keep ours, in which case those people keep the hours they worked as their own hours. A heading with only a start ("REPORT @ 10:00") is shown as 4 hours to check. People's own hours (the Dine Line) count too.
  4. **Names:** once for all the files. Names that match the master list exactly, or a spelling you confirmed before, go straight in. The rest are shown with suggestions (typos, missing middle names). Confirmed spellings are kept.
- **Kinds of day:** sea day, port day and **turnaround day** (guests leave and new ones board). The day's pill shows it (brown for turnaround); Excel and the PDF print TURNAROUND DAY. Crew Assigner reads a turnaround day as a port day.
- **Templates:** duties with their times on sea, port and turnaround days, headcount targets for each, page (MDR / WFM / Others) and print half. Others is for whatever is not W.F.M related; saves from before moved their non-W.F.M duties there once (change it back with the select).
  - **Hours take digits only** and are corrected as you type: 0630, 630 or 6 → 06:30 / 06:00, 1100 or 11 → 11:00, 130 → 13:30 (no duty starts before 05:00). Letters and signs don't go in; four digits move on to the next field; a click selects the field so typing replaces it. "+ part" adds a second (or third) part, × removes one. Nothing wrong is saved: a time that can't be (2575), an end before its start, or overlapping parts are shown in red with the reason. A part half typed waits until both ends are in.
  - Each kind of day has an **Active** tick: a duty runs only on the kinds of day it is ticked for, e.g. Water Station on port days only, Wheelchair Assistance on turnaround days only. Unticked, its times are kept but greyed out, and it is left off those days: not on the timeline, not in "add a duty", and not carried over when a day is made from another day's team (not even people with their own hours on it).
  - Turnaround days start with the port day's times (older data too). Headers written "(SEA DAY …) (PORT DAY …)" give turnaround days the port hours; "(TURNAROUND DAY …)" gives them their own.
  - Old schedules: a new duty is ticked for the kinds of day it was seen on in the files. A kind of day the files never had is left ticked.

- **Day board:**
  - one row per person, with a bar per duty from 05:00 to 23:30;
  - drag a bar to move it, or its ends to stretch it (15-minute steps);
  - drag a name from the list onto a duty, or tap a name and then a duty;
  - click a bar for exact times, lead, note or a change of duty;
  - a headcount curve per duty, with its target line;
  - a new day starts empty, or from another day's team with the right sea/port times.
- **Dinner on the timeline:** the dinner bar of each person moves and stretches like a duty: drag the middle to move it, an end to stretch it (in steps of the board's snap). A moved dinner has a dashed outline and counts for the rest checks and the two-places-at-once check with its new hours. Clicking it opens a small dialog: works dinner on that day or not, From / Until (digits only, 1700 is 17:00), and "Usual hours" to put it back. A day made from another day's team keeps moved dinners; Clear board forgets them. The usual hours stay in Rules.
- **Panel sizes:** drag the divider between the crew list and the timeline, or between the timeline and the checks (a ↔ shows on hover), to make a panel wider or narrower. The widths are kept on this computer; double-click a divider for the usual width.
- **Position filter** (under Find crew): shows one position only, e.g. Head Waiter, with how many people hold each. It works with the search and "Free today only", and is remembered. "No position" lists people without one.
- **Pick several:** Ctrl+click names in the crew list (Shift+click for a run), or tick "Pick several" on a touch screen; Ctrl+click on timeline names picks people already on the day. Then tap a duty, drag them onto one, or use the bar under the list: "Add to a duty…", "Take off the day", Clear. On the station chart they fill the place tapped and the next free places. Esc clears the picks.
- **Remove from the timeline:** each row on the timeline has a tick box, and each duty heading one that ticks its whole group (Shift+tick for a run, Ctrl+click on a name works too). With anyone ticked, the bar above the timeline shows "N selected · Remove selected · Clear selection"; the Delete key (or Backspace) does the same as Remove selected. The people are taken off the day, all their duties; Undo brings them back. One duty only: right-click its bar → Take off.
- **Clear board** (above the timeline): takes everyone off the day, with its station charts and dinner changes; the day stays (sea or port, port name). Undo brings it back.
- **Crew card:** click a name on the timeline, double-click one in the crew list, click a name in the Roster, or right-click → Crew card. Three tabs:
  - **This day:** the person's duties (edit each), add a duty, dinner, day off.
  - **Profile:** name, number, position, department, nationality, cabin, sign-on and sign-off, works dinner, days off, notes. What you change on someone from the master list is kept ("✎ kept") when the list is imported again; a link lets the list update those fields again. A changed name keeps the old one as a known spelling, so schedules still match it.
  - **Skills:** tick what the person is good at, from preset skills in six groups: Guest service (Welcoming, Greeter, Smiley …), Sales (Upseller …), Pace & teamwork (Fast …), Know-how (Knowledgeable …), Leadership, Languages. A skill not in the list can be typed and added with its group. The skills show at the top of the card, as a column in the Roster, and the crew list search finds people by skill (e.g. "upsell"). Templates → Skills renames, adds or deletes skills (a deleted one is taken off everyone; "Restore the presets" puts back deleted presets). Saves with the first presets (posts, safety …) get the new ones; old ones that someone has ticked stay.
  - **Work & hours:** hours in the last 7 and 30 days, days worked since sign-on, days off; a bar chart of the hours of each of the 28 days up to the day on the board (dinner included; hover a day for its figure); the duties done and how often; and every planned day with its duties, hours, stations and dinner. A day there opens that day.
- **Two places in a day** (right-click a person on the timeline, a bar, or a name on the station chart): "Add second duty" lists the duties of the day not yet theirs, the other location (MDR or W.F.M) first, each with its hours and an "overlaps" mark. A duty that overlaps opens the times to trim. The same menu edits the duty that was clicked, takes the person off it, or opens Day details, which also has an "Add a duty" list for touch screens.
- **Medical off** (crew card → Profile: tick **Medical off**, then set **Off until** with the date and time picker, e.g. Mon 7 Dec 14:00).
  - From the open day until then they are not on the schedule: their duties in that time come off (Undo puts them back), and they can't be put on a duty.
  - On the last day they are available again from that time: a duty that starts earlier is flagged in Checks.
  - It ends by itself after that time; untick to end it early. A new time can be set the same way.
  - The crew list shows "medical off" and "until Mon 7 Dec 14:00" (on the last day: "medical off until 14:00 today"); the Roster and the crew card show it too.
  - The printed crew list reads MEDICAL OFF · UNTIL MON 7 DEC 14:00 on their line, and counts them at the foot.
- **Crew in charge** of a venue (crew card → Profile: tick **Crew in charge** and write what of, e.g. Crown Grill) are off this schedule on every day until it is unticked.
  - Their duties from the open day on come off (earlier days stay as they were); Undo puts them back.
  - They can be scheduled only on the duties of the **CREW IN CHARGE** page (a fifth template beside MDR, W.F.M and Others; Templates → page "Crew in charge"). It comes with one duty, CREW IN CHARGE ON DUTY 06:30-10:30 & 11:30-14:30, to rename or change; add more as needed. Those duties are for the crew in charge only.
  - Anywhere else (drag, pick, copy a day, Switch team, second duty) they are refused with the reason, and the checks flag one left on another duty (or a regular crew member on a CREW IN CHARGE duty).
  - In the crew list they are in their own **CREW IN CHARGE** group at the bottom, with the venue; they can be picked and dragged like everyone. The Roster shows an "in charge" tag.
  - Printed: a CREW IN CHARGE duty page when one of them is on it, and the crew list ends with a **CREW IN CHARGE** heading: their duties and timeline, or IN CHARGE · the venue.
  - Untick to put them back on the schedule (their CREW IN CHARGE duties from the open day on come off); the venue is remembered.
- **Click a duty** in the list above the timeline (with nobody picked):
  - When people are on it, the timeline scrolls down to them and their rows flash.
  - When nobody is on it, a card opens: its page, today's hours and manning ("Nobody yet · 0 of 4 needed"), its hours for sea, port and turnaround days, how to man it, and **Edit in Templates…**, which opens Templates at that duty.
  - With crew picked, a click still puts them on the duty.
- **Switch team** (button above the timeline): pick two shifts, e.g. BREAKFAST MDR OPENING and BREAKFAST MDR. Everyone on the first goes to the second and the other way round. They take the new shift's hours (personal hours are reset, and the message names whose), and keep their lead mark and note. Someone on both stays on both. When both shifts have a station chart, the charts go with their teams. Undo puts it back.
- **MDR stations:** the breakfast and lunch station charts, with the station in the middle: Waiter | ST # | tables | Junior waiter, CLOSED in grey. Leads are listed above the chart.
  - The crew list on a station screen comes in sections: Waiters, Junior waiters, then Other positions. The position is read as the crew list writes it (WTR / JWTR, Waiter / Jr. Waiter / Asst. Waiter).
  - The lists in the places offer waiters only on the left and junior waiters only on the right (everyone, if nobody on the chart has a waiter or junior waiter position). Picked crew put on the chart go to their own side: waiters on the left, junior waiters on the right.
  - Templates → "MDR stations": the list of stations and their tables, with colours (blue, yellow …), and rows like PASTRY, TOAST, STBY / SET-UP and HOST. Templates → duties: tick "Stations" for the duties that have the chart (BREAKFAST MDR and LUNCH MDR to start with). Lunch has its chart on the days LUNCH MDR runs, that is, on the days it has times in Templates or people on it.
  - On the board, switch **Timeline | Stations**. Only the crew on that duty are offered. Drag a name onto a place, tap a name and then a place, or pick from the list in each place. Picking someone already placed moves them, and whoever was there takes their old place. "Also here" gives a second place (e.g. a station, then pastry).
  - A name dragged from the crew list joins the duty and gets the place in one step.
  - **Copy stations from BREAKFAST MDR** (on the lunch chart): copies the closed stations and every place. Breakfast crew who are not on lunch can be left out or added to LUNCH MDR with its hours; the breakfast leads lead lunch too. It replaces what lunch had; Undo puts it back.
  - Tick "closed" to close a station for the day. Leads appear on the ST # line (set "Leads this group" on the Timeline).
  - Notes (amber, not errors): people on the duty without a station, open stations with nobody, someone on two places.
  - A new day made from another day's team keeps its chart. Anyone taken off the duty loses their place.
  - The PDF shows the chart as a table (a second chart, lunch, gets a page of its own), closed stations greyed out. Excel puts the chart in the left half of the MDR page and the other MDR groups on the right. Until someone has a station, the duty prints as a plain list. Anyone still without a station goes on rows with no number under the stations, as on board.
  - Like a schedule from the ship, Crew Assigner treats a chart with stations as another dining room and leaves it out (or reads it, with each person's station, if asked to read every room).
  - Importing a schedule reads the chart too, closed stations included, and can take the newest file's stations and tables as the station list.
- **Checks** (live, red): MLC 2006 A2.3 rest and availability.
  - Rest: 10 h in any rolling 24 h, 77 h in any 7 days, at most 2 rest periods with one of at least 6 h, at most 14 h between rest periods. A break under 60 minutes is not rest.
  - The week before and after each day is taken into account.
  - Availability: before sign-on, after sign-off, day off, left the list, two places at once (dinner included).
  - "Signs off this week" is a note, not an error.
  - Every check has a **Show me** link.
- **Print** makes a PDF (A4 landscape, one page per sheet when it fits: MDR, W.F.M, Others; the W.F.M and Others pages run from the earliest duty to the latest) and opens it in a new tab, where Edge prints it or saves it. ☰ → **Save the schedule as PDF** downloads it.
  - The W.F.M page comes in two parts, **BREAKFAST** then **LUNCH** (from a column of its own), each with its head count. Everyone is listed under each service their own hours cover: breakfast when at least 30 minutes fall in 06:00-10:30, lunch when more than an hour falls in 11:30-15:00 (the same rule as Crew Assigner). Someone on 09:30-11:00 & 11:30-15:00 is in both. A duty's card shows the hours of that service (LUNCH W.F.M: 09:30-11:00 under breakfast, 11:30-16:00 under lunch); hours in neither service (tea time 15:00-16:00) stay on the card.
  - **Crew list A-Z**, after the duty pages: one line a person, by surname, so everyone finds their own day at a glance.
    - Each line: name, position, the duties with their hours, station (ST 5, PASTRY), LEAD and note, a timeline over the hours worked that day (a bar a duty in its colour with the shift's name on it, cut to fit) and the total of breakfast and lunch hours (dinner is not shown or counted; time on two duties at once counts once).
    - Someone with the day off reads **DAY OFF**. Two duties that don't fit on one line go on two.
    - The letters are as big as fit the fewest pages (about 25-30 people a page).
  - **Print** and **Save PDF** first ask which pages: **Duty pages**, **Crew list A-Z**, or both (the default). The choice is remembered.
  - Each duty is a card: its colour, name, number of people and hours on top; leads with a LEAD tag; then numbered names, with personal hours or a note in grey at the right.
  - The station chart is a table: ST | waiter | tables | junior waiter; closed stations greyed out; station colours kept. Posts without tables (PASTRY, STBY / SET-UP…) are named in the tables column. Crew on the duty without a station yet are not printed (nor counted in its header).
  - Cards flow down the columns; a long one continues in the next column with its header repeated.
  - The letters are made as big as fit the page (15 pt at most) without cutting a name short; the station chart and the other duties each get their own size.
  - Made with jsPDF and the Inter font (SIL Open Font License, `scheduler/fonts/`), both inside the one file.
- **Excel** in the on-board layout, for Crew Assigner (the station chart keeps the file's own format: ST # | tables | waiter | junior waiter; an Others sheet joins MDR and WFM).
  - Headers are written as `LUNCH W.F.M 09:30-11:00 & 11:30-16:00`.
  - Leads are dark rows above their group.
  - Personal hours and notes go in brackets after the name.
- While red problems remain, printing or exporting asks for a reason. The reason is logged (Rules → Go-aheads).

The rest check is a planning pre-check. The ship's hours-of-rest system stays the official record.

### How "at most two rest periods" is judged

The 10 h and 77 h minimums are checked on every rolling window. The two-period rule is judged on the 24 hours from each start of work. A window that started mid-night would cut the night's rest in two and wrongly flag the legal 6 h + 4 h day.

## Build and test

```
npm install
npm run build:scheduler       # writes dist/ReCrewScheduler.html
npm run test:scheduler        # rules engine, master list, model, Excel round trip, recrew_db, browser end to end
```

- **Unit tests** (`scheduler/test/*.test.js`, Node's own test runner):
  - the rest engine, compared against a minute-by-minute brute force;
  - master-list import and re-import;
  - name matching;
  - the day checks;
  - the Excel export, read back with Crew Assigner's `src/parser.js` and imported back into the Scheduler;
  - the PDF layout: everyone printed in full, nothing outside the page, one page per sheet, big letters on small days;
  - the crew card's record and hours, picking several, clearing the board, card edits kept by the master list import (`crewcard.test.js`);
  - lunch (`lunch.test.js`): copying breakfast stations to lunch, Switch team, both charts through Excel, Crew Assigner and the import, and the PDF page for lunch;
  - dinner moved for one person and day (`dinner.test.js`): rest and clash checks, a new day, Clear board;
  - turnaround days and the Active ticks (`turnaround.test.js`): defaults, older data, new days, Excel and Crew Assigner's reading, old schedules;
  - old schedules (`legacy.test.js`): spellings, split duties, combined headings, the most common hours (update or keep), remembered choices, planned days; both real schedules when they are in `fixtures/real/`;
  - the station chart: placing, swapping, closing, carrying to a new day, the Excel layout, Crew Assigner's reading of it, and the import (a real schedule is tested too when one is in `fixtures/real/`).
- **End to end** (`e2e.test.js`, Playwright with Chromium, on the built file): import the master list twice, import a schedule, break a rule by dragging and undo it, drop a name on a duty, export, print, place crew on stations (drag, tap, list) and close one, make a new day, reload, copy breakfast stations to lunch, switch two teams, add a second duty from the right-click menu, pick several onto a duty, clear the board, the crew card, import old schedules (replace a planned day, leave a duty out), the position filter, Active ticks and a turnaround day, digits-only template hours, moving and editing a dinner bar, resizing the panels.
- **Test files:** `make-fixtures.js` writes made-up files in the shape of the real ones to `scheduler/test/fixtures/` (not in git). Real schedules contain names, so they stay out of the repository too. Put them in the same folder.

## Source

| File | What it does |
|---|---|
| `src/time.js` | Times as minutes; reads every way hours are written on board ("@ 5:30 TILL 11:30", "11:30 TILL 1:30", "12:00 AM - 2:30 PM", sea/port variants). |
| `src/rest.js` | MLC rest rules on absolute minutes (rolling windows across midnight). |
| `src/names.js` | Name keys and fuzzy matching. |
| `src/master.js` | Master list: header detection, learned mapping, records, filter, review of changes. |
| `src/model.js` | The state, day checks, coverage, new day from a template, schedule import. |
| `src/legacy.js` | Old schedules in: duty names made comparable, split duties, matching, the most common hours, applying the plan. |
| `src/layout.js` | The groups of each sheet, and the on-board Excel layout (xlsx-js-style). |
| `src/pdf.js` | The printed schedule as a PDF: layout engine and drawing (jsPDF, Inter). |
| `fonts/` | Inter Regular, SemiBold and Bold, cut down to Latin letters, with their licence. |
| `src/store.js` | The browser's copy (IndexedDB) and JSON backups. |
| `src/dbfile.js` | recrew_db: the file next to the app, its history and the check for saves made elsewhere. |
| `src/app.*` | The screens. |
| `build.js` | Inlines everything (and Crew Assigner's reader) into one file. |
