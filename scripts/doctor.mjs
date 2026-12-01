// Setup check for the desktop shortcuts ("Health Check").
//
// Everything here is read-only. It answers the questions that actually stop the app starting:
// is Node new enough, are dependencies installed, does the MCP bundle ship, is a provider key
// configured, is the data folder writable, and is the port free.
//
// It never prints a key. It reports how many providers were found and where the key file lives,
// which is enough to diagnose a problem without exposing a secret to a screenshot or a log.

import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import net from "node:net";

const REQUIRED_NODE_MAJOR = 20;
const PORT = Number(process.env.PORT ?? 4312);

const results = [];
function check(label, ok, detail = "", fatal = true) {
  results.push({ label, ok, detail, fatal });
}

function ok(label, detail = "") {
  check(label, true, detail);
}
function bad(label, detail = "") {
  check(label, false, detail);
}

/* ---------------------------------------------------------------- runtime */

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor >= REQUIRED_NODE_MAJOR) {
  ok("Node.js", `v${process.versions.node}`);
} else {
  bad("Node.js", `v${process.versions.node} — this app needs v${REQUIRED_NODE_MAJOR} or newer.`);
}

/* ----------------------------------------------------------- dependencies */

const missing = ["next", "react", "zod", "docx", "pdf-lib", "unpdf", "mammoth"].filter(
  (pkg) => !existsSync(path.join(process.cwd(), "node_modules", pkg, "package.json")),
);
if (missing.length === 0) {
  ok("Dependencies", "installed");
} else {
  bad(
    "Dependencies",
    `missing ${missing.join(", ")} — run "9 Install Dependencies", or npm ci in ${process.cwd()}.`,
  );
}

/* ------------------------------------------------------------ MCP bundle */

const bundle = path.join(process.cwd(), "mcp", "server.mjs");
if (existsSync(bundle)) {
  const size = (await fs.stat(bundle)).size;
  ok("MCP server bundle", `present (${Math.round(size / 1024 / 1024)} MB)`);
} else {
  bad("MCP server bundle", 'missing — run npm run build:mcp, or reinstall with "9 Install Dependencies".');
}

/* --------------------------------------------------------- provider keys */

// Mirrors src/lib/ai/keys.ts: an explicit override wins, then the documented default location.
const keyPath =
  process.env.PROVIDER_KEYS_PATH?.trim() ||
  path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", "Documents", "AI APIKeys", "provider-keys.json");

if (!existsSync(keyPath)) {
  // Not fatal: the app runs, it just cannot call a model.
  check("Provider keys", false, `no key file at ${keyPath} — the app runs, but AI steps need one.`, false);
} else {
  try {
    const raw = JSON.parse(await fs.readFile(keyPath, "utf8"));
    // Count providers only. The values are never read, printed or logged.
    const providers = Object.keys(raw).filter((k) => typeof raw[k] === "string" || typeof raw[k] === "object");
    if (providers.length > 0) ok("Provider keys", `${providers.length} provider(s) in ${keyPath}`);
    else check("Provider keys", false, `the key file at ${keyPath} has no providers.`, false);
  } catch {
    check("Provider keys", false, `the key file at ${keyPath} is not valid JSON.`, false);
  }
}

/* ------------------------------------------------------------- data folder */

const dataDir =
  process.env.RESUME_INTEL_DATA_DIR?.trim() ||
  path.join(process.env.APPDATA ?? process.env.HOME ?? "", "ResumeIntelligence");
try {
  await fs.mkdir(dataDir, { recursive: true });
  const probe = path.join(dataDir, `.write-test-${process.pid}`);
  await fs.writeFile(probe, "ok", "utf8");
  await fs.rm(probe, { force: true });
  ok("Data folder", `writable — ${dataDir}`);
} catch (error) {
  bad("Data folder", `cannot write to ${dataDir}: ${error.message}`);
}

/* -------------------------------------------------------------------- port */

const free = await new Promise((resolve) => {
  const server = net.createServer();
  server.once("error", () => resolve(false));
  server.once("listening", () => server.close(() => resolve(true)));
  server.listen(PORT, "127.0.0.1");
});

if (free) {
  ok("Port", `${PORT} is free`);
} else {
  // Not fatal: something might already be this app, which is fine.
  let identified = false;
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(2000) });
    const health = await res.json();
    identified = health.app === "resume-builder";
  } catch {
    identified = false;
  }
  if (identified) {
    check("Port", false, `${PORT} is in use by Resume Builder itself — it may already be running.`, false);
  } else {
    check(
      "Port",
      false,
      `${PORT} is in use by something else. Close it, or set PORT in a .env file to a free port.`,
      false,
    );
  }
}

/* ---------------------------------------------------------------- report */

console.log("");
console.log("Resume Builder — setup check");
console.log("=".repeat(40));
for (const r of results) {
  console.log(`${r.ok ? "[ok]  " : "[!!]  "}${r.label}${r.detail ? `: ${r.detail}` : ""}`);
}
console.log("");

const fatal = results.filter((r) => !r.ok && r.fatal);
const warnings = results.filter((r) => !r.ok && !r.fatal);

if (fatal.length > 0) {
  console.log(`${fatal.length} problem(s) must be fixed before the app will start.`);
  process.exit(1);
}
if (warnings.length > 0) {
  console.log(`Ready to run, with ${warnings.length} warning(s) above.`);
  process.exit(0);
}
console.log("Everything looks good. Use \"1 Launch Resume Builder\" to start it.");
process.exit(0);
