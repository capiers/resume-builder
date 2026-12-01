import { NextResponse } from "next/server";
import { extractDocument, ParseError } from "@/lib/ingest/extract";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { loadWorkspace, saveWorkspace, requireWorkspaceId } from "@/lib/store/workspace";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_UPLOAD = 12 * 1024 * 1024;

/** A filename the user can recognise in a profile list, when the resume has no name in it. */
function suggestedNameFrom(sourceLabel: string, filename?: string): string {
  const base = (filename ?? sourceLabel).replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim();
  return base && base.length <= 60 ? base : "Imported resume";
}

async function readInput(
  request: Request,
): Promise<{ text?: string; bytes?: Uint8Array; filename?: string; declaredFormat?: string }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    const text = form.get("text");
    if (file && typeof file !== "string") {
      if (file.size > MAX_UPLOAD) {
        throw new ParseError("File is larger than 12MB.", "Upload a smaller file or paste the text.");
      }
      return {
        bytes: new Uint8Array(await file.arrayBuffer()),
        filename: file.name,
        declaredFormat: typeof form.get("format") === "string" ? String(form.get("format")) : undefined,
      };
    }
    return { text: typeof text === "string" ? text : undefined };
  }
  const body = (await request.json()) as { text?: string };
  return { text: body.text };
}

export async function POST(request: Request): Promise<Response> {
  // A profile is optional here on purpose. Importing a resume is how someone *gets* a profile,
  // so requiring one first would be a deadlock. With no profile the parse is returned for
  // preview and nothing is saved; the client creates the profile and re-posts with its id.
  const workspaceId = requireWorkspaceId(request);
  try {
    const input = await readInput(request);
    const extracted = await extractDocument({ ...input, rawText: input.text });

    const recorder = new PipelineRecorder();
    const parsed = recorder.record("resume_parser", "extracted sections, roles, and verbatim claims", () =>
      parseResume({ text: extracted.text, sourceLabel: extracted.sourceLabel }),
    );

    const preview = {
      sourceLabel: parsed.sourceLabel,
      diagnostics: [...extracted.diagnostics, ...parsed.diagnostics],
      sections: parsed.sections,
      unparsedLines: parsed.unparsedLines,
      roleCount: parsed.roles.length,
      // What the profile would be called if created from this file, and how much was found.
      suggestedName: parsed.identity.name || suggestedNameFrom(extracted.sourceLabel, input.filename),
      // The detected identity, so the preview can show the same details a saved import would.
      identity: {
        name: parsed.identity.name,
        headline: parsed.identity.headline,
        email: parsed.identity.email,
        phone: parsed.identity.phone,
      },
      counts: {
        roles: parsed.roles.length,
        bullets: parsed.roles.reduce((n, r) => n + r.bullets.length, 0),
        skills: parsed.skills.length,
        education: parsed.education.length,
      },
    };

    if (!workspaceId) {
      // Nothing written: the caller decides whether this import becomes a new profile.
      return NextResponse.json({ ok: true, needsProfile: true, preview, run: recorder.toRun() });
    }

    const previous = await loadWorkspace(workspaceId);
    const { profile, questions } = recorder.record(
      "profile_builder",
      "merged parse into the candidate profile and ranked clarifying questions",
      () => buildProfile({ parsed, existing: previous.profile }),
    );

    const state = { ...previous, profile, critique: undefined, resume: undefined, provenanceMap: undefined, activeResumeId: undefined };
    state.runs = [...previous.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    return NextResponse.json({
      ok: true,
      needsProfile: false,
      profile,
      questions,
      preview,
      parsed: {
        sourceLabel: parsed.sourceLabel,
        diagnostics: preview.diagnostics,
        sections: parsed.sections,
        unparsedLines: parsed.unparsedLines,
        roleCount: parsed.roles.length,
      },
      run: recorder.toRun(),
    });
  } catch (error) {
    const isParse = error instanceof ParseError;
    return NextResponse.json(
      {
        ok: false,
        error: (error as Error).message,
        hint: isParse ? (error as ParseError).hint : "Check the input and try again.",
      },
      { status: isParse ? 422 : 500 },
    );
  }
}
