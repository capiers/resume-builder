// Bundle the MCP server to a single ESM file the desktop app can launch with Node.
//
// A bundle is used rather than shipping the TypeScript sources because the host spawns the
// server with plain `node`, which cannot execute .ts, and because the "@/" alias only
// resolves through the bundler.
//
// This runs from `postinstall` so a fresh clone can launch the server without a separate
// step. It must therefore never fail an install: a missing or broken bundler downgrades to a
// warning, and the server can still be built explicitly with `npm run build:mcp`.

import { mkdirSync } from "node:fs";
import path from "node:path";

let build;
try {
  ({ build } = await import("esbuild"));
} catch {
  console.warn(
    "[build-mcp] esbuild is not available, so mcp/server.mjs was not built. " +
      "Run `npm run build:mcp` once dependencies are installed.",
  );
  process.exit(0);
}

const outDir = path.join(process.cwd(), "mcp");
mkdirSync(outDir, { recursive: true });

try {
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
} catch (error) {
  // A failed bundle must not block `npm install`; surface it and carry on.
  console.warn(`[build-mcp] could not build mcp/server.mjs: ${error?.message ?? error}`);
  console.warn("[build-mcp] Run `npm run build:mcp` to retry.");
  process.exit(0);
}
