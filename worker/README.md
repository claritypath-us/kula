# KULA family vault

A vault is a password-protected folder of family trees in Cloudflare R2. The
trees are ordinary `.kula` files you can read and download. The Worker in
`src/index.js` checks the password before handing anything out.

## First-time setup (once, by the owner)

You need [Node.js](https://nodejs.org) 20 or newer and a Cloudflare account with
**R2 switched on** (dashboard → R2; it asks for a payment card even on the free
tier).

```bash
node scripts/vault.mjs setup smith --label "Smith family"
```

The script signs you in, shows which Cloudflare account it will use, creates the
bucket, deploys the Worker and makes the vault. It prints two passwords once:

- **Viewing:** give to family members.
- **Editing:** give only to people who may add or replace trees.

Then put a tree in, and commit `docs/config.yml` so the website lists the vault:

```bash
node scripts/vault.mjs sync smith smith export.ged --title "Smith family"   # from a Sheet export
node scripts/vault.mjs upload smith smith.kula                             # or a .kula file
```

The full pipeline and how to make one-off changes are in the main
[`README.md`](../README.md#how-family-data-reaches-a-vault).

## Everyday use (no terminal)

- **View:** open KULA, type the password under **Family vault**, pick a tree.
- **Add or update a tree:** unlock with the editing password, then choose
  **Add or replace a tree**, or open a tree and press **Save to vault**. The
  replaced copy is kept in the vault's `history/` folder.

## Owner commands

| Task | Command |
| --- | --- |
| Publish Sheet changes | `node scripts/vault.mjs sync smith smith` |
| Another family | `node scripts/vault.mjs add jones --label "Jones family"` |
| New passwords (someone should lose access) | `node scripts/vault.mjs passwords smith` |
| Back up a tree | `node scripts/vault.mjs download smith smith.kula` |
| Hide the vault name from the website | add `--unlisted` to `setup` or `add` |

To delete a tree, remove it in the Cloudflare dashboard (R2 → `kula-vault`).

## Profiles

- **Owner profile** (`~/.kula/default.json`): which account, bucket and Worker to
  use. No passwords or keys; access comes from `wrangler login`. Use
  `--profile NAME` to keep more than one.
- **Connection file** (`~/.kula/<vault>.kulavault`): the vault's name and
  address, no secrets. Needed only for unlisted vaults: the visitor chooses
  **Add a vault file** once and their browser remembers it.

## Security notes

- Anyone with the viewing password can download the trees. Changing it does not
  recall copies already downloaded.
- The Worker allows 30 requests a minute from one address, which slows guessing.
  Generated passwords are long enough; keep typed ones long too.
- Sites allowed to call the Worker are listed in `ALLOWED_ORIGINS`
  (`wrangler.toml`). Run `setup` again after changing it.
