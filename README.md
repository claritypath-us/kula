# KULA by ClarityPath

A static, browser-only family tree, built around South Indian families (gotra,
pravara, nakshatra, jatagam, the tithi calendar) but tolerant of trees that have
none of that data. Published with GitHub Pages from `docs/`; in production it is
served at `claritypath.us/family`. There is no backend and the app stores no
family data.

## Opening a tree

KULA loads nothing by default. On the start screen you can:

- pick the **sample tree** (Celestial);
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
Google Sheet ──(Kula add-on: Export GEDCOM)──▶ <name>_FamilyTree_<time>.ged
      │                                              │  download
      │                                              ▼
      │                        node scripts/vault.mjs sync <vault> <tree>
      │                          1. import  → ~/.kula/trees/<tree>/tree.json
      │                          2. calendar → ~/.kula/trees/<tree>/panchang/
      │                          3. pack     → one .kula file
      │                          4. upload   → R2: <vault>/trees/<title>.kula
      └── the Sheet is the master copy           (old copy → <vault>/history/)
```

No family data is stored in this repository. It lives in the Sheet, in
`~/.kula/trees/<tree>/` on the owner's machine, and in the vault.

### Publishing changes made in the Sheet

1. In the Sheet: **Extensions → Kula Genealogy → Export GEDCOM 5.5.1 File**,
   then download the file.
2. In the project folder:

   ```bash
   node scripts/vault.mjs sync peru peru          # newest export in Downloads
   node scripts/vault.mjs sync peru peru path/to/export.ged
   ```

The command reports the number of people before and after and asks before
uploading fewer. The previous `tree.json` is kept as `tree.json.bak`. It needs
`uv sync` once, and `wrangler login`. The first sync of a new tree can be named
with `--title "Smith family"`.

### One-off changes

| To change | Do this |
| --- | --- |
| A name, date, place, relationship, note or gotra | Edit the Sheet, export, `sync` |
| An exact birth or death time, or a recorded tithi (calendar only) | Edit `~/.kula/trees/<tree>/panchang-overrides.json`, then `node scripts/vault.mjs upload <vault> <tree>` |
| A written chart reading | `.venv/bin/python scripts/generate_jyotish_commentary.py --tree ~/.kula/trees/<tree>/tree.json --pid <PID>`, then `upload` |
| The calendar for a new year | `node scripts/vault.mjs upload <vault> <tree>` |
| A tree that has no Sheet | `download`, edit the `.kula` file (it is JSON), then `upload` it |
| Undo an upload | In the Cloudflare dashboard, download the copy from `history/` and `upload` it |

There is no editor for people inside the app yet. Do not change a Sheet-backed
tree only in the vault: the next `sync` replaces it. Do not use **Import from
GEDCOM** and **Save to vault** to update such a tree, because a plain GEDCOM
import has no gotra, charts or calendar.

Readings survive a later `sync` while that person's chart is unchanged.

## Reusing the app for another family

The application code contains no family names, IDs, emails or sheet URLs.
Everything specific to an instance lives in configuration or data:

* `docs/config.yml` — title, sheet URL, default person, theme, Google account
  mapping, repo, tab names.
* `vedic.json` in a tree folder — gotra → pravara mappings, aliases and help text.
* `tree.json` in a tree folder — generated from the GEDCOM; do not edit by hand.

To start a new instance, copy the repo, change `site.default_person` and
`auth.google.people`, set up a vault (`worker/README.md`), export a GEDCOM from
your sheet and `sync` it. The sheet tabs and column
headers are documented below; the tab names can be overridden in `source.tabs`.

### Sheet layout

| Tab | Purpose |
| --- | --- |
| `Persons` | `PID`, names, `EMAIL` (for Google sign-in), gender, `DOB`, `POB`, current location, `STATUS`, `DOD` (date of death), optional `POD` (place of death), notes, `GEN` (generation: A, B, C, …) |
| `Vedic` | Per-person gotra, veda, shakha, sutra, nakshatra, kula devatha, sampradaya (Iyengar), acharya thirumaligai (Iyengar), purvikam, parvata. Lineage fields are inherited down the paternal line; after marriage a woman takes her husband's lineage but keeps her own nakshatra |
| `$Config` | Gotra defaults for veda, shakha, sutra and nakshatra |
| `KG` | The knowledge graph: `SUBJECT`, `PREDICATE`, `OBJECT`, `DATE`, `NOTES`, one relationship per row |
| `Stories` | `NOTE_ID`, `TYPE`, `TITLE`, `IS_STORY`, `TAGGED_PEOPLE`, `TAGGED_NAMES`, `TEXT`, `UPDATED` |

All relationships are edges in the `KG` tab. `SUBJECT` and `OBJECT` contain
readable keys of the form `<PID>-<KNOWN_NAME>`, for example `P049-Sriram`, and
`PREDICATE` is one of `spouseOf`, `parentOf` or `childOf`:

```
SUBJECT        PREDICATE  OBJECT
P-101-Himavan  spouseOf   P-102-Mena
P-101-Himavan  parentOf   P-202-Parvati
P-202-Parvati  childOf    P-101-Himavan
```

The known name is only a data-entry convenience: the PID prefix is the real
key, and it keeps the reference unambiguous when two people share a known name.
The importer resolves every relationship by that PID (falling back to an exact
`REF_NAME` or a unique known name for hand-edited sheets), and all internal
relationships are stored by PID. A name edit therefore does not break a link.

There are no separate `Unions` or `Offsprings` tabs. The importer derives the
union/children model from the graph: `spouseOf` edges become union nodes,
`parentOf`/`childOf` edges become those unions' children, and co-parenting is
inferred through spouses. The generated JSON keeps every original column as an
attribute on the person or union node. The site graph has:

* `person` nodes for every `Persons` row;
* `union` nodes derived from the `spouseOf` and parent edges;
* `partner` edges from a person to their union;
* `offspring` edges from a union to each child.

### Living people

Locations for anyone whose `STATUS` is not `Deceased` are reduced to the city
level before publishing (for example `Marietta, Georgia, USA` becomes
`Marietta`). Birth places are treated the same way. This is a build-time rule
in `scripts/import_gedcom.py`.

### GEDCOM export

The spreadsheet add-on is the only exporter. Open **Extensions → Kula
Genealogy → Export GEDCOM 5.5.1 File**; the add-on writes
`<workbook>_FamilyTree_<timestamp>.ged` to your Google Drive and shows a
download link. Use that same `.ged` file both to regenerate the site
(`scripts/import_gedcom.py`) and to import into Gramps (**Family Trees →
Import → GEDCOM**).

What survives the trip:

* people, families, birth and death events, and the marriage date;
* notes and stories, attached to each person they are tagged with;
* `GOTRA`, `VEDA`, `SHAKHA`, `SUTRA`, `NAKSHATRA`, `KULA_DEVATHA`,
  `SAMPRADAYA` and `PURVIKAM`, as custom `_` attributes;
* the original sheet PID, as the `_PID` attribute, so records can be traced
  back to the sheet.

What does not: the sidereal birth chart (no GEDCOM equivalent), and the site's
tree/list layout. The generation letter is recovered from `_PID` when the PID
starts with a single uppercase letter.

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
Vedic tab is empty, the importer copies gotra, veda, shakha, sutra, kula
devatha, sampradaya, acharya thirumaligai, purvikam and parvata from the
father (and, if needed, from the grandfather) so the patrilineal lineage stays
consistent without re-entering every field for each generation.

Two rules keep the lineage and the birth data separate:

* **Marriage.** Once a woman is linked to a husband with a `spouseOf` edge in
  `KG`, she inherits his lineage fields. Her own nakshatra is not replaced. If
  the husband has no recorded lineage, her existing values are left in place
  rather than being erased.
* **Nakshatra is personal.** It follows the place, date and time of birth and
  is computed from the jatagam. It is never inherited from a parent or a
  spouse, so family spellings are not copied down the line.

Pravara is **derived from gotra at runtime**. It is never stored in
`tree.json`, so a stale or contradictory pravara value cannot exist. The
canonical map is `docs/data/vedic.json`:

```json
{
  "gotras": {
    "bharadwaja": {
      "display": "Bharadwaja",
      "pravara": ["Angirasa", "Barhaspatya", "Bharadwaja"],
      "type": "Tryarsheya"
    }
  }
}
```

Built-in mappings:

| Gotra | Pravara | Type |
| --- | --- | --- |
| Bharadwaja | Angirasa, Barhaspatya, Bharadwaja | Tryarsheya |
| Kashyapa | Kashyapa, Avatsara, Naidhruva | Tryarsheya |
| Srivatsa | Bhargava, Chyavana, Apnavana, Aurva, Jamadagnya | Pancharsheya |
| Harita | Angirasa, Ambarisha, Yuvanasva | Tryarsheya |

Add aliases (for example `sreevatsa` or `kasyapa`) in the same file. Unknown
gotras show no invented pravara. The help text and source links also live in
`docs/data/vedic.json` under `concepts`.

## Birth charts (jatagam)

When a person's birth details are complete, their profile also shows a
**Jatagam** button. It opens one window with the South Indian square chart,
summary cards (lagna, moon rashi, janma nakshatra), an optional **Jothishi's
reading**, and a positions table, with a **Print** button for a clean paper
copy.

### Narrative commentary (optional, offline AI)

The reading section appears only when the chart has `commentary` (and optional
`traits`); otherwise the window is just the chart and table. Generate readings
selectively, offline, with a local OpenAI-compatible model (default
`http://127.0.0.1:8080`):

```bash
T=~/.kula/trees/peru/tree.json
.venv/bin/python scripts/generate_jyotish_commentary.py --tree $T --pid B002
.venv/bin/python scripts/generate_jyotish_commentary.py --tree $T --only-missing --limit 5
.venv/bin/python scripts/generate_jyotish_commentary.py --tree $T --pid B002 --dry-run   # preview prompt + reply
```

Each AI reading is stamped `commentary_meta` (source, model, date) and the
window labels it *AI-assisted*, "for reflection in the South Indian (Parashari)
tradition, not as a prediction". A reading you write by hand into
`commentary` is shown without that label. Commentary is written into
`tree.json`; `upload` the tree afterwards. Basic markdown (`**bold**`,
paragraphs, `- ` bullets) is rendered; anything else is escaped.

A chart is computed only when **all three** are present:

- a **DOB with a time**
- a **POB** (birth place)
- the `vedic.charts` setting enabled in `docs/config.yml` (on by default)

Otherwise there is no button — date-only births simply show their date.

### Entering birth details

The safest format is a **real Google Sheets date-time cell**:

1. Select the DOB column → **Format → Number → Date time**
2. Enter values like `15/08/1950 14:30` (dd/mm/yyyy, 24-hour, **local time at
   the birthplace**)

Text dates also work as a fallback: `15 Aug 1950 14:30`, `August 15, 1950
2:30 PM`, or ISO `1950-08-15T14:30`. A time of exactly `00:00` means "no time
given", so no chart is produced. Dates before 1927 must be entered as text
(Sheets serial numbers for those are only four digits and are ambiguous with
plain years).

Place names are geocoded automatically from the `POB` column. To pin a place
that resolves to the wrong town, or to force a timezone, add an override:

```yaml
places:
  Valliyur: { lat: 8.3833, lon: 77.6667, tz: "Asia/Kolkata" }
  Marietta: { lat: 33.9526, lon: -84.5499, tz: "America/New_York" }
```

Overrides always win over the `private/geocache.json` cache, which stores
earlier Nominatim lookups (one request per second). The timezone falls back to
offline lookup from the coordinates, then to `Asia/Kolkata`.

### How it is computed

Charts are computed **at import time** — the site stays fully static with no
backend. The engine is Swiss Ephemeris (`pyswisseph`) using the **Lahiri
ayanamsa** (sidereal), with the nine grahas (Sun through Ketu, Rahu as the mean
node) and the lagna from the birth moment. It also supplies the Moon's rashi,
nakshatra and pada, so the sheet no longer needs `RASHI`, `PADA` or `NAKSHATRA`
columns (nakshatra is derived, and can also be inherited paternally for people
without a chart).
The computed payload is stored at `person.vedic.chart`; `counts.charts` in
`tree.json` reports how many were built.

### Privacy note

A birth chart needs a **birth time and place**, and for living people that
information is in the tree that everyone with the vault password can read. If
that is a concern, leave their DOB time blank and no chart is generated. Locations are
already reduced to city level for living people.

### Troubleshooting

- **Charts are 0 after import:** DOB cells likely have dates but no times.
- **A DOB shows the current year with no time:** Google Sheets assigns the
  current year when you type only a day and month into a date cell. If the
  year is unknown, enter it as text instead (for example `29 June`); the
  importer warns about these.
- **"pyswisseph is not installed" warning:** run the importer with the
  project virtualenv (`.venv/bin/python scripts/import_gedcom.py`), not the
  system `python3`.
- **A place cannot be geocoded:** add it under `places:` in
  `docs/config.yml`. Use `--offline` to avoid network lookups entirely.

## Panchangam and family tithi calendar

`scripts/panchang/` computes a family's ritual dates from its `tree.json`, using
Swiss Ephemeris with the **Lahiri ayanamsha**:

- **Shraddha / tarpanam** dates for deceased members, matched on the death
  tithi and masa (with the lunar month as a tie-breaker).
- **Janma nakshatra** dates for living members.
- **Amavasya tarpanam** days, which follow the aparahna rule.
- Festival markers such as Garuda Panchami, Pongal and Deepavali.

The app shows these in a **Tithis** tab when the tree carries a calendar.
`vault.mjs sync` and `upload` rebuild it for this year and next and store it
inside the `.kula` file. There is no public `.ics` feed.

Settings live in the `panchang:` block of `docs/config.yml` (ritual location,
masa system, aparahna window, event kinds). Per-person corrections go in
`~/.kula/trees/<tree>/panchang-overrides.json`, keyed by PID.

To inspect a private tree from the command line, name its folder:

```bash
export KULA_TREE_DIR=~/.kula/trees/peru
.venv/bin/python -m scripts.panchang list --year 2027 --kind shraddha
.venv/bin/python -m scripts.panchang explain <PID or name> --year 2027
.venv/bin/python -m scripts.panchang day --date 2027-01-14
.venv/bin/python -m scripts.panchang validate
```

### What the dates mean

Death dates in the sheet are dates only, so the ritual tithi is evaluated
during **aparahna** (13:30–16:00 by default), not at sunrise. Birth
nakshatras are evaluated at sunrise unless a birth time is recorded. Solar
masa is taken at sunrise, matching the Tamil month (Karka = Aadi).

When a tithi occurs twice in one solar month, the engine prefers the
occurrence in the **same amanta lunar month** as the original event.

Dates derived from a date-only death or birth are marked `medium` confidence;
add a time in the overrides file to make them exact.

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
2. The `EMAIL` column in the Persons tab — put each person's Gmail address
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

