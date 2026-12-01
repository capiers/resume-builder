import { NextResponse } from "next/server";
import { critiqueResume } from "@/lib/workers/resume-critic";
import { critiqueResumeWithModel } from "@/lib/workers/ai-critic";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";
import { aiErrorResponse } from "@/lib/api/ai-errors";
import { modelFor } from "@/lib/ai/models";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  if (!state.profile) {
    return NextResponse.json({ ok: false, error: "No profile yet. Import a resume first." }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as { useDeterministic?: boolean };
  const recorder = new PipelineRecorder();

  // Deterministic mode is an explicit opt-in, never a silent fallback.
  if (body.useDeterministic) {
    const report = recorder.record("resume_critic", "scored with the built-in rubric (no model)", () =>
      critiqueResume({ profile: state.profile!, job: state.job }),
    );
    state.critique = report;
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);
    return NextResponse.json({ ok: true, critique: report, run: recorder.toRun() });
  }

  try {
    const model = modelFor("resume_critic");
    const report = await recorder.recordModel("resume_critic", `reviewed by ${model.model}`, async () => {
      const result = await critiqueResumeWithModel({ profile: state.profile!, job: state.job });
      return { data: result.report, telemetry: result.telemetry };
    });
    state.critique = report;
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);
    const rejected = (report as { rejectedRewrites?: string[] }).rejectedRewrites ?? [];
    return NextResponse.json({
      ok: true,
      critique: report,
      rejectedRewrites: rejected,
      run: recorder.toRun(),
    });
  } catch (error) {
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);
    return aiErrorResponse(error);
  }
}
