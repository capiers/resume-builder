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

/**
 * The profile a request is for.
 *
 * There is no implicit default profile: every request names the profile it acts on, and a
 * request without one is refused rather than quietly writing into a shared workspace. That is
 * what makes "which profile" an explicit choice in the app instead of something inferred from
 * a missing header — and it means a stray request can never land in someone else's data.
 */
export function requireWorkspaceId(request: Request): string | null {
  const header = request.headers.get("x-workspace-id")?.trim() ?? "";
  if (!header) return null;
  // The id becomes a filename, so refuse anything that would not survive that safely.
  const safe = header.replace(/[^a-zA-Z0-9_-]/g, "");
  return safe && safe === header ? safe : null;
}

/** The message every route returns when the profile was not specified. */
export const NO_PROFILE = {
  ok: false,
  error: "No profile was specified.",
  hint: "Create or open a profile first — the app sends one with every request.",
} as const;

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
  // A unique name per write: two saves in the same process (creating a profile and then
  // importing into it) must not share a temp file and lose one of the two writes.
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
  try {
    // On Windows a rename over a file another request is reading can fail with EPERM or
    // EBUSY. The work is already on disk, so retrying briefly succeeds rather than surfacing
    // a write error the user cannot act on.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? "";
        if (attempt >= 8 || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
      }
    }
  } finally {
    // Nothing to clean up after a successful rename; this only removes what a failure left.
    await fs.rm(tmp, { force: true }).catch(() => null);
  }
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
