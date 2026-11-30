import { promises as fs } from "node:fs";
import path from "node:path";
import { WorkspaceState } from "../pipeline/state";

/**
 * Local-first persistence: a single JSON workspace under the OS data dir.
 * Nothing leaves the machine unless the user explicitly enables external research.
 */
export function dataDir(): string {
  const override = process.env.RESUME_INTEL_DATA_DIR;
  if (override) return override;
  const base =
    process.env.APPDATA ??
    (process.env.XDG_DATA_HOME || path.join(process.env.HOME ?? process.cwd(), ".local", "share"));
  return path.join(base, "ResumeIntelligence");
}

export function workspacePath(workspaceId: string): string {
  const safe = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) throw new Error("Invalid workspace id.");
  return path.join(dataDir(), `${safe}.json`);
}

export async function loadWorkspace(workspaceId: string): Promise<WorkspaceState> {
  try {
    const raw = await fs.readFile(workspacePath(workspaceId), "utf8");
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    return { ...parsed, runs: parsed.runs ?? [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { runs: [] };
    throw error;
  }
}

export async function saveWorkspace(workspaceId: string, state: WorkspaceState): Promise<void> {
  const file = workspacePath(workspaceId);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
  await fs.rename(tmp, file);
}

export async function deleteWorkspace(workspaceId: string): Promise<void> {
  await fs.rm(workspacePath(workspaceId), { force: true });
}

/** Redact contact details before any cloud/model call, when the user opts in. */
export function redactContact(state: WorkspaceState): WorkspaceState {
  const next = structuredClone(state);
  if (next.profile) {
    next.profile.identity = {
      ...next.profile.identity,
      name: next.profile.identity.name ? "[CANDIDATE]" : "",
      email: next.profile.identity.email ? "[REDACTED EMAIL]" : "",
      phone: next.profile.identity.phone ? "[REDACTED PHONE]" : "",
      location: "",
      links: [],
    };
  }
  return next;
}
