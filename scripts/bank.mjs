#!/usr/bin/env node
// Build or inspect protected "bank" vaults for KULA.
//
//   node scripts/bank.mjs code
//       Print a fresh access code.
//   node scripts/bank.mjs build --tree docs/data/trees/peru --id peru \
//       --label "Peru Iyers" --subtitle "Perumbavoor Iyers" --codes-file ~/.kula-codes/peru.txt
//       Bundle tree.json + vedic.json + panchang/*.json, encrypt for every code
//       in the file (one per line), write docs/data/bank/<id>.vault.json.
//   node scripts/bank.mjs check --vault docs/data/bank/peru.vault.json --codes-file …
//       Confirm every code in the file opens the vault.
//
// Codes never go into the repo: keep the codes file outside it. Rebuild with the
// full list each time; dropping a line revokes that code for the new vault
// (copies of an older vault stay readable with the old code).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const source = fs.readFileSync(path.join(repo, "docs/assets/bundle.js"), "utf8");
const lib = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

/** UUID v5 (SHA-1) so a rebuild gives the same person the same uid. */
function uuid5(name, namespace = "6ba7b811-9dad-11d1-80b4-00c04fd430c8") {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const h = crypto.createHash("sha1").update(ns).update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function readCodes(file) {
  if (!file) throw new Error("--codes-file is required (one access code per line).");
  const codes = fs.readFileSync(path.resolve(file.replace(/^~/, process.env.HOME)), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!codes.length) throw new Error("The codes file has no codes.");
  return codes;
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [cmd] = process.argv.slice(2);
const a = args(process.argv.slice(3));

if (cmd === "code") {
  console.log(lib.generateCode());
} else if (cmd === "build") {
  const dir = path.resolve(repo, a.tree || "");
  const id = a.id;
  if (!id || !a.tree) throw new Error("--tree and --id are required.");
  const tree = readJson(path.join(dir, "tree.json"));
  for (const p of tree.people) p.uid ||= uuid5(`${id}:person:${p.id}`);
  for (const f of tree.families) f.uid ||= uuid5(`${id}:family:${f.id}`);
  const vedicPath = path.join(dir, "vedic.json");
  const pdir = path.join(dir, "panchang");
  const files = {};
  let index = null;
  if (fs.existsSync(pdir)) {
    index = readJson(path.join(pdir, "index.json"));
    for (const f of fs.readdirSync(pdir)) if (/^panchang-\d{4}\.json$/.test(f)) files[f] = readJson(path.join(pdir, f));
  }
  const bundle = lib.makeBundle({ tree, vedic: fs.existsSync(vedicPath) ? readJson(vedicPath) : null, panchangIndex: index, panchangFiles: files });
  const vault = await lib.encryptBundle(bundle, readCodes(a["codes-file"]), { id, label: a.label || tree.title || id, subtitle: a.subtitle ?? tree.subtitle ?? "" });
  const out = path.resolve(repo, a.out || `docs/data/bank/${id}.vault.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(vault));
  console.log(`Wrote ${path.relative(repo, out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB, ${vault.slots.length} access code(s), ${tree.people.length} people).`);
} else if (cmd === "check") {
  const vault = readJson(path.resolve(repo, a.vault));
  for (const code of readCodes(a["codes-file"])) {
    const b = await lib.decryptVault(vault, code);
    console.log(`ok: code ending ${code.slice(-4)} opens "${vault.label}" (${b.tree.people.length} people)`);
  }
} else {
  console.log("usage: bank.mjs code | build --tree DIR --id ID [--label L --subtitle S --out F] --codes-file F | check --vault F --codes-file F");
  process.exitCode = 1;
}
