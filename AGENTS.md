# AGENTS.md

Notes for agents working in this repo.

## Project

Static, browser-only family tree ("Kula") published with GitHub Pages from
`docs/`. **Public repo** — never commit private data (the untracked `rawdata/`
CSV dump predates the panchang work and stays untracked; `private/` is
gitignored).

## Protected trees and file formats

- KULA's schema is canonical; `.kula` (bundle) is the save format, GEDCOM is
  plain interchange only. Peru Iyers is a **Family bank** vault
  (`docs/data/bank/peru.vault.json`, built by `node scripts/bank.mjs build`);
  access codes live in `~/.kula-codes/` and never in the repo. Rebuild the
  vault after every data change. Details: `.agents/project.md`.
- The plaintext `docs/data/trees/peru/` is still public until moved to a private
  repo; do not describe Peru as private yet.
- Google sign-in needs the serving origins on the OAuth client **and** in
  `config.yml` (see `.agents/gotchas-learned-hard.md`).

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
node scripts/bank.mjs check --vault docs/data/bank/peru.vault.json --codes-file ~/.kula-codes/peru.txt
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
