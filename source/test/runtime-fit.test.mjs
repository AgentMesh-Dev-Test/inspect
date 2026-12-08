// 0.11.0: what an agent needs to run, set against what a harness can run: as it is,
// unchanged in a container, or only with a port, and the requirement that fails.
import test from "node:test";
import assert from "node:assert/strict";
import { agentNeeds, runtimeFit, versionMet, runtimeKey } from "../scripts/runtime-fit.mjs";

const cell = (support, extra = {}) => ({ support, what: "x", sources: [{ url: "https://docs.example.com/x", title: "X" }], checked: "2026-12-07", ...extra });
const place = (value) => ({ value, what: "x", sources: [{ url: "https://docs.example.com/x", title: "X" }], checked: "2026-12-07" });
const managed = (over = {}) => ({ id: "h", name: "Hosted", kind: "cloud-runtime", runs: { place: place("managed"), runtimes: cell("yes", { available: [{ name: "python", versions: ["3.12"] }, { name: "node", versions: ["20", "22"] }] }), container: cell("no"), ...over } });
const pack = (fits, what = "") => ({ fits, what });
const reader = agentNeeds({ declared: { runtimes: [{ name: "node", version: ">=22" }], binaries: [{ name: "pdftohtml", purpose: "reads a PDF" }] }, file: "agent-runtime-requirements.json" });
const nodeOnly = agentNeeds({ declared: { runtimes: [{ name: "node", version: ">=22" }], binaries: [] }, file: "agent-runtime-requirements.json" });
const state = (fit, name) => fit.needs.find((n) => n.name === name)?.state;

test("[F6.A15] as it is: the harness loads the packaging and has the runtime, and a program it names or can install", () => {
  const ok = runtimeFit({ h: managed({ binaries: cell("yes", { available: ["pdftohtml"], install: ["apt"] }) }), needs: reader, packaging: pack("yes") });
  assert.equal(ok.verdict, "as-is");
  assert.equal(state(ok, "node"), "met");
  assert.equal(state(ok, "pdftohtml"), "met");
  const install = runtimeFit({ h: managed({ binaries: cell("yes", { available: ["git"], install: ["apt"] }) }), needs: reader, packaging: pack("yes") });
  assert.equal(install.verdict, "as-is");
  assert.match(install.says, /once its setup installs pdftohtml/);
  assert.equal(state(install, "pdftohtml"), "installable");
});

test("[F6.A15] as it is on the person's own computer: the needs are the computer's, said as such", () => {
  const h = { id: "c", name: "Claude Code", kind: "harness", runs: { place: place("person-machine"), container: cell("unknown", { sources: [] }) } };
  const fit = runtimeFit({ h, needs: reader, packaging: pack("yes") });
  assert.equal(fit.verdict, "as-is");
  assert.equal(state(fit, "node"), "machine");
  assert.match(fit.needs.find((n) => n.name === "node").says, /Node\.js >=22 has to be installed on the computer/);
});

test("[F6.A15] in a container: the runtime is not among the harness's, which accepts a custom container, and the failing requirement is named", () => {
  const h = managed({ runtimes: cell("partial", { available: [{ name: "python" }, { name: "go" }] }), container: cell("yes") });
  const fit = runtimeFit({ h, needs: nodeOnly, packaging: pack("yes") });
  assert.equal(fit.verdict, "container");
  assert.equal(state(fit, "node"), "container");
  assert.match(fit.says, /Node\.js >=22: available only in a custom container/);
  assert.deepEqual(fit.port_to, []);
});

test("[F6.A15] in a container: the version is not there, and a program the harness does not name goes in the image", () => {
  const h = managed({ runtimes: cell("yes", { available: [{ name: "node", versions: ["18", "20"] }] }), container: cell("yes") });
  const fit = runtimeFit({ h, needs: reader, packaging: pack("yes") });
  assert.equal(fit.verdict, "container");
  assert.equal(state(fit, "node"), "container");
  assert.match(fit.needs.find((n) => n.name === "node").says, /only 18 and 20 are there/);
  assert.equal(state(fit, "pdftohtml"), "container");
});

test("[F6.A15] in a container: its skills do not load there, which a harness inside the image answers", () => {
  const h = managed({ container: cell("yes") });
  const fit = runtimeFit({ h, needs: nodeOnly, packaging: pack("no", "its skills do not load there") });
  assert.equal(fit.verdict, "container");
  assert.match(fit.says, /its skills do not load there/);
  assert.equal(state(fit, "node"), "met");
});

test("[F6.A15] a port: no custom container, and the runtime is not among the harness's, so it would be rewritten in the framework's language", () => {
  const h = managed({ runtimes: cell("yes", { available: [{ name: "python", versions: ["3.12"] }] }) });
  const frameworks = [{ name: "Agent Development Kit (ADK)", languages: ["python", "go"] }];
  const fit = runtimeFit({ h, needs: nodeOnly, packaging: pack("yes"), frameworks });
  assert.equal(fit.verdict, "port");
  assert.equal(state(fit, "node"), "missing");
  assert.match(fit.says, /Node\.js >=22: not among its runtimes/);
  assert.match(fit.says, /rewritten in Agent Development Kit \(ADK\) \(Python and Go\)/);
  assert.deepEqual(fit.port_to, [{ framework: "Agent Development Kit (ADK)", languages: ["python", "go"] }]);
});

test("[F6.A15] a port: a program it cannot have, no custom container and no way to install, names that program", () => {
  const h = managed({ binaries: cell("yes", { available: ["git"], install: [] }) });
  const fit = runtimeFit({ h, needs: reader, packaging: pack("yes"), frameworks: [{ name: "Agent SDK", languages: ["python"] }] });
  assert.equal(fit.verdict, "port");
  assert.equal(state(fit, "pdftohtml"), "missing");
  assert.match(fit.says, /pdftohtml is not among the programs it has/);
});

test("[F6.A15] a port: the agent's own program is written for another platform and no container is taken", () => {
  const fit = runtimeFit({ h: managed(), needs: nodeOnly, packaging: pack("no", "its own code is written for another platform"), frameworks: [{ name: "Framework X", languages: ["python"] }] });
  assert.equal(fit.verdict, "port");
  assert.match(fit.says, /its own code is written for another platform/);
});

test("[F6.A15] not known is never no: a harness with no runs, a runtime cell that says unknown, a version the documentation does not name", () => {
  assert.equal(runtimeFit({ h: { id: "o", name: "Other", kind: "harness" }, needs: nodeOnly, packaging: pack("yes") }).verdict, "unknown");
  const unk = runtimeFit({ h: managed({ runtimes: cell("unknown", { sources: [] }) }), needs: nodeOnly, packaging: pack("yes") });
  assert.equal(unk.verdict, "unknown");
  assert.equal(state(unk, "node"), "unknown");
  const nov = runtimeFit({ h: managed({ runtimes: cell("yes", { available: [{ name: "node" }] }) }), needs: nodeOnly, packaging: pack("yes") });
  assert.equal(nov.verdict, "unknown");
  assert.match(nov.says, /names no versions/);
});

test("[F6.A15] a version requirement is read the way manifests write it", () => {
  assert.equal(versionMet(">=22", ["20", "22"]), "yes");
  assert.equal(versionMet(">=22", ["18", "20"]), "no");
  assert.equal(versionMet("22", ["22"]), "yes");
  assert.equal(versionMet("^22.1", ["22"]), "no");
  assert.equal(versionMet("~3.11", ["3.10", "3.11", "3.12"]), "yes");
  assert.equal(versionMet("3.13", ["3.10", "3.11"]), "no");
  assert.equal(versionMet(">=3.10", ["3.10"]), "yes");
  assert.equal(versionMet("", ["22"]), "yes");
  assert.equal(versionMet(">=22", []), "unknown");
  assert.equal(versionMet("lts/*", ["22"]), "unknown");
  assert.equal(runtimeKey("Node.js"), "node");
  assert.equal(runtimeKey("TypeScript"), "node");
  assert.equal(runtimeKey("python3"), "python");
});

test("[F6.A15] the needs are the declared runtime requirements, else what the code shows, else none", () => {
  assert.deepEqual(reader.runtimes.map((r) => [r.key, r.version, r.how]), [["node", ">=22", "declared"]]);
  assert.deepEqual(reader.programs.map((p) => [p.name, p.how]), [["pdftohtml", "declared"]]);
  const inferred = agentNeeds({ mainLanguage: "Python", probes: [{ data: { program: "ffmpeg" } }, { data: { program: "python3" } }, { data: { program: "ffmpeg" } }] });
  assert.equal(inferred.source, "inferred");
  assert.deepEqual(inferred.runtimes.map((r) => [r.key, r.version, r.how]), [["python", undefined, "inferred"]]);
  assert.deepEqual(inferred.programs.map((p) => p.name), ["ffmpeg"]);
  assert.equal(agentNeeds({}).source, "none");
  const said = runtimeFit({ h: managed(), needs: inferred, packaging: pack("yes") });
  assert.match(said.says, /read from its code, since it declares none/);
});

test("[F6.A15] against the pinned database: a skills agent that needs Node >=22 and pdftohtml reads as it is, in a container or not known, harness by harness", async () => {
  const { loadDatabase, readingOf } = await import("../scripts/platforms.mjs");
  const db = loadDatabase();
  const found = { standards: [{ standard: "Agent Skills", category: "packaging" }], uses: [], present: new Map() };
  const read = (needs) => readingOf({ found, db, subject: { kind: "skills", skills: 2, tools: [] }, needs, languages: [{ language: "JavaScript", files: 4 }], ownCode: { files: 4, lines: 100 } });
  const by = (r, id) => r.harnesses.find((h) => h.harness === id);

  const node = read(agentNeeds({ declared: { runtimes: [{ name: "node", version: ">=22" }], binaries: [] }, file: "agent-runtime-requirements.json" }));
  assert.equal(node.needs.source, "declared");
  assert.equal(by(node, "claude-code").fit.verdict, "as-is");
  assert.equal(by(node, "claude-managed-agents").fit.verdict, "as-is", "Node 22 is its default, and its skills load");
  const gem = by(node, "gemini-agent-runtime").fit;
  assert.equal(gem.verdict, "container", "Node is only in a custom container there, and whether its skills load is not known");
  assert.equal(gem.needs.find((n) => n.name === "node").state, "container");
  assert.equal(by(node, "bedrock-agentcore").fit.verdict, "container", "Node 22 is there, but its skills do not load, and a container is taken");
  assert.equal(by(node, "bedrock-agentcore").fit.needs.find((n) => n.name === "node").state, "met");
  assert.equal(by(node, "langsmith-agent-server").fit.verdict, "container", "its skills load only in part");
  assert.equal(by(node, "opencode").fit.verdict, "unknown", "the database has no runs for it, which is not no");

  const pdf = read(agentNeeds({ declared: { runtimes: [{ name: "node", version: ">=22" }], binaries: [{ name: "pdftohtml" }] }, file: "agent-runtime-requirements.json" }));
  const managed = by(pdf, "claude-managed-agents").fit;
  assert.equal(managed.verdict, "as-is");
  assert.equal(managed.needs.find((n) => n.name === "pdftohtml").state, "installable", "not among the programs it names, but its environment installs system packages");
  assert.match(managed.says, /once its setup installs pdftohtml/);
  assert.equal(by(pdf, "claude-code").fit.needs.find((n) => n.name === "pdftohtml").state, "machine");
});
