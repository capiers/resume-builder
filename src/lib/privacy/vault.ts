import { promises as fs } from "node:fs";
import path from "node:path";
import { ContactInfoSchema, EMPTY_CONTACTS, type ContactInfo } from "./contacts";
import { dataDir } from "../store/workspace";

/**
 * The contact vault lives in one file per app install, next to the rest of the app data.
 * Keeping it separate from the workspace means a rescanned resume or a new application
 * does not lose your address, and there is exactly one place to correct a phone number.
 *
 * The file is plain JSON so it can be edited by hand, by the settings form, or by
 * `scripts/contacts.ps1`. It never contains anything secret, so it is safe to copy between
 * machines if you want the same contact details there.
 */

export function contactsPath(): string {
  return process.env.RESUME_INTEL_CONTACTS_PATH?.trim() || path.join(dataDir(), "contacts.json");
}

let cache: { mtimeMs: number; size: number; value: ContactInfo } | null = null;

export async function loadContacts(): Promise<ContactInfo> {
  const file = contactsPath();
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return { ...EMPTY_CONTACTS };
  }
  if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.value;

  try {
    const parsed = ContactInfoSchema.parse(JSON.parse(await fs.readFile(file, "utf8")));
    cache = { mtimeMs: stat.mtimeMs, size: stat.size, value: parsed };
    return parsed;
  } catch {
    // A corrupt or half-written file must not break every model call; it simply means no
    // vault extrapolation, and pattern redaction still runs.
    return { ...EMPTY_CONTACTS };
  }
}

export async function saveContacts(input: Partial<ContactInfo>): Promise<ContactInfo> {
  const merged = ContactInfoSchema.parse({
    ...(await loadContacts()),
    ...input,
    updatedAt: new Date().toISOString(),
  });
  const file = contactsPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  // 0600: this is personal data even if it holds no secret.
  await fs.writeFile(tmp, JSON.stringify(merged, null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
  cache = null;
  return merged;
}

/**
 * Merge vault details into a profile's identity. The vault wins where it has a value,
 * because it is the record the user maintains deliberately rather than whatever a
 * previous import happened to produce.
 */
export function applyContactsToProfile<T extends { identity?: Record<string, unknown> }>(
  profile: T,
  contacts: ContactInfo,
): T {
  const clone = structuredClone(profile);
  const identity = {
    ...(clone.identity ?? {}),
    name: contacts.fullName || ((clone.identity?.name as string) ?? ""),
    email: contacts.email || ((clone.identity?.email as string) ?? ""),
    phone: contacts.phone || contacts.mobile || ((clone.identity?.phone as string) ?? ""),
    location: contacts.city || contacts.region || ((clone.identity?.location as string) ?? ""),
    links: contacts.links.length ? contacts.links : (((clone.identity?.links as string[]) ?? []) as string[]),
  };
  clone.identity = identity;
  return clone;
}

/** Test seam. */
export function clearContactsCache(): void {
  cache = null;
}
