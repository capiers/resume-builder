import {
  CritiqueReportSchema,
  type CritiqueFinding,
  type CritiqueReport,
  type RewriteSuggestion,
} from "../schemas/critique";
import type { CandidateProfile } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import { buildCoverage } from "./coverage";

const WEAK_VERBS = /^(responsible for|worked on|helped|assisted|involved in|participated in|supported|contributed to)\b[\s,:;-]*/i;
const STRONG_VERBS = /^(led|built|designed|reduced|increased|improved|launched|architected|scaled|migrated|rebuilt|delivered|drove|cut|saved|owned|grew)\b/i;

function pct(n: number, d: number): number {
  return d === 0 ? 100 : Math.round((n / d) * 100);
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * resume_critic: scores the profile on concrete rubrics and produces grounded rewrites.
 * Rewrites only reorder/strengthen language around facts already in the profile.
 */
export function critiqueResume(input: {
  profile: CandidateProfile;
  job?: JobPostingSpec;
  now?: string;
}): CritiqueReport {
  const { profile, job } = input;
  const findings: CritiqueFinding[] = [];
  const rewrites: RewriteSuggestion[] = [];
  const gapAlerts: string[] = [];
  const strengths: string[] = [];
  let findingN = 0;
  const addFinding = (f: Omit<CritiqueFinding, "id">) => {
    findingN += 1;
    findings.push({ ...f, id: `f${findingN}` });
  };

  const allBullets = profile.roles.flatMap((r) => r.bullets);
  const withMetrics = allBullets.filter((b) => b.hasMetric);
  const weak = allBullets.filter((b) => WEAK_VERBS.test(b.text));
  const strong = allBullets.filter((b) => STRONG_VERBS.test(b.text));

  // ---- clarity / positioning -------------------------------------------
  let clarity = 70;
  if (!profile.identity.headline && !profile.summary) {
    clarity -= 25;
    addFinding({
      severity: "high",
      area: "positioning",
      finding: "There is no headline or summary, so a recruiter cannot tell the target role from the top of the page.",
      suggestion: "Add a one-line headline naming the target function and seniority, then a 2-3 line summary built from existing roles.",
      targetIds: [],
    });
  } else if (!profile.identity.headline) {
    clarity -= 8;
    addFinding({
      severity: "medium",
      area: "positioning",
      finding: "No headline above the summary.",
      suggestion: `Add a headline such as "${profile.identity.headline || profile.roles[0]?.title || "your most recent title"}".`,
      targetIds: [],
    });
  }
  if (profile.summary && profile.summary.split(" ").length > 80) {
    clarity -= 10;
    addFinding({
      severity: "medium",
      area: "recruiter_scan",
      finding: "The summary exceeds 80 words and will not be read in a six-second scan.",
      suggestion: "Cut the summary to three sentences: scope, strongest quantified outcome, and the role you want next.",
      targetIds: [],
    });
  }
  if (profile.roles.length > 0 && profile.roles.length > 5) {
    addFinding({
      severity: "low",
      area: "level_calibration",
      finding: `${profile.roles.length} roles are listed; older roles compete with your most relevant work.`,
      suggestion: "Compress roles older than 10 years to a single line with title, employer, and dates.",
      targetIds: profile.roles.slice(5).map((r) => r.id),
    });
  }

  // ---- impact density ---------------------------------------------------
  const impactDensity = pct(withMetrics.length, Math.max(allBullets.length, 1));
  if (impactDensity < 50 && allBullets.length > 0) {
    addFinding({
      severity: impactDensity < 25 ? "critical" : "high",
      area: "impact_evidence",
      finding: `Only ${impactDensity}% of bullets contain a quantified outcome (${withMetrics.length} of ${allBullets.length}).`,
      suggestion: "Convert duty statements into outcomes: what changed, by how much, and over what scale. Use numbers already in your profile; do not estimate on the resume.",
      targetIds: allBullets.filter((b) => !b.hasMetric).map((b) => b.id).slice(0, 10),
    });
  }

  for (const bullet of weak.slice(0, 5)) {
    const intended = bullet.text.replace(WEAK_VERBS, "").trim();
    if (!intended) continue;
    const after = sentenceCase(intended);
    addFinding({
      severity: "medium",
      area: "impact_evidence",
      finding: `Weak opener in "${bullet.text.slice(0, 80)}" dilutes ownership.`,
      suggestion: "Lead with an action verb that states what you did, then the outcome.",
      targetIds: [bullet.id],
    });
    if (rewrites.length < 8) {
      rewrites.push({
        id: `rw${rewrites.length + 1}`,
        bulletId: bullet.id,
        before: bullet.text,
        after,
        provenanceIds: bullet.provenanceIds,
        rationale: "Removes a duty-style opener without adding any new claim.",
      });
    }
  }

  // ---- specificity ------------------------------------------------------
  const specific = allBullets.filter((b) => b.hasMetric && b.text.split(" ").length > 12);
  const specificity = pct(specific.length + strong.length, Math.max(allBullets.length * 2, 1));
  const vagueUnconfirmed = profile.unverifiedClaims.length;
  if (vagueUnconfirmed > 0) {
    addFinding({
      severity: "high",
      area: "grounding",
      finding: `${vagueUnconfirmed} claim(s) are still unverified and will be excluded from tailored resumes.`,
      suggestion: "Answer the open interview questions to confirm or remove them.",
      targetIds: profile.unverifiedClaims.map((c) => c.id),
    });
  }

  // ---- level calibration ------------------------------------------------
  let levelCalibration = 60;
  const leadershipBullets = allBullets.filter((b) => /(led|managed|mentored|hired|grew|owned)/i.test(b.text)).length;
  if (leadershipBullets > 0) levelCalibration += 15;
  if (allBullets.some((b) => /\b(\d+)\s+(engineers|people|reports|teams)\b/i.test(b.text))) levelCalibration += 15;
  if (weak.length > allBullets.length / 2) levelCalibration -= 20;
  if (job) {
    const titleMatch = job.title && profile.roles[0] && similarity(job.title, profile.roles[0].title) > 0.4;
    if (titleMatch) levelCalibration += 10;
  }
  levelCalibration = clamp(levelCalibration);

  // ---- ATS --------------------------------------------------------------
  let atsReadiness = 85;
  if (profile.identity.email && profile.identity.phone) atsReadiness += 5;
  else {
    atsReadiness -= 15;
    addFinding({
      severity: "high",
      area: "ats",
      finding: "Contact information is incomplete, which some parsers treat as a malformed resume.",
      suggestion: "Include a professional email and phone number in the header.",
      targetIds: [],
    });
  }
  if (!profile.skills.length) {
    atsReadiness -= 20;
    addFinding({
      severity: "high",
      area: "ats",
      finding: "No skills section, so keyword matching will undercount your fit.",
      suggestion: "Add a skills section using the exact terms from the target job where you genuinely have the skill.",
      targetIds: [],
    });
  }
  atsReadiness = clamp(atsReadiness);

  // ---- grounding --------------------------------------------------------
  const provenanceIds = new Set(profile.provenance.map((p) => p.id));
  const orphanBullets = allBullets.filter((b) => !b.provenanceIds.some((id) => provenanceIds.has(id)));
  const grounding = clamp(100 - orphanBullets.length * 12);
  if (orphanBullets.length) {
    addFinding({
      severity: "critical",
      area: "grounding",
      finding: `${orphanBullets.length} bullet(s) lack provenance and cannot be traced to your resume or answers.`,
      suggestion: "Confirm these bullets in the profile editor or remove them.",
      targetIds: orphanBullets.map((b) => b.id),
    });
  }

  // ---- job-specific gaps ------------------------------------------------
  if (job) {
    const coverage = buildCoverage(profile, job);
    for (const entry of coverage.entries) {
      if (entry.status === "missing") {
        gapAlerts.push(entry.requirement);
        addFinding({
          severity: entry.priority === "must_have" ? "critical" : "medium",
          area: "level_calibration",
          finding: `No matching evidence for ${entry.priority === "must_have" ? "must-have" : "preferred"}: "${entry.requirement}".`,
          suggestion: entry.missingEvidencePrompt ?? "Add evidence if it exists; otherwise leave the gap open rather than claiming it.",
          targetIds: [],
        });
      }
    }
  }

  // ---- what already works -------------------------------------------------
  // A critique that only lists faults is discouraging and easy to ignore, so the
  // deterministic pass records the things it can actually verify.
  if (withMetrics.length > 0) {
    strengths.push(
      `${withMetrics.length} line${withMetrics.length === 1 ? "" : "s"} already carry a quantified outcome.`,
    );
  }
  if (strong.length > 0) {
    strengths.push(`${strong.length} line${strong.length === 1 ? "" : "s"} open with a strong action verb.`);
  }
  if (profile.identity.email && profile.identity.phone) {
    strengths.push("Contact details are complete, so ATS parsers will read the header cleanly.");
  }
  if (profile.skills.length > 0) {
    strengths.push(`A skills section lists ${profile.skills.length} terms for keyword matching.`);
  }
  if (profile.education.length > 0) {
    strengths.push("Education is present and dated.");
  }
  if (orphanBullets.length === 0 && allBullets.length > 0) {
    strengths.push("Every claim traces to a source, so the resume is fully grounded.");
  }

  const scores = {
    clarity: clamp(clarity),
    impactDensity: clamp(impactDensity),
    specificity: clamp(specificity),
    levelCalibration,
    atsReadiness,
    grounding,
    overall: 0,
  };  scores.overall = clamp(
    scores.clarity * 0.2 +
      scores.impactDensity * 0.25 +
      scores.specificity * 0.15 +
      scores.levelCalibration * 0.15 +
      scores.atsReadiness * 0.1 +
      scores.grounding * 0.15,
  );

  const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 } as const;
  const sorted = findings
    .map((f, i) => ({ ...f, id: f.id || `f${i + 1}` }))
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return CritiqueReportSchema.parse({
    id: `critique.${input.now ?? Date.now()}`,
    createdAt: input.now ?? new Date().toISOString(),
    source: "deterministic",
    scores,
    strengths,
    findings: sorted,
    rewrites,
    gapAlerts: [...new Set(gapAlerts)],
  });
}

function sentenceCase(text: string): string {
  const clean = text.trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : clean;
}

function similarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const setB = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  const shared = [...setA].filter((w) => setB.has(w)).length;
  return shared / Math.max(setA.size, setB.size, 1);
}

