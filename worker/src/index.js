// KULA private tree host (Cloudflare Worker + R2).
//
// GET /<tree>/<file>          e.g. /peru/tree.json, /peru/panchang/index.json
//
// A request is allowed when it carries EITHER
//   - header `X-Kula-Key: <key>` where <key> is one of the ACCESS_KEYS secret, OR
//   - header `Authorization: Bearer <Google ID token>` for the configured client
//     whose verified email is listed in the tree's `access.json` (an R2 object
//     `<tree>/access.json`: {"emails": ["a@example.com"], "domains": []}).
// Anything else gets 401. Files are never listed and never cached publicly.

/**
 * Compare two strings without leaking where they differ.
 * @param {string} a First value.
 * @param {string} b Second value.
 * @returns {boolean} True when equal.
 */
function safeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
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
    "Access-Control-Allow-Headers": "X-Kula-Key, Authorization",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/**
 * Verify a Google ID token with Google's tokeninfo endpoint.
 * @param {string} token The ID token from Google Identity Services.
 * @param {string} clientId Expected audience.
 * @returns {Promise<string|null>} Lower-cased verified email, or null.
 */
async function googleEmail(token, clientId) {
  if (!token || !clientId) return null;
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`);
  if (!res.ok) return null;
  const claims = await res.json();
  if (claims.aud !== clientId) return null;
  if (String(claims.email_verified) !== "true") return null;
  return String(claims.email || "").toLowerCase() || null;
}

/**
 * Decide whether the caller may read a tree.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker bindings (TREES, ACCESS_KEYS, GOOGLE_CLIENT_ID).
 * @param {string} tree Tree folder name.
 * @returns {Promise<boolean>} True when access is granted.
 */
async function authorised(request, env, tree) {
  const key = request.headers.get("X-Kula-Key") || "";
  if (key) {
    const keys = String(env.ACCESS_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (keys.some((k) => safeEqual(k, key))) return true;
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "")?.[1];
  if (bearer) {
    const email = await googleEmail(bearer, env.GOOGLE_CLIENT_ID);
    if (!email) return false;
    const obj = await env.TREES.get(`${tree}/access.json`);
    if (!obj) return false;
    const rules = await obj.json().catch(() => ({}));
    const emails = (rules.emails || []).map((e) => String(e).toLowerCase());
    const domains = (rules.domains || []).map((d) => String(d).toLowerCase());
    return emails.includes(email) || domains.includes(email.split("@")[1] || "");
  }
  return false;
}

export default {
  /**
   * @param {Request} request Incoming request.
   * @param {Object} env Worker bindings.
   * @returns {Promise<Response>} The file, or an error response.
   */
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });

    const path = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, "");
    const [tree, ...rest] = path.split("/");
    const file = rest.join("/");
    // Only plain tree files: no traversal, and access.json is never served.
    if (!tree || !file || path.split("/").some((p) => p === ".." || p === "." || p === "") || file === "access.json") {
      return new Response("Not found", { status: 404, headers: cors });
    }
    if (!(await authorised(request, env, tree))) {
      return new Response("Access key or invited Google account required", { status: 401, headers: cors });
    }
    const obj = await env.TREES.get(`${tree}/${file}`);
    if (!obj) return new Response("Not found", { status: 404, headers: cors });
    const type = file.endsWith(".json") ? "application/json" : file.endsWith(".ics") ? "text/calendar" : "text/plain; charset=utf-8";
    return new Response(obj.body, { headers: { ...cors, "Content-Type": type, "Cache-Control": "private, no-store" } });
  },
};
