// Radial "wheel" layout for the family tree.
//
// This module is pure: it touches no DOM and can be tested outside the browser.
// It builds a descendant hierarchy from a focus person, allocates angular
// sectors like a sunburst, and returns node positions plus curved links.
// Rendering uses the site's existing pill HTML / CSS from list.js.

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function displayName(p) {
  return p?.name?.display || "Unnamed";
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
    ? `<span class="outline-mark vedic" title="Vedic roots${marks.gotra ? `: ${esc(marks.gotra)}` : ""}" aria-hidden="true">ॐ</span>`
    : "";
  const chart = marks.hasChart
    ? `<span class="outline-mark jatakam" title="Jatakam available" aria-hidden="true">☉</span>`
    : "";
  return om + chart;
}

// Build the radial tree. People are visible pills; unions are internal nodes
// that determine branch colour and angular grouping.
//
// Visual rings are based on union-depth from the focus:
//   focus person        -> ring 0
//   focus's unions      -> ring 1 (hidden connectors)
//   partners + children -> ring 2
//   their unions        -> ring 3
//   their partners/kids -> ring 4
function buildTree(index, focusId, maxGen) {
  const people = index.people;
  const families = index.families;
  const seen = new Set();
  let maxDepth = 0;

  function makePersonNode(id, parentUnion, generation, unionDepth, isPartner) {
    const p = people[id];
    if (!p) return null;
    return {
      id,
      type: "person",
      person: p,
      parentUnion,
      generation,
      unionDepth,
      isPartner: Boolean(isPartner),
      children: [],
    };
  }

  function makeUnionNode(fam, parentPerson, unionDepth) {
    return {
      id: fam.id,
      type: "union",
      family: fam,
      parentPerson,
      unionDepth,
      generation: parentPerson.generation,
      children: [],
    };
  }

  function visitPerson(pNode, depth) {
    // The person was already added to `seen` when it was created; do not bail
    // out here or the root/child would be skipped before its unions are built.
    maxDepth = Math.max(maxDepth, depth);
    if (pNode.generation >= maxGen) return;

    const person = pNode.person;
    for (const fid of person.families || []) {
      const fam = families[fid];
      if (!fam) continue;
      const uNode = makeUnionNode(fam, pNode, pNode.unionDepth + 1);
      pNode.children.push(uNode);
      visitUnion(uNode, depth + 1);
    }
  }

  function visitUnion(uNode, depth) {
    maxDepth = Math.max(maxDepth, depth);
    const fam = uNode.family;
    const parent = uNode.parentPerson;
    const parentId = parent?.id;
    const partnerId = partnerOf(fam, parentId);

    // Partner first, then children, so the union reads naturally clockwise.
    if (partnerId && people[partnerId] && !seen.has(partnerId)) {
      const partnerNode = makePersonNode(partnerId, uNode, uNode.generation, uNode.unionDepth, true);
      if (partnerNode) {
        seen.add(partnerId);
        uNode.children.push(partnerNode);
        // Partners are rendered but we do not recurse into their other unions,
        // keeping the wheel rooted on the focus branch.
      }
    }

    const kidIds = (fam.children || [])
      .filter((cid) => people[cid] && cid !== parentId && !seen.has(cid))
      .sort((a, b) => (people[a]?.birth?.year ?? 9999) - (people[b]?.birth?.year ?? 9999)
        || displayName(people[a]).localeCompare(displayName(people[b]))
        || String(a).localeCompare(String(b)));

    for (const cid of kidIds) {
      const cNode = makePersonNode(cid, uNode, uNode.generation + 1, uNode.unionDepth, false);
      if (cNode) {
        seen.add(cid);
        uNode.children.push(cNode);
        visitPerson(cNode, depth + 1);
      }
    }
  }

  const root = makePersonNode(focusId, null, 0, 0, false);
  if (!root) return null;
  seen.add(focusId);
  visitPerson(root, 0);
  return { root, maxDepth };
}

function subtreeSize(node) {
  if (node._size != null) return node._size;
  let size = node.type === "person" ? 1 : 0;
  for (const c of node.children) size += subtreeSize(c);
  node._size = size;
  return size;
}

function assignAngles(node, startAngle, endAngle, ringStep) {
  node.startAngle = startAngle;
  node.endAngle = endAngle;
  node.angle = (startAngle + endAngle) / 2;

  // Focus (ring 0) -> unions (ring 1) -> people (ring 2) -> unions (ring 3) ...
  const ring = node.type === "person" ? node.unionDepth * 2 : node.unionDepth * 2 - 1;
  node.radius = ring * (ringStep / 2);

  if (!node.children.length) return;

  const total = node.children.reduce((sum, c) => sum + Math.max(subtreeSize(c), 1), 0);
  let cursor = startAngle;
  const span = endAngle - startAngle;

  for (const child of node.children) {
    const childSpan = (Math.max(subtreeSize(child), 1) / total) * span;
    assignAngles(child, cursor, cursor + childSpan, ringStep);
    cursor += childSpan;
  }
}

function polarToCartesian(radius, angle) {
  return {
    x: radius * Math.cos(angle - Math.PI / 2),
    y: radius * Math.sin(angle - Math.PI / 2),
  };
}

// Material Design-ish palette. Each top-level union branch gets a distinct
// hue ordered from warm centre outward toward cool teals/blues. Deeper
// generations lighten so the wheel reads from saturated inside to lighter
// outside. Colours are emitted as CSS hsl() strings so dark-mode media queries
// can recede them consistently.
const BRANCH_HUES = [45, 85, 125, 165, 195, 230, 265, 300, 25, 105, 145, 185];

function branchColor(branchIndex, generation, mode = "light") {
  const hue = BRANCH_HUES[branchIndex % BRANCH_HUES.length];
  const baseSat = mode === "dark" ? 52 : 58;
  const baseLight = mode === "dark" ? 40 : 54;
  const genDelta = generation * 5;
  const sat = Math.max(32, baseSat - genDelta * 0.35);
  const light = Math.min(mode === "dark" ? 58 : 72, baseLight + genDelta);
  return `hsl(${hue} ${sat.toFixed(1)}% ${light.toFixed(1)}%)`;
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

function flattenVisible(node, out = []) {
  if (node.type === "person") out.push(node);
  for (const c of node.children) flattenVisible(c, out);
  return out;
}

export function layoutWheel(index, focusId, options = {}) {
  if (!index?.people?.[focusId]) return null;

  const maxGen = options.maxGenerations ?? 5;
  const ringStep = options.ringStep ?? 160;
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
  subtreeSize(root);
  assignAngles(root, 0, Math.PI * 2, ringStep);

  // Assign branch colours. Top-level unions under the focus get distinct hues.
  const branchMap = new Map();
  let branchCounter = 0;
  root.children.forEach((union) => {
    branchMap.set(union.id, branchCounter++);
  });

  function resolveBranch(node) {
    if (node.type === "union") {
      const parentBranch = node.parentUnion ? node.parentUnion.branch : branchMap.get(node.id);
      node.branch = parentBranch ?? branchMap.get(node.id) ?? 0;
    } else {
      // Person inherits branch from the union it belongs to.
      node.branch = node.parentUnion ? node.parentUnion.branch : 0;
    }
    node.branchColor = branchColor(node.branch, node.generation, mode);
    for (const c of node.children) resolveBranch(c);
  }
  resolveBranch(root);

  const visible = flattenVisible(root);
  const nodeById = new Map(visible.map((n) => [n.id, n]));

  // Build Vedic lineage spines. Paternal and maternal can be shown separately
  // or together; each gets its own inward angle and colour so they do not
  // overlap.
  const LINEAGE_CONFIG = {
    paternal: { angle: 0, color: mode === "dark" ? "hsl(40 78% 58%)" : "hsl(40 90% 45%)", label: "Patriarch" },
    maternal: { angle: -0.55, color: mode === "dark" ? "hsl(330 65% 62%)" : "hsl(330 80% 50%)", label: "Matriarch" },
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
      if (idx === 0) return; // focus is already rendered at centre
      const person = index.people[id];
      const node = {
        id,
        type: "person",
        person,
        generation: -idx,
        lineage: modeKey,
        isLineageRoot: idx === path.length - 1,
      };
      const radius = idx * ringStep * 0.72;
      const pos = polarToCartesian(radius, cfg.angle);
      node.x = pos.x;
      node.y = pos.y;
      node.radius = radius;
      node.angle = cfg.angle;
      node.branchColor = cfg.color;
      nodes.push(node);
    });

    if (nodes.length) {
      lineageNodes.push(...nodes);
      let prev = { x: 0, y: 0 }; // focus
      for (const node of nodes) {
        lineageLinks.push({
          from: prev, to: node, x1: prev.x, y1: prev.y, x2: node.x, y2: node.y, kind: `lineage-${modeKey}`,
        });
        prev = node;
      }
    }
  }

  const allNodes = [...visible, ...lineageNodes];
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const n of allNodes) {
    if (n.x == null || n.y == null) {
      const pos = polarToCartesian(n.radius, n.angle);
      n.x = pos.x;
      n.y = pos.y;
    }
    const pad = 70; // rough pill radius for bounds
    bounds.minX = Math.min(bounds.minX, n.x - pad);
    bounds.maxX = Math.max(bounds.maxX, n.x + pad);
    bounds.minY = Math.min(bounds.minY, n.y - pad);
    bounds.maxY = Math.max(bounds.maxY, n.y + pad);
  }

  const links = [];
  function addDescendantLinks(node) {
    if (node.type === "person") {
      for (const u of node.children) {
        if (u.type !== "union") continue;
        const uPos = polarToCartesian(u.radius, u.angle);
        links.push({ from: node, to: u, x1: node.x, y1: node.y, x2: uPos.x, y2: uPos.y, kind: "to-union" });
        for (const c of u.children) {
          if (c.type === "person") {
            links.push({ from: u, to: c, x1: uPos.x, y1: uPos.y, x2: c.x, y2: c.y, kind: "to-person" });
            addDescendantLinks(c);
          }
        }
      }
    }
  }
  addDescendantLinks(root);

  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;

  return {
    focusId,
    parentId,
    root,
    nodes: visible,
    lineageNodes,
    allNodes,
    links,
    lineageLinks,
    lineageMode,
    width,
    height,
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerY: (bounds.minY + bounds.maxY) / 2,
    maxGeneration: visible.reduce((m, n) => Math.max(m, n.generation), 0),
  };
}

// HTML renderer for a wheel node. Uses the same pill shape and typography as
// the list view so the wheel feels like a circular list.
export function wheelNodeHTML(node, options = {}) {
  if (node.type !== "person") return "";
  const p = node.person;
  const isFocus = node.generation === 0 && !node.lineage;
  const isLineage = Boolean(node.lineage);
  const isLineageRoot = Boolean(node.isLineageRoot);
  const g = genderInfo(p);
  const years = yearsText(p);
  const marks = marksHTML(p);
  const cls = ["wheel-pill"];
  if (isFocus) cls.push("is-focus");
  if (p.hidden) cls.push("is-living");
  if (isLineage) {
    cls.push("is-lineage");
    cls.push(`is-lineage-${node.lineage}`);
  }
  if (isLineageRoot) cls.push("is-lineage-root");

  const label = [displayName(p), g.label, years].filter(Boolean).join(", ");
  const style = `--wheel-tone:${node.branchColor};left:${node.x.toFixed(2)}px;top:${node.y.toFixed(2)}px;`;

  const rootBadge = isLineageRoot
    ? `<span class="wheel-root-label">${esc(rootLabel(node.lineage))}</span>`
    : "";

  return `<button type="button" class="${cls.join(" ")}" data-card="${esc(p.id)}"
    style="${style}" aria-label="${esc(label)}">
    <span class="wheel-dot" aria-hidden="true"></span>
    <span class="wheel-gender ${g.cls}" title="${esc(g.label)}" aria-hidden="true">${g.icon}</span>
    <span class="wheel-id" aria-hidden="true">${esc(p.id)}</span>
    <span class="wheel-name">${esc(displayName(p))}</span>
    ${years ? `<span class="wheel-years">${esc(years)}</span>` : ""}
    ${marks}
    ${rootBadge}
  </button>`;
}

function pathForLink(l) {
  if (l.kind === "to-union" || l.kind.startsWith("lineage-")) {
    return `M${l.x1.toFixed(2)} ${l.y1.toFixed(2)} L${l.x2.toFixed(2)} ${l.y2.toFixed(2)}`;
  }
  const mx = (l.x1 + l.x2) / 2;
  const my = (l.y1 + l.y2) / 2;
  return `M${l.x1.toFixed(2)} ${l.y1.toFixed(2)} Q${mx.toFixed(2)} ${my.toFixed(2)} ${l.x2.toFixed(2)} ${l.y2.toFixed(2)}`;
}

export function wheelLinksSVG(layout) {
  const paths = [];
  if (layout.links.length) {
    let d = "";
    for (const l of layout.links) d += pathForLink(l) + " ";
    paths.push(`<path d="${d}"></path>`);
  }
  const lineageKinds = ["lineage-paternal", "lineage-maternal"];
  for (const kind of lineageKinds) {
    const group = layout.lineageLinks.filter((l) => l.kind === kind);
    if (!group.length) continue;
    let d = "";
    for (const l of group) d += pathForLink(l) + " ";
    paths.push(`<path class="${kind}" d="${d}"></path>`);
  }
  if (!paths.length) return "";
  return `<svg class="wheel-links" aria-hidden="true">${paths.join("")}</svg>`;
}

export function wheelHTML(layout) {
  if (!layout) return "";
  const nodesHTML = layout.allNodes.map((n) => wheelNodeHTML(n)).join("");
  const linksHTML = wheelLinksSVG(layout);
  return `${linksHTML}<div class="wheel-nodes">${nodesHTML}</div>`;
}
