// KULA family vault (Cloudflare Worker + R2).
//
// A vault is one folder in the bucket. Trees are plain, readable `.kula` files:
//
//   <vault>/_access.json          label and salted password hashes (never served)
//   <vault>/trees/<name>.kula     one file per tree
//   <vault>/history/<name>.<time>.kula   previous versions, kept on every replace
//
// API (every request except OPTIONS needs the header `X-Kula-Password`,
// URL-encoded):
//
//   GET /v/<vault>                list trees -> {label, role, trees[]}
//   GET /v/<vault>/<name>.kula    read one tree
//   PUT /v/<vault>/<name>.kula    add or replace a tree (editor password only)

const VAULT_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const TREE_FILE = /^[a-z0-9][a-z0-9_-]{0,60}\.kula$/;
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Normalise a typed password: case, spaces and dashes do not matter.
 * @param {string} text What the visitor typed.
 * @returns {string} Canonical form.
 */
export function normalisePassword(text) {
  return String(text || "").toUpperCase().replace(/[\s-]+/g, "");
}

/**
 * Salted SHA-256 of a password, as hex. The hashes sit beside the plain trees,
 * so a slow hash would protect nothing extra and would exceed free-plan CPU.
 * @param {string} salt Vault salt.
 * @param {string} password Password as typed.
 * @returns {Promise<string>} Hex digest.
 */
export async function hashPassword(salt, password) {
  const bytes = new TextEncoder().encode(`${salt}:${normalisePassword(password)}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Compare two strings without leaking where they differ.
 * @param {string} a First value.
 * @param {string} b Second value.
 * @returns {boolean} True when equal.
 */
function safeEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * CORS headers for an allowed browser origin.
 * @param {Request} request Incoming request.
 * @param {{ALLOWED_ORIGINS?: string}} env Worker bindings.
 * @returns {Record<string, string>} Headers to add (empty for other origins).
 */
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "X-Kula-Password, Content-Type",
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/**
 * Work out what the caller may do in a vault.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker bindings.
 * @param {string} vault Vault id.
 * @returns {Promise<{role: "view"|"edit", label: string}|null>} Null when refused.
 */
async function authorise(request, env, vault) {
  let password = "";
  try {
    password = decodeURIComponent(request.headers.get("X-Kula-Password") || "");
  } catch {
    return null;
  }
  if (!password) return null;
  const obj = await env.TREES.get(`${vault}/_access.json`);
  if (!obj) return null;
  const access = await obj.json().catch(() => null);
  if (!access?.salt) return null;
  const hash = await hashPassword(access.salt, password);
  const label = access.label || vault;
  if (access.edit && safeEqual(hash, access.edit)) return { role: "edit", label };
  if (access.view && safeEqual(hash, access.view)) return { role: "view", label };
  return null;
}

/**
 * List the trees in a vault.
 * @param {Object} env Worker bindings.
 * @param {string} vault Vault id.
 * @returns {Promise<{file: string, title: string, size: number, updated: string}[]>} Sorted by title.
 */
async function listTrees(env, vault) {
  const prefix = `${vault}/trees/`;
  const trees = [];
  let cursor;
  do {
    const page = await env.TREES.list({ prefix, cursor, include: ["customMetadata"] });
    for (const o of page.objects) {
      const file = o.key.slice(prefix.length);
      if (!TREE_FILE.test(file)) continue;
      // Uploads through wrangler carry no metadata: read the title from the file name.
      const title = o.customMetadata?.title
        ? decodeURIComponent(o.customMetadata.title)
        : file.replace(/\.kula$/, "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      trees.push({ file, title, size: o.size, updated: new Date(o.uploaded).toISOString() });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return trees.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Store a tree, keeping the version it replaces under `history/`.
 * @param {Request} request PUT request whose body is a KULA bundle.
 * @param {Object} env Worker bindings.
 * @param {string} vault Vault id.
 * @param {string} file Tree file name.
 * @returns {Promise<{status: number, body: Object}>} Outcome.
 */
async function saveTree(request, env, vault, file) {
  const text = await request.text();
  if (text.length > MAX_BYTES) return { status: 413, body: { error: "That tree is larger than 10 MB." } };
  let bundle;
  try {
    bundle = JSON.parse(text);
  } catch {
    return { status: 400, body: { error: "That is not a KULA file." } };
  }
  if (bundle?.schema !== "kula.bundle/1" || !Array.isArray(bundle.tree?.people) || !Array.isArray(bundle.tree?.families)) {
    return { status: 400, body: { error: "That is not a KULA file." } };
  }
  const key = `${vault}/trees/${file}`;
  const old = await env.TREES.get(key);
  if (old) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await env.TREES.put(`${vault}/history/${file.replace(/\.kula$/, "")}.${stamp}.kula`, await old.text());
  }
  await env.TREES.put(key, text, {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { title: encodeURIComponent(String(bundle.tree.title || "").slice(0, 120)) },
  });
  return { status: 200, body: { file, replaced: Boolean(old) } };
}

export default {
  /**
   * @param {Request} request Incoming request.
   * @param {Object} env Worker bindings (TREES, ALLOWED_ORIGINS, LIMITER).
   * @returns {Promise<Response>} The answer.
   */
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const headers = { ...cors, "Cache-Control": "private, no-store" };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET" && request.method !== "PUT") return reply(405, { error: "Method not allowed." });

    // Slows password guessing: every request from one address counts.
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
      if (!success) return reply(429, { error: "Too many tries. Wait a minute and try again." });
    }

    const [root, vault, file, ...rest] = new URL(request.url).pathname.replace(/^\/+|\/+$/g, "").split("/");
    if (root !== "v" || !VAULT_ID.test(vault || "") || rest.length || (file && !TREE_FILE.test(file))) {
      return reply(404, { error: "Not found." });
    }
    const who = await authorise(request, env, vault);
    // Same answer for an unknown vault and a wrong password.
    if (!who) return reply(401, { error: "Wrong password." });

    if (request.method === "PUT") {
      if (!file) return reply(404, { error: "Not found." });
      if (who.role !== "edit") return reply(403, { error: "That password can view trees but not change them." });
      const { status, body } = await saveTree(request, env, vault, file);
      return reply(status, body);
    }
    if (!file) return reply(200, { label: who.label, role: who.role, trees: await listTrees(env, vault) });
    const obj = await env.TREES.get(`${vault}/trees/${file}`);
    if (!obj) return reply(404, { error: "That tree is not in the vault." });
    return new Response(obj.body, { headers: { ...headers, "Content-Type": "application/json" } });
  },
};
