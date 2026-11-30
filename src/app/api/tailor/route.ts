import { NextResponse } from "next/server";
import { z } from "zod";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { layoutLint, renderMarkdown } from "@/lib/workers/renderer";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { loadWorkspace, saveWorkspace } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";

const OptionsSchema = z.object({
  targetLength: z.enum(["one_page", "two_page", "full_cv"]).default("one_page"),
  layout: z.enum(["chronological", "skills_highlighted"]).default("chronological"),
});

export async function POST(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  const state = await loadWorkspace(workspaceId);
  if (!state.profile) {
    return NextResponse.json({ ok: false, error: "No profile yet. Import a resume first." }, { status: 404 });
  }
  if (!state.job) {
    return NextResponse.json({ ok: false, error: "Analyze a target job before tailoring." }, { status: 400 });
  }

  const raw = (await request.json().catch(() => ({}))) as unknown;
  const options = OptionsSchema.parse(raw ?? {});
  const recorder = new PipelineRecorder();

  const result = recorder.record("resume_tailor", "selected and reordered bullets with provenance", () =>
    tailorResume({ profile: state.profile!, job: state.job!, critique: state.critique, options }),
  );
  const lint = recorder.record("format_renderer", "rendered markdown preview and linted layout", () =>
    layoutLint(renderMarkdown(result.resume), result.resume.targetLength),
  );
  // This is a grounding re-check of the generated artifact, not a re-scoring of the
  // profile: it verifies that every emitted line traces to provenance and that the
  // target resume still passes ATS structure checks.
  const check = recorder.record("resume_critic", "verified grounding and ATS structure of the generated artifact", () =>
    verifyArtifact(result.resume, result.provenanceMap),
  );

  state.resume = result.resume;
  state.provenanceMap = result.provenanceMap;
  state.dropped = result.dropped;
  state.runs = [...state.runs.slice(-19), recorder.toRun()];
  await saveWorkspace(workspaceId, state);

  return NextResponse.json({
    ok: true,
    resume: result.resume,
    provenanceMap: result.provenanceMap,
    dropped: result.dropped,
    lint,
    verification: check,
    markdown: renderMarkdown(result.resume),
    run: recorder.toRun(),
  });
}
