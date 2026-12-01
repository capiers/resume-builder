import { promises as fs } from "node:fs";

/**
 * Single source of truth for provider credentials.
 *
 * Keys live in one JSON file outside the repo and are read on demand, never copied
 * into .env files, the workspace store, or build output. A short-lived cache keyed on
 * the file's mtime means rotating a key takes effect on the next call without
 * restarting the app or editing configuration.
 *
 * Nothing in this module may appear in a log, an API response, or a provenance
 * record. `redact()` is the only sanctioned way to mention a secret.
 */

export const DEFAULT_KEYS_PATH = "C:\\Users\\Craig\\Documents\\AI APIKeys\\provider-keys.json";

export function keysPath(): string {
  return process.env.PROVIDER_KEYS_PATH?.trim() || DEFAULT_KEYS_PATH;
}

export class KeyFileError extends Error {
  readonly hint: string;

  constructor(message: string, hint: string) {
    super(message);
    this.name = "KeyFileError";
    this.hint = hint;
  }
}

export class MissingKeyError extends Error {
  readonly hint: string;

  constructor(provider: string) {
    super(`No API key for "${provider}" in ${keysPath()}.`);
    this.name = "MissingKeyError";
    this.hint = `Add a "${provider}" entry to that file (for example "OPENROUTER_API_KEY": "sk-or-…"). Changes are picked up immediately; no restart needed.`;
  }
}

/** Provider name → accepted key spellings, normalised to lower_snake_case. */
const PROVIDER_ALIASES: Record<string, string[]> = {
  openrouter: ["openrouter", "openrouter_api_key", "openrouter_key", "openrouter_apikey"],
  openai: ["openai", "openai_api_key", "openai_key"],
  anthropic: ["anthropic", "anthropic_api_key", "anthropic_key"],
  deepseek: ["deepseek", "deepseek_api_key"],
  google: ["google", "google_api_key", "gemini", "gemini_api_key"],
  replicate: ["replicate", "replicate_api_token", "replicate_token"],
};

/** Child keys that hold the secret when a provider maps to an object. */
const SECRET_CHILD_KEYS = new Set(["key", "apikey", "api_key", "token", "secret", "value", "auth"]);

function normaliseKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s.-]+/g, "_").replace(/_+/g, "_");
}

/**
 * Walk the parsed JSON collecting strings that belong to `provider`. Handles a flat
 * `{"OPENROUTER_API_KEY": "…"}`, a nested `{"providers": {"openrouter": "…"}}`, and a
 * provider object such as `{"openrouter": {"apiKey": "…"}}`.
 */
export function collectProviderKeys(node: unknown, provider: string, out: string[], depth = 0, inScope = false): void {
  if (depth > 8) return;
  const aliases = PROVIDER_ALIASES[provider] ?? [provider];

  if (typeof node === "string") {
    if (inScope && node.trim().length > 8) out.push(node.trim());
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectProviderKeys(child, provider, out, depth + 1, inScope);
    return;
  }
  if (typeof node !== "object" || node === null) return;

  for (const [rawKey, value] of Object.entries(node as Record<string, unknown>)) {
    const key = normaliseKey(rawKey);
    const keyIsProvider = aliases.includes(key);
    const keyIsSecretWithinScope = inScope && SECRET_CHILD_KEYS.has(key);

    if (typeof value === "string") {
      if ((keyIsProvider || keyIsSecretWithinScope) && value.trim().length > 8) out.push(value.trim());
      continue;
    }
    collectProviderKeys(value, provider, out, depth + 1, inScope || keyIsProvider);
  }
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  values: Map<string, string>;
}

let cache: CacheEntry | null = null;

async function loadKeyMap(): Promise<Map<string, string>> {
  const file = keysPath();
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    throw new KeyFileError(
      `No provider key file found at ${file}.`,
      "Create that file with your API keys, or set PROVIDER_KEYS_PATH to its location.",
    );
  }

  const fromEnv = envOverrides();
  if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
    return new Map([...cache.values, ...fromEnv]);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    throw new KeyFileError(
      `Could not parse ${file}: ${(error as Error).message}`,
      "Check that the file is valid JSON with no trailing commas or comments.",
    );
  }

  const values = new Map<string, string>();
  for (const provider of Object.keys(PROVIDER_ALIASES)) {
    const found: string[] = [];
    collectProviderKeys(parsed, provider, found);
    if (found.length > 0) values.set(provider, found[0]!);
  }

  cache = { mtimeMs: stat.mtimeMs, size: stat.size, values };
  return new Map([...values, ...fromEnv]);
}

/** Environment overrides win, which is what CI and tests need. */
function envOverrides(): Map<string, string> {
  const overrides = new Map<string, string>();
  for (const provider of Object.keys(PROVIDER_ALIASES)) {
    const upper = `${provider.toUpperCase()}_API_KEY`;
    const value = process.env[upper] ?? process.env[`${provider.toUpperCase()}_KEY`];
    if (value && value.trim().length > 8) overrides.set(provider, value.trim());
  }
  return overrides;
}

/** Resolve a provider key, or throw with an actionable message. */
export async function resolveKey(provider: string): Promise<string> {
  const values = await loadKeyMap();
  const key = values.get(provider);
  if (!key) throw new MissingKeyError(provider);
  return key;
}

/** Which providers currently have a usable key. Never returns secrets. */
export async function availableProviders(): Promise<string[]> {
  try {
    return [...(await loadKeyMap()).keys()].sort();
  } catch {
    return [];
  }
}

export async function hasKey(provider: string): Promise<boolean> {
  try {
    await resolveKey(provider);
    return true;
  } catch {
    return false;
  }
}

/**
 * Strip anything credential-shaped before a string is logged or returned to a client.
 * Applied defensively to upstream error bodies, which can echo request headers back.
 */
export function redact(input: string): string {
  return input
    .replace(/sk-or-v1-[A-Za-z0-9._-]+/g, "sk-or-***")
    .replace(/sk-or-[A-Za-z0-9._-]+/g, "sk-or-***")
    .replace(/sk-[A-Za-z0-9._-]{12,}/g, "sk-***")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1***")
    .replace(/("?(?:api_?key|apiKey|token|authorization|secret)"?\s*[:=]\s*"?)[^",}\s]+/gi, "$1***")
    .replace(/(key=)[A-Za-z0-9._-]+/gi, "$1***");
}

export function maskKey(key: string): string {
  if (key.length <= 10) return "***";
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

/** Test seam: drop the cache so the next read hits disk. */
export function clearKeyCache(): void {
  cache = null;
}
