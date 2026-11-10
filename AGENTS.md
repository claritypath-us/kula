# AGENTS.md

Notes for agents working in this repo.

## Project

Static, browser-only family tree ("Kula") published with GitHub Pages from
`docs/`. **Public repo** — never commit private data (the untracked `rawdata/`
CSV dump predates the panchang work and stays untracked; `private/` is
gitignored).

- Source of truth: a Google Sheet → Kula add-on GEDCOM 5.5.1 export →
  `scripts/import_gedcom.py` → `docs/data/trees/<tree>/tree.json`. Never edit
  `tree.json` by hand; regenerate it. The default tree lives at
  `docs/data/trees/peru/`.
- Relationships are entered in the sheet's `KG` tab as readable triples
  (`SUBJECT`, `PREDICATE`, `OBJECT`), e.g.
  `VenkiteswaraIyerA001 spouseOf RajammalA002` (REF_NAME = FULL_NAME without
  spaces + PID). The GEDCOM exporter converts those triples into `FAM`
  records; the importer
  rebuilds the union/children model from them. `KG` is the only relationship
  store: the old `Unions`/`Offsprings` tabs are gone and are not read.
- Multiple independent trees can coexist in one site. Configure them in
  `docs/config.yml` under `trees:`; each tree has its own data folder
  (`<folder>/tree.json`, `vedic.json`, optional `panchang/`). Use
  `scripts/import_gedcom.py --gedcom <path> --tree <id>` to write to
  `docs/data/trees/<id>/`. Per-tree `auth.google.allowed_domains` /
  `allowed_emails` can gate the UI on a static site, but the underlying JSON
  files remain public URLs.
- Each tree can declare `title` and `subtitle` in `config.yml` (or in
  `tree.json`); the UI header, page title and last-updated timestamp are
  tree-specific and update when you switch trees.
- Config: `docs/config.yml` (site, theme, auth, `panchang:` block,
  `source.tabs`, and `trees:`).
- Python work always uses the uv-managed venv: `uv venv && uv sync`, then
  `.venv/bin/python`. Dependency declarations live in `pyproject.toml`;
  `uv.lock` is committed.
- Frontend is ES modules in `docs/assets/`, no build step. Modules are pure
  string/DOM-free where possible so they can be tested in Node via
  `data:` URL imports: `node --test scripts/test_frontend.mjs`.
- The **Wheel** view (`docs/assets/wheel.js`) is a true SVG sunburst rooted
  on the focus person. It renders filled arc segments, places female spouses
  above the focus and male spouses below, shows children in the next outer
  ring, and supports zoom, pan, rotate, click-to-re-root, parent/up
  navigation, a top-ancestor shortcut, and a paternal/maternal Vedic lineage
  trace with a dashed spine and ॐ markers.
- Wheel labels are sized per arc and never leave their sector. The fitter checks
  the four corners of the text block against the annulus and the sector exactly
  (a chord-at-the-inner-edge estimate is not enough: a wide horizontal label
  leaves the ring at its outward corner). It tries a horizontal block and a
  radial one — a narrow sector has no room across, but has the whole ring
  thickness along the radius — and keeps whichever allows the larger font.
  Wrapping beats shrinking, shrinking beats overflow, and initials are the last
  resort for slivers. Radial labels are rotated about their anchor and kept
  within ±90° so they never read upside down.
- The wheel legend is exactly one row per generation. A row reads
  `GEN D · 1941–2021` only when **every** member of that generation has a
  death year; otherwise the end stays open (`GEN D · 1941–`). The begin year
  is the earliest birth year in the generation. Years fall back to the year in
  the display date when `birth.year`/`death.year` is null.
- `#wheel-legend` already carries `.wheel-legend`; `wheelLegendHTML` returns
  rows only. A second nested copy of that absolutely-positioned class rendered
  as an empty box and clipped the last row on narrow screens.
- `.wheel-canvas` uses `transform-origin: 0 0` and the SVG is offset by half
  its size in markup, so `state.x`/`state.y` is the wheel centre. Do not set
  `transform-origin: center center` again — that parked the wheel off the
  bottom-right corner and left the view looking blank.
- The wheel must be centred on the **whole** visible stage, not on the stage
  minus the details panel. The panel is an overlay, not a layout column; the
  legend is the only thing that dodges the panel (`placeWheelLegend`).
- If the wheel is not centred on first paint, the real cause is usually that
  the page is wider than the viewport. Check `document.documentElement.scrollWidth`
  against `window.innerWidth`: the `.app` grid clamps the column to the viewport,
  the `.topbar` stays one row and shrinks rather than overflowing, and the search
  field has `min-width: 0` so its input does not impose a min-content floor.
- The wheel is refitted when its stage changes size, not just when the window
  does (`ResizeObserver` on `#wheel-stage`): the toolbar wraps and the footer
  appears after the first paint, so fitting on the initial size left the wheel
  off-centre by the difference.
- Browser zoom and wheel zoom are deliberately separate. Plain wheel and the
  dedicated − / + buttons zoom the wheel; Ctrl/⌘ + wheel passes through to the
  browser (this is also how trackpad pinch arrives on desktop); two-finger pinch
  on the stage is handled by the browser via `touch-action: pinch-zoom`. Single
  finger drag still pans the wheel.
- The wheel route must not auto-open the details panel; the panel should only
  appear after the visitor clicks a person.

## Panchangam / tithi calendar (added Nov 2026)

- Engine: `scripts/panchang/` (config, astronomy, engine, matcher, festivals,
  sources, ics, server, google_calendar, cli). Wrapper: `scripts/panchangam.py`.
  Tests: `scripts/test_panchang.py`.
- Astronomy: Swiss Ephemeris (`pyswisseph`), **Lahiri ayanamsha**, sidereal.
  Ritual rules: death tithi at **aparahna** (13:30–16:00) when no death time,
  birth nakshatra at sunrise, solar masa at sunrise (Tamil tradition;
  `masa_system: solar`), lunar amanta month kept as tie-breaker when a tithi
  occurs twice in one solar month.
- Build: `.venv/bin/python -m scripts.panchang build --years 2026,2027` →
  `docs/data/trees/peru/panchang/` (index.json + per-year
  `panchang-<year>.json/.ics` + combined `panchang.json/.ics`).
  `--daily`/`--members` write large optional dumps (not needed by the site).
  `.venv/bin/python -m scripts.panchang validate` runs sanity checks;
  `explain <PID> --year Y` shows a derivation.
- Site integration: Tithis tab (`#/panchang`, `#/panchang/<PID>`,
  `?y=YYYY&k=kind`) rendered by `docs/assets/panchang.js`; profile panels list
  the member's ritual dates. Tab hides itself when
  `data/trees/peru/panchang/index.json` is absent.
- CI: `.github/workflows/panchang.yml` rebuilds and commits the feed on pushes
  touching `docs/data/trees/peru/tree.json`/config/engine and every December
  (current + next year). `docs/data/trees/peru/panchang/` is excluded from the
  push trigger to prevent loops.

## Gotchas learned the hard way

- **Festival rules must match the tithi at ONE reference instant**
  (`festivals.py`, `reference="sunrise"` default, `aparahna` for Amavasya
  observances). Matching "tithi present anytime in the day" put Vinayaka
  Chaturthi and Deepavali on two consecutive days.
- **Never evaluate `solar_sign` at the exact ingress instant** — the boundary
  longitude is numerically ambiguous (29.999… vs 30.0…) and flips between
  pyswisseph builds (local 20230604 vs CI latest). Evaluate ~1h past the
  boundary. This put Puthandu on both 14 Apr and 15 May 2026 in CI while
  locally fine; the fix made Pongal (14 Jan) appear too.
- `swe.calc_ut` here takes exactly 3 args and returns `(values, retflags)`;
  `swe.CALC_MTRANS` is absent (solar_noon falls back to sunrise/sunset
  midpoint).
- Sheet date strings are messy (`"Jan-1/1895 0:0"`, Excel serials, bare years);
  use `sources.parse_date_time`, not `horoscope.parse_birth`.
- Trust CI more than local green runs: CI installs latest `pyswisseph`, local
  `.venv` is pinned older — numeric boundary bugs show up only there. The bot
  therefore rebuilds the feed with slightly different numerics and commits
  them ("Rebuild panchang feed …"); `git pull --rebase` before pushing again
  after engine changes.
- Committer identity is the auto-configured `root <root@gunnytop.localdomain>`
  (matches all existing history); user has authorized commit+push on `main`.

## Verified reference dates (regression anchors)

- C008 Lakshmi Ganapathy: died 11 Aug 1994 → sunrise Chaturthi but aparahna
  **Sukla Panchami**, Karka/Shravana → 2026 shraddha **2026-08-17** = Garuda
  Panchami (not 07-18, which is Ashadha); 2027 shraddha 2027-08-06.
- 2026: 12 Amavasya days, aparahna rule; 2026-11-08 is the Aippasi one.
  Festivals: Pongal 01-14, Puthandu 04-14, Vinayaka Chaturthi 09-15,
  Mahalaya 10-10, Deepavali 12-08.
- Feed sizes: ~160 events/year (30 shraddha, ~98 janma nakshatra, 12–13
  Amavasya, 12–13 Purnima, ~8 festivals).

## Test / check suite

```bash
.venv/bin/python -m scripts.panchang validate
.venv/bin/python -m unittest scripts.test_panchang scripts.test_horoscope scripts.test_import_gedcom
node --test scripts/test_frontend.mjs
```

`scripts/test_frontend.mjs` covers the wheel layout and HTML renderer as well.

Headless UI smoke test works: `python3 -m http.server` in `docs/`, then
`google-chrome --headless=new --dump-dom "http://127.0.0.1:PORT/#/panchang"`.
