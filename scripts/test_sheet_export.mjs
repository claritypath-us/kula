// Tests for the Sheet to .kula converter (export.gs) and the carry-over of
// hand-added data on re-publish. All names are fictional.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const sheet = vm.createContext({});
vm.runInContext(read("export.gs"), sheet);
const bundleLib = await import(`data:text/javascript;base64,${Buffer.from(read("docs/assets/bundle.js")).toString("base64")}`);

/** Plain copy of a value made inside the vm context. */
const build = (people, marriages = []) => JSON.parse(JSON.stringify(sheet.buildBundle_(people, marriages, { title: "Sample", savedAt: "2026-01-01T00:00:00Z" })));

const person = (ID, name, GENDER, extra = {}) => ({ ID, NAME: name, "KNOWN AS": name.split(" ")[0], GENDER, ...extra });

test("people, families and marriage dates come across", () => {
  const { bundle, errors, warnings } = build([
    person("A001", "Arjun Vanam", "Male", { BORN: "14 Mar 1928", DIED: "2 Feb 1999", GOTRA: "Harita", BIRTHPLACE: "Madurai, India" }),
    person("A002", "Meenal Vanam (Meena)", "Female", { BORN: "1933", STATUS: "Deceased" }),
    person("B001", "Kumar Vanam", "Male", { BORN: "9 Sep 1955", "BIRTH TIME": "22:40", BIRTHPLACE: "Trichy, Tamil Nadu", FATHER: "Arjun", MOTHER: "Meenal" }),
    person("B002", "Lakshmi Vanam", "Female", { BORN: "June 29th", FATHER: "Arjun", MOTHER: "Meenal", "DEATH TITHI": "Dvitiya" }),
  ], [{ "PERSON 1": "Meenal", "PERSON 2": "Arjun", DATE: "3 Jun 1950" }]);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  const [father, mother, son, daughter] = bundle.tree.people;
  assert.equal(father.vedic.gotra, "Harita");
  assert.equal(father.birth.place, "Madurai, India");
  assert.deepEqual(mother.name.alternates, ["Meena", "Meenal"].filter((n) => n !== "Meenal Vanam"));
  assert.equal(son.birth.date, "9 Sep 1955, 22:40");
  assert.equal(son.birth.place, "Trichy", "a living person keeps only the town");
  assert.equal(daughter.birth.date, "June 29th", "a partial date is kept as written");
  assert.equal(daughter.ritual.death_tithi, "Dvitiya");
  assert.deepEqual(bundle.tree.families, [{ id: "F1", children: ["B001", "B002"], father: "A001", mother: "A002", marriage: "3 Jun 1950" }]);
  assert.deepEqual(bundleLib.validateTree(bundle.tree), []);
});

test("contradictions are left out and listed", () => {
  const { bundle, warnings } = build([
    person("A001", "Arjun Vanam", "Male", { DIED: "2 Feb 1999", FATHER: "Kumar" }),
    person("B001", "Kumar Vanam", "Male", { FATHER: "Arjun", MOTHER: "Nobody" }),
    person("B002", "Ravi Vanam", "Male", { FATHER: "Arjun; Kumar", SPOUSE: "Lakshmi" }),
    person("B003", "Lakshmi Sen", "Female"),
  ], [{ "PERSON 1": "Arjun", "PERSON 2": "Lakshmi", DATE: "4 Oct 2001" }]);
  assert.equal(warnings.length, 4);
  assert.deepEqual(bundleLib.validateTree(bundle.tree), []);
  assert.ok(bundle.tree.families.every((f) => !f.marriage));
});

test("an ambiguous identity stops the export", () => {
  const { bundle, errors } = build([person("A001", "Arjun Vanam", "Male"), person("A001", "Arjun Sen", "Male"), person("", "Meenal", "Female")]);
  assert.equal(bundle, null);
  assert.equal(errors.length, 3);
});

test("re-publishing keeps ids, readings and places added after the sheet", () => {
  const rows = [person("A001", "Arjun Vanam", "Male", { BORN: "14 Mar 1928", BIRTHPLACE: "Madurai" }), person("B001", "Kumar Vanam", "Male", { FATHER: "Arjun" })];
  const old = bundleLib.makeBundle({ tree: bundleLib.normalizeTree(build(rows).bundle.tree) });
  old.tree.subtitle = "Kept";
  old.tree.people[0].vedic.reading = { text: "A reading" };
  old.tree.people[0].birth.geo = { lat: 9.9, lon: 78.1, tz: "Asia/Kolkata" };
  const next = bundleLib.makeBundle({ tree: bundleLib.normalizeTree(build(rows).bundle.tree) });
  bundleLib.carryOver(old.tree, next.tree);
  assert.deepEqual(next.tree.people.map((p) => p.uid), old.tree.people.map((p) => p.uid));
  assert.equal(next.tree.families[0].uid, old.tree.families[0].uid);
  assert.equal(next.tree.people[0].vedic.reading.text, "A reading");
  assert.equal(next.tree.people[0].birth.geo.lat, 9.9);
  assert.equal(next.tree.subtitle, "Kept");
});
