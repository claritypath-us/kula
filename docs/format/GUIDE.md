# The KULA family tree format (`.kula`)

A `.kula` file is one JSON document. [`template.kula`](template.kula) is a
fictional example that uses every field you can supply, and
[`kula.schema.json`](kula.schema.json) is the same as a JSON Schema for programs.
To have a person, an AI assistant or another program build a tree for you, send
them **all three files**.

## Ready-made request for an AI assistant

> Using the attached KULA format guide and template, turn my family details into
> one `.kula` file. Return only the JSON. Use only facts I give you: leave a
> field out if you do not know it, and never guess dates, places, gotra or
> nakshatra. Then list anything that was unclear.
>
> My family: …

An assistant sees everything you paste into it, including relatives' personal
details. Share only what you are comfortable sharing.

## Shape

```json
{
  "schema": "kula.bundle/1",
  "saved_at": "2026-12-12T00:00:00Z",
  "tree": { "title": "…", "subtitle": "…", "home": "P1", "people": [], "families": [], "notes": [] },
  "vedic": null,
  "panchang": null
}
```

Keep `schema` exactly as shown, and leave `vedic` and `panchang` as `null`.
`title` names the tree; `home` is the person it opens on (optional).

## People

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique, for example `P1`. Families and stories refer to it. Never change it later. |
| `gender` | yes | `M`, `F` or `O` |
| `name` | yes | `display` (full name), `given`, `surname`, `alternates` (other names) |
| `birth`, `death` | no | `date` and `place` |
| `living` | no | `false` for someone who has died with no known date |
| `current_location` | no | City only, for living people |
| `attributes.EMAIL` | no | Their Google address, so sign-in can mark "This is me" |
| `vedic` | no | See below |
| `ritual` | no | See below |

**Dates** are text: `14 Mar 1928`, `9 Sep 1955, 22:40` (24-hour, local time),
or just `1933`. Do not invent a day or time.

What each date unlocks:

| You supply | KULA calculates |
| --- | --- |
| Birth date, time **and** place | Birth chart, rashi, nakshatra, pada |
| Full birth date | Yearly birth-star day (living people) |
| Full death date | Yearly shraddha date |

### `vedic`

`gotra`, `veda`, `shakha`, `sutra`, `kula_devatha`, `sampradaya`,
`acharya_thirumaligai`, `purvikam`, `parvata`, `nakshatra`, `chart_url`, `notes`.
All are text.

`gotra`, `veda`, `shakha`, `sutra` and `kula_devatha` pass down from the father,
so give them for the oldest man in each line. A wife takes her husband's values
for these five. Give `nakshatra` only when it is known and there is no birth
time; a calculated chart replaces it.

### `ritual`

Facts the family records, used instead of calculated ones: `birth_time`,
`death_time`, `birth_nakshatra`, `birth_masa`, `death_masa`, `death_paksha`
(`Sukla` or `Krishna`), `death_tithi`, `include` (`false` leaves the person out
of the calendar) and `location` (where the rite is performed).

## Places

Optional `tree.places` gives coordinates for birth places, so charts use the
right town: `{"Madurai, India": {"lat": 9.93, "lon": 78.12, "tz": "Asia/Kolkata"}}`.
The key must match the `place` text exactly. Places not listed are looked up
online.

## Families

One entry per couple or parent. This is the only place relationships are stored.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique, for example `F1` |
| `father`, `mother` | at least one | Person ids |
| `children` | no | Person ids, eldest first |
| `marriage` | no | Date as text |

- A person is a child in **one** family at most.
- Someone who married twice appears as a parent in two families.

## Stories and notes

| Field | Meaning |
| --- | --- |
| `id` | Unique, for example `S1` |
| `is_story` | `true`: listed under Stories. `false`: a note on the person's card |
| `title` | Optional |
| `people` | Ids of those it is about |
| `paragraphs` | List of plain-text paragraphs |

## Do not write these

KULA calculates them: `generation`, `generations`, `counts`, `parent_family`, a
person's `families`, `uid`, pravara (from gotra), birth charts and the ritual
calendar.

Written chart readings are a second step, since they need the calculated chart:
the owner runs `scripts/generate_jyotish_commentary.py` on a synced tree.

## Use the file

The project owner runs:

```bash
node scripts/vault.mjs check my-family.kula            # report mistakes
node scripts/vault.mjs build my-family.kula            # calculate, save a .built.kula
node scripts/vault.mjs upload <vault-id> my-family.kula  # calculate and publish
```

Opening the raw file in KULA, or adding it with **Add or replace a tree** in the
browser, works too, but shows no charts or calendar. Use `upload` for those.

Keep your original file as the master copy: to change something, edit it and
`upload` again. The file name in the vault comes from `title`, so keep the title
the same to replace a tree rather than add a second one.
