// The agent's Agent Composition (0.1.1-draft): what it is made of and how its
// parts relate, as one composition.json, made from the facts the scripts read
// and never from the model's words, and checked against the published schema
// before it is written.
//
// Agent Composition is a Common Agent Standard
// (https://commonagent.net/composition/). Its parts are an agent's
// instructions, skills, files, tools and helpers; its needs are models,
// compute, keys and material; every part is portable or bound, and whatever
// the model cannot express is recorded as a bound part under its framework's
// own name, never dropped (rule 3). A key names a service and never holds a
// secret (rule 4).
//
// By rule, from the files at the commit:
//   instructions   the instructions file at the top (instructions.md; AGENTS.md or CLAUDE.md when no other)
//   skills         the agent's own skills (the scripts' skill facts: not the coding assistants' own, not one inside another)
//   files          every file of a skill but its SKILL.md, with its size and sha256
//   builds-on, reads   `../<skill>/<path>` in any markdown file of a skill: one builds-on for each pair of skills, one reads for each file read
//   stores-apart   skill-binaries/<skill>/ (Deep Agents' layout, Appendix A)
//   copied-from    skills-lock.json: the upstream, its release or commit, its license
//   tools          MCP servers named in a config file (a [servers.x] table, listed or commented out; .mcp.json), a plugin's own;
//                  code tools built in Python (StructuredTool.from_function, @tool)
//   helpers        sub-agent entries in Python code (a dict with a name and a system_prompt), and the framework's general-purpose one
//   models         the model roles the code declares (ROLES), and the ones it must be able to see images
//   compute        a sandbox/ recipe: what its Dockerfile and setup script name
//   keys           the credential settings the code reads, one key for each service
//   bound parts    memory, channels, schedules and LangSmith, under their own names
// Not made, because the standard's draft leaves them open or no file says them:
//   routes-to (a skill's prose naming another skill), material (what a customer supplies).
//
//   needs: node >= 22; nothing outside node
//   import { composeAgent, checkComposition, loadSchema } from "./composition.mjs"
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { SECRETS, deepScrub } from "./secrets.mjs";
import { isTestFile } from "./facts.mjs";

export const STANDARD = "0.1.1-draft";
export const PIECE = "composition";
export const PIECE_MEDIA_TYPE = "application/json";
export const SCHEMA_DIR = new URL("../assets/composition/", import.meta.url);

/** The published schema as pinned, and the pin that names its bytes. */
export function loadSchema(dir = SCHEMA_DIR) {
  const bytes = readFileSync(new URL("composition.schema.json", dir));
  const pin = JSON.parse(readFileSync(new URL("pinned.json", dir), "utf8"));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { schema: JSON.parse(bytes.toString("utf8")), pin, sha256, intact: sha256 === pin.sha256 };
}

// ── A small JSON Schema 2020-12 checker, for the keywords this schema uses ──

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => (t === "number" ? typeof v === "number" : t === "integer" ? Number.isInteger(v) : typeOf(v) === t);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Every way `value` fails `schema` ($ref, $defs, type, const, enum, pattern,
 *  minLength, minimum, required, properties, additionalProperties, items,
 *  allOf, anyOf, oneOf, not, if/then/else): [{at, why}]. */
export function validate(schema, value, root = schema, at = "") {
  const errs = [];
  const fail = (why) => errs.push({ at: at || "/", why });
  if (schema === true || schema === undefined) return errs;
  if (schema === false) { fail("is not allowed"); return errs; }
  if (schema.$ref) {
    const target = String(schema.$ref).replace(/^#\//, "").split("/").reduce((o, k) => o?.[k], root);
    if (!target) { fail(`refers to ${schema.$ref}, which the schema does not hold`); return errs; }
    errs.push(...validate(target, value, root, at));
  }
  if (schema.type !== undefined) {
    const ts = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!ts.some((t) => isType(value, t))) { fail(`must be ${ts.join(" or ")}, not ${typeOf(value)}`); return errs; }
  }
  if ("const" in schema && !same(value, schema.const)) fail(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => same(e, value))) fail(`must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`must have at least ${schema.minLength} character(s)`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`must match ${schema.pattern}`);
  }
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
  if (Array.isArray(value) && schema.items) value.forEach((x, i) => errs.push(...validate(schema.items, x, root, `${at}/${i}`)));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const k of schema.required ?? []) if (!(k in value)) fail(`needs ${k}`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (k in props) errs.push(...validate(props[k], v, root, `${at}/${k}`));
      else if (schema.additionalProperties === false) errs.push({ at: `${at}/${k}`, why: "is not a member this version knows" });
    }
  }
  for (const s of schema.allOf ?? []) errs.push(...validate(s, value, root, at));
  if (schema.anyOf && !schema.anyOf.some((s) => !validate(s, value, root, at).length)) fail("matches none of the allowed shapes");
  if (schema.oneOf) {
    const n = schema.oneOf.filter((s) => !validate(s, value, root, at).length).length;
    if (n !== 1) fail(`must match exactly one of the allowed shapes (matches ${n})`);
  }
  if (schema.not && !validate(schema.not, value, root, at).length) fail("matches a shape it must not");
  if (schema.if) {
    const holds = !validate(schema.if, value, root, at).length;
    if (holds && schema.then) errs.push(...validate(schema.then, value, root, at));
    if (!holds && schema.else) errs.push(...validate(schema.else, value, root, at));
  }
  return errs;
}

/** What the schema cannot check (section 7): every part id is unique; every
 *  from and to names a part id, the agent, or skills or tools where the
 *  format allows it; no key part carries a secret. */
export function extraChecks(c) {
  const errs = [];
  const ids = new Map();
  for (const p of c.parts ?? []) {
    if (ids.has(p.id)) errs.push({ at: `/parts/${p.id}`, why: "the id is used twice" });
    ids.set(p.id, p);
  }
  const named = (x) => ids.has(x) || x === c.agent?.name;
  (c.relationships ?? []).forEach((r, i) => {
    if (!named(r.from)) errs.push({ at: `/relationships/${i}/from`, why: `${r.from} is no part and not the agent` });
    if (r.to !== undefined && !named(r.to) && !(r.to === "skills" || r.to === "tools")) errs.push({ at: `/relationships/${i}/to`, why: `${r.to} is no part and not the agent` });
  });
  for (const p of (c.parts ?? []).filter((x) => x.kind === "key")) {
    for (const [k, v] of Object.entries(p)) if (typeof v === "string" && (SECRETS.some((s) => s.find.test(v)) || /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|xox[abpr])[-_][A-Za-z0-9_-]{16,}\b|\bAIza[0-9A-Za-z_-]{35}\b/.test(v))) errs.push({ at: `/parts/${p.id}/${k}`, why: "looks like a secret, and a key holds none" });
  }
  return errs;
}

/** {ok, errors} for one composition against the schema and the three checks. */
export function checkComposition(c, schema) {
  const errors = [...validate(schema, c), ...extraChecks(c)];
  return { ok: errors.length === 0, errors };
}

// ── Reading the files ───────────────────────────────────────────────────────

const base = (f) => posix.basename(f);
const ext = (f) => posix.extname(f).toLowerCase();
const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const MD = new Set([".md", ".mdx", ".markdown"]);
const CODE = new Set([".py", ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".jsx", ".sh", ".bash"]);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Ids that follow the schema's pattern, each used once. */
function idMaker() {
  const used = new Set();
  const clean = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "") || "part";
  return (want) => {
    const b = clean(want);
    let id = b, n = 2;
    while (used.has(id)) id = `${b}-${n++}`;
    used.add(id);
    return id;
  };
}

/** The position of the bracket that closes the one at `open`, skipping strings and comments (Python's and JavaScript's). */
export function matchClose(text, open) {
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "#") { while (i < text.length && text[i] !== "\n") i += 1; continue; }
    if (ch === '"' || ch === "'") {
      const triple = text.startsWith(ch.repeat(3), i);
      const end = triple ? ch.repeat(3) : ch;
      i += end.length;
      while (i < text.length && !text.startsWith(end, i)) { if (text[i] === "\\") i += 1; if (!triple && text[i] === "\n") break; i += 1; }
      i += end.length - 1;
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack.at(-1)) { stack.pop(); if (!stack.length) return i; }
  }
  return -1;
}

const strings = (s) => [...String(s).matchAll(/(?<![\w])(?:"([^"\n]*)"|'([^'\n]*)')/g)].map((m) => m[1] ?? m[2]);

/** A module-level `NAME = "text"`. */
function constants(text) {
  const out = new Map();
  for (const m of text.matchAll(/^([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(?:"([^"\n]*)"|'([^'\n]*)')\s*$/gm)) out.set(m[1], m[2] ?? m[3]);
  return out;
}

/** The identifiers in the list or tuple a name is set to, or the ones a comprehension over another list takes. */
function listed(text, name, depth = 0) {
  if (depth > 3) return null;
  const m = new RegExp(`(?:^|\\n)\\s*${name}\\s*(?::[^=\\n]+)?=\\s*([\\(\\[])`).exec(text);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const close = matchClose(text, open);
  if (close < 0) return null;
  const inside = text.slice(open + 1, close);
  const comp = /\bfor\s+\w+\s+in\s+([A-Za-z_]\w*)/.exec(inside);
  if (comp) return listed(text, comp[1], depth + 1);
  const names = inside.split(",").map((x) => x.replace(/#.*$/gm, "").trim()).filter(Boolean);
  return names.every((x) => /^[A-Za-z_]\w*$/.test(x)) ? names : null;
}

/** The names a `for var in collection` loop near `at` goes over. */
function loopNames(text, variable, at) {
  const re = new RegExp(`\\bfor\\s+${variable}\\s+in\\s+([\\(\\[]|[A-Za-z_]\\w*)`, "g");
  re.lastIndex = Math.max(0, at - 200);
  const m = re.exec(text);
  if (!m || m.index > at + 800) return null;
  if (m[1] === "(" || m[1] === "[") {
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    const names = text.slice(open + 1, close).split(",").map((x) => x.trim()).filter(Boolean);
    return names.every((x) => /^[A-Za-z_]\w*$/.test(x)) ? names : null;
  }
  return listed(text, m[1]);
}

const PY = (f) => ext(f) === ".py";

// ── The parts ───────────────────────────────────────────────────────────────

/** Credential settings to the service they are for: a known word anywhere in the name, else the name itself. */
const SERVICES = [
  [/OPENAI/, "OpenAI"], [/ANTHROPIC|CLAUDE/, "Anthropic"], [/GEMINI|GOOGLE|VERTEX/, "Google"], [/ELEVENLABS/, "ElevenLabs"], [/GROQ/, "Groq"],
  [/LANGSMITH|LANGCHAIN|LANGGRAPH/, "LangSmith"], [/SLACK/, "Slack"], [/GITHUB|(^|_)GH_/, "GitHub"], [/HEYGEN|HYPERFRAMES/, "HeyGen"], [/POSTHOG/, "PostHog"],
  [/NOTION/, "Notion"], [/LINEAR/, "Linear"], [/FIGMA/, "Figma"], [/MISTRAL/, "Mistral"], [/COHERE/, "Cohere"], [/AWS|AMAZON/, "AWS"], [/AZURE/, "Azure"], [/STRIPE/, "Stripe"], [/TWILIO/, "Twilio"], [/SENDGRID|RESEND/, "email"],
];
export const serviceOf = (setting) => SERVICES.find(([re]) => re.test(String(setting).toUpperCase()))?.[1] ?? null;

const VOCAB = [
  ["chrome", /chrom(?:e|ium)|headless[-_ ]shell/i], ["ffmpeg", /ffmpeg/i], ["node", /\bnode(?:js)?\b/i], ["python", /\bpython3?\b/i], ["hyperframes", /hyperframes/i],
  ["d2", /\bd2\b/i], ["playwright", /playwright/i], ["imagemagick", /imagemagick/i], ["libreoffice", /libreoffice/i], ["fonts", /\bfonts?\b/i],
];

export function composeAgent({ owner, name, sha: commit = "", url = "", license = null, files, read, bytesOf, facts = [], subject = null, version }) {
  const next = idMaker();
  const parts = [];
  const rels = [];
  const gaps = [];
  const agentName = String(name);
  const agent = { name: agentName, version: String(version ?? (commit ? commit.slice(0, 7) : "unknown")), ...(url ? { source: url } : {}), ...(license ? { license } : {}) };
  const part = (p) => { parts.push(p); return p; };
  const rel = (r) => rels.push(r);
  const factsOf = (k) => facts.filter((f) => f.kind === k);
  const ownFile = (f) => !isTestFile(f) && !/^(?:\.agents|\.claude|\.cursor|\.github|\.codex|\.gemini|\.windsurf|docs|examples|node_modules)\//.test(f);
  const frameworkPackages = factsOf("framework").map((f) => String(f.data?.package ?? ""));
  const importsDeepAgents = files.some((f) => PY(f) && ownFile(f) && /^[ 	]*(?:from|import)[ 	]+deepagents(?![\w.-])/m.test(read(f) ?? ""));
  const harness = frameworkPackages.includes("deepagents") || importsDeepAgents ? "deepagents" : frameworkPackages.some((p) => p.startsWith("langchain") || p.startsWith("langgraph")) ? "langchain" : (frameworkPackages[0] ? slug(frameworkPackages[0]) : "langchain");

  // Instructions.
  let instructions = null;
  const top = new Set(files.filter((f) => !f.includes("/")));
  const wanted = subject ? [] : ["instructions.md", "INSTRUCTIONS.md", "system-prompt.md", "prompt.md", "AGENTS.md", "CLAUDE.md"];
  const found = wanted.find((f) => top.has(f));
  if (found) {
    instructions = part({ id: next("instructions"), kind: "instructions", path: found, portable: true });
    rel({ from: agentName, rel: "follows", to: instructions.id });
  }

  // Skills: the agent's own, not the coding assistants', not one inside another.
  const skillFacts = factsOf("skill").filter((f) => f.data?.folder && !f.data.for_coding_assistants && !f.data.not_loaded);
  const folders = [...new Set(skillFacts.map((f) => f.data.folder))].sort();
  const skills = folders.filter((fo) => !folders.some((o) => o !== fo && fo.startsWith(`${o}/`))).map((folder) => {
    const p = part({ id: next(base(folder)), kind: "skill", path: folder, portable: true });
    return { folder, id: p.id, name: base(folder) };
  });
  const byName = new Map();
  for (const s of skills) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  const skillAt = (f) => skills.find((s) => f.startsWith(`${s.folder}/`));

  // Files of the skills, each with its size and sha256.
  let fileCount = 0;
  for (const s of skills) {
    for (const f of files.filter((x) => x.startsWith(`${s.folder}/`) && x !== `${s.folder}/SKILL.md`)) {
      const b = bytesOf(f);
      const p = { id: next(`file.${f}`), kind: "file", path: f, ...(b ? { size: b.length, sha256: sha(b) } : {}), portable: true };
      if (!b) gaps.push(`${f} could not be read, so it has no size or sha256`);
      part(p);
      fileCount += 1;
    }
  }

  // Links between skills: ../<skill>/<path> in any markdown file of a skill.
  const builds = new Set();
  const reads = new Set();
  for (const s of skills) {
    const parent = posix.dirname(s.folder);
    for (const f of files.filter((x) => x.startsWith(`${s.folder}/`) && MD.has(ext(x)))) {
      const text = read(f);
      if (!text) continue;
      for (const m of text.matchAll(/\.\.\/([A-Za-z0-9._-]+)\/([^\s)\]>"'`]*)/g)) {
        const options = (byName.get(m[1]) ?? []).filter((o) => o.id !== s.id);
        const to = options.find((o) => posix.dirname(o.folder) === parent) ?? options[0];
        if (!to) continue;
        builds.add(`${s.id}\u0000${to.id}`);
        const target = m[2].split(/[#?]/)[0].replace(/[.,;:*]+$/, "");
        if (target) reads.add(`${s.id}\u0000${to.id}\u0000${target}`);
      }
    }
  }
  for (const k of [...builds].sort()) { const [from, to] = k.split("\u0000"); rel({ from, rel: "builds-on", to }); }
  for (const k of [...reads].sort()) { const [from, to, file] = k.split("\u0000"); rel({ from, rel: "reads", to, file }); }

  // Files stored outside the skills: skill-binaries/<skill>/...
  let apart = 0;
  for (const f of files) {
    const m = /^skill-binaries\/([^/]+)\//.exec(f);
    const owner_ = m && (byName.get(m[1]) ?? [])[0];
    if (!owner_) continue;
    const b = bytesOf(f);
    const p = part({ id: next(`file.${f}`), kind: "file", path: f, ...(b ? { size: b.length, sha256: sha(b) } : {}), portable: true });
    rel({ from: owner_.id, rel: "stores-apart", to: p.id });
    apart += 1;
  }

  // Copied from: a lock file's upstreams.
  let copied = 0;
  for (const lockFile of files.filter((f) => base(f) === "skills-lock.json" && !skillAt(f))) {
    let lock;
    try { lock = JSON.parse(read(lockFile) ?? ""); } catch { gaps.push(`${lockFile} is not JSON, so it names no source`); continue; }
    const upstreams = lock?.upstreams && typeof lock.upstreams === "object" ? lock.upstreams : {};
    for (const [skillName, entry] of Object.entries(lock?.skills ?? {})) {
      const to = (byName.get(skillName) ?? [])[0];
      if (!to || !entry || typeof entry !== "object") continue;
      const up = typeof entry.upstream === "string" ? upstreams[entry.upstream] : null;
      const source = String(up?.repo ?? (typeof entry.source === "string" ? entry.source : "") ?? "");
      if (!source) continue;
      const version = up ? (up.release ?? up.commit) : (entry.ref ?? entry.version);
      const lic = up?.license ?? entry.license;
      rel({ from: to.id, rel: "copied-from", source, ...(version ? { version: String(version) } : {}), ...(lic ? { license: String(lic) } : {}) });
      copied += 1;
    }
  }

  // MCP servers named in a config file (a plugin's own come from the facts).
  const tools = [];
  const mcp = new Map();
  const mcpAdd = (name_, file, commented) => { if (name_ && !mcp.has(name_)) mcp.set(name_, { file, commented }); };
  for (const f of files.filter((x) => !skillAt(x) && ownFile(x))) {
    const b = base(f);
    if (ext(f) === ".toml" && /^\.?mcp/i.test(b)) {
      for (const m of (read(f) ?? "").matchAll(/^[ \t]*(#[ \t]*)?\[(?:mcp[_.-]?)?servers\.([A-Za-z0-9_-]+)\]/gim)) mcpAdd(m[2], f, Boolean(m[1]));
    } else if (/^\.?mcp(?:\.[\w-]+)?\.json$/i.test(b)) {
      try { const j = JSON.parse(read(f) ?? ""); for (const k of Object.keys(j?.mcpServers ?? j?.servers ?? {})) mcpAdd(k, f, false); } catch { gaps.push(`${f} is not JSON, so it names no MCP server`); }
    }
  }
  for (const f of factsOf("mcp-server")) mcpAdd(String(f.data?.name ?? ""), f.file, false);
  for (const [n, w] of mcp) {
    const p = part({ id: next(`mcp-${n}`), kind: "tool", native: "MCP server", path: w.file, ...(w.commented ? { description: `Offered as a commented-out example in ${w.file}` } : {}), portable: true });
    tools.push(p);
  }

  // Code tools built in Python, and helpers, found in the agent's own code.
  const pyFiles = files.filter((f) => PY(f) && ownFile(f) && !skillAt(f) && !f.startsWith("skill-binaries/"));
  // A name another file sets once (WORKER = "worker") is read where it is used.
  const everywhere = new Map();
  for (const f of pyFiles) for (const [k, v] of constants(read(f) ?? "")) if (!everywhere.has(k)) everywhere.set(k, v);
  const toolFiles = new Map();
  const codeTools = new Map();
  for (const f of pyFiles) {
    const text = read(f);
    if (!text) continue;
    const consts = constants(text);
    for (const m of text.matchAll(/StructuredTool\.from_function\s*\(/g)) {
      const open = m.index + m[0].length - 1;
      const close = matchClose(text, open);
      const args = close > 0 ? text.slice(open + 1, close) : "";
      const nameArg = /\bname\s*=\s*([^,\n)]+)/.exec(args)?.[1]?.trim();
      const fn = /\b(?:coroutine|func)\s*=\s*([A-Za-z_]\w*)/.exec(args)?.[1];
      let names = null;
      if (nameArg && /^["'][^"']+["']$/.test(nameArg)) names = [nameArg.slice(1, -1)];
      else if (nameArg && (consts.has(nameArg) || everywhere.has(nameArg))) names = [consts.get(nameArg) ?? everywhere.get(nameArg)];
      else if (nameArg && /^(\w+)\.__name__$/.test(nameArg)) names = loopNames(text, /^(\w+)\./.exec(nameArg)[1], m.index);
      else if (!nameArg && fn) names = [fn];
      if (!names?.length) { codeTools.set(`${f}:${lineOf(text, m.index)}`, { name: `code-tool-${slug(f)}-${lineOf(text, m.index)}`, file: f, unresolved: true }); continue; }
      for (const n of names) if (!codeTools.has(n)) codeTools.set(n, { name: n, file: f });
    }
    for (const m of text.matchAll(/^[ \t]*@tool\b(?:\(\s*(?:"([^"]+)"|'([^']+)')?[^)]*\))?[ \t]*\n[ \t]*(?:async[ \t]+)?def[ \t]+(\w+)/gm)) {
      const n = m[1] ?? m[2] ?? m[3];
      if (!codeTools.has(n)) codeTools.set(n, { name: n, file: f });
    }
  }
  for (const t of codeTools.values()) {
    const p = part({ id: next(t.name), kind: "tool", native: "code tool", bound: harness, path: t.file });
    tools.push(p);
    toolFiles.set(p.id, t.file);
  }

  const helpers = [];
  for (const f of pyFiles) {
    const text = read(f);
    if (!text || !/system_prompt|graph_id|GENERAL_PURPOSE_SUBAGENT/.test(text)) continue;
    const consts = constants(text);
    const entries = [];
    if (/\*\*\s*GENERAL_PURPOSE_SUBAGENT/.test(text) || /import[^\n]*GENERAL_PURPOSE_SUBAGENT/.test(text)) entries.push({ name: "general-purpose", at: text.indexOf("GENERAL_PURPOSE_SUBAGENT") });
    for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
      const close = matchClose(text, i);
      if (close < 0 || close - i > 6000) continue;
      const block = text.slice(i + 1, close);
      if (!/["']name["']\s*:/.test(block) || !/["'](?:system_prompt|graph_id)["']\s*:/.test(block)) continue;
      const expr = /["']name["']\s*:\s*([^,\n]+)/.exec(block)[1].trim();
      const shares = /["']skills["']\s*:/.test(block);
      let names = null;
      if (/^["'][^"']+["']$/.test(expr)) names = [expr.slice(1, -1)];
      else if (consts.has(expr) || everywhere.has(expr)) names = [consts.get(expr) ?? everywhere.get(expr)];
      else if (/^(\w+)\.(\w+)$/.test(expr)) {
        const [, v, attr] = /^(\w+)\.(\w+)$/.exec(expr);
        const m = new RegExp(`\\bfor\\s+${v}\\s+in\\s+([A-Za-z_]\\w*)`).exec(text);
        const coll = m && new RegExp(`(?:^|\\n)${m[1]}\\s*(?::[^=\\n]+)?=\\s*\\(`).exec(text);
        if (coll) {
          const open = coll.index + coll[0].length - 1;
          const inner = text.slice(open + 1, matchClose(text, open));
          const cls = /\b([A-Z]\w*)\s*\(/.exec(inner)?.[1];
          const field = cls && new RegExp(`class\\s+${cls}\\b[^\\n]*:\\s*\\n(?:[ \\t]*(?:#[^\\n]*|"""[\\s\\S]*?""")?\\n)*[ \\t]+(\\w+)\\s*:`).exec(text)?.[1];
          if (field === attr) names = [...inner.matchAll(new RegExp(`\\b${cls}\\s*\\(\\s*(?:"([^"]+)"|'([^']+)')`, "g"))].map((x) => x[1] ?? x[2]);
        }
      }
      entries.push({ name: names?.length ? null : `helper-${slug(f)}-${lineOf(text, i)}`, names, shares, at: i, async: /graph_id/.test(block) });
    }
    const seen = new Set();
    for (const e of entries) {
      for (const n of e.names ?? [e.name]) {
        if (seen.has(n)) continue;
        seen.add(n);
        const p = part({ id: next(n), kind: "helper", bound: harness, native: e.async || /AsyncSubAgent/.test(text) ? "SubAgent (async)" : "SubAgent", path: f });
        helpers.push(p);
        if (e.shares || n === "general-purpose") rel({ from: p.id, rel: "shares", to: "skills" });
      }
    }
  }

  // The tools and helpers the agent has.
  for (const s of skills) rel({ from: agentName, rel: "has", to: s.id });
  for (const p of [...tools, ...helpers]) rel({ from: agentName, rel: "has", to: p.id });

  // Needs: model roles.
  const roles = new Map();
  for (const f of pyFiles) {
    const text = read(f);
    if (!text) continue;
    const m = /^ROLES\s*(?::[^=\n]+)?=\s*\(([^)]*)\)/m.exec(text);
    if (m) for (const r of strings(m[1])) roles.set(r, roles.get(r) ?? false);
    const v = /^VISION_ROLES\s*(?::[^=\n]+)?=\s*\w*\(?\{([^}]*)\}/m.exec(text);
    if (v) for (const r of strings(v[1])) if (roles.has(r)) roles.set(r, true);
  }
  for (const [r, vision] of roles) part({ id: next(`model-${r}`), kind: "model", role: r.replace(/_/g, " "), ...(vision ? { must: ["see images"] } : {}) });

  // Needs: compute, from a sandbox recipe.
  let compute = null;
  const recipeDir = [...new Set(files.filter((f) => /(?:^|\/)sandbox\/(?:Dockerfile|[^/]+\.sh)$/.test(f) && !skillAt(f)).map((f) => posix.dirname(f)))].sort()[0];
  if (recipeDir) {
    const text = files.filter((f) => posix.dirname(f) === recipeDir && (base(f) === "Dockerfile" || ext(f) === ".sh")).map((f) => read(f) ?? "").join("\n");
    const needs = VOCAB.filter(([, re]) => re.test(text)).map(([w]) => w);
    compute = part({ id: next("sandbox"), kind: "compute", ...(needs.length ? { needs } : {}), path: recipeDir, description: `The machine its work runs on, from the recipe in ${recipeDir}/` });
    for (const s of skills) {
      if (files.some((f) => f.startsWith(`${s.folder}/`) && CODE.has(ext(f)) && !isTestFile(f))) rel({ from: s.id, rel: "needs", to: compute.id });
    }
  }

  // Needs: keys, one for each service, from the credential settings the code reads.
  const keyFor = new Map();
  for (const f of factsOf("setting").filter((x) => x.data?.credential && !x.data.in_test)) {
    const service = serviceOf(f.data.name) ?? f.data.name;
    const k = keyFor.get(service) ?? { service, settings: new Set(), files: new Set() };
    k.settings.add(f.data.name);
    k.files.add(f.file);
    keyFor.set(service, k);
  }
  const keyParts = new Map();
  for (const k of [...keyFor.values()].sort((a, b) => a.service.localeCompare(b.service))) {
    const first = [...k.files].sort()[0];
    const p = part({ id: next(`${slug(k.service)}-key`), kind: "key", service: k.service, description: `Read as ${[...k.settings].sort().join(", ")} in ${first}${k.files.size > 1 ? ` and ${k.files.size - 1} more file${k.files.size > 2 ? "s" : ""}` : ""}` });
    keyParts.set(k.service, { part: p, files: k.files });
  }
  for (const [id, file] of toolFiles) for (const { part: kp, files: kf } of keyParts.values()) if (kf.has(file)) rel({ from: id, rel: "needs", to: kp.id });

  // What the model has no place for, recorded as bound parts under their own names (rule 3).
  const memory = factsOf("memory").filter((f) => ownFile(f.file) && !skillAt(f.file));
  if (memory.length) part({ id: next("memory"), kind: "tool", bound: harness, native: [...new Set(memory.map((f) => f.data?.match).filter(Boolean))].sort().join(", ") || "memory", path: memory[0].file, description: "How the agent keeps what it learns; the standard has no part for memory yet" });
  if (memory.length) rel({ from: agentName, rel: "has", to: parts.at(-1).id });
  for (const dir of ["channels", "schedules"]) {
    for (const f of files.filter((x) => x.startsWith(`${dir}/`) && PY(x) && ownFile(x) && base(x) !== "__init__.py")) {
      const p = part({ id: next(`${dir.slice(0, -1)}-${base(f).replace(/\.py$/, "")}`), kind: "tool", bound: harness, native: dir.slice(0, -1), path: f });
      rel({ from: agentName, rel: "has", to: p.id });
    }
  }
  if (factsOf("sdk").some((f) => f.data?.service === "LangSmith")) {
    const p = part({ id: next("langsmith"), kind: "tool", bound: "langsmith", native: "LangSmith service", path: factsOf("sdk").find((f) => f.data?.service === "LangSmith").file });
    rel({ from: agentName, rel: "has", to: p.id });
  }

  const counts = { skills: skills.length, files: fileCount, files_apart: apart, links: reads.size, link_pairs: builds.size, copied, tools: tools.length, helpers: helpers.length, models: roles.size, keys: keyParts.size, compute: compute ? 1 : 0, parts: parts.length, relationships: rels.length };
  const note = `Made by Inspect from the files of ${owner}/${name}${commit ? ` at ${commit.slice(0, 7)}` : ""} by rule, without running any of it. It names no routes-to (a skill's prose naming another skill is open in the draft) and no material (what a customer supplies), and it lists a code tool or helper only where the code names it in a form Inspect reads.`;
  return { composition: { $schema: "https://commonagent.net/composition/schema/composition.schema.json", note, agent, parts, relationships: rels }, counts, gaps };
}

/** The agent's license as a repository's own files and GitHub's record give it: an SPDX id, or none. */
export function licenseOf(facts) {
  const ok = (s) => typeof s === "string" && /^[A-Za-z0-9.+-]+$/.test(s) && !/^(?:NOASSERTION|NONE|OTHER)$/i.test(s);
  const own = facts.find((f) => f.kind === "license" && f.file && !f.file.includes("/") && /^LICEN[CS]E/i.test(f.file) && ok(f.data?.spdx));
  return own?.data.spdx ?? facts.find((f) => f.kind === "repository-license" && ok(f.data?.spdx))?.data.spdx ?? null;
}

/** Compose and check in one step: {ok, composition?, counts, errors, gaps}. A composition that fails the schema is never handed back as one. */
export function composeChecked(input, { schema = loadSchema().schema } = {}) {
  let made;
  try { made = composeAgent(input); } catch (e) { return { ok: false, errors: [{ at: "/", why: `Inspect could not make it: ${e?.message ?? e}` }], counts: null, gaps: [] }; }
  const scrubbed = deepScrub(made.composition);
  const c = checkComposition(scrubbed, schema);
  return c.ok ? { ok: true, composition: scrubbed, counts: made.counts, errors: [], gaps: made.gaps } : { ok: false, errors: c.errors, counts: made.counts, gaps: made.gaps };
}
