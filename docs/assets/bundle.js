// KULA bundle.
//
// A *bundle* is one JSON document holding everything a tree needs. It is the
// `.kula` file format, on a device and in a family vault. Vedic data and the
// calendar are not stored: SURYA VADYAAR computes them from the tree. The
// `vedic` and `panchang` keys are kept, empty, for older readers.

export const BUNDLE_SCHEMA = "kula.bundle/1";

/**
 * @typedef {Object} Bundle
 * @property {string} schema Always {@link BUNDLE_SCHEMA}.
 * @property {string} saved_at ISO timestamp.
 * @property {Object} tree Tree data (`people`, `families`, …).
 * @property {null} vedic Unused.
 * @property {null} panchang Unused.
 */

/**
 * Assemble a bundle.
 *
 * @param {Object} parts Pieces to bundle.
 * @param {Object} parts.tree Tree data.
 * @returns {Bundle} The bundle, with a UUID on every person and family.
 */
export function makeBundle({ tree }) {
  const copy = JSON.parse(JSON.stringify(tree));
  ensureUids(copy);
  return { schema: BUNDLE_SCHEMA, saved_at: new Date().toISOString(), tree: copy, vedic: null, panchang: null };
}

/**
 * Validate a parsed bundle (or a bare tree.json) and unpack it.
 *
 * @param {Object} obj Parsed JSON.
 * @returns {{data: Object}} Parts.
 * @throws {Error} When the object is not a KULA bundle or tree.
 */
export function readBundle(obj) {
  const tree = obj?.schema === BUNDLE_SCHEMA ? obj.tree : obj;
  if (!Array.isArray(tree?.people) || !Array.isArray(tree?.families)) {
    throw new Error("That file is not a KULA tree.");
  }
  normalizeTree(tree);
  ensureUids(tree);
  return { data: tree };
}

/**
 * A random RFC 4122 version-4 UUID.
 *
 * @returns {string} UUID.
 */
export function uuid4() {
  return globalThis.crypto.randomUUID();
}

/**
 * Give every person and family a stable `uid` (UUID) without changing `id`.
 * The existing `id` (for example the sheet's `A001`) stays as the internal key
 * and is kept in `attributes.PID`; `uid` is what links trees to each other.
 *
 * @param {{people: Object[], families: Object[]}} tree Tree data, modified in place.
 * @returns {void}
 */
export function ensureUids(tree) {
  for (const p of tree.people || []) if (!p.uid) p.uid = uuid4();
  for (const f of tree.families || []) if (!f.uid) f.uid = uuid4();
}

/**
 * The four-digit year inside a date such as `14 Mar 1932`.
 *
 * @param {{date?: string, year?: number|null}|null} event Birth or death.
 * @returns {number|null} Year, or null when none is written.
 */
function yearOf(event) {
  const match = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(String(event?.date ?? ""));
  return event?.year ?? (match ? Number(match[1]) : null);
}

/**
 * Give people without a generation letter one: founders are `A`, their children
 * `B`, and partners share a letter.
 *
 * @param {Object[]} people People, modified in place.
 * @param {Object[]} families Families.
 * @returns {void}
 */
function fillGenerations(people, families) {
  if (people.some((p) => p.generation)) return;
  const depth = new Map(people.map((p) => [p.id, 0]));
  // Depth only grows, so this settles; the bound stops a looped (invalid) tree.
  for (let pass = 0; pass < people.length; pass++) {
    let changed = false;
    const raise = (id, value) => {
      if (depth.has(id) && depth.get(id) < value) {
        depth.set(id, value);
        changed = true;
      }
    };
    for (const f of families) {
      const parents = [f.father, f.mother].filter((id) => depth.has(id));
      const level = Math.max(0, ...parents.map((id) => depth.get(id)));
      parents.forEach((id) => raise(id, level));
      for (const child of f.children) raise(child, level + 1);
    }
    if (!changed) break;
  }
  for (const p of people) p.generation = String.fromCharCode(65 + Math.min(depth.get(p.id), 25));
}

/**
 * Fill in everything the app can work out, so a tree written by hand or by
 * another program only needs people, families and stories. Values already in
 * the tree are kept.
 *
 * @param {Object} tree Tree with `people` and `families`, modified in place.
 * @returns {Object} The same tree.
 */
export function normalizeTree(tree) {
  tree.schema ||= "kula.site/2.0";
  tree.title ||= "Family tree";
  tree.subtitle ||= "";
  tree.notes = Array.isArray(tree.notes) ? tree.notes : [];
  for (const f of tree.families) f.children = Array.isArray(f.children) ? f.children : [];
  for (const n of tree.notes) {
    n.people = Array.isArray(n.people) ? n.people : [];
    n.paragraphs = Array.isArray(n.paragraphs) ? n.paragraphs : [];
    n.words ??= n.paragraphs.join(" ").split(/\s+/).filter(Boolean).length;
  }
  for (const p of tree.people) {
    p.name = typeof p.name === "string" ? { display: p.name } : p.name || {};
    p.name.given ||= "";
    p.name.surname ||= "";
    p.name.display ||= `${p.name.given} ${p.name.surname}`.trim() || p.id;
    p.gender = p.gender === "M" || p.gender === "F" ? p.gender : "O";
    p.living ??= !p.death;
    p.hidden ??= false;
    for (const key of ["birth", "death"]) if (p[key]) p[key].year = yearOf(p[key]);
    const unions = tree.families.filter((f) => f.father === p.id || f.mother === p.id).map((f) => f.id);
    p.families = [...new Set([...(p.families || []), ...unions])];
    p.parent_family ||= tree.families.find((f) => f.children.includes(p.id))?.id || null;
    const tagged = tree.notes.filter((n) => n.people.includes(p.id));
    p.notes = [...new Set([...(p.notes || []), ...tagged.filter((n) => !n.is_story).map((n) => n.id)])];
    p.stories = [...new Set([...(p.stories || []), ...tagged.filter((n) => n.is_story).map((n) => n.id)])];
    p.attributes ||= {};
    p.vedic ||= {};
  }
  fillGenerations(tree.people, tree.families);
  if (!tree.generations?.length) tree.generations = [...new Set(tree.people.map((p) => p.generation).filter(Boolean))].sort();
  tree.home ||= (tree.people.find((p) => !p.parent_family && p.families.length) || tree.people[0])?.id || null;
  tree.counts = {
    ...tree.counts,
    people: tree.people.length,
    families: tree.families.length,
    notes: tree.notes.length,
    stories: tree.notes.filter((n) => n.is_story).length,
  };
  return tree;
}

/**
 * Find mistakes that would make a tree draw wrongly.
 *
 * @param {{people: Object[], families: Object[], notes?: Object[], home?: string}} tree Tree as written.
 * @returns {string[]} One sentence per problem; empty when the tree is sound.
 */
export function validateTree(tree) {
  if (!Array.isArray(tree?.people) || !Array.isArray(tree?.families)) return ['The tree needs a "people" list and a "families" list.'];
  const problems = [];
  const people = new Set();
  for (const p of tree.people) {
    if (!p.id) problems.push("A person has no id.");
    else if (people.has(p.id)) problems.push(`Two people share the id ${p.id}.`);
    people.add(p.id);
    if (!(typeof p.name === "string" ? p.name : p.name?.display || p.name?.given)) problems.push(`${p.id} has no name.`);
    if (!["M", "F", "O"].includes(p.gender)) problems.push(`${p.id} needs a gender of M, F or O.`);
  }
  const families = new Set();
  const childOf = new Map();
  for (const f of tree.families) {
    if (!f.id) problems.push("A family has no id.");
    else if (families.has(f.id)) problems.push(`Two families share the id ${f.id}.`);
    families.add(f.id);
    if (!f.father && !f.mother) problems.push(`${f.id} has neither a father nor a mother.`);
    for (const id of [f.father, f.mother, ...(f.children || [])].filter(Boolean)) {
      if (!people.has(id)) problems.push(`${f.id} mentions ${id}, who is not in "people".`);
    }
    for (const id of f.children || []) {
      if (id === f.father || id === f.mother) problems.push(`${f.id} lists ${id} as their own child.`);
      if (childOf.has(id)) problems.push(`${id} is a child in both ${childOf.get(id)} and ${f.id}.`);
      childOf.set(id, f.id);
    }
  }
  const above = (id, seen) => {
    if (seen.has(id)) return true;
    const f = tree.families.find((x) => x.id === childOf.get(id));
    return Boolean(f) && [f.father, f.mother].filter(Boolean).some((parent) => above(parent, new Set([...seen, id])));
  };
  for (const id of childOf.keys()) if (above(id, new Set())) problems.push(`${id} is their own ancestor.`);
  for (const n of tree.notes || []) {
    for (const id of n.people || []) if (!people.has(id)) problems.push(`Story ${n.id} tags ${id}, who is not in "people".`);
  }
  if (tree.home && !people.has(tree.home)) problems.push(`"home" is ${tree.home}, who is not in "people".`);
  return problems;
}

/**
 * Give a person a new name. The name they had first is kept in `renamedFrom`,
 * so that publishing the unchanged source again does not undo the rename.
 *
 * @param {{people: Object[], families: Object[]}} tree Tree, modified in place.
 * @param {string} id Person id.
 * @param {string} name New full name.
 * @returns {boolean} False when there was nothing to change.
 */
export function renamePerson(tree, id, name) {
  const person = tree.people.find((p) => p.id === id);
  const display = String(name ?? "").trim().replace(/\s+/g, " ");
  const before = person?.name?.display;
  if (!person || !display || display === before) return false;
  const words = display.split(" ");
  const old = person.name.surname;
  const surname = old && (display === old || display.endsWith(` ${old}`)) ? old : words.length > 1 ? words.at(-1) : "";
  const given = surname ? display.slice(0, -surname.length).trim() : display;
  person.name = { ...person.name, display, given, surname };
  person.renamedFrom ||= before;
  if (person.renamedFrom === display) delete person.renamedFrom;
  for (const f of tree.families) {
    if (f.ref_name) f.ref_name = f.ref_name.replace(`${id}-${before}`, () => `${id}-${display}`);
  }
  return true;
}

/**
 * Keep what was added to a published tree and is not in its source, when the
 * tree is published again: unique ids, chart readings, birthplace coordinates,
 * photos, renames,
 * the subtitle and the opening person. A reading is kept only while the birth
 * date and place are unchanged.
 *
 * @param {{people: Object[], families: Object[]}} old The tree being replaced.
 * @param {{people: Object[], families: Object[]}} next The new tree, modified in place.
 * @returns {void}
 */
export function carryOver(old, next) {
  const people = new Map(old.people.map((p) => [p.id, p]));
  for (const p of next.people) {
    const before = people.get(p.id);
    if (!before) continue;
    p.uid = before.uid || p.uid;
    // A rename made here holds while the source still has the earlier name.
    if (before.renamedFrom && p.name?.display === before.renamedFrom) {
      renamePerson(next, p.id, before.name.display);
    }
    // A photo follows the name too: an ID can be given to someone else.
    if (before.avatar && before.name?.display === p.name?.display) p.avatar ||= before.avatar;
    const samePlace = before.birth?.place === p.birth?.place;
    if (samePlace && before.birth?.geo) p.birth.geo ??= before.birth.geo;
    if (samePlace && before.birth?.date === p.birth?.date && before.vedic?.reading) {
      p.vedic = { ...p.vedic, reading: before.vedic.reading };
    }
  }
  const pair = (f) => `${f.father || ""}|${f.mother || ""}`;
  const families = new Map(old.families.map((f) => [pair(f), f]));
  for (const f of next.families) f.uid = families.get(pair(f))?.uid || f.uid;
  next.subtitle ||= old.subtitle || "";
  if (next.people.some((p) => p.id === old.home)) next.home = old.home;
}
