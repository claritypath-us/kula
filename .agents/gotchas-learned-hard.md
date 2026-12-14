# Gotchas learned the hard way

- Sheet date strings are messy (`"Jan-1/1895 0:0"`, Excel serials, bare years).
- Committer identity is the auto-configured `root <root@gunnytop.localdomain>`
  (matches all existing history); user has authorized commit+push on `main`.
- **Google sign-in breaks when the site's host changes.** The OAuth client's
  "Authorized JavaScript origins" (Cloud console) and `auth.google.authorized_origins`
  (`config.yml`) must both list every origin: `https://claritypath.us`,
  `https://www.claritypath.us`, `https://claritypath-us.github.io`. Symptom:
  `Error 400: origin_mismatch`. It is the origins field, not redirect URIs, and
  can take minutes to hours to propagate.
- **A vault password protects only the vault copy.** Peru's plaintext files were
  removed from `docs/` but remain in git history.
- The `test_frontend.mjs` sheet graph test fails with the private tree present;
  without it the family tests are skipped.
