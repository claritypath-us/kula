# AGENTS.md

Notes for agents working in this repo.

## Project

Static, browser-only family tree ("Kula") published with GitHub Pages from
`docs/`. **Public repo** — never commit private data (`private/`, `*.kula`, `*.ged` are
gitignored).

## Protected trees and file formats

- KULA's schema is canonical; `.kula` (bundle) is the save and vault format,
  GEDCOM is import/export only. Family vaults are password-protected R2 folders
  (`scripts/vault.mjs`, `worker/`); passwords and the owner profile
  (`~/.kula/`) never go in the repo. Upload again after every data change.
  Details: `.agents/project.md`.
- **No family data in this repo.** Private trees live in `~/.kula/trees/<id>/`
  and in the vault; no tree ships in `docs/`. Git history before
  December 2026 still holds old Peru files. Do not put relatives' names or dates
  in code, tests or docs. Pipeline: README "How family data reaches a vault".
- Google sign-in needs the serving origins on the OAuth client **and** in
  `config.yml` (see `.agents/gotchas-learned-hard.md`).

## Vedic features

KULA holds no astronomy, festival or lineage rules. They come from the SURYA
VADYAAR engine (sibling repo `../surya-vadyaar`, loaded at runtime through
`docs/assets/vadyaar.js`). Change a rule or a date there, with its test, never
here. The same holds for the jatagam report: KULA only mounts that app's
`lib/vadyaar-view.js` into its window.

## Test / check suite

```bash
(cd ../surya-vadyaar && npm run build)   # engine used by the Vedic tests
.venv/bin/python -m unittest scripts.test_import_gedcom
node --test scripts/test_frontend.mjs
node --test scripts/test_sheet_export.mjs
```

Known failure with the private tree present: the sheet graph test (see
gotchas). `VADYAAR_DIST` points the tests at another engine build.

`scripts/test_frontend.mjs` covers the wheel layout and HTML renderer as well.

Headless UI smoke test: serve `docs/` and the engine's `dist/` from one local
server and set `vadyaar.dev_url` to match.

## Topics

Read a topic file only when the task matches its trigger.

- Gotchas learned the hard way: read `.agents/gotchas-learned-hard.md` when the task involves gotchas learned the hard way.
- Calendar section: read `.agents/panchangam-tithi-calendar.md` when the task involves the calendar or Surya Vadyaar.
- Project: read `.agents/project.md` when the task involves project.
