// F7, the agent's Agent Composition (0.8.0): composition.json, made by rule
// from the files and the facts, checked against the standard's published
// schema before it is written, delivered beside the report, and drawn on no
// screen.
//
// What is worth pinning: the schema is the pinned bytes and the checker
// accepts the standard's own worked example and refuses what the schema and
// section 7 refuse; the skills, their files, the links between skills, what
// is stored apart and what was copied are exactly what the files say; the
// code's tools, helpers, models, compute and keys come from the code and the
// facts, and a key holds no secret; what has no part is a bound part, not a
// loss; a composition that fails is not written and the rest is delivered;
// and the report's other forms carry nothing of it.
//
// Nothing here touches a network or a model.
//   node --test test/composition.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { composeChecked, checkComposition, extraChecks, licenseOf, loadSchema, matchClose, serviceOf, validate, STANDARD } from "../scripts/composition.mjs";
import { collectFacts } from "../scripts/collect.mjs";
import { inspect, writeOutputs } from "../scripts/inspect-a-repository.mjs";
import { markdownOf, workingCopy } from "../scripts/report.mjs";
import { ENV, ROOT, inTemp, model, reportSchema, schemaProblems, smallAgent, world } from "./helpers.mjs";

const { schema, pin, intact } = loadSchema();
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** What composeChecked is handed for a repository of these files, the way inspect() hands it. */
function composeFor(tree, { name = "maker", sha = "86d8f667796890eb6d3612dbd1b9e941782fe03f" } = {}) {
  const files = Object.keys(tree).sort();
  const read = (f) => (f in tree ? (Buffer.isBuffer(tree[f]) ? tree[f].toString("utf8") : String(tree[f])) : null);
  const bytesOf = (f) => (f in tree ? Buffer.from(tree[f]) : null);
  const { facts } = collectFacts({ files, read, bytesOf, archive: {}, github: {}, owner: "acme", name, sha });
  return composeChecked({ owner: "acme", name, sha, url: `https://github.com/acme/${name}`, license: licenseOf(facts), files, read, bytesOf, facts, subject: null });
}
const partsOf = (c, kind) => c.parts.filter((p) => p.kind === kind);
const relsOf = (c, rel) => c.relationships.filter((r) => r.rel === rel);

/** An agent that is mostly skills: the instructions, two skills that read each other, a lock, and a font kept apart. */
function skillsAgent(extra = {}) {
  return {
    LICENSE: "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n",
    "instructions.md": "Start with the base skill.\n",
    "AGENTS.md": "Notes for coding assistants.\n",
    "skills/base/SKILL.md": "---\nname: base\ndescription: The base.\n---\n\n# Base\n",
    "skills/base/references/format.md": "The format.\n",
    "skills/base/scripts/run.mjs": "console.log(1)\n",
    "skills/video/SKILL.md": "---\nname: video\ndescription: Video.\n---\n\nRead [the format](../base/references/format.md), and `../base/references/format.md#top`, and ../base/scripts/.\n",
    "skills/video/references/more.md": "See ../base/references/format.md again, and ../nobody/x.md.\n",
    "skill-binaries/video/fonts/a.woff2": Buffer.from([0, 1, 2, 3, 4]),
    "skill-binaries/ghost/b.bin": Buffer.from([9]),
    ".agents/skills/dev/SKILL.md": "---\nname: dev\ndescription: For coding assistants.\n---\n",
    "skills-lock.json": JSON.stringify({ skills: { video: { upstream: "up", files: {} }, nobody: { upstream: "up" } }, upstreams: { up: { repo: "acme/up", release: "v1.2.3", commit: "abc", license: "Apache-2.0" } }, version: 2 }),
    ...extra,
  };
}

test("[F7.R1] the schema is the published bytes at the version written, and the pin names them", () => {
  assert.equal(STANDARD, "0.1.1-draft");
  assert.equal(pin.version, "0.1.1-draft");
  assert.equal(pin.address, "https://commonagent.net/composition/schema/composition.schema.json");
  assert.match(pin.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(intact, "composition.schema.json is the bytes pinned.json names");
  assert.equal(schema.$id, pin.address);
  assert.match(schema.title, /0\.1\.1-draft/);
});

test("[F7.R9] the checker accepts the standard's own worked example and refuses what the schema and section 7 refuse", () => {
  const example = JSON.parse(readFileSync(join(ROOT, "test", "design-agent.composition.example.json"), "utf8"));
  const ok = checkComposition(example, schema);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.ok, true);
  const bad = (mut, why) => { const c = structuredClone(example); mut(c); const r = checkComposition(c, schema); assert.equal(r.ok, false, why); return r.errors.map((e) => `${e.at} ${e.why}`).join("; "); };
  bad((c) => { c.parts[0].bound = "deepagents"; }, "a part both portable and bound");
  bad((c) => { delete c.parts[0].portable; }, "a part that is neither");
  bad((c) => { c.parts.push({ id: "x", kind: "widget", portable: true }); }, "a kind outside the ten");
  bad((c) => { c.parts.find((p) => p.kind === "key").service = ""; }, "a key with no service");
  bad((c) => { c.parts.push({ ...c.parts[0] }); }, "an id used twice");
  bad((c) => { c.relationships.push({ from: "nobody-here", rel: "has", to: "instructions" }); }, "a from that is no part");
  bad((c) => { c.relationships.push({ from: "design-agent", rel: "has", to: "no-such" }); }, "a to that is no part");
  bad((c) => { c.relationships.push({ from: "pr-to-video", rel: "builds-on", to: "hyperframes", file: "x.md" }); }, "a file on a relationship that is not reads");
  bad((c) => { c.relationships.push({ from: "hyperframes", rel: "copied-from", to: "hyperframes", source: "a/b" }); }, "a copied-from with a to");
  bad((c) => { c.extra = 1; }, "a member this version does not know");
  bad((c) => { c.parts.find((p) => p.kind === "skill").sha256 = "0".repeat(64); }, "a sha256 on something that is not a file");
  bad((c) => { c.parts.find((p) => p.kind === "file").sha256 = "XYZ"; }, "a sha256 that is not 64 hex digits");
  const secret = ["sk", "-", "abcdefghijklmnopqrstuvwx"].join("");
  assert.match(bad((c) => { c.parts.find((p) => p.kind === "key").for = `calls with ${secret}`; }, "a key that holds a secret"), /holds none/);
  assert.deepEqual(extraChecks({ agent: { name: "a", version: "1" }, parts: [], relationships: [{ from: "a", rel: "has", to: "skills" }] }), []);
});

test("[F7.R2] [F7.R3] a skills agent: its instructions, its own skills and every file of each with size and sha256", () => {
  const tree = skillsAgent();
  const out = composeFor(tree);
  assert.deepEqual(out.errors, []);
  assert.equal(out.ok, true);
  const c = out.composition;
  assert.deepEqual(c.agent, { name: "maker", version: "86d8f66", source: "https://github.com/acme/maker", license: "MIT" });
  assert.deepEqual(partsOf(c, "instructions").map((p) => [p.id, p.path, p.portable]), [["instructions", "instructions.md", true]], "instructions.md, never the coding assistants' AGENTS.md");
  assert.deepEqual(partsOf(c, "skill").map((p) => [p.id, p.path]), [["base", "skills/base"], ["video", "skills/video"]], "the coding assistants' skill is none of the agent's");
  const files = partsOf(c, "file").filter((p) => p.path.startsWith("skills/"));
  assert.deepEqual(files.map((p) => p.path).sort(), ["skills/base/references/format.md", "skills/base/scripts/run.mjs", "skills/video/references/more.md"], "every file of a skill but its SKILL.md");
  const f = files.find((p) => p.path === "skills/base/references/format.md");
  assert.equal(f.size, Buffer.byteLength(tree[f.path]));
  assert.equal(f.sha256, sha256(tree[f.path]));
  assert.ok(files.every((p) => p.portable === true && /^[0-9a-f]{64}$/.test(p.sha256)));
  assert.deepEqual(relsOf(c, "follows"), [{ from: "maker", rel: "follows", to: "instructions" }]);
  assert.deepEqual(relsOf(c, "has").map((r) => r.to).sort(), ["base", "video"]);
  assert.equal(out.counts.skills, 2);
  assert.equal(out.counts.files, 3);
});

test("[F7.R4] links between skills are counted the standard's way: one reads for each file a skill's markdown reaches, one builds-on for each pair", () => {
  const c = composeFor(skillsAgent()).composition;
  assert.deepEqual(relsOf(c, "builds-on"), [{ from: "video", rel: "builds-on", to: "base" }], "one for the pair, and none for ../nobody/");
  assert.deepEqual(relsOf(c, "reads"), [
    { from: "video", rel: "reads", to: "base", file: "references/format.md" },
    { from: "video", rel: "reads", to: "base", file: "scripts/" },
  ], "a file read in two markdown files and with an anchor is read once; a folder is named as it is");
  const two = composeFor(skillsAgent({ "skills/base/SKILL.md": "---\nname: base\ndescription: b\n---\nWe sit on ../video/references/more.md.\n" })).composition;
  assert.equal(relsOf(two, "builds-on").length, 2, "each direction is its own pair");
});

test("[F7.R5] files kept apart are file parts stored apart from their skill, and a lock file names where each skill was copied from", () => {
  const tree = skillsAgent();
  const c = composeFor(tree).composition;
  const apart = relsOf(c, "stores-apart");
  assert.equal(apart.length, 1, "skill-binaries/ghost belongs to no skill");
  const part = c.parts.find((p) => p.id === apart[0].to);
  assert.equal(apart[0].from, "video");
  assert.deepEqual([part.kind, part.path, part.size, part.sha256, part.portable], ["file", "skill-binaries/video/fonts/a.woff2", 5, sha256(tree["skill-binaries/video/fonts/a.woff2"]), true]);
  assert.deepEqual(relsOf(c, "copied-from"), [{ from: "video", rel: "copied-from", source: "acme/up", version: "v1.2.3", license: "Apache-2.0" }], "a skill the agent does not have is not copied");
  const noRelease = composeFor(skillsAgent({ "skills-lock.json": JSON.stringify({ skills: { base: { upstream: "up" } }, upstreams: { up: { repo: "acme/up", release: null, commit: "abc123", license: "MIT" } } }) })).composition;
  assert.deepEqual(relsOf(noRelease, "copied-from"), [{ from: "base", rel: "copied-from", source: "acme/up", version: "abc123", license: "MIT" }], "the commit when no release");
  const skillsCli = composeFor(skillsAgent({ "skills-lock.json": JSON.stringify({ version: 1, skills: { base: { source: "owner/skills", sourceType: "github", computedHash: "x" } } }) })).composition;
  assert.deepEqual(relsOf(skillsCli, "copied-from"), [{ from: "base", rel: "copied-from", source: "owner/skills" }], "the other lock shape names a source and no version");
  const broken = composeFor(skillsAgent({ "skills-lock.json": "{ nope" }));
  assert.equal(broken.ok, true);
  assert.ok(broken.gaps.some((g) => g.includes("skills-lock.json")), "a lock that cannot be read is said");
});

/** A small Deep Agents agent in Python: code tools, helpers, model roles, a sandbox recipe, a key and what has no part. */
function pythonAgent(extra = {}) {
  return {
    "pyproject.toml": "[project]\nname = \"maker\"\ndependencies = [\"deepagents>=0.7\", \"langchain>=1.0\", \"langsmith>=0.14\"]\n",
    LICENSE: "Apache License\nVersion 2.0, January 2004\n",
    "instructions.md": "You make things.\n",
    "config/mcp.example.toml": "# [servers.notion]\n# url = \"https://mcp.notion.com/mcp\"\n\n[servers.local]\nurl = \"http://localhost:1/mcp\"\n",
    ".mcp.json": JSON.stringify({ mcpServers: { figma: { url: "https://mcp.figma.com/mcp" } } }),
    "src/maker/models.py": "ROLES: tuple[str, ...] = (\"lead\", \"helper\", \"tool_selector\")\nVISION_ROLES: frozenset[str] = frozenset({\"lead\", \"helper\"})\n",
    "src/maker/tools/traces.py": "import os\nfrom langchain_core.tools import StructuredTool\n\ndef build():\n    key = os.environ.get(\"LANGSMITH_API_KEY\")\n\n    async def list_traces(q: str) -> str:\n        return key\n\n    async def read_trace(i: str) -> str:\n        return key\n\n    return [\n        StructuredTool.from_function(coroutine=list_traces, name=\"list_traces\"),\n        StructuredTool.from_function(coroutine=read_trace, name=\"read_trace\"),\n    ]\n",
    "src/maker/tools/media.py": "from langchain_core.tools import StructuredTool\n\nUPLOAD = \"upload_files\"\n\ndef build():\n    async def draw(p): return p\n    async def sing(p): return p\n    functions = (\n        draw,\n        sing,\n    )\n    return [StructuredTool.from_function(coroutine=f, name=f.__name__) for f in functions] + [\n        StructuredTool.from_function(func=draw, name=UPLOAD),\n        StructuredTool.from_function(func=draw, name=make_name()),\n    ]\n",
    "src/maker/decorated.py": "from langchain_core.tools import tool\n\n@tool\ndef lookup(q: str) -> str:\n    return q\n\n@tool(\"fetch_page\")\ndef fetcher(u: str) -> str:\n    return u\n",
    "src/maker/subagents.py": "from dataclasses import dataclass\nfrom deepagents import SubAgent\nfrom deepagents.middleware.subagents import GENERAL_PURPOSE_SUBAGENT\n\nLEARNING = \"learning\"\n\n@dataclass(frozen=True)\nclass Worker:\n    effort: str\n    use: str\n\nWORKERS = (\n    Worker(\"low\", \"cheap\"),\n    Worker(\"max\", \"hard\"),\n)\n\ndef build(settings):\n    general = {**GENERAL_PURPOSE_SUBAGENT, \"skills\": [\"/skills/\"]}\n    out = [general]\n    for worker in WORKERS:\n        out.append({\"name\": worker.effort, \"description\": \"d\", \"system_prompt\": \"p\", \"skills\": [\"/skills/\"]})\n    out.append({\"name\": LEARNING, \"description\": \"d\", \"system_prompt\": \"p\"})\n    out.append({\"name\": make(), \"description\": \"d\", \"system_prompt\": \"p\"})\n    return out\n",
    "sandbox/Dockerfile": "FROM node:22-bookworm-slim\nCOPY setup.sh /tmp/setup.sh\nRUN bash /tmp/setup.sh\n",
    "sandbox/setup.sh": "#!/usr/bin/env bash\napt-get install -y ffmpeg fonts-inter\nnpm install -g hyperframes\n# chrome-headless-shell\n",
    "memory.py": "from langgraph.store.base import BaseStore\n",
    "channels/slack.py": "def serve():\n    pass\n",
    "schedules/housekeeping.py": "def run():\n    pass\n",
    "src/maker/cli.py": "from langsmith.sandbox import SandboxClient\n",
    "skills/draw/SKILL.md": "---\nname: draw\ndescription: Draw.\n---\n",
    "skills/draw/scripts/draw.mjs": "console.log(process.env.GEMINI_API_KEY)\n",
    "skills/note/SKILL.md": "---\nname: note\ndescription: Notes.\n---\n",
    "tests/test_x.py": "from langchain_core.tools import StructuredTool\nStructuredTool.from_function(coroutine=f, name=\"in_a_test\")\nOPENAI_API_KEY = \"x\"\n",
    ...extra,
  };
}

test("[F7.R6] tools are the MCP servers a config names, as portable parts, and the code's own tools, bound to the framework; none from a test", () => {
  const out = composeFor(pythonAgent());
  assert.deepEqual(out.errors, []);
  const c = out.composition;
  const tools = partsOf(c, "tool");
  const mcp = tools.filter((p) => p.native === "MCP server");
  assert.deepEqual(mcp.map((p) => p.id).sort(), ["mcp-figma", "mcp-local", "mcp-notion"]);
  assert.ok(mcp.every((p) => p.portable === true && !p.bound));
  assert.match(mcp.find((p) => p.id === "mcp-notion").description, /commented-out example in config\/mcp\.example\.toml/);
  assert.equal(mcp.find((p) => p.id === "mcp-local").description, undefined);
  const code = tools.filter((p) => p.native === "code tool");
  assert.deepEqual(code.map((p) => p.id).sort(), ["draw-2", "fetch_page", "list_traces", "lookup", "read_trace", "sing", "upload_files"].concat([code.find((p) => p.id.startsWith("code-tool-")).id]).sort(), "named by a string, a constant, a list the loop goes over, a decorator; one whose name is a call is named by its file and line; a name a skill already has gets a number");
  assert.ok(code.every((p) => p.bound === "deepagents" && !p.portable && p.path.startsWith("src/")), "bound to Deep Agents, in the file that holds it");
  assert.ok(!code.some((p) => p.id === "in_a_test"));
  assert.ok(relsOf(c, "has").some((r) => r.to === "mcp-notion") && relsOf(c, "has").some((r) => r.to === "list_traces"));
});

test("[F7.R6] helpers are the sub-agent entries in the code, bound to the framework, sharing the skills where they name them", () => {
  const c = composeFor(pythonAgent()).composition;
  const helpers = partsOf(c, "helper");
  assert.deepEqual(helpers.map((p) => p.id).filter((id) => !id.startsWith("helper-")).sort(), ["general-purpose", "learning", "low", "max"], "a literal, a constant, a loop over a list of a class's first field, the framework's own");
  assert.ok(helpers.some((p) => p.id.startsWith("helper-src-maker-subagents-py-")), "one whose name the code computes is a bound part under its file and line");
  assert.ok(helpers.every((p) => p.bound === "deepagents" && p.native === "SubAgent" && !p.portable));
  assert.deepEqual(relsOf(c, "shares").map((r) => r.from).sort(), ["general-purpose", "low", "max"], "only the ones whose entry names the skills");
  assert.ok(relsOf(c, "shares").every((r) => r.to === "skills"));
  assert.deepEqual(relsOf(c, "has").filter((r) => helpers.some((h) => h.id === r.to)).length, helpers.length);
});

test("[F7.R7] the needs: a model for each role, the sandbox's compute, a key for each service the code reads", () => {
  const c = composeFor(pythonAgent()).composition;
  assert.deepEqual(partsOf(c, "model").map((p) => [p.id, p.role, p.must]), [
    ["model-lead", "lead", ["see images"]], ["model-helper", "helper", ["see images"]], ["model-tool_selector", "tool selector", undefined],
  ]);
  const [sandbox] = partsOf(c, "compute");
  assert.deepEqual([sandbox.id, sandbox.needs, sandbox.portable, sandbox.bound], ["sandbox", ["chrome", "ffmpeg", "node", "hyperframes", "fonts"], undefined, undefined]);
  assert.deepEqual(relsOf(c, "needs").filter((r) => r.to === "sandbox").map((r) => r.from), ["draw"], "a skill with a script needs the machine; one with only instructions does not");
  const keys = partsOf(c, "key");
  assert.deepEqual(keys.map((p) => [p.id, p.service]), [["google-key", "Google"], ["langsmith-key", "LangSmith"]], "not the one a test reads");
  assert.ok(keys.every((p) => !("portable" in p) && !("bound" in p)), "a need is neither portable nor bound");
  assert.deepEqual(relsOf(c, "needs").filter((r) => r.to === "langsmith-key").map((r) => r.from).sort(), ["list_traces", "read_trace"], "a tool needs the key its own file reads");
  assert.match(keys[1].description, /LANGSMITH_API_KEY/);
  assert.equal(serviceOf("DESIGN_AGENT_ADMIN_TOKEN"), null);
  assert.equal(serviceOf("HYPERFRAMES_API_KEY"), "HeyGen");
});

test("[F7.R7] a key never holds a secret, whatever the code holds", () => {
  const token = ["sk", "-", "abcdefghijklmnopqrstuvwx"].join("");
  const out = composeFor(pythonAgent({ "src/maker/tools/traces.py": `import os\nKEY = os.environ.get("LANGSMITH_API_KEY", "${token}")\n` }));
  assert.equal(out.ok, true);
  assert.ok(!JSON.stringify(out.composition).includes(token));
  for (const k of partsOf(out.composition, "key")) assert.deepEqual(Object.keys(k).sort(), ["description", "id", "kind", "service"]);
});

test("[F7.R8] what the model has no part for is a bound part under its own name, never dropped", () => {
  const c = composeFor(pythonAgent()).composition;
  const by = (id) => c.parts.find((p) => p.id === id);
  assert.deepEqual([by("memory").kind, by("memory").bound, by("memory").path], ["tool", "deepagents", "memory.py"]);
  assert.deepEqual([by("channel-slack").native, by("channel-slack").bound], ["channel", "deepagents"]);
  assert.deepEqual([by("schedule-housekeeping").native, by("schedule-housekeeping").path], ["schedule", "schedules/housekeeping.py"]);
  assert.deepEqual([by("langsmith").bound, by("langsmith").native], ["langsmith", "LangSmith service"]);
  for (const id of ["memory", "channel-slack", "schedule-housekeeping", "langsmith"]) assert.ok(relsOf(c, "has").some((r) => r.to === id), `${id} is one the agent has`);
  assert.ok(c.parts.every((p) => !["agent", "instructions", "skill", "file", "tool", "helper"].includes(p.kind) || p.portable === true || typeof p.bound === "string"), "every part says portable or bound (rule 2)");
});

test("[F7.R3] an agent with nothing to place still has a composition, and a plugin has no instructions of its own", () => {
  const bare = composeFor({ "README.md": "hi\n" });
  assert.equal(bare.ok, true);
  assert.deepEqual(bare.composition.parts, []);
  assert.deepEqual(bare.composition.relationships, []);
  assert.equal(bare.composition.agent.license, undefined);
  assert.equal(licenseOf([{ kind: "repository-license", data: { spdx: "NOASSERTION" } }]), null);
  assert.equal(licenseOf([{ kind: "repository-license", data: { spdx: "MIT" } }]), "MIT");
  assert.equal(licenseOf([{ kind: "license", file: "pkg/LICENSE", data: { spdx: "GPL-3.0" } }, { kind: "repository-license", data: { spdx: "MIT" } }]), "MIT", "a nested license is not the repository's");
  const plugin = composeChecked({ owner: "a", name: "p", sha: "abcdef0123", files: ["AGENTS.md"], read: () => "x", bytesOf: () => null, facts: [], subject: { kind: "plugin" } });
  assert.equal(plugin.ok, true);
  assert.deepEqual(plugin.composition.parts, []);
});

test("matchClose finds the bracket that closes, over strings and comments", () => {
  const t = "f(a, \"b)\", 'c(', # )\n  [1, {2: 3}], \"\"\"x)\"\"\")";
  assert.equal(matchClose(t, 1), t.length - 1);
  assert.equal(matchClose("(((", 0), -1);
});

test("[F7.R2] an inspection writes composition.json beside the report and the report says it was written", async () => {
  const tree = skillsAgent();
  await inTemp(async (at) => {
    const out = await inspect({ text: "repository: acme/maker\ncommit: 86d8f66", workDir: at, env: ENV, fetchImpl: world({ files: tree }).fetchImpl, ask: model().ask });
    assert.ok(out.composition, "a composition came back");
    const c = JSON.parse(out.composition);
    assert.equal(checkComposition(c, schema).ok, true);
    assert.equal(c.agent.name, "maker", "the repository's name");
    assert.equal(c.agent.version, "86d8f66");
    assert.equal(out.report.composition.written, true);
    assert.equal(out.report.composition.file, "composition.json");
    assert.equal(out.report.composition.sha256, sha256(out.composition));
    assert.equal(out.report.composition.counts.skills, 2);
    assert.deepEqual(schemaProblems(out.report, reportSchema()), [], "the report still fits its own schema");
    const job = join(at, "job");
    writeOutputs(job, out);
    assert.equal(readFileSync(join(job, "out", "composition.json"), "utf8"), out.composition);
    const pieces = JSON.parse(readFileSync(join(job, "pieces.json"), "utf8"));
    assert.deepEqual(pieces.map((p) => p.name), ["inspection", "inspection-md", "sbom", "composition"]);
    const piece = pieces.find((p) => p.name === "composition");
    assert.deepEqual([piece.step, piece.path, piece.media_type], ["inspect-a-repository", "out/composition.json", "application/json"]);
  });
});

test("[F7.R9] a composition that fails the schema is not written, the report says why, and the rest is delivered", async () => {
  await inTemp(async (at) => {
    const failing = (input) => composeChecked(input, { schema: { ...schema, properties: { ...schema.properties, agent: { type: "string" } } } });
    const out = await inspect({ text: "repository: acme/helper\ncommit: 86d8f66", workDir: at, env: ENV, fetchImpl: world({ files: smallAgent() }).fetchImpl, ask: model().ask, composer: failing });
    assert.equal(out.composition, undefined);
    assert.equal(out.report.composition.written, false);
    assert.equal(out.report.composition.failures, 1);
    assert.match(out.report.composition.failed[0], /^\/agent must be string/);
    assert.ok(out.report.findings.length > 0 && out.bom, "the report and the dependency list are delivered as usual");
    assert.deepEqual(schemaProblems(out.report, reportSchema()), []);
    const job = join(at, "job");
    writeOutputs(job, out);
    assert.ok(!existsSync(join(job, "out", "composition.json")));
    assert.deepEqual(JSON.parse(readFileSync(join(job, "pieces.json"), "utf8")).map((p) => p.name), ["inspection", "inspection-md", "sbom"]);
  });
});

test("[F7.R9] a composer that cannot make one, or makes a bad one, is a failure and never a composition", () => {
  const out = composeChecked({ owner: "a", name: "b", sha: "abcdef0", files: ["skills/x/SKILL.md"], read: () => { throw new Error("no read"); }, bytesOf: () => null, facts: [{ kind: "skill", file: "skills/x/SKILL.md", line: 1, data: { folder: "skills/x" } }] });
  assert.equal(out.ok, false);
  assert.equal(out.composition, undefined);
  assert.match(out.errors[0].why, /could not make it/);
  assert.deepEqual(validate({ type: "object", required: ["a"], properties: { a: { enum: [1] } }, additionalProperties: false }, { a: 2, b: 1 }).map((e) => e.at), ["/a", "/b"]);
});

test("[F7.R2] [F7.A4] the report's Markdown and working copy draw nothing from the composition", async () => {
  await inTemp(async (at) => {
    const out = await inspect({ text: "repository: acme/maker\ncommit: 86d8f66", workDir: at, env: ENV, fetchImpl: world({ files: skillsAgent() }).fetchImpl, ask: model().ask });
    const without = structuredClone(out.report);
    delete without.composition;
    assert.equal(markdownOf(out.report), markdownOf(without), "the Markdown is the same with or without it");
    assert.ok(!/composition/i.test(markdownOf(out.report)));
    const about = { owner: "acme", name: "maker", url: "u", sha: "a".repeat(40), checked: true, date: null, version: "0.10.0", started_at: "2026-12-05T00:00:00Z" };
    const copy = workingCopy({ about, findings: out.report.findings, stage: "x" });
    assert.ok(!JSON.stringify(copy).includes("composition"));
  });
});

test("[F7.R2] the descriptor declares the composition as an output, and its text names the standard", () => {
  const d = JSON.parse(readFileSync(join(ROOT, "agent-descriptor.json"), "utf8"));
  const o = d.offerings[0].outputs.find((x) => x.name === "composition");
  assert.deepEqual([o.kind, o.when], ["application/json", "per_task"]);
  assert.match(o.about, /commonagent\.net\/composition/);
  assert.equal(d.agent_version, "0.10.0");
  const p = JSON.parse(readFileSync(join(ROOT, "plugin.json"), "utf8"));
  assert.equal(p.version, "0.10.0");
  assert.ok(p.extensions["net.agentdoc.package"].build.skills["inspect-a-repository"].scripts.includes("scripts/composition.mjs"));
});
