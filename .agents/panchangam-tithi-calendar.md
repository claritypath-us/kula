# Calendar and Vedic features

- One engine, in SURYA VADYAAR (`../surya-vadyaar/src/lib/engine/`): astronomy,
  festival rules (`rules.yml`), lineage (`roots.json`), charts, family days.
- `docs/assets/vadyaar.js` loads it and reshapes its answers; `panchang.js`
  renders the Calendar section (`#/panchang`); `readings.js` writes AI readings
  for `vault.mjs readings`.
- The jatagam window mounts `lib/vadyaar-view.js` in a shadow root; KULA draws
  no chart of its own.
- Nothing derived is stored in a `.kula` file (`vedic` and `panchang` are
  `null`). Per-person ritual corrections live in `person.ritual`, filled from
  `~/.kula/trees/<id>/panchang-overrides.json` by `vault.mjs`.
- Locally the engine comes from `vadyaar.dev_url` (`npm run preview` in
  surya-vadyaar); `vault.mjs` reads `VADYAAR_DIST` or `../surya-vadyaar/dist`.
- Deploy surya-vadyaar first. Bump `ENGINE_CONTRACT` on both sides for a
  breaking interface change.
- No Google Calendar sync and no `.ics` feed here.
