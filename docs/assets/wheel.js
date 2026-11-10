// Radial "wheel" layout for the family tree.
//
// This module is pure: it touches no DOM and can be tested outside the browser.
// It builds a descendant hierarchy from a focus person, computes a sunburst
// partition (filled arc segments), and returns SVG-ready geometry.

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function displayName(p) {
  return p?.name?.display || "Unnamed";
}

function givenSurname(p) {
  const given = String(p?.name?.given || "").trim();
  const surname = String(p?.name?.surname || "").trim();
  if (given || surname) return { given, surname };
  const parts = displayName(p).split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { given: parts.join(" "), surname: "" };
  const last = parts.pop();
  return { given: parts.join(" "), surname: last };
}

function yearsText(p) {
  if (!p || p.hidden) return "";
  const b = p.birth?.year;
  const d = p.death?.year;
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return "";
}

function genderInfo(p) {
  if (!p) return { cls: "other", icon: "·", label: "Gender not recorded" };
  if (p.gender === "M") return { cls: "male", icon: "♂", label: "Male" };
  if (p.gender === "F") return { cls: "female", icon: "♀", label: "Female" };
  return { cls: "other", icon: "·", label: "Gender not recorded" };
}

function partnerOf(fam, id) {
  if (!fam) return null;
  if (fam.father === id) return fam.mother || null;
  if (fam.mother === id) return fam.father || null;
  return null;
}

function vedicMarks(person) {
  const vedic = person?.vedic && typeof person.vedic === "object" ? person.vedic : {};
  const hasRoots = ["gotra", "veda", "shakha", "sutra", "nakshatra", "kula_devatha",
    "sampradaya", "acharya_thirumaligai", "purvikam", "parvata"]
    .some((k) => String(vedic[k] || "").trim());
  return { hasRoots, hasChart: Boolean(vedic.chart), gotra: String(vedic.gotra || "").trim() };
}

function marksHTML(person) {
  const marks = vedicMarks(person);
  if (!marks.hasRoots && !marks.hasChart) return "";
  const om = marks.hasRoots
    ? `<tspan class="wheel-vedic" dx="0.2em">ॐ</tspan>`
    : "";
  const chart = marks.hasChart
    ? `<tspan class="wheel-chart" dx="0.2em">☉</tspan>`
    : "";
  return om + chart;
}

// Build the radial tree. People become sunburst arcs; unions are internal nodes
// that determine angular grouping. We do not recurse into partners' other
// unions, keeping the wheel rooted on the focus branch.
//
// Visual rings (people only):
//   focus person        -> ring 0
//   focus's partners    -> ring 1
//   focus's children    -> ring 2
//   grandchildren's partners -> ring 3
//   grandchildren       -> ring 4
function buildTree(index, focusId, maxGen) {
  const people = index.people;
  const families = index.families;
  const seen = new Set();
  let maxDepth = 0;

  function makePersonNode(id, parentUnion, generation, isPartner) {
    const p = people[id];
    if (!p) return null;
    return {
      id,
      type: "person",
      person: p,
      parentUnion,
      generation,
      isPartner: Boolean(isPartner),
      children: [],
    };
  }

  function makeUnionNode(fam, parentPerson) {
    return {
      id: fam.id,
      type: "union",
      family: fam,
      parentPerson,
      generation: parentPerson.generation,
      children: [],
    };
  }

  function visitPerson(pNode, depth) {
    maxDepth = Math.max(maxDepth, depth);

    const person = pNode.person;
    for (const fid of person.families || []) {
      const fam = families[fid];
      if (!fam) continue;
      const uNode = makeUnionNode(fam, pNode);
      pNode.children.push(uNode);
      visitUnion(uNode, depth + 1);
    }

    // Stop recursing into children once we hit the generation limit, but
    // partners on the limit generation are still rendered above.
    if (pNode.generation >= maxGen) return;
  }

  function visitUnion(uNode, depth) {
    maxDepth = Math.max(maxDepth, depth);
    const fam = uNode.family;
    const parent = uNode.parentPerson;
    const parentId = parent?.id;
    const partnerId = partnerOf(fam, parentId);

    if (partnerId && people[partnerId] && !seen.has(partnerId)) {
      const partnerNode = makePersonNode(partnerId, uNode, uNode.generation, true);
      if (partnerNode) {
        seen.add(partnerId);
        uNode.children.push(partnerNode);
      }
    }

    // Do not add children that would exceed the generation limit.
    if (uNode.generation >= maxGen) return;

    const kidIds = (fam.children || [])
      .filter((cid) => people[cid] && cid !== parentId && !seen.has(cid))
      .sort((a, b) => (people[a]?.birth?.year ?? 9999) - (people[b]?.birth?.year ?? 9999)
        || displayName(people[a]).localeCompare(displayName(people[b]))
        || String(a).localeCompare(String(b)));

    for (const cid of kidIds) {
      // A sibling may have already added this person as a partner while we were
      // iterating, so guard against duplicates before creating the node.
      if (seen.has(cid)) continue;
      const cNode = makePersonNode(cid, uNode, uNode.generation + 1, false);
      if (cNode) {
        seen.add(cid);
        uNode.children.push(cNode);
        visitPerson(cNode, depth + 1);
      }
    }
  }

  const root = makePersonNode(focusId, null, 0, false);
  if (!root) return null;
  seen.add(focusId);
  visitPerson(root, 0);
  return { root, maxDepth };
}

// Number of visible people in the subtree rooted at node (including node).
function subtreeSize(node) {
  if (node._size != null) return node._size;
  let size = node.type === "person" ? 1 : 0;
  for (const c of node.children) size += subtreeSize(c);
  node._size = size;
  return size;
}

function polar(radius, angle) {
  // angle 0 = top (12 o'clock), increasing clockwise.
  return {
    x: radius * Math.sin(angle),
    y: -radius * Math.cos(angle),
  };
}

function normalizeAngle(a) {
  while (a < 0) a += Math.PI * 2;
  while (a >= Math.PI * 2) a -= Math.PI * 2;
  return a;
}

function midAngle(a0, a1) {
  // Handle wrap-around across 0/2π.
  if (a1 < a0) a1 += Math.PI * 2;
  let m = (a0 + a1) / 2;
  return normalizeAngle(m);
}

function span(a0, a1) {
  if (a1 < a0) a1 += Math.PI * 2;
  return a1 - a0;
}

// Wrap words into lines of at most maxChars, stopping at maxLines.
function wrapWords(words, maxChars, maxLines) {
  const lines = [];
  let line = "";
  for (const word of words) {
    const safe = word.length > maxChars ? word.slice(0, maxChars - 1) + "…" : word;
    if (!line) {
      line = safe;
    } else if (line.length + 1 + safe.length <= maxChars) {
      line += " " + safe;
    } else {
      lines.push(line);
      if (lines.length >= maxLines) return lines;
      line = safe;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

// Split a person's name into display lines. The surname always sits on its own
// last line; the given names wrap above it. Very small arcs fall back to
// initials so the label is still readable.
function buildNameLines(p, maxChars, maxLines, tiny) {
  const { given, surname } = givenSurname(p);
  if (tiny || maxLines <= 1) {
    const initials = (given.split(/\s+/).map((w) => w[0]).join("") + (surname ? surname[0] : ""))
      .slice(0, Math.max(1, maxChars));
    return initials ? [initials] : [];
  }
  const lines = given
    ? wrapWords(given.split(/\s+/), maxChars, Math.max(1, maxLines - (surname ? 1 : 0)))
    : [];
  if (surname) {
    lines.push(surname.length > maxChars ? surname.slice(0, maxChars - 1) + "…" : surname);
  }
  return lines.slice(0, maxLines);
}

// Assign angular sectors and radii for a sunburst where partners sit one ring
// outside their spouse and children one ring outside the couple.
//
// For the focus, female partners are placed in the upper half of the wheel
// (toward 12 o'clock) and male partners in the lower half (toward 6 o'clock).
// For descendants, unions are allocated proportionally within the parent's
// sector and the partner sits at the inner edge of that union sector.
function assignSunburst(node, startAngle, endAngle, ringWidth) {
  // Keep a positive angular span. Callers may pass an endAngle that has
  // wrapped past 2π, so preserve that rather than normalising it away.
  if (endAngle < startAngle) endAngle += Math.PI * 2;
  const s = endAngle - startAngle;
  if (s < 0.0001 && node.children?.length) endAngle += Math.PI * 2;
  node.startAngle = startAngle;
  node.endAngle = endAngle;
  node.angle = midAngle(startAngle, endAngle);

  if (node.type === "person") {
    if (node.isPartner) {
      // Partners sit one ring outside the spouse.
      const spouseRing = node.parentUnion?.parentPerson?.ring ?? 0;
      node.ring = spouseRing + 1;
    } else if (node.generation === 0) {
      node.ring = 0;
    } else {
      // A (non-partner) child sits one ring outside the parent's union.
      node.ring = ((node.generation - 1) * 2) + 2;
    }
  } else {
    // Unions are not rendered; they sit between parent and children.
    node.ring = null;
  }

  if (node.ring != null) {
    node.innerRadius = node.ring * ringWidth;
    node.outerRadius = (node.ring + 1) * ringWidth;
    node.radius = (node.innerRadius + node.outerRadius) / 2;
    if (node.generation === 0 && !node.isPartner) {
      node.x = 0;
      node.y = 0;
    } else {
      const mid = polar(node.radius, node.angle);
      node.x = mid.x;
      node.y = mid.y;
    }
  }

  if (!node.children.length) return;

  if (node.type === "person") {
    // node.children are unions. Allocate their angular spans proportionally.
    const unions = node.children.filter((c) => c.type === "union");
    if (!unions.length) return;

    const total = unions.reduce((sum, u) => sum + Math.max(subtreeSize(u), 1), 0);
    const fullSpan = span(startAngle, endAngle);

    if (node.generation === 0 && !node.isPartner) {
      // Focus: order partners by gender around the full circle.
      // Females start near the top and sweep clockwise, then males,
      // so the wheel is balanced while keeping females above males on average.
      const ordered = [...unions].sort((a, b) => {
        const ga = peopleByIdInTree?.[partnerOf(a.family, node.id)]?.gender || "";
        const gb = peopleByIdInTree?.[partnerOf(b.family, node.id)]?.gender || "";
        // F first, then M, then unknown.
        const rank = { F: 0, M: 1, "": 2 };
        return rank[ga] - rank[gb];
      });
      let cursor = normalizeAngle(-Math.PI / 2);
      for (const u of ordered) {
        const s = (Math.max(subtreeSize(u), 1) / total) * Math.PI * 2;
        assignSunburst(u, cursor, cursor + s, ringWidth);
        cursor = normalizeAngle(cursor + s);
      }
    } else {
      let cursor = startAngle;
      for (const u of unions) {
        const s = (Math.max(subtreeSize(u), 1) / total) * fullSpan;
        assignSunburst(u, cursor, cursor + s, ringWidth);
        cursor = normalizeAngle(cursor + s);
      }
    }
  } else {
    // node is a union. Its children are [partner, child1, child2, ...].
    // The partner occupies the full union sector at the inner couple ring.
    // Children divide the sector at the outer child ring.
    const partner = node.children.find((c) => c.type === "person" && c.isPartner);
    const children = node.children.filter((c) => c.type === "person" && !c.isPartner);

    if (partner) {
      assignSunburst(partner, startAngle, endAngle, ringWidth);
    }

    if (children.length) {
      const total = children.reduce((sum, c) => sum + Math.max(subtreeSize(c), 1), 0);
      const fullSpan = span(startAngle, endAngle);
      let cursor = startAngle;
      for (const c of children) {
        const s = (Math.max(subtreeSize(c), 1) / total) * fullSpan;
        assignSunburst(c, cursor, cursor + s, ringWidth);
        cursor = normalizeAngle(cursor + s);
      }
    }
  }
}

// SVG path for an annular sector.
function arcPath(innerRadius, outerRadius, startAngle, endAngle) {
  if (innerRadius < 0) innerRadius = 0;
  const s = span(startAngle, endAngle);
  if (s <= 0) return "";
  // Normalize so the arc always goes forward from start to end.
  if (endAngle < startAngle) endAngle += Math.PI * 2;
  const p2 = polar(outerRadius, endAngle);
  const p3 = polar(outerRadius, startAngle);
  const largeArc = s > Math.PI ? 1 : 0;
  if (innerRadius === 0) {
    // Pie-sector: start at centre, trace outer arc, close.
    return `M 0 0 L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} ` +
      `A ${outerRadius.toFixed(2)} ${outerRadius.toFixed(2)} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
  }
  const p0 = polar(innerRadius, startAngle);
  const p1 = polar(innerRadius, endAngle);
  return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} ` +
    `A ${innerRadius.toFixed(2)} ${innerRadius.toFixed(2)} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} ` +
    `L ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} ` +
    `A ${outerRadius.toFixed(2)} ${outerRadius.toFixed(2)} 0 ${largeArc} 0 ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} Z`;
}

// Default wheel palette. Each generation supplies a child (outer) colour and a
// partner (inner/deeper) colour. Colours may be hex, hsl() or any CSS colour.
const DEFAULT_WHEEL_COLORS = {
  light: [
    { child: "#FFF3E0", partner: "#FFD54F" }, // gen 0 — warm amber
    { child: "#E3F2FD", partner: "#BBDEFB" }, // gen 1 — powder blue
    { child: "#E8F5E9", partner: "#C8E6C9" }, // gen 2 — mint green
    { child: "#FCE4EC", partner: "#F8BBD0" }, // gen 3 — blush
    { child: "#F3E5F5", partner: "#E1BEE7" }, // gen 4 — lavender
    { child: "#E0F7FA", partner: "#B2EBF2" }, // gen 5 — ice blue
  ],
  dark: [
    { child: "#5D4037", partner: "#8D6E63" }, // gen 0 — warm brown
    { child: "#1A237E", partner: "#3949AB" }, // gen 1 — deep indigo
    { child: "#1B5E20", partner: "#43A047" }, // gen 2 — forest
    { child: "#880E4F", partner: "#C2185B" }, // gen 3 — berry
    { child: "#4A148C", partner: "#7B1FA2" }, // gen 4 — deep purple
    { child: "#006064", partner: "#0097A7" }, // gen 5 — teal
  ],
};

function wheelPalette(colorsOption, mode) {
  if (!colorsOption) return DEFAULT_WHEEL_COLORS[mode];
  if (Array.isArray(colorsOption)) return colorsOption;
  return colorsOption[mode] || colorsOption.light || DEFAULT_WHEEL_COLORS[mode];
}

function colorFor(generation, isPartner, palette) {
  const entry = palette[generation % palette.length] || palette[0];
  if (typeof entry === "string") return entry;
  return isPartner ? (entry.partner || entry.child) : entry.child;
}

function focusColor(palette) {
  return colorFor(0, true, palette);
}

// Trace a Vedic lineage spine from the focus back through fathers or mothers.
function lineagePath(index, focusId, mode) {
  const people = index.people;
  const families = index.families;
  const path = [];
  let id = focusId;
  const seen = new Set();
  while (id && people[id] && !seen.has(id)) {
    seen.add(id);
    path.push(id);
    const fam = families[people[id]?.parent_family];
    id = mode === "maternal" ? fam?.mother : fam?.father;
  }
  return path;
}

function rootLabel(mode) {
  if (mode === "maternal") return "Matriarch";
  if (mode === "paternal") return "Patriarch";
  return "Ancestor";
}

let peopleByIdInTree = null;

function flattenPeople(node, out = []) {
  if (node.type === "person") out.push(node);
  for (const c of node.children) flattenPeople(c, out);
  return out;
}

export function layoutWheel(index, focusId, options = {}) {
  if (!index?.people?.[focusId]) return null;

  const maxGen = options.maxGenerations ?? 5;
  const ringWidth = options.ringWidth ?? 70;
  const mode = options.mode === "dark" ? "dark" : "light";
  const lineageMode = ["paternal", "maternal", "both"].includes(options.lineage) ? options.lineage : null;

  // Parent of the focus, useful for backing out of a child node.
  const parentFamily = index.families[index.people[focusId]?.parent_family];
  const parentId = parentFamily
    ? (parentFamily.father === focusId ? parentFamily.mother : parentFamily.father)
    : null;

  const built = buildTree(index, focusId, maxGen);
  if (!built) return null;
  const { root } = built;

  peopleByIdInTree = index.people;
  subtreeSize(root);
  assignSunburst(root, 0, Math.PI * 2, ringWidth);

  const palette = wheelPalette(options.colors, mode);

  // Assign colours by generation and role using the configured palette.
  function resolveColor(node) {
    if (node.type === "person") {
      if (node.generation === 0 && !node.isPartner) {
        node.branchColor = focusColor(palette);
      } else {
        node.branchColor = colorFor(node.generation, node.isPartner, palette);
      }
    }
    for (const c of node.children) resolveColor(c);
  }
  resolveColor(root);

  const visible = flattenPeople(root);

  // Build generation ring labels. Each label shows the generation letter and,
  // if at least one person in that generation is deceased, the birth-year
  // range from the oldest to the youngest person.
  const genLabels = [];
  const peopleByGenLetter = new Map();
  for (const n of visible) {
    const letter = n.person?.generation;
    if (!letter) continue;
    if (!peopleByGenLetter.has(letter)) peopleByGenLetter.set(letter, []);
    peopleByGenLetter.get(letter).push(n.person);
  }
  for (const [letter, people] of peopleByGenLetter) {
    const years = people
      .map((p) => p.birth?.year)
      .filter((y) => y != null && !Number.isNaN(Number(y)))
      .map(Number);
    const hasDeceased = people.some((p) => p.death?.year);
    const minYear = years.length ? Math.min(...years) : null;
    const maxYear = years.length ? Math.max(...years) : null;
    const nodesInGen = visible.filter((n) => n.person?.generation === letter);
    const genIndex = nodesInGen[0]?.generation ?? 0;
    const color = colorFor(genIndex, false, palette);
    let text = `GEN ${letter}`;
    if (hasDeceased && minYear != null && maxYear != null) {
      text += ` · ${minYear}–${maxYear}`;
    }
    genLabels.push({ letter, text, color });
  }
  genLabels.sort((a, b) => a.radius - b.radius);

  // Build Vedic lineage spines inward from the focus.
  const LINEAGE_CONFIG = {
    paternal: { angle: -0.2, color: mode === "dark" ? "hsl(40 78% 58%)" : "hsl(40 90% 45%)", label: "Patriarch" },
    maternal: { angle: 0.2, color: mode === "dark" ? "hsl(330 65% 62%)" : "hsl(330 80% 50%)", label: "Matriarch" },
  };

  const activeLineages = lineageMode === "both"
    ? ["paternal", "maternal"]
    : (lineageMode ? [lineageMode] : []);

  const lineageNodes = [];
  const lineageLinks = [];
  for (const modeKey of activeLineages) {
    const cfg = LINEAGE_CONFIG[modeKey];
    const path = lineagePath(index, focusId, modeKey);
    if (path.length <= 1) continue;

    const nodes = [];
    path.forEach((id, idx) => {
      if (idx === 0) return;
      const person = index.people[id];
      const node = {
        id,
        type: "person",
        person,
        generation: -idx,
        lineage: modeKey,
        isLineageRoot: idx === path.length - 1,
      };
      const radius = idx * ringWidth * 0.72;
      const pos = polar(radius, cfg.angle);
      node.x = pos.x;
      node.y = pos.y;
      node.radius = radius;
      node.angle = cfg.angle;
      node.branchColor = cfg.color;
      nodes.push(node);
    });

    if (nodes.length) {
      lineageNodes.push(...nodes);
      let prev = { x: 0, y: 0 };
      for (const node of nodes) {
        lineageLinks.push({
          from: prev, to: node, x1: prev.x, y1: prev.y, x2: node.x, y2: node.y, kind: `lineage-${modeKey}`,
        });
        prev = node;
      }
    }
  }

  // Add a semi-transparent "parent generation" ring outside the descendants
  // so a visitor can click upward through the tree.
  const parentNodes = [];
  const focusPerson = index.people[focusId];
  const focusParentFamily = focusPerson?.parent_family ? index.families[focusPerson.parent_family] : null;
  if (focusParentFamily) {
    const parentIds = [focusParentFamily.father, focusParentFamily.mother].filter(Boolean);
    const maxDescendantRing = visible.reduce((m, n) => Math.max(m, n.ring ?? -1), -1);
    const parentRing = Math.max(0, maxDescendantRing) + 1;
    const slice = (Math.PI * 2) / Math.max(1, parentIds.length);
    let cursor = normalizeAngle(-Math.PI / 2);
    for (const pid of parentIds) {
      const person = index.people[pid];
      if (!person) continue;
      const node = {
        id: pid,
        type: "person",
        person,
        generation: -1,
        isPartner: false,
        isParent: true,
        children: [],
        ring: parentRing,
        innerRadius: parentRing * ringWidth,
        outerRadius: (parentRing + 1) * ringWidth,
      };
      node.radius = (node.innerRadius + node.outerRadius) / 2;
      node.startAngle = cursor;
      node.endAngle = cursor + slice;
      node.angle = midAngle(cursor, cursor + slice);
      const pos = polar(node.radius, node.angle);
      node.x = pos.x;
      node.y = pos.y;
      node.branchColor = mode === "dark" ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.10)";
      parentNodes.push(node);
      cursor = normalizeAngle(cursor + slice);
    }
  }

  const allNodes = [...visible, ...lineageNodes, ...parentNodes];
  const maxR = allNodes.reduce((m, n) => Math.max(m, n.outerRadius || n.radius + ringWidth || 0), 0);
  const boundsR = Math.max(maxR, lineageNodes.reduce((m, n) => Math.max(m, n.radius + ringWidth), 0));

  return {
    focusId,
    parentId,
    root,
    nodes: [...visible, ...parentNodes],
    parentNodes,
    lineageNodes,
    allNodes,
    lineageLinks,
    lineageMode,
    genLabels,
    ringWidth,
    maxGeneration: visible.reduce((m, n) => Math.max(m, n.generation), 0),
    centerX: 0,
    centerY: 0,
    width: boundsR * 2,
    height: boundsR * 2,
  };
}

function wheelArcHTML(node, index) {
  if (node.type !== "person" || node.ring == null) return "";
  const p = node.person;
  const g = genderInfo(p);
  const years = yearsText(p);
  const marks = marksHTML(p);
  const isFocus = node.generation === 0 && !node.isPartner;
  const cls = ["wheel-arc"];
  if (isFocus) cls.push("is-focus");
  if (node.isParent) cls.push("is-parent");
  if (p.hidden) cls.push("is-living");

  const name = displayName(p);
  const pathId = `wheel-arc-path-${index}`;

  let shape;
  if (isFocus) {
    // The focus is a full central circle, not an annular sector.
    const r = node.outerRadius;
    shape = `<circle cx="0" cy="0" r="${r.toFixed(2)}" fill="${node.branchColor}" stroke="none"/>`;
  } else {
    shape = `<path id="${pathId}" d="${arcPath(node.innerRadius, node.outerRadius, node.startAngle, node.endAngle)}" fill="${node.branchColor}" stroke="none"/>`;
  }

  // Wrapped name label centred on the arc. Very small arcs fall back to
  // initials; hover and the side panel reveal the full name.
  const arcSpan = span(node.startAngle, node.endAngle);
  const radialDepth = node.outerRadius - node.innerRadius;
  const availableWidth = arcSpan * node.radius;
  const tinyText = availableWidth < 42;
  const smallText = !tinyText && availableWidth < 85;
  const charWidth = tinyText ? 5 : (smallText ? 6 : 7);
  const lineHeight = tinyText ? 8 : (smallText ? 9 : 11);
  const maxCharsPerLine = Math.max(2, Math.floor(availableWidth / charWidth));
  const maxLines = Math.max(1, Math.floor((radialDepth - 6) / lineHeight));
  const showText = radialDepth >= 18 && availableWidth > 18;

  const lines = buildNameLines(p, maxCharsPerLine, maxLines, tinyText);

  const startY = -((lines.length - 1) * lineHeight) / 2;
  const tspans = lines
    .map((l, i) => `<tspan x="${node.x.toFixed(2)}" dy="${i === 0 ? startY.toFixed(2) : lineHeight}">${esc(l)}</tspan>`)
    .join("");
  const title = `<title>${esc(name)}${marks ? " · " + marks.replace(/<[^>]+>/g, "") : ""}</title>`;
  const text = showText && lines.length
    ? `<text class="wheel-arc-text ${g.cls}${smallText ? " is-small" : ""}${tinyText ? " is-tiny" : ""}" x="${node.x.toFixed(2)}" y="${node.y.toFixed(2)}" text-anchor="middle" dominant-baseline="middle" aria-hidden="true">${tspans}${marks}</text>`
    : "";

  return `<g class="${cls.join(" ")}" data-card="${esc(p.id)}" aria-label="${esc(name)}">
    ${title}
    ${shape}
    ${text}
  </g>`;
}

function lineageNodeHTML(node, index) {
  if (node.type !== "person" || !node.lineage) return "";
  const p = node.person;
  const isLineageRoot = Boolean(node.isLineageRoot);
  const r = 16;
  const d = arcPath(node.radius - r, node.radius + r, node.angle - 0.18, node.angle + 0.18);
  const cls = ["wheel-arc", "is-lineage", `is-lineage-${node.lineage}`];
  if (isLineageRoot) cls.push("is-lineage-root");
  const label = [displayName(p), isLineageRoot ? rootLabel(node.lineage) : ""].filter(Boolean).join(" · ");
  return `<g class="${cls.join(" ")}" data-card="${esc(p.id)}" aria-label="${esc(label)}">
    <path d="${d}" fill="${node.branchColor}" stroke="none"/>
    <text class="wheel-arc-text" x="${node.x.toFixed(2)}" y="${node.y.toFixed(2)}" text-anchor="middle" dominant-baseline="middle">${esc(label)}</text>
  </g>`;
}

function wheelLinksSVG(layout) {
  const paths = [];
  if (layout.lineageLinks.length) {
    const kinds = ["lineage-paternal", "lineage-maternal"];
    for (const kind of kinds) {
      const group = layout.lineageLinks.filter((l) => l.kind === kind);
      if (!group.length) continue;
      let d = "";
      for (const l of group) {
        d += `M ${l.x1.toFixed(2)} ${l.y1.toFixed(2)} L ${l.x2.toFixed(2)} ${l.y2.toFixed(2)} `;
      }
      paths.push(`<path class="${kind}" d="${d}"/>`);
    }
  }
  if (!paths.length) return "";
  return `<g class="wheel-links">${paths.join("")}</g>`;
}

export function wheelLegendHTML(layout) {
  if (!layout?.genLabels?.length) return "";
  const rows = layout.genLabels
    .map((g) => `
      <div class="wheel-legend-row">
        <span class="wheel-legend-swatch" style="background:${esc(g.color)}" aria-hidden="true"></span>
        <span class="wheel-legend-label">${esc(g.text.toUpperCase())}</span>
      </div>`)
    .join("");
  return `<div class="wheel-legend">
    <div class="wheel-legend-title">GENERATIONS</div>
    ${rows}
  </div>`;
}

export function wheelHTML(layout) {
  if (!layout) return "";
  const arcs = layout.nodes.map((n, i) => wheelArcHTML(n, i)).join("");
  const lineage = layout.lineageNodes.map((n, i) => lineageNodeHTML(n, i + layout.nodes.length)).join("");
  const links = wheelLinksSVG(layout);
  return `<svg class="wheel-sunburst" width="${layout.width}" height="${layout.height}" viewBox="${-layout.width / 2} ${-layout.height / 2} ${layout.width} ${layout.height}" aria-label="Family wheel">
    ${links}
    <g class="wheel-arcs">${arcs}</g>
    <g class="wheel-lineage">${lineage}</g>
  </svg>`;
}
