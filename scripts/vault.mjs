#!/usr/bin/env node
// Set up and manage KULA family vaults on Cloudflare R2. Run without arguments
// for the list of commands.
//
// Your owner profile is kept at ~/.kula/<profile>.json (override the folder with
// KULA_HOME). It records which Cloudflare account, bucket and Worker to use.
// It holds no passwords or API keys: account access comes from `wrangler login`
// (or CLOUDFLARE_API_TOKEN in the environment).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const workerDir = path.join(repo, "worker");
const home = process.env.KULA_HOME || path.join(os.homedir(), ".kula");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

const load = async (file) => import(`data:text/javascript;base64,${Buffer.from(fs.readFileSync(path.join(repo, file), "utf8")).toString("base64")}`);
const bundleLib = await load("docs/assets/bundle.js");
const vaultLib = await load("docs/assets/vault.js");
// These import each other, so they are loaded as files.
const vadyaarLib = await import(new URL("../docs/assets/vadyaar.js", import.meta.url));
const readingsLib = await import(new URL("../docs/assets/readings.js", import.meta.url));
const worker = await load("worker/src/index.js");
const avatarLib = await load("docs/assets/avatar.js");

const USAGE = `KULA family vaults

  node scripts/vault.mjs setup <vault-id> --label "Smith family"
      First run: create the bucket, deploy the Worker, make the first vault.
  node scripts/vault.mjs add <vault-id> --label "Smith family"
      Add another family's vault.
  node scripts/vault.mjs passwords <vault-id>
      Replace both passwords of a vault.
  node scripts/vault.mjs sync <vault-id> [export.kula]
      Publish a Google Sheet export (Kula menu, Export KULA file). Without a
      file, the newest *_KULA_*.kula in your Downloads folder is used.
  node scripts/vault.mjs build <file.kula> [out.kula]
      Check and complete a tree made elsewhere. Lineage, charts and the calendar
      are computed by SURYA VADYAAR when the tree is opened.
  node scripts/vault.mjs readings <file.kula | tree name> [--pid ID]
      Add AI chart readings with your local model (llama.cpp), using the engine
      from ../surya-vadyaar/dist (or VADYAAR_DIST). A .kula file is updated in
      place (original kept as .bak); upload it afterwards.
  node scripts/vault.mjs upload <vault-id> <file.kula | tree folder | tree name>
      Put a tree in a vault. A tree name such as "peru" means ~/.kula/trees/peru.
  node scripts/vault.mjs download <vault-id> <name.kula>
      Save a copy of a tree from the vault into the current folder.
  node scripts/vault.mjs check <file.kula>
      Report mistakes in a tree written by hand or by another program.
  node scripts/vault.mjs pack <tree folder> [out.kula]
      Make one .kula file from a tree folder, without uploading it.

Photos
  sync and upload add the pictures in private/photos/<vault-id>/ (gitignored) to the tree,
  matched by file name: D021.jpg, "D021 Vish.jpg" or "Full Name.jpg".

Options
  --photos DIR     another photo folder (also for build and pack)
  --profile NAME   owner profile to use (default: "default")
  --unlisted       do not list the vault on the website; share the .kulavault file instead
  --ask            type your own passwords instead of generating them
  --model NAME     local model to use (readings; default: the first one listed)
  --redo           replace readings that already exist
  --yes            do not ask for confirmation`;

/** @param {string[]} argv @returns {{_: string[], [key: string]: any}} Parsed arguments. */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--unlisted", "--ask", "--yes", "--redo"].includes(a)) out[a.slice(2)] = true;
    else if (a.startsWith("--")) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const profileName = args.profile || "default";
const profilePath = path.join(home, `${profileName}.json`);

/** @returns {Object|null} The saved owner profile. */
function readProfile() {
  return fs.existsSync(profilePath) ? JSON.parse(fs.readFileSync(profilePath, "utf8")) : null;
}

/** @param {Object} profile Owner profile to save. @returns {void} */
function writeProfile(profile) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(profilePath, `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600 });
}

/** @returns {Object} The owner profile; exits with advice when there is none. */
function requireProfile() {
  const p = readProfile();
  if (!p) throw new Error(`No profile at ${profilePath}. Run "setup" first.`);
  return p;
}

/**
 * Run wrangler from the worker folder.
 *
 * @param {string[]} argv Wrangler arguments.
 * @param {{capture?: boolean, accountId?: string}} [opts] `capture` returns output instead of showing it.
 * @returns {{ok: boolean, out: string}} Result.
 */
function wrangler(argv, opts = {}) {
  const direct = spawnSync("wrangler", ["--version"], { stdio: "ignore", shell: process.platform === "win32" }).status === 0;
  const env = { ...process.env };
  if (opts.accountId) env.CLOUDFLARE_ACCOUNT_ID = opts.accountId;
  const res = spawnSync(direct ? "wrangler" : "npx", direct ? argv : ["--yes", "wrangler", ...argv], {
    cwd: workerDir, env, encoding: "utf8", shell: process.platform === "win32",
    stdio: opts.capture ? ["inherit", "pipe", "pipe"] : "inherit",
  });
  return { ok: res.status === 0, out: `${res.stdout || ""}${res.stderr || ""}` };
}

/** @param {string} question @returns {Promise<string>} The typed answer. */
async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
}

/** @returns {string} A readable password such as `K7QM-2XWD-9RTB`. */
function generatePassword() {
  const chars = [...crypto.randomBytes(12)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return chars.match(/.{4}/g).join("-");
}

/** @param {string} kind "viewing" or "editing". @returns {Promise<string>} Password, typed or generated. */
async function choosePassword(kind) {
  if (!args.ask) return generatePassword();
  const text = await ask(`Choose the ${kind} password (10 characters or more): `);
  if (worker.normalisePassword(text).length < 10) throw new Error("That password is too short.");
  return text;
}

/**
 * Upload one file to the bucket.
 *
 * @param {Object} profile Owner profile.
 * @param {string} key Object key.
 * @param {string} file Local path.
 * @returns {void}
 */
function putObject(profile, key, file) {
  const res = wrangler(["r2", "object", "put", `${profile.bucket}/${key}`, "--file", file, "--content-type", "application/json", "--remote"], { accountId: profile.accountId, capture: true });
  if (!res.ok) throw new Error(`Upload failed:\n${res.out}`);
}

/**
 * Write a temporary JSON file, hand it to `use`, then delete it.
 *
 * @param {Object} value Contents.
 * @param {(file: string) => void} use Consumer.
 * @returns {void}
 */
function withTempJson(value, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-"));
  try {
    const file = path.join(dir, "data.json");
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    use(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Rewrite the `vaults:` block of docs/config.yml from the owner profile. */
function publishVaultList(profile) {
  const file = path.join(repo, "docs/config.yml");
  const listed = Object.entries(profile.vaults).filter(([, v]) => v.listed);
  const body = listed.length
    ? `vaults:\n${listed.map(([id, v]) => `  - id: ${id}\n    label: ${JSON.stringify(v.label)}\n    url: ${JSON.stringify(profile.url)}`).join("\n")}`
    : "vaults: []";
  const text = fs.readFileSync(file, "utf8");
  const next = text.replace(/# vaults:begin[\s\S]*?# vaults:end/, () => `# vaults:begin\n${body}\n# vaults:end`);
  if (next === text) return;
  fs.writeFileSync(file, next);
  console.log("Updated docs/config.yml. Commit and push it so the website shows the vault.");
}

/**
 * Create or re-key a vault: store its password hashes and write its profile file.
 *
 * @param {Object} profile Owner profile (updated and saved).
 * @param {string} id Vault id.
 * @param {string} label Vault name.
 * @param {boolean} listed Whether to list it on the website.
 * @returns {Promise<void>}
 */
async function makeVault(profile, id, label, listed) {
  const view = await choosePassword("viewing");
  const edit = await choosePassword("editing");
  if (worker.normalisePassword(view) === worker.normalisePassword(edit)) throw new Error("The two passwords must differ.");
  const salt = crypto.randomBytes(16).toString("hex");
  const access = { label, salt, view: await worker.hashPassword(salt, view), edit: await worker.hashPassword(salt, edit) };
  withTempJson(access, (file) => putObject(profile, `${id}/_access.json`, file));
  profile.vaults[id] = { label, listed };
  writeProfile(profile);
  const card = path.join(home, `${id}.kulavault`);
  fs.writeFileSync(card, `${JSON.stringify({ schema: vaultLib.PROFILE_SCHEMA, id, label, url: profile.url }, null, 2)}\n`);
  publishVaultList(profile);
  console.log(`
Vault "${label}" is ready. Passwords are shown once, so save them now:

  Viewing (give to family):   ${view}
  Editing (keep to editors):  ${edit}

Connection file (no secrets, safe to send): ${card}
`);
}

/** @param {string} id @returns {string} The id, or an error when it is not usable. */
function checkId(id) {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id || "")) throw new Error("Give a vault id in lower-case letters, digits and dashes, for example: smith");
  return id;
}

/** Sign in, create the bucket, deploy the Worker and make the first vault. */
async function setup() {
  const id = checkId(args._[1]);
  if (!wrangler(["whoami"], { capture: true }).ok) wrangler(["login"]);
  const who = wrangler(["whoami"], { capture: true });
  const email = /associated with the email (\S+?)\.?\s/.exec(who.out)?.[1] || "(API token)";
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || /\b[0-9a-f]{32}\b/.exec(who.out)?.[0];
  if (!accountId) throw new Error(`Could not tell which Cloudflare account is signed in:\n${who.out}`);
  console.log(`Cloudflare account: ${email} (${accountId})`);
  if (!args.yes && !/^y/i.test(await ask("Use this account? [y/N] "))) throw new Error('Stopped. Run "wrangler login" with the right account.');

  const old = readProfile();
  const profile = { accountId, bucket: "kula-vault", worker: "kula-vault", url: old?.url || "", vaults: old?.vaults || {} };
  const made = wrangler(["r2", "bucket", "create", profile.bucket], { accountId, capture: true });
  if (!made.ok && !/already exists|10004/i.test(made.out)) {
    throw new Error(`Could not create the bucket. If R2 is not switched on yet, open the Cloudflare dashboard, choose R2 and add a payment card.\n${made.out}`);
  }
  const dep = wrangler(["deploy"], { accountId, capture: true });
  console.log(dep.out);
  const url = /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(dep.out)?.[0];
  if (!dep.ok || !url) throw new Error("The Worker did not deploy. See the messages above.");
  profile.url = url;
  writeProfile(profile);
  if (profile.vaults[id]) {
    publishVaultList(profile);
    console.log(`Worker updated. Vault "${id}" already exists; use "passwords ${id}" to re-key it.`);
    return;
  }
  await makeVault(profile, id, args.label || id, !args.unlisted);
}

/** UUID v5 (SHA-1) so packing again gives the same person the same uid. */
function uuid5(name, namespace = "6ba7b811-9dad-11d1-80b4-00c04fd430c8") {
  const h = crypto.createHash("sha1").update(Buffer.from(namespace.replace(/-/g, ""), "hex")).update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/**
 * Check a `.kula` file made elsewhere and complete what the app can work out.
 * Vedic data and the calendar are not added: SURYA VADYAAR computes them when
 * the tree is opened.
 *
 * @param {string} file Path to the `.kula` file.
 * @returns {{name: string, bundle: Object}} Completed bundle.
 */
function buildKula(file) {
  const source = JSON.parse(fs.readFileSync(file, "utf8"));
  if (source.schema !== bundleLib.BUNDLE_SCHEMA) throw new Error("That is not a .kula file.");
  if (!source.tree?.people || !source.tree?.families) throw new Error(bundleLib.validateTree(source.tree).join("\n"));
  const problems = bundleLib.validateTree(source.tree);
  if (problems.length) console.warn(`Check these (continuing):\n- ${problems.join("\n- ")}`);
  const tree = bundleLib.normalizeTree(source.tree);
  return { name: vaultLib.treeFileName(tree.title), bundle: bundleLib.makeBundle({ tree }) };
}

/**
 * Put the hand-kept times and tithis of a tree folder's overrides file on the
 * people they belong to.
 *
 * @param {string} dir Tree folder.
 * @param {Object} tree Tree data, modified in place.
 * @returns {void}
 */
function applyOverrides(dir, tree) {
  const file = path.join(dir, "panchang-overrides.json");
  if (!fs.existsSync(file)) return;
  const people = JSON.parse(fs.readFileSync(file, "utf8")).people || {};
  const keys = ["birth_time", "death_time", "birth_nakshatra", "birth_masa", "death_tithi", "death_paksha", "death_masa", "include", "location"];
  for (const person of tree.people) {
    const found = people[person.id];
    if (!found) continue;
    const ritual = Object.fromEntries(keys.filter((k) => found[k] !== undefined && found[k] !== "").map((k) => [k, found[k]]));
    if (Object.keys(ritual).length) person.ritual = { ...person.ritual, ...ritual };
  }
}

/** @param {string} source `.kula` file, tree folder or private tree name. @returns {{name: string, bundle: Object}} Bundle to upload. */
function readSource(source) {
  const named = path.join(home, "trees", source || "");
  const full = source && !fs.existsSync(source) && fs.existsSync(named) ? named : path.resolve(source || "");
  if (!source || !fs.existsSync(full)) throw new Error(`Not found: ${source || "(nothing given)"}`);
  if (!fs.statSync(full).isDirectory()) return buildKula(full);
  const tree = JSON.parse(fs.readFileSync(path.join(full, "tree.json"), "utf8"));
  const key = path.basename(full);
  for (const p of tree.people) p.uid ||= uuid5(`${key}:person:${p.id}`);
  for (const f of tree.families) f.uid ||= uuid5(`${key}:family:${f.id}`);
  applyOverrides(full, tree);
  return { name: vaultLib.treeFileName(tree.title || key), bundle: bundleLib.makeBundle({ tree }) };
}

/**
 * Add the face photos of a folder to a tree, matched by file name.
 *
 * @param {Object} tree Tree data, modified in place.
 * @param {string} [id] Vault whose folder under private/photos (gitignored) is the default.
 * @returns {void}
 */
function addPhotos(tree, id) {
  const dir = args.photos ? path.resolve(args.photos) : id && path.join(repo, "private", "photos", id);
  if (!dir || !fs.existsSync(dir)) {
    if (args.photos) throw new Error(`No photo folder at ${dir}.`);
    return;
  }
  const matched = new Map();
  for (const name of fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort()) {
    const person = avatarLib.matchPhoto(name, tree.people.filter((p) => !p.hidden));
    if (person) matched.set(path.join(dir, name), person);
    else console.warn(`No single person matches the photo ${name}.`);
  }
  if (!matched.size) return;
  const res = spawnSync("uv", ["run", "--project", repo, "python", path.join(here, "shrink_photo.py"), ...matched.keys()], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] });
  if (res.status !== 0) throw new Error("Could not prepare the photos. Is uv installed?");
  const small = JSON.parse(res.stdout);
  for (const [file, person] of matched) if (small[file]) person.avatar = small[file];
  console.log(`${Object.keys(small).length} photo(s) added from ${dir}.`);
}

/**
 * The most recent Sheet export in a Downloads folder.
 *
 * @returns {string} Path to the newest `*_KULA_*.kula`.
 */
function newestExport() {
  const dirs = [process.env.KULA_DOWNLOADS, path.join(os.homedir(), "Downloads")];
  // On Windows Subsystem for Linux the browser saves on the Windows side.
  if (fs.existsSync("/mnt/c/Users")) {
    for (const user of fs.readdirSync("/mnt/c/Users")) dirs.push(path.join("/mnt/c/Users", user, "Downloads"));
  }
  const found = [];
  for (const dir of dirs.filter(Boolean)) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (/_KULA_.*\.kula$/i.test(f)) found.push({ file: path.join(dir, f), time: fs.statSync(path.join(dir, f)).mtimeMs });
      }
    } catch { /* folder missing or not ours to read */ }
  }
  if (!found.length) throw new Error("No Sheet export found in Downloads. In the Sheet choose Kula, Export KULA file, download it, then run this again (or give the file name).");
  return found.sort((a, b) => b.time - a.time)[0].file;
}

/**
 * Put a bundle in a vault, first copying the version it replaces to `history/`.
 *
 * @param {Object} profile Owner profile.
 * @param {string} id Vault id.
 * @param {string} name Tree file name.
 * @param {Object} bundle KULA bundle.
 * @param {(old: Object) => Promise<void>} [review] Called with the bundle being
 *   replaced, before anything is written. It may change `bundle` or throw.
 * @returns {Promise<void>}
 */
async function storeTree(profile, id, name, bundle, review) {
  const key = `${profile.bucket}/${id}/trees/${name}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kula-"));
  try {
    const old = path.join(dir, "old.kula");
    const res = wrangler(["r2", "object", "get", key, "--file", old, "--remote"], { accountId: profile.accountId, capture: true });
    if (res.ok) {
      if (review) await review(JSON.parse(fs.readFileSync(old, "utf8")));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      putObject(profile, `${id}/history/${name.replace(/\.kula$/, "")}.${stamp}.kula`, old);
      console.log("The previous copy is kept in the vault's history folder.");
    } else if (!/does not exist/i.test(res.out)) {
      throw new Error(`Could not check the vault before uploading:\n${res.out}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  withTempJson(bundle, (file) => putObject(profile, `${id}/trees/${name}`, file));
  console.log(`Uploaded ${name} to "${profile.vaults[id].label}" (${bundle.tree.people.length} people).`);
}

/** @returns {Promise<{url: string, model: string}>} The local chat endpoint and model. */
async function localModel() {
  const host = (process.env.LLAMA_HOST || "http://127.0.0.1:8080").replace(/\/+$/, "");
  const base = /^https?:/.test(host) ? host : `http://${host}`;
  let listed;
  try {
    listed = await (await fetch(`${base}/v1/models`)).json();
  } catch {
    throw new Error(`No model server at ${base}. Start llama.cpp, or set LLAMA_HOST.`);
  }
  const model = args.model || listed.data?.[0]?.id;
  if (!model) throw new Error("The model server lists no models.");
  return { url: `${base}/v1/chat/completions`, model };
}

/**
 * The SURYA VADYAAR engine and city list from a built checkout next to this
 * one, or from VADYAAR_DIST.
 *
 * @returns {Promise<{engine: Object, cities: Object}>} The priest.
 */
async function localVadyaar() {
  const dist = path.resolve(process.env.VADYAAR_DIST || path.join(repo, "..", "surya-vadyaar", "dist"));
  const file = path.join(dist, "lib", "vadyaar-engine.js");
  if (!fs.existsSync(file)) throw new Error(`No engine at ${file}. Run "npm run build" in surya-vadyaar, or set VADYAAR_DIST.`);
  const engine = await import(pathToFileURL(file).href);
  return { engine, cities: JSON.parse(fs.readFileSync(path.join(dist, "data", "cities.json"), "utf8")) };
}

/**
 * Add readings to a tree with the local model.
 *
 * @param {Object} tree Tree data, modified in place.
 * @returns {Promise<void>}
 */
async function addReadings(tree) {
  const priest = await localVadyaar();
  const { url, model } = await localModel();
  console.log(`Model: ${model}`);
  const provider = { id: "local", name: "The local model", baseUrl: url.replace(/\/chat\/completions$/, ""), model, apiKey: "" };
  const { members } = vadyaarLib.readFamily(priest, tree);
  const { written, failed } = await readingsLib.writeReadings(priest.engine, tree, members, provider, { pid: args.pid, redo: args.redo, log: console.log });
  console.log(`${written} reading(s) written.`);
  if (failed) console.warn(`${failed} were not written (see above). Run the same command again to retry.`);
}

const commands = {
  setup,
  async readings() {
    const source = args._[1] || "";
    const named = path.join(home, "trees", source, "tree.json");
    if (source && !fs.existsSync(source) && fs.existsSync(named)) {
      const tree = JSON.parse(fs.readFileSync(named, "utf8"));
      await addReadings(tree);
      fs.writeFileSync(named, JSON.stringify(tree, null, 2), { mode: 0o600 });
      console.log(`Now publish them: node scripts/vault.mjs upload <vault-id> ${source}`);
      return;
    }
    const file = path.resolve(source);
    if (!source || !fs.existsSync(file)) throw new Error("Give a .kula file or a private tree name.");
    const { bundle } = buildKula(file);
    await addReadings(bundle.tree);
    if (!fs.existsSync(`${file}.bak`)) fs.copyFileSync(file, `${file}.bak`);
    fs.writeFileSync(file, JSON.stringify(bundle, null, 2), { mode: 0o600 });
    console.log(`Saved ${file}. Publish it: node scripts/vault.mjs upload <vault-id> ${file}`);
  },
  async sync() {
    const id = checkId(args._[1]);
    const profile = requireProfile();
    if (!profile.vaults[id]) throw new Error(`No vault "${id}" in ${profilePath}.`);
    const file = path.resolve(args._[2] || newestExport());
    if (!fs.existsSync(file)) throw new Error(`Not found: ${file}`);
    console.log(`Using ${file} (saved ${fs.statSync(file).mtime.toLocaleString()})`);
    const { name, bundle } = buildKula(file);
    addPhotos(bundle.tree, id);
    let replaced = false;
    await storeTree(profile, id, name, bundle, async (old) => {
      replaced = true;
      const was = old.tree.people.length;
      const now = bundle.tree.people.length;
      console.log(`People: ${was} in the vault, ${now} now.`);
      if (now < was && !args.yes && !/^y/i.test(await ask(`${was - now} people would disappear. Upload anyway? [y/N] `))) {
        throw new Error("Stopped. Nothing was uploaded.");
      }
      bundleLib.carryOver(old.tree, bundle.tree);
    });
    if (!replaced) console.log(`This is a new tree in the vault. If you meant to replace one, check the title in the Sheet (Kula, Name this tree).`);
  },
  async add() {
    const id = checkId(args._[1]);
    const profile = requireProfile();
    if (profile.vaults[id]) throw new Error(`Vault "${id}" already exists.`);
    await makeVault(profile, id, args.label || id, !args.unlisted);
  },
  async passwords() {
    const id = checkId(args._[1]);
    const profile = requireProfile();
    const v = profile.vaults[id];
    if (!v) throw new Error(`No vault "${id}" in ${profilePath}.`);
    await makeVault(profile, id, args.label || v.label, args.unlisted ? false : v.listed);
  },
  async upload() {
    const id = checkId(args._[1]);
    const profile = requireProfile();
    if (!profile.vaults[id]) throw new Error(`No vault "${id}" in ${profilePath}.`);
    const { name, bundle } = readSource(args._[2]);
    addPhotos(bundle.tree, id);
    await storeTree(profile, id, name, bundle, async (old) => bundleLib.carryOver(old.tree, bundle.tree));
  },
  async download() {
    const id = checkId(args._[1]);
    const profile = requireProfile();
    const name = path.basename(args._[2] || "");
    if (!name.endsWith(".kula")) throw new Error("Give the tree file name, for example smith.kula");
    const out = path.resolve(name);
    const res = wrangler(["r2", "object", "get", `${profile.bucket}/${id}/trees/${name}`, "--file", out, "--remote"], { accountId: profile.accountId, capture: true });
    if (!res.ok) throw new Error(`Download failed:\n${res.out}`);
    console.log(`Saved ${out}`);
  },
  async check() {
    const file = path.resolve(args._[1] || "");
    let obj;
    try {
      obj = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      throw new Error(`Cannot read ${args._[1] || "(no file given)"} as JSON: ${err.message}`);
    }
    if (obj.schema !== bundleLib.BUNDLE_SCHEMA) throw new Error(`The file needs "schema": "${bundleLib.BUNDLE_SCHEMA}" at the top.`);
    const problems = bundleLib.validateTree(obj.tree);
    if (problems.length) throw new Error(`${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    console.log(`OK: ${obj.tree.people.length} people, ${obj.tree.families.length} families.`);
  },
  async build() {
    const file = path.resolve(args._[1] || "");
    if (!args._[1] || !fs.existsSync(file)) throw new Error("Give the .kula file to build.");
    const { name, bundle } = buildKula(file);
    addPhotos(bundle.tree);
    const out = path.resolve(args._[2] || name.replace(/\.kula$/, ".built.kula"));
    fs.writeFileSync(out, JSON.stringify(bundle), { mode: 0o600 });
    console.log(`Wrote ${out} (${bundle.tree.people.length} people).`);
  },
  async pack() {
    const { name, bundle } = readSource(args._[1]);
    addPhotos(bundle.tree);
    const out = path.resolve(args._[2] || name);
    fs.writeFileSync(out, JSON.stringify(bundle), { mode: 0o600 });
    console.log(`Wrote ${out} (${bundle.tree.people.length} people).`);
  },
};

const command = commands[args._[0]];
if (!command) {
  console.log(USAGE);
  process.exitCode = args._[0] ? 1 : 0;
} else {
  try {
    await command();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
