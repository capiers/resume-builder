import { NextResponse } from "next/server";
import { critiqueResume } from "@/lib/workers/resume-critic";
import { loadWorkspace, saveWorkspace } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  const state = await loadWorkspace(workspaceId);
  if (!state.profile) {
    return NextResponse.json({ ok: false, error: "No profile yet. Import a resume first." }, { status: 404 });
  }
  const recorder = new PipelineRecorder();
  const report = recorder.record("resume_critic", "scored rubric and generated grounded rewrites", () =>
    critiqueResume({ profile: state.profile!, job: state.job }),
  );
  state.critique = report;
  state.runs = [...state.runs.slice(-19), recorder.toRun()];
  await saveWorkspace(workspaceId, state);
  return NextResponse.json({ ok: true, critique: report, run: recorder.toRun() });
}
