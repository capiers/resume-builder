import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { ZodError } from "zod";
import {
  DEFAULT_SAVE_PREFERENCES,
  FORMAT_LABEL,
  SavePreferencesSchema,
  defaultSaveDir,
  isOpenableDirectory,
  resolveSaveDir,
  saveResume,
  type SavedFile,
} from "@/lib/store/saves";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";

export const runtime = "nodejs";

const run = promisify(execFile);
/** Keep the history bounded: this is a convenience list, not an archive. */
const MAX_HISTORY = 200;

/**
 * Saving a resume to the user's hard drive.
 *
 * Everything here is local: the file is written by this process to a folder the user chose.
 * Nothing is uploaded, and the saved record holds only a path and a size.
 */
export async function GET(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  const preferences = SavePreferencesSchema.parse(state.savePreferences ?? DEFAULT_SAVE_PREFERENCES);

  return NextResponse.json({
    ok: true,
    preferences,
    directory: resolveSaveDir(preferences),
    /** What an empty folder field falls back to, so the hint can name the real default. */
    defaultDirectory: defaultSaveDir(),
    savedFiles: (state.savedFiles ?? []).slice().reverse(),
    canSave: Boolean(state.resume),
    formats: (["pdf", "docx", "md", "txt"] as const).map((value) => ({ value, label: FORMAT_LABEL[value] })),
  });
}

/** Save the current resume. Body: { preferences?, company? }. */
export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  if (!state.resume) {
    return NextResponse.json({ ok: false, error: "Build a resume before saving it." }, { status: 404 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      preferences?: unknown;
      company?: unknown;
    };
    const preferences = SavePreferencesSchema.parse({
      ...(state.savePreferences ?? DEFAULT_SAVE_PREFERENCES),
      ...(body.preferences && typeof body.preferences === "object" ? body.preferences : {}),
    });

    const company = typeof body.company === "string" ? body.company : (state.job?.company ?? "");
    const result = await saveResume({ resume: state.resume, preferences, company });

    state.savePreferences = preferences;
    state.savedFiles = [...(state.savedFiles ?? []), ...result.files].slice(-MAX_HISTORY);
    await saveWorkspace(workspaceId, state);

    return NextResponse.json({
      ok: true,
      files: result.files,
      directory: result.directory,
      savedFiles: state.savedFiles.slice().reverse(),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: "That save setting is not valid.",
          issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        { status: 422 },
      );
    }
    // A missing folder, a read-only drive or a full disk all land here: report the real
    // reason rather than claiming the file was saved.
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}

/**
 * Reveal a saved file or its folder in the file manager.
 *
 * Only a path this app recorded may be opened, so the endpoint cannot be used to launch an
 * arbitrary path on the machine.
 */
export async function PUT(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  const saved: SavedFile[] = state.savedFiles ?? [];

  try {
    const body = (await request.json()) as { path?: unknown; mode?: unknown };
    const target = typeof body.path === "string" ? body.path : "";
    if (!target) return NextResponse.json({ ok: false, error: "No path given." }, { status: 400 });

    const mode = body.mode === "file" ? "file" : "folder";
    if (mode === "file") {
      const known = saved.find((file) => path.resolve(file.path) === path.resolve(target));
      if (!known) {
        return NextResponse.json({ ok: false, error: "That file was not saved by this app." }, { status: 403 });
      }
      if (process.platform === "win32") {
        await run("explorer.exe", [`/select,${known.path}`]);
      } else if (process.platform === "darwin") {
        await run("open", ["-R", known.path]);
      } else {
        await run("xdg-open", [path.dirname(known.path)]);
      }
      return NextResponse.json({ ok: true, revealed: known.path });
    }

    if (!isOpenableDirectory(target, saved)) {
      return NextResponse.json({ ok: false, error: "That folder was not used by this app." }, { status: 403 });
    }
    const folder = path.resolve(target);
    if (process.platform === "win32") {
      await run("explorer.exe", [folder]);
    } else if (process.platform === "darwin") {
      await run("open", [folder]);
    } else {
      await run("xdg-open", [folder]);
    }
    return NextResponse.json({ ok: true, revealed: folder });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}
