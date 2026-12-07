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

// Resolve a birth/death event to a four-digit year. The importer stores
// `year` when the date parses, so fall back to the year written in the
// display date ("8 MAR 1971, 21:00") when that field is null.
function eventYear(event) {
  if (!event) return null;
  const direct = Number(event.year);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const match = String(event.date ?? "").match(/\b(\d{4})\b/);
  return match ? Number(match[1]) : null;
}

function yearsText(p) {
  if (!p || p.hidden) return "";
  const b = eventYear(p.birth);
  const d = eventYear(p.death);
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

// Wrap words into lines of at most maxChars, stopping at maxLines. Reports
// whether anything had to be dropped or ellipsised, so callers can shrink the
// font instead of accepting an overflow.
function wrapWords(words, maxChars, maxLines) {
  const lines = [];
  let line = "";
  let truncated = false;
  for (const word of words) {
    let safe = word;
    if (safe.length > maxChars) {
      safe = safe.slice(0, Math.max(1, maxChars - 1)) + "…";
      truncated = true;
    }
    if (!line) {
      line = safe;
    } else if (line.length + 1 + safe.length <= maxChars) {
      line += " " + safe;
    } else {
      lines.push(line);
      if (lines.length >= maxLines) return { lines, truncated: true };
      line = safe;
    }
  }
  if (line) {
    if (lines.length < maxLines) lines.push(line);
    else truncated = true;
  }
  return { lines, truncated };
}

// Split a person's name into display lines. The surname always sits on its own
// last line; the given names wrap above it. Very small arcs fall back to
// initials so the label is still readable. Returns { lines, truncated } where
// `truncated` means the full name did not fit.
function buildNameLines(p, maxChars, maxLines, tiny) {
  const { given, surname } = givenSurname(p);
  if (tiny || maxLines <= 1) {
    const initials = (given.split(/\s+/).map((w) => w[0]).join("") + (surname ? surname[0] : ""))
      .slice(0, Math.max(1, maxChars));
    const full = given.split(/\s+/).map((w) => w[0]).join("") + (surname ? surname[0] : "");
    return { lines: initials ? [initials] : [], truncated: full.length > initials.length };
  }
  let truncated = false;
  let lines = [];
  if (given) {
    const wrapped = wrapWords(given.split(/\s+/), maxChars, Math.max(1, maxLines - (surname ? 1 : 0)));
    lines = wrapped.lines;
    truncated = truncated || wrapped.truncated;
  }
  if (surname) {
    if (surname.length > maxChars) {
      lines.push(surname.slice(0, Math.max(1, maxChars - 1)) + "…");
      truncated = true;
    } else if (lines.length < maxLines) {
      lines.push(surname);
    } else {
      truncated = true;
    }
  }
  return { lines: lines.slice(0, maxLines), truncated };
}

// Name labels render the full known name at a readable size. The user will
// shorten any names that overflow their arc in the source data.
const LABEL_FONT_MAX = 11;
// The centre disc holds the founder and spouses, so its labels may be larger.
const LABEL_FONT_CENTER = 16;
const LABEL_FONT_MIN = 6;
// Advance width of one glyph including the CSS letter-spacing (0.04em), as a
// fraction of the font size. Measured in Chrome: median 0.69em, 95th
// percentile 0.74em, 0.81em for the widest ("M"/"W"). The value used for
// fitting is deliberately above the 95th percentile so a label is never wider
// than predicted.
const GLYPH_EM = 0.8;
// Line box height as a fraction of the font size (measured 1.2em).
const LINE_EM = 1.2;
// Rough width in em of the ॐ / ☉ markers plus their 0.2em gaps.
const MARK_EM = 0.75;
// Clearance kept inside the ring, in user units, so a label never touches the
// neighbouring generation (the rendered block sits ~1.5px above its anchor).
const LABEL_PAD = 2.5;
const LABEL_SLACK = 2;

/**
 * Estimate the drawn width of a label line.
 *
 * @param {number} chars Number of characters on the line.
 * @param {number} fontSize Font size in user units.
 * @param {number} extraEm Extra width in em (the Vedic/Jatakam marks).
 * @returns {number} Estimated width in user units.
 */
function estimateWidth(chars, fontSize, extraEm = 0) {
  return (chars + extraEm) * fontSize * GLYPH_EM;
}

/**
 * Polar angle of a point, in the wheel's convention (0 at 12 o'clock, rising
 * clockwise), normalised to [0, 2π).
 *
 * @param {number} x Horizontal offset from the wheel centre.
 * @param {number} y Vertical offset from the wheel centre.
 * @returns {number} Angle in radians.
 */
function pointAngle(x, y) {
  return normalizeAngle(Math.atan2(x, -y));
}

/**
 * Whether an angle falls inside a sector, allowing for a wrapped end.
 *
 * @param {number} angle Angle to test, in radians.
 * @param {number} startAngle Sector start, in radians.
 * @param {number} endAngle Sector end, in radians (may exceed 2π).
 * @returns {boolean} True when the angle is within the sector.
 */
function angleInside(angle, startAngle, endAngle) {
  const start = normalizeAngle(startAngle);
  const sweep = span(startAngle, endAngle) || Math.PI * 2;
  const delta = normalizeAngle(angle - start);
  return delta <= sweep + 1e-6 || sweep >= Math.PI * 2 - 1e-6;
}

/**
 * Whether a rotated text block stays inside its annular sector.
 *
 * The block is a rectangle centred on (cx, cy) whose long axis points along the
 * unit vector (ux, uy). All four corners must sit inside the annulus and the
 * sector, and the rectangle must clear the inner circle (an edge, not a corner,
 * is the nearest point when the block straddles a radius).
 *
 * @param {object} node Wheel node with radii and start/end angles.
 * @param {number} cx Block centre x.
 * @param {number} cy Block centre y.
 * @param {number} ux Text-direction unit x.
 * @param {number} uy Text-direction unit y.
 * @param {number} halfW Half the block length along the text direction.
 * @param {number} halfH Half the block thickness across the text direction.
 * @param {number} pad Clearance to keep from every edge.
 * @returns {boolean} True when the whole block fits.
 */
function blockInsideSector(node, cx, cy, ux, uy, halfW, halfH, pad) {
  const vx = -uy;
  const vy = ux;
  for (const sa of [-1, 1]) {
    for (const sb of [-1, 1]) {
      const px = cx + sa * halfW * ux + sb * halfH * vx;
      const py = cy + sa * halfW * uy + sb * halfH * vy;
      const r = Math.hypot(px, py);
      if (r > node.outerRadius - pad) return false;
      if (node.innerRadius > 0 && r < node.innerRadius + pad) return false;
      if (r > 0.5 && !angleInside(pointAngle(px, py), node.startAngle, node.endAngle)) return false;
    }
  }
  if (node.innerRadius > 0) {
    // Distance from the wheel centre to the rectangle, in the block's frame.
    const lx = -(cx * ux + cy * uy);
    const ly = -(cx * vx + cy * vy);
    const dx = Math.max(Math.abs(lx) - halfW, 0);
    const dy = Math.max(Math.abs(ly) - halfH, 0);
    if (Math.hypot(dx, dy) < node.innerRadius + pad) return false;
  }
  return true;
}

/**
 * Distinct line breaks for a name, from "all given names on one line" down to
 * "one word per line". The surname always keeps its own last line.
 *
 * @param {object} person Person record with a `name`.
 * @returns {string[][]} Candidate line layouts, widest first.
 */
function nameLayouts(person) {
  const { given, surname } = givenSurname(person);
  const words = given ? given.split(/\s+/).filter(Boolean) : [];
  const longest = Math.max(1, ...words.map((w) => w.length));
  const seen = new Set();
  const layouts = [];
  for (let maxChars = Math.max(longest, given.length); maxChars >= longest; maxChars -= 1) {
    const lines = words.length ? wrapWords(words, maxChars, Infinity).lines : [];
    if (surname) lines.push(surname);
    const key = lines.join("|");
    if (lines.length && !seen.has(key)) {
      seen.add(key);
      layouts.push(lines);
    }
  }
  return layouts;
}

/**
 * Pick the largest font at which the full name fits inside its annular sector.
 *
 * Two orientations are tried at every size: horizontal, and radial (along the
 * ring thickness, which suits narrow sectors). Wrapping beats shrinking and
 * shrinking beats overflow; initials are the last resort and a sliver with no
 * room at all gets no label (the tooltip and side panel still carry the name).
 * Radial labels are kept within ±90° so they never read upside down.
 *
 * @param {object} person Person record with a `name`.
 * @param {object} node Wheel node with radii, angles and `x`, `y`.
 * @param {number} [marksEm] Width of the trailing ॐ / ☉ marks in em.
 * @returns {{lines: string[], fontSize: number, lineHeight: number, rotate: number, initials: boolean}} Fit label.
 */
function fitArcLabel(person, node, marksEm = 0) {
  const none = { lines: [], fontSize: LABEL_FONT_MIN, lineHeight: 0, rotate: 0, initials: false };
  const cx = node.lx ?? node.x;
  const cy = node.ly ?? node.y;
  const fontMax = node.ring === 0 ? LABEL_FONT_CENTER : LABEL_FONT_MAX;

  // Direction of a radial label, folded into (-90°, 90°] so it reads upright.
  let phi = (Number.isFinite(node.angle) ? node.angle : 0) - Math.PI / 2;
  while (phi > Math.PI / 2) phi -= Math.PI;
  while (phi <= -Math.PI / 2) phi += Math.PI;
  const orientations = [
    { rotate: 0, ux: 1, uy: 0 },
    { rotate: (phi * 180) / Math.PI, ux: Math.cos(phi), uy: Math.sin(phi) },
  ];
  // The focus sits on the centre, where "radial" has no meaning.
  if (node.generation === 0 && !node.isPartner) orientations.length = 1;

  const attempt = (layouts, initials) => {
    for (let fs = fontMax; fs >= LABEL_FONT_MIN; fs -= 0.5) {
      const lineHeight = fs * LINE_EM;
      for (const lines of layouts) {
        const chars = Math.max(...lines.map((l) => l.length));
        const width = estimateWidth(chars, fs, marksEm) + LABEL_SLACK;
        const height = lines.length * lineHeight;
        for (const o of orientations) {
          if (blockInsideSector(node, cx, cy, o.ux, o.uy, width / 2, height / 2, LABEL_PAD)) {
            return { lines, fontSize: fs, lineHeight, rotate: o.rotate, initials };
          }
        }
      }
    }
    return null;
  };

  const layouts = nameLayouts(person);
  const full = attempt(layouts, false);
  if (full) return full;

  // Nothing fits even at the smallest size. Names are never abbreviated, so draw
  // the full name at the minimum size when it overflows only slightly. A block
  // that would spill far into its neighbours (a thin sliver) is left unlabelled
  // rather than printed over them; the tooltip and side panel still carry the
  // name.
  const fs = LABEL_FONT_MIN;
  const lh = fs * LINE_EM;
  const depth = node.outerRadius - node.innerRadius;
  const across = span(node.startAngle, node.endAngle) * node.radius;
  const OVERFLOW = 1.2;
  let best = null;
  for (const lines of layouts) {
    const length = estimateWidth(Math.max(...lines.map((l) => l.length)), fs, marksEm);
    const thickness = lines.length * lh;
    const flat = length <= across * OVERFLOW && thickness <= depth * OVERFLOW;
    const upright = orientations.length > 1 && length <= depth * OVERFLOW && thickness <= across * OVERFLOW;
    if (flat || upright) {
      best = { lines, fontSize: fs, lineHeight: lh, rotate: flat ? 0 : orientations[1].rotate, initials: false };
      break;
    }
  }
  return best || none;
}

// Assign angular sectors and radii for a sunburst where spouses share a
// generation ring. Each descendant generation occupies one ring: gen 0 is the
// focus at the centre, gen 1 is the first ring, gen 2 the second, etc. Within a
// ring, the blood-relative person and each spouse get equal angular slices;
// their children divide the full parent sector in the next ring.
//
// For the focus, partners are kept in a ring around the central circle and
// children are placed in the next ring, so the wheel still has a clear centre.
function assignSunburst(node, startAngle, endAngle, ringWidth, centerScale = 1) {
  // Keep a positive angular span. Callers may pass an endAngle that has
  // wrapped past 2π, so preserve that rather than normalising it away.
  if (endAngle < startAngle) endAngle += Math.PI * 2;
  const fullSpan = endAngle - startAngle;
  if (fullSpan < 0.0001 && node.children?.length) endAngle += Math.PI * 2;

  function setGeom(n, sa, ea) {
    n.startAngle = sa;
    n.endAngle = ea;
    n.angle = midAngle(sa, ea);
    if (n.ring != null) {
      n.innerRadius = ringInner(n.ring, ringWidth, centerScale);
      n.outerRadius = ringOuter(n.ring, ringWidth, centerScale);
      n.radius = (n.innerRadius + n.outerRadius) / 2;
      if (n.generation === 0 && !n.isPartner) {
        n.x = 0;
        n.y = 0;
      } else {
        const mid = polar(n.radius, n.angle);
        n.x = mid.x;
        n.y = mid.y;
      }
    }
  }

  if (node.type === "person") {
    if (node.generation === 0 && !node.isPartner) {
      // Focus and spouses share the central ring (sliced like any generation).
      node.ring = 0;
      const unions = node.children.filter((c) => c.type === "union");
      const partners = unions.map((u) => u.children.find((c) => c.type === "person" && c.isPartner)).filter(Boolean);
      const sliceCount = 1 + partners.length;
      const fullSpan = Math.PI * 2;
      const sliceSpan = fullSpan / sliceCount;
      let cursor = normalizeAngle(-Math.PI / 2);

      // Focus slice.
      setGeom(node, cursor, cursor + sliceSpan);
      // With spouses the disc is shared, so the label sits inside the focus's
      // own slice instead of straddling the boundary at the centre.
      const anchor = sliceCount > 1 ? polar(node.radius * 0.8, node.angle) : { x: 0, y: 0 };
      node.lx = anchor.x;
      node.ly = anchor.y;
      cursor += sliceSpan;

      // Spouse slices in the same central ring.
      for (const partner of partners) {
        partner.ring = 0;
        setGeom(partner, cursor, cursor + sliceSpan);
        cursor += sliceSpan;
      }

      // Children of all unions divide the full circle in the next ring.
      const allChildren = unions.flatMap((u) => u.children.filter((c) => c.type === "person" && !c.isPartner));
      if (allChildren.length) {
        const total = allChildren.reduce((sum, c) => sum + Math.max(subtreeSize(c), 1), 0);
        let childCursor = normalizeAngle(-Math.PI / 2);
        for (const c of allChildren) {
          const s = (Math.max(subtreeSize(c), 1) / total) * fullSpan;
          assignSunburst(c, childCursor, childCursor + s, ringWidth, centerScale);
          childCursor = normalizeAngle(childCursor + s);
        }
      }
      return;
    }

    // Non-focus blood relative: one ring per generation.
    node.ring = node.generation;
    const unions = node.children.filter((c) => c.type === "union");
    const partners = unions.map((u) => u.children.find((c) => c.type === "person" && c.isPartner)).filter(Boolean);
    const sliceCount = 1 + partners.length;
    const sliceSpan = fullSpan / sliceCount;
    let cursor = startAngle;

    // Blood-relative slice.
    setGeom(node, cursor, cursor + sliceSpan);
    cursor += sliceSpan;

    // Spouses share the same ring, each in their own slice.
    for (const partner of partners) {
      partner.ring = node.ring;
      setGeom(partner, cursor, cursor + sliceSpan);
      cursor += sliceSpan;
    }

    // Children of all unions divide the full parent sector in the next ring.
    const allChildren = unions.flatMap((u) => u.children.filter((c) => c.type === "person" && !c.isPartner));
    if (allChildren.length) {
      const total = allChildren.reduce((sum, c) => sum + Math.max(subtreeSize(c), 1), 0);
      let childCursor = startAngle;
      for (const c of allChildren) {
        const s = (Math.max(subtreeSize(c), 1) / total) * fullSpan;
        assignSunburst(c, childCursor, childCursor + s, ringWidth, centerScale);
        childCursor = normalizeAngle(childCursor + s);
      }
    }
    return;
  }

  // Unions should only be reached through the focus special-case above.
  // If one is passed directly, just render its children.
  const children = node.children.filter((c) => c.type === "person" && !c.isPartner);
  if (children.length) {
    const total = children.reduce((sum, c) => sum + Math.max(subtreeSize(c), 1), 0);
    let cursor = startAngle;
    for (const c of children) {
      const s = (Math.max(subtreeSize(c), 1) / total) * fullSpan;
      assignSunburst(c, cursor, cursor + s, ringWidth, centerScale);
      cursor = normalizeAngle(cursor + s);
    }
  }
}

/**
 * Inner radius of a ring. Ring 0 is a disc of `centerScale` ring widths so the
 * founder at the centre has room for a large name; every later ring keeps the
 * normal width and is pushed outwards by the extra.
 *
 * @param {number} ring Ring index (0 = centre disc).
 * @param {number} ringWidth Width of an ordinary ring.
 * @param {number} centerScale Radius of the centre disc in ring widths.
 * @returns {number} Inner radius in user units.
 */
function ringInner(ring, ringWidth, centerScale) {
  return ring <= 0 ? 0 : (ring + centerScale - 1) * ringWidth;
}

/**
 * Outer radius of a ring (see ringInner).
 *
 * @param {number} ring Ring index (0 = centre disc).
 * @param {number} ringWidth Width of an ordinary ring.
 * @param {number} centerScale Radius of the centre disc in ring widths.
 * @returns {number} Outer radius in user units.
 */
function ringOuter(ring, ringWidth, centerScale) {
  return ring <= 0 ? centerScale * ringWidth : (ring + centerScale) * ringWidth;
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
  if (s >= Math.PI * 2 - 1e-4) {
    // A single arc cannot span 360° (its endpoints coincide and nothing is
    // drawn), so a full ring or disc is two half-turns.
    const o = outerRadius.toFixed(2);
    const top = polar(outerRadius, startAngle);
    const bottom = polar(outerRadius, startAngle + Math.PI);
    const outer = `M ${top.x.toFixed(2)} ${top.y.toFixed(2)} A ${o} ${o} 0 1 1 ${bottom.x.toFixed(2)} ${bottom.y.toFixed(2)} ` +
      `A ${o} ${o} 0 1 1 ${top.x.toFixed(2)} ${top.y.toFixed(2)} Z`;
    if (innerRadius === 0) return outer;
    const i = innerRadius.toFixed(2);
    const itop = polar(innerRadius, startAngle);
    const ibottom = polar(innerRadius, startAngle + Math.PI);
    return `${outer} M ${itop.x.toFixed(2)} ${itop.y.toFixed(2)} A ${i} ${i} 0 1 0 ${ibottom.x.toFixed(2)} ${ibottom.y.toFixed(2)} ` +
      `A ${i} ${i} 0 1 0 ${itop.x.toFixed(2)} ${itop.y.toFixed(2)} Z`;
  }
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
    { child: "#FFF8E1", partner: "#FFE082" }, // gen 0 — warm amber (Amber 50 / 200)
    { child: "#E3F2FD", partner: "#90CAF9" }, // gen 1 — powder blue (Blue 50 / 200)
    { child: "#E8F5E9", partner: "#A5D6A7" }, // gen 2 — mint green (Green 50 / 200)
    { child: "#FCE4EC", partner: "#F48FB1" }, // gen 3 — blush rose (Pink 50 / 200)
    { child: "#F3E5F5", partner: "#CE93D8" }, // gen 4 — soft violet (Purple 50 / 200)
    { child: "#E0F7FA", partner: "#80DEEA" }, // gen 5 — ice cyan (Cyan 50 / 200)
  ],
  dark: [
    { child: "#FFECB3", partner: "#FFCA28" }, // gen 0 — golden sand (Amber 100 / 300)
    { child: "#BBDEFB", partner: "#64B5F6" }, // gen 1 — sky blue (Blue 100 / 300)
    { child: "#C8E6C9", partner: "#81C784" }, // gen 2 — sage leaf (Green 100 / 300)
    { child: "#F8BBD0", partner: "#F06292" }, // gen 3 — soft coral (Pink 100 / 300)
    { child: "#E1BEE7", partner: "#BA68C8" }, // gen 4 — orchid (Purple 100 / 300)
    { child: "#B2EBF2", partner: "#4DD0E1" }, // gen 5 — seafoam cyan (Cyan 100 / 300)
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

function flattenPeople(node, out = []) {
  if (node.type === "person") out.push(node);
  for (const c of node.children) flattenPeople(c, out);
  return out;
}

export function layoutWheel(index, focusId, options = {}) {
  if (!index?.people?.[focusId]) return null;

  const maxGen = options.maxGenerations ?? 5;
  const ringWidth = options.ringWidth ?? 70;
  const centerScale = Math.max(1, Number(options.centerScale ?? 1.7));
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
  assignSunburst(root, 0, Math.PI * 2, ringWidth, centerScale);

  const palette = wheelPalette(options.colors, mode);

  // Assign colours by generation and role using the configured palette.
  // Blood relatives (the focus and every descendant who continues the line)
  // get the deeper/highlight tint; spouses in the same ring get the lighter
  // tint so the blood line stands out.
  function resolveColor(node) {
    if (node.type === "person") {
      if (node.generation === 0 && !node.isPartner) {
        node.branchColor = focusColor(palette);
      } else if (node.isPartner) {
        node.branchColor = colorFor(node.generation, false, palette);
      } else {
        node.branchColor = colorFor(node.generation, true, palette);
      }
    }
    for (const c of node.children) resolveColor(c);
  }
  resolveColor(root);

  const visible = flattenPeople(root);

  // Build generation ring labels. Each label shows the generation letter and a
  // year range: it opens at the earliest birth year in the generation and
  // closes at the latest death year — but only when every member of that
  // generation has a recorded death. Otherwise the range is left open.
  const genLabels = [];
  const peopleByGenLetter = new Map();
  for (const n of visible) {
    const letter = n.person?.generation;
    if (!letter) continue;
    if (!peopleByGenLetter.has(letter)) peopleByGenLetter.set(letter, []);
    peopleByGenLetter.get(letter).push(n.person);
  }
  for (const [letter, people] of peopleByGenLetter) {
    const births = people.map((p) => eventYear(p.birth)).filter((y) => y != null);
    const deaths = people.map((p) => eventYear(p.death)).filter((y) => y != null);
    const everyDeathKnown = people.length > 0 && people.every((p) => eventYear(p.death) != null);
    const begin = births.length ? Math.min(...births) : null;
    const end = everyDeathKnown && deaths.length ? Math.max(...deaths) : null;

    let range = "";
    if (begin != null && end != null) range = `${begin}–${end}`;
    else if (begin != null) range = `${begin}–`;
    else if (end != null) range = `–${end}`;

    const nodesInGen = visible.filter((n) => n.person?.generation === letter);
    const genIndex = nodesInGen[0]?.generation ?? 0;
    // Legend swatches match the blood-relative colour so they read as the
    // highlighted generation.
    const color = colorFor(genIndex, true, palette);
    genLabels.push({
      letter,
      text: range ? `GEN ${letter} · ${range}` : `GEN ${letter}`,
      color,
      ring: nodesInGen[0]?.ring ?? 0,
      people: people.length,
    });
  }
  genLabels.sort((a, b) => a.ring - b.ring || a.letter.localeCompare(b.letter));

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
        innerRadius: ringInner(parentRing, ringWidth, centerScale),
        outerRadius: ringOuter(parentRing, ringWidth, centerScale),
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
  const vedic = vedicMarks(p);
  const marks = marksHTML(p);
  const isFocus = node.generation === 0 && !node.isPartner;
  const cls = ["wheel-arc"];
  if (isFocus) cls.push("is-focus");
  if (node.isParent) cls.push("is-parent");
  if (p.hidden) cls.push("is-living");
  if (node.isPartner) cls.push("is-partner");
  else if (node.generation > 0) cls.push("is-blood");

  const name = displayName(p);
  const pathId = `wheel-arc-path-${index}`;

  const shape = `<path id="${pathId}" d="${arcPath(node.innerRadius, node.outerRadius, node.startAngle, node.endAngle)}" fill="${esc(node.branchColor)}" stroke="none"/>`;

  // Shrink-to-fit name label centred on the arc: the font drops until the name
  // fits the sector, wrapping only when nothing larger fits. Slivers too small
  // for any text fall back to initials. Hover and the side panel reveal the
  // full name.
  const arcSpan = span(node.startAngle, node.endAngle);
  const radialDepth = node.outerRadius - node.innerRadius;
  const availableWidth = arcSpan * node.radius;
  const showText = radialDepth >= 10 && Math.max(availableWidth, radialDepth) > 10;

  const fit = showText
    ? fitArcLabel(p, node,
      MARK_EM * ((vedic.hasRoots ? 1 : 0) + (vedic.hasChart ? 1 : 0)))
    : { lines: [], fontSize: LABEL_FONT_MAX, lineHeight: 0 };

  const ax = node.lx ?? node.x;
  const ay = node.ly ?? node.y;
  const smallText = fit.fontSize < 9;
  const tinyText = fit.fontSize <= 6;
  const rotation = fit.rotate
    ? ` transform="rotate(${fit.rotate.toFixed(2)} ${ax.toFixed(2)} ${ay.toFixed(2)})"`
    : "";
  const startY = -((fit.lines.length - 1) * fit.lineHeight) / 2;
  const tspans = fit.lines
    .map((l, i) => `<tspan x="${ax.toFixed(2)}" dy="${i === 0 ? startY.toFixed(2) : fit.lineHeight.toFixed(2)}">${esc(l)}</tspan>`)
    .join("");
  const title = `<title>${esc(name)}${marks ? " · " + marks.replace(/<[^>]+>/g, "") : ""}</title>`;
  const text = showText && fit.lines.length
    ? `<text class="wheel-arc-text ${g.cls}${smallText ? " is-small" : ""}${tinyText ? " is-tiny" : ""}" x="${ax.toFixed(2)}" y="${ay.toFixed(2)}" text-anchor="middle" dominant-baseline="middle"${rotation} style="font-size:${fit.fontSize}px" aria-hidden="true">${tspans}${marks}</text>`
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
    <path d="${d}" fill="${esc(node.branchColor)}" stroke="none"/>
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
  // #wheel-legend already carries .wheel-legend, so return the contents only.
  // A nested wrapper would impose an extra flex box and was causing rows to wrap.
  return `<div class="wheel-legend-title">GENERATIONS</div>${rows}`;
}

export function wheelHTML(layout) {
  if (!layout) return "";
  const arcs = layout.nodes.map((n, i) => wheelArcHTML(n, i)).join("");
  const lineage = layout.lineageNodes.map((n, i) => lineageNodeHTML(n, i + layout.nodes.length)).join("");
  const links = wheelLinksSVG(layout);
  // The SVG is offset by half its size so the wheel's centre lands on the
  // canvas origin. With `transform-origin: 0 0` on .wheel-canvas the pan/zoom
  // translate then places that centre at (state.x, state.y) and rotation and
  // scaling pivot around the wheel itself, not its top-left corner.
  const offsetX = (-layout.width / 2).toFixed(2);
  const offsetY = (-layout.height / 2).toFixed(2);
  return `<svg class="wheel-sunburst" width="${layout.width}" height="${layout.height}" viewBox="${-layout.width / 2} ${-layout.height / 2} ${layout.width} ${layout.height}" style="margin-left:${offsetX}px;margin-top:${offsetY}px" aria-label="Family wheel">
    ${links}
    <g class="wheel-arcs">${arcs}</g>
    <g class="wheel-lineage">${lineage}</g>
  </svg>`;
}

/**
 * People to keep fully visible when a visitor spotlights someone: the person,
 * their partners, everyone they descend from (with those ancestors' partners)
 * and everyone who descends from them (with their partners).
 *
 * @param {object} layout Layout returned by layoutWheel.
 * @param {string} id Person id to spotlight.
 * @returns {Set<string>} Ids that stay visible; empty when the id is not drawn.
 */
export function spotlightIds(layout, id) {
  const keep = new Set();
  const byId = new Map((layout?.nodes || []).map((n) => [n.id, n]));
  const start = byId.get(id);
  if (!start) return keep;

  const addWithPartners = (node) => {
    keep.add(node.id);
    for (const u of node.children || []) {
      for (const c of u.children || []) if (c.isPartner) keep.add(c.id);
    }
  };
  const addDescendants = (node) => {
    addWithPartners(node);
    for (const u of node.children || []) {
      for (const c of u.children || []) if (!c.isPartner) addDescendants(c);
    }
  };

  // A partner is spotlighted through the blood relative they married.
  let anchor = start;
  if (start.isPartner) {
    const owner = start.parentUnion?.parentPerson;
    if (owner) anchor = owner;
  }
  keep.add(start.id);
  addDescendants(anchor);
  let up = anchor.parentUnion?.parentPerson;
  while (up) {
    addWithPartners(up);
    up = up.parentUnion?.parentPerson;
  }
  return keep;
}
