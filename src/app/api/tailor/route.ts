import { NextResponse } from "next/server";
import { z } from "zod";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { ResumeStyleSchema } from "@/lib/schemas/tailored";
import { tailorResumeWithModel } from "@/lib/workers/ai-tailor";
import { layoutLint, renderMarkdown } from "@/lib/workers/renderer";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { loadWorkspace, saveWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";
import { saveResume, type SavedFile } from "@/lib/store/saves";
import { addResume } from "@/lib/store/profiles";
import { PipelineRecorder } from "@/lib/pipeline/state";
import { aiErrorResponse } from "@/lib/api/ai-errors";
import { modelFor } from "@/lib/ai/models";
import { AiResponseError } from "@/lib/ai/openrouter";

export const runtime = "nodejs";
export const maxDuration = 150;

const OptionsSchema = z.object({
  targetLength: z.enum(["one_page", "two_page", "full_cv"]).default("one_page"),
  layout: z.enum(["chronological", "skills_highlighted"]).default("chronological"),
  style: ResumeStyleSchema,
  useDeterministic: z.boolean().default(false),
});

export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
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
  const tailorOptions = {
    targetLength: options.targetLength,
    layout: options.layout,
    style: options.style,
  };

  try {
    let result: {
      resume: Awaited<ReturnType<typeof tailorResume>>["resume"];
      provenanceMap: Awaited<ReturnType<typeof tailorResume>>["provenanceMap"];
      dropped: string[];
      usedFallback: boolean;
    };

    if (options.useDeterministic) {
      result = recorder.record("resume_tailor", "selected and reordered bullets without a model", () => ({
        ...tailorResume({ profile: state.profile!, job: state.job!, critique: state.critique, options: tailorOptions }),
        usedFallback: false,
      }));
    } else {
      const model = modelFor("resume_tailor");
      try {
        result = await recorder.recordModel("resume_tailor", `rewritten by ${model.model}`, async () => {
          const tailored = await tailorResumeWithModel({
            profile: state.profile!,
            job: state.job!,
            critique: state.critique,
            options: tailorOptions,
          });
          return {
            data: {
              resume: tailored.resume,
              provenanceMap: tailored.provenanceMap,
              dropped: tailored.dropped,
              usedFallback: tailored.usedFallback,
            },
            telemetry: tailored.telemetry,
          };
        });
      } catch (error) {
        // A model that returns nothing usable is a hard failure when the user asked for
        // AI output. The deterministic tailor is only used when they asked for it, or
        // when the spec-sanctioned guard rejects everything — never silently.
        if (error instanceof AiResponseError && /no bullet that could be verified/i.test(error.message)) {
          recorder.skip("resume_tailor", "model output failed the grounding guard");
          result = recorder.record("grounding_verifier", "rebuilt deterministically after the model output was rejected", () => ({
            ...tailorResume({ profile: state.profile!, job: state.job!, critique: state.critique, options: tailorOptions }),
            usedFallback: true,
          }));
        } else {
          throw error;
        }
      }
    }

    const lint = recorder.record("format_renderer", "rendered markdown preview and linted layout", () =>
      layoutLint(renderMarkdown(result.resume), result.resume.targetLength),
    );
    const check = recorder.record("grounding_verifier", "re-verified every emitted line against its source", () =>
      // Word-for-word when the deterministic tailor copied the text, evidence-based when
      // the model rewrote it.
      verifyArtifact(result.resume, result.provenanceMap, {
        strict: options.useDeterministic || result.usedFallback,
      }),
    );

    state.dropped = result.dropped;
    state.runs = [...state.runs.slice(-19), recorder.toRun()];

    // Store the new resume in the profile's list and make it the active one. `addResume`
    // mirrors it into state.resume, so every page keeps reading a single resume as before.
    const stored = addResume(state, result.resume, result.provenanceMap, {
      // "Senior Engineer — Northwind" is recognisable in a list; a bare job title is not
      // when the same role is tailored for two companies.
      name: [state.job?.title, state.job?.company].filter(Boolean).join(" — "),
      jobTitle: state.job?.title ?? "",
      company: state.job?.company ?? "",
    });

    // Auto-save is opt-in. A failed auto-save must never fail the build the user asked for,
    // so it is attempted after the resume exists and reported separately.
    let autoSaved: SavedFile[] | undefined;
    let autoSaveError: string | undefined;
    if (state.savePreferences?.autoSaveOnBuild) {
      try {
        const saved = await saveResume({
          resume: result.resume,
          preferences: state.savePreferences,
          company: state.job?.company ?? "",
          automatic: true,
        });
        autoSaved = saved.files;
        state.savedFiles = [...(state.savedFiles ?? []), ...saved.files].slice(-200);
      } catch (error) {
        autoSaveError = (error as Error).message;
      }
    }

    await saveWorkspace(workspaceId, state);

    return NextResponse.json({
      ok: true,
      resume: result.resume,
      provenanceMap: result.provenanceMap,
      dropped: result.dropped,
      usedFallback: result.usedFallback,
      lint,
      verification: check,
      markdown: renderMarkdown(result.resume),
      run: recorder.toRun(),
      autoSaved,
      autoSaveError,
      // So the UI can name the new resume and show it as the active one in the list.
      resumeId: stored.id,
      resumeName: stored.name,
    });
  } catch (error) {
    state.runs = [...state.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);
    return aiErrorResponse(error);
  }
}
