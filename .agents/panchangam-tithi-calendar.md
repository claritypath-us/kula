# Panchangam / tithi calendar (added Nov 2026)

- Engine: `scripts/panchang/` (config, astronomy, engine, matcher, festivals,
  sources, ics, server, google_calendar, cli). Wrapper: `scripts/panchangam.py`.
  Tests: `scripts/test_panchang.py`.
- Astronomy: Swiss Ephemeris (`pyswisseph`), **Lahiri ayanamsha**, sidereal.
  Ritual rules: death tithi at **aparahna** (13:30–16:00) when no death time,
  birth nakshatra at sunrise, solar masa at sunrise (Tamil tradition;
  `masa_system: solar`), lunar amanta month kept as tie-breaker when a tithi
  occurs twice in one solar month.
- Build: `vault.mjs sync`/`upload` runs `build` with `KULA_TREE_DIR` set to the
  private tree folder (`index.json` + per-year files under `panchang/`), then
  stores them in the `.kula` file. `explain <PID> --year Y` shows a derivation.
- Site integration: Tithis tab (`#/panchang`, `#/panchang/<PID>`,
  `?y=YYYY&k=kind`) rendered by `docs/assets/panchang.js`; the tab hides itself
  when the tree has no calendar.
- No CI and no public `.ics` feed: the data is not in the repo.
