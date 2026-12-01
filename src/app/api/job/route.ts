import { NextResponse } from "next/server";
import { fetchJobUrl } from "@/lib/workers/job-fetcher";
import { analyzeJobWithModel } from "@/lib/workers/ai-job-analyzer";
import { buildCoverage } from "@/lib/workers/coverage";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";
import { aiErrorResponse } from "@/lib/api/ai-errors";
import { modelFor } from "@/lib/ai/models";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  try {
    const body = (await request.json()) as { url?: string; text?: string };
    const state = await loadWorkspace(workspaceId);
    const recorder = new PipelineRecorder();
    let text = body.text?.trim() ?? "";
    const sourceUrl = body.url?.trim() || undefined;
    const diagnostics: string[] = [];

    if (!text && sourceUrl) {
      // Fetching stays deterministic: it is I/O, not judgement.
      const fetched = await fetchJobUrl(sourceUrl);
      diagnostics.push(...fetched.diagnostics);
      if (!fetched.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: "Could not read that job page.",
            hint: "Paste the job description text below and analyze it directly.",
            diagnostics,
          },
          { status: 422 },
        );
      }
      text = fetched.text;
    }
    if (!text) {
      return NextResponse.json({ ok: false, error: "Provide a job URL or paste the description." }, { status: 400 });
    }

    const model = modelFor("job_url_analyzer");
    const analysis = await recorder.recordModel("job_url_analyzer", `requirements extracted by ${model.model}`, async () => {
      const result = await analyzeJobWithModel({ text: text!, sourceUrl, diagnostics, id: `job.${Date.now()}` });
      return { data: { job: result.job, alignmentThemes: result.alignmentThemes }, telemetry: result.telemetry };
    });

    state.job = analysis.job;
    state.resume = undefined;
    state.provenanceMap = undefined;
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    const coverage = state.profile ? buildCoverage(state.profile, analysis.job) : undefined;
    return NextResponse.json({
      ok: true,
      job: analysis.job,
      alignmentThemes: analysis.alignmentThemes,
      coverage,
      run: recorder.toRun(),
    });
  } catch (error) {
    return aiErrorResponse(error);
  }
}
