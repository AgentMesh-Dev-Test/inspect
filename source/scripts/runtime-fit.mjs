// What an agent needs to run, set against what a harness can run (0.11.0).
// Each harness reading says one of four things about the agent:
//
//   as-is      the harness loads the agent's packaging and has its runtimes,
//              programs and systems, or runs on the person's own computer;
//   container  the harness accepts a custom container, so what the agent
//              needs goes in the image and the agent runs unchanged;
//   port       the agent would have to be rewritten into a language or
//              framework the harness has (the owner's definition of a port);
//   unknown    the harness's data does not say, which is never read as no.
//
// and, for each requirement, whether it is met there, met only by an
// installation step, met only in a container, missing, or not known. The
// facts about the harness are the ones in the agent platforms database
// (harnesses/<id>.json, `runs`, each with its documentation source); the
// agent's needs are its agent-runtime-requirements.json (runtimes with
// versions, programs), or, where it has none, what its code shows (its
// language, the programs it looks for). Facts by rule; no model reads them.
//
//   needs: node >= 22. Nothing here reads the network or writes a file.
//   import { agentNeeds, runtimeFit, runtimeKey } from "./runtime-fit.mjs"

const trim = (s) => String(s ?? "").trim();
const and = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** A runtime named as a person or a manifest writes it, to the one key the database uses. */
export function runtimeKey(name) {
  const t = trim(name).toLowerCase().replace(/[\s_]+/g, "");
  if (["node", "nodejs", "node.js", "javascript", "typescript", "js", "ts"].includes(t)) return "node";
  if (["python", "python3", "py"].includes(t)) return "python";
  if (["go", "golang"].includes(t)) return "go";
  if (["java", "jvm", "kotlin"].includes(t)) return "java";
  if (["dotnet", ".net", "c#", "csharp"].includes(t)) return "dotnet";
  if (["rust", "cargo"].includes(t)) return "rust";
  return t;
}
const LABEL = { node: "Node.js", python: "Python", go: "Go", java: "Java", dotnet: ".NET", rust: "Rust", ruby: "Ruby", php: "PHP" };
export const runtimeLabel = (key) => LABEL[key] ?? key;
const LANGUAGE_RUNTIME = { Python: "python", TypeScript: "node", JavaScript: "node", Go: "go", Java: "java", "C#": "dotnet" };

/** A version as numbers: "22" is [22], "3.10" is [3, 10]. */
const nums = (v) => (String(v).match(/\d+/g) ?? []).slice(0, 3).map(Number);
const cmp = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i += 1) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };

/**
 * Whether a version requirement (">=22", "22", "^22.1", "~3.11", "22.x") is met by one
 * of the versions a harness names: "yes", "no", or "unknown" (the requirement
 * is in words this does not read, or the harness names no version).
 */
export function versionMet(requirement, versions = []) {
  const req = trim(requirement);
  if (!req || req === "*") return "yes";
  if (!versions.length) return "unknown";
  const m = /^(>=|<=|>|<|\^|~|=)?\s*v?(\d+(?:\.\d+){0,2})(?:\.[x*])?$/.exec(req);
  if (!m) return "unknown";
  const op = m[1] ?? "="; const want = nums(m[2]);
  const has = versions.map(nums).filter((v) => v.length);
  if (!has.length) return "unknown";
  const ok = (v) => {
    if (op === ">=") return cmp(v, want) >= 0;
    if (op === ">") return cmp(v, want) > 0;
    if (op === "<=") return cmp(v, want) <= 0;
    if (op === "<") return cmp(v, want) < 0;
    if (op === "^") return v[0] === want[0] && cmp(v, want) >= 0;
    if (op === "~") return v[0] === want[0] && (want.length < 2 || v[1] === want[1]) && cmp(v, want) >= 0;
    return want.every((n, i) => v[i] === n);
  };
  return has.some(ok) ? "yes" : "no";
}

const NOT_A_PROGRAM = new Set(["node", "npm", "npx", "python", "python3", "deno", "bun", "java", "go", "cargo"]);

/**
 * The agent's needs: {source, from, runtimes: [{name, key, version, how}], programs: [{name, purpose, how}]}.
 * `declared` is the parsed agent-runtime-requirements.json (or null); `file` its
 * path. Without one, the needs come from the code: `mainLanguage` becomes a
 * runtime (no version) and each program a probe fact says the code looks for
 * becomes a program. `source` says which: "declared", "inferred" or "none".
 */
export function agentNeeds({ declared = null, file = null, mainLanguage = null, probes = [] } = {}) {
  if (declared && typeof declared === "object" && (Array.isArray(declared.runtimes) || Array.isArray(declared.binaries))) {
    const runtimes = (declared.runtimes ?? []).filter((r) => trim(r?.name)).map((r) => ({ name: trim(r.name), key: runtimeKey(r.name), ...(trim(r.version) ? { version: trim(r.version) } : {}), how: "declared" }));
    const programs = (declared.binaries ?? []).filter((b) => trim(b?.name)).map((b) => ({ name: trim(b.name), ...(trim(b.purpose) ? { purpose: trim(b.purpose) } : {}), how: "declared" }));
    return { source: "declared", from: file, runtimes, programs };
  }
  const runtimes = [];
  const key = LANGUAGE_RUNTIME[mainLanguage ?? ""];
  if (key) runtimes.push({ name: LABEL[key], key, how: "inferred" });
  const seen = new Set();
  const programs = [];
  for (const p of probes) {
    const name = trim(p?.data?.program);
    if (!name || NOT_A_PROGRAM.has(name) || seen.has(name)) continue;
    seen.add(name);
    programs.push({ name, how: "inferred" });
  }
  return { source: runtimes.length || programs.length ? "inferred" : "none", from: null, runtimes, programs };
}

const accepts = (cell) => cell?.support === "yes" || cell?.support === "partial";

/** One runtime requirement against a harness's runs. */
function runtimeLine(req, runs, container) {
  const label = `${runtimeLabel(req.key)}${req.version ? ` ${req.version}` : ""}`;
  const base = { kind: "runtime", name: req.name, ...(req.version ? { version: req.version } : {}), how: req.how, label };
  if (runs.place?.value === "person-machine") return { ...base, state: "machine", says: `${label} has to be installed on the computer that runs it.` };
  const cell = runs.runtimes;
  if (!cell || cell.support === "unknown") return { ...base, state: "unknown", says: `Not known whether ${label} is there.` };
  const found = (cell.available ?? []).find((a) => a.key === req.key);
  if (found) {
    const v = req.version ? versionMet(req.version, found.versions ?? []) : "yes";
    if (v === "yes") return { ...base, state: "met", says: `${label} is there${found.versions?.length ? ` (${and(found.versions)})` : ""}.` };
    if (v === "unknown") return { ...base, state: "unknown", says: `${label}: it has ${runtimeLabel(req.key)}, but its documentation names ${found.versions?.length ? `versions ${and(found.versions)}, which do not settle ${req.version}` : "no versions"}.` };
    if (accepts(container)) return { ...base, state: "container", says: `${label}: only ${and(found.versions)} are there, so it needs a custom container.` };
    return { ...base, state: "missing", says: `${label}: only ${and(found.versions)} are there.` };
  }
  if (accepts(container)) return { ...base, state: "container", says: `${label}: ${cell.support === "yes" ? "not among its runtimes" : "available only in a custom container"}.` };
  return { ...base, state: "missing", says: `${label}: not among its runtimes.` };
}

/** One program requirement against a harness's runs. */
function programLine(req, runs, container) {
  const label = req.name;
  const base = { kind: "program", name: req.name, how: req.how, label, ...(req.purpose ? { purpose: req.purpose } : {}) };
  if (runs.place?.value === "person-machine") return { ...base, state: "machine", says: `${label} has to be installed on the computer that runs it.` };
  const cell = runs.binaries;
  if (cell && (cell.available ?? []).map((x) => x.toLowerCase()).includes(label.toLowerCase())) return { ...base, state: "met", says: `${label} is there.` };
  if (cell && (cell.install ?? []).length && cell.support === "yes") return { ...base, state: "installable", says: `${label} is not among the programs it names; its setup can install more with ${and(cell.install)}.` };
  if (accepts(container)) return { ...base, state: "container", says: `${label} is not named there; it goes in a custom container's image.` };
  if (cell && cell.support === "yes") return { ...base, state: "missing", says: `${label} is not among the programs it has, and it offers no way to add one.` };
  return { ...base, state: "unknown", says: `Not known whether ${label} is there.` };
}

/**
 * The verdict for one harness.
 *   h          the harness's database entry (with `runs`, `platform`, `kind`);
 *   needs      agentNeeds' answer;
 *   packaging  {fits: "yes"|"partly"|"no"|"unknown", what}: whether the harness
 *              loads the agent as it is packaged (its skills or plugin, or the
 *              code it was built for), and what is said when it does not;
 *   frameworks the harness's platform's frameworks, [{name, languages}], for what a port names.
 * Returns {verdict, says, needs: [lines], port_to}.
 */
export function runtimeFit({ h, needs, packaging, frameworks = [] }) {
  const runs = h.runs ? { ...h.runs, runtimes: h.runs.runtimes && { ...h.runs.runtimes, available: (h.runs.runtimes.available ?? []).map((a) => ({ ...a, key: runtimeKey(a.name) })) } } : null;
  const container = runs?.container;
  const lines = runs ? [...needs.runtimes.map((r) => runtimeLine(r, runs, container)), ...needs.programs.map((p) => programLine(p, runs, container))] : [];
  const bad = lines.filter((l) => !["met", "machine", "installable"].includes(l.state));
  const steps = lines.filter((l) => l.state === "installable");
  const sourceNote = needs.source === "inferred" ? " The needs are read from its code, since it declares none." : needs.source === "none" ? " It names no runtime or program of its own." : "";

  if (!runs) {
    return { verdict: "unknown", says: `Not known: the database does not say what ${h.name} can run.${sourceNote}`, needs: lines, port_to: [] };
  }
  const pack = packaging?.fits ?? "unknown";
  const missing = bad.filter((l) => l.state === "missing");
  if (pack === "yes" && !bad.length) {
    return { verdict: "as-is", says: runs.place?.value === "person-machine" ? `Runs as it is: it loads there, and what it needs is for the person's own computer to have.${sourceNote}` : `Runs as it is: its packaging loads there and it has what the agent needs${steps.length ? `, once its setup installs ${and(steps.map((l) => l.name))}` : ""}.${sourceNote}`, needs: lines, port_to: [] };
  }
  if (accepts(container)) {
    const why = [];
    if (pack !== "yes") why.push(packaging?.what || "its packaging does not load there as it is");
    for (const l of bad) why.push(l.says.replace(/\.$/, ""));
    return { verdict: "container", says: `Runs unchanged in a container: ${h.name} accepts a custom container, so ${pack !== "yes" ? "the agent, what loads it and " : ""}what it needs go in the image.${why.length ? ` Why: ${why.join("; ")}.` : ""}${sourceNote}`, needs: lines, port_to: [] };
  }
  const packagingNo = pack === "no" || pack === "partly";
  if (!missing.length && !packagingNo) {
    return { verdict: "unknown", says: `Not known: ${bad.length ? bad.map((l) => l.says.replace(/\.$/, "")).join("; ") : packaging?.what || "whether it loads there"}, and ${h.name} is not known to accept a custom container.${sourceNote}`, needs: lines, port_to: [] };
  }
  const port_to = frameworks.map((f) => ({ framework: f.name, languages: f.languages }));
  const why = [];
  if (packagingNo) why.push(packaging?.what || "its packaging does not load there");
  for (const l of missing) why.push(l.says.replace(/\.$/, ""));
  const into = port_to.length ? `, so it would be rewritten in ${and(port_to.map((p) => `${p.framework}${p.languages?.length ? ` (${and(p.languages.map((l) => runtimeLabel(runtimeKey(l))))})` : ""}`))}` : "";
  return { verdict: "port", says: `Needs a port: ${why.join("; ")}, and ${h.name} accepts no custom container${into}.${sourceNote}`, needs: lines, port_to };
}
