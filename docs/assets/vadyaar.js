// KULA's family priest: every Vedic computation is done by the SURYA VADYAAR
// engine, loaded from that app. KULA holds no astronomy, festival or lineage
// rules of its own; this module only reshapes the engine's answers for KULA's
// views. Apart from loadVadyaar the functions are pure, so Node can test them.

/** The engine interface this module was written against. */
export const ENGINE_CONTRACT = 1;

/** Where SURYA VADYAAR lives when config.yml does not say. */
export const DEFAULT_URL = "/surya-vadyaar/";

const HANDOFF = "surya-vadyaar-handoff";

// chart.js names three rasis differently from the engine; order is the same.
const RASIS = ["Mesha", "Vrishabha", "Mithuna", "Kataka", "Simha", "Kanya", "Tula", "Vrischika", "Dhanus", "Makara", "Kumbha", "Meena"];

// Engine event kinds under KULA's names. Ekadasi and pradosham are left out.
const FEED_KINDS = {
  shraddha: "shraddha", janma: "janma_nakshatra", amavasya: "amavasya", purnima: "purnima",
  festival: "festival", holiday: "holiday", birthday: "gregorian_birthday", anniversary: "anniversary",
};

/**
 * The address of the SURYA VADYAAR app for this site.
 *
 * @param {{url?: string, dev_url?: string}} [config] The `vadyaar` block of config.yml.
 * @param {{hostname: string, href: string}} page The page's location.
 * @returns {string} Absolute address ending in "/".
 */
export function vadyaarUrl(config, page) {
  const local = /^(localhost|127\.0\.0\.1)$/.test(page.hostname);
  const url = (local && config?.dev_url) || config?.url || DEFAULT_URL;
  return new URL(url.endsWith("/") ? url : `${url}/`, page.href).href;
}

/**
 * Load the engine and its city list.
 *
 * @param {string} url Address of the SURYA VADYAAR app, ending in "/".
 * @returns {Promise<{engine: Object, cities: Object|null, url: string}>} The priest.
 * @throws {Error} When the engine cannot be loaded or has changed its interface.
 */
export async function loadVadyaar(url) {
  const engine = await import(`${url}lib/vadyaar-engine.js`);
  if (engine.ENGINE_CONTRACT !== ENGINE_CONTRACT) throw new Error("SURYA VADYAAR has changed; KULA needs an update.");
  const cities = await fetch(`${url}data/cities.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return { engine, cities, url };
}

/**
 * Read the open tree once: fill inherited lineage into it (as the importer used
 * to), and list its members and anniversaries for the engine.
 *
 * @param {{engine: Object, cities: Object|null}} priest Loaded engine.
 * @param {Object} data Tree data; `vedic` blocks are completed in place.
 * @returns {{members: Map<string, Object>, list: Object[], anniversaries: Object[]}} Members keyed by person id.
 */
export function readFamily({ engine, cities }, data) {
  engine.inheritRoots(data.people, data.families);
  const read = engine.readKula(data, cities);
  const idOf = new Map(data.people.map((p) => [p.uid ?? p.id, p.id]));
  return {
    members: new Map(read.members.map((m) => [idOf.get(m.id) ?? m.id, m])),
    list: read.members.map((m) => ({ ...m, id: idOf.get(m.id) ?? m.id })),
    anniversaries: read.anniversaries,
  };
}

/** @returns {boolean} True when a birth chart, lagna included, can be cast. */
export function canCast(member) {
  return Boolean(member?.birthDate && member.timeKnown && member.placeKnown);
}

/**
 * One year of the family calendar in the shape panchang.js renders.
 *
 * @param {Object} engine The engine.
 * @param {number} year Gregorian year.
 * @param {{list: Object[], anniversaries: Object[]}} family From readFamily.
 * @param {Object} place Where days are reckoned.
 * @returns {{events: Object[]}} Events in date order.
 */
export function yearFeed(engine, year, family, place) {
  const gotras = new Map(family.list.map((m) => [m.id, m.gotra]));
  const events = [...engine.yearEvents(year, place), ...engine.familyEvents(year, family.list, place, family.anniversaries)]
    .filter((e) => FEED_KINDS[e.kind])
    .map((e) => ({
      date: e.date,
      kind: FEED_KINDS[e.kind],
      summary: e.personId ? e.name.replace(/: [^:]*$/, "") : e.name,
      person_id: e.personId,
      person_name: e.personId ? e.name.replace(/: [^:]*$/, "") : undefined,
      detail: e.detail,
      gotra: e.personId ? gotras.get(e.personId) || undefined : undefined,
    }));
  return { events: events.sort((a, b) => a.date.localeCompare(b.date)) };
}

/**
 * The index panchang.js expects, for the years KULA offers.
 *
 * @param {number} now The current year.
 * @returns {{years: number[], counts: Object<string, number>}} Index.
 */
export function feedIndex(now) {
  return { years: [now, now + 1], counts: Object.fromEntries(Object.values(FEED_KINDS).map((k) => [k, 1])) };
}

/**
 * A computed birth chart in the shape chart.js draws, with any reading written
 * earlier for this person.
 *
 * @param {Object} engine The engine.
 * @param {Object} member From readFamily.
 * @returns {Object} Chart payload.
 */
export function chartFor(engine, member) {
  const jatakam = engine.castJatakam(member.birthDate, member.birthTime, member.place);
  const planets = Object.fromEntries(jatakam.grahas.map((g) => [g.code, {
    name: g.name, rasi: RASIS[g.rashi], deg: g.degree, nakshatra: g.nakshatra, pada: g.pada, retro: g.retrograde,
  }]));
  const rasis = {};
  for (const [code, rashi] of [["La", jatakam.lagna.rashi], ...jatakam.grahas.map((g) => [g.code, g.rashi])]) {
    (rasis[RASIS[rashi]] ||= []).push(code);
  }
  const chart = {
    lagna: RASIS[jatakam.lagna.rashi],
    lagna_deg: jatakam.lagna.degree,
    moon: { rashi: planets.Mo.rasi, nakshatra: jatakam.nakshatra, pada: jatakam.pada },
    planets,
    rasis,
  };
  if (member.reading) {
    chart.commentary = member.reading.text;
    chart.commentary_meta = { source: "ai", model: member.reading.model, generated: member.reading.date };
  }
  return chart;
}

/**
 * The tree as SURYA VADYAAR needs it: no private people, and none of the sheet
 * attributes (which may hold e-mail addresses), stories or photographs.
 *
 * @param {Object} data Tree data.
 * @returns {Object} A `.kula` tree.
 */
export function handoffTree(data) {
  const people = data.people.filter((p) => !p.hidden).map((p) => ({
    id: p.id, uid: p.uid, gender: p.gender, living: p.living,
    name: { display: p.name?.display || "" },
    birth: p.birth || null, death: p.death || null, vedic: p.vedic || {}, ritual: p.ritual || null,
  }));
  const families = data.families.map((f) => ({ id: f.id, father: f.father, mother: f.mother, children: f.children, marriage: f.marriage }));
  return { title: data.title, people, families };
}

/**
 * Open SURYA VADYAAR with this family. The tree travels in this tab's session
 * storage, which a tab opened from here copies; nothing is sent to a server.
 *
 * @param {string} url Address of the app.
 * @param {Object} data Tree data.
 * @param {string} [focus] `uid` of the person to open.
 * @param {string} [page] Section to show when no hand-off is needed.
 * @returns {void}
 */
export function openVadyaar(url, data, focus = "", page = "profile") {
  sessionStorage.setItem(HANDOFF, JSON.stringify({ tree: handoffTree(data), focus }));
  window.open(`${url}#/${page}`, "_blank");
  sessionStorage.removeItem(HANDOFF);
}
