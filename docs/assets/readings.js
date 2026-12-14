// AI chart readings for a whole tree, used by `vault.mjs readings`. The chart
// and the prompt come from the SURYA VADYAAR engine, so a reading written here
// is the same one the app would write.

import { canCast } from "./vadyaar.js";

/**
 * Write a reading for every person whose chart can be cast, into
 * `person.vedic.reading`.
 *
 * @param {Object} engine The engine.
 * @param {Object} data Tree data, modified in place.
 * @param {Map<string, Object>} members From readFamily, keyed by person id.
 * @param {Object} provider `{id, name, baseUrl, model, apiKey}` of an OpenAI-compatible API.
 * @param {{pid?: string, redo?: boolean, log?: (line: string) => void}} [options]
 *   `pid` limits to one person; `redo` replaces readings that exist.
 * @returns {Promise<{written: number, failed: number}>} Counts.
 */
export async function writeReadings(engine, data, members, provider, { pid = "", redo = false, log = () => {} } = {}) {
  const [template] = engine.templatesFor("jatakam");
  let written = 0;
  let failed = 0;
  for (const person of data.people) {
    const member = members.get(person.id);
    if ((pid && person.id !== pid) || !canCast(member) || (member.reading && !redo)) continue;
    const chart = engine.chartFacts(engine.castJatakam(member.birthDate, member.birthTime, member.place), { gender: member.gender, timeKnown: true });
    try {
      const answer = await engine.complete(provider, engine.buildMessages(template, { chart }));
      person.vedic = { ...person.vedic, reading: { text: answer.text, model: answer.model, date: new Date().toISOString().slice(0, 10) } };
      written++;
      log(`${person.id}: written`);
    } catch (err) {
      failed++;
      log(`${person.id}: ${err.message}`);
    }
  }
  return { written, failed };
}
