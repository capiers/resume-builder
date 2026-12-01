// Bundle the MCP server to a single ESM file the desktop app can launch with Node.
//
// A bundle is used rather than shipping the TypeScript sources because the host spawns the
// server with plain `node`, which cannot execute .ts, and because the "@/" alias only
// resolves through the bundler.
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import path from "node:path";

const outDir = path.join(process.cwd(), "mcp");
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(process.cwd(), "src", "mcp", "main.ts")],
  outfile: path.join(outDir, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  // Node built-ins stay external; everything else is inlined so the file is self-contained.
  packages: "bundle",
  external: ["node:*"],
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
});

console.log("mcp/server.mjs written");
