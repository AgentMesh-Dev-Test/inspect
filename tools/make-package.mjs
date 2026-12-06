// Lay package/ out from source/: a file layout, nothing more.
//
//   node tools/make-package.mjs
//
// package/ holds: plugin.json (source/plugin.json with the sha256 of the
// descriptor and of the runtime requirements, built and draft true), the
// descriptor and the runtime requirements as they are in source/, the three
// notes under net.agentdoc.package/ (NOT.md from the descriptor's refusals,
// RECORDS.md from its records, SYSTEMS.md from its systems), the view
// (views/report.html), and for the one skill its SKILL.md, the scripts
// plugin.json names and the assets (the pinned platforms database and the
// pinned composition schema). The descriptor's view digest is the sha256 of
// views/report.html, set here in source/agent-descriptor.json so that the
// two always agree. tools/check-package.mjs then checks it. Neither uses
// anything from the ADLC.
//
//   needs: node >= 22
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "source");
const OUT = join(ROOT, "package");
const EXT = "net.agentdoc.package";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const IMPORTS = [/\bfrom\s*["'](\.{1,2}\/[^"']+)["']/g, /\bimport\s*["'](\.{1,2}\/[^"']+)["']/g, /\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g];
const write = (rel, text) => { mkdirSync(dirname(join(OUT, rel)), { recursive: true }); writeFileSync(join(OUT, rel), text); };

// The view's digest in the descriptor, from the file the package carries.
const descPath = join(SRC, "agent-descriptor.json");
const raw = readFileSync(descPath, "utf8");
const descriptor = JSON.parse(raw);
for (const v of descriptor.views ?? []) v.digest = `sha256:${sha(readFileSync(join(SRC, v.file)))}`;
const text = `${JSON.stringify(descriptor, null, 2)}\n`;
if (text !== raw) writeFileSync(descPath, text);

const plugin = json(join(SRC, "plugin.json"));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const f of ["agent-descriptor.json", "agent-runtime-requirements.json"]) cpSync(join(SRC, f), join(OUT, f));
cpSync(join(SRC, "views"), join(OUT, "views"), { recursive: true });
const ext = plugin.extensions[EXT];
ext.descriptor = { path: "agent-descriptor.json", sha256: sha(readFileSync(join(SRC, "agent-descriptor.json"))) };
ext.runtime_requirements = { path: "agent-runtime-requirements.json", sha256: sha(readFileSync(join(SRC, "agent-runtime-requirements.json"))) };
ext.built = true;
ext.draft = true;
write("plugin.json", `${JSON.stringify(plugin, null, 2)}\n`);

write(`${EXT}/NOT.md`, `# Where this agent stops\n\n${descriptor.refusals.trim()}\n`);
write(`${EXT}/RECORDS.md`, `# The records this agent must leave\n\nThis is the contract. The agent leaves the following behind, on\nevery run.\n\n${descriptor.records.map((r) => `- ${r.name}`).join("\n")}\n\nAn agent that leaves less than this does not do this job,\nwhatever else it does well.\n`);
write(`${EXT}/SYSTEMS.md`, `# The systems this agent needs\n\nNamed by what the work needs rather than by product. The access level\nis the most this work needs; a deployment that grants more is granting\nmore than the job requires.\n\n| System | Kind | Access | What the access is for |\n|---|---|---|---|\n${descriptor.systems.map((s) => `| ${s.name} | ${s.kind ?? (s.name === "text-reasoning" ? "model" : "service")} | ${s.access} | ${s.needs} |`).join("\n")}\n\nWhoever deploys this agent binds these systems to their own,\nand places any named credential. Nothing here names a product.\n\nOne more door is not bound, because the platform gives it to every job it\nruns: AgentMesh's screening (POST /v1/screen-text at MESH_API_BASE),\nreached with the job's own credential (MESH_JOB_JWT, MESH_JOB_NKEY_SEED).\nEvery line the model would read is sent there first, and without it the\nreport holds no judgment.\n`);

for (const [slug, files] of Object.entries(ext.build.skills)) {
  cpSync(join(SRC, "skills", slug, "SKILL.md"), join(OUT, "skills", slug, "SKILL.md"));
  // The scripts plugin.json names, and every script they import, however deep.
  const queue = [...files.scripts];
  const seen = new Set();
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    cpSync(join(SRC, rel), join(OUT, "skills", slug, rel));
    for (const rx of IMPORTS) for (const m of readFileSync(join(SRC, rel), "utf8").matchAll(rx)) queue.push(posix.join(posix.dirname(rel), m[1]));
  }
  cpSync(join(SRC, "assets"), join(OUT, "skills", slug, "assets"), { recursive: true });
}
console.log(`package/ written for ${plugin.name} ${plugin.version}`);
