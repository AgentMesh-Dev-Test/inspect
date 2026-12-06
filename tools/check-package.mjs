// Check package/ without the ADLC: node tools/check-package.mjs [--against <git ref>]
//
//   1. plugin.json follows the Agent Plugins 1.0.0 schema (tools/plugin.schema.json, a copy of
//      https://agent-plugins.org/schemas/1.0.0/plugin.schema.json; the keywords it uses are
//      const, type, pattern, minLength, maxLength, properties, additionalProperties, items, required);
//   2. the descriptor and runtime requirements it names are there and have the sha256 it says;
//      their versions are plugin.json's version;
//   3. every script plugin.json names, and every relative import of one, is in the skill, and
//      is byte for byte the one in source/;
//   4. every file the package at the git ref (default HEAD) had is still there, and the version is
//      higher than that package's;
//   5. the assets and the view in package/ are byte for byte those in source/, and the descriptor's
//      view digest is the sha256 of the view in the package;
//   6. no file holds a hidden character (U+FEFF, U+200B-U+200F, U+202A-U+202E).
//
// Exit 0 when all hold, 1 with each failure said.
//   needs: node >= 22, git (for --against)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = join(ROOT, "package");
const EXT = "net.agentdoc.package";
const fails = [];
const fail = (m) => fails.push(m);
const text = (p) => readFileSync(p, "utf8");
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

/** A small JSON Schema 2020-12 check for the keywords the plugin schema uses. */
export function validate(value, schema, at = "plugin.json") {
  const out = [];
  const type = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
  if (schema.const !== undefined && value !== schema.const) out.push(`${at} must be ${JSON.stringify(schema.const)}`);
  if (schema.type) {
    const ok = schema.type === "integer" ? Number.isInteger(value) : type(value) === schema.type;
    if (!ok) return [...out, `${at} must be ${schema.type}`];
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) out.push(`${at} is shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${at} is longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) out.push(`${at} does not match ${schema.pattern}`);
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => out.push(...validate(v, schema.items, `${at}[${i}]`)));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const k of schema.required ?? []) if (!(k in value)) out.push(`${at} needs ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) out.push(...validate(v, schema.properties[k], `${at}.${k}`));
      else if (schema.additionalProperties === false) out.push(`${at}.${k} is not allowed`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") out.push(...validate(v, schema.additionalProperties, `${at}.${k}`));
    }
  }
  return out;
}

const walk = (dir, base = dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1).split("\\").join("/")]; });
const IMPORTS = [/\bfrom\s*["'](\.{1,2}\/[^"']+)["']/g, /\bimport\s*["'](\.{1,2}\/[^"']+)["']/g, /\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g];

export function check({ against = "HEAD" } = {}) {
  const plugin = JSON.parse(text(join(PKG, "plugin.json")));
  for (const m of validate(plugin, JSON.parse(text(join(ROOT, "tools", "plugin.schema.json"))))) fail(m);
  const ext = plugin.extensions?.[EXT];
  if (!ext) return fail(`plugin.json has no ${EXT} extension`), fails;
  for (const [key, file] of [["descriptor", "agent-descriptor.json"], ["runtime_requirements", "agent-runtime-requirements.json"]]) {
    const at = ext[key];
    if (!at || at.path !== file) { fail(`plugin.json names no ${key} at ${file}`); continue; }
    if (!existsSync(join(PKG, file))) { fail(`${file} is not in the package`); continue; }
    if (sha(join(PKG, file)) !== at.sha256) fail(`${file} does not have the sha256 plugin.json says`);
  }
  const desc = JSON.parse(text(join(PKG, "agent-descriptor.json")));
  if (desc.agent_version !== plugin.version) fail(`the descriptor's agent_version ${desc.agent_version} is not plugin.json's version ${plugin.version}`);
  for (const [slug, files] of Object.entries(ext.build?.skills ?? {})) {
    if (!existsSync(join(PKG, "skills", slug, "SKILL.md"))) fail(`skills/${slug}/SKILL.md is missing`);
    const queue = [...(files.scripts ?? [])];
    const seen = new Set();
    while (queue.length) {
      const rel = queue.shift();
      if (seen.has(rel)) continue;
      seen.add(rel);
      const inPkg = join(PKG, "skills", slug, rel);
      const inSrc = join(ROOT, "source", rel);
      if (!existsSync(inPkg)) { fail(`skills/${slug}/${rel} is missing`); continue; }
      if (text(inPkg).replace(/\r\n/g, "\n") !== text(inSrc).replace(/\r\n/g, "\n")) fail(`skills/${slug}/${rel} is not the script in source/`);
      const code = text(inPkg);
      for (const rx of IMPORTS) for (const m of code.matchAll(rx)) queue.push(posix.join(posix.dirname(rel), m[1]));
    }
  }
  const prev = spawnSync("git", ["ls-tree", "-r", "--name-only", against, "package"], { cwd: ROOT, encoding: "utf8" });
  if (prev.status === 0 && prev.stdout.trim()) {
    for (const f of prev.stdout.trim().split("\n")) if (!existsSync(join(ROOT, f))) fail(`${f} was in the package at ${against} and is gone`);
    const old = spawnSync("git", ["show", `${against}:package/plugin.json`], { cwd: ROOT, encoding: "utf8" });
    if (old.status === 0) {
      const v = (s) => s.split(".").map(Number);
      const [a, b] = [v(JSON.parse(old.stdout).version), v(plugin.version)];
      const higher = b.some((x, i) => x !== a[i]) && (b.find((x, i) => x !== a[i]) > a[b.findIndex((x, i) => x !== a[i])]);
      if (!higher) fail(`the version ${plugin.version} is not higher than ${JSON.parse(old.stdout).version} at ${against}`);
    }
  }
  for (const [rel, base] of [["views", "views"], ["assets", `skills/inspect-a-repository/assets`]]) {
    for (const f of walk(join(ROOT, "source", rel))) {
      const p = join(PKG, base, rel === "views" ? f : f);
      if (!existsSync(p)) { fail(`${base}/${f} is missing`); continue; }
      if (sha(p) !== sha(join(ROOT, "source", rel, f))) fail(`${base}/${f} is not the file in source/${rel}/`);
    }
  }
  for (const v of desc.views ?? []) if (!existsSync(join(PKG, v.file)) || v.digest !== `sha256:${sha(join(PKG, v.file))}`) fail(`the descriptor's digest for ${v.file} is not the sha256 of the file in the package`);
  const hidden = /[\uFEFF\u200B-\u200F\u202A-\u202E]/;
  for (const f of walk(PKG)) if (hidden.test(text(join(PKG, f)))) fail(`${f} holds a hidden character`);
  return fails;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--against");
  const bad = check({ against: at > 0 ? process.argv[at + 1] : "HEAD" });
  if (bad.length) { console.error(bad.map((m) => `- ${m}`).join("\n")); process.exit(1); }
  console.log("package/ checks out");
}
