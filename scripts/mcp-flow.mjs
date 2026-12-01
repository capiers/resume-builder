// A full workflow over the real MCP protocol, in a fresh workspace:
// import → analyze job → tailor → critique → edit → save.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "ri-mcp-flow-"));
const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), "ri-mcp-save-"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(process.cwd(), "mcp", "server.mjs")],
  stderr: "pipe",
  env: { ...process.env, RESUME_INTEL_DATA_DIR: dataDir },
});
const client = new Client({ name: "flow-test", version: "1.0.0" });
await client.connect(transport);

const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
  return JSON.parse(result.content[0].text);
};

console.log("1. import");
const imported = await call("import_resume", {
  text: [
    "Jordan Ellis",
    "jordan@example.com",
    "",
    "PROFESSIONAL SUMMARY",
    "Payments engineer with nine years building ledger systems.",
    "",
    "EXPERIENCE",
    "Staff Software Engineer, Northwind Payments",
    "Mar 2021 - Present",
    "- Led migration cutting p99 from 840ms to 210ms for 40M accounts",
    "- Reduced reconciliation incidents by 63%",
    "",
    "Software Engineer, Acme Commerce",
    "Jun 2017 - Feb 2021",
    "- Rebuilt fraud scoring pipeline processing 2M events daily",
    "",
    "SKILLS",
    "TypeScript, Kafka, PostgreSQL",
  ].join("\n"),
});
console.log(`   -> ${imported.profile.roles} roles, ${imported.profile.bullets} bullets, ${imported.diagnostics.length} diagnostics`);
console.log(`   -> questions: ${imported.questions.map((q) => q.id).join(", ") || "none"}`);

console.log("2. analyze job");
const job = await call("analyze_job", {
  text: [
    "Senior Engineer, Platform",
    "Northwind is hiring a senior platform engineer.",
    "",
    "Requirements:",
    "- 6+ years building distributed systems",
    "- Strong Kafka and PostgreSQL experience",
    "- Led incident reduction work",
  ].join("\n"),
});
console.log(`   -> ${job.title} at ${job.company}; ${job.requirements} requirements (${job.mustHaves} must)`);

console.log("3. tailor");
const tailored = await call("tailor_resume", { targetLength: "one_page", style: "modern" });
console.log(`   -> ok=${tailored.ok} roles=${tailored.counts.roles} bullets=${tailored.counts.bullets} dropped=${tailored.counts.dropped}`);
console.log(`   -> verification: ${tailored.verification.ok} (${tailored.verification.checkedLines} lines)`);
console.log(`   -> gaps: ${tailored.gaps.length}`);

console.log("4. critique");
const critique = await call("critique_resume", {});
console.log(`   -> overall=${critique.overall} grounding=${critique.grounding}, ${critique.findings.length} findings`);

console.log("5. edit");
const edit = await call("edit_resume", { summary: "Senior payments engineer focused on ledger reliability." });
console.log(`   -> changed=${edit.changed} editedLines=${edit.editedLines} verify=${edit.verification.ok}`);
const after = await client.readResource({ uri: "resume://current" });
console.log(`   -> summary updated: ${after.contents[0].text.includes("ledger reliability")}`);

console.log("6. save");
const saved = await call("save_resume", { directory: saveDir, formats: ["pdf", "txt"] });
console.log(`   -> ${saved.files.length} files in ${saved.directory}`);
for (const file of saved.files) {
  const stat = await fs.stat(file.path);
  console.log(`      ${path.basename(file.path)} ${stat.size} bytes`);
}

console.log("7. outline resource");
const outline = JSON.parse((await client.readResource({ uri: "resume://current/outline" })).contents[0].text);
console.log(`   -> sections: ${outline.sections.join(" | ")}`);

await client.close();
await fs.rm(dataDir, { recursive: true, force: true });
await fs.rm(saveDir, { recursive: true, force: true });
console.log("\nFLOW OK");
