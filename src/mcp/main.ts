import { createServer } from "./server";

/**
 * The stdio entry point, bundled to mcp/server.mjs.
 *
 * stdout is the JSON-RPC stream. The console methods are redirected to stderr, and
 * `process.stdout.write` is intercepted so a dependency that writes directly cannot corrupt
 * the protocol either. Anything genuinely destined for stdout (the transport itself) uses the
 * captured original.
 */
const realWrite = process.stdout.write.bind(process.stdout);

console.log = (...args: unknown[]) => console.error(...args);
console.info = (...args: unknown[]) => console.error(...args);
console.warn = (...args: unknown[]) => console.error(...args);
console.debug = (...args: unknown[]) => console.error(...args);

// The transport writes through `process.stdout.write`; keep that path open for it only.
let allowProtocolWrites = false;
process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
  if (allowProtocolWrites) {
    return (realWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
  }
  process.stderr.write(chunk as string);
  const cb = rest.find((arg) => typeof arg === "function") as (() => void) | undefined;
  if (cb) cb();
  return true;
}) as typeof process.stdout.write;

const server = createServer();
const transport = await (async () => {
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  return new StdioServerTransport();
})();

// From here on, stdout belongs to the protocol.
allowProtocolWrites = true;

server.connect(transport).catch((error: unknown) => {
  console.error("resume-builder MCP server failed to start:", error);
  process.exit(1);
});
