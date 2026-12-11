# Project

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

## Opening trees (no preload)

- The app opens on a picker (`#/open`); nothing loads until the visitor chooses.
  A tree opens from `?tree=<id|link>` (query string or hash), a pasted link, or
  a local `.ged` file. Links to a folder mean `<folder>/tree.json`; a `.ged`
  link is parsed in the browser. Optional `k=<key>` is sent as `X-Kula-Key`,
  never stored; recents keep links only.
- `docs/assets/gedcom.js` (`parseGedcom`, `toGedcom`) is the browser reader and
  writer, a smaller port of `scripts/import_gedcom.py` (no charts, no Vedic
  inheritance). Round trip is tested in `test_frontend.mjs`. "Save .ged" in the
  tree toolbar downloads the open tree.
- `trees:` in `config.yml` may set `listed: false` (reachable by id, hidden from
  the picker). Only the Celestial sample is listed.
- `worker/` is a Cloudflare Worker + R2 host that gates a tree behind an access
  key or an invited Google account. Not deployed; the Peru files are still
  public under `docs/data/trees/peru/` until moved there.
- Google sign-in only renders on origins in `auth.google.authorized_origins`
  **and** registered on the OAuth client in the Cloud console. When the site
  moves host, update both (this is what broke it after the move to claritypath-us).

## Jatagam window

One window (chart, summary cards, "Jothishi's reading", positions table). The
reading shows only when `vedic.chart.commentary` exists; text stamped
`commentary_meta.source == "ai"` is labelled AI-assisted. Generate selectively
offline: `scripts/generate_jyotish_commentary.py --pid B002 --pid C008` or
`--only-missing --limit 5`.
