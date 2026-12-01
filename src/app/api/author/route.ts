import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { authorProfile, ManualProfileInputSchema } from "@/lib/workers/profile-author";
import { nextQuestionBatch } from "@/lib/workers/profile-builder";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";

/**
 * Build a master profile from typed input instead of a resume file. Used by the
 * from-scratch path, where the candidate has no document to upload.
 */
export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  try {
    const body = (await request.json()) as { manual?: unknown };
    const manual = ManualProfileInputSchema.parse(body.manual ?? {});
    const previous = await loadWorkspace(workspaceId);

    const recorder = new PipelineRecorder();
    const profile = recorder.record("profile_builder", "authored a profile from typed answers", () =>
      authorProfile({ manual, existing: previous.profile }),
    );

    const state = {
      ...previous,
      profile,
      // Authored input invalidates anything derived from the old profile.
      critique: undefined,
      resume: undefined,
      provenanceMap: undefined,
      // Without this the profile would still point at a resume no longer on screen.
      activeResumeId: undefined,
      dropped: undefined,
    };
    state.runs = [...previous.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    return NextResponse.json({
      ok: true,
      profile,
      questions: nextQuestionBatch(profile),
      run: recorder.toRun(),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: "Some details need fixing.",
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 422 },
      );
    }
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 400 });
  }
}
