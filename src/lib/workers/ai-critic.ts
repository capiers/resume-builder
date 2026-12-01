import { z } from "zod";
import { completeJson, type ModelTelemetry } from "../ai/openrouter";
import { CritiqueReportSchema, type CritiqueReport } from "../schemas/critique";
import type { CandidateProfile } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import { assertGrounded } from "./resume-tailor";
import { critiqueResume } from "./resume-critic";

/**
 * resume_critic (LLM + deterministic rubric checks).
 *
 * The model judges positioning, impact and seniority the way a hiring manager would.
 * Deterministic code still computes the grounding score, and every rewrite the model
 * proposes is filtered through `assertGrounded` before it is shown: a rewrite that
 * invents a number is dropped and reported, never displayed as a suggestion.
 */

/**
 * Models legitimately vary here: they may use snake_case, or flatten the scores. This
 * accepts the common shapes and normalises them, rather than failing a whole 30-second
 * call over a naming preference.
 */
const scoreField = z.union([z.number(), z.string()]).transform((value) => {
  const n = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
});

const LlmCritiqueSchema = z
  .object({
    scores: z
      .record(z.string(), scoreField)
      .optional(),
    clarity: scoreField.optional(),
    impactDensity: scoreField.optional(),
    impact_density: scoreField.optional(),
    specificity: scoreField.optional(),
    levelCalibration: scoreField.optional(),
    level_calibration: scoreField.optional(),
    atsReadiness: scoreField.optional(),
    ats_readiness: scoreField.optional(),
    strengths: z.array(z.string()).default([]),
    findings: z
      .array(
        z.union([
          z.string().transform((text) => ({
            severity: "medium",
            area: "impact_evidence",
            finding: text,
            suggestion: "",
            targetIds: [] as string[],
          })),
          z
            .object({
              severity: z.string().default("medium"),
              area: z.string().default("impact_evidence"),
              finding: z.string(),
              suggestion: z.string().default(""),
              targetIds: z.array(z.string()).default([]),
            })
            .transform((f) => ({
              ...f,
              severity: normaliseSeverity(f.severity),
              area: normaliseArea(f.area),
            })),
        ]),
      )
      .default([]),
    rewrites: z
      .array(
        z.object({
          bulletId: z.string().optional(),
          bullet_id: z.string().optional(),
          after: z.string().optional(),
          rewritten: z.string().optional(),
          rationale: z.string().default(""),
        }),
      )
      .default([]),
    gapAlerts: z.array(z.string()).default([]),
    gap_alerts: z.array(z.string()).default([]),
  })
  .transform((raw) => {
    const fromRecord = raw.scores ?? {};
    const pick = (...keys: string[]): number => {
      for (const key of keys) {
        const fromNested = fromRecord[key];
        if (typeof fromNested === "number") return fromNested;
        const flat = (raw as Record<string, unknown>)[key];
        if (typeof flat === "number") return flat;
      }
      return 0;
    };
    return {
      scores: {
        clarity: pick("clarity"),
        impactDensity: pick("impactDensity", "impact_density", "impact"),
        specificity: pick("specificity"),
        levelCalibration: pick("levelCalibration", "level_calibration", "levelFit", "level"),
        atsReadiness: pick("atsReadiness", "ats_readiness", "ats"),
      },
      strengths: raw.strengths,
      findings: raw.findings,
      rewrites: raw.rewrites
        .map((r) => ({
          bulletId: r.bulletId ?? r.bullet_id ?? "",
          after: r.after ?? r.rewritten ?? "",
          rationale: r.rationale,
        }))
        .filter((r) => r.bulletId && r.after),
      gapAlerts: [...raw.gapAlerts, ...raw.gap_alerts],
    };
  });

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const AREAS = ["positioning", "recruiter_scan", "impact_evidence", "level_calibration", "ats", "grounding"] as const;

function normaliseSeverity(value: string): (typeof SEVERITIES)[number] {
  const lower = value.toLowerCase().trim();
  return (SEVERITIES.find((s) => lower.includes(s)) ?? "medium") as (typeof SEVERITIES)[number];
}

function normaliseArea(value: string): (typeof AREAS)[number] {
  const lower = value.toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (AREAS.includes(lower as (typeof AREAS)[number])) return lower as (typeof AREAS)[number];
  if (/position|narrative|clarity/.test(lower)) return "positioning";
  if (/scan|readab|format|structure/.test(lower)) return "recruiter_scan";
  if (/impact|result|outcome/.test(lower)) return "impact_evidence";
  if (/level|senior|scope|calibrat/.test(lower)) return "level_calibration";
  if (/ats|keyword/.test(lower)) return "ats";
  return "grounding";
}

const SYSTEM = `You are a senior hiring manager and executive career coach who has reviewed thousands of resumes for technology and operations roles. You are direct, specific and never flattering. You judge a resume the way a recruiter does in the first eight seconds, then the way a hiring committee does when it decides whether to interview.

Rules you must follow:
- Only reference facts that appear in the provided profile. Never invent employers, dates, numbers, tools or achievements.
- When you suggest a rewrite, you may reorder, tighten and change verbs, but every number and every factual claim in the rewrite must already exist in that bullet's source quote.
- Score each dimension from 0-100 where 70+ is genuinely strong and 40- means a real problem.
- Findings must name the specific line or section you are criticising, not generic advice.`;

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function profileForPrompt(profile: CandidateProfile): string {
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));
  const roles = profile.roles.map((role) => {
    const bullets = role.bullets.map((bullet) => {
      const quotes = bullet.provenanceIds
        .map((id) => provById.get(id)?.quote)
        .filter((q): q is string => Boolean(q));
      return `  - [${bullet.id}] ${bullet.text}\n    source quote: "${quotes.join(" | ") || "(none)"}"`;
    });
    const dates = role.dates ? `${role.dates.start} to ${role.dates.end}` : "undated";
    return `ROLE ${role.title} @ ${role.organization} (${dates})${role.location ? ` — ${role.location}` : ""}\n${bullets.join("\n")}`;
  });
  return [
    `NAME: ${profile.identity.name || "(missing)"}`,
    `HEADLINE: ${profile.identity.headline || "(missing)"}`,
    `CONTACT: ${[profile.identity.email, profile.identity.phone, profile.identity.location].filter(Boolean).join(" · ") || "(missing)"}`,
    `SUMMARY: ${profile.summary || "(none)"}`,
    `SKILLS: ${profile.skills.map((s) => s.name).join(", ") || "(none)"}`,
    `EDUCATION: ${profile.education.map((e) => `${e.credential}, ${e.institution}`).join("; ") || "(none)"}`,
    `CERTIFICATIONS: ${profile.certifications.map((c) => c.name).join("; ") || "(none)"}`,
    "",
    "EXPERIENCE:",
    ...(roles.length ? roles : ["(no roles)"]),
  ].join("\n");
}

function jobForPrompt(job: JobPostingSpec): string {
  return [
    `TARGET ROLE: ${job.title} at ${job.company || "(company not stated)"}`,
    `SENIORITY: ${job.seniority} · WORK MODEL: ${job.workModel}`,
    "MUST-HAVES:",
    ...(job.mustHaves.length ? job.mustHaves.map((r) => `  - ${r.text}`) : ["  (none extracted)"]),
    "NICE-TO-HAVES:",
    ...(job.niceToHaves.length ? job.niceToHaves.map((r) => `  - ${r.text}`) : ["  (none extracted)"]),
    `DOMAIN KEYWORDS: ${job.domainKeywords.join(", ") || "(none)"}`,
  ].join("\n");
}

export async function critiqueResumeWithModel(input: {
  profile: CandidateProfile;
  job?: JobPostingSpec;
  now?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ report: CritiqueReport; telemetry: ModelTelemetry }> {
  const { profile, job } = input;

  // The deterministic pass supplies the grounding score and the structural facts the
  // model cannot be trusted to compute, and catches a broken profile before spending
  // a model call.
  const baseline = critiqueResume({ profile, job, now: input.now });

  const bullets = profile.roles.flatMap((role) =>
    role.bullets.map((b) => ({ id: b.id, text: b.text, role: `${role.title} @ ${role.organization}` })),
  );

  const user = [
    "Critique this candidate's resume.",
    "",
    "PROFILE",
    profileForPrompt(profile),
    "",
    job ? `TARGET JOB\n${jobForPrompt(job)}` : "NO TARGET JOB — critique for general market positioning.",
    "",
    "For each rewrite you propose, use the bullet id exactly as given. Only rewrite bullets that genuinely improve when tightened; do not rewrite every line.",
    "Return JSON with: scores {clarity, impactDensity, specificity, levelCalibration, atsReadiness}, strengths[], findings[], rewrites[{bulletId, after, rationale}], gapAlerts[].",
  ].join("\n");

  const { data, telemetry } = await completeJson({
    stage: "resume_critic",
    schema: LlmCritiqueSchema,
    system: SYSTEM,
    user,
    maxTokens: 3500,
    temperature: 0.3,
    fetchImpl: input.fetchImpl,
  });

  // Validate every proposed rewrite against its own source quote. Anything that fails
  // is dropped rather than shown, so the suggestion list can never contain an
  // invented claim.
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));
  const bulletById = new Map(bullets.map((b) => [b.id, b]));
  const rewrites = [];
  const rejectedRewrites: string[] = [];

  for (const proposal of data.rewrites.slice(0, 12)) {
    const bullet = profile.roles.flatMap((r) => r.bullets).find((b) => b.id === proposal.bulletId);
    if (!bullet) {
      rejectedRewrites.push(`"${proposal.bulletId}" is not a known bullet id`);
      continue;
    }
    const quotes = bullet.provenanceIds.map((id) => provById.get(id)?.quote ?? "").filter(Boolean);
    const guard = assertGrounded(
      { text: proposal.after, provenanceIds: bullet.provenanceIds },
      quotes.length ? quotes : [bullet.text],
    );
    if (!guard.ok) {
      rejectedRewrites.push(
        `${bulletById.get(bullet.id)?.text.slice(0, 50) ?? bullet.id}: introduced ${[...guard.offending, ...guard.unsupportedWords].join(", ")}`,
      );
      continue;
    }
    if (proposal.after.trim() === bullet.text.trim()) continue;
    rewrites.push({
      id: `rw${rewrites.length + 1}`,
      bulletId: bullet.id,
      before: bullet.text,
      after: proposal.after.trim(),
      provenanceIds: bullet.provenanceIds,
      rationale: proposal.rationale,
    });
  }

  const scores = {
    clarity: clamp(data.scores.clarity),
    impactDensity: clamp(data.scores.impactDensity),
    specificity: clamp(data.scores.specificity),
    levelCalibration: clamp(data.scores.levelCalibration),
    atsReadiness: clamp(data.scores.atsReadiness),
    // Grounding is a fact about provenance, not a matter of taste, so the deterministic
    // number is authoritative.
    grounding: baseline.scores.grounding,
    overall: 0,
  };
  scores.overall = clamp(
    scores.clarity * 0.2 +
      scores.impactDensity * 0.25 +
      scores.specificity * 0.15 +
      scores.levelCalibration * 0.15 +
      scores.atsReadiness * 0.1 +
      scores.grounding * 0.15,
  );

  const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const findings = data.findings
    .map((f, i) => ({ ...f, id: `f${i + 1}` }))
    .sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9));

  // Surface any deterministic grounding problem the model did not mention: it is a
  // hard fact and must not be lost in a model-written list.
  const groundingFindings = baseline.findings.filter((f) => f.area === "grounding");
  for (const extra of groundingFindings) {
    if (!findings.some((f) => f.finding === extra.finding)) findings.push(extra);
  }

  const report = CritiqueReportSchema.parse({
    id: `critique.${input.now ?? Date.now()}`,
    createdAt: input.now ?? new Date().toISOString(),
    source: "llm",
    scores,
    strengths: data.strengths.slice(0, 6),
    findings,
    rewrites,
    gapAlerts: [...new Set([...data.gapAlerts, ...baseline.gapAlerts])],
  });

  if (rejectedRewrites.length > 0) {
    // Not fatal: the critique is still useful. The route reports the count.
    (report as CritiqueReport & { rejectedRewrites?: string[] }).rejectedRewrites = rejectedRewrites;
  }

  return { report, telemetry };
}
