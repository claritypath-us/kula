// KULA bundle and vault.
//
// A *bundle* is one JSON document holding everything a tree needs: the tree
// itself (the "kula.site/2.0" model), the optional Vedic catalogue, and the
// optional panchang feed (index + per-year files). It is the file format for
// "Save .kula" / "Open .kula" and for the protected bank.
//
// A *vault* is a bundle, gzip-compressed and encrypted (AES-256-GCM). The
// random data key is wrapped once per access code (PBKDF2-SHA256), so several
// people can each hold their own code and one code can be revoked by
// re-publishing without its slot. Vault files are safe to host anywhere
// (GitHub Pages, R2, Drive): without a code they are just bytes.
//
// Pure functions on WebCrypto, so they run in browsers and in Node.

export const BUNDLE_SCHEMA = "kula.bundle/1";
export const VAULT_SCHEMA = "kula.vault/1";
export const KDF_ITERATIONS = 600000;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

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

/**
 * A random access code such as `K7QM-2XWD-9RTB-HF4C-P8ZN` (100 bits).
 *
 * @returns {string} Code, grouped for reading aloud.
 */
export function generateCode() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(20));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]);
  return [0, 4, 8, 12, 16].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/**
 * Normalise a typed access code: case, spaces and dashes do not matter.
 *
 * @param {string} code What the visitor typed.
 * @returns {string} Canonical form used for key derivation.
 */
export function normaliseCode(code) {
  return String(code || "").toUpperCase().replace(/[\s-]+/g, "");
}

const b64 = {
  /** @param {Uint8Array} bytes @returns {string} Base64 text. */
  enc: (bytes) => {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  /** @param {string} text @returns {Uint8Array} Decoded bytes. */
  dec: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
};

/**
 * Derive the AES key that wraps the data key for one access code.
 *
 * @param {string} code Access code.
 * @param {Uint8Array} salt Slot salt.
 * @param {number} iterations PBKDF2 iterations.
 * @returns {Promise<CryptoKey>} AES-GCM key.
 */
async function codeKey(code, salt, iterations) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(normaliseCode(code)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Run bytes through a (de)compression stream.
 *
 * @param {Uint8Array} bytes Input.
 * @param {"compress"|"decompress"} mode Direction.
 * @returns {Promise<Uint8Array>} Output.
 */
async function gzip(bytes, mode) {
  const stream = new Blob([bytes]).stream().pipeThrough(mode === "compress" ? new CompressionStream("gzip") : new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Encrypt a bundle for one or more access codes.
 *
 * @param {Bundle} bundle The bundle to protect.
 * @param {string[]} codes Access codes; each unlocks the same tree.
 * @param {{id: string, label: string, subtitle?: string, iterations?: number}} meta Public label (visible without a code).
 * @returns {Promise<Object>} The vault (JSON-serialisable).
 */
export async function encryptBundle(bundle, codes, meta) {
  if (!codes.length) throw new Error("At least one access code is required.");
  const iterations = meta.iterations || KDF_ITERATIONS;
  const dataKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", dataKey));

  const slots = [];
  for (const code of codes) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapper = await codeKey(code, salt, iterations);
    const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapper, raw));
    slots.push({ salt: b64.enc(salt), iv: b64.enc(iv), wrapped: b64.enc(wrapped) });
  }

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = await gzip(new TextEncoder().encode(JSON.stringify(bundle)), "compress");
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dataKey, plain));
  return {
    schema: VAULT_SCHEMA,
    id: meta.id,
    label: meta.label,
    subtitle: meta.subtitle || "",
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations },
    slots,
    iv: b64.enc(iv),
    ct: b64.enc(ct),
  };
}

/**
 * Unlock a vault with an access code.
 *
 * @param {Object} vault Parsed vault file.
 * @param {string} code Access code typed by the visitor.
 * @returns {Promise<Bundle>} The decrypted bundle.
 * @throws {Error} With message "Wrong access code." when no slot opens.
 */
export async function decryptVault(vault, code) {
  if (vault?.schema !== VAULT_SCHEMA) throw new Error("That is not a KULA vault file.");
  const iterations = vault.kdf?.iterations || KDF_ITERATIONS;
  let raw = null;
  for (const slot of vault.slots) {
    try {
      const wrapper = await codeKey(code, b64.dec(slot.salt), iterations);
      raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64.dec(slot.iv) }, wrapper, b64.dec(slot.wrapped)));
      break;
    } catch {
      // not this slot
    }
  }
  if (!raw) throw new Error("Wrong access code.");
  const dataKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64.dec(vault.iv) }, dataKey, b64.dec(vault.ct));
  return JSON.parse(new TextDecoder().decode(await gzip(new Uint8Array(plain), "decompress")));
}
