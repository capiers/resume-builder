import { NextResponse } from "next/server";
import { InterviewAnswerSchema, type InterviewAnswer } from "@/lib/schemas/profile";
import { buildProfile, nextQuestionBatch } from "@/lib/workers/profile-builder";
import { blankProfile } from "@/lib/workers/profile-author";
import { loadWorkspace, saveWorkspace } from "@/lib/store/workspace";
import type { ParsedResume } from "@/lib/workers/resume-parser";

export const runtime = "nodejs";

function emptyParsed(): ParsedResume {
  return {
    id: "resume_v1",
    sourceLabel: "interview",
    rawText: "",
    sections: [],
    identity: { name: "", headline: "", email: "", phone: "", location: "", links: [] },
    summary: "",
    roles: [],
    skills: [],
    education: [],
    certifications: [],
    projects: [],
    unparsedLines: [],
    provenance: [],
    diagnostics: [],
  };
}

/**
 * The interview works from a blank profile as well as an imported one. A candidate
 * building from scratch has no resume to parse, so the first visit creates an empty
 * profile and the questions do the work.
 */
export async function GET(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  const state = await loadWorkspace(workspaceId);
  const profile = state.profile ?? blankProfile(undefined, new Date().toISOString());
  return NextResponse.json({ ok: true, profile, questions: nextQuestionBatch(profile) });
}

export async function POST(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  try {
    const body = (await request.json()) as { answers?: unknown };
    const answers: InterviewAnswer[] = Array.isArray(body.answers)
      ? body.answers.map((a) => InterviewAnswerSchema.parse(a))
      : [];
    if (!answers.length) {
      return NextResponse.json({ ok: false, error: "No answers supplied." }, { status: 400 });
    }
    const state = await loadWorkspace(workspaceId);
    const { profile } = buildProfile({
      parsed: emptyParsed(),
      existing: state.profile ?? blankProfile(undefined, new Date().toISOString()),
      answers,
    });
    const questions = nextQuestionBatch(profile);
    state.profile = profile;
    // A changed profile invalidates prior critique and tailored output.
    state.critique = undefined;
    state.resume = undefined;
    state.provenanceMap = undefined;
    await saveWorkspace(workspaceId, state);
    return NextResponse.json({ ok: true, profile, questions });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 400 });
  }
}
