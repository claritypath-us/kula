// KULA bundle.
//
// A *bundle* is one JSON document holding everything a tree needs: the tree
// itself (the "kula.site/2.0" model), the optional Vedic catalogue, and the
// optional panchang feed (index + per-year files). It is the `.kula` file
// format, on a device and in a family vault.

export const BUNDLE_SCHEMA = "kula.bundle/1";

/**
 * @typedef {Object} Bundle
 * @property {string} schema Always {@link BUNDLE_SCHEMA}.
 * @property {string} saved_at ISO timestamp.
 * @property {Object} tree Tree data (`people`, `families`, …).
 * @property {Object|null} vedic Vedic catalogue (vedic.json) or null.
 * @property {{index: Object|null, files: Record<string, Object>}} panchang Panchang index and year files.
 */

/**
 * Assemble a bundle.
 *
 * @param {Object} parts Pieces to bundle.
 * @param {Object} parts.tree Tree data.
 * @param {Object|null} [parts.vedic] Vedic catalogue.
 * @param {Object|null} [parts.panchangIndex] Panchang index.json contents.
 * @param {Record<string, Object>} [parts.panchangFiles] Year files by file name (`panchang-2026.json`).
 * @returns {Bundle} The bundle, with a UUID on every person and family.
 */
export function makeBundle({ tree, vedic = null, panchangIndex = null, panchangFiles = {} }) {
  const copy = JSON.parse(JSON.stringify(tree));
  ensureUids(copy);
  const index = panchangIndex ? { ...panchangIndex, feed: null } : null; // no public .ics for a private tree
  return {
    schema: BUNDLE_SCHEMA,
    saved_at: new Date().toISOString(),
    tree: copy,
    vedic: vedic || null,
    panchang: { index, files: panchangFiles || {} },
  };
}

/**
 * Validate a parsed bundle (or a bare tree.json) and unpack it.
 *
 * @param {Object} obj Parsed JSON.
 * @returns {{data: Object, vedic: Object|null, panchangIndex: Object|null, panchangFiles: Record<string, Object>}} Parts.
 * @throws {Error} When the object is not a KULA bundle or tree.
 */
export function readBundle(obj) {
  const tree = obj?.schema === BUNDLE_SCHEMA ? obj.tree : obj;
  if (!Array.isArray(tree?.people) || !Array.isArray(tree?.families)) {
    throw new Error("That file is not a KULA tree.");
  }
  tree.notes = Array.isArray(tree.notes) ? tree.notes : [];
  ensureUids(tree);
  return {
    data: tree,
    vedic: obj?.schema === BUNDLE_SCHEMA ? obj.vedic || null : null,
    panchangIndex: obj?.schema === BUNDLE_SCHEMA ? obj.panchang?.index || null : null,
    panchangFiles: obj?.schema === BUNDLE_SCHEMA ? obj.panchang?.files || {} : {},
  };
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
