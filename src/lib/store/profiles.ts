import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { dataDir } from "./workspace";
import type { WorkspaceState } from "../pipeline/state";
import type { ProvenanceMapEntry, TailoredResume } from "../schemas/tailored";

/**
 * Profiles and the resumes that belong to them.
 *
 * A profile *is* a workspace: the id already threads through every API route, so making a
 * profile a workspace meant multi-profile support landed without rewriting a single existing
 * route. The index below is only a small list of names for the picker; the profile's own data
 * stays in its workspace file.
 *
 * Resumes are kept in a list inside the profile, with `activeResumeId` naming the one the rest
 * of the app shows. `state.resume` is kept in step with it, so pages that predate this feature
 * keep working unchanged.
 */

export const PROFILE_COLORS = ["indigo", "teal", "amber", "rose", "slate"] as const;

export const ProfileSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  color: z.enum(PROFILE_COLORS).default("indigo"),
});
export type ProfileSummary = z.infer<typeof ProfileSummarySchema>;

export const StoredResumeSchema = z.object({
  id: z.string(),
  /** What the user calls it, e.g. "Northwind — Platform". Editable. */
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Captured at build time so the list is readable without opening anything. */
  jobTitle: z.string().default(""),
  company: z.string().default(""),
  style: z.string().default("classic"),
  resume: z.unknown(),
  provenanceMap: z.array(z.unknown()).default([]),
});
export type StoredResume = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  jobTitle: string;
  company: string;
  style: string;
  resume: TailoredResume;
  provenanceMap: ProvenanceMapEntry[];
};

/** Stable ids without relying on crypto.randomUUID being present on every runtime. */
export function newId(prefix: string): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${stamp}${rand}`;
}

/** The workspace that existed before profiles did. */
const LEGACY_WORKSPACE = "default";

/**
 * Adopt the pre-profiles workspace into the index.
 *
 * Before this feature every user's work was in a single `default` workspace with no name. If
 * that file exists and the index does not mention it, the picker would show nothing and the
 * user's history would look gone. It is registered once, under their own name where one is
 * stored, so it appears as an ordinary profile.
 */
export async function adoptLegacyWorkspace(): Promise<ProfileSummary | null> {
  const profiles = await listProfiles();
  if (profiles.some((p) => p.id === LEGACY_WORKSPACE)) return null;

  // Nothing to adopt when the legacy file was never created.
  try {
    await fs.stat(path.join(dataDir(), `${LEGACY_WORKSPACE}.json`));
  } catch {
    return null;
  }

  let name = "My profile";
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dataDir(), `${LEGACY_WORKSPACE}.json`), "utf8")) as {
      profile?: { identity?: { name?: string } };
    };
    const candidate = raw.profile?.identity?.name?.trim();
    if (candidate) name = candidate;
  } catch {
    // A readable name is a nicety; a corrupt file still gets registered so it is visible.
  }

  return upsertProfile({ id: LEGACY_WORKSPACE, name, color: "indigo" });
}

function indexFile(): string {
  return path.join(dataDir(), "profiles.json");
}

/** Profiles on this machine, newest activity first. */
export async function listProfiles(): Promise<ProfileSummary[]> {
  try {
    const raw = await fs.readFile(indexFile(), "utf8");
    const parsed = JSON.parse(raw) as { profiles?: unknown };
    const list = z.array(ProfileSummarySchema).safeParse(parsed.profiles);
    if (!list.success) return [];
    return [...list.data].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    // A corrupt index must not make the app unusable: report an empty list so the picker
    // still opens and the user can carry on. Their workspace files are untouched either way.
    return [];
  }
}

async function writeIndex(profiles: ProfileSummary[]): Promise<void> {
  const file = indexFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ profiles }, null, 2), "utf8");
  await fs.rename(tmp, file);
}

/** Record a profile in the index, adding it if new. */
export async function upsertProfile(summary: Omit<ProfileSummary, "createdAt" | "updatedAt"> & {
  createdAt?: string;
  updatedAt?: string;
}): Promise<ProfileSummary> {
  const now = new Date().toISOString();
  const profiles = await listProfiles();
  const existing = profiles.find((p) => p.id === summary.id);
  const entry: ProfileSummary = ProfileSummarySchema.parse({
    id: summary.id,
    name: summary.name.trim() || "Untitled profile",
    color: summary.color,
    createdAt: summary.createdAt ?? existing?.createdAt ?? now,
    updatedAt: summary.updatedAt ?? now,
  });
  const next = existing ? profiles.map((p) => (p.id === entry.id ? entry : p)) : [...profiles, entry];
  await writeIndex(next);
  return entry;
}

export async function renameProfile(id: string, name: string): Promise<ProfileSummary | null> {
  const profiles = await listProfiles();
  const existing = profiles.find((p) => p.id === id);
  if (!existing) return null;
  return upsertProfile({ ...existing, name });
}

/**
 * Remove a profile from the index. The caller deletes the workspace file separately, so a
 * failure between the two leaves an orphan file rather than a dangling index entry that the
 * picker would offer and then fail to open.
 */
export async function removeProfileFromIndex(id: string): Promise<void> {
  const profiles = await listProfiles();
  await writeIndex(profiles.filter((p) => p.id !== id));
}

/* -------------------------------------------------------- resumes in a profile */

/** The resumes stored in this profile, newest first. Empty for an older profile. */
export function listResumes(state: WorkspaceState): StoredResume[] {
  const list = (state.resumes ?? []) as StoredResume[];
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function activeResume(state: WorkspaceState): StoredResume | null {
  const list = state.resumes ?? [];
  if (state.activeResumeId) {
    const found = list.find((r) => r.id === state.activeResumeId);
    if (found) return found;
  }
  // Fall back to the mirror field so a profile written before this feature still shows a resume.
  if (state.resume) {
    const mirrored = list.find((r) => r.resume?.id === state.resume!.id);
    return mirrored ?? null;
  }
  return null;
}

/**
 * Keep `state.resume` / `state.provenanceMap` pointing at the chosen resume.
 *
 * Every pre-existing route reads those two fields, so this mirror is what lets the rest of the
 * app stay untouched. Clearing the choice clears them too, so nothing stale lingers.
 */
export function syncActiveMirror(state: WorkspaceState): WorkspaceState {
  const chosen = activeResume(state);
  if (chosen) {
    state.resume = chosen.resume;
    state.provenanceMap = chosen.provenanceMap;
  } else {
    state.resume = undefined;
    state.provenanceMap = undefined;
    state.activeResumeId = undefined;
  }
  return state;
}

/** Add a resume and make it active. Returns the new entry. */
export function addResume(
  state: WorkspaceState,
  resume: TailoredResume,
  provenanceMap: ProvenanceMapEntry[],
  meta: { name?: string; jobTitle?: string; company?: string } = {},
): StoredResume {
  const now = new Date().toISOString();
  const entry: StoredResume = {
    id: newId("resume"),
    // A name built from both fields reads better in a list than a bare job title, and it falls
    // back sensibly when either is missing.
    name:
      meta.name?.trim() ||
      [meta.jobTitle?.trim(), meta.company?.trim()].filter(Boolean).join(" — ") ||
      "Untitled resume",
    createdAt: now,
    updatedAt: now,
    jobTitle: meta.jobTitle ?? "",
    company: meta.company ?? "",
    style: resume.style,
    resume,
    provenanceMap,
  };
  state.resumes = [entry, ...(state.resumes ?? [])];
  state.activeResumeId = entry.id;
  syncActiveMirror(state);
  return entry;
}

/** Rename a stored resume. */
export function renameResume(state: WorkspaceState, resumeId: string, name: string): StoredResume | null {
  const list = state.resumes ?? [];
  const found = list.find((r) => r.id === resumeId);
  if (!found) return null;
  found.name = name.trim() || found.name;
  found.updatedAt = new Date().toISOString();
  return found;
}

/** Delete a stored resume. If it was active, the newest remaining one becomes active. */
export function deleteResume(state: WorkspaceState, resumeId: string): boolean {
  const list = state.resumes ?? [];
  const remaining = list.filter((r) => r.id !== resumeId);
  if (remaining.length === list.length) return false;
  state.resumes = remaining;
  if (state.activeResumeId === resumeId) {
    state.activeResumeId = remaining[0]?.id;
  }
  syncActiveMirror(state);
  return true;
}
