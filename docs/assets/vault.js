// Browser client for a KULA family vault (see worker/src/index.js).
//
// A *vault profile* (`.kulavault`) says where a vault is. It holds no secrets:
//   {"schema": "kula.vault-profile/1", "id": "smith", "label": "Smith family", "url": "https://…workers.dev"}

export const PROFILE_SCHEMA = "kula.vault-profile/1";

/**
 * @typedef {Object} VaultProfile
 * @property {string} id Folder name of the vault.
 * @property {string} label Name shown to the visitor.
 * @property {string} url Address of the vault Worker.
 */

/**
 * @typedef {Object} VaultListing
 * @property {string} label Vault name.
 * @property {"view"|"edit"} role What the password allows.
 * @property {{file: string, title: string, size: number, updated: string}[]} trees Trees in the vault.
 */

/**
 * Validate a vault profile from a file, `config.yml` or browser storage.
 *
 * @param {Object} obj Parsed profile.
 * @returns {VaultProfile} Clean profile.
 * @throws {Error} When it does not describe a vault.
 */
export function parseProfile(obj) {
  const id = String(obj?.id || "");
  let url = null;
  try { url = new URL(String(obj?.url || "")); } catch { /* reported below */ }
  const local = url && url.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id) || !url || (url.protocol !== "https:" && !local)) {
    throw new Error("That is not a KULA vault file.");
  }
  return { id, label: String(obj.label || id), url: url.href.replace(/\/+$/, "") };
}

/**
 * Turn a tree title into a file name the vault accepts.
 *
 * @param {string} title Tree title.
 * @returns {string} For example `smith-family.kula`.
 */
export function treeFileName(title) {
  const slug = String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "family-tree"}.kula`;
}

/**
 * Call the vault and turn refusals into messages fit to show.
 *
 * @param {VaultProfile} profile Vault to call.
 * @param {string} password Typed password (kept in memory only).
 * @param {string} path Tree file name, or "" for the listing.
 * @param {RequestInit} [init] Extra request options.
 * @param {typeof fetch} [fetcher] Replaceable for tests.
 * @returns {Promise<Object>} Parsed JSON answer.
 * @throws {Error} With a message for the visitor.
 */
async function call(profile, password, path, init = {}, fetcher = fetch) {
  const url = `${profile.url}/v/${profile.id}${path ? `/${path}` : ""}`;
  let res;
  try {
    res = await fetcher(url, { ...init, cache: "no-store", headers: { ...init.headers, "X-Kula-Password": encodeURIComponent(password) } });
  } catch {
    throw new Error("Could not reach the vault. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `The vault answered ${res.status}.`);
  if (!body) throw new Error("The vault sent something unreadable.");
  return body;
}

/**
 * @param {VaultProfile} profile Vault.
 * @param {string} password Password.
 * @param {typeof fetch} [fetcher] Replaceable for tests.
 * @returns {Promise<VaultListing>} Trees and the password's role.
 */
export function listVault(profile, password, fetcher) {
  return call(profile, password, "", {}, fetcher);
}

/**
 * @param {VaultProfile} profile Vault.
 * @param {string} password Password.
 * @param {string} file Tree file name.
 * @param {typeof fetch} [fetcher] Replaceable for tests.
 * @returns {Promise<Object>} The KULA bundle.
 */
export function readVaultTree(profile, password, file, fetcher) {
  return call(profile, password, encodeURIComponent(file), {}, fetcher);
}

/**
 * Add or replace a tree. Needs the editor password.
 *
 * @param {VaultProfile} profile Vault.
 * @param {string} password Password.
 * @param {string} file Tree file name.
 * @param {Object} bundle KULA bundle.
 * @param {typeof fetch} [fetcher] Replaceable for tests.
 * @returns {Promise<{file: string, replaced: boolean}>} Outcome.
 */
export function writeVaultTree(profile, password, file, bundle, fetcher) {
  return call(profile, password, encodeURIComponent(file), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle) }, fetcher);
}
