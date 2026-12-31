import { layoutTree } from "./layout.js?v=10";
import { layoutOutline, outlineHTML } from "./list.js?v=10";
import { layoutWheel, wheelHTML, wheelLegendHTML, spotlightIds } from "./wheel.js?v=13";
import { relationship, sentenceFor, familyLine, descendantBranch } from "./relate.js?v=9";
import { loadVadyaar, vadyaarUrl, readFamily, canCast, yearFeed, feedIndex, loadViews, openVadyaar, DEFAULT_URL } from "./vadyaar.js?v=2";
import { parseGedcom, toGedcom } from "./gedcom.js?v=2";
import { makeBundle, readBundle, renamePerson, BUNDLE_SCHEMA } from "./bundle.js?v=6";
import { safeAvatar, matchPhoto, shrinkPhoto } from "./avatar.js?v=2";
import { parseProfile, treeFileName, listVault, readVaultTree, writeVaultTree } from "./vault.js?v=1";
import { createPanchang, listHTML as panchangListHTML, KIND_ORDER, KIND_LABELS } from "./panchang.js?v=9";

const DEFAULTS = {
  site: { title: "Family Tree", subtitle: "", intro: "", footer: "", default_person: "home", repo: "" },
  theme: { preset: "", mode: "auto", colors: { light: {}, dark: {} } },
  fonts: { heading: "Roboto", body: "Roboto", load_from_google: false },
  layout: {
    default_view: "tree", orientation: "vertical", generations_up: 4, generations_down: 4,
    card_width: 188, card_height: 84, gap_x: 26, gap_y: 92, corner_radius: 16,
    connector_style: "angular", show_years: true, show_places: true, show_child_counts: true,
  },
  narratives: { enabled: true, section_title: "Stories" },
  auth: {
    google: { client_id: "", allowed_domains: [], people: {}, auto_me: true },
  },
  text: {
    search_placeholder: "Find a family member…", tree_tab: "Tree", people_tab: "Everyone",
    stories_tab: "Stories", set_me: "This is me", view_tree: "Tree",
    panchang_tab: "Calendar",
    view_vertical: "Vertical", view_horizontal: "Horizontal", view_list: "List", view_wheel: "Wheel",
    tagged_people: "Tagged relatives",
    read_story: "Read story", back: "Back",
  },
  vadyaar: { url: DEFAULT_URL, dev_url: "" },
  presets: {},
};

// Each tree remembers who the visitor said they are.
const ME_KEY = "family-tree:me:v2";
const AUTH_KEY = "family-tree:google";
const RECENT_KEY = "kula:recent-links";
const VAULTS_KEY = "kula:vaults";
/**
 * localStorage that never throws: private windows and blocked site data make
 * every access raise, which must not stop the app from starting.
 */
const store = {
  /** @param {string} key @returns {string|null} Stored value or null. */
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  /** @param {string} key @param {string} value @returns {void} */
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  },
  /** @param {string} key @returns {void} */
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  },
};
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function merge(base, extra) {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return extra ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = base && typeof base[k] === "object" && !Array.isArray(base[k]) && v && typeof v === "object" && !Array.isArray(v)
      ? merge(base[k], v)
      : v;
  }
  return out;
}

let CFG = DEFAULTS;
let DATA = null;
let IDX = null;
// SURYA VADYAAR, the family priest: { engine, cities, url }, or null when it
// could not be loaded. FAMILY is the open tree as the engine reads it.
let PRIEST = null;
let FAMILY = null;
let PANCHANG = null;
const state = {
  focus: null, view: "tree", orientation: "vertical", selected: null, layout: null,
  k: 1, x: 0, y: 0, rotate: 0, meId: null, auth: null, authError: null, authMe: false,
  tree: null, trees: [],
  // The unlocked family vault: {profile, password, role, label, trees}. Memory only.
  vault: null,
  // List view: collapsed person ids and the generation last jumped to.
  collapsed: new Set(), listGen: null,
  // Wheel view: paternal / maternal / null Vedic lineage trace.
  lineage: null,
  // Wheel view: the scale the last fit chose, so a resize can tell an
  // untouched wheel (refit) from a zoomed one (just recentre).
  wheelFitK: null,
  spot: null,
  // Tree/List focus: the person whose line is kept at full strength.
  lineFocus: null,
};
let googleReady = false;
let eventsBound = false;

const el = {
  viewport: () => $("#viewport"),
  canvas: () => $("#canvas"),
  cards: () => $("#cards"),
  links: () => $("#links"),
  panel: () => $("#panel"),
};

// ---------- Boot ----------

async function boot() {
  const cfgText = await fetch("config.yml", { cache: "no-cache" })
    .then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const userCfg = cfgText && window.jsyaml ? window.jsyaml.load(cfgText) : {};
  CFG = merge(DEFAULTS, userCfg || {});

  window.removeEventListener("hashchange", route);
  window.addEventListener("hashchange", route);
  applyTheme();
  bindTopbar();
  bindPicker();

  // Nothing is preloaded: a tree opens only when the visitor asks for one,
  // either by following a link that names it (?tree=… or #/tree?tree=…) or by
  // choosing one on the picker.
  const wanted = requestedTree();
  if (!wanted || parseHash().route === "open") {
    initAuth();
    showPicker();
    return;
  }
  await openTree(wanted, { fromLink: true });
}

// ---------- Open trees ----------
// No tree ships with the app: state.trees holds only what the visitor opened
// from a link, a file or a vault.

function treeById(id) {
  return state.trees.find((t) => t.id === id) || null;
}

/**
 * Work out which tree the visitor asked for, from `?tree=` or the hash.
 *
 * @returns {Object|null} A registered tree entry, or null when none was named
 *   (or the value is not an http(s) link).
 */
function requestedTree() {
  const hashParams = parseHash().params;
  const search = new URLSearchParams(location.search);
  const want = (hashParams.tree || search.get("tree") || "").trim();
  if (!want) return null;
  const known = treeById(want);
  if (known) return known;
  const link = parseTreeLink(want);
  if (!link) return null;
  return registerRemoteTree(link);
}

/**
 * Normalise a tree link: a `.kula` file, a `tree.json`, or a folder holding one.
 *
 * @param {string} raw Text typed or passed by the visitor.
 * @returns {{href: string, base: string}|null} Parsed link, or null when unusable.
 */
function parseTreeLink(raw) {
  let u;
  try { u = new URL(String(raw || "").trim(), location.href); } catch { return null; }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
  u.hash = "";
  if (!/\.(json|kula)$/i.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/+$/, "")}/tree.json`;
  const path = u.href.split("?")[0];
  return { href: u.href, base: path.slice(0, path.lastIndexOf("/")) };
}

/**
 * Register (or reuse) a tree that lives at a link.
 *
 * @param {{href: string, base: string}} link Parsed link.
 * @returns {Object} The tree entry.
 */
function registerRemoteTree(link) {
  const id = `link:${link.href}`;
  let tree = treeById(id);
  if (!tree) {
    const host = new URL(link.href).hostname;
    tree = { id, kind: "json", href: link.href, base: link.base, label: host, title: host, subtitle: "Opened from a link", remote: true };
    state.trees.push(tree);
  }
  return tree;
}

/**
 * The `tree` URL parameter that reopens the current tree, or "" when it
 * cannot be reopened from a link (a file on this device).
 *
 * @returns {string} The link of a remote tree, or "".
 */
function treeParam() {
  const tree = treeById(state.tree);
  if (!tree || tree.kind === "local") return "";
  return tree.remote ? tree.href : "";
}

/**
 * Show the open tree's name in the top bar; clicking it returns to the picker.
 *
 * @returns {void}
 */
function renderTreeSelector() {
  const chip = $("#tree-chip");
  if (!chip) return;
  const tree = treeById(state.tree);
  if (!tree || !DATA) {
    chip.hidden = true;
    return;
  }
  chip.hidden = false;
  $("#tree-chip-title").textContent = DATA.title || tree.title || tree.label;
  $("#tree-chip-sub").textContent = DATA.subtitle || tree.subtitle || "";
  const generated = DATA.generated_at;
  chip.title = generated ? `Choose a different family tree · data from ${formatUpdated(generated)}` : "Choose a different family tree";
}

/** @returns {Object|null} Google sign-in settings, or null when sign-in is off. */
function treeAuth() {
  const google = CFG.auth?.google;
  return google?.client_id ? google : null;
}

/**
 * Open a tree: reset the view state, load it, and show it. On failure the
 * picker is shown again with the reason, so a bad link never strands the visitor.
 *
 * @param {Object} tree Tree entry from `state.trees`.
 * @param {{fromLink?: boolean}} [opts] `fromLink` when the page was opened with the tree named in the URL.
 * @returns {Promise<void>}
 */
async function openTree(tree, opts = {}) {
  state.focus = null;
  state.selected = null;
  state.layout = null;
  state.collapsed.clear();
  state.listGen = null;
  $("#loading").hidden = false;
  document.querySelector(".app").dataset.view = "loading";
  for (const id of ["open", "tree", "people", "stories", "story", "panchang"]) $(`#view-${id}`).hidden = true;
  try {
    await loadTree(tree.id);
  } catch (err) {
    initAuth();
    showPicker(err?.message || "Could not open that tree.", { keepUrl: opts.fromLink });
    return;
  }
  if (tree.remote) rememberRecent(tree);
}

async function loadTree(id) {
  const tree = treeById(id);
  if (!tree) throw new Error(`Unknown tree ${id}`);
  state.tree = id;

  DATA = (await fetchTreeBundle(tree)).data;
  IDX = buildIndex(DATA);
  await callPriest();

  finishBoot();
}

/**
 * Hand the open tree to SURYA VADYAAR for its Vedic roots, charts and calendar.
 * The tree still opens, without them, when the engine cannot be reached.
 *
 * @returns {Promise<void>}
 */
async function callPriest() {
  FAMILY = null;
  const url = vadyaarUrl(CFG.vadyaar, location);
  try {
    PRIEST ||= await loadVadyaar(url);
    FAMILY = readFamily(PRIEST, DATA);
  } catch (err) {
    console.warn("SURYA VADYAAR is not available:", err);
  }
  // Marks for the outline; not enumerable, so Save never writes it.
  for (const p of DATA.people) {
    if (canCast(FAMILY?.members.get(p.id))) Object.defineProperty(p, "hasChart", { value: true, configurable: true });
  }
  const family = FAMILY;
  PANCHANG = createPanchang({
    fetchJson: (file) => Promise.resolve(yearFeed(PRIEST.engine, Number(/(\d{4})\.json$/.exec(file)[1]), family, ritualPlace())),
    basePath: "",
    personFor: (pid) => IDX.people[pid],
    displayName,
    yearsText,
    formatDate,
  });
  PANCHANG.useIndex(family ? feedIndex(new Date().getFullYear()) : null);
}

/** @returns {Object} Where this tree's days are reckoned: config.yml's `ritual_place`, else Chennai. */
function ritualPlace() {
  const at = CFG.vadyaar?.ritual_place;
  if (!at?.timezone) return PRIEST.engine.DEFAULT_RITUAL_PLACE;
  return { name: at.name || "", lat: at.latitude, lon: at.longitude, elevation: at.elevation_m || 0, timeZone: at.timezone };
}

/**
 * Read a tree from wherever it lives.
 *
 * @param {Object} tree Tree entry (`kind` is "json" or "local").
 * @returns {Promise<{data: Object}>} Parsed data.
 * @throws {Error} When the file is missing or is not a family tree.
 */
async function fetchTreeBundle(tree) {
  if (tree.kind === "local") return { data: tree.data };
  let res;
  try {
    res = await fetch(tree.href, { cache: "no-cache" });
  } catch {
    throw new Error("Could not reach that link. Check the address, or ask the owner to allow this site (CORS).");
  }
  if (!res.ok) throw new Error(`Could not load the tree (${res.status}). Check the link.`);
  let parsed;
  try { parsed = await res.json(); } catch { throw new Error("That link did not return a KULA tree."); }
  return readBundle(parsed);
}

function finishBoot() {
  const chosen = chosenMe();
  state.meId = chosen || null;
  state.authMe = false;
  state.auth = readStoredAuth();
  const google = treeAuth();
  if (!google?.client_id) {
    state.auth = null;
  } else if (state.auth?.email) {
    state.auth.pid = mappedPersonId(google, state.auth.email);
    // The visitor's own choice, even "nobody", outranks the sign-in.
    if (chosen === undefined && google.auto_me !== false && state.auth.pid) {
      state.meId = state.auth.pid;
      state.authMe = true;
    }
  }
  const narrow = window.innerWidth <= 640;
  state.view = narrow ? "list" : (CFG.layout.default_view || "tree");
  if (!["tree", "list", "wheel"].includes(state.view)) state.view = "tree";
  state.orientation = CFG.layout.orientation === "horizontal" ? "horizontal" : "vertical";

  renderTreeSelector();
  $("#save-vault").hidden = state.vault?.role !== "edit";
  applyTheme();
  applyText();
  bindEvents();
  initAuth();
  if (parseHash().route === "open") {
    // Arrived from the picker: point the address bar at the tree just opened.
    const param = treeParam();
    history.replaceState(null, "", `#/tree${param ? `?tree=${encodeURIComponent(param)}` : ""}`);
  }
  route();
  renderGenerationsRail();
  $("#loading").hidden = true;
  document.querySelector(".app").dataset.view = "ready";

  if (PANCHANG.available) {
    // Computing two years takes a moment: let the tree paint first.
    setTimeout(() => {
      PANCHANG.prefetchAll().then(() => {
        if (!IDX) return; // the visitor went back to the picker meanwhile
        if (state.selected) selectPerson(state.selected);
        if (parseHash().route === "panchang") renderPanchang();
      });
    }, 300);
  }
}

function buildIndex(data) {
  const people = {};
  for (const p of data.people) people[p.id] = p;
  const families = {};
  for (const f of data.families) families[f.id] = f;
  const notes = {};
  for (const n of data.notes) notes[n.id] = n;
  const stories = data.notes.filter((n) => n.is_story);
  stories.sort((a, b) => (b.updated || "").localeCompare(a.updated || "") || (a.id < b.id ? -1 : 1));
  const generations = data.generations || [];
  return { people, families, notes, stories, generations };
}

function renderGenerationsRail() {
  const rail = $("#gen-rail");
  if (!rail) return;
  if (state.view === "wheel") {
    rail.hidden = true;
    return;
  }
  // The list only offers generations that actually appear beneath the current
  // root, so a disconnected branch's letter cannot become a dead button.
  const gens = state.view === "list" && IDX
    ? [...new Set((layoutOutline(IDX, state.focus, {})?.rows || [])
      .map((row) => row.generation).filter(Boolean))].sort()
    : IDX?.generations || [];
  if (!gens.length) {
    rail.hidden = true;
    return;
  }
  rail.hidden = false;
  // In the tree the active generation follows the focus. In the list the
  // visitor can jump to any generation without re-rooting, so remember the
  // generation they last chose.
  const activeGen = (state.view === "list" && state.listGen)
    || IDX.people[state.focus]?.generation || "";
  rail.innerHTML = gens
    .map((gen) => `<button type="button" data-gen="${esc(gen)}" class="${gen === activeGen ? "active" : ""}" aria-label="Jump to generation ${esc(gen)}">${esc(gen)}</button>`)
    .join("");
}

function focusGeneration(gen) {
  const candidates = DATA.people.filter((p) => !p.hidden && p.generation === gen);
  if (!candidates.length) return;
  // Prefer someone related to the current focus, otherwise the first visible person.
  let pick = candidates.find((p) => p.id === state.focus);
  if (!pick && state.focus) {
    const current = IDX.people[state.focus];
    if (current?.generation === gen) {
      pick = current;
    }
  }
  if (!pick) {
    const home = defaultFocus();
    pick = candidates.find((p) => p.id === home) || candidates[0];
  }
  go("tree", pick.id, { v: state.view, o: state.orientation, l: state.lineage });
}

// In the list the whole family is already shown, so a generation button expands
// any collapsed ancestors above that generation and scrolls to the first row.
function jumpToGeneration(gen) {
  if (state.view !== "list") return focusGeneration(gen);
  state.listGen = gen;
  const full = layoutOutline(IDX, state.focus, {});
  const target = full?.rows.find((row) => row.generation === gen);
  if (!target) {
    renderGenerationsRail();
    return;
  }
  for (const id of target.ancestors || []) state.collapsed.delete(id);
  renderListStage(state.focus, { preserveScroll: true });
  const row = document.querySelector(`#list-stage .outline-row[data-row-key="${CSS.escape(String(target.key))}"]`);
  if (row) {
    row.scrollIntoView({ block: "center" });
    row.classList.add("gen-flash");
    setTimeout(() => row.classList.remove("gen-flash"), 1800);
  }
  renderGenerationsRail();
}

function applyTheme() {
  const root = document.documentElement;
  const dark = CFG.theme.mode === "dark" || (CFG.theme.mode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const mode = dark ? "dark" : "light";
  root.dataset.mode = mode;
  const preset = CFG.presets?.[CFG.theme.preset] || {};
  const palette = { ...(preset[mode] || {}), ...((CFG.theme.colors || {})[mode] || {}) };
  for (const [key, value] of Object.entries(palette)) {
    root.style.setProperty(`--${key.replace(/_/g, "-")}`, value);
  }
  root.style.setProperty("--font-heading", `"${CFG.fonts.heading}", system-ui, sans-serif`);
  root.style.setProperty("--font-body", `"${CFG.fonts.body}", system-ui, sans-serif`);
  root.style.setProperty("--card-radius", `${CFG.layout.corner_radius}px`);
  renderAuth();
}

function applyText() {
  const { site, text, narratives } = CFG;
  const tree = treeById(state.tree);
  const treeTitle = DATA?.title || tree?.title || site.title;
  const treeSubtitle = DATA?.subtitle || tree?.subtitle || site.subtitle || "";
  document.title = `${treeSubtitle ? `${treeTitle} · ${treeSubtitle}` : treeTitle} · KULA by ClarityPath`;
  $("#search").placeholder = text.search_placeholder;
  $("#tab-tree").textContent = text.tree_tab;
  $("#tab-people").textContent = text.people_tab;
  $("#tab-stories").textContent = narratives.section_title || text.stories_tab;
  $("#tab-stories").hidden = !(narratives.enabled && IDX.stories.length);
  $("#tab-panchang").textContent = text.panchang_tab || "Calendar";
  $("#tab-panchang").hidden = !PANCHANG?.available;
  $("#panchang-heading").textContent = CFG.panchang?.name || text.panchang_tab || "Calendar";
  $("#stories-heading").textContent = narratives.section_title || text.stories_tab;
  const views = $$("#view-switch button");
  views[0].textContent = text.view_tree || "Tree";
  views[1].textContent = text.view_list || "List";
  views[2].textContent = text.view_wheel || "Wheel";
  const orientations = $$("#orientation-switch button");
  orientations[0].textContent = text.view_vertical;
  orientations[1].textContent = text.view_horizontal;
  const visible = DATA.people.filter((p) => !p.hidden).length;
  const counts = DATA.counts || {};
  $("#footer").innerHTML = `<span>${esc(site.footer || "")}</span>
    <span class="counts"> · ${visible} people${counts.hidden_living ? ` (${counts.hidden_living} private)` : ""} · ${counts.families} families${IDX.stories.length ? ` · ${IDX.stories.length} stories` : ""}</span>`;
  if (site.intro) $("#people-heading").title = site.intro;
  refreshMeChip();
}

// ---------- Tree picker, family vaults, local files, GEDCOM ----------

/**
 * Recent links opened in this browser. Links only: passwords and tree
 * contents are never written to storage.
 *
 * @returns {{href: string, label: string}[]} Most recent first.
 */
function readRecents() {
  try {
    const list = JSON.parse(store.get(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((r) => typeof r?.href === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

/**
 * @param {Object} tree A remote tree entry that just opened successfully.
 * @returns {void}
 */
function rememberRecent(tree) {
  const label = DATA?.title || tree.label;
  const next = [{ href: tree.href, label }, ...readRecents().filter((r) => r.href !== tree.href)].slice(0, 8);
  store.set(RECENT_KEY, JSON.stringify(next));
}

/**
 * Vaults this visitor can unlock: those in `config.yml`, then those added from
 * a `.kulavault` file (remembered in this browser; they hold no secrets).
 *
 * @returns {import("./vault.js").VaultProfile[]} Usable profiles, one per address and id.
 */
function vaultProfiles() {
  let added = [];
  try { added = JSON.parse(store.get(VAULTS_KEY) || "[]"); } catch { /* ignore bad storage */ }
  const out = new Map();
  for (const raw of [...(CFG.vaults || []), ...(Array.isArray(added) ? added : [])]) {
    try {
      const p = parseProfile(raw);
      const key = `${p.url}|${p.id}`;
      if (!out.has(key)) out.set(key, p);
    } catch { /* skip a broken entry */ }
  }
  return [...out.values()];
}

/** @param {string} id Error element id. @param {string} [message] Text, or "" to hide. @returns {void} */
function showError(id, message = "") {
  const err = $(id);
  err.textContent = message;
  err.hidden = !message;
}

/**
 * Draw the family vault card for its locked or unlocked state.
 *
 * @returns {void}
 */
function renderVaultCard() {
  const profiles = vaultProfiles();
  const open = state.vault;
  $("#vault-form").hidden = Boolean(open) || !profiles.length;
  $("#vault-trees-form").hidden = !open;
  const want = new URLSearchParams(location.search).get("vault") || parseHash().params.vault || "";
  $("#vault-select-row").hidden = profiles.length < 2;
  $("#vault-select").innerHTML = profiles
    .map((p, i) => `<option value="${i}" ${p.id === want ? "selected" : ""}>${esc(p.label)}</option>`)
    .join("");
  if (!open) return;
  const n = open.trees.length;
  $("#vault-status").textContent = `${open.label}: unlocked, ${n} tree${n === 1 ? "" : "s"}.`;
  $("#vault-tree-row").hidden = !n;
  $("#vault-tree").innerHTML = open.trees
    .map((t) => `<option value="${esc(t.file)}">${esc(t.title)}</option>`)
    .join("");
  $("#vault-upload-btn").hidden = open.role !== "edit";
}

/**
 * Show the "open a family tree" screen. Nothing is loaded behind it.
 *
 * @param {string} [message] Why the previous attempt failed, if it did.
 * @param {{keepUrl?: boolean}} [opts] Keep the address bar as it is.
 * @returns {void}
 */
function showPicker(message = "", opts = {}) {
  DATA = null;
  IDX = null;
  state.tree = null;
  $("#loading").hidden = true;
  $("#error").hidden = true;
  document.querySelector(".app").dataset.view = "picker";
  showView("open");
  document.title = "KULA by ClarityPath";
  renderTreeSelector();
  if (!opts.keepUrl && parseHash().route !== "open") history.replaceState(null, "", "#/open");

  showError("#open-error", message);
  showError("#vault-error");
  $("#vault-password").value = "";
  $("#open-recent").innerHTML = readRecents()
    .map((r) => `<option value="${esc(r.href)}">${esc(r.label)}</option>`)
    .join("");
  renderVaultCard();
}

/**
 * Run a vault action with the button disabled and errors shown on the card.
 *
 * @param {HTMLButtonElement|null} btn Button to disable.
 * @param {() => Promise<void>} action Work to do.
 * @returns {Promise<void>}
 */
async function vaultAction(btn, action) {
  showError("#vault-error");
  if (btn) btn.disabled = true;
  try {
    await action();
  } catch (err) {
    showError("#vault-error", err?.message || "That did not work.");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/**
 * Read a file the visitor chose and reset the input so it can be chosen again.
 *
 * @param {string} selector File input.
 * @param {(file: File) => Promise<void>} handle Consumer.
 * @returns {void}
 */
function onFile(selector, handle) {
  $(selector).addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await handle(file);
  });
}

/**
 * Wire the picker's forms and file choosers, and the toolbar file buttons.
 *
 * @returns {void}
 */
function bindPicker() {
  $("#open-url-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const link = parseTreeLink($("#open-url").value);
    if (!link) {
      showError("#open-error", "Enter a full https:// link to a .kula file.");
      return;
    }
    openTree(registerRemoteTree(link));
  });
  onFile("#open-file", openLocalFile);
  onFile("#import-gedcom", importGedcom);

  $("#vault-form").addEventListener("submit", (e) => {
    e.preventDefault();
    vaultAction($("button[type=submit]", e.currentTarget), async () => {
      const profile = vaultProfiles()[Number($("#vault-select").value) || 0];
      const password = $("#vault-password").value;
      const listing = await listVault(profile, password);
      state.vault = { profile, password, ...listing };
      $("#vault-password").value = "";
      renderVaultCard();
    });
  });
  $("#vault-trees-form").addEventListener("submit", (e) => {
    e.preventDefault();
    vaultAction($("button[type=submit]", e.currentTarget), openVaultTree);
  });
  $("#vault-lock").addEventListener("click", () => {
    state.vault = null;
    renderVaultCard();
  });
  onFile("#vault-upload", (file) => vaultAction(null, async () => {
    let parts;
    try {
      parts = readBundle(JSON.parse(await file.text()));
    } catch {
      throw new Error("That is not a KULA file.");
    }
    const saved = await saveToVault(treeFileName(file.name.replace(/\.(kula|json)$/i, "")), parts);
    if (saved) renderVaultCard();
  }));
  onFile("#vault-profile-file", (file) => vaultAction(null, async () => {
    let profile;
    try {
      profile = parseProfile(JSON.parse(await file.text()));
    } catch {
      throw new Error("That is not a KULA vault file.");
    }
    store.set(VAULTS_KEY, JSON.stringify([profile, ...vaultProfiles().filter((p) => p.id !== profile.id || p.url !== profile.url)]));
    state.vault = null;
    renderVaultCard();
    $("#vault-select").value = String(Math.max(0, vaultProfiles().findIndex((p) => p.id === profile.id && p.url === profile.url)));
  }));

  $("#save-kula").addEventListener("click", saveKula);
  $("#save-vault").addEventListener("click", saveOpenTreeToVault);
  $("#save-gedcom").addEventListener("click", saveGedcom);
  $("#add-photos").addEventListener("click", () => $("#photo-many").click());
  $("#photo-many").addEventListener("change", (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) addPhotos(files);
  });
  $("#open-other").addEventListener("click", () => { location.hash = "#/open"; });
}

/**
 * Register an in-memory tree (from a file or a vault) and open it.
 *
 * @param {{data: Object}} parts Tree data.
 * @param {string} id Id prefix.
 * @param {string} subtitle Subtitle fallback.
 * @param {string} [vaultFile] File name in the vault, when it came from one.
 * @returns {Promise<void>}
 */
async function openInMemory(parts, id, subtitle, vaultFile = "") {
  const tree = {
    id: `${id}:${Date.now()}`, kind: "local", label: parts.data.title, title: parts.data.title,
    subtitle, vaultFile, ...parts,
  };
  state.trees.push(tree);
  await openTree(tree);
}

/**
 * Open a KULA file from this device. Nothing is uploaded.
 *
 * @param {File} file The chosen file.
 * @returns {Promise<void>}
 */
async function openLocalFile(file) {
  let parts;
  try {
    parts = readBundle(JSON.parse(await file.text()));
  } catch {
    showPicker("That is not a KULA file. To bring in a GEDCOM, use “Import from GEDCOM”.");
    return;
  }
  await openInMemory(parts, "local", "Opened from a file");
}

/**
 * Convert a GEDCOM into a KULA tree and open it, ready to be saved.
 *
 * @param {File} file The chosen GEDCOM.
 * @returns {Promise<void>}
 */
async function importGedcom(file) {
  let data;
  try {
    const name = file.name.replace(/\.(ged|gedcom)$/i, "");
    data = parseGedcom(await file.text(), { title: name, source: `GEDCOM: ${file.name}` });
  } catch (err) {
    showPicker(err?.message || "That GEDCOM could not be read.");
    return;
  }
  await openInMemory({ data }, "gedcom", "Imported from GEDCOM. Use Save to keep it.");
}

/**
 * Open the tree chosen in the unlocked vault.
 *
 * @returns {Promise<void>}
 */
async function openVaultTree() {
  const { profile, password, label } = state.vault;
  const file = $("#vault-tree").value;
  const bundle = await readVaultTree(profile, password, file);
  await openInMemory(readBundle(bundle), "vault", label, file);
}

/**
 * Add or replace a tree in the unlocked vault, asking before replacing.
 *
 * @param {string} file Tree file name.
 * @param {{data: Object}} parts Tree data.
 * @returns {Promise<boolean>} False when the visitor cancelled.
 */
async function saveToVault(file, parts) {
  const { profile, password } = state.vault;
  if (state.vault.trees.some((t) => t.file === file) && !window.confirm(`Replace “${file}” in the vault? The old copy is kept in its history.`)) return false;
  const bundle = makeBundle({ tree: parts.data });
  await writeVaultTree(profile, password, file, bundle);
  Object.assign(state.vault, await listVault(profile, password));
  return true;
}

/**
 * Toolbar "Save to vault": store the tree on screen.
 *
 * @returns {Promise<void>}
 */
async function saveOpenTreeToVault() {
  if (!DATA || state.vault?.role !== "edit") return;
  const file = treeById(state.tree)?.vaultFile || treeFileName(DATA.title);
  const btn = $("#save-vault");
  btn.disabled = true;
  try {
    if (await saveToVault(file, { data: DATA })) photosUnsaved = false, window.alert(`Saved to ${state.vault.label} as ${file}.`);
  } catch (err) {
    window.alert(err?.message || "Could not save to the vault.");
  } finally {
    btn.disabled = false;
  }
}

/**
 * Save the open tree as a KULA file.
 *
 * @returns {void}
 */
function saveKula() {
  if (!DATA) return;
  const bundle = makeBundle({ tree: DATA });
  download(JSON.stringify(bundle), "kula", "application/json");
  photosUnsaved = false;
}

// ---------- Names ----------

/**
 * Ask for a person's new name. Only for whoever unlocked the vault with the
 * editing password.
 *
 * @param {string} pid Person id.
 * @returns {void}
 */
function askRename(pid) {
  const person = IDX.people[pid];
  if (!person || person.hidden || state.vault?.role !== "edit") return;
  const name = window.prompt("Full name", person.name?.display || "");
  const wasMe = chosenMe() === pid;
  if (name === null || !renamePerson(DATA, pid, name)) return;
  photosUnsaved = true;
  if (wasMe) setMe(pid);
  if (PRIEST) FAMILY = readFamily(PRIEST, DATA);
  if (state.view === "list") renderListStage(state.focus, { preserveScroll: true });
  else if (state.view === "wheel") renderTree(state.focus);
  else {
    // Cards are updated in place, so the pan and zoom stay where they were.
    const card = $(`#cards [data-card="${CSS.escape(pid)}"]`);
    if (card) {
      card.querySelector(".name").textContent = displayName(person);
      card.setAttribute("aria-label", displayName(person));
    }
  }
  refreshFaces();
}

// ---------- Photos ----------

// True after a photo or name changes, until the tree is saved somewhere.
let photosUnsaved = false;
window.addEventListener("beforeunload", (e) => {
  if (photosUnsaved) e.preventDefault();
});

/** Redraw the views that show faces. */
function refreshFaces() {
  route();
  // route() leaves an unchanged tree alone, so swap the faces on its cards.
  for (const card of $$("#cards [data-card]")) {
    const person = IDX.people[card.dataset.card];
    const face = card.querySelector(".avatar");
    if (person && face) face.outerHTML = avatarHTML(person);
  }
  if (state.selected && !$("#panel").hidden) selectPerson(state.selected);
}

/**
 * Set or, with "", remove a person's photo.
 *
 * @param {string} pid Person id.
 * @param {string} avatar Data URL from shrinkPhoto.
 * @returns {void}
 */
function setPhoto(pid, avatar) {
  const person = IDX.people[pid];
  if (!person) return;
  if (avatar) person.avatar = avatar;
  else delete person.avatar;
  photosUnsaved = true;
  refreshFaces();
}

/** Ask for one picture and give it to a person. */
function pickPhoto(pid) {
  const input = $("#photo-one");
  input.onchange = async () => {
    const [file] = input.files;
    input.value = "";
    if (!file) return;
    try {
      setPhoto(pid, await shrinkPhoto(file));
    } catch {
      window.alert("That picture could not be read. Use a JPEG, PNG or WebP file.");
    }
  };
  input.click();
}

/**
 * Add many pictures at once, matching each to a person by its file name.
 *
 * @param {File[]} files Chosen pictures.
 * @returns {Promise<void>}
 */
async function addPhotos(files) {
  const missed = [];
  let added = 0;
  for (const file of files) {
    const person = matchPhoto(file.name, DATA.people.filter((p) => !p.hidden));
    try {
      if (!person) throw new Error("no match");
      IDX.people[person.id].avatar = await shrinkPhoto(file);
      added++;
    } catch {
      missed.push(file.name);
    }
  }
  if (added) {
    photosUnsaved = true;
    refreshFaces();
  }
  const where = state.vault?.role === "edit" ? "Save to vault" : "Save";
  window.alert(`${added} photo(s) added.${added ? ` Choose “${where}” to keep them.` : ""}${missed.length ? `\n\nNot matched or not readable (name each file after the person or their ID):\n${missed.join("\n")}` : ""}`);
}

/**
 * Trigger a browser download named after the open tree.
 *
 * @param {string} text File contents.
 * @param {string} ext File extension without the dot.
 * @param {string} type MIME type.
 * @returns {void}
 */
function download(text, ext, type) {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const slug = String(DATA.title || "family-tree").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "family-tree";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${slug}-${new Date().toISOString().slice(0, 10)}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Export the open tree as a plain GEDCOM 5.5.1 file for other genealogy tools.
 *
 * @returns {void}
 */
function saveGedcom() {
  if (!DATA) return;
  download(toGedcom(DATA), "ged", "text/plain");
}

// ---------- Helpers ----------

function displayName(p) {
  return p?.name?.display || "Unnamed";
}

function yearsText(p) {
  if (!CFG.layout.show_years || p.hidden) return "";
  const b = p.birth?.year;
  const d = p.death?.year;
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return "";
}

function initials(p) {
  if (p.hidden) return "•";
  const words = displayName(p).replace(/[\/()]/g, " ").split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  const first = words[0]?.[0] || "?";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

function toneVar(gender) {
  if (gender === "M") return "var(--male)";
  if (gender === "F") return "var(--female)";
  return "var(--other)";
}

function partnerOf(fam, id) {
  if (fam.father === id) return fam.mother;
  if (fam.mother === id) return fam.father;
  return null;
}

function nameOf(id) {
  const p = IDX.people[id];
  return p ? displayName(p) : "Unknown";
}

function storyTitle(n) {
  if (n.title) return n.title;
  const names = n.people.map(nameOf).filter(Boolean);
  return names.length ? `Stories of ${names.join(" & ")}` : "Untitled story";
}

function readMinutes(words) {
  return Math.max(1, Math.round((words || 0) / 230));
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00`);
  return isNaN(d) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

// Vedic data may arrive either as a nested `vedic` object or as flat
// `vedic.*` attributes from the relatives sheet. Pravara is always derived
// from the gotra, never read from the sheet, so the two cannot disagree.
function attributeValue(person, key) {
  const attrs = person?.attributes || {};
  if (Object.prototype.hasOwnProperty.call(attrs, key)) return attrs[key];
  if (Object.prototype.hasOwnProperty.call(attrs, `vedic.${key}`)) return attrs[`vedic.${key}`];
  return "";
}

/**
 * A person's Vedic roots, as SURYA VADYAAR lists them: lineage first, then the
 * recorded details.
 *
 * @param {Object} person Person in the tree.
 * @returns {{fields: Object[], helps: Object}|null} Rows and their explanations.
 */
function vedicFor(person) {
  if (!person || person.hidden) return null;
  const fields = [];
  const helps = {};
  const engine = PRIEST?.engine;
  const help = (key) => {
    const found = engine?.rootHelp(key);
    if (found) helps[key] = found;
  };

  help("vedic_roots");
  const member = engine && FAMILY?.members.get(person.id);
  if (member) {
    // The relatives sheet may give some details only as flat attributes.
    const recorded = { ...member.recorded };
    for (const key of ["rashi", "nakshatra", "pada", "birth_time", "birth_place", "chart_url", "notes"]) {
      const value = String(attributeValue(person, key) ?? "").trim();
      if (value && !recorded[key]) recorded[key] = value;
    }
    for (const row of engine.vedicRoots({ ...member, recorded })) {
      const html = row.href
        ? `<a href="${esc(row.href)}" target="_blank" rel="noopener noreferrer">${esc(row.value)}</a>`
        : esc(row.value);
      fields.push({ key: row.key, label: row.label, html });
      if (row.help) helps[row.key] = row.help;
    }
  }

  if (!fields.length) return null;
  return { fields, helps };
}

// ---------- Jatagam (birth chart) modal ----------

let chartReturnFocus = null;

// Removes the shared view from the open jatagam window.
let chartUnmount = null;

async function openJatagam(pid) {
  const p = IDX?.people[pid];
  const member = FAMILY?.members.get(pid);
  const modal = $("#chart-modal");
  const body = $("#chart-body");
  if (!p || !canCast(member) || !modal || !body) return;
  chartReturnFocus = document.activeElement;
  $("#chart-title").textContent = `Jatagam — ${p.name?.display || pid}`;
  $("#chart-ask").dataset.id = pid;
  chartUnmount?.();
  chartUnmount = null;
  const holder = document.createElement("div");
  holder.textContent = "Casting the chart…";
  body.replaceChildren(holder);
  modal.hidden = false;
  document.body.classList.add("chart-open");
  $(".chart-dialog", modal)?.focus();
  try {
    const { mountJatakam } = await loadViews(PRIEST.url);
    // The window may have been closed or reused while the view was loading.
    if (!holder.isConnected) return;
    holder.textContent = "";
    chartUnmount = mountJatakam(holder, { person: member, reading: member.reading, assetBase: PRIEST.url });
  } catch {
    holder.textContent = "Surya Vadyaar could not show this chart. Try again after reloading the page.";
  }
}

function closeJatagam() {
  const modal = $("#chart-modal");
  if (modal) modal.hidden = true;
  chartUnmount?.();
  chartUnmount = null;
  $("#chart-body")?.replaceChildren();
  document.body.classList.remove("chart-open");
  chartReturnFocus?.focus?.();
  chartReturnFocus = null;
}

function googleAuthFor(person) {
  return state.auth && state.auth.pid === person?.id && !person.hidden ? state.auth : null;
}

function avatarHTML(person, className = "avatar") {
  const auth = googleAuthFor(person);
  const picture = (!person.hidden && safeAvatar(person.avatar)) || auth?.picture;
  const face = picture
    ? `<img src="${esc(picture)}" alt="" referrerpolicy="no-referrer" loading="lazy">`
    : esc(initials(person));
  return `<span class="${className}">${face}</span>`;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function formatUpdated(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `Updated ${d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`;
  } catch {
    return "";
  }
}

function defaultFocus() {
  const wanted = CFG.site.default_person;
  const id = wanted === "home" ? DATA.home : wanted;
  if (id && IDX.people[id]) return id;
  return DATA.people[0]?.id || null;
}

function parentOf(id) {
  const p = IDX.people[id];
  if (!p) return null;
  const fam = IDX.families[p.parent_family];
  if (!fam) return null;
  // Prefer the father as the upward parent; fall back to the mother.
  if (fam.father && fam.father !== id && IDX.people[fam.father]) return fam.father;
  if (fam.mother && fam.mother !== id && IDX.people[fam.mother]) return fam.mother;
  return null;
}

function topAncestorOf(id) {
  const seen = new Set();
  let current = id;
  while (current) {
    if (seen.has(current)) break;
    seen.add(current);
    const next = parentOf(current);
    if (!next) break;
    current = next;
  }
  return current === id ? null : current;
}

// ---------- Routing ----------

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  let arg = null;
  if (parts[1]) {
    try {
      arg = decodeURIComponent(parts[1]);
    } catch {
      arg = parts[1]; // malformed escape: keep it literal; it will simply not match a person
    }
  }
  return { route: parts[0] || "tree", arg, params: Object.fromEntries(new URLSearchParams(query)) };
}

function go(route, arg = null, params = {}) {
  const current = parseHash().params;
  // Preserve the current tree across navigation unless explicitly overridden.
  const merged = { tree: treeParam(), ...current, ...params };
  if (!merged.tree) delete merged.tree;
  for (const [k, v] of Object.entries(merged)) {
    if (v == null || v === "") delete merged[k];
  }
  const qs = new URLSearchParams(merged).toString();
  const hash = `#/${route}${arg ? `/${encodeURIComponent(arg)}` : ""}${qs ? `?${qs}` : ""}`;
  if (location.hash === hash) route_(); else location.hash = hash;
}

function route_() {
  route();
}

function showView(name) {
  for (const id of ["open", "tree", "people", "stories", "story", "panchang"]) $(`#view-${id}`).hidden = id !== name;
  const tab = name === "story" ? "stories" : name;
  for (const a of $$(".tabs a")) {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.body.dataset.route = name;
}

function route() {
  const { route: r, arg, params } = parseHash();
  if (r === "open") {
    showPicker();
    return;
  }
  if (!IDX) return;
  if (r === "people") {
    showView("people");
    renderPeople();
  } else if (r === "stories") {
    showView("stories");
    renderStoriesIndex();
  } else if (r === "story") {
    showView("story");
    renderStory(arg);
  } else if (r === "panchang") {
    if (!PANCHANG?.available) {
      // No generated calendar: fall back to the tree.
      go("tree", null, {});
      return;
    }
    showView("panchang");
    openPanchang(arg, params);
  } else {
    showView("tree");
    const focus = arg && IDX.people[arg] ? arg : defaultFocus();
    const view = ["tree", "list", "wheel"].includes(params.v) ? params.v : state.view;
    const orientation = ["vertical", "horizontal"].includes(params.o) ? params.o : state.orientation;
    const lineage = ["paternal", "maternal", "both"].includes(params.l) ? params.l : state.lineage;
    const changed = focus !== state.focus || view !== state.view
      || orientation !== state.orientation || lineage !== state.lineage;
    state.view = view;
    state.orientation = orientation;
    state.lineage = lineage;
    if (focus !== state.focus) {
      // A new focus re-roots the list; start that view fully expanded.
      state.collapsed.clear();
      state.listGen = null;
    }
    if (changed || !state.layout) {
      renderTree(focus);
      // The wheel opens unobstructed: the details panel is only opened by a
      // deliberate click in the wheel, never as a side effect of routing.
      if (view === "wheel") {
        hidePanel();
        state.selected = null;
      } else if (focus !== state.selected) {
        state.selected = null;
        if (window.innerWidth > 640) selectPerson(focus);
        else hidePanel();
      }
    }
  }
  if (r === "tree") markSelectedCards();
}

// ---------- Tree ----------

function layoutOptions(view) {
  const L = CFG.layout;
  return {
    view,
    orientation: state.orientation,
    up: L.generations_up,
    down: L.generations_down,
    cardW: L.card_width,
    cardH: L.card_height,
    gapX: L.gap_x,
    gapY: L.gap_y,
    unionSize: 44,
  };
}

function wheelOptions() {
  const dark = CFG.theme.mode === "dark" || (CFG.theme.mode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  return {
    maxGenerations: CFG.wheel?.max_generations ?? CFG.layout.generations_down ?? 5,
    ringWidth: CFG.wheel?.ring_width ?? 70,
    mode: dark ? "dark" : "light",
    lineage: state.lineage,
    colors: CFG.wheel?.colors,
  };
}

/**
 * Fit the wheel to the stage and centre it.
 *
 * @param {object} L Wheel layout returned by layoutWheel.
 * @param {{keepRotation?: boolean}} [options] Preserve the current rotation
 *   (used when the window resizes, so a deliberate rotation is not lost).
 * @returns {void}
 */
function centerWheel(L, { keepRotation = false } = {}) {
  const stage = $("#wheel-stage");
  // Fall back to the window while the stage is still unsized, so a transform is
  // always applied and the wheel can never sit unpositioned at the stage origin.
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  if (!vw || !vh || !L) return;

  const pad = 20;
  // On wide screens the legend is a strip across the top of the stage. Reserve
  // that band at both the top and the bottom so the wheel stays centred on the
  // whole stage yet never runs under the legend.
  const legend = $("#wheel-legend");
  let vPad = pad;
  if (vw >= 641 && legend && legend.style.display !== "none") {
    const band = legend.getBoundingClientRect().bottom - stage.getBoundingClientRect().top;
    if (Number.isFinite(band) && band > 0) vPad = Math.max(pad, band + 8);
  }
  const fitK = Math.min((vw - pad * 2) / L.width, (vh - vPad * 2) / L.height);
  state.k = clamp(fitK, 0.12, 2);
  state.wheelFitK = state.k;
  if (!keepRotation) state.rotate = 0;
  paintSpotlight(null);
  // Centre on the whole stage: the details panel floats above the wheel, so it
  // must not shift the wheel's centre to the left of the visible area.
  state.x = vw / 2;
  state.y = vh / 2;
  applyWheelTransform();
  placeWheelLegend();
}

/**
 * Width taken by the details panel, so the legend keeps clear of it. The wheel
 * itself stays centred on the whole stage; only the legend dodges the panel.
 *
 * @param {number} viewportWidth Width of the wheel stage in pixels.
 * @returns {number} Space reserved for the open panel, in pixels.
 */
function wheelPanelWidth(viewportWidth) {
  const panel = $("#panel");
  if (!panel || panel.hidden || viewportWidth < 640) return 0;
  return panel.offsetWidth || 0;
}

/**
 * Let CSS position the legend. The horizontal desktop legend is centred at the
 * top of the stage; the vertical mobile legend sits at the bottom-right.
 * @returns {void}
 */
function placeWheelLegend() {
  const legend = $("#wheel-legend");
  if (legend) legend.style.right = "";
}

/** True while the visitor has not zoomed or panned the wheel since the fit. */
function wheelUntouched() {
  return state.wheelFitK != null && Math.abs(state.k - state.wheelFitK) < 1e-6;
}

/**
 * Move the wheel back to the middle of the stage without changing zoom or
 * rotation.
 *
 * @returns {void}
 */
function recenterWheel() {
  const stage = $("#wheel-stage");
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  if (!vw || !vh) return;
  if (state.spot) {
    // A spotlighted person stays in the middle of the visible area.
    spotlightWheel(state.spot, { animate: false });
    return;
  }
  state.x = vw / 2;
  state.y = vh / 2;
  applyWheelTransform();
  placeWheelLegend();
}

/**
 * Re-fit (untouched) or just re-centre (already zoomed or panned) the wheel
 * after the details panel opens, closes or changes width.
 * @returns {void}
 */
function syncWheelToPanel() {
  if (state.view !== "wheel" || !state.layout) return;
  if (wheelUntouched()) centerWheel(state.layout, { keepRotation: true });
  else recenterWheel();
  placeWheelLegend();
}

/**
 * Refit or re-centre the wheel after anything that changes the space it has.
 *
 * An untouched wheel is refitted to the new size; a wheel the visitor has
 * zoomed or panned is only moved back to the middle so their scale survives.
 * The debounce lets a panel width animation finish first.
 *
 * @returns {void}
 */
let wheelResizeTimer = null;
function scheduleWheelFit() {
  if (state.view !== "wheel" || !state.layout) return;
  clearTimeout(wheelResizeTimer);
  wheelResizeTimer = setTimeout(() => {
    if (state.view !== "wheel" || !state.layout) return;
    if (wheelUntouched()) centerWheel(state.layout, { keepRotation: true });
    else recenterWheel();
  }, 150);
}

// A phone rotating or a desktop window being resized must not leave the wheel
// parked off-screen.
addEventListener("resize", scheduleWheelFit);

// The stage also changes size without a window resize: the toolbar wraps, the
// footer appears, the details panel animates open. Without this the wheel is
// fitted to a stale size and sits off centre by the difference.
const wheelStageObserver = typeof ResizeObserver === "function"
  ? new ResizeObserver(scheduleWheelFit)
  : null;
if (wheelStageObserver) wheelStageObserver.observe($("#wheel-stage"));

/**
 * Fade everyone outside the spotlighted person's line and mark the person.
 *
 * @param {string|null} id Person to spotlight, or null to clear the effect.
 * @returns {void}
 */
function paintSpotlight(id) {
  const svg = $(".wheel-sunburst");
  state.spot = id || null;
  if (!svg) return;
  const keep = id && state.layout ? spotlightIds(state.layout, id) : null;
  svg.classList.toggle("has-spot", Boolean(keep && keep.size));
  for (const arc of $$(".wheel-arc", svg)) {
    const on = Boolean(keep && keep.has(arc.dataset.card));
    arc.classList.toggle("is-dim", Boolean(keep && keep.size) && !on);
    arc.classList.toggle("is-spot", Boolean(id) && arc.dataset.card === id);
  }
}

/** Let the next wheel move glide instead of jumping. */
function animateWheelMove() {
  const canvas = $("#wheel-canvas");
  canvas.classList.add("is-animating");
  clearTimeout(animateWheelMove.timer);
  animateWheelMove.timer = setTimeout(() => canvas.classList.remove("is-animating"), 450);
}

/**
 * Recentre and zoom the wheel on one person and fade everyone outside their
 * line (ancestors, partners, descendants). Escape, a click on empty space or
 * the fit button puts the default view back; clicking someone else moves it.
 *
 * @param {string} id Person to spotlight.
 * @param {{animate?: boolean}} [options] Set animate false to jump.
 * @returns {void}
 */
function spotlightWheel(id, { animate = true } = {}) {
  const L = state.layout;
  const node = L?.nodes.find((n) => n.id === id && n.ring != null && !n.isParent);
  const stage = $("#wheel-stage");
  if (!node || !stage) return;
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  paintSpotlight(id);

  const k = clamp(Math.max(state.k, (state.wheelFitK || state.k) * 1.6), 0.12, 2.4);
  const rad = (state.rotate * Math.PI) / 180;
  const px = node.lx ?? node.x;
  const py = node.ly ?? node.y;
  const rx = px * Math.cos(rad) - py * Math.sin(rad);
  const ry = px * Math.sin(rad) + py * Math.cos(rad);
  // Centre on the part of the stage the details panel is not covering.
  const visibleW = Math.max(vw - wheelPanelWidth(vw), vw * 0.4);
  if (animate) animateWheelMove();
  state.k = k;
  state.x = visibleW / 2 - k * rx;
  state.y = vh / 2 - k * ry;
  applyWheelTransform();
}

/**
 * Drop the spotlight and return to the default fitted view.
 *
 * @returns {void}
 */
function resetWheelSpotlight() {
  if (state.view !== "wheel" || !state.layout) return;
  if (!state.spot && wheelUntouched()) return;
  animateWheelMove();
  centerWheel(state.layout, { keepRotation: true });
}

function applyWheelTransform() {
  $("#wheel-canvas").style.transform =
    `translate(${state.x}px, ${state.y}px) rotate(${state.rotate}deg) scale(${state.k})`;
}

function renderListStage(focusId, { preserveScroll = false } = {}) {
  const stage = $("#list-stage");
  const top = stage.scrollTop;
  const left = stage.scrollLeft;
  const L = layoutOutline(IDX, focusId, { collapsed: state.collapsed });
  if (!L || !L.rows.length) {
    stage.innerHTML = "";
    $("#tree-empty").hidden = false;
    return null;
  }
  $("#tree-empty").hidden = true;
  state.focus = focusId;
  state.layout = L;
  stage.innerHTML = outlineHTML(L);
  if (preserveScroll) {
    stage.scrollTop = top;
    stage.scrollLeft = left;
  } else {
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
  }
  markSelectedCards();
  paintLineFocus(state.lineFocus);
  return L;
}

function renderTree(focusId) {
  const isList = state.view === "list";
  const isWheel = state.view === "wheel";
  const listStage = $("#list-stage");
  const wheelStage = $("#wheel-stage");
  $("#viewport").hidden = isList || isWheel;
  listStage.hidden = !isList;
  wheelStage.hidden = !isWheel;

  if (isList) {
    if (!renderListStage(focusId)) return;

    updateViewSwitch();
    document.body.dataset.treeview = "list";
    refreshMeChip();
    renderGenerationsRail();
    paintLineFocus(state.lineFocus);
    return;
  }

  if (isWheel) {
    const L = layoutWheel(IDX, focusId, wheelOptions());
    if (!L) {
      $("#tree-empty").hidden = false;
      return;
    }
    $("#tree-empty").hidden = true;
    state.focus = focusId;
    state.layout = L;
    $("#wheel-canvas").innerHTML = wheelHTML(L);
    const legend = $("#wheel-legend");
    if (legend) {
      // #wheel-legend already carries the .wheel-legend panel styling, so the
      // rows go straight in and the box disappears when a tree has none.
      const html = wheelLegendHTML(L);
      legend.innerHTML = html;
      legend.style.display = html ? "" : "none";
    }

    updateViewSwitch();
    updateLineageSwitch();
    document.body.dataset.treeview = "wheel";
    centerWheel(L);
    refreshMeChip();
    renderGenerationsRail();
    return;
  }

  $("#viewport").hidden = false;
  const L = layoutTree(IDX, focusId, layoutOptions(state.view === "tree" ? "hourglass" : state.view));
  if (!L) {
    $("#tree-empty").hidden = false;
    return;
  }
  $("#tree-empty").hidden = true;
  state.focus = focusId;
  state.layout = L;

  $("#cards").innerHTML = L.cards
    .map((c) => (c.kind === "union" ? unionCardHTML(c, focusId) : cardHTML(c, focusId)))
    .join("");
  const svg = $("#links");
  svg.setAttribute("width", L.width);
  svg.setAttribute("height", L.height);
  svg.setAttribute("viewBox", `0 0 ${L.width} ${L.height}`);
  svg.style.width = `${L.width}px`;
  svg.style.height = `${L.height}px`;
  svg.innerHTML = linksSVG(L);

  updateViewSwitch();
  for (const b of $$("#orientation-switch button")) {
    const on = b.dataset.orientation === state.orientation;
    b.setAttribute("aria-selected", on);
    b.setAttribute("aria-checked", on);
  }
  document.body.dataset.treeview = state.view;
  centerOn(L);
  refreshMeChip();
  renderGenerationsRail();
  paintLineFocus(state.lineFocus);
}

function updateViewSwitch() {
  for (const b of $$("#view-switch button")) {
    const on = b.dataset.view === state.view;
    b.setAttribute("aria-selected", on);
    b.setAttribute("aria-checked", on);
  }
}

function updateLineageSwitch() {
  for (const b of $$("#lineage-switch button")) {
    const on = b.dataset.lineage === (state.lineage || "");
    b.setAttribute("aria-selected", on);
    b.setAttribute("aria-checked", on);
  }
}

function cardHTML(c, focusId) {
  const p = IDX.people[c.id];
  if (!p) return "";
  const cw = c.w ?? CFG.layout.card_width;
  const ch = c.h ?? CFG.layout.card_height;
  const cls = ["card"];
  if (p.hidden) cls.push("living");
  if (c.id === focusId) cls.push("focus");
  if (c.id === state.meId) cls.push("me");
  const yrs = yearsText(p);
  const place = CFG.layout.show_places && !p.hidden ? p.birth?.place || p.current_location || "" : "";
  const more = c.more ? `<span class="more">+${c.more}</span>` : "";
  const stories = !p.hidden && p.stories?.length ? `<span class="stories-count">${p.stories.length}</span>` : "";
  return `<button type="button" class="${cls.join(" ")}" data-card="${esc(c.id)}"
      style="left:${c.x}px;top:${c.y}px;width:${cw}px;height:${ch}px;--tone:${toneVar(p.gender)}"
      aria-label="${esc(displayName(p))}">
      ${avatarHTML(p)}
      <span class="meta">
        <span class="name">${esc(displayName(p))}</span>
        ${yrs ? `<span class="years">${esc(yrs)}</span>` : ""}
        ${place ? `<span class="place">${esc(place)}</span>` : ""}
      </span>
      ${stories}${more}
    </button>`;
}

function unionCardHTML(c) {
  const fam = DATA.families?.find((f) => f.id === c.id) || {};
  const marriage = fam.marriage && fam.marriage.year ? `m. ${fam.marriage.year}` : "";
  return `<div class="union-card" data-union="${esc(c.id)}" style="left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px" title="${esc(fam.ref_name || c.id)}">
    ${fam.father && fam.mother ? SPOUSES_ICON : '<span class="union-dot"></span>'}
    ${marriage ? `<span class="union-label">${esc(marriage)}</span>` : ""}
  </div>`;
}

// Two linked rings: the circle where a couple meet.
const SPOUSES_ICON = `<svg class="union-icon" viewBox="0 0 24 24" role="img" aria-label="Spouses">
  <circle cx="9" cy="13" r="6"></circle><circle cx="15" cy="13" r="6"></circle></svg>`;

const f = (n) => Math.round(n * 10) / 10;

/**
 * Two heads side by side, marking the line that joins brothers and sisters.
 *
 * @param {number} x Centre.
 * @param {number} y Centre.
 * @param {string} who Person ids, so the icon fades with its lines.
 * @returns {string} SVG group.
 */
function siblingsIcon(x, y, who) {
  return `<g class="siblings-icon"${who ? ` data-people="${esc(who)}"` : ""} transform="translate(${f(x)} ${f(y)})">
    <title>Siblings</title><circle class="badge" r="11"></circle>
    <circle cx="-3.5" cy="-3" r="2.5"></circle><circle cx="4" cy="-2" r="2.5"></circle>
    <path d="M-7.5 6a4 4.5 0 0 1 8 0M0.5 6.5a3.5 4 0 0 1 7 0"></path></g>`;
}

function linksSVG(L) {
  const angular = CFG.layout.connector_style === "angular";
  let paths = "";
  let extras = "";
  const pathFor = (d, who) => `<path${who ? ` data-people="${esc(who)}"` : ""} d="${d}"></path>`;
  for (const l of L.links) {
    const who = (l.people || []).join(" ");
    let d = "";
    if (l.horizontal) {
      // Horizontal links: one x per generation, one y per source/target card.
      const sx = l.sx;
      const sy = l.sy;
      const tx = l.tx;
      const ty = l.ty;
      if (ty.length) {
        if (angular) {
          const bus = sx + (tx - sx) / 2;
          for (const y of sy) d += `M${f(sx)} ${f(y)}H${f(bus)}`;
          const all = [...sy, ...ty];
          d += `M${f(bus)} ${f(Math.min(...all))}V${f(Math.max(...all))}`;
          for (const y of ty) d += `M${f(bus)} ${f(y)}H${f(tx)}`;
          // Beside the union, clear of the marriage year under it.
          if (l.kind === "offspring" && ty.length > 1) extras += siblingsIcon(bus, sy[0] + 34, who);
        } else {
          const m = (tx - sx) * 0.5;
          for (const y1 of sy) {
            for (const y2 of ty) {
              d += `M${f(sx)} ${f(y1)}C${f(sx + m)} ${f(y1)} ${f(tx - m)} ${f(y2)} ${f(tx)} ${f(y2)}`;
            }
          }
        }
      }
      if (l.kind === "family" && sy.length) {
        const my = f(sy[0]);
        extras += `<circle class="marriage" cx="${f(sx)}" cy="${my}" r="6"${who ? ` data-people="${esc(who)}"` : ""}/>`;
        if (l.label) extras += `<text x="${f(sx + 12)}" y="${f(my + 4)}"${who ? ` data-people="${esc(who)}"` : ""}>${esc(l.label)}</text>`;
      }
      paths += pathFor(d, who);
      continue;
    }
    const sy = l.sy;
    const ty = l.ty;
    if (l.tx.length) {
      if (angular) {
        const bus = sy + (ty - sy) / 2;
        for (const sx of l.sx) d += `M${f(sx)} ${f(sy)}V${f(bus)}`;
        const all = [...l.sx, ...l.tx];
        d += `M${f(Math.min(...all))} ${f(bus)}H${f(Math.max(...all))}`;
        for (const tx of l.tx) d += `M${f(tx)} ${f(bus)}V${f(ty)}`;
        if (l.kind === "offspring" && l.tx.length > 1) {
          // Beside the union, on the side where the line runs further.
          const side = Math.max(...l.tx) - l.sx[0] >= l.sx[0] - Math.min(...l.tx) ? 1 : -1;
          extras += siblingsIcon(l.sx[0] + side * 34, bus, who);
        }
      } else {
        const m = (ty - sy) * 0.5;
        for (const sx of l.sx) {
          for (const tx of l.tx) {
            d += `M${f(sx)} ${f(sy)}C${f(sx)} ${f(sy + m)} ${f(tx)} ${f(ty - m)} ${f(tx)} ${f(ty)}`;
          }
        }
      }
    }
    if (l.kind === "family" && l.sx.length) {
      const mx = f(l.sx[0]);
      extras += `<circle class="marriage" cx="${mx}" cy="${f(sy)}" r="6"${who ? ` data-people="${esc(who)}"` : ""}/>`;
      if (l.label) extras += `<text x="${f(mx + 10)}" y="${f(sy + 4)}"${who ? ` data-people="${esc(who)}"` : ""}>${esc(l.label)}</text>`;
    }
    paths += pathFor(d, who);
  }
  return `${paths}${extras}`;
}

function centerOn(L) {
  const vp = $("#viewport");
  const vw = vp.clientWidth;
  const vh = vp.clientHeight;
  if (!vw || !vh) return;
  const narrow = vw < 640;
  const panelOpen = !$("#panel").hidden && !narrow;
  const usableW = vw - (panelOpen ? 400 : 0);

  const cw = CFG.layout.card_width;
  const ch = CFG.layout.card_height;
  const pad = 24;
  const fitK = Math.min((usableW - pad * 2) / (L.width + cw), (vh - pad * 2) / (L.height + ch));
  const k = clamp(fitK, 0.4, 1.0);
  state.k = k;
  if (fitK >= 0.4) {
    state.x = usableW / 2 - (L.width / 2) * k;
    state.y = vh / 2 - (L.height / 2) * k;
  } else {
    const fx = L.focus.x + cw / 2;
    const fy = L.focus.y + ch / 2;
    state.x = usableW / 2 - fx * k;
    state.y = (narrow ? vh * 0.3 : vh * 0.42) - fy * k;
  }
  applyTransform();
}

function applyTransform() {
  $("#canvas").style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.k})`;
}

function zoomAt(px, py, factor) {
  const nk = clamp(state.k * factor, 0.2, 2.4);
  const ratio = nk / state.k;
  state.x = px - (px - state.x) * ratio;
  state.y = py - (py - state.y) * ratio;
  state.k = nk;
  applyTransform();
}

function zoomWheelAt(px, py, factor) {
  const nk = clamp(state.k * factor, 0.2, 2.4);
  const ratio = nk / state.k;
  state.x = px - (px - state.x) * ratio;
  state.y = py - (py - state.y) * ratio;
  state.k = nk;
  applyWheelTransform();
}

function rotateWheel(delta) {
  state.rotate = (state.rotate + delta) % 360;
  applyWheelTransform();
}

function markSelectedCards() {
  for (const card of $$(".card")) {
    card.classList.toggle("selected", card.dataset.card === state.selected);
  }
  for (const node of $$(".union-card")) {
    node.classList.toggle("selected", node.dataset.union === state.selected);
  }
  for (const row of $$(".outline-row")) {
    const on = Boolean(state.selected)
      && (row.dataset.person === state.selected || row.dataset.family === state.selected);
    row.classList.toggle("selected", on);
  }
  for (const arc of $$(".wheel-arc")) {
    arc.classList.toggle("selected", arc.dataset.card === state.selected);
    arc.classList.toggle("me", arc.dataset.card === state.meId);
  }
}

/**
 * The line to keep bright for a focused person in the tree or list view.
 *
 * @param {string|null} id Focused person.
 * @returns {Set<string>|null} Person ids to keep, or null when no focus applies.
 */
function focusKeep(id) {
  if (!id || !IDX) return null;
  if (state.view === "list") return familyLine(IDX, id);
  return descendantBranch(IDX, id);
}

/**
 * Fade cards, rows and connectors outside the focused person's line.
 *
 * @param {string|null} id Focused person, or null to clear the effect.
 * @returns {void}
 */
function paintLineFocus(id) {
  state.lineFocus = id || null;
  const keep = focusKeep(id);
  const active = Boolean(keep && keep.size);

  for (const card of $$(".card[data-card]")) {
    const pid = card.dataset.card;
    const on = Boolean(keep?.has(pid));
    card.classList.toggle("is-dim", active && !on);
    card.classList.toggle("is-spot", pid === id);
  }
  for (const node of $$(".union-card")) {
    const fam = IDX.families[node.dataset.union];
    const on = Boolean(fam && [fam.father, fam.mother].some((p) => p && keep?.has(p)));
    node.classList.toggle("is-dim", active && !on);
  }
  for (const path of $$("#links [data-people]")) {
    const on = path.dataset.people.split(/\s+/).some((p) => keep?.has(p));
    path.classList.toggle("is-dim", active && !on);
  }
  for (const row of $$(".outline-row")) {
    const owner = row.dataset.owner || row.dataset.person || "";
    const on = Boolean(keep?.has(owner));
    row.classList.toggle("is-dim", active && !on);
    row.classList.toggle("is-spot", owner === id);
  }
}

/**
 * A card's centre in canvas coordinates.
 *
 * @param {HTMLElement} card Card element.
 * @returns {{x:number,y:number}|null} Centre point, or null when unavailable.
 */
function cardCenter(card) {
  if (!card) return null;
  const x = Number.parseFloat(card.style.left);
  const y = Number.parseFloat(card.style.top);
  const w = Number.parseFloat(card.style.width) || CFG.layout.card_width;
  const h = Number.parseFloat(card.style.height) || CFG.layout.card_height;
  if (![x, y, w, h].every(Number.isFinite)) return null;
  return { x: x + w / 2, y: y + h / 2 };
}

/**
 * Zoom and pan the tree so a person and their descendants are in view.
 *
 * This mirrors the wheel spotlight: the person's line stays bright and the
 * viewport moves to that branch. Clicking empty space restores the default view.
 *
 * @param {string} id Person to spotlight.
 * @param {{animate?: boolean}} [options] Set animate false to jump.
 * @returns {void}
 */
function spotlightTree(id, { animate = true } = {}) {
  if (state.view !== "tree" || !state.layout || !IDX.people[id]) return;
  const canvas = $("#canvas");
  const vp = $("#viewport");
  const focusCard = $(`.card[data-card="${CSS.escape(id)}"]`, canvas);
  const center = cardCenter(focusCard);
  if (!center) {
    paintLineFocus(id);
    return;
  }

  const keep = descendantBranch(IDX, id);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const card of $$(".card[data-card]", canvas)) {
    if (!keep.has(card.dataset.card)) continue;
    const x = Number.parseFloat(card.style.left);
    const y = Number.parseFloat(card.style.top);
    const w = Number.parseFloat(card.style.width) || CFG.layout.card_width;
    const h = Number.parseFloat(card.style.height) || CFG.layout.card_height;
    if (![x, y, w, h].every(Number.isFinite)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  if (!Number.isFinite(minX)) {
    minX = center.x - 100;
    maxX = center.x + 100;
    minY = center.y - 60;
    maxY = center.y + 60;
  }

  const vw = vp.clientWidth || window.innerWidth;
  const vh = vp.clientHeight || window.innerHeight;
  const narrow = vw < 640;
  const panelOpen = !$("#panel").hidden && !narrow;
  const usableW = Math.max(vw - (panelOpen ? 400 : 0), vw * 0.4);
  const pad = 80;
  const boxW = Math.max(maxX - minX, CFG.layout.card_width);
  const boxH = Math.max(maxY - minY, CFG.layout.card_height);
  const fitK = Math.min((usableW - pad * 2) / boxW, (vh - pad * 2) / boxH);
  const k = clamp(fitK, 0.35, 1.35);

  if (animate) {
    canvas.classList.add("is-animating");
    clearTimeout(spotlightTree.timer);
    spotlightTree.timer = setTimeout(() => canvas.classList.remove("is-animating"), 450);
  }

  paintLineFocus(id);
  state.k = k;
  state.x = usableW / 2 - ((minX + maxX) / 2) * k;
  state.y = vh / 2 - ((minY + maxY) / 2) * k;
  applyTransform();
}

/**
 * Centre the tree on a person and spotlight that person's family line.
 *
 * @param {string} id Person to focus.
 * @returns {void}
 */
function focusTreePerson(id) {
  if (!IDX.people[id]) return;
  spotlightTree(id);
}

/**
 * Scroll the list to a person and spotlight that person's family line.
 *
 * @param {string} id Person to focus.
 * @returns {void}
 */
function focusListPerson(id) {
  if (!IDX.people[id]) return;
  const row = $(`.outline-row.is-person[data-person="${CSS.escape(id)}"]`, $("#list-stage"));
  row?.scrollIntoView({ block: "center", behavior: "smooth" });
  paintLineFocus(id);
}

/**
 * Clear the tree/list spotlight and restore the default view.
 *
 * @returns {void}
 */
function clearLineFocus() {
  if (!state.lineFocus) return;
  paintLineFocus(null);
  if (state.view === "tree" && state.layout) {
    const canvas = $("#canvas");
    canvas.classList.add("is-animating");
    clearTimeout(spotlightTree.timer);
    spotlightTree.timer = setTimeout(() => canvas.classList.remove("is-animating"), 450);
    centerOn(state.layout);
  }
}

// ---------- Panel ----------

function selectPerson(id) {
  state.selected = id;
  markSelectedCards();
  const p = IDX.people[id];
  if (!p) return;
  const panel = $("#panel");
  panel.classList.remove("vedic-open");
  panel.innerHTML = personPanelHTML(p);
  panel.hidden = false;
  panel.scrollTop = 0;
  syncWheelToPanel();
  // The chart is deliberately NOT re-centred here: opening or closing the
  // details panel must leave the visitor's pan and zoom exactly as they were.
}

function selectUnion(id) {
  const fam = IDX.families[id];
  if (!fam) return;
  state.selected = id;
  markSelectedCards();
  const panel = $("#panel");
  panel.classList.remove("vedic-open");
  panel.innerHTML = unionPanelHTML(fam);
  panel.hidden = false;
  panel.scrollTop = 0;
  syncWheelToPanel();
}

function unionPanelHTML(fam) {
  // Guard against partial data: a union may have only one partner recorded,
  // or its partner/child ids may not resolve to people in this tree.
  fam = fam && typeof fam === "object" ? fam : { id: "?", children: [] };
  const partners = [fam.father, fam.mother].filter((id) => id && IDX.people[id]);
  const children = (fam.children || []).filter((id) => IDX.people[id]);
  const attrs = fam.attributes || {};
  const parts = [];
  parts.push(`<button class="close" type="button" data-action="close" aria-label="Close">×</button>`);
  parts.push(`<div class="person-head" style="--tone:var(--accent)">
      <div class="avatar union-avatar">∞</div>
      <div>
        <h2 class="person-name">Union ${esc(fam.id)}</h2>
        <div class="person-sub">${esc(partners.map((id) => displayName(IDX.people[id])).join(" & ") || "Single partner")}</div>
        ${fam.marriage?.date ? `<div class="person-sub">${esc(fam.marriage.date)}</div>` : ""}
      </div>
    </div>`);

  if (partners.length) {
    parts.push(`<div class="section-title">Partners</div><div class="chips">${partners.map(personChip).join("")}</div>`);
  }
  if (children.length) {
    parts.push(`<div class="section-title">Offsprings</div><div class="chips">${children.map(personChip).join("")}</div>`);
  }
  const facts = [];
  if (attrs.REF_NAME) facts.push(factRow("Sheet reference", esc(attrs.REF_NAME)));
  if (fam.notes) facts.push(factRow("Notes", esc(fam.notes)));
  if (facts.length) parts.push(`<div class="section-title">Union record</div><ul class="facts">${facts.join("")}</ul>`);
  parts.push(`<p class="relation">Unions are derived from <code>spouseOf</code> edges in the KG tab; children come from <code>parentOf</code> and <code>childOf</code> edges.</p>`);
  return parts.join("");
}

function hidePanel() {
  $("#panel").hidden = true;
  $("#panel").classList.remove("vedic-open");
  state.selected = null;
  markSelectedCards();
  syncWheelToPanel();
}

function factRow(key, value) {
  return `<li><span class="k">${esc(key)}</span><span>${value}</span></li>`;
}

function personChip(id) {
  const p = IDX.people[id];
  if (!p) return "";
  return `<button type="button" class="chip" data-focus="${esc(id)}" style="--tone:${toneVar(p.gender)}">
    <span class="dot"></span>${esc(displayName(p))}${yearsText(p) ? ` <span class="muted">${esc(yearsText(p))}</span>` : ""}
  </button>`;
}

function personPanelHTML(p) {
  const parts = [];
  const meName = state.meId ? nameOf(state.meId) : null;
  const subtitle = [yearsText(p), p.birth?.place].filter(Boolean).join(" · ");
  const vedic = vedicFor(p);
  const auth = googleAuthFor(p);

  parts.push(`<button class="close" type="button" data-action="close" aria-label="Close">×</button>`);
  parts.push(`<div class="person-head" style="--tone:${toneVar(p.gender)}">
      ${avatarHTML(p, "avatar")}
      <div>
        <h2 class="person-name">${esc(displayName(p))}</h2>
        ${p.name.alternates?.length && !p.hidden ? `<div class="person-sub">also: ${esc(p.name.alternates.join(", "))}</div>` : ""}
        ${subtitle ? `<div class="person-sub">${esc(subtitle)}</div>` : ""}
        ${p.hidden ? `<div class="person-sub">Details are private.</div>` : ""}
      </div>
    </div>`);

  if (state.meId && state.meId !== p.id) {
    const rel = relationship(IDX, state.meId, p.id);
    const sentence = rel ? sentenceFor(rel, displayName(p), meName) : null;
    parts.push(`<p class="relation">${esc(sentence || `No family link to ${meName} in this tree.`)}</p>`);
  } else if (state.meId === p.id) {
    parts.push(`<p class="relation">This is you.</p>`);
  }

  if (auth) {
    parts.push(`<div class="google-profile">
      ${auth.picture ? `<img src="${esc(auth.picture)}" alt="" referrerpolicy="no-referrer">` : ""}
      <div class="google-profile-text">
        <strong>${esc(auth.name || "Google account")}</strong>
        ${auth.email ? `<span>${esc(auth.email)}</span>` : ""}
        ${auth.sub ? `<span class="muted">Google account ID: ${esc(auth.sub)}</span>` : ""}
      </div>
    </div>`);
  }

  const buttons = [`<button class="btn primary" type="button" data-focus="${esc(p.id)}">Center tree here</button>`];
  if (state.meId === p.id) buttons.push(`<button class="btn" type="button" data-action="unme">Clear “me”</button>`);
  else if (!p.hidden) buttons.push(`<button class="btn" type="button" data-action="me" data-id="${esc(p.id)}">${esc(CFG.text.set_me)}</button>`);
  if (!p.hidden) {
    if (state.vault?.role === "edit") buttons.push(`<button class="btn" type="button" data-action="rename" data-id="${esc(p.id)}">Rename</button>`);
    buttons.push(`<button class="btn" type="button" data-action="photo" data-id="${esc(p.id)}">${safeAvatar(p.avatar) ? "Change photo" : "Add photo"}</button>`);
    if (safeAvatar(p.avatar)) buttons.push(`<button class="btn" type="button" data-action="unphoto" data-id="${esc(p.id)}">Remove photo</button>`);
  }
  if (vedic) buttons.push(`<button class="btn vedic-btn" type="button" data-action="vedic" aria-expanded="false" aria-controls="vedic-${esc(p.id)}">Vedic roots</button>`);
  if (canCast(FAMILY?.members.get(p.id))) buttons.push(`<button class="btn jatagam-btn" type="button" data-action="jatagam" data-id="${esc(p.id)}">Jatagam</button>`);
  parts.push(`<div class="actions">${buttons.join("")}</div>`);

  if (vedic) {
    const rows = vedic.fields
      .map((f) => {
        const help = vedic.helps?.[f.key];
        const info = help
          ? `<button class="info-btn" type="button" data-info-key="${esc(f.key)}" aria-label="About ${esc(f.label)}">i</button>`
          : "";
        return `<li><span class="k">${esc(f.label)} ${info}</span><span>${f.html}</span></li>`;
      })
      .join("");
    const helpPayload = JSON.stringify(vedic.helps || {}).replace(/</g, "\\u003c");
    parts.push(`<section class="vedic-section" id="vedic-${esc(p.id)}" data-vedic="1" hidden>
      <div class="section-title">Vedic roots <button class="info-btn" type="button" data-info-key="vedic_roots" aria-label="About Vedic roots">i</button></div>
      <p class="vedic-lead">From Surya Vadyaar, the family priest. The pravara follows from the gotra.</p>
      <ul class="facts vedic-facts">${rows}</ul>
      <div class="vedic-help" data-vedic-help hidden></div>
      <script type="application/json" data-vedic-helps>${helpPayload}</script>
      ${PRIEST ? `<p><button class="btn" type="button" data-action="vadyaar" data-id="${esc(p.id)}">Ask Surya Vadyaar</button></p>` : ""}
    </section>`);
  }

  const stories = (p.stories || []).map((sid) => IDX.notes[sid]).filter(Boolean);
  if (stories.length) {
    parts.push(`<div class="section-title">${esc(CFG.narratives.section_title || "Stories")}</div>`);
    parts.push(stories.map((n) => `<button type="button" class="story-card-mini" data-story="${esc(n.id)}">
        <strong>${esc(storyTitle(n))}</strong><span>${readMinutes(n.words)} min read</span></button>`).join(""));
  }

  const facts = [];
  if (p.birth) facts.push(factRow("Born", esc([p.birth.date, p.birth.place].filter(Boolean).join(" · ")) || "—"));
  if (p.death) facts.push(factRow("Died", esc([p.death.date, p.death.place].filter(Boolean).join(" · ")) || "—"));
  for (const ev of p.events || []) {
    const label = ev.type;
    const value = [ev.date, ev.place, ev.description].filter(Boolean).map(esc).join(" · ");
    if (value) facts.push(factRow(label, value));
  }
  if (facts.length) {
    parts.push(`<div class="section-title">Life</div><ul class="facts">${facts.join("")}</ul>`);
  }

  // Ritual dates, computed from this tree by Surya Vadyaar.
  if (PANCHANG?.available && !p.hidden) {
    const tithiRows = PANCHANG.personRowsHTML(p.id);
    if (tithiRows) {
      parts.push(`<div class="section-title">Tithis</div><ul class="facts">${tithiRows}</ul>
        <p><button class="btn" type="button" data-action="panchang" data-id="${esc(p.id)}">Open in ${esc(CFG.text.panchang_tab || "Calendar")}</button></p>`);
    }
  }

  const famBlocks = [];
  const pf = p.parent_family ? IDX.families[p.parent_family] : null;
  const parents = pf ? [pf.father, pf.mother].filter(Boolean) : [];
  if (parents.length) famBlocks.push(`<div class="section-title">Parents</div><div class="chips">${parents.map(personChip).join("")}</div>`);
  const siblings = pf ? pf.children.filter((c) => c !== p.id && IDX.people[c]) : [];
  if (siblings.length) famBlocks.push(`<div class="section-title">Siblings</div><div class="chips">${siblings.map(personChip).join("")}</div>`);
  for (const fid of p.families || []) {
    const fam = IDX.families[fid];
    if (!fam) continue;
    const other = partnerOf(fam, p.id);
    const marriage = fam.marriage?.year ? ` · m. ${fam.marriage.year}` : "";
    const kids = fam.children.filter((c) => IDX.people[c]);
    const label = other ? `With ${esc(nameOf(other))}${esc(marriage)}` : `Children${esc(marriage)}`;
    famBlocks.push(`<div class="section-title">${label}</div>`);
    if (other) famBlocks.push(`<div class="chips">${personChip(other)}</div>`);
    if (kids.length) famBlocks.push(`<div class="chips">${kids.map(personChip).join("")}</div>`);
  }

  if (famBlocks.length) parts.push(famBlocks.join(""));

  const notes = (p.notes || []).map((id) => IDX.notes[id]).filter((n) => n && !n.is_story);
  if (notes.length) {
    parts.push(`<details class="section-title-wrap"><summary>Notes (${notes.length})</summary><div class="notes">${notes
      .map((n) => n.paragraphs.map((t) => `<p>${esc(t)}</p>`).join(""))
      .join("")}</div></details>`);
  }

  if (CFG.site.repo && !p.hidden) {
    const title = `Correction: ${displayName(p)} (${p.id})`;
    const body = [
      `Person: ${displayName(p)} (${p.id})`,
      "",
      "What is wrong or missing?",
      "",
      "Source or evidence (if any):",
      "",
      "Has this person died? If so, when and where?",
    ].join("\n");
    const url = `https://github.com/${CFG.site.repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
    parts.push(`<div class="section-title">Help improve this</div>
      <p class="muted-note">Spot a mistake or something missing?</p>
      <a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Suggest a correction</a>`);
  }

  return parts.join("");
}

function refreshMeChip() {
  const chip = $("#me-chip");
  if (!chip) return;
  if (state.meId && IDX?.people[state.meId]) {
    chip.hidden = false;
    chip.dataset.focus = state.meId;
    chip.textContent = `◉ ${displayName(IDX.people[state.meId])}`;
    chip.title = "Center the tree on yourself";
  } else {
    chip.hidden = true;
  }
}

// ---------- Google sign-in ----------
//
// Client-side Google Identity Services. This identifies a visitor and can
// auto-set "This is me"; it is not access control. The published tree data is
// still public, so the only privacy gate is the importer: living people's
// places are reduced to city level in scripts/import_sheet.py.

function readStoredAuth() {
  try {
    const raw = store.get(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.email !== "string" || !parsed.email) return null;
    return {
      email: parsed.email.toLowerCase(),
      name: typeof parsed.name === "string" ? parsed.name : "",
      picture: safeImageUrl(parsed.picture),
      sub: typeof parsed.sub === "string" ? parsed.sub : "",
      pid: typeof parsed.pid === "string" ? parsed.pid : null,
    };
  } catch {
    return null;
  }
}

/**
 * Accept only https image URLs (Google avatars) so a tampered credential or
 * stored value can never smuggle another scheme into an `src` attribute.
 *
 * @param {unknown} value Candidate URL.
 * @returns {string} The URL when it is https, otherwise an empty string.
 */
function safeImageUrl(value) {
  return typeof value === "string" && /^https:\/\//i.test(value) ? value : "";
}

/**
 * Check the claims of a Google ID token that this static page can verify. The
 * signature cannot be verified client-side, so this is identification, not
 * access control; it still rejects tokens minted for another app or expired.
 *
 * @param {{aud?: string, iss?: string, exp?: number}} payload Decoded claims.
 * @param {string} clientId The OAuth client id this site is configured with.
 * @returns {boolean} True when audience, issuer and expiry are acceptable.
 */
function googleClaimsValid(payload, clientId) {
  if (!payload || payload.aud !== clientId) return false;
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") return false;
  return typeof payload.exp === "number" && payload.exp * 1000 > Date.now();
}

function decodeJwt(token) {
  const part = String(token || "").split(".")[1];
  if (!part) throw new Error("Invalid Google credential");
  const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function mappedPersonId(google, email) {
  const key = String(email || "").toLowerCase();
  if (!key) return null;

  // First check config.yml mapping
  const people = Object.fromEntries(
    Object.entries(google?.people || {}).map(([k, v]) => [String(k).toLowerCase(), v]),
  );
  let pid = people[key];
  if (pid && IDX?.people[pid] && !IDX.people[pid].hidden) return pid;

  // Fall back to EMAIL attribute in sheet data
  if (IDX?.people) {
    for (const [id, person] of Object.entries(IDX.people)) {
      if (person.hidden) continue;
      const personEmail = String(person.attributes?.EMAIL || "").toLowerCase();
      if (personEmail && personEmail === key) return id;
    }
  }

  return null;
}

function initAuth() {
  const google = treeAuth();
  const box = $("#auth");
  if (!box) return;
  if (!google?.client_id) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  // Google only signs people in from origins registered on the OAuth client
  // ("Authorized JavaScript origins"); anywhere else it shows a blocking
  // "doesn't comply with Google's OAuth 2.0 policy" page (origin_mismatch).
  // When the config lists the registered origins, explain that here instead.
  const origins = (google.authorized_origins || []).map((o) => String(o).replace(/\/$/, ""));
  if (origins.length && !origins.includes(location.origin)) {
    box.innerHTML = `<span class="auth-error" role="status">Google sign-in works at ${esc(origins[0])}</span>`;
    return;
  }
  if (window.google?.accounts?.id) {
    setupGoogle();
    return;
  }
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.async = true;
  script.defer = true;
  script.onload = () => setupGoogle();
  script.onerror = () => {
    googleReady = false;
    renderAuth();
    if (!state.auth) box.hidden = true;
  };
  document.head.appendChild(script);
  renderAuth();
}

function setupGoogle() {
  const google = treeAuth();
  if (!google?.client_id || !window.google?.accounts?.id) return;
  googleReady = true;
  window.google.accounts.id.initialize({
    client_id: google.client_id,
    callback: handleGoogleCredential,
    auto_select: false,
    cancel_on_tap_outside: true,
  });
  renderAuth();
}

function renderAuth() {
  const box = $("#auth");
  if (!box) return;
  const google = treeAuth();
  if (!google?.client_id) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;

  if (state.auth) {
    const name = state.auth.name || state.auth.email || "Google account";
    const person = state.auth.pid && IDX?.people[state.auth.pid] && !IDX.people[state.auth.pid].hidden
      ? IDX.people[state.auth.pid]
      : null;
    const avatar = state.auth.picture
      ? `<img class="auth-avatar" src="${esc(state.auth.picture)}" alt="" referrerpolicy="no-referrer">`
      : `<span class="auth-avatar">${esc((name[0] || "G").toUpperCase())}</span>`;
    box.innerHTML = `
      <button class="auth-chip" type="button" data-auth="toggle" aria-haspopup="menu" aria-expanded="false">
        ${avatar}<span class="auth-name">${esc(name)}</span>
      </button>
      <div class="auth-menu" id="auth-menu" role="menu" hidden>
        <div class="auth-menu-head"><strong>${esc(name)}</strong><span>${esc(state.auth.email || "")}</span></div>
        <div class="auth-menu-link">${person ? `Linked to ${esc(displayName(person))}` : "No family member is linked to this account."}</div>
        <button type="button" role="menuitem" data-auth="signout">Sign out</button>
      </div>`;
    return;
  }

  box.innerHTML = `${state.authError ? `<span class="auth-error" role="status">${esc(state.authError)}</span>` : ""}<div id="google-signin"></div>`;
  if (googleReady && window.google?.accounts?.id) {
    const slot = box.querySelector("#google-signin");
    if (slot) {
      window.google.accounts.id.renderButton(slot, {
        type: "standard",
        theme: document.documentElement.dataset.mode === "dark" ? "filled_black" : "outline",
        size: "large",
        shape: "pill",
        text: "signin_with",
        logo_alignment: "left",
        width: 190,
      });
    }
  }
}

function handleGoogleCredential(response) {
  const google = treeAuth();
  let payload;
  try {
    payload = decodeJwt(response.credential);
  } catch {
    setAuthError("Google sign-in failed. Please try again.");
    return;
  }
  if (!googleClaimsValid(payload, google.client_id)) {
    setAuthError("Google sign-in could not be verified. Please try again.");
    return;
  }
  if (!payload?.email) {
    setAuthError("Google did not return an email address.");
    return;
  }
  if (payload.email_verified === false) {
    setAuthError("Please verify your Google email first.");
    return;
  }

  const email = payload.email.toLowerCase();
  const allowed = (google.allowed_domains || []).map((d) => String(d).toLowerCase()).filter(Boolean);
  const allowedEmails = (google.allowed_emails || []).map((e) => String(e).toLowerCase()).filter(Boolean);
  const domain = email.split("@")[1] || "";
  if (allowedEmails.length && allowedEmails.includes(email)) {
    // explicit email allowlist wins
  } else if (allowed.length && !allowed.includes(domain)) {
    setAuthError(`Only ${allowed.join(", ")} accounts can sign in.`);
    return;
  }

  const linked = mappedPersonId(google, email);
  state.auth = {
    email,
    name: payload.name || "",
    picture: safeImageUrl(payload.picture),
    sub: payload.sub || "",
    pid: linked,
  };
  state.authError = null;
  store.set(AUTH_KEY, JSON.stringify(state.auth));
  if (linked && google.auto_me !== false && chosenMe() === undefined) {
    showMe(linked);
    state.authMe = true;
  }

  renderAuth();
  renderTreeSelector();
  refreshMeChip();
  if (state.selected) selectPerson(state.selected, { silent: true });
}

function signOutGoogle() {
  const id = window.google?.accounts?.id;
  if (id?.disableAutoSelect) id.disableAutoSelect();
  const authPid = state.auth?.pid;
  store.remove(AUTH_KEY);
  state.auth = null;
  state.authError = null;
  if (state.authMe && authPid && state.meId === authPid) showMe(null);
  state.authMe = false;
  renderAuth();
  refreshMeChip();
  if (state.selected) selectPerson(state.selected, { silent: true });
}

function setAuthError(message) {
  state.authError = message;
  renderAuth();
  window.setTimeout(() => {
    if (state.authError === message) {
      state.authError = null;
      renderAuth();
    }
  }, 6000);
}

// ---------- People list ----------

function renderPeople() {
  const q = ($("#people-filter").value || "").trim().toLowerCase();
  const visible = DATA.people.filter((p) => !p.hidden);
  const matches = (p) => !q || `${displayName(p)} ${p.birth?.place || ""} ${p.death?.place || ""}`.toLowerCase().includes(q);
  const sorted = visible
    .filter(matches)
    .sort((a, b) => (a.name.surname || a.name.display).localeCompare(b.name.surname || b.name.display) || displayName(a).localeCompare(displayName(b)));
  let html = "";
  let letter = "";
  for (const p of sorted) {
    const key = ((p.name.surname || p.name.display || "?")[0] || "?").toUpperCase();
    if (key !== letter) {
      letter = key;
      html += `<div class="group-label">${esc(letter)}</div>`;
    }
    const yrs = yearsText(p);
    html += `<button class="person-row" type="button" data-focus="${esc(p.id)}" style="--tone:${toneVar(p.gender)}">
      ${avatarHTML(p)}
      <span class="who"><strong>${esc(displayName(p))}</strong><span>${esc([yrs, p.birth?.place].filter(Boolean).join(" · "))}</span></span>
    </button>`;
  }
  const privateCount = DATA.people.length - visible.length;
  if (privateCount) html += `<p class="note-count">${privateCount} living family members are kept private.</p>`;
  $("#people-list").innerHTML = html || `<p class="note-count">No matches.</p>`;
}

// ---------- Panchangam (tithi calendar) ----------

async function openPanchang(personId, params) {
  const year = /^\d{4}$/.test(params.y || "") ? Number(params.y) : null;
  const kind = String(params.k || "");
  PANCHANG.state.person = personId && IDX.people[personId] ? personId : null;
  if (year && PANCHANG.years().includes(year)) PANCHANG.state.year = year;
  if (KIND_LABELS[kind]) PANCHANG.state.kind = kind;
  $("#panchang-list").innerHTML = `<p class="note-count">Loading…</p>`;
  renderPanchangControls();
  // A person view spans all years, so make sure every year is loaded.
  if (PANCHANG.state.person) await PANCHANG.prefetchAll();
  else await PANCHANG.ensureYear(PANCHANG.state.year);
  renderPanchang();
}

function renderPanchangControls() {
  const yearSel = $("#panchang-year");
  if (!yearSel.options.length) {
    yearSel.innerHTML = PANCHANG.years().map((y) => `<option value="${y}">${y}</option>`).join("");
  }
  yearSel.value = String(PANCHANG.state.year);
  yearSel.disabled = Boolean(PANCHANG.state.person);
  const kindSel = $("#panchang-kind");
  if (!kindSel.options.length) {
    const counts = PANCHANG.index?.counts || {};
    const kinds = KIND_ORDER.filter((k) => counts[k]);
    kindSel.innerHTML = `<option value="">All events</option>`
      + kinds.map((k) => `<option value="${k}">${esc(KIND_LABELS[k])}</option>`).join("");
  }
  kindSel.value = PANCHANG.state.kind;
  const filter = $("#panchang-filter");
  if (document.activeElement !== filter && filter.value !== PANCHANG.state.q) filter.value = PANCHANG.state.q;
}

function renderPanchang() {
  if (!PANCHANG?.available) return;
  renderPanchangControls();
  const banner = $("#panchang-person-banner");
  if (PANCHANG.state.person && IDX.people[PANCHANG.state.person]) {
    banner.hidden = false;
    banner.innerHTML = `Dates for <strong>${esc(nameOf(PANCHANG.state.person))}</strong>, all years. <button class="btn" type="button" data-panchang-action="clear-person">Show everyone</button>`;
  } else {
    banner.hidden = true;
    banner.innerHTML = "";
  }
  $("#panchang-list").innerHTML = panchangListHTML(PANCHANG.events(), PANCHANG.helpers);
}

/**
 * Open Surya Vadyaar with this family, on one person's page when given.
 *
 * @param {string} [pid] Person id.
 * @param {string} [page] Section to open.
 * @returns {void}
 */
function askVadyaar(pid = "", page = "profile") {
  if (!PRIEST || !DATA) return;
  openVadyaar(PRIEST.url, DATA, IDX.people[pid]?.uid || "", page);
}

// ---------- Stories ----------

function renderStoriesIndex() {
  const select = $("#stories-person");
  if (!select.options.length) {
    const subjects = new Set(IDX.stories.flatMap((n) => n.people));
    const opts = [...subjects].map((id) => ({ id, name: nameOf(id) })).sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = `<option value="">All people</option>` + opts.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("");
  }
  const q = ($("#stories-filter").value || "").trim().toLowerCase();
  const who = select.value;
  const list = IDX.stories.filter((n) => {
    if (who && !n.people.includes(who)) return false;
    if (!q) return true;
    return `${storyTitle(n)} ${n.paragraphs.join(" ")} ${n.people.map(nameOf).join(" ")}`.toLowerCase().includes(q);
  });
  $("#story-grid").innerHTML = list.map((n) => {
    const excerpt = (n.paragraphs[0] || "").slice(0, 220);
    const names = n.people.map(nameOf).join(", ");
    return `<button type="button" class="story-tile" data-story="${esc(n.id)}">
      <h3>${esc(storyTitle(n))}</h3>
      <p>${esc(excerpt)}${(n.paragraphs[0] || "").length > 220 ? "…" : ""}</p>
      <div class="meta">${names ? `<span>${esc(names)}</span>` : ""}<span>${readMinutes(n.words)} min read</span>${n.updated ? `<span>${esc(formatDate(n.updated))}</span>` : ""}</div>
    </button>`;
  }).join("") || `<p class="note-count">No stories match.</p>`;
}

function renderStory(id) {
  const n = id && IDX.notes[id];
  const article = $("#story");
  if (!n || !n.is_story) {
    article.innerHTML = `<p>That story could not be found.</p>`;
    return;
  }
  const names = n.people.filter((pid) => IDX.people[pid]).map((pid) => `<button type="button" class="chip" data-focus="${esc(pid)}" style="--tone:${toneVar(IDX.people[pid].gender)}"><span class="dot"></span>${esc(nameOf(pid))}</button>`).join("");
  const others = n.people.flatMap((pid) => (IDX.people[pid]?.stories || []).filter((sid) => sid !== id))
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((sid) => IDX.notes[sid])
    .filter(Boolean);
  article.innerHTML = `
    <button class="back" type="button" data-action="back">← ${esc(CFG.text.back)}</button>
    <h1 class="story-title">${esc(storyTitle(n))}</h1>
    <div class="story-byline">
      ${n.updated ? `<span>Updated ${esc(formatDate(n.updated))}</span>` : ""}
      <span>${readMinutes(n.words)} min read</span>
      ${n.tags?.length ? `<span>${esc(n.tags.join(" · "))}</span>` : ""}
    </div>
    <div class="story-body">${n.paragraphs.map((t) => `<p>${esc(t).replace(/\n/g, "<br>")}</p>`).join("")}</div>
    <div class="story-foot">
      ${names ? `<div class="section-title">${esc(CFG.text.tagged_people)}</div><div class="chips">${names}</div>` : ""}
      ${others.length ? `<div class="section-title">More stories</div>${others.map((o) => `<button type="button" class="story-card-mini" data-story="${esc(o.id)}"><strong>${esc(storyTitle(o))}</strong><span>${readMinutes(o.words)} min read</span></button>`).join("")}` : ""}
    </div>`;
  window.scrollTo?.(0, 0);
  const view = $("#view-story");
  if (view) view.scrollTop = 0;
}

// ---------- Search ----------

let searchItems = [];
let activeIndex = -1;

function searchPeople(q) {
  const term = q.trim().toLowerCase();
  if (!term) return [];
  return DATA.people
    .filter((p) => !p.hidden && `${displayName(p)} ${(p.name.alternates || []).join(" ")}`.toLowerCase().includes(term))
    .sort((a, b) => {
      const aStarts = displayName(a).toLowerCase().startsWith(term) ? 0 : 1;
      const bStarts = displayName(b).toLowerCase().startsWith(term) ? 0 : 1;
      return aStarts - bStarts || displayName(a).localeCompare(displayName(b));
    })
    .slice(0, 8);
}

function renderSearch() {
  const list = $("#search-results");
  const q = $("#search").value;
  searchItems = searchPeople(q);
  activeIndex = searchItems.length ? 0 : -1;
  if (!q.trim()) {
    list.hidden = true;
    return;
  }
  list.hidden = false;
  list.innerHTML = searchItems.length
    ? searchItems.map((p, i) => `<li role="option" data-focus="${esc(p.id)}" aria-selected="${i === activeIndex}">
        <span>${esc(displayName(p))}</span><span class="muted">${esc(yearsText(p))}</span></li>`).join("")
    : `<li class="muted">No one matches “${esc(q)}”</li>`;
}

function setActive(i) {
  const items = $$("#search-results li[role='option']");
  activeIndex = clamp(i, 0, items.length - 1);
  items.forEach((li, idx) => li.setAttribute("aria-selected", idx === activeIndex));
}

function closeSearch() {
  $("#search-results").hidden = true;
}

// ---------- Events ----------

let dragMoved = false;

function bindTopbar() {
  const topbar = $("#topbar");
  const topbarToggle = $("#topbar-toggle");
  if (!topbar || !topbarToggle || topbarToggle.dataset.bound) return;
  topbarToggle.dataset.bound = "1";
  topbarToggle.addEventListener("click", () => {
    const expanded = topbar.classList.toggle("expanded");
    topbarToggle.setAttribute("aria-expanded", String(expanded));
  });
  // Close the mobile tray when a navigation or search choice is made.
  $("#topbar-tray").addEventListener("click", (e) => {
    if (e.target.closest(".tabs a, .me-chip, .auth-chip, #search, .tree-chip")) {
      topbar.classList.remove("expanded");
      topbarToggle.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("click", (e) => {
    if (!topbar.classList.contains("expanded")) return;
    if (e.target.closest("#topbar")) return;
    topbar.classList.remove("expanded");
    topbarToggle.setAttribute("aria-expanded", "false");
  });
}

function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;
  const vp = $("#viewport");
  const pointers = new Map();
  let lastPinch = null;

  vp.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragMoved = false;
    vp.classList.add("dragging");
  });
  window.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
      state.x += dx;
      state.y += dy;
      applyTransform();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = vp.getBoundingClientRect();
      const cx = (a.x + b.x) / 2 - rect.left;
      const cy = (a.y + b.y) / 2 - rect.top;
      if (lastPinch) {
        dragMoved = true;
        zoomAt(cx, cy, dist / lastPinch);
      }
      lastPinch = dist;
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinch = null;
    if (!pointers.size) vp.classList.remove("dragging");
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);

  vp.addEventListener("wheel", (e) => {
    // Ctrl/⌘ + wheel belongs to the browser's page zoom; only a plain wheel
    // zoom pans the tree.
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  $("#zoom-in").addEventListener("click", () => zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1.2));
  $("#zoom-out").addEventListener("click", () => zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1 / 1.2));
  $("#zoom-fit").addEventListener("click", () => state.layout && centerOn(state.layout));

  $("#view-switch").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-view]");
    if (!b) return;
    go("tree", state.focus, { v: b.dataset.view, o: state.orientation });
  });

  $("#orientation-switch").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-orientation]");
    if (!b) return;
    go("tree", state.focus, { v: state.view, o: b.dataset.orientation });
  });

  $("#lineage-switch").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-lineage]");
    if (!b) return;
    go("tree", state.focus, { v: "wheel", o: state.orientation, l: b.dataset.lineage });
  });

  // Wheel view: drag to pan, plain wheel to zoom the wheel, Shift+drag to
  // rotate. Two-finger pinch is left to the browser (page zoom) via
  // touch-action: pinch-zoom, so there is deliberately no pinch branch here.
  const wheelStage = $("#wheel-stage");
  const wheelPointers = new Map();
  let wheelRotating = false;

  wheelStage.addEventListener("pointerdown", (e) => {
    wheelPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    wheelRotating = e.shiftKey;
    dragMoved = false;
    $("#wheel-canvas").classList.remove("is-animating");
    wheelStage.classList.add("dragging");
  });
  window.addEventListener("pointermove", (e) => {
    if (!wheelPointers.has(e.pointerId)) return;
    const prev = wheelPointers.get(e.pointerId);
    wheelPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (wheelPointers.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
      if (wheelRotating || e.shiftKey) {
        // Pivot around the wheel centre, which is what state.x/state.y tracks,
        // so a rotated wheel never swings away from the pointer.
        const cx = state.x;
        const cy = state.y;
        const a1 = Math.atan2(prev.y - cy, prev.x - cx);
        const a2 = Math.atan2(e.clientY - cy, e.clientX - cx);
        state.rotate = (state.rotate + (a2 - a1) * 180 / Math.PI) % 360;
        applyWheelTransform();
      } else {
        state.x += dx;
        state.y += dy;
        applyWheelTransform();
      }
    } else if (wheelPointers.size > 1) {
      // A second finger means the visitor is pinching the page, not panning
      // the wheel. Mark the gesture as a drag so the click-to-zoom shortcut
      // does not fire when it ends; the browser handles the pinch itself.
      dragMoved = true;
    }
  });
  const endWheelPointer = (e) => {
    wheelPointers.delete(e.pointerId);
    if (!wheelPointers.size) wheelStage.classList.remove("dragging");
  };
  window.addEventListener("pointerup", endWheelPointer);
  window.addEventListener("pointercancel", endWheelPointer);

  wheelStage.addEventListener("wheel", (e) => {
    // Ctrl/⌘ + wheel is the browser's own page zoom (a trackpad pinch arrives
    // this way too). Let it through untouched: page zoom and wheel zoom are
    // different things, and swallowing it here made the page feel stuck.
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const rect = wheelStage.getBoundingClientRect();
    zoomWheelAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  $("#wheel-rotate-left").addEventListener("click", () => rotateWheel(-30));
  $("#wheel-rotate-right").addEventListener("click", () => rotateWheel(30));
  $("#wheel-fit").addEventListener("click", () => state.layout && centerWheel(state.layout));
  // Explicit wheel-zoom controls: the affordance that says "this zooms the
  // wheel", as opposed to browser page zoom or a pinch gesture.
  $("#wheel-zoom-in").addEventListener("click", () => zoomWheelAt(state.x, state.y, 1.4));
  $("#wheel-zoom-out").addEventListener("click", () => zoomWheelAt(state.x, state.y, 1 / 1.4));

  // Wheel navigation: back out to the parent of the current focus, or jump to
  // the oldest known ancestor along the parent chain.
  $("#wheel-up").addEventListener("click", () => {
    const parentId = parentOf(state.focus);
    if (parentId) go("tree", parentId, { v: "wheel", o: state.orientation, l: state.lineage });
  });
  $("#wheel-root").addEventListener("click", () => {
    const rootId = topAncestorOf(state.focus);
    if (rootId) go("tree", rootId, { v: "wheel", o: state.orientation, l: state.lineage });
  });

  $("#wheel-canvas").addEventListener("click", (e) => {
    if (dragMoved) return;
    const arc = e.target.closest("[data-card]");
    if (arc) {
      const id = arc.dataset.card;
      if (!id || !IDX.people[id]) return;
      if (arc.classList.contains("is-parent")) {
        // Click the parent-generation ghost ring to re-root the wheel upward.
        go("tree", id, { v: "wheel", o: state.orientation, l: state.lineage });
      } else {
        selectPerson(id);
        spotlightWheel(id);
      }
      return;
    }
  });

  // Empty space (inside or outside the wheel) puts the default view back.
  wheelStage.addEventListener("click", (e) => {
    if (dragMoved) return;
    if (e.target.closest("[data-card], button, .wheel-legend, .zoom")) return;
    resetWheelSpotlight();
  });

  // Light, translucent hover tooltip for names.
  const wheelTooltip = $("#wheel-tooltip");
  function showWheelTooltip(text, clientX, clientY) {
    wheelTooltip.textContent = text;
    wheelTooltip.hidden = false;
    const rect = wheelTooltip.getBoundingClientRect();
    let left = clientX + 12;
    let top = clientY + 12;
    if (left + rect.width > window.innerWidth) left = clientX - rect.width - 8;
    if (top + rect.height > window.innerHeight) top = clientY - rect.height - 8;
    wheelTooltip.style.left = `${left}px`;
    wheelTooltip.style.top = `${top}px`;
    wheelTooltip.classList.add("is-visible");
  }
  function hideWheelTooltip() {
    wheelTooltip.classList.remove("is-visible");
    setTimeout(() => {
      if (!wheelTooltip.classList.contains("is-visible")) wheelTooltip.hidden = true;
    }, 150);
  }
  $("#wheel-canvas").addEventListener("pointerover", (e) => {
    const arc = e.target.closest("[data-card]");
    if (!arc) return;
    const p = IDX.people[arc.dataset.card];
    if (!p) return;
    showWheelTooltip(displayName(p).toUpperCase(), e.clientX, e.clientY);
  }, true);
  $("#wheel-canvas").addEventListener("pointermove", (e) => {
    const arc = e.target.closest("[data-card]");
    if (!arc) { hideWheelTooltip(); return; }
    const p = IDX.people[arc.dataset.card];
    if (!p) { hideWheelTooltip(); return; }
    const text = displayName(p).toUpperCase();
    if (wheelTooltip.textContent !== text) wheelTooltip.textContent = text;
    const rect = wheelTooltip.getBoundingClientRect();
    let left = e.clientX + 12;
    let top = e.clientY + 12;
    if (left + rect.width > window.innerWidth) left = e.clientX - rect.width - 8;
    if (top + rect.height > window.innerHeight) top = e.clientY - rect.height - 8;
    wheelTooltip.style.left = `${left}px`;
    wheelTooltip.style.top = `${top}px`;
  }, true);
  $("#wheel-canvas").addEventListener("pointerleave", () => hideWheelTooltip(), true);

  $("#list-stage").addEventListener("click", (e) => {
    const action = e.target.closest("[data-list-action]");
    if (action) {
      if (action.dataset.listAction === "expand") {
        state.collapsed.clear();
      } else {
        const full = layoutOutline(IDX, state.focus, {});
        if (full) {
          state.collapsed = new Set(full.rows
            .filter((row) => row.kind === "person" && row.hasDetails)
            .map((row) => row.personId));
        }
      }
      state.listGen = null;
      renderListStage(state.focus, { preserveScroll: true });
      renderGenerationsRail();
      paintLineFocus(state.lineFocus);
      return;
    }

    const toggle = e.target.closest("[data-toggle-person]");
    if (toggle) {
      const id = toggle.dataset.togglePerson;
      if (!id) return;
      if (state.collapsed.has(id)) state.collapsed.delete(id);
      else state.collapsed.add(id);
      state.listGen = null;
      renderListStage(state.focus, { preserveScroll: true });
      paintLineFocus(state.lineFocus);
      document.querySelector(`#list-stage [data-toggle-person="${CSS.escape(String(id))}"]`)?.focus({ preventScroll: true });
      renderGenerationsRail();
      return;
    }

    const pill = e.target.closest(".outline-pill[data-person]");
    if (pill) {
      const id = pill.dataset.person;
      if (id && IDX.people[id]) {
        selectPerson(id);
        focusListPerson(id);
      }
      return;
    }

    // Empty list space clears the spotlight (keeps the panel selection).
    if (!e.target.closest(".outline-pill, .outline-toggle, .list-toolbar, button, a")) {
      clearLineFocus();
    }
  });

  $("#cards").addEventListener("click", (e) => {
    if (dragMoved) return;
    const union = e.target.closest("[data-union]");
    if (union) return selectUnion(union.dataset.union);
    const card = e.target.closest("[data-card]");
    if (card) {
      selectPerson(card.dataset.card);
      focusTreePerson(card.dataset.card);
      return;
    }
  });

  $("#viewport").addEventListener("click", (e) => {
    if (dragMoved) return;
    if (e.target.closest("#canvas .card, #canvas .union-card, #panel, .zoom, #gen-rail, button, a, input, select")) return;
    clearLineFocus();
  });

  $("#gen-rail").addEventListener("click", (e) => {
    const b = e.target.closest("[data-gen]");
    if (!b) return;
    jumpToGeneration(b.dataset.gen);
  });

  $("#panel").addEventListener("click", (e) => {
    const t = e.target.closest("[data-focus],[data-story],[data-action],[data-info-key]");
    if (!t) return;
    if (t.dataset.infoKey) {
      const section = t.closest(".vedic-section");
      const payload = section?.querySelector("[data-vedic-helps]");
      const box = section?.querySelector("[data-vedic-help]");
      let help = null;
      try {
        help = payload ? JSON.parse(payload.textContent || "{}")[t.dataset.infoKey] : null;
      } catch {
        help = null;
      }
      if (!help || !box) return;
      const open = box.hidden;
      box.hidden = !open;
      box.innerHTML = open
        ? `<strong>${esc(help.title)}</strong><p>${esc(help.text)}</p>${help.source ? `<a href="${esc(help.source)}" target="_blank" rel="noopener noreferrer">Learn more</a>` : ""}`
        : "";
      t.classList.toggle("is-open", open);
      t.setAttribute("aria-expanded", String(open));
      return;
    }
    if (t.dataset.action === "vedic") {
      const section = $("#panel .vedic-section");
      if (!section) return;
      const open = section.hidden;
      section.hidden = !open;
      t.setAttribute("aria-expanded", String(open));
      t.classList.toggle("is-open", open);
      $("#panel").classList.toggle("vedic-open", open);
      return;
    }
    if (t.dataset.action === "photo") return pickPhoto(t.dataset.id);
    if (t.dataset.action === "rename") return askRename(t.dataset.id);
    if (t.dataset.action === "unphoto") return setPhoto(t.dataset.id, "");
    if (t.dataset.action === "jatagam") {
      return openJatagam(t.dataset.id);
    }
    if (t.dataset.action === "panchang") return go("panchang", t.dataset.id);
    if (t.dataset.action === "vadyaar") return askVadyaar(t.dataset.id);
    if (t.dataset.action === "close") return hidePanel();
    if (t.dataset.action === "me") {
      setMe(t.dataset.id);
      return selectPerson(state.selected);
    }
    if (t.dataset.action === "unme") {
      setMe(null);
      return selectPerson(state.selected);
    }
    if (t.dataset.story) return go("story", t.dataset.story);
    if (t.dataset.focus) return go("tree", t.dataset.focus, { v: state.view, o: state.orientation, l: state.lineage });
  });

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-focus],[data-story],[data-action='back']");
    if (!t) return;
    if (t.closest("#panel") || t.closest("#cards")) return;
    if (t.dataset.action === "back") {
      if (history.length > 1) history.back();
      else go("stories");
      return;
    }
    if (t.dataset.story) return go("story", t.dataset.story);
    if (t.dataset.focus) {
      closeSearch();
      return go("tree", t.dataset.focus, { v: state.view, o: state.orientation, l: state.lineage });
    }
  });

  $("#me-chip").addEventListener("click", () => {
    if (state.meId) go("tree", state.meId, { v: state.view, o: state.orientation, l: state.lineage });
  });

  bindTopbar();

  const chartModal = $("#chart-modal");
  if (chartModal) {
    chartModal.addEventListener("click", (e) => {
      const action = e.target.closest("[data-chart]")?.dataset.chart;
      if (action === "close") return closeJatagam();
      if (action === "print") return window.print();
      if (e.target === chartModal) closeJatagam();  // backdrop click
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !chartModal.hidden) closeJatagam();
    });
  }


  $("#auth").addEventListener("click", (e) => {
    const toggle = e.target.closest('[data-auth="toggle"]');
    if (toggle) {
      const menu = $("#auth-menu");
      if (menu) {
        menu.hidden = !menu.hidden;
        toggle.setAttribute("aria-expanded", String(!menu.hidden));
      }
      return;
    }
    if (e.target.closest('[data-auth="signout"]')) signOutGoogle();
  });

  document.addEventListener("click", (e) => {
    if (e.target.closest("#auth")) return;
    const menu = $("#auth-menu");
    if (menu && !menu.hidden) {
      menu.hidden = true;
      $('[data-auth="toggle"]')?.setAttribute("aria-expanded", "false");
    }
  });

  const search = $("#search");
  search.addEventListener("input", renderSearch);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(activeIndex + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(activeIndex - 1); }
    else if (e.key === "Enter" && searchItems[activeIndex]) {
      e.preventDefault();
      const id = searchItems[activeIndex].id;
      search.value = "";
      closeSearch();
      go("tree", id, { v: state.view, o: state.orientation, l: state.lineage });
    } else if (e.key === "Escape") {
      search.value = "";
      closeSearch();
      search.blur();
    }
  });
  search.addEventListener("blur", () => setTimeout(closeSearch, 150));
  search.addEventListener("focus", renderSearch);

  $("#people-filter").addEventListener("input", renderPeople);
  $("#stories-filter").addEventListener("input", renderStoriesIndex);
  $("#stories-person").addEventListener("change", renderStoriesIndex);

  $("#panchang-year").addEventListener("change", (e) => {
    PANCHANG.state.year = Number(e.target.value);
    PANCHANG.ensureYear(PANCHANG.state.year).then(renderPanchang);
  });
  $("#panchang-kind").addEventListener("change", (e) => {
    PANCHANG.state.kind = e.target.value;
    renderPanchang();
  });
  $("#panchang-print").addEventListener("click", () => askVadyaar("", "profile"));
  $("#chart-ask").addEventListener("click", (e) => askVadyaar(e.currentTarget.dataset.id));
  $("#panchang-filter").addEventListener("input", (e) => {
    PANCHANG.state.q = e.target.value;
    renderPanchang();
  });
  $("#view-panchang").addEventListener("click", (e) => {
    const action = e.target.closest("[data-panchang-action]");
    if (action?.dataset.panchangAction === "clear-person") go("panchang");
  });

  $("#story-grid").addEventListener("click", (e) => {
    const t = e.target.closest("[data-story]");
    if (t) go("story", t.dataset.story);
  });

  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, select, textarea")) return;
    if (e.key === "/") { e.preventDefault(); search.focus(); }
    if (e.key === "+" || e.key === "=") {
      if (state.view === "wheel") zoomWheelAt(wheelStage.clientWidth / 2, wheelStage.clientHeight / 2, 1.15);
      else zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1.15);
    }
    if (e.key === "-") {
      if (state.view === "wheel") zoomWheelAt(wheelStage.clientWidth / 2, wheelStage.clientHeight / 2, 1 / 1.15);
      else zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, 1 / 1.15);
    }
    if (e.key === "Escape") {
      hidePanel();
      resetWheelSpotlight();
    }
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    applyTheme();
  });
}

/** @returns {Object} Saved "me" choices, keyed by tree. */
function meChoices() {
  try {
    return JSON.parse(store.get(ME_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

/**
 * Who the visitor last said they are in the open tree. People are matched by
 * uid and name, so renumbered IDs do not move "me" to someone else.
 *
 * @returns {string|null|undefined} Person id; null when cleared or no longer
 *   found; undefined when never chosen.
 */
function chosenMe() {
  const saved = meChoices()[treeFileName(DATA.title)];
  if (saved === undefined) return undefined;
  if (!saved) return null;
  const named = DATA.people.filter((p) => p.name?.display === saved.name);
  const found = named.find((p) => p.uid === saved.uid) || (named.length === 1 ? named[0] : null);
  return found && !found.hidden ? found.id : null;
}

/** Remember the visitor's own choice of "me" (null for nobody) and show it. */
function setMe(id) {
  const person = id ? IDX.people[id] : null;
  const choices = { ...meChoices(), [treeFileName(DATA.title)]: person ? { uid: person.uid, name: person.name?.display } : null };
  store.set(ME_KEY, JSON.stringify(choices));
  state.authMe = false;
  showMe(id);
}

/** Mark a person as "me" on screen without remembering it. */
function showMe(id) {
  state.meId = id;
  refreshMeChip();
  markSelectedCards();
  $$(".card").forEach((c) => c.classList.toggle("me", c.dataset.card === id));
  $$(".wheel-arc").forEach((p) => p.classList.toggle("me", p.dataset.card === id));
}

boot().catch((err) => {
  console.error(err);
  $("#loading").hidden = true;
  const box = $("#error");
  box.hidden = false;
  box.innerHTML = `<h2>Something went wrong</h2><p>${esc(err.message)}</p>`;
});
