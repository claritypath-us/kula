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
  and in the vault; only the Celestial sample is in `docs/`. Git history before
  December 2026 still holds old Peru files. Do not put relatives' names or dates
  in code, tests or docs. Pipeline: README "How family data reaches a vault".
- Google sign-in needs the serving origins on the OAuth client **and** in
  `config.yml` (see `.agents/gotchas-learned-hard.md`).

## Verified reference dates (regression anchors)

- Family anchor (found in tests by its recorded death date): the record says
  10 Aug 1994 20:00, older notes assumed 11 Aug (sunrise Chaturthi, aparahna
  Sukla Panchami, Karka/Shravana). That gap is why the feed gives 2026-08-16 and
  not 2026-08-17. Unresolved: ask the owner which date is right.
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

Known pre-existing failures: 4 panchang/graph tests in `test_frontend.mjs`
(see gotchas).

`scripts/test_frontend.mjs` covers the wheel layout and HTML renderer as well.

Headless UI smoke test works: `python3 -m http.server` in `docs/`, then
`google-chrome --headless=new --dump-dom "http://127.0.0.1:PORT/#/panchang"`.

## Topics

Read a topic file only when the task matches its trigger.

- Gotchas learned the hard way: read `.agents/gotchas-learned-hard.md` when the task involves gotchas learned the hard way.
- Panchangam / tithi calendar: read `.agents/panchangam-tithi-calendar.md` when the task involves panchangam / tithi calendar.
- Project: read `.agents/project.md` when the task involves project.
