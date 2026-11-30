import { NextResponse } from "next/server";
import { extractJobSpec, fetchJobUrl } from "@/lib/workers/job-fetcher";
import { buildCoverage } from "@/lib/workers/coverage";
import { loadWorkspace, saveWorkspace } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  try {
    const body = (await request.json()) as { url?: string; text?: string };
    const state = await loadWorkspace(workspaceId);
    const recorder = new PipelineRecorder();
    let text = body.text?.trim() ?? "";
    const sourceUrl = body.url?.trim() || undefined;
    const diagnostics: string[] = [];

    if (!text && sourceUrl) {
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

    const job = recorder.record("job_fetcher_extractor", "extracted requirements, seniority, and signals", () =>
      extractJobSpec({ text: text!, sourceUrl, diagnostics, id: `job.${Date.now()}` }),
    );

    state.job = job;
    state.resume = undefined;
    state.provenanceMap = undefined;
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    const coverage = state.profile ? buildCoverage(state.profile, job) : undefined;
    return NextResponse.json({ ok: true, job, coverage, run: recorder.toRun() });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 400 });
  }
}
