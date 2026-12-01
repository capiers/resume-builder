import { NextResponse } from "next/server";
import { availableProviders, keysPath, maskKey, resolveKey, redact } from "@/lib/ai/keys";
import { modelFor, modelMap, DEFAULT_MODEL, DEFAULT_PROVIDER } from "@/lib/ai/models";
import { estimateCost } from "@/lib/ai/models";
import { loadWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";

export const runtime = "nodejs";

/**
 * Diagnostics for the AI layer. Reveals which providers have keys (masked) and which
 * model each stage will use, but never a full secret and never the file's contents.
 */
export async function GET(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const providers = await availableProviders();

  let openRouterHint: string | undefined;
  try {
    const key = await resolveKey("openrouter");
    openRouterHint = `Key found: ${maskKey(key)}`;
  } catch (error) {
    openRouterHint = redact((error as Error).message);
  }

  const state = await loadWorkspace(workspaceId);
  const recent = state.runs.slice(-5).flatMap((run) => run.ai ? [{ runId: run.id, createdAt: run.createdAt, ai: run.ai }] : []);

  const providerModels: Record<string, string> = {};
  for (const provider of providers) providerModels[provider] = DEFAULT_MODEL;

  return NextResponse.json({
    ok: true,
    keysPath: keysPath(),
    providers,
    openrouter: openRouterHint,
    defaultProvider: DEFAULT_PROVIDER,
    defaultModel: DEFAULT_MODEL,
    modelMap: modelMap(),
    models: {
      questioner: modelFor("interview_questioner"),
      jobAnalyzer: modelFor("job_url_analyzer"),
      critic: modelFor("resume_critic"),
      tailor: modelFor("resume_tailor"),
    },
    recentRuns: recent,
    costExample: {
      note: "Approximate cost for a 3,000-token input and 1,000-token output call.",
      usd: estimateCost(DEFAULT_MODEL, 3000, 1000),
    },
    providerModels,
  });
}
