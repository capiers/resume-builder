import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { clearKeyCache } from "@/lib/ai/keys";
import { clearContactsCache } from "@/lib/privacy/vault";

/**
 * Give a suite a throwaway provider key file so it never touches the developer's real
 * credentials. The key is fake; every suite that uses it mocks `fetch`, so it is never
 * sent anywhere.
 */
export async function useFakeProviderKey(): Promise<{ dir: string; keysPath: string; cleanup: () => Promise<void> }> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "ri-test-keys-"));
  const keysPath = path.join(dir, "provider-keys.json");
  await fs.writeFile(keysPath, JSON.stringify({ openrouter: "sk-or-v1-test-only-not-a-real-key" }), "utf8");
  const previous = process.env.PROVIDER_KEYS_PATH;
  process.env.PROVIDER_KEYS_PATH = keysPath;
  clearKeyCache();
  return {
    dir,
    keysPath,
    cleanup: async () => {
      if (previous === undefined) delete process.env.PROVIDER_KEYS_PATH;
      else process.env.PROVIDER_KEYS_PATH = previous;
      clearKeyCache();
      clearContactsCache();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

/** Point the contact vault at a temp file, optionally pre-populated. */
export async function useTempContacts(contents?: Record<string, unknown>): Promise<{
  dir: string;
  contactsPath: string;
  cleanup: () => Promise<void>;
}> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "ri-test-contacts-"));
  const contactsPath = path.join(dir, "contacts.json");
  if (contents) await fs.writeFile(contactsPath, JSON.stringify(contents), "utf8");
  const previous = process.env.RESUME_INTEL_CONTACTS_PATH;
  process.env.RESUME_INTEL_CONTACTS_PATH = contactsPath;
  clearContactsCache();
  return {
    dir,
    contactsPath,
    cleanup: async () => {
      if (previous === undefined) delete process.env.RESUME_INTEL_CONTACTS_PATH;
      else process.env.RESUME_INTEL_CONTACTS_PATH = previous;
      clearContactsCache();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}
