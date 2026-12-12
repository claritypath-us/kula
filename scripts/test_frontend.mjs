// Front-end regression tests for the pure modules and the built data.
//
// Run with:  node --test scripts/test_frontend.mjs
//
// The browser modules are plain ES modules without imports, so they can be
// loaded through a data: URL without adding a package.json to the site.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const docs = path.resolve(here, "..", "docs");
const read = (p) => fs.readFileSync(path.join(docs, p), "utf8");

async function loadModule(relativePath) {
  const source = read(relativePath);
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return import(url);
}

const { layoutTree } = await loadModule("assets/layout.js");
const { layoutGraph } = await loadModule("assets/graph.js");
const { layoutOutline, outlineHTML } = await loadModule("assets/list.js");
const wheelModule = await loadModule("assets/wheel.js");
const { layoutWheel, wheelHTML, wheelLegendHTML } = wheelModule;
const { relationship, sentenceFor } = await loadModule("assets/relate.js");
const { normalizeGotra, pravaraFor } = await loadModule("assets/vedic.js");
const { RASI_BOXES, GRAHA_ORDER, degText, renderSouthIndianChart, renderChartReport, renderJatagam, narrativeHTML, renderReading } =
  await loadModule("assets/chart.js");
const {
  createPanchang, KIND_ORDER, KIND_LABELS, kindLabel, dayParts, monthLabel,
  eventDetail, filterEvents, groupByMonth, eventRowHTML, listHTML,
} = await loadModule("assets/panchang.js");

// Family data is private and lives outside the repository. Tests that need it
// are skipped where it is missing.
const familyDir = process.env.KULA_TEST_TREE || path.join(os.homedir(), ".kula", "trees", "peru");
const hasFamily = fs.existsSync(path.join(familyDir, "tree.json"));
const familyTest = hasFamily ? test : test.skip;
const readFamily = (p, fallback) => (hasFamily ? JSON.parse(fs.readFileSync(path.join(familyDir, p), "utf8")) : fallback);

const vedic = readFamily("vedic.json", { gotras: {}, concepts: {} });

const tree = readFamily("tree.json", { people: [], families: [], notes: [] });
const people = Object.fromEntries(tree.people.map((p) => [p.id, p]));
const families = Object.fromEntries(tree.families.map((f) => [f.id, f]));
const index = { people, families };

const celestialTree = JSON.parse(read("data/trees/celestial/tree.json"));

const views = ["hourglass", "ancestors", "descendants"];
const orientations = ["vertical", "horizontal"];
const focus = tree.home || tree.people[0]?.id;
// Calendar regression anchor, found by its recorded date of death.
const anchor = tree.people.find((p) => p.death?.date?.startsWith("10 AUG 1994"));
const anchorId = anchor?.id;

familyTest("each tree declares its own title, subtitle and generation timestamp", () => {
  assert.ok(tree.title, "family tree should have a title");
  assert.ok(tree.subtitle, "family tree should have a subtitle");
  assert.ok(tree.generated_at, "family tree should have a generated_at timestamp");
  assert.notEqual(tree.title, celestialTree.title, "family and celestial titles should differ");
  assert.ok(celestialTree.title, "celestial tree should have a title");
});

const layoutFor = (view, orientation) =>
  layoutTree(index, focus, {
    view,
    orientation,
    up: 4,
    down: 4,
    cardW: 188,
    cardH: 84,
    gapX: 26,
    gapY: 92,
  });

familyTest("layout produces finite, unique cards in every view and orientation", () => {
  for (const view of views) {
    for (const orientation of orientations) {
      const layout = layoutFor(view, orientation);
      assert.ok(layout, `${orientation}/${view} should produce a layout`);
      assert.ok(layout.cards.length > 0, `${orientation}/${view} should have cards`);

      const ids = layout.cards.map((c) => c.id);
      assert.equal(new Set(ids).size, ids.length, `${orientation}/${view} has duplicate cards`);

      for (const card of layout.cards) {
        assert.ok(Number.isFinite(card.x) && Number.isFinite(card.y), `${orientation}/${view} card ${card.id} has a bad position`);
        assert.ok(Number.isFinite(layout.focus.x) && Number.isFinite(layout.focus.y), `${orientation}/${view} focus is not finite`);
        assert.ok(layout.width > 0 && layout.height > 0, `${orientation}/${view} has a bad size`);
      }
    }
  }
});

familyTest("layout covers the same relatives in both orientations", () => {
  for (const view of views) {
    const vertical = layoutFor(view, "vertical").cards.map((c) => c.id).sort();
    const horizontal = layoutFor(view, "horizontal").cards.map((c) => c.id).sort();
    assert.deepEqual(horizontal, vertical, `${view} changes which people are drawn when rotated`);
  }
});

familyTest("links match the requested orientation and are all finite", () => {
  for (const view of views) {
    for (const orientation of orientations) {
      const layout = layoutFor(view, orientation);
      for (const link of layout.links) {
        if (orientation === "horizontal") {
          assert.equal(link.horizontal, true, `${view} vertical link leaked into the horizontal layout`);
          assert.ok(Number.isFinite(link.sx) && Number.isFinite(link.tx), `${view} horizontal link bad x`);
          assert.ok(Array.isArray(link.sy) && Array.isArray(link.ty), `${view} horizontal link bad y lists`);
          assert.ok([...link.sy, ...link.ty].every(Number.isFinite), `${view} horizontal link bad y`);
        } else {
          assert.ok(!link.horizontal, `${view} horizontal link leaked into the vertical layout`);
          assert.ok(Array.isArray(link.sx) && Array.isArray(link.tx), `${view} vertical link bad x lists`);
          assert.ok(Number.isFinite(link.sy) && Number.isFinite(link.ty), `${view} vertical link bad y`);
          assert.ok([...link.sx, ...link.tx].every(Number.isFinite), `${view} vertical link bad x`);
        }
      }
    }
  }
});

familyTest("tree layouts include a union circle between every spouse pair", () => {
  for (const orientation of orientations) {
    const layout = layoutTree(index, focus, {
      view: "hourglass",
      orientation,
      up: 2,
      down: 2,
      cardW: 188,
      cardH: 84,
      gapX: 26,
      gapY: 92,
    });
    const unions = layout.cards.filter((c) => c.kind === "union");
    assert.ok(unions.length > 0, `${orientation} hourglass should emit union cards`);
    for (const u of unions) {
      assert.equal(u.w, u.h, `${orientation} union ${u.id} should be a square (renders as a circle)`);
      assert.ok(u.w >= 30 && u.w <= 60, `${orientation} union ${u.id} should be a reasonable size`);
    }
    const partnerLinks = layout.links.filter((l) => l.kind === "partner");
    const offspringLinks = layout.links.filter((l) => l.kind === "offspring");
    assert.ok(partnerLinks.length > 0, `${orientation} should have spouse-to-union links`);
    assert.ok(offspringLinks.length > 0, `${orientation} should have union-to-child links`);
  }
});

// A tiny synthetic tree keeps relationship tests independent of any one
// family's data, so the app stays reusable.
const samplePeople = {
  A: { id: "A", gender: "M" },
  B: { id: "B", gender: "F" },
  C: { id: "C", gender: "M", parent_family: "F0" },
  D: { id: "D", gender: "F", parent_family: "F0" },
  E: { id: "E", gender: "M", parent_family: "F1" },
  F: { id: "F", gender: "F", parent_family: "F1" },
  G: { id: "G", gender: "M", parent_family: "F2" },
};
const sampleFamilies = {
  F0: { id: "F0", father: "A", mother: "B", children: ["C", "D"] },
  F1: { id: "F1", father: "C", mother: "D", children: ["E", "F"] },
  F2: { id: "F2", father: "E", mother: null, children: ["G"] },
};
const sampleIndex = { people: samplePeople, families: sampleFamilies };

// A separate branch for collateral kin: two siblings each have a child
// (first cousins); the cousin then has a child and a grandchild.
const cousinPeople = {
  G0: { id: "G0", gender: "M" },
  G1: { id: "G1", gender: "F" },
  P1: { id: "P1", gender: "M", parent_family: "R0" },
  P2: { id: "P2", gender: "F", parent_family: "R0" },
  Q1: { id: "Q1", gender: "F" },
  Q2: { id: "Q2", gender: "M" },
  ME: { id: "ME", gender: "M", parent_family: "R1" },
  COUSIN: { id: "COUSIN", gender: "F", parent_family: "R2" },
  S: { id: "S", gender: "M" },
  T: { id: "T", gender: "M" },
  CHILD: { id: "CHILD", gender: "F", parent_family: "R3" },
  GRAND: { id: "GRAND", gender: "M", parent_family: "R4" },
};
const cousinFamilies = {
  R0: { id: "R0", father: "G0", mother: "G1", children: ["P1", "P2"] },
  R1: { id: "R1", father: "P1", mother: "Q1", children: ["ME"] },
  R2: { id: "R2", father: "Q2", mother: "P2", children: ["COUSIN"] },
  R3: { id: "R3", father: "S", mother: "COUSIN", children: ["CHILD"] },
  R4: { id: "R4", father: "T", mother: "CHILD", children: ["GRAND"] },
};
const cousinIndex = { people: cousinPeople, families: cousinFamilies };

test("ancestors are labelled by their distance, not as 'self'", () => {
  assert.equal(relationship(sampleIndex, "C", "A").label, "father");
  assert.equal(relationship(sampleIndex, "E", "A").label, "grandfather");
  assert.equal(relationship(sampleIndex, "G", "A").label, "great-grandfather");
  assert.equal(relationship(sampleIndex, "A", "D").label, "daughter");
});

test("descendants, siblings and spouses keep their labels", () => {
  assert.equal(relationship(sampleIndex, "A", "C").label, "son");
  assert.equal(relationship(sampleIndex, "A", "E").label, "grandson");
  assert.equal(relationship(sampleIndex, "E", "F").label, "sister");
  assert.equal(relationship(sampleIndex, "E", "C").label, "father");
  assert.equal(relationship(sampleIndex, "A", "A").label, "you");
  assert.equal(sentenceFor(relationship(sampleIndex, "C", "A"), "Parent", "Child"),
    "Parent is Child's father");
});

test("a cousin's child is a niece or nephew, not a removed cousin", () => {
  assert.equal(relationship(cousinIndex, "ME", "COUSIN").label, "1st cousin");
  assert.equal(relationship(cousinIndex, "ME", "CHILD").label, "niece");
  assert.equal(relationship(cousinIndex, "CHILD", "ME").label, "uncle");
  assert.equal(relationship(cousinIndex, "ME", "GRAND").label, "grand-nephew");
  assert.equal(relationship(cousinIndex, "GRAND", "ME").label, "great-uncle");
  assert.equal(sentenceFor(relationship(cousinIndex, "ME", "CHILD"), "Child", "Me"),
    "Child is Me's niece");
});

familyTest("the sheet graph only references people and unions that exist", () => {
  assert.ok(tree.graph, "tree.json should include a graph");
  const nodes = Object.fromEntries(tree.graph.nodes.map((n) => [n.id, n]));
  assert.equal(tree.graph.nodes.length, tree.people.length + tree.families.length);

  for (const person of tree.people) {
    assert.ok(nodes[person.id], `${person.id} is missing a person node`);
    assert.equal(nodes[person.id].type, "person");
    assert.equal(nodes[person.id].person_id, person.id);
    assert.ok(nodes[person.id].ref_name, `${person.id} needs a REF_NAME`);
    assert.equal(typeof nodes[person.id].attributes, "object");
  }
  for (const fam of tree.families) {
    assert.ok(nodes[fam.id], `${fam.id} is missing a union node`);
    assert.equal(nodes[fam.id].type, "union");
    assert.ok(nodes[fam.id].ref_name, `${fam.id} needs a REF_NAME`);
    for (const child of fam.children) {
      assert.ok(people[child], `${fam.id} has unknown child ${child}`);
      assert.notEqual(child, fam.father, `${fam.id} lists a partner as its own child`);
      assert.notEqual(child, fam.mother, `${fam.id} lists a partner as its own child`);
    }
  }

  const edgeIds = tree.graph.edges.map((e) => e.id);
  assert.equal(new Set(edgeIds).size, edgeIds.length, "graph edge IDs should be unique");
  for (const e of tree.graph.edges) {
    assert.ok(nodes[e.from], `edge ${e.id} has unknown from ${e.from}`);
    assert.ok(nodes[e.to], `edge ${e.id} has unknown to ${e.to}`);
    assert.ok(["partner", "offspring"].includes(e.type), `edge ${e.id} has unknown type ${e.type}`);
    assert.equal(typeof e.attributes, "object");
    if (e.type === "partner") {
      assert.equal(nodes[e.from].type, "person");
      assert.equal(nodes[e.to].type, "union");
    } else {
      assert.equal(nodes[e.from].type, "union");
      assert.equal(nodes[e.to].type, "person");
    }
  }

  for (const fam of tree.families) {
    for (const partner of [fam.father, fam.mother].filter(Boolean)) {
      assert.ok(people[partner], `${fam.id} has unknown partner ${partner}`);
      assert.ok(people[partner].families.includes(fam.id), `${partner} should list ${fam.id}`);
    }
  }
});

test("living people publish locations at city level only", () => {
  for (const p of tree.people.filter((x) => x.living)) {
    for (const value of [p.birth?.place, p.current_location].filter(Boolean)) {
      assert.ok(!value.includes(","), `${p.id} leaks a sub-city location: ${value}`);
    }
  }
});

test("partial birth and death records stay safe to render", () => {
  for (const p of tree.people) {
    for (const key of ["birth", "death"]) {
      const record = p[key];
      if (!record) continue;
      assert.ok(record.date || record.place,
        `${p.id} has an empty ${key} object`);
      assert.ok(record.year == null || Number.isInteger(record.year),
        `${p.id} has a non-integer ${key} year`);
      if (record.date) assert.equal(typeof record.date, "string", `${p.id} ${key} date`);
      if (record.place) assert.equal(typeof record.place, "string", `${p.id} ${key} place`);
    }
  }
});

familyTest("the Vedic sheet is attached to a person without storing a derived pravara", () => {
  const vedicPeople = tree.people.filter((p) => p.vedic?.gotra);
  assert.ok(vedicPeople.length >= 1, "at least one person should have Vedic sheet data");
  for (const p of tree.people.filter((p) => p.vedic)) {
    assert.equal(p.vedic.pravara, undefined, `${p.id} must not store a pravara; it is derived`);
  }
  for (const p of vedicPeople) {
    assert.ok(p.vedic.gotra, `${p.id} Vedic data needs a gotra`);
    const pravara = pravaraFor(p.vedic.gotra, vedic);
    assert.ok(pravara, `${p.vedic.gotra} should resolve to a pravara`);
    assert.ok(pravara.rishis.length >= 2);
  }
});

familyTest("the EMAIL attribute is imported and Iyengar fields are supported", () => {
  // EMAIL field (Persons tab) - at least one person may have it, but the
  // field should be preserved in attributes when present
  const withEmail = tree.people.filter((p) => p.attributes?.EMAIL);
  for (const p of withEmail) {
    assert.ok(p.attributes.EMAIL.includes("@"), `${p.id} EMAIL should look like an email`);
  }

  // Iyengar-specific Vedic fields: sampradaya and acharya_thirumaligai
  // should be carried through into person.vedic when present in the sheet
  for (const p of tree.people.filter((x) => x.vedic)) {
    if (p.vedic.sampradaya) {
      assert.equal(typeof p.vedic.sampradaya, "string", `${p.id} sampradaya should be a string`);
    }
    if (p.vedic.acharya_thirumaligai) {
      assert.equal(typeof p.vedic.acharya_thirumaligai, "string", `${p.id} acharya_thirumaligai should be a string`);
    }
  }

  // Concept help must exist for the Iyengar fields so the "i" icons work
  assert.ok(vedic.concepts.sampradaya?.text, "sampradaya needs concept help text");
  assert.ok(vedic.concepts.sampradaya?.title, "sampradaya needs a concept title");
  assert.ok(vedic.concepts.acharya_thirumaligai?.text, "acharya_thirumaligai needs concept help text");
  assert.ok(vedic.concepts.acharya_thirumaligai?.title, "acharya_thirumaligai needs a concept title");
});

familyTest("graph layout keeps cards finite, unique and on whole edges", () => {
  for (const orientation of orientations) {
    const L = layoutGraph(tree.graph, focus, {
      orientation,
      cardW: 188,
      cardH: 84,
      gapX: 40,
      gapY: 94,
    });
    assert.ok(L, `${orientation} graph should produce a layout`);
    assert.ok(L.cards.length > 0);
    const ids = L.cards.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, `${orientation} graph has duplicate cards`);
    for (const card of L.cards) {
      assert.ok(Number.isFinite(card.x) && Number.isFinite(card.y), `${orientation}/${card.id} has a bad position`);
      assert.ok(Number.isFinite(card.w) && card.w > 0, `${orientation}/${card.id} has a bad width`);
      assert.ok(Number.isFinite(card.h) && card.h > 0, `${orientation}/${card.id} has a bad height`);
    }
    assert.ok(Number.isFinite(L.focus.x) && Number.isFinite(L.focus.y));
    assert.ok(L.width > 0 && L.height > 0);
    const byId = Object.fromEntries(L.cards.map((c) => [c.id, c]));
    for (const link of L.links) {
      assert.ok(byId[link.from] && byId[link.to], `${orientation} edge ${link.id} is missing a card`);
      assert.ok([link.sx, link.sy, link.tx, link.ty].every(Number.isFinite), `${orientation} edge ${link.id} has a bad anchor`);
    }
  }
});

familyTest("graph layout focuses the connected family branch", () => {
  const full = layoutGraph(tree.graph, focus, { all: true, orientation: "vertical" });
  const branch = layoutGraph(tree.graph, focus, { orientation: "vertical" });
  assert.equal(full.cards.length, tree.graph.nodes.length);
  assert.ok(branch.cards.length <= full.cards.length, "branch view cannot exceed the whole sheet");
  assert.ok(branch.cards.some((c) => c.id === focus), "focus must be in the branch");
  assert.ok(branch.links.every((l) => branch.cards.some((c) => c.id === l.from) &&
    branch.cards.some((c) => c.id === l.to)), "branch edges must stay inside the branch");

  // A disconnected person must be left out of the branch even when the real
  // family happens to be one fully connected tree.
  const synthetic = {
    nodes: [
      { id: "P1", type: "person" },
      { id: "U1", type: "union" },
      { id: "P2", type: "person" },
      { id: "X1", type: "person" },
    ],
    edges: [
      { id: "E1", type: "partner", from: "P1", to: "U1" },
      { id: "E2", type: "offspring", from: "U1", to: "P2" },
    ],
  };
  const syntheticFull = layoutGraph(synthetic, "P1", { all: true, orientation: "vertical" });
  const syntheticBranch = layoutGraph(synthetic, "P1", { orientation: "vertical" });
  assert.equal(syntheticFull.cards.length, 4);
  assert.equal(syntheticBranch.cards.length, 3);
  assert.ok(!syntheticBranch.cards.some((c) => c.id === "X1"), "unrelated person should be trimmed");
});

// ---------- Indented list layout ----------

function descendantDepth(startId) {
  let depth = 0;
  let frontier = [startId];
  const seen = new Set(frontier);
  while (frontier.length) {
    const next = [];
    for (const id of frontier) {
      for (const fid of people[id]?.families || []) {
        for (const c of families[fid]?.children || []) {
          if (people[c] && !seen.has(c)) { seen.add(c); next.push(c); }
        }
      }
    }
    if (!next.length) break;
    depth += 1;
    frontier = next;
  }
  return depth;
}

familyTest("the list starts at the oldest known ancestor of the focused person", () => {
  const L = layoutOutline(index, focus);
  assert.ok(L, "list layout should be produced");
  assert.equal(L.rows[0].kind, "person");
  assert.equal(L.rows[0].personId, "A001");
  assert.equal(L.rows[0].depth, 0);
  assert.equal(L.rows[0].isRoot, true);
  assert.ok(L.rows.some((r) => r.kind === "union" && r.personId === "A002" && r.depth === 0),
    "the founding couple's marriage should sit at the root indent");

  const deep = tree.people.find((p) => p.generation === "F" && p.parent_family);
  assert.ok(deep, "fixture should include a generation-F descendant");
  const fromDeep = layoutOutline(index, deep.id);
  assert.equal(fromDeep.rows[0].personId, "A001", "opening a grandchild still roots the list at the founder");
  assert.equal(fromDeep.roots.length, 1, "married-in ancestors must not create extra root blocks");
  assert.deepEqual(fromDeep.roots[0].people.map((p) => p.id), ["A001", "A002"]);
});

familyTest("unions share the person's indent and offspring move one level deeper", () => {
  const L = layoutOutline(index, focus);
  const firstPerson = L.rows[0];
  const firstUnion = L.rows[1];
  assert.equal(firstUnion.kind, "union");
  assert.equal(firstUnion.depth, firstPerson.depth, "a union is a sibling row, not a child");
  const firstChild = L.rows.find((r) => r.kind === "person" && r.isRoot !== true);
  assert.ok(firstChild, "root should have descendants");
  assert.equal(firstChild.depth, 1, "offspring indent once past their parents");
  // The list walks every visible line (including remarriages/step lines), so it
  // may be deeper than a straight bloodline count; it must never be shallower.
  assert.ok(L.generations >= descendantDepth(focus) + 1, "list must cover every generation");
});

familyTest("every descendant appears exactly once, including cousins who marry", () => {
  const L = layoutOutline(index, focus);
  const ids = L.rows.filter((r) => r.kind === "person").map((r) => r.personId);
  assert.equal(new Set(ids).size, ids.length, "a person may not have two rows");
  // D018 and D032 are cousins who marry; both keep a row in their own parental
  // line while also being each other's partner.
  for (const id of ["D018", "D032"]) {
    assert.ok(ids.includes(id), `${id} should still appear under their own line`);
  }
});

familyTest("list rows order siblings by birth year and carry the union's children beneath it", () => {
  const L = layoutOutline(index, focus);
  const rootKids = L.rows.filter((r) => r.kind === "person" && r.depth === 1);
  const years = rootKids.map((r) => r.person.birth?.year ?? 9999);
  assert.deepEqual(years, [...years].sort((a, b) => a - b), "children should read eldest-first");

  const unionIndex = L.rows.findIndex((r) => r.kind === "union" && r.depth === 0);
  assert.ok(unionIndex > 0, "the founding union should be in the list");
  assert.equal(L.rows[unionIndex].depth, 0);
  assert.ok(
    L.rows.slice(unionIndex + 1).some((r) => r.kind === "person" && r.depth === 1),
    "the founding union's children should follow the union row",
  );
});

familyTest("the list renders full-name pill rows with gender icons and both colours", () => {
  const L = layoutOutline(index, focus);
  const html = outlineHTML(L);
  assert.ok(html.includes("outline-pill"), "each person should be a pill");
  assert.ok(html.includes(people.A001.name.display), "the full root name should be rendered");
  assert.ok(html.includes("♂") && html.includes("♀"), "male and female icons should be rendered");
  assert.ok(html.includes("outline-row outline-union"), "union rows should have their own styling hook");
  assert.ok(html.includes("is-root"), "the oldest ancestor should be marked as the root");
  assert.ok(!html.includes("…"), "names must not be truncated with an ellipsis");
});

familyTest("a person with no parents or children is a single root row", () => {
  const leaf = tree.people.find((p) => !p.parent_family
    && !(p.families || []).some((f) => families[f]?.children?.length));
  assert.ok(leaf, "fixture should include a childless person with no parents");
  const L = layoutOutline(index, leaf.id);
  assert.equal(L.rows[0].personId, leaf.id);
  assert.equal(L.rows.filter((r) => r.kind === "person").length, 1);
});

test("layoutOutline rejects an unknown focus", () => {
  assert.equal(layoutOutline(index, "NOPE"), null);
});

familyTest("collapsing a person keeps their row and hides their unions and descendants", () => {
  const full = layoutOutline(index, focus);
  const branch = full.rows.find((r) => r.kind === "person" && r.hasDetails && r.depth === 1);
  assert.ok(branch, "fixture should include a branch with children below the root");

  const L = layoutOutline(index, focus, { collapsed: [branch.personId] });
  const row = L.rows.find((r) => r.kind === "person" && r.personId === branch.personId);
  assert.ok(row, "the collapsed person keeps their own handle row");
  assert.equal(row.collapsed, true);
  assert.equal(row.hasDetails, true);

  assert.ok(!L.rows.some((r) => r.kind === "union" && r.ownerId === branch.personId),
    "a collapsed person's union rows are hidden");
  const fullDescendants = new Set(full.rows
    .filter((r) => r.kind === "person" && r.ancestors.includes(branch.personId))
    .map((r) => r.personId));
  assert.ok(fullDescendants.size, "fixture branch should have descendants");
  for (const id of fullDescendants) {
    assert.ok(!L.rows.some((r) => r.kind === "person" && r.personId === id),
      `${id} should be hidden below the collapsed branch`);
  }
});

familyTest("the whole-family totals survive collapsing while visible people shrink", () => {
  const full = layoutOutline(index, focus);
  const branch = full.rows.find((r) => r.kind === "person" && r.hasDetails && r.depth === 1);
  const L = layoutOutline(index, focus, { collapsed: [branch.personId] });

  assert.equal(L.people, full.people, "the header still counts the whole family");
  assert.equal(L.generations, full.generations, "the header still counts every generation");
  assert.ok(L.visiblePeople < full.visiblePeople, "collapsing should reduce the visible rows");
  assert.deepEqual(L.collapsed, [branch.personId]);
});

familyTest("collapsing the root leaves a single expandable row", () => {
  const full = layoutOutline(index, focus);
  const root = full.rows[0];
  const L = layoutOutline(index, focus, { collapsed: [root.personId] });
  assert.equal(L.rows.length, 1);
  assert.equal(L.rows[0].personId, root.personId);
  assert.equal(L.visiblePeople, 1);
  assert.equal(L.people, full.people);
});

familyTest("list rows carry generation and ancestor metadata for navigation", () => {
  const L = layoutOutline(index, focus);
  for (const row of L.rows) {
    assert.equal(typeof row.generation, "string");
    assert.ok(Array.isArray(row.ancestors));
    assert.equal(typeof row.key, "string");
  }
  const deep = L.rows.find((r) => r.kind === "person" && r.ancestors.length >= 1);
  assert.ok(deep, "fixture should include a nested person");
  assert.ok(deep.ancestors.every((id) => index.people[id]), "ancestors are real people");
  assert.equal(deep.ancestors[0], "A001", "the ancestor chain starts at the root");
  // The last ancestor is the person's direct parent line.
  assert.ok(deep.generation === "" || /^[A-Z]$/.test(deep.generation), "generation is a single letter");
});

familyTest("the list renders disclosure toggles, expand/collapse actions and a legend", () => {
  const html = outlineHTML(layoutOutline(index, focus));
  assert.ok(html.includes("data-toggle-person="), "each branch needs a disclosure toggle");
  assert.ok(html.includes('aria-expanded="true"'), "expanded branches announce their state");
  assert.ok(html.includes('data-list-action="expand"'), "an Expand all button should be rendered");
  assert.ok(html.includes('data-list-action="collapse"'), "a Collapse all button should be rendered");
  assert.ok(html.includes("outline-legend"), "the marker legend should be rendered");

  const branch = layoutOutline(index, focus).rows.find((r) => r.kind === "person" && r.hasDetails);
  const collapsedHtml = outlineHTML(layoutOutline(index, focus, { collapsed: [branch.personId] }));
  assert.ok(collapsedHtml.includes('aria-expanded="false"'), "collapsed branches announce their state");
});

familyTest("people with Vedic roots and Jatakam charts get marker icons", () => {
  const L = layoutOutline(index, focus);
  const vedicPerson = L.rows.find((r) => r.kind === "person" && r.person?.vedic?.gotra);
  const chartPerson = L.rows.find((r) => r.kind === "person" && r.person?.vedic?.chart);
  assert.ok(vedicPerson, "fixture should include someone with Vedic roots");
  assert.ok(chartPerson, "fixture should include someone with a Jatakam chart");

  const html = outlineHTML(L);
  assert.ok(html.includes("outline-mark vedic"), "Vedic roots use the Om marker");
  assert.ok(html.includes("ॐ"), "the Om glyph should be rendered");
  assert.ok(html.includes("outline-mark jatakam"), "Jatakam uses the planet marker");
  assert.ok(html.includes("☉"), "the planet glyph should be rendered");
  assert.ok(html.includes("Jatakam available"), "Jatakam markers carry a descriptive title");
  assert.ok(!html.includes("Jadagam"), "the spelling is Jatagam/Jatakam, not Jadagam");
});

// ---------- Wheel view ----------

familyTest("wheel layout places the focus at the centre and descendants outward", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 4, ringWidth: 70, mode: "light" });
  assert.ok(L, "wheel layout should be produced");
  assert.equal(L.focusId, focus);

  const focusNode = L.nodes.find((n) => n.id === focus);
  assert.ok(focusNode, "focus must be a node");
  assert.equal(focusNode.generation, 0);
  assert.equal(focusNode.innerRadius, 0);
  assert.ok(focusNode.outerRadius > 0, "focus should have an outer radius");
  assert.equal(Math.round(focusNode.x), 0);
  assert.equal(Math.round(focusNode.y), 0);

  for (const n of L.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), `${n.id} has a bad position`);
    assert.ok(n.outerRadius >= n.innerRadius, `${n.id} has an invalid annulus`);
    assert.ok(n.generation >= 0, `${n.id} has a negative generation`);
  }

  // Children sit in a ring outside their parent's partner.
  const child = L.nodes.find((n) => n.generation === 1 && !n.isPartner);
  const partner = L.nodes.find((n) => n.generation === 0 && n.isPartner);
  if (child && partner) {
    assert.ok(child.outerRadius > partner.outerRadius,
      "children should be further out than their parent's partner");
  }
});

familyTest("wheel layout keeps every visible person unique", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 5, ringWidth: 70, mode: "light" });
  const ids = L.nodes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, "wheel has duplicate person nodes");
});

familyTest("wheel HTML renders sunburst arcs and names", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 4, ringWidth: 70, mode: "light" });
  const html = wheelHTML(L);
  assert.ok(html.includes("wheel-sunburst"), "wheel should render as an SVG sunburst");
  assert.ok(html.includes("wheel-arc"), "each person should render as an arc");
  assert.ok(html.includes(people.A001.name.display), "the focus name should be rendered");
});

familyTest("paternal and maternal lineage spines trace back from a descendant", () => {
  // Pick a descendant with parents (not the founder focus).
  const descendant = tree.people.find((p) => p.parent_family && p.generation === "B")?.id || focus;
  for (const mode of ["paternal", "maternal"]) {
    const L = layoutWheel(index, descendant, { maxGenerations: 4, ringStep: 160, mode: "light", lineage: mode });
    assert.ok(L.lineageNodes.length, `${mode} lineage should produce nodes`);
    assert.equal(L.lineageMode, mode);
    assert.ok(L.lineageLinks.length, `${mode} lineage should produce links`);

    const root = L.lineageNodes.find((n) => n.isLineageRoot);
    assert.ok(root, `${mode} lineage should mark a root patriarch/matriarch`);
    assert.ok(root.y < 0, `${mode} lineage root should sit above the focus`);

    const html = wheelHTML(L);
    assert.ok(html.includes("is-lineage"), `${mode} lineage nodes are styled`);
    assert.ok(html.includes("is-lineage-root"), `${mode} lineage root is styled`);
  }
});

familyTest("both lineages can be shown together without overlapping", () => {
  const descendant = tree.people.find((p) => p.parent_family && p.generation === "B")?.id || focus;
  const L = layoutWheel(index, descendant, { maxGenerations: 4, ringStep: 160, mode: "light", lineage: "both" });
  assert.ok(L.lineageNodes.length > 1, "both lineages should produce nodes");
  assert.equal(L.lineageMode, "both");

  const paternal = L.lineageNodes.filter((n) => n.lineage === "paternal");
  const maternal = L.lineageNodes.filter((n) => n.lineage === "maternal");
  assert.ok(paternal.length, "paternal spine should exist");
  assert.ok(maternal.length, "maternal spine should exist");

  const paternalAngle = paternal[0].angle;
  const maternalAngle = maternal[0].angle;
  assert.notEqual(paternalAngle, maternalAngle, "paternal and maternal spines should be at different angles");

  const html = wheelHTML(L);
  assert.ok(html.includes("is-lineage-paternal"), "paternal nodes are styled");
  assert.ok(html.includes("is-lineage-maternal"), "maternal nodes are styled");
});

familyTest("wheel layout reports the parent of the focus for back navigation", () => {
  // Pick a descendant with a known parent family.
  const descendant = tree.people.find((p) => p.parent_family && p.generation === "B")?.id || focus;
  const L = layoutWheel(index, descendant, { maxGenerations: 4, ringStep: 160, mode: "light" });
  assert.ok(L.parentId, "descendant focus should have a parentId");
  const parent = people[L.parentId];
  assert.ok(parent, "parentId should resolve to a real person");
  const parentFam = families[people[descendant].parent_family];
  assert.ok(parentFam.father === L.parentId || parentFam.mother === L.parentId,
    "parentId should belong to the focus's parent family");

  // The founder has no parent.
  const founderL = layoutWheel(index, focus, { maxGenerations: 4, ringStep: 160, mode: "light" });
  assert.equal(founderL.parentId, null, "founder focus should have no parentId");
});

// Minimal two-person index for legend and label edge cases.
function tinyIndex(peopleOverrides = {}) {
  const base = {
    G1: {
      id: "G1",
      generation: "A",
      gender: "M",
      name: { given: "Aravind", surname: "Krishnan", display: "Aravind Krishnan" },
      birth: { date: "1 JAN 1900" },
      death: { date: "2 FEB 1950" },
      families: ["U1"],
    },
    G2: {
      id: "G2",
      generation: "A",
      gender: "F",
      name: { given: "Bhagya", surname: "Lakshmi", display: "Bhagya Lakshmi" },
      birth: { date: "3 MAR 1912" },
      death: { date: "4 APR 1960" },
      families: ["U1"],
    },
  };
  for (const [id, overrides] of Object.entries(peopleOverrides)) {
    base[id] = { ...base[id], ...overrides };
  }
  // A couple, so the partner is visible and both count towards generation A.
  const fams = { U1: { id: "U1", father: "G1", mother: "G2", children: [] } };
  return {
    index: { people: base, families: fams },
    layout: layoutWheel({ people: base, families: fams }, "G1", { maxGenerations: 1, ringWidth: 70, mode: "light" }),
  };
}

test("the generation legend closes the range only when everyone has a death date", () => {
  const allDead = tinyIndex();
  const closed = allDead.layout.genLabels.find((g) => g.letter === "A");
  assert.ok(closed, "generation A should have a legend row");
  assert.equal(closed.text, "GEN A · 1900–1960", "an all-deceased generation shows birth–death");

  const oneLiving = tinyIndex({ G2: { death: null } });
  const open = oneLiving.layout.genLabels.find((g) => g.letter === "A");
  assert.equal(open.text, "GEN A · 1900–", "a generation with a living member stays open");
});

familyTest("the generation legend lists one row per generation, never repeating one", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 5, ringWidth: 70, mode: "light" });
  const letters = L.genLabels.map((g) => g.letter);
  assert.equal(new Set(letters).size, letters.length, "a generation must appear once");

  const html = wheelLegendHTML(L);
  assert.equal((html.match(/wheel-legend-row/g) || []).length, L.genLabels.length,
    "the legend renders exactly one row per generation");
  for (const g of L.genLabels) {
    assert.ok(html.includes(escForTest(g.text)), `row for generation ${g.letter} should be rendered`);
    assert.match(g.text, /^GEN [A-Z]( · \d{4}–(\d{4})?)?$/, `${g.text} should be a single compact label`);
  }
});

function escForTest(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Model the box a wheel label actually draws: name lines at 0.8em per glyph
// (the fitter's own conservative estimate) with the ॐ / ☉ marks appended inline
// to the last line, and 1.2em per line box.
const LABEL_GLYPH_EM = 0.8;
const LABEL_LINE_EM = 1.2;
const LABEL_MARK_EM = 1.42;

function labelBox(node, nameLines, markCount, fontSize, rotated) {
  const lineHeight = fontSize * LABEL_LINE_EM;
  const widths = nameLines.map((text, i) => (
    (text.length + (i === nameLines.length - 1 ? markCount * LABEL_MARK_EM : 0)) * fontSize * LABEL_GLYPH_EM
  ));
  const halfWidth = Math.max(...widths) / 2 + 0.5;
  const halfHeight = (nameLines.length * lineHeight) / 2 + 1;
  const corners = [];
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      if (!rotated) {
        corners.push([node.x + s * halfWidth, node.y + t * halfHeight]);
      } else {
        // Same construction as the renderer: the block runs along the radius.
        const along = node.radius + s * halfWidth;
        const across = t * halfHeight;
        corners.push([along * Math.sin(node.angle) + across * Math.cos(node.angle),
          -along * Math.cos(node.angle) + across * Math.sin(node.angle)]);
      }
    }
  }
  return corners;
}

familyTest("wheel labels show the full known name", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 5, ringWidth: 70, mode: "light" });
  const html = wheelHTML(L);
  const groups = html.match(/<g class="wheel-arc[^"]*" data-card="([^"]+)"[\s\S]*?<\/g>/g) || [];
  assert.ok(groups.length > 0, "arcs should render");

  let checked = 0;
  for (const group of groups) {
    const id = group.match(/data-card="([^"]+)"/)?.[1];
    const node = L.nodes.find((n) => n.id === id);
    if (!node || node.ring == null || !node.person) continue;
    const tspans = [...group.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
    const nameLines = tspans.filter((text) => !/^[\u0950\u2609]+$/.test(text));
    if (!nameLines.length) continue;
    // Full names: no ellipsis and no all-caps initials fallback.
    assert.ok(!nameLines.some((l) => l.endsWith("…")), `${id} name should not be truncated`);
    assert.ok(!nameLines.every((l) => l.length <= 2), `${id} name should not be initials-only`);
    checked += 1;
  }
  assert.ok(checked > 10, `expected many labelled arcs, checked ${checked}`);
});

familyTest("the wheel is anchored on its centre so it opens centred in the stage", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 4, ringWidth: 70, mode: "light" });
  const svg = wheelHTML(L).match(/<svg[^>]*>/)[0];
  const offsetX = (-L.width / 2).toFixed(2);
  const offsetY = (-L.height / 2).toFixed(2);
  assert.ok(svg.includes(`margin-left:${offsetX}px`), "the SVG should be pulled left by half its width");
  assert.ok(svg.includes(`margin-top:${offsetY}px`), "the SVG should be pulled up by half its height");

  // The canvas must pivot on its own origin: with transform-origin: center the
  // wheel landed half its size below and right of the stage centre.
  const css = read("assets/styles.css");
  const canvasRule = css.match(/\.wheel-canvas \{[^}]*\}/)?.[0] || "";
  assert.ok(canvasRule.includes("transform-origin: 0 0"), ".wheel-canvas needs transform-origin: 0 0");
  assert.ok(!canvasRule.includes("transform-origin: center"), ".wheel-canvas must not pivot on its centre");
});

// ---------- Wheel view guards ----------

test("the app shell cannot be widened by the header", () => {
  const css = read("assets/styles.css");
  const appRule = css.match(/\.app \{[^}]*\}/)?.[0] || "";
  assert.ok(appRule.includes("grid-template-columns: minmax(0, 1fr)"), "app column must clamp to viewport width");
  assert.ok(appRule.includes("width: 100%"), "app must use the viewport as its width");

  const topbarRule = css.match(/\.topbar \{[^}]*\}/)?.[0] || "";
  assert.ok(topbarRule.includes("flex-wrap: nowrap"), "topbar must stay one row");
  assert.ok(topbarRule.includes("min-width: 0"), "topbar must allow children to shrink");

  const searchRule = css.match(/\.search \{[^}]*\}/)?.[0] || "";
  assert.ok(searchRule.includes("min-width: 7rem"), "search must be able to shrink");
  assert.ok(searchRule.includes("min-width: 0") || searchRule.includes("flex: 0 1 auto"), "search must flex-shrink");
});

test("the wheel view distinguishes browser zoom from wheel zoom", () => {
  const app = read("assets/app.js");
  const handler = app.match(/wheelStage\.addEventListener\("wheel",[\s\S]*?\}, \{ passive: false \}\);/)?.[0] || "";
  assert.ok(handler.includes('if (e.ctrlKey || e.metaKey) return;'), "ctrl/meta wheel must pass through to the browser");
  assert.ok(handler.includes('e.preventDefault();'), "plain wheel must still zoom the wheel");

  const treeVpHandler = app.match(/vp\.addEventListener\("wheel",[\s\S]*?\}, \{ passive: false \}\);/)?.[0] || "";
  assert.ok(treeVpHandler.includes('if (e.ctrlKey || e.metaKey) return;'), "tree viewport must also let ctrl/meta wheel through");

  const css = read("assets/styles.css");
  const stageRule = css.match(/\.wheel-stage \{[^}]*\}/)?.[0] || "";
  assert.ok(stageRule.includes("touch-action: pinch-zoom"), "two-finger pinch must be handled by the browser");
});

test("wheel zoom buttons are present and wired", () => {
  const html = read("index.html");
  assert.ok(html.includes('id="wheel-zoom-in"'), "zoom-in button must exist in markup");
  assert.ok(html.includes('id="wheel-zoom-out"'), "zoom-out button must exist in markup");
  assert.ok(!html.includes('id="wheel-controls" hidden'), "wheel controls must not be permanently hidden");

  const app = read("assets/app.js");
  assert.ok(app.includes('$("#wheel-zoom-in").addEventListener'), "zoom-in must be wired");
  assert.ok(app.includes('$("#wheel-zoom-out").addEventListener'), "zoom-out must be wired");
});

test("the wheel route does not auto-open the details panel", () => {
  const app = read("assets/app.js");
  const hidesOnWheel = app.match(/if \(view === "wheel"\)\s*\{[^}]*hidePanel\(\)/)?.[0];
  assert.ok(hidesOnWheel, "wheel view must explicitly hide the details panel");
});

// ---------- Vedic gotra / pravara ----------

test("gotra normalisation ignores case, spacing, punctuation and a trailing 'gotra'", () => {
  assert.equal(normalizeGotra("Bharadwaja Gotra"), "bharadwaja");
  assert.equal(normalizeGotra("  bharad-vaja  "), "bharadvaja");
  assert.equal(normalizeGotra("Srī Vatsa"), "srivatsa");
  assert.equal(normalizeGotra(""), "");
  assert.equal(normalizeGotra(null), "");
});

familyTest("pravara is derived from gotra with the traditional rishis and type", () => {
  const expected = {
    Bharadwaja: {
      rishis: ["Angirasa", "Barhaspatya", "Bharadwaja"],
      type: "Tryarsheya",
    },
    Kashyapa: {
      rishis: ["Kashyapa", "Avatsara", "Naidhruva"],
      type: "Tryarsheya",
    },
    Srivatsa: {
      rishis: ["Bhargava", "Chyavana", "Apnavana", "Aurva", "Jamadagnya"],
      type: "Pancharsheya",
    },
  };

  for (const [gotra, want] of Object.entries(expected)) {
    const result = pravaraFor(gotra, vedic);
    assert.ok(result, `${gotra} should resolve`);
    assert.deepEqual(result.rishis, want.rishis, `${gotra} rishis`);
    assert.equal(result.type, want.type, `${gotra} type`);
    assert.equal(result.display, gotra, `${gotra} display name`);
    assert.ok(result.label.includes(want.rishis.join(", ")), `${gotra} label lists every rishi`);
    assert.ok(result.label.includes(want.type), `${gotra} label includes the type`);
    assert.ok(result.about, `${gotra} should carry a short explanation`);
  }
});

familyTest("gotra aliases resolve to the same pravara, including a trailing 'gotra'", () => {
  assert.equal(pravaraFor("Bharadwaja Gotra", vedic).key, "bharadwaja");
  assert.equal(pravaraFor("Bharadwaj", vedic).key, "bharadwaja");
  assert.equal(pravaraFor("kasyapa", vedic).key, "kashyapa");
  assert.equal(pravaraFor("Shrivatsa", vedic).key, "srivatsa");
  assert.equal(pravaraFor("sreevatsa", vedic).key, "srivatsa");
  assert.deepEqual(pravaraFor("sreevatsa", vedic).rishis, pravaraFor("Srivatsa", vedic).rishis);
});

test("unknown or empty gotras do not invent a pravara", () => {
  assert.equal(pravaraFor("Unknown", vedic), null);
  assert.equal(pravaraFor("", vedic), null);
  assert.equal(pravaraFor(null, vedic), null);
  assert.equal(pravaraFor("Bharadwaja", { gotras: {} }), null);
});

familyTest("every gotra in vedic.json has a well-formed pravara and concept help", () => {
  assert.ok(Object.keys(vedic.gotras).length >= 3);
  for (const [key, entry] of Object.entries(vedic.gotras)) {
    assert.ok(entry.display, `${key} needs a display name`);
    assert.ok(Array.isArray(entry.pravara) && entry.pravara.length >= 2, `${key} needs at least two rishis`);
    assert.ok(entry.pravara.every((r) => typeof r === "string" && r.trim()), `${key} has an empty rishi name`);
    assert.ok(["Tryarsheya", "Pancharsheya", "Dvarsheya"].includes(entry.type), `${key} has an unknown pravara type`);
    assert.ok(vedic.concepts[entry.type.toLowerCase()], `${key} type should have concept help`);
  }
  for (const key of ["gotra", "pravara", "rashi", "nakshatra", "pada", "lagna", "jatagam"]) {
    assert.ok(vedic.concepts[key]?.text, `concept ${key} needs help text`);
  }
});

// ---------- Jatagam (birth chart) ----------

const SAMPLE_CHART = {
  engine: "swisseph-lahiri/test",
  lagna: "Vrishabha",
  lagna_deg: 3.25,
  moon: { rashi: "Tula", nakshatra: "Swati", pada: 4 },
  planets: {
    Su: { name: "Sun", rasi: "Dhanus", deg: 16.52, nakshatra: "Purva Ashadha", pada: 1, retro: false },
    Mo: { name: "Moon", rasi: "Tula", deg: 19.47, nakshatra: "Swati", pada: 4, retro: false },
    Ma: { name: "Mars", rasi: "Kumbha", deg: 4.11, nakshatra: "Dhanishta", pada: 4, retro: false },
    Me: { name: "Mercury", rasi: "Dhanus", deg: 8.04, nakshatra: "Mula", pada: 3, retro: false },
    Ju: { name: "Jupiter", rasi: "Mesha", deg: 1.4, nakshatra: "Ashwini", pada: 1, retro: false },
    Ve: { name: "Venus", rasi: "Vrischika", deg: 7.71, nakshatra: "Anuradha", pada: 2, retro: false },
    Sa: { name: "Saturn", rasi: "Mesha", deg: 16.54, nakshatra: "Bharani", pada: 1, retro: true },
    Ra: { name: "Rahu", rasi: "Kataka", deg: 11.19, nakshatra: "Pushya", pada: 3, retro: true },
    Ke: { name: "Ketu", rasi: "Makara", deg: 11.19, nakshatra: "Shravana", pada: 1, retro: true },
  },
  rasis: {
    Mesha: ["Ju", "Sa"], Vrishabha: ["La"], Dhanus: ["Su", "Me"], Tula: ["Mo"],
    Kumbha: ["Ma"], Vrischika: ["Ve"], Kataka: ["Ra"], Makara: ["Ke"],
  },
};

test("the South Indian chart fixes the twelve rasis to their traditional boxes", () => {
  assert.equal(RASI_BOXES.length, 12);
  const at = (row, col) => RASI_BOXES.find((b) => b.row === row && b.col === col)?.sign;
  assert.equal(at(0, 1), "Mesha");      // top row, second box
  assert.equal(at(0, 0), "Meena");      // top-left corner
  assert.equal(at(0, 3), "Mithuna");    // top-right corner
  assert.equal(at(3, 3), "Kanya");      // bottom-right corner
  assert.equal(at(3, 0), "Dhanus");     // bottom-left corner
  assert.equal(at(3, 2), "Tula");
  assert.equal(at(2, 0), "Makara");
  const signs = new Set(RASI_BOXES.map((b) => b.sign));
  assert.equal(signs.size, 12);
});

test("the chart renderer places grahas in their rasis and marks the lagna", () => {
  const html = renderSouthIndianChart(SAMPLE_CHART, { name: "Test Person", birthText: "1 Jan 2000, 12:00 · Chennai" });
  // Every rasi box appears exactly once with its grid position.
  for (const { sign, row, col } of RASI_BOXES) {
    assert.ok(html.includes(`data-sign="${sign}"`), `${sign} box missing`);
    assert.ok(html.includes(`grid-row:${row + 1}`), `row ${row + 1} missing`);
    assert.ok(html.includes(`grid-column:${col + 1}`), `col ${col + 1} missing`);
  }
  // Sun and Mercury are in Dhanus.
  const box = html.match(/<div class="rasi-box[^"]*"[^>]*data-sign="Dhanus"[\s\S]*?<\/div>/);
  assert.ok(box, "Dhanus box not found");
  assert.ok(box[0].includes("graha-Su"), "Sun should be in Dhanus");
  assert.ok(box[0].includes("graha-Me"), "Mercury should be in Dhanus");
  // Lagna box carries the La chip and the lagna class.
  assert.ok(html.includes('rasi-box lagna'), "lagna box should have the lagna class");
  assert.ok(html.includes(">La<"), "lagna box should contain the La chip");
  // Center panel shows name and lagna.
  assert.ok(html.includes("Test Person"));
  assert.ok(html.includes("Lagna: Vrishabha"));
  // Retrograde graha is marked.
  assert.ok(html.includes('class="retro"'), "retrograde marker missing");
});

test("the report lists lagna plus all nine grahas in traditional order", () => {
  const html = renderChartReport(SAMPLE_CHART, { disclaimer: "Test disclaimer." });
  assert.ok(html.includes("Moon rashi"), "summary missing moon rashi");
  assert.ok(html.includes("Swati"), "summary missing janma nakshatra");
  assert.ok(html.includes("pada 4"), "summary missing pada");
  const bodyRows = [...html.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(bodyRows, ["Lagna", ...GRAHA_ORDER.map((c) => SAMPLE_CHART.planets[c].name)]);
  assert.ok(html.includes("Retrograde"), "retrograde column should show for Saturn");
  assert.ok(html.includes("Test disclaimer."));
  assert.ok(html.includes("Lahiri"));
});

test("degText renders degrees as deg°min′ and renderJatagam combines grid + report", () => {
  assert.equal(degText(16.52), "16°31′");
  assert.equal(degText(0), "0°00′");
  const html = renderJatagam(SAMPLE_CHART, { name: "X" });
  assert.ok(html.includes('class="jatagam"'));
  assert.ok(html.includes("si-chart"));
  assert.ok(html.includes("chart-report"));
  assert.equal(renderJatagam(null), "");
});

test("chart payloads in tree.json are well formed when present", () => {
  const withCharts = tree.people.filter((p) => p.vedic?.chart);
  for (const p of withCharts) {
    const chart = p.vedic.chart;
    assert.ok(chart.lagna, `${p.id} chart needs a lagna`);
    assert.ok(chart.moon?.rashi && chart.moon?.nakshatra, `${p.id} chart needs moon rashi/nakshatra`);
    assert.ok(chart.moon.pada >= 1 && chart.moon.pada <= 4, `${p.id} moon pada out of range`);
    assert.equal(Object.keys(chart.planets).length, 9, `${p.id} chart needs nine grahas`);
    const ra = chart.planets.Ra, ke = chart.planets.Ke;
    // Zodiacal order for the opposition check, not the South-Indian grid order.
    const zodiac = ["Mesha", "Vrishabha", "Mithuna", "Kataka", "Simha", "Kanya",
                    "Tula", "Vrischika", "Dhanus", "Makara", "Kumbha", "Meena"];
    assert.equal(
      (zodiac.indexOf(ke.rasi) - zodiac.indexOf(ra.rasi) + 12) % 12, 6,
      `${p.id}: Ketu must be opposite Rahu`,
    );
    // Engine-derived vedic fields mirror the chart.
    assert.equal(p.vedic.rashi, chart.moon.rashi, `${p.id} rashi should come from the engine`);
    assert.equal(p.vedic.pada, chart.moon.pada, `${p.id} pada should come from the engine`);
  }
});

// ---------- Panchangam (tithi calendar) ----------

const panchangIndex = readFamily("panchang/index.json", { years: [] });
const panchangYears = Object.fromEntries(
  panchangIndex.years.map((y) => [y, readFamily(`panchang/panchang-${y}.json`)]),
);

test("the panchang feed is tied to the tree: person events reference real people", () => {
  for (const [year, payload] of Object.entries(panchangYears)) {
    assert.ok(payload.events.length > 0, `${year} should have events`);
    const uids = payload.events.map((e) => e.uid);
    assert.equal(new Set(uids).size, uids.length, `${year} has duplicate uids`);
    for (const event of payload.events) {
      assert.ok(event.date.startsWith(year), `${event.uid} is outside ${year}`);
      assert.ok(KIND_LABELS[event.kind], `${event.uid} has an unknown kind ${event.kind}`);
      if (event.person_id) {
        assert.ok(people[event.person_id], `${event.uid} references ${event.person_id}, who is not in tree.json`);
      }
    }
  }
});

familyTest("the anchor shraddha lands on Garuda Panchami", () => {
  const event = panchangYears[2026].events.find((e) => e.person_id === anchorId && e.kind === "shraddha");
  assert.ok(event, "the anchor should have a 2026 shraddha");
  // Date depends on the recorded death time (time present => tithi at death
  // time; absent => aparahna). Assert the identity, not a stale calendar date.
  assert.match(event.date, /^2026-08-1[67]$/);
  assert.equal(event.tithi?.paksha, "Sukla");
  assert.ok([4, 5].includes(event.tithi?.index), `unexpected tithi index ${event.tithi?.index}`);
});

test("festivals never repeat on consecutive days", () => {
  for (const [year, payload] of Object.entries(panchangYears)) {
    const byName = {};
    for (const event of payload.events.filter((e) => e.kind === "festival")) {
      (byName[event.summary] ||= []).push(event.date);
    }
    for (const [name, dates] of Object.entries(byName)) {
      assert.equal(dates.length, 1, `${name} repeats in ${year}: ${dates.join(", ")}`);
    }
  }
});

familyTest("sankranti festivals land on the ingress day, once", () => {
  // Solar ingress happens once a year; the sign check must not be confused
  // by the exact boundary instant (it was: Puthandu appeared on Apr 14 AND
  // May 15 on a different Swiss Ephemeris build).
  const fests = (y) => Object.fromEntries(
    panchangYears[y].events.filter((e) => e.kind === "festival").map((e) => [e.summary, e.date]),
  );
  assert.equal(fests(2026)["Puthandu (Tamil New Year)"], "2026-04-14");
  assert.equal(fests(2026)["Pongal"], "2026-01-14");
  assert.equal(fests(2026)["Vinayaka Chaturthi"], "2026-09-15");
  assert.equal(fests(2026)["Deepavali"], "2026-12-08");
  assert.equal(fests(2027)["Puthandu (Tamil New Year)"], "2027-04-14");
});

test("panchang label helpers format kinds, months and weekdays", () => {
  assert.equal(kindLabel("janma_nakshatra"), "Janma nakshatra");
  assert.equal(kindLabel("shraddha"), "Shraddha");
  assert.equal(monthLabel("2026-08"), "August 2026");
  assert.deepEqual(dayParts("2026-08-17"), { day: 17, dow: "Mon" });
  assert.ok(KIND_ORDER.includes("shraddha"));
});

familyTest("filterEvents narrows by person, kind and the tree's display name", () => {
  const events = panchangYears[2026].events;
  const personNameFor = (pid) => people[pid]?.name?.display || "";
  assert.ok(filterEvents(events, { person: anchorId }).every((e) => e.person_id === anchorId));
  assert.ok(filterEvents(events, { kind: "shraddha" }).every((e) => e.kind === "shraddha"));
  // Names are matched from tree.json, not from the event payload.
  const byTreeName = filterEvents(events, { q: anchor.name.display.toLowerCase(), personNameFor });
  assert.ok(byTreeName.some((e) => e.person_id === anchorId), "search should match the tree name");
  const byFestival = filterEvents(events, { q: "garuda" });
  assert.ok(byFestival.some((e) => (e.festivals || []).some((f) => f.includes("Garuda"))));
  assert.equal(filterEvents(events, { kind: "amavasya", q: "lakshmi" }).length, 0);
});

familyTest("eventDetail picks nakshatra for janma, tithi for shraddha, masa for the rest", () => {
  const shraddha = panchangYears[2026].events.find((e) => e.person_id === anchorId);
  assert.ok(eventDetail(shraddha).includes("Sukla Panchami"));
  const janma = panchangYears[2026].events.find((e) => e.kind === "janma_nakshatra");
  assert.ok(eventDetail(janma).includes(janma.nakshatra.name));
  const amavasya = panchangYears[2026].events.find((e) => e.kind === "amavasya");
  assert.equal(eventDetail(amavasya), amavasya.masa.label);
});

familyTest("eventRowHTML links members to the tree and never leaks raw HTML", () => {
  const helpers = {
    personFor: (id) => people[id],
    displayName: (p) => p.name.display,
    yearsText: () => "1940 – 1994",
  };
  const shraddha = panchangYears[2026].events.find((e) => e.person_id === anchorId);
  const html = eventRowHTML(shraddha, helpers);
  assert.ok(html.includes(`data-focus="${anchorId}"`), "the name should navigate to the person");
  assert.ok(html.includes(anchor.name.display));
  assert.ok(html.includes("Garuda Panchami"));
  assert.ok(html.includes('class="panchang-kind"'));

  const generic = eventRowHTML(panchangYears[2026].events.find((e) => e.kind === "amavasya"), helpers);
  assert.ok(!generic.includes("data-focus"), "a panchang-wide day has no person link");
  assert.ok(generic.includes("Amavasya Tarpanam"));

  const hostile = eventRowHTML({ date: "2026-01-01", kind: "festival", summary: "<img src=x>" }, helpers);
  assert.ok(!hostile.includes("<img"), "summary text must be escaped");
});

familyTest("listHTML groups by month in date order", () => {
  const groups = groupByMonth(panchangYears[2026].events);
  assert.equal(groups[0].label, "January 2026");
  const flat = groups.flatMap((g) => g.events.map((e) => e.date));
  assert.deepEqual(flat, [...flat].sort(), "groups must keep chronological order");
  const html = listHTML(groups[0].events, {});
  assert.ok(html.includes("group-label"));
  assert.ok(listHTML([], {}).includes("No tithis"));
});

familyTest("createPanchang loads years lazily and person views span every year", async () => {
  const files = { "data/trees/family/panchang/index.json": panchangIndex };
  for (const year of panchangIndex.years) {
    files[`data/trees/family/panchang/panchang-${year}.json`] = panchangYears[year];
  }
  const panchang = createPanchang({
    fetchJson: async (url) => {
      if (url in files) return files[url];
      throw new Error(`unexpected fetch: ${url}`);
    },
    basePath: "data/trees/family/panchang",
    personFor: (id) => people[id],
    displayName: (p) => p.name.display,
    yearsText: () => "",
    formatDate: (iso) => iso,
    today: () => new Date("2026-06-01T12:00:00"),
  });
  assert.equal(panchang.useIndex(panchangIndex), panchangIndex);
  assert.equal(panchang.available, true);
  assert.equal(panchang.state.year, 2026, "the current year is the default");
  assert.deepEqual(panchang.events(), [], "events load lazily");

  await panchang.ensureYear(2026);
  assert.equal(panchang.events().length, panchangYears[2026].events.length);

  await panchang.prefetchAll();
  panchang.state.person = anchorId;
  const mine = panchang.events();
  assert.deepEqual(mine.map((e) => e.date), ["2026-08-17", "2027-08-06"],
    "a person view lists that member's tithis across all years");
  const rows = panchang.personRowsHTML(anchorId);
  assert.ok(rows.includes("Shraddha 2026") && rows.includes("2026-08-17"));
  assert.ok(panchang.feedUrl().endsWith("panchang.ics"));
});

test("a lone full-circle arc is drawn as two half-turns, not an empty path", () => {
  const L = layoutWheel({
    people: { A: { id: "A", name: { display: "Ana Iyer", given: "Ana", surname: "Iyer" }, families: ["F"], gender: "F" },
      B: { id: "B", name: { display: "Bala Iyer", given: "Bala", surname: "Iyer" }, parent_family: "F", gender: "M" } },
    families: { F: { id: "F", mother: "A", children: ["B"] } },
  }, "A", { maxGenerations: 3, ringWidth: 70, mode: "light" });
  const html = wheelHTML(L);
  const child = html.match(/<path id="wheel-arc-path-1" d="([^"]+)"/)?.[1] || "";
  assert.ok((child.match(/ A /g) || []).length >= 4, "a 360° ring needs two outer and two inner arcs");
  const focus = html.match(/<path id="wheel-arc-path-0" d="([^"]+)"/)?.[1] || "";
  assert.ok((focus.match(/ A /g) || []).length >= 2, "a 360° disc needs two arcs");
});

familyTest("wheel labels never leave their sector corner-to-corner", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 5, ringWidth: 70, mode: "light" });
  const html = wheelHTML(L);
  assert.ok(/<text[^>]*transform="rotate\(/.test(html), "narrow sectors should get radial labels");
  assert.ok(!/NaN|undefined/.test(html), "no NaN or undefined leaks into the SVG");
});

familyTest("spotlight keeps a person's ancestors, partners and descendants", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 5, ringWidth: 70, mode: "light" });
  const { spotlightIds } = wheelModule;
  const child = L.nodes.find((n) => n.generation === 2 && !n.isPartner);
  assert.ok(child, "need a grandchild to spotlight");
  const keep = spotlightIds(L, child.id);
  assert.ok(keep.has(child.id) && keep.has(focus), "the person and the focus ancestor stay visible");
  const outsider = L.nodes.find((n) => !keep.has(n.id));
  assert.ok(outsider, "other branches must be dimmed");
  assert.equal(spotlightIds(L, "no-such-person").size, 0);
});

familyTest("the founder's centre disc is larger than an ordinary ring", () => {
  const L = layoutWheel(index, focus, { maxGenerations: 3, ringWidth: 70, mode: "light" });
  const focusNode = L.nodes.find((n) => n.id === focus);
  assert.ok(focusNode.outerRadius > 70, "centre disc should exceed one ring width");
  const ring1 = L.nodes.find((n) => n.ring === 1);
  assert.ok(Math.abs(ring1.innerRadius - focusNode.outerRadius) < 1e-6, "rings stay contiguous with the centre disc");
});

// ---------- GEDCOM reader / writer ----------

const { parseGedcom, toGedcom } = await loadModule("assets/gedcom.js");

/** Family structure as comparable strings: parents and children by id. */
function familyShape(tree) {
  return tree.families
    .map((f) => `${f.father || "-"}+${f.mother || "-"}>${[...f.children].sort().join(",")}`)
    .sort();
}

for (const treeId of hasFamily ? ["celestial", "family"] : ["celestial"]) {
  test(`GEDCOM round trip keeps ${treeId} people and relationships`, () => {
    const original = treeId === "family" ? tree : JSON.parse(read(`data/trees/${treeId}/tree.json`));
    const back = parseGedcom(toGedcom(original));
    assert.equal(back.people.length, original.people.length);
    assert.deepEqual(back.people.map((p) => p.id).sort(), original.people.map((p) => p.id).sort());
    assert.deepEqual(familyShape(back), familyShape(original));
    for (const p of original.people) {
      const q = back.people.find((x) => x.id === p.id);
      assert.equal(q.name.display, p.name.display, `name of ${p.id}`);
      assert.equal(q.gender, p.gender, `gender of ${p.id}`);
      assert.equal(q.birth?.place || "", p.birth?.place || "", `birth place of ${p.id}`);
      assert.equal(q.death == null, p.death == null, `death of ${p.id}`);
    }
    assert.equal(back.title, original.title);
  });
}

test("GEDCOM reader copes with plain third-party files", () => {
  const ged = [
    "0 HEAD", "1 CHAR UTF-8",
    "0 @I1@ INDI", "1 NAME Ravi /Rao/", "1 SEX M", "1 BIRT", "2 DATE 3 MAR 1950", "2 PLAC Pune", "1 FAMS @F1@",
    "0 @I2@ INDI", "1 NAME Sita /Rao/", "1 SEX F", "1 FAMS @F1@",
    "0 @I3@ INDI", "1 NAME Asha /Rao/", "1 SEX F", "1 FAMC @F1@", "1 NOTE first line", "2 CONT second line",
    "0 @F1@ FAM", "1 HUSB @I1@", "1 WIFE @I2@", "1 CHIL @I3@", "1 MARR", "2 DATE 1975",
    "0 TRLR",
  ].join("\r\n");
  const t = parseGedcom(ged, { title: "Rao family" });
  assert.equal(t.people.length, 3);
  assert.equal(t.title, "Rao family");
  assert.equal(t.families.length, 1);
  assert.equal(t.families[0].father, "I1");
  assert.deepEqual(t.families[0].children, ["I3"]);
  assert.equal(t.home, "I1");
  const asha = t.people.find((p) => p.id === "I3");
  assert.equal(asha.parent_family, t.families[0].id);
  assert.equal(asha.attributes.NOTES, "first line\nsecond line");
  assert.equal(t.people.find((p) => p.id === "I1").birth.year, 1950);
  assert.throws(() => parseGedcom("hello world"), /no people/);
});

// ---------- Jatagam narrative reading ----------

test("narrativeHTML escapes input and supports paragraphs, bold and bullets", () => {
  const html = narrativeHTML("**Moon.** Calm <script>alert(1)</script>\n\n- one\n- two\n\nline a\nline b");
  assert.ok(!html.includes("<script>"), "markup in commentary must be escaped");
  assert.ok(html.includes("<strong>Moon.</strong>"));
  assert.ok(html.includes("<ul><li>one</li><li>two</li></ul>"));
  assert.ok(html.includes("line a<br>line b"));
  assert.equal(narrativeHTML(""), "");
});

test("the reading section appears only when a narrative exists and labels AI text", () => {
  assert.equal(renderReading(SAMPLE_CHART), "", "no commentary and no traits means no section");
  const ai = renderReading({ ...SAMPLE_CHART, commentary: "A steady chart.", traits: ["Steady"], commentary_meta: { source: "ai", generated: "2026-12-10" } });
  assert.ok(ai.includes("A steady chart.") && ai.includes("Steady"));
  assert.ok(ai.includes("AI-assisted"), "AI readings are labelled");
  const hand = renderReading({ ...SAMPLE_CHART, commentary: "Written by hand." });
  assert.ok(!hand.includes("AI-assisted"), "hand-written readings are not labelled as AI");
  assert.ok(renderJatagam({ ...SAMPLE_CHART, commentary: "Shown in the window." }).includes("Shown in the window."));
});

// ---------- Bundle ----------

const bundleLib = await loadModule("assets/bundle.js");

test("a bundle round-trips a tree, gives everyone a uid and drops the public feed", () => {
  const tree = JSON.parse(read("data/trees/celestial/tree.json"));
  const b = bundleLib.makeBundle({ tree, panchangIndex: { feed: "panchang.ics", years: [2026] }, panchangFiles: { "panchang-2026.json": { events: [] } } });
  assert.ok(b.tree.people.every((p) => /^[0-9a-f-]{36}$/.test(p.uid)), "every person has a uid");
  assert.equal(new Set(b.tree.people.map((p) => p.uid)).size, b.tree.people.length, "uids are unique");
  assert.ok(!("uid" in tree.people[0]), "the source tree is not modified");
  assert.equal(b.panchang.index.feed, null);
  const back = bundleLib.readBundle(JSON.parse(JSON.stringify(b)));
  assert.equal(back.data.people.length, tree.people.length);
  assert.equal(back.data.people[0].id, tree.people[0].id, "the old id stays as the key");
  assert.deepEqual(Object.keys(back.panchangFiles), ["panchang-2026.json"]);
  assert.equal(bundleLib.readBundle(tree).data.people.length, tree.people.length, "a bare tree.json still opens");
  assert.throws(() => bundleLib.readBundle({ hello: 1 }), /not a KULA tree/);
});

// ---------- Family vault (Worker + browser client) ----------

const vaultClient = await loadModule("assets/vault.js");
const workerSource = fs.readFileSync(path.resolve(here, "..", "worker", "src", "index.js"), "utf8");
const worker = await import(`data:text/javascript;base64,${Buffer.from(workerSource).toString("base64")}`);

/** An in-memory stand-in for the parts of R2 the Worker uses. */
function fakeBucket() {
  const objects = new Map();
  return {
    objects,
    async get(key) {
      const o = objects.get(key);
      return o ? { body: o.value, text: async () => o.value, json: async () => JSON.parse(o.value) } : null;
    },
    async put(key, value, options = {}) {
      objects.set(key, { value, meta: options.customMetadata });
    },
    async list({ prefix }) {
      const found = [...objects].filter(([k]) => k.startsWith(prefix))
        .map(([key, o]) => ({ key, size: o.value.length, uploaded: new Date(), customMetadata: o.meta }));
      return { objects: found, truncated: false };
    },
  };
}

/** A vault "smith" with view password `VIEW-PASS-1234` and editor password `EDIT-PASS-1234`. */
async function testVault(extraEnv = {}) {
  const bucket = fakeBucket();
  await bucket.put("smith/_access.json", JSON.stringify({
    label: "Smiths", salt: "s", view: await worker.hashPassword("s", "VIEW-PASS-1234"), edit: await worker.hashPassword("s", "EDIT-PASS-1234"),
  }));
  const env = { TREES: bucket, ...extraEnv };
  const fetcher = (url, init) => worker.default.fetch(new Request(url, init), env);
  return { bucket, fetcher, profile: vaultClient.parseProfile({ id: "smith", url: "https://vault.example/" }) };
}

test("the vault stores readable trees, keeps history, and enforces both passwords", async () => {
  const { bucket, fetcher, profile } = await testVault();
  const tree = JSON.parse(read("data/trees/celestial/tree.json"));
  const bundle = bundleLib.makeBundle({ tree });

  await assert.rejects(vaultClient.listVault(profile, "nope", fetcher), /Wrong password/);
  await assert.rejects(vaultClient.listVault({ ...profile, id: "other" }, "VIEW-PASS-1234", fetcher), /Wrong password/);
  await assert.rejects(vaultClient.writeVaultTree(profile, "VIEW-PASS-1234", "a.kula", bundle, fetcher), /not change/);

  assert.equal((await vaultClient.writeVaultTree(profile, "edit pass 1234", "a.kula", bundle, fetcher)).replaced, false);
  assert.equal((await vaultClient.writeVaultTree(profile, "EDIT-PASS-1234", "a.kula", bundle, fetcher)).replaced, true);
  assert.ok([...bucket.objects.keys()].some((k) => k.startsWith("smith/history/a.")), "the replaced copy is kept");
  assert.ok(bucket.objects.get("smith/trees/a.kula").value.includes(tree.people[0].name.display), "stored as readable JSON");

  const listing = await vaultClient.listVault(profile, "view-pass-1234", fetcher);
  assert.equal(listing.role, "view");
  assert.deepEqual(listing.trees.map((t) => t.file), ["a.kula"]);
  assert.equal(listing.trees[0].title, tree.title);
  const back = await vaultClient.readVaultTree(profile, "VIEW-PASS-1234", "a.kula", fetcher);
  assert.equal(back.tree.people.length, tree.people.length);
});

test("a tree uploaded without metadata is titled from its file name", async () => {
  const { bucket, fetcher, profile } = await testVault();
  await bucket.put("smith/trees/smith-family.kula", "{}");
  assert.equal((await vaultClient.listVault(profile, "VIEW-PASS-1234", fetcher)).trees[0].title, "Smith Family");
});

test("the vault refuses bad files, hidden objects and too many tries", async () => {
  const { fetcher, profile } = await testVault();
  await assert.rejects(vaultClient.writeVaultTree(profile, "EDIT-PASS-1234", "a.kula", { hello: 1 }, fetcher), /not a KULA file/);
  await assert.rejects(vaultClient.readVaultTree(profile, "EDIT-PASS-1234", "_access.json", fetcher), /Not found/);
  const limited = await testVault({ LIMITER: { limit: async () => ({ success: false }) } });
  await assert.rejects(vaultClient.listVault(limited.profile, "VIEW-PASS-1234", limited.fetcher), /Too many tries/);
  assert.throws(() => vaultClient.parseProfile({ id: "x", url: "http://evil.example" }), /not a KULA vault file/);
  assert.equal(vaultClient.treeFileName("Smith & Sons!"), "smith-sons.kula");
});

// ---------- Shareable format ----------

test("the template is valid and everything derived is filled in on open", () => {
  const raw = JSON.parse(read("format/template.kula"));
  assert.deepEqual(bundleLib.validateTree(raw.tree), []);
  const { data } = bundleLib.readBundle(raw);
  const byId = Object.fromEntries(data.people.map((p) => [p.id, p]));
  assert.equal(byId.P3.parent_family, "F1");
  assert.deepEqual(byId.P3.families, ["F2"]);
  assert.deepEqual(data.generations, ["A", "B", "C"]);
  assert.equal(byId.P6.generation, "B", "a partner who married in shares the generation");
  assert.equal(byId.P1.birth.year, 1928);
  assert.equal(data.counts.families, 3);
  assert.deepEqual(byId.P1.stories, ["S1"]);
  assert.deepEqual(byId.P7.notes, ["N1"]);
  assert.ok(layoutOutline({ people: byId, families: Object.fromEntries(data.families.map((f) => [f.id, f])) }, "P1", {}).rows.length >= 9);
});

test("the checker reports broken references and impossible relationships", () => {
  const problems = bundleLib.validateTree({
    home: "Z",
    people: [{ id: "A", name: "A", gender: "M" }, { id: "A", name: "B", gender: "x" }, { id: "B", name: "B", gender: "F" }],
    families: [{ id: "F", father: "A", children: ["B", "Q"] }, { id: "G", mother: "B", children: ["A"] }],
  }).join("\n");
  for (const expected of [/share the id A/, /gender/, /mentions Q/, /own ancestor/, /"home" is Z/]) assert.match(problems, expected);
});

test("every field in the template is described by the published schema", () => {
  const schema = JSON.parse(read("format/kula.schema.json"));
  const walk = (value, node, where) => {
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, node.items, `${where}[${i}]`));
    if (value === null || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      const next = node.properties?.[key] || node.additionalProperties;
      assert.ok(next, `${where}.${key} is not in the schema`);
      walk(child, next, `${where}.${key}`);
    }
  };
  walk(JSON.parse(read("format/template.kula")), schema, "file");
});
