import { z } from "zod";
import { completeJson, type ModelTelemetry } from "../ai/openrouter";
import { OpenQuestionSchema, type CandidateProfile, type OpenQuestion } from "../schemas/profile";
import { nextQuestionBatch } from "./profile-builder";

/**
 * interview_questioner (LLM + state store).
 *
 * Canned questions ("what measurable result did this produce?") teach a candidate
 * nothing. This asks about the specific thing in their history that is ambiguous: the
 * gap between two dates, the vague verb, the project with no outcome attached. The
 * deterministic questioner still runs, and anything the model produces that does not
 * point at a real profile entity is discarded.
 */

const LlmQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        targetId: z.string(),
        kind: z.string().default("missing_metric"),
        question: z.string(),
        why: z.string().default(""),
        gain: z.number().default(0.7),
      }),
    )
    .default([]),
});

const KINDS = [
  "missing_metric",
  "missing_dates",
  "missing_scope",
  "missing_ownership",
  "missing_skill_evidence",
  "contradiction",
  "missing_contact",
] as const;

const SYSTEM = `You are a sharp career coach interviewing a candidate so their resume becomes evidence-driven.

Ask about what is genuinely ambiguous in *this* candidate's history. Never ask a generic question that could be asked of anyone. Do not ask about information already present in the profile.

Good questions name the specific thing and why it matters:
- "Your Bluepeak bullet says you 'helped improve deployment frequency'. Did you own the pipeline change or support someone else's, and roughly how often were you deploying before and after?"
- "Northwind runs 2021-03 to present but Acme ends 2021-02 — was there a gap, or did the offer overlap?"

Bad questions are templates: "What measurable result did this produce?"

Return at most 4 questions. Each must target an id that appears in the profile you were given.`;

function profileDigest(profile: CandidateProfile): string {
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));
  const roles = profile.roles.map((role) => {
    const dates = role.dates ? `${role.dates.start}→${role.dates.end}` : "UNDATED";
    const bullets = role.bullets.map((b) => {
      const quote = b.provenanceIds.map((id) => provById.get(id)?.quote).filter(Boolean).join(" | ");
      return `    id=${b.id} metric=${b.hasMetric} vague=${b.vague} :: ${b.text}${quote && quote !== b.text ? `\n      original: "${quote}"` : ""}`;
    });
    return `  ROLE id=${role.id} "${role.title}" @ "${role.organization}" (${dates})\n${bullets.join("\n")}`;
  });
  return [
    `NAME: ${profile.identity.name || "(missing)"}`,
    `HEADLINE: ${profile.identity.headline || "(missing)"}`,
    `EMAIL: ${profile.identity.email || "(missing)"}`,
    `SUMMARY: ${profile.summary || "(none)"}`,
    `SKILLS(unconfirmed): ${profile.skills.filter((s) => !s.confirmed).map((s) => `${s.id}=${s.name}`).join(", ") || "(none)"}`,
    "ROLES:",
    ...(roles.length ? roles : ["  (no roles — this person is starting from scratch)"]),
  ].join("\n");
}

export async function questionWithModel(input: {
  profile: CandidateProfile;
  batchSize?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ questions: OpenQuestion[]; telemetry: ModelTelemetry }> {
  const { profile } = input;
  const baseline = nextQuestionBatch(profile, input.batchSize ?? 5);

  const user = [
    "Here is the candidate's profile, with ids you must use.",
    "",
    profileDigest(profile),
    "",
    "Return JSON: {questions:[{targetId, kind, question, why, gain}]}.",
    `kind must be one of: ${KINDS.join(", ")}. gain is 0..1, higher for questions whose answers would most improve the resume.`,
    "targetId must be one of the ids shown above (a role id, a bullet id, a skill id, or 'identity').",
  ].join("\n");

  const result = await completeJson({
    stage: "interview_questioner",
    schema: LlmQuestionsSchema,
    system: SYSTEM,
    user,
    maxTokens: 1500,
    temperature: 0.6,
    fetchImpl: input.fetchImpl,
  });

  const validIds = new Set<string>([
    "identity",
    ...profile.roles.map((r) => r.id),
    ...profile.roles.flatMap((r) => r.bullets.map((b) => b.id)),
    ...profile.skills.map((s) => s.id),
  ]);

  const questions: OpenQuestion[] = [];
  for (const raw of result.data.questions) {
    if (!validIds.has(raw.targetId)) continue;
    const kind = (KINDS.find((k) => k === raw.kind) ?? "missing_scope") as (typeof KINDS)[number];
    const candidate = {
      id: `${kind}-${raw.targetId.replace(/[^a-zA-Z0-9]+/g, "")}`,
      kind,
      question: raw.why ? `${raw.question}\n\nWhy it matters: ${raw.why}` : raw.question,
      gain: Math.max(0, Math.min(1, raw.gain)),
      targetId: raw.targetId,
    };
    const parsed = OpenQuestionSchema.safeParse(candidate);
    if (!parsed.success) continue;
    if (questions.some((q) => q.id === parsed.data.id)) continue;
    questions.push(parsed.data);
  }

  if (questions.length === 0) {
    return { questions: baseline, telemetry: result.telemetry };
  }

  // Merge: model questions first (they are the specific ones), then deterministic ones
  // that cover something the model missed. A good model batch is not padded with
  // templates it deliberately avoided.
  const merged = [...questions.sort((a, b) => b.gain - a.gain)];
  if (merged.length < 3) {
    for (const fallback of baseline) {
      if (merged.length >= (input.batchSize ?? 5)) break;
      if (merged.some((q) => q.id === fallback.id || q.question === fallback.question)) continue;
      merged.push(fallback);
    }
  }

  return { questions: merged.slice(0, input.batchSize ?? 5), telemetry: result.telemetry };
}
