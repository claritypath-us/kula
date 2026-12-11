# KULA private tree host

Serves a family tree from a Cloudflare R2 bucket to the people who were given
access, so the tree itself is not a public file in this repo.

- **Share a tree:** send people
  `https://claritypath.us/family/?tree=https://<worker-host>/peru/tree.json&k=<key>`
  (or just the link and let them sign in with an invited Google account).
- **Access keys:** `wrangler secret put ACCESS_KEYS` (comma-separated). Rotate by
  replacing the secret.
- **Invited accounts:** upload `<tree>/access.json`, e.g.
  `{"emails": ["someone@gmail.com"], "domains": []}`.
- **Layout in the bucket:** `<tree>/tree.json`, `<tree>/vedic.json`,
  `<tree>/panchang/index.json` (+ year files), mirroring `docs/data/trees/<tree>/`.

The worker is not deployed yet. Deploying, creating the bucket and removing
`docs/data/trees/peru/` from the public repo are manual steps (see the top of
`wrangler.toml`).
