// Relationship labels between two people in the tree. Pure functions.

function ancestorDistances(idx, startId) {
  const dist = new Map([[startId, 0]]);
  let frontier = [startId];
  let depth = 0;
  while (frontier.length && depth < 40) {
    depth += 1;
    const next = [];
    for (const id of frontier) {
      const person = idx.people[id];
      const fam = person && person.parent_family ? idx.families[person.parent_family] : null;
      if (!fam) continue;
      for (const parent of [fam.father, fam.mother]) {
        if (parent && !dist.has(parent)) {
          dist.set(parent, depth);
          next.push(parent);
        }
      }
    }
    frontier = next;
  }
  return dist;
}

function greats(n) {
  return "great-".repeat(Math.max(0, n));
}

function ordinal(n) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
  return `${n}${suffix}`;
}

function pick(gender, male, female, neutral) {
  if (gender === "M") return male;
  if (gender === "F") return female;
  return neutral;
}

// Descendants of a first cousin: child = niece/nephew, grandchild =
// grand-niece/nephew, and each further generation adds another "great-".
function cousinDescendant(down, gender) {
  const stem = down === 3 ? "" : greats(down - 4) + "grand-";
  return stem + pick(gender, "nephew", "niece", "nephew or niece");
}

function describeRelation(up, down, gender) {
  if (up === 0 && down === 0) return "self";
  if (down === 0) {
    // The other person is `up` generations above the start person.
    if (up === 1) return pick(gender, "father", "mother", "parent");
    if (up === 2) return pick(gender, "grandfather", "grandmother", "grandparent");
    return greats(up - 2) + pick(gender, "grandfather", "grandmother", "grandparent");
  }
  if (up === 0) {
    // The other person is `down` generations below the start person.
    if (down === 1) return pick(gender, "son", "daughter", "child");
    return greats(down - 2) + pick(gender, "grandson", "granddaughter", "grandchild");
  }
  return null;
}

export function relationship(idx, meId, otherId) {
  if (!meId || !otherId || !idx.people[meId] || !idx.people[otherId]) return null;
  const gender = idx.people[otherId].gender;
  if (meId === otherId) return { label: "you", kind: "self" };

  const me = idx.people[meId];
  const spouse = (me.families || []).some((fid) => {
    const f = idx.families[fid];
    return f && (f.father === otherId || f.mother === otherId);
  });
  if (spouse) {
    return { label: pick(gender, "husband", "wife", "spouse"), kind: "spouse" };
  }

  const meUp = ancestorDistances(idx, meId);
  const otherUp = ancestorDistances(idx, otherId);

  if (meUp.has(otherId)) {
    return { label: describeRelation(meUp.get(otherId), 0, gender), kind: "ancestor" };
  }
  if (otherUp.has(meId)) {
    return { label: describeRelation(0, otherUp.get(meId), gender), kind: "descendant" };
  }

  let best = null;
  for (const [common, da] of meUp) {
    if (!otherUp.has(common)) continue;
    const db = otherUp.get(common);
    const score = da + db;
    if (!best || score < best.score) best = { da, db, score };
  }
  if (!best) return null;

  const { da, db } = best;
  if (da === 1 && db === 1) {
    return { label: pick(gender, "brother", "sister", "sibling"), kind: "sibling" };
  }
  if (db === 1) {
    return { label: greats(da - 2) + pick(gender, "uncle", "aunt", "aunt or uncle"), kind: "aunt-uncle" };
  }
  if (da === 1) {
    return { label: greats(db - 2) + pick(gender, "nephew", "niece", "nephew or niece"), kind: "nephew-niece" };
  }
  // This family uses everyday kin terms rather than the formal "removed"
  // wording for cousins' children and parents' cousins. A cousin's child is
  // a niece/nephew; a grandchild of a cousin is a grand-niece/nephew. In the
  // other direction, a parent's cousin is an aunt/uncle.
  if (da === 2 && db >= 3) {
    return { label: cousinDescendant(db, gender), kind: "nephew-niece" };
  }
  if (db === 2 && da >= 3) {
    return { label: greats(da - 3) + pick(gender, "uncle", "aunt", "aunt or uncle"), kind: "aunt-uncle" };
  }
  const degree = Math.min(da, db) - 1;
  const removed = Math.abs(da - db);
  const removedText = removed ? ` ${removed === 1 ? "once" : removed === 2 ? "twice" : `${removed} times`} removed` : "";
  return { label: `${ordinal(degree)} cousin${removedText}`, kind: "cousin" };
}

/**
 * List the people a person shares a union with.
 *
 * A union that lists one of its own partners as a child (a data-entry slip)
 * is still only a partnership, so the answer never depends on child lists.
 *
 * @param {object} index Tree index with `people` and `families`.
 * @param {string} id Person to look up.
 * @returns {string[]} Ids of partners that exist in the index.
 */
function partnersOf(index, id) {
  const out = [];
  for (const fid of index.people[id]?.families || []) {
    const fam = index.families[fid];
    if (!fam) continue;
    for (const other of [fam.father, fam.mother]) {
      if (other && other !== id && index.people[other] && !out.includes(other)) out.push(other);
    }
  }
  return out;
}

/**
 * A person's descendant branch: the person, their partners, everyone who
 * descends from them and those descendants' partners.
 *
 * The walk visits each person once and never follows a union that lists its
 * own partner as a child, so contradictory or looping data cannot trap it.
 *
 * @param {object} index Tree index with `people` and `families`.
 * @param {string} personId Person the branch starts from.
 * @returns {Set<string>} Ids in the branch; empty for an unknown person.
 */
export function descendantBranch(index, personId) {
  const people = index?.people || {};
  const families = index?.families || {};
  const branch = new Set();
  if (!people[personId]) return branch;

  const add = (id) => {
    branch.add(id);
    for (const partner of partnersOf(index, id)) branch.add(partner);
  };
  add(personId);

  // `expanded` marks people whose unions have been walked. A partner joins the
  // branch without being expanded from this branch.
  const expanded = new Set([personId]);
  let frontier = [personId];
  while (frontier.length) {
    const next = [];
    for (const id of frontier) {
      for (const fid of people[id]?.families || []) {
        const fam = families[fid];
        if (!fam) continue;
        for (const child of fam.children || []) {
          if (!people[child] || expanded.has(child)) continue;
          if (child === fam.father || child === fam.mother) continue;
          expanded.add(child);
          add(child);
          next.push(child);
        }
      }
    }
    frontier = next;
  }
  return branch;
}

/**
 * Everyone in a person's direct line: their descendant branch plus every
 * ancestor, with those ancestors' partners. This is the set a view keeps at
 * full strength while the person is in focus.
 *
 * @param {object} index Tree index with `people` and `families`.
 * @param {string} personId Person the line runs through.
 * @returns {Set<string>} Ids in the line; empty for an unknown person.
 */
export function familyLine(index, personId) {
  const people = index?.people || {};
  const families = index?.families || {};
  const keep = descendantBranch(index, personId);
  if (!keep.size) return keep;

  const seen = new Set([personId]);
  let frontier = [personId];
  while (frontier.length) {
    const next = [];
    for (const id of frontier) {
      const fam = families[people[id]?.parent_family];
      if (!fam) continue;
      for (const parent of [fam.father, fam.mother]) {
        if (!parent || !people[parent] || seen.has(parent)) continue;
        seen.add(parent);
        keep.add(parent);
        for (const partner of partnersOf(index, parent)) keep.add(partner);
        next.push(parent);
      }
    }
    frontier = next;
  }
  return keep;
}

export function sentenceFor(relation, otherName, meName) {
  if (!relation) return null;
  if (relation.kind === "self") return null;
  if (relation.kind === "spouse") return `${otherName} is ${meName ? `${meName}'s` : "a"} ${relation.label}`;
  if (relation.label.endsWith("cousin") || relation.label.includes("cousin ")) {
    return `${otherName} is a ${relation.label} of ${meName || "you"}`;
  }
  return `${otherName} is ${meName ? `${meName}'s` : "your"} ${relation.label}`;
}
