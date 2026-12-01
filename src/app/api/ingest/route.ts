import { NextResponse } from "next/server";
import { extractDocument, ParseError } from "@/lib/ingest/extract";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { loadWorkspace, saveWorkspace, requireWorkspaceId } from "@/lib/store/workspace";
import { listProfiles, upsertProfile } from "@/lib/store/profiles";
import { PipelineRecorder } from "@/lib/pipeline/state";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_UPLOAD = 12 * 1024 * 1024;

/**
 * Whether two names plausibly belong to the same person.
 *
 * Deliberately forgiving: "Craig Pierson" and "Craig A. Pierson" are the same applicant, and a
 * middle initial must not trigger a "different person" question. It only has to be strict enough
 * to notice that Stacy Parr is not Craig Pierson, because writing her resume into his profile
 * leaks one person's employment history into another's.
 */
function samePerson(a: string, b: string): boolean {
  const tokens = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s'-]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1);
  const left = tokens(a);
  const right = tokens(b);
  if (left.length === 0 || right.length === 0) return true;
  const overlap = left.filter((t) => right.includes(t));
  // A shared surname (or any shared long token) is enough to be the same person.
  return overlap.some((t) => t.length >= 3);
}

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
      summary: parsed.summary,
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

    /**
     * Read-only.
     *
     * The start page reads a resume without writing anything, even when a profile happens to be
     * open. Importing is a deliberate act: a person choosing to use this file. A parse that
     * could write would make whichever profile was last used absorb a stranger's resume, which
     * is the one case the app must never get wrong.
     */
    if (request.headers.get("x-import-mode") === "preview") {
      return NextResponse.json({ ok: true, needsProfile: true, preview, run: recorder.toRun() });
    }

    const previous = await loadWorkspace(workspaceId);
    const savedName = previous.profile?.identity.name?.trim() ?? "";

    /**
     * Importing one person's resume into another person's profile is a data-integrity bug, not
     * a merge. The document names who it belongs to, so a mismatch is returned as a question
     * rather than being written over either person's history.
     *
     * The client answers with `intent`: "existing" merges into the named profile, "new" saves
     * under the person the resume describes. Refusing to write until that is answered means no
     * path through the app can quietly put Stacy's career into Craig's profile.
     */
    const intent = request.headers.get("x-import-intent");
    if (intent !== "new" && intent !== "existing" && savedName && parsed.identity.name && !samePerson(savedName, parsed.identity.name)) {
      return NextResponse.json({
        ok: true,
        needsProfile: false,
        needsIdentityChoice: true,
        existingProfile: { id: workspaceId, name: savedName },
        detectedName: parsed.identity.name,
        preview,
        run: recorder.toRun(),
      });
    }

    // The document wins on identity: importing Stacy's CV must not keep reporting Craig.
    const { profile, questions } = recorder.record(
      "profile_builder",
      "merged parse into the candidate profile and ranked clarifying questions",
      () => buildProfile({ parsed, existing: previous.profile, identitySource: "import" }),
    );

    const state = { ...previous, profile, critique: undefined, resume: undefined, provenanceMap: undefined, activeResumeId: undefined };
    state.runs = [...previous.runs.slice(-19), recorder.toRun()];
    await saveWorkspace(workspaceId, state);

    // Keep the profile list in step with the person the resume named, so the card in the
    // sidebar is not left showing the name of whoever the profile used to be about.
    if (intent === "new" || !savedName) {
      const listed = await listProfiles();
      const entry = listed.find((p) => p.id === workspaceId);
      await upsertProfile({
        id: workspaceId,
        name: profile.identity.name || savedName || entry?.name || "Imported profile",
        color: entry?.color ?? "indigo",
        createdAt: entry?.createdAt,
      }).catch(() => null);
    }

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
