import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ResumeEditSchema, applyResumeEdits } from "@/lib/workers/resume-editor";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { layoutLint, renderMarkdown } from "@/lib/workers/renderer";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";

/**
 * Save a user's manual edits to a finished resume.
 *
 * Editing is a local operation: no model is called, and an edited line is recorded as the
 * user's own statement, so grounding passes honestly rather than being bypassed.
 */
export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  if (!state.resume) {
    return NextResponse.json({ ok: false, error: "No tailored resume to edit yet." }, { status: 404 });
  }

  try {
    const body = (await request.json()) as { edit?: unknown };
    const edit = ResumeEditSchema.parse(body.edit ?? {});
    const recorder = new PipelineRecorder();

    const result = recorder.record("grounding_verifier", "applied your edits and re-checked the document", () =>
      applyResumeEdits({
        resume: state.resume!,
        provenanceMap: state.provenanceMap ?? [],
        edit,
      }),
    );

    // Re-verify after editing: an edited line cites itself, so a number the user typed
    // cannot fail the check, but structure and empty-section problems still surface.
    const verification = recorder.record("grounding_verifier", "re-verified the edited document", () =>
      verifyArtifact(result.resume, result.provenanceMap),
    );
    const lint = recorder.record("format_renderer", "re-rendered markdown and linted layout", () =>
      layoutLint(renderMarkdown(result.resume), result.resume.targetLength),
    );

    state.resume = result.resume;
    state.provenanceMap = result.provenanceMap;
    // Write the edit back into the stored copy as well, or switching resumes and returning
    // would silently show the pre-edit version.
    const storedActive = (state.resumes ?? []).find((r) => r.id === state.activeResumeId);
    if (storedActive) {
      storedActive.resume = result.resume;
      storedActive.provenanceMap = result.provenanceMap;
      storedActive.updatedAt = new Date().toISOString();
    }
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    return NextResponse.json({
      ok: true,
      resume: result.resume,
      provenanceMap: result.provenanceMap,
      changed: result.changed,
      removed: result.removed,
      editedCount: result.editedCount,
      verification,
      lint,
      markdown: renderMarkdown(result.resume),
      run: recorder.toRun(),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: "That edit could not be saved.",
          issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        { status: 422 },
      );
    }
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 400 });
  }
}
