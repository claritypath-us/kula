# Gotchas learned the hard way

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
- **Google sign-in breaks when the site's host changes.** The OAuth client's
  "Authorized JavaScript origins" (Cloud console) and `auth.google.authorized_origins`
  (`config.yml`) must both list every origin: `https://claritypath.us`,
  `https://www.claritypath.us`, `https://claritypath-us.github.io`. Symptom:
  `Error 400: origin_mismatch`. It is the origins field, not redirect URIs, and
  can take minutes to hours to propagate.
- **A vault password protects only the vault copy.** `docs/data/trees/peru/` is still
  plaintext in the public repo and git history. Do not call a tree private until
  the plaintext is gone from both (private repo or history rewrite).
- Four `test_frontend.mjs` tests (panchang feed vs. the C008 anchor dates, sheet
  graph) were failing before the December 2026 changes: the CI-built feed gives
  Lakshmi Ganapathy's 2026 shraddha as 08-16, the anchor says 08-17.
