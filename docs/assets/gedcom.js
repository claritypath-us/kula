// GEDCOM 5.5.1 reader and writer for the browser. Pure functions (no DOM) so
// they run under Node tests.
//
// parseGedcom() produces the same "kula.site/2.0" shape that
// scripts/import_gedcom.py writes to tree.json, so everything downstream
// (layout, wheel, list, relationship text) works unchanged. It is a deliberately
// smaller port of the importer: no Swiss Ephemeris charts, no Vedic inheritance
// and no sheet-specific "atomic family" inference. Anything it does not
// understand is kept in `attributes` so toGedcom() can write it back.

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Vedic custom tags mirrored into `person.vedic` (same list as the importer). */
const VEDIC_TAGS = {
  _GOTRA: "gotra", _VEDA: "veda", _SHAKHA: "shakha", _SUTRA: "sutra",
  _NAKSHATRA: "nakshatra", _KULA_DEVATHA: "kula_devatha",
  _SAMPRADAYA: "sampradaya", _PURVIKAM: "purvikam",
};

/** Standard INDI tags that are carried through `attributes` verbatim. */
const PASSTHROUGH_TAGS = ["EMAIL", "OCCU", "RESI", "EDUC", "RELI", "NATI", "TITL"];

/**
 * @typedef {Object} GedNode
 * @property {number} level GEDCOM level number.
 * @property {string|null} xref Record pointer without the surrounding "@".
 * @property {string} tag Tag name.
 * @property {string} value Line value.
 * @property {GedNode[]} children Nested lines.
 */

/**
 * Split GEDCOM text into a tree of nodes.
 *
 * @param {string} text Raw file contents.
 * @returns {GedNode[]} Top-level records.
 */
export function parseNodes(text) {
  /** @type {GedNode[]} */
  const records = [];
  /** @type {GedNode[]} */
  const stack = [];
  for (const raw of String(text || "").replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    if (!raw.trim()) continue;
    const m = /^\s*(\d+)\s+(@[^@\s]+@\s+)?(\S+)\s?(.*)$/.exec(raw);
    if (!m) continue;
    const level = Number(m[1]);
    const node = {
      level,
      xref: m[2] ? m[2].trim().slice(1, -1) : null,
      tag: m[3].toUpperCase(),
      value: m[4].trim(),
      children: [],
    };
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node);
    else records.push(node);
    stack.push(node);
  }
  return records;
}

/**
 * Full text of a NOTE-like node, joining CONC/CONT continuation lines.
 *
 * @param {GedNode} node The node carrying the value.
 * @param {Record<string, string>} notesByXref Shared NOTE records by pointer.
 * @returns {string} Combined text.
 */
function nodeText(node, notesByXref) {
  const v = node.value;
  if (/^@[^@]+@$/.test(v)) return notesByXref[v.slice(1, -1)] || "";
  let out = v;
  for (const c of node.children) {
    if (c.tag === "CONC") out += c.value;
    else if (c.tag === "CONT") out += `\n${c.value}`;
  }
  return out;
}

/**
 * Split `Given /Surname/ (Nick)` into parts.
 *
 * @param {string} value GEDCOM NAME value.
 * @returns {{display: string, given: string, surname: string, nickname: string}} Name parts.
 */
export function parseName(value) {
  let text = String(value || "").trim();
  let nickname = "";
  const nick = /\s*\(([^)]*)\)\s*$/.exec(text);
  if (nick) {
    nickname = nick[1].trim();
    text = text.slice(0, nick.index).trim();
  }
  const m = /^(.*?)\s*\/([^/]*)\/\s*$/.exec(text);
  if (m) {
    const given = m[1].trim();
    const surname = m[2].trim();
    return { display: `${given} ${surname}`.trim(), given, surname, nickname };
  }
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return { display: text, given: text, surname: "", nickname };
  return { display: text, given: words.slice(0, -1).join(" "), surname: words[words.length - 1], nickname };
}

/**
 * Normalise a GEDCOM date into display text plus a year.
 *
 * @param {string} value GEDCOM DATE value.
 * @returns {{date: string, year: number|null}} Display date and year (null for phrases).
 */
export function parseDate(value) {
  const v = String(value || "").trim();
  if (!v) return { date: "", year: null };
  const core = v.replace(/^(ABT|BEF|AFT|BET|AND|FROM|TO|INT|EST|CAL)\s+/i, "");
  let m = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/.exec(core);
  if (m && MONTHS.includes(m[2].toUpperCase())) return { date: `${Number(m[1])} ${m[2].toUpperCase()} ${m[3]}`, year: Number(m[3]) };
  m = /^([A-Za-z]{3})\s+(\d{4})$/.exec(core);
  if (m && MONTHS.includes(m[1].toUpperCase())) return { date: `${m[1].toUpperCase()} ${m[2]}`, year: Number(m[2]) };
  m = /^(\d{4})$/.exec(core);
  if (m) return { date: m[1], year: Number(m[1]) };
  return { date: v, year: null };
}

/**
 * Pull DATE, TIME and PLAC out of an event node.
 *
 * @param {GedNode} node BIRT, DEAT or MARR node.
 * @returns {{date: string, time: string, place: string}} Raw event fields.
 */
function eventOf(node) {
  const out = { date: "", time: "", place: "" };
  for (const c of node.children) {
    if (c.tag === "DATE") out.date = c.value;
    else if (c.tag === "TIME") out.time = c.value;
    else if (c.tag === "PLAC") out.place = c.value;
  }
  return out;
}

/**
 * Build a kula tree (`tree.json` shape) from GEDCOM text.
 *
 * @param {string} text GEDCOM 5.5.1 file contents.
 * @param {{title?: string, subtitle?: string, source?: string}} [opts] Fallbacks for the tree title and provenance.
 * @returns {Object} Tree data with `people`, `families`, `home`, `title`, `counts` and friends.
 * @throws {Error} When the text contains no INDI records.
 */
export function parseGedcom(text, opts = {}) {
  const records = parseNodes(text);
  if (!records.some((r) => r.tag === "INDI")) throw new Error("This file has no people in it. Is it a GEDCOM (.ged) file?");

  /** @type {Record<string, string>} */
  const notesByXref = {};
  for (const r of records) if (r.tag === "NOTE" && r.xref) notesByXref[r.xref] = nodeText(r, notesByXref);

  const head = records.find((r) => r.tag === "HEAD");
  const headVal = (tag) => head?.children.find((c) => c.tag === tag)?.value || "";

  /** @type {Record<string, string>} */
  const xrefToId = {};
  const used = new Set();
  for (const r of records) {
    if (r.tag !== "INDI") continue;
    let pid = (r.children.find((c) => c.tag === "_PID")?.value || "").trim().toUpperCase() || (r.xref || "").toUpperCase();
    // Two people must never share an id, or one silently replaces the other.
    const base = pid || "X";
    let n = 2;
    pid = base;
    while (used.has(pid)) pid = `${base}-${n++}`;
    used.add(pid);
    xrefToId[r.xref || ""] = pid;
  }

  /** @type {Object[]} */
  const people = [];
  /** @type {Record<string, Object>} */
  const byId = {};
  for (const r of records) {
    if (r.tag !== "INDI") continue;
    const pid = xrefToId[r.xref || ""];
    let name = { display: "", given: "", surname: "", nickname: "" };
    let sex = "";
    let birth = null;
    let death = null;
    /** @type {Record<string, string>} */
    const attrs = { PID: pid, REF_NAME: pid };
    const notes = [];
    const famc = [];
    const fams = [];
    let uid = "";
    for (const c of r.children) {
      if (c.tag === "NAME" && !name.display) {
        name = parseName(c.value);
        for (const cc of c.children) {
          if (cc.tag === "GIVN") name.given = cc.value;
          else if (cc.tag === "SURN") name.surname = cc.value;
          else if (cc.tag === "NICK") name.nickname = cc.value;
        }
      } else if (c.tag === "SEX") sex = c.value.trim().toUpperCase();
      else if (c.tag === "BIRT" && !birth) birth = eventOf(c);
      else if (c.tag === "DEAT" && !death) death = eventOf(c);
      else if (c.tag === "NOTE") {
        const t = nodeText(c, notesByXref).trim();
        if (t) notes.push(t);
      } else if (c.tag === "FAMC") famc.push(c.value.replace(/@/g, ""));
      else if (c.tag === "FAMS") fams.push(c.value.replace(/@/g, ""));
      else if (c.tag === "_UID") uid = c.value.trim();
      else if (c.tag.startsWith("_") && c.tag !== "_PID") attrs[c.tag] = nodeText(c, notesByXref);
      else if (PASSTHROUGH_TAGS.includes(c.tag)) attrs[c.tag] = nodeText(c, notesByXref);
    }
    const gender = sex === "M" ? "M" : (sex === "F" || sex === "W" ? "F" : "O");
    const display = name.display || name.given || pid;
    const b = birth ? parseDate(birth.date) : { date: "", year: null };
    const d = death ? parseDate(death.date) : { date: "", year: null };
    if (birth) {
      attrs.DOB = b.date;
      attrs.POB = birth.place;
      if (birth.time) attrs.BIRT_TIME = birth.time;
    }
    if (death) {
      attrs.DOD = d.date;
      attrs.POD = death.place;
    }
    const living = !death;
    // Generation letters only mean something for sheet-style ids such as A001.
    const generation = /^[A-Z]\d{3}$/.test(pid) ? pid[0] : "";
    Object.assign(attrs, {
      KNOWN_NAME: display, FULL_NAME: display,
      GENDER: gender === "M" ? "Male" : (gender === "F" ? "Female" : ""),
      EMAIL: attrs.EMAIL || attrs._EMAIL || "",
      GEN: generation, GENERATION: generation,
      STATUS: living ? "Living" : "Deceased",
      NOTES: notes.join("\n\n"),
    });
    /** @type {Record<string, string>} */
    const vedic = {};
    for (const [tag, key] of Object.entries(VEDIC_TAGS)) if ((attrs[tag] || "").trim()) vedic[key] = attrs[tag].trim();

    const person = {
      id: pid,
      ...(uid ? { uid } : {}),
      gender,
      living,
      hidden: false,
      generation,
      name: { display, given: name.given, surname: name.surname, alternates: name.nickname ? [name.nickname] : [] },
      birth: birth && (b.date || birth.place) ? { date: b.date, year: b.year, place: birth.place } : null,
      death: death ? { date: d.date, year: d.year, place: death.place } : null,
      current_location: "",
      events: [],
      families: [],
      parent_family: null,
      notes: [],
      stories: [],
      attributes: attrs,
      ref_name: pid,
      vedic,
    };
    people.push(person);
    byId[pid] = person;
    byId[`@${r.xref}`] = person; // lookup by pointer while wiring families
    person._famc = famc;
  }

  const families = buildFamilies(records, byId, xrefToId);

  for (const p of people) {
    delete p._famc;
  }
  for (const k of Object.keys(byId)) if (k.startsWith("@")) delete byId[k];

  const gens = [...new Set(people.map((p) => p.generation).filter(Boolean))].sort();
  const root = people.find((p) => !p.parent_family && p.families.length) || people.find((p) => !p.parent_family) || people[0];
  const title = headVal("_TITLE") || opts.title || "Family tree";
  return {
    schema: "kula.site/2.0",
    generated_at: new Date().toISOString(),
    source: opts.source || "GEDCOM",
    home: root.id,
    title,
    subtitle: headVal("_SUBTITLE") || opts.subtitle || "",
    counts: { people: people.length, hidden_living: 0, families: families.length, stories: 0, notes: 0, charts: 0, places: new Set(people.map((p) => p.birth?.place).filter(Boolean)).size },
    people,
    families,
    notes: [],
    generations: gens,
    vedic_catalog: [],
  };
}

/**
 * Create families from FAM records and wire them into the people.
 *
 * @param {GedNode[]} records Top-level GEDCOM records.
 * @param {Record<string, Object>} byId People by id and by "@xref".
 * @param {Record<string, string>} xrefToId Pointer to person id.
 * @returns {Object[]} Family records (`U001`, `U002`, …).
 */
function buildFamilies(records, byId, xrefToId) {
  const families = [];
  const famIdByXref = {};
  let counter = 1;
  for (const r of records) {
    if (r.tag !== "FAM") continue;
    const ptr = (tag) => r.children.find((c) => c.tag === tag)?.value.replace(/@/g, "") || null;
    let husb = ptr("HUSB");
    let wife = ptr("WIFE");
    const hp = husb && byId[`@${husb}`];
    const wp = wife && byId[`@${wife}`];
    if (hp?.gender === "F" && wp?.gender === "M") [husb, wife] = [wife, husb];
    const father = husb && xrefToId[husb] ? xrefToId[husb] : null;
    const mother = wife && xrefToId[wife] ? xrefToId[wife] : null;
    const marr = r.children.find((c) => c.tag === "MARR");
    const marriage = marr ? parseDate(eventOf(marr).date).date : "";
    const id = `U${String(counter++).padStart(3, "0")}`;
    const partners = [father, mother].filter(Boolean).map((p) => `${p}-${byId[p].name.display}`);
    const fam = {
      id, father, mother,
      children: [],
      relation: marr ? "Married" : "",
      marriage,
      notes: "",
      ref_name: partners.join(" & "),
      attributes: { UID: id, REF_NAME: partners.join(" & ") },
    };
    for (const c of r.children) {
      if (c.tag !== "CHIL") continue;
      const cid = xrefToId[c.value.replace(/@/g, "")];
      if (cid && !fam.children.includes(cid)) fam.children.push(cid);
    }
    families.push(fam);
    famIdByXref[r.xref || ""] = id;
    for (const pid of [father, mother]) if (pid && !byId[pid].families.includes(id)) byId[pid].families.push(id);
  }
  // Safety net: files that only record the link on the child (INDI.FAMC).
  for (const [key, person] of Object.entries(byId)) {
    if (!key.startsWith("@")) continue;
    for (const fx of person._famc || []) {
      const fam = families.find((f) => f.id === famIdByXref[fx]);
      if (fam && !fam.children.includes(person.id)) fam.children.push(person.id);
    }
  }
  for (const fam of families) for (const cid of fam.children) {
    const child = byId[cid];
    if (child && !child.parent_family) child.parent_family = fam.id;
  }
  return families;
}

/**
 * Append `level tag value` lines, splitting embedded newlines into CONT lines.
 *
 * @param {string[]} out Output lines.
 * @param {number} level GEDCOM level.
 * @param {string} tag Tag name.
 * @param {string} value Possibly multi-line value.
 * @returns {void}
 */
function emit(out, level, tag, value) {
  const [first, ...rest] = String(value ?? "").split(/\r\n|\r|\n/);
  out.push(`${level} ${tag}${first ? ` ${first}` : ""}`);
  for (const line of rest) out.push(`${level + 1} CONT${line ? ` ${line}` : ""}`);
}

/**
 * Serialise a tree back to GEDCOM 5.5.1.
 *
 * Only plain genealogy data is written (names, sex, birth, death, notes,
 * families, e-mail/occupation-type fields). Person ids travel in `_PID` and
 * UUIDs in `_UID`, so parseGedcom(toGedcom(tree)) reproduces the same people
 * and relationships. Gotra, nakshatra and the other KULA-specific fields are
 * not exported; the .kula file is the lossless format.
 *
 * @param {{people: Object[], families: Object[], title?: string, subtitle?: string}} data Tree data.
 * @returns {string} GEDCOM text with CRLF line endings.
 */
export function toGedcom(data) {
  const out = ["0 HEAD", "1 SOUR KULA", "2 NAME KULA by ClarityPath", "1 GEDC", "2 VERS 5.5.1", "2 FORM LINEAGE-LINKED", "1 CHAR UTF-8"];
  if (data.title) emit(out, 1, "_TITLE", data.title);
  if (data.subtitle) emit(out, 1, "_SUBTITLE", data.subtitle);
  const xref = new Map(data.people.map((p, i) => [p.id, `I${i + 1}`]));
  const famXref = new Map(data.families.map((f, i) => [f.id, `F${i + 1}`]));
  /** @type {Map<string, string>} */
  const childOf = new Map();
  for (const f of data.families) for (const c of f.children || []) if (!childOf.has(c)) childOf.set(c, f.id);

  for (const p of data.people) {
    out.push(`0 @${xref.get(p.id)}@ INDI`);
    emit(out, 1, "_PID", p.id);
    const n = p.name || {};
    emit(out, 1, "NAME", `${n.given || n.display || ""} /${n.surname || ""}/`);
    if (n.alternates?.[0]) emit(out, 2, "NICK", n.alternates[0]);
    out.push(`1 SEX ${p.gender === "M" ? "M" : (p.gender === "F" ? "F" : "U")}`);
    const event = (tag, e, time) => {
      out.push(`1 ${tag}`);
      if (e?.date) emit(out, 2, "DATE", e.date);
      if (time) emit(out, 2, "TIME", time);
      if (e?.place) emit(out, 2, "PLAC", e.place);
    };
    if (p.birth) event("BIRT", p.birth, p.attributes?.BIRT_TIME);
    if (p.death) event("DEAT", p.death);
    if (p.uid) emit(out, 1, "_UID", p.uid);
    // Plain genealogy fields only; KULA's own Vedic fields live in the .kula file.
    for (const [tag, value] of Object.entries(p.attributes || {})) {
      if (value && PASSTHROUGH_TAGS.includes(tag)) emit(out, 1, tag, value);
    }
    const note = p.attributes?.NOTES || (p.notes || []).join("\n\n");
    if (note) emit(out, 1, "NOTE", note);
    for (const fid of p.families || []) if (famXref.has(fid)) out.push(`1 FAMS @${famXref.get(fid)}@`);
    const fc = childOf.get(p.id) || p.parent_family;
    if (fc && famXref.has(fc)) out.push(`1 FAMC @${famXref.get(fc)}@`);
  }

  for (const f of data.families) {
    out.push(`0 @${famXref.get(f.id)}@ FAM`);
    if (f.father && xref.has(f.father)) out.push(`1 HUSB @${xref.get(f.father)}@`);
    if (f.mother && xref.has(f.mother)) out.push(`1 WIFE @${xref.get(f.mother)}@`);
    for (const c of f.children || []) if (xref.has(c)) out.push(`1 CHIL @${xref.get(c)}@`);
    if (f.marriage || f.relation === "Married") {
      out.push("1 MARR");
      if (f.marriage) emit(out, 2, "DATE", f.marriage);
    }
  }
  out.push("0 TRLR");
  return `${out.join("\r\n")}\r\n`;
}
