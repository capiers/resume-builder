import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * The MCP server ships with the app, so `mcp/server.mjs` is committed rather than built on
 * the user's machine. That creates one risk worth guarding: a committed generated file that
 * drifts behind its source.
 *
 * These tests fail if the bundle is missing, gitignored, stale (a tool/resource/prompt exists
 * in `src/mcp/server.ts` but not in the bundle), or not self-contained. Regenerate with
 * `npm run build:mcp`.
 */

const root = process.cwd();
const bundlePath = path.join(root, "mcp", "server.mjs");
const sourcePath = path.join(root, "src", "mcp", "server.ts");

const run = promisify(execFile);

async function namesFromSource(pattern: RegExp): Promise<string[]> {
  const source = await fs.readFile(sourcePath, "utf8");
  return [...source.matchAll(pattern)].map((m) => m[1]!).sort();
}

describe("the committed MCP bundle", () => {
  it("exists and is not gitignored", async () => {
    await expect(fs.stat(bundlePath)).resolves.toBeTruthy();

    // A gitignored bundle would silently not ship, which is the exact regression this guards.
    const { stdout } = await run("git", ["check-ignore", "mcp/server.mjs"]).catch(() => ({ stdout: "" }));
    expect(stdout.trim()).toBe("");
  });

  it("contains every tool declared in the source", async () => {
    const source = await namesFromSource(/registerTool\(\s*\n?\s*"([a-z_]+)"/g);
    expect(source.length).toBeGreaterThan(0);

    const bundle = await fs.readFile(bundlePath, "utf8");
    const missing = source.filter((name) => !bundle.includes(`"${name}"`));
    expect(missing, `bundle is stale; run npm run build:mcp. Missing tools: ${missing.join(", ")}`).toEqual([]);
  });

  it("contains every resource and prompt declared in the source", async () => {
    const bundle = await fs.readFile(bundlePath, "utf8");

    const resources = await namesFromSource(/registerResource\(\s*\n?\s*"[a-z-]+",\s*\n?\s*"([a-z]+:\/\/[^"]+)"/g);
    const prompts = await namesFromSource(/registerPrompt\(\s*\n?\s*"([a-z-]+)"/g);
    expect(resources.length + prompts.length).toBeGreaterThan(0);

    for (const uri of resources) {
      expect(bundle, `bundle is stale; run npm run build:mcp (missing ${uri})`).toContain(uri);
    }
    for (const prompt of prompts) {
      expect(bundle, `bundle is stale; run npm run build:mcp (missing ${prompt})`).toContain(prompt);
    }
  });

  it("is self-contained, so it runs without node_modules", async () => {
    // Copy it somewhere with no node_modules and speak raw JSON-RPC to it. This is what a
    // host actually does, and it is why the bundle can ship at all.
    const dir = await fs.mkdtemp(path.join(process.env.TEMP ?? "/tmp", "ri-ship-"));
    try {
      await fs.copyFile(bundlePath, path.join(dir, "server.mjs"));
      const init = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      });
      const list = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });

      const child = run(process.execPath, [path.join(dir, "server.mjs")], { cwd: dir });
      child.child.stdin?.end(`${init}\n${list}\n`);
      const { stdout } = await child;

      expect(stdout).toContain('"name":"resume-builder"');
      // Nine tools registered is the contract; the exact number is asserted elsewhere.
      expect([...stdout.matchAll(/"name":"[a-z_]+"/g)].length).toBeGreaterThanOrEqual(9);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
