import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Tests must never read the developer's real contact vault or key file: a test that
 * depends on personal data is not reproducible. Both point at a path that does not
 * exist unless a suite overrides it explicitly.
 */
const HERMETIC = path.join(__dirname, "tests", ".hermetic", "does-not-exist.json");

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    env: {
      PROVIDER_KEYS_PATH: process.env.PROVIDER_KEYS_PATH ?? HERMETIC,
      RESUME_INTEL_CONTACTS_PATH: process.env.RESUME_INTEL_CONTACTS_PATH ?? HERMETIC,
    },
  },
});
