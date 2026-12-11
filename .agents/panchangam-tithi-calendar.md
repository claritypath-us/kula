# Panchangam / tithi calendar (added Nov 2026)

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
