# KULA by ClarityPath

A static, browser-only family tree, built around South Indian families (gotra,
pravara, nakshatra, jatagam, the tithi calendar) but tolerant of trees that have
none of that data. Published with GitHub Pages from `docs/`; in production it is
served at `claritypath.us/family`. There is no backend and the app stores no
family data.

## Photos

Faces are stored inside the tree (160 px), so they go into the vault with it.

- In the app: **Add photo** on a person, or **Add photos…** to pick many at
  once. Files are matched by name: `D021.jpg`, `D021 Vish.jpg` or
  `Full Name.jpg`. Then **Save to vault** (editing password).
- From a folder: put the pictures in `private/photos/<vault-id>/` (gitignored: never commit photos) and run
  `node scripts/vault.mjs sync <vault-id>`.

## Renaming a person

Unlock the vault with the editing password, open a person, choose **Rename**,
then **Save to vault**. A later `sync` keeps the new name while the Sheet still
has the old one; a different name in the Sheet replaces it.

## Opening a tree

KULA ships with no family tree. On the start screen you can:

- unlock your **family vault** with its password and pick a tree;
- open a **KULA file** (`.kula`) from a link or from your device (a file is read
  in the browser and never uploaded).

GEDCOM is for exchange only: **Import from GEDCOM** converts a file into a KULA
tree, and **Export GEDCOM** writes names, dates, places, notes and families for
other tools. Gotra, nakshatra and the other South Indian fields exist only in
`.kula` files. **Save** writes a `.kula` file with everything in it.

## The file format

[`docs/format/GUIDE.md`](docs/format/GUIDE.md) describes `.kula`, with a
complete template in [`docs/format/template.kula`](docs/format/template.kula).
Share both with anyone, or any tool, that will build a tree.

## Family vaults

A vault is a password-protected folder in Cloudflare R2. The trees inside are
ordinary, readable `.kula` files. A small Worker checks the password: one
password views, a second one also adds or replaces trees. Setup and day-to-day
commands are in [`worker/README.md`](worker/README.md).

## How family data reaches a vault

```
Google Sheet ──(Kula menu: Export KULA file)──▶ <Title>_KULA_<time>.kula
      │                                               │  in Downloads
      │                                               ▼
      │                       node scripts/vault.mjs sync <vault>
      │                         upload → R2: <vault>/trees/<title>.kula
      └── the Sheet is the master copy          (old copy → <vault>/history/)
```

No family data is stored in this repository.

### Publishing changes made in the Sheet

1. In the Sheet: **Kula → Export KULA file**, then **Download**. The dialog
   lists anything contradictory that was left out.
2. In the project folder:

   ```bash
   node scripts/vault.mjs sync peru                        # newest export in Downloads
   node scripts/vault.mjs sync peru path/to/export.kula
   ```

The command reports the number of people before and after and asks before
uploading fewer. Chart readings, birthplace coordinates and unique ids already
in the vault are carried over. It needs `wrangler login`. The tree's title
(**Kula → Name this tree**) decides which vault file is replaced.

| To change | Do this |
| --- | --- |
| Anything about a person or marriage | Edit the Sheet, export, `sync` |
| AI chart readings | `download`, then `node scripts/vault.mjs readings <file.kula>` with your local model running, then `upload` |
| A tree that has no Sheet | `download`, edit the `.kula` file (it is JSON), then `upload` it |
| Undo an upload | In the Cloudflare dashboard, download the copy from `history/` and `upload` it |

Do not change a Sheet-backed tree only in the vault: the next `sync` replaces it.

### Sheet layout

| Tab | Columns |
| --- | --- |
| `People` | `NAME`, `KNOWN AS`, `GENDER`, `BORN`, `BIRTH TIME`, `BIRTHPLACE`, `DIED`, `STATUS`, `FATHER`, `MOTHER`, `SPOUSE`, `SPOUSE 2`, `ID`, `EMAIL`, `NOTES`, the Vedic columns (`GOTRA`, `VEDA`, `SHAKHA`, `SUTRA`, `NAKSHATRA`, `KULA DEVATHA`, `SAMPRADAYA`, `ACHARYA THIRUMALIGAI`, `PURVIKAM`) and `DEATH MASA`, `DEATH PAKSHA`, `DEATH TITHI` |
| `Marriages` | `PERSON 1`, `PERSON 2`, `DATE` |
| `$Config` | Hidden reference lists for the dropdowns |

Columns are found by header, so they may be reordered but not renamed. Other
columns are ignored. Relationship cells name a person by `KNOWN AS` (or `NAME`
when that is blank), which must be unique. Renaming someone updates those cells.
`ID` is filled in for new rows and is the person's permanent key.

`export.gs` converts the tabs and `kula.gs` holds the menu; both are pushed to
the Sheet's script with `clasp`. Living people keep only the town of their
birthplace.

## Reusing the app for another family

The application code contains no family names, IDs, emails or sheet URLs.
Everything specific to an instance lives in configuration or data. To start a
new one, copy the repo, change `auth.google.people` in `docs/config.yml`, set up
a vault (`worker/README.md`), then copy a Sheet with the layout above and `sync`
its export.

## Tree view

The tree toolbar has three modes: **Tree**, **List** and **Wheel**. Tree shows
ancestors above the focus person and descendants below. Every marriage or union
is drawn as a circle between the two spouses and slightly below them; children
connect to the bottom of the circle. Click a union circle to see its partners,
offsprings, relationship date and any future union attributes stored in the
sheet.

`layout.orientation` switches vertical (generations top-to-bottom) and
horizontal (left-to-right). `layout.default_view: tree` makes the Tree view the
opening view. Panning and zooming are yours: opening a card's details and
closing the panel again never moves or re-fits the chart — it stays exactly
where you left it.

### Relationship terms

Relationship labels are computed from the `parent_family`, `families` and
`children` links in `tree.json` — never from the `GEN` column, row order or
the readable half of a reference. The labels use the family's everyday terms:

* direct line: father/mother, grandfather/grandmother, son/daughter,
  grandson/granddaughter, with `great-` added per generation;
* spouse, brother/sister, aunt/uncle, nephew/niece;
* a **cousin's child** is a **niece/nephew**, not a "first cousin once
  removed"; a cousin's grandchild is a grand-niece/nephew, and so on;
* in the other direction, a **parent's cousin** is an **aunt/uncle**.

More distant collateral links (for example second cousins or a cousin three
generations away) fall back to the standard `Nth cousin M times removed`
wording. Only blood links and the direct spouse link are labelled; in-laws,
step and adoptive links are not inferred, so those profiles show no family
link unless the two people are also blood relatives.

## List view

**List** is a fully expanded, indented outline of the family. It always walks
up from the focused person to their oldest known ancestor and then runs
downward, so opening a grandchild still shows the whole family from its
founder. Couples who are both oldest ancestors are treated as one root, not
two duplicate trees.

Each person is a pill showing an ID, a ♂/♀ gender icon, the full name (never
truncated) and their years when known. A person's union appears as a separate
dashed ⚭ pill at the same indent level, and that union's offspring move one
indent level deeper. Multiple unions get one row each, and children are ordered
eldest-first. A person reached through two descendant lines (for example
cousins who marry) keeps a single pill in their own line, and can also appear
as the spouse in their partner's union row.

The vertical indent guides and row markers use two colours: the theme accent
for direct descendants, and a warm amber (`--union-line`) for spouses and union
rows. Clicking any person pill opens their card in the details panel without
re-rooting the list.

Each branch has a small disclosure arrow. Collapsing a person keeps their own
pill as the handle and hides that person's union rows and every descendant
below them, so a large family can be folded down to the lines you are reading.
The header carries **Expand all** and **Collapse all** buttons, and the
whole-family total stays visible (`X of Y people`) while branches are folded.
Collapsing preserves the current scroll position.

The generation rail stays visible beside the List. Unlike the tree, a
generation button does not re-root the list: it expands any collapsed ancestors
above that generation, scrolls the first row into view and briefly highlights
it. The rail only offers generations that actually appear beneath the current
root.

Pills also carry two small markers, explained by a legend in the header:

* **ॐ** — Vedic roots are recorded for this person (gotra or another lineage
  field).
* **☉** — a Jatagam birth chart is available for this person.

The page scrolls vertically and horizontally, so deep generations and long
names stay readable. On narrow screens List is the default view, while desktops
continue to open with the configured `layout.default_view`. The hierarchy views
remain available and are unchanged.

## Wheel view

**Wheel** is a radial, sunburst-like descendant chart rooted on the focus
person. The focus sits at the centre; each concentric ring is one generation
outward, with partners and children arranged clockwise around their parent
union. The pills reuse the List view's rounded shape, gender icons and ॐ / ☉
markers, and each partner branch gets its own Material Design hue so the major
family lines are easy to follow.

Interactions:

* Drag to pan, scroll or pinch to zoom, and **Shift+drag** (or the rotate
  buttons) to tilt the wheel.
* Click any person pill to re-root the wheel on that person and explore their
  descendants.
* The **↑** button moves up to the current focus's parent.
* The **Off / Paternal / Maternal** toggle traces Vedic lineage: a dashed spine
  runs inward from the focus to the patriarch or matriarch, highlighting every
  ancestor in that line with ॐ markers.

`layout.default_view: wheel` makes the Wheel view the opening view.

## Mobile layout

On narrow screens the top bar collapses to a compact header: the brand and a
menu button stay visible, while the section tabs, search, "me" chip and Google
sign-in tuck into a dropdown tray. Tap the menu button to open the tray and
make a selection; tap outside or choose an item to close it again.

## Vedic roots and pravara

When a person has Vedic data, their profile shows a **Vedic roots** button. It
opens gotra, pravara, pravara type, veda, shakha, sutra, nakshatra, kula
devatha, sampradaya (for Iyengars), acharya thirumaligai (for Iyengars),
purvikam, and parvata where present. Each field has an **i** help button that
explains the concept.

Vedic **lineage fields** are inherited down the paternal line: if a child’s
Vedic columns are empty, the importer copies gotra, veda, shakha, sutra, kula
devatha, sampradaya, acharya thirumaligai, purvikam and parvata from the
father (and, if needed, from the grandfather) so the patrilineal lineage stays
consistent without re-entering every field for each generation.

Two rules keep the lineage and the birth data separate:

* **Marriage.** Once a woman is recorded with a husband, her gotra, veda, shakha, sutra and kula devatha are exactly his. Where
  his is blank, hers is blank too. Her own nakshatra is not replaced.
* **Nakshatra is personal.** It follows the place, date and time of birth and
  is computed from the jatagam. It is never inherited from a parent or a
  spouse, so family spellings are not copied down the line.

Pravara is **derived from the gotra** and never stored, so the two cannot
disagree. The gotra catalogue (Bharadwaja, Kashyapa, Srivatsa, Harita and their
spellings) lives in SURYA VADYAAR, `src/lib/engine/roots.json`. Unknown gotras
show no invented pravara.

## Surya Vadyaar, the family priest

KULA does no Vedic computation of its own. [SURYA
VADYAAR](https://claritypath.us/surya-vadyaar/) is a separate app that anyone can
use without KULA; KULA loads its engine (`lib/vadyaar-engine.js`) and asks it
for everything:

| In KULA | From the engine |
| --- | --- |
| Vedic roots on a profile | Lineage fields, pravara, pravara type and their help text |
| Jatagam window | The South Indian chart and graha positions |
| Calendar section | Shraddha, janma nakshatra, birthdays, anniversaries, Amavasya, Purnima, festivals and holidays |

**Ask Surya Vadyaar** and **Print a wall calendar** open that app with the
family already loaded. The tree travels in the browser tab's session storage;
nothing is sent to a server, and private people, sheet e-mail addresses,
stories and photographs are left out. This needs both apps on one origin, as on
`claritypath.us`.

The `vadyaar:` block of `docs/config.yml` sets the app's address and the place
where the family's days are reckoned (Chennai unless changed). Deploy SURYA
VADYAAR before KULA when both change. If the engine's `ENGINE_CONTRACT` changes,
update `docs/assets/vadyaar.js` to match.

There is no Google Calendar sync and no `.ics` feed in KULA. Surya Vadyaar
prints the year and can save it as an `.ics` file.

### Birth charts

A **Jatagam** button appears when a person has a birth **date, time and a
recognised place**. Charts are computed in the browser and are not stored.

The safest way to enter the time is a real Google Sheets date-time cell
(**Format → Number → Date time**, `15/08/1950 14:30`, 24-hour, local time at the
birthplace). Text such as `15 Aug 1950 14:30` also works. A time of exactly
`00:00` means "no time given".

Birthplaces are matched against the app's city list. For a place it does not
know, the importer records coordinates (`birth.geo`) for timed births, from the
`places:` overrides in `docs/config.yml`, the `private/geocache.json` cache or
Nominatim:

```yaml
places:
  Valliyur: { lat: 8.3833, lon: 77.6667, tz: "Asia/Kolkata" }
```

### Ritual corrections

`~/.kula/trees/<tree>/panchang-overrides.json`, keyed by PID, records what the
family knows better than the calculation: `birth_time`, `death_time`,
`birth_nakshatra`, `birth_masa`, `death_tithi`, `death_paksha`, `death_masa`,
`location` or `include: false`. `vault.mjs` merges them into `person.ritual`.

### Privacy note

A birth chart needs a **birth time and place**, and for living people that
information is in the tree that everyone with the vault password can read. If
that is a concern, leave their DOB time blank and no chart is shown. Locations
are already reduced to city level for living people.

### AI readings

`node scripts/vault.mjs readings <file.kula | tree>` writes a reading for each
person whose chart can be cast, using a local OpenAI-compatible model and the
engine's prompt. It is stored at `person.vedic.reading` and labelled
*AI-assisted* in the Jatagam window.

## Configuration

Everything is in `docs/config.yml`: site title, colours (`theme.preset`),
fonts, layout, sign-in and privacy. Reload the page to see most changes.

The default theme is `sage`, a Material 3 sage-green palette, with
self-hosted Roboto.

## Google sign-in

`auth.google` adds an optional "Sign in with Google" button. It maps a Google
email to a sheet PID, sets "This is me" automatically, and lets the linked
person inherit the signed-in account's Gmail avatar:

```yaml
auth:
  google:
    client_id: "YOUR_WEB_CLIENT_ID.apps.googleusercontent.com"
    allowed_domains: ["gmail.com"]
    people:
      "you@gmail.com": P001
    auto_me: true
```

**Email matching:** The sign-in checks two places (in order):

1. `auth.google.people` in `config.yml` — explicit email → PID mapping
2. The `EMAIL` column in the People tab — put each person's Gmail address
   there and sign-in links them automatically, no config edit needed

Create an OAuth 2.0 Web client in Google Cloud Console, configure the OAuth
consent screen, and add **every address the site is served from** under
**Authorized JavaScript origins** (not "redirect URIs"), with no trailing slash
or path:

- `https://claritypath.us` and `https://www.claritypath.us` (production proxy)
- `https://claritypath-us.github.io` (GitHub Pages)
- `http://localhost:8765` if you test sign-in locally

Mirror the same list in `auth.google.authorized_origins` in `config.yml`; the
page hides the button on any origin not listed, rather than showing Google's
blocking page. While the consent screen is in Testing mode, only listed test
users can sign in. Leave `client_id` empty to hide the button.

**If sign-in stops working**, the cause is almost always the origin list:
`Error 400: origin_mismatch … origin=https://example.com` means Google does not
have that exact origin on *this* client ID (wrong client edited, wrong field,
not saved, or still propagating, which can take minutes to hours). When the site
moved from `evolvedhow.github.io` to `claritypath.us` the new origins were
missing from both the config and the client, which is what broke it.

The avatar, email and Google account ID are shown only in the signed-in
visitor's browser on their linked person's profile. They are never written
into the published JSON. This is client-side sign-in only: it personalizes the
experience but does not make the site private.

## Hierarchical ID renumbering (optional)

The default PIDs (P001, I000, etc.) are assigned sequentially as people are
added to the sheet. For a more meaningful structure, you can renumber them to
show the generation hierarchy:

```bash
python3 scripts/renumber_hierarchical.py --dry-run  # Preview changes
python3 scripts/renumber_hierarchical.py            # Generate renumbered tree
```

This creates:
- `docs/data/tree-renumbered.json` — the renumbered tree
- `private/id-mapping.csv` — old ID → new ID mapping

New IDs follow the pattern:
- `p.A001`, `p.A002` — Generation 1 (patriarch & matriarch)
- `p.B001`, `p.B002` — Generation 2 (their children)
- `p.C001`, `p.C002` — Generation 3 (grandchildren)
- `u.A001`, `u.B001` — Unions in each generation

To use the renumbered IDs:
1. Review `tree-renumbered.json` and `id-mapping.csv`
2. Update your Google Sheet PIDs using the CSV mapping (Find & Replace or
   VLOOKUP)
3. Copy `tree-renumbered.json` → `tree.json`
4. Commit and push

**Note:** This is purely cosmetic. The underlying relationships don't change,
only the IDs. You can keep using simple sequential IDs if you prefer.

## Preview locally

```
cd docs && python3 -m http.server 8000
```

Then open http://localhost:8000.

