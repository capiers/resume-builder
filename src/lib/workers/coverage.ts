import type { JobPostingSpec, Requirement, CoverageEntry, CoverageMatrix } from "../schemas/job";
import type { CandidateProfile } from "../schemas/profile";

const SYNONYMS: Record<string, string[]> = {
  postgres: ["postgresql", "postgreSQL", "psql"],
  postgresql: ["postgres", "psql"],
  javascript: ["js", "typescript", "node"],
  typescript: ["ts", "javascript"],
  kubernetes: ["k8s", "container orchestration"],
  "ci cd": ["continuous integration", "continuous delivery", "jenkins", "github actions"],
  "machine learning": ["ml", "deep learning"],
  "event sourcing": ["event-driven", "event sourced", "event streaming"],
  "distributed systems": ["microservices", "distributed", "scalability"],
  "data pipelines": ["etl", "dag", "airflow"],
  "leadership": ["led", "lead", "mentored", "managed"],
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
}

function termsFor(req: Requirement): string[] {
  const base = [req.text, ...req.keywords].map(normalize).filter((t) => t.length > 2);
  const expanded: string[] = [];
  for (const term of base) {
    expanded.push(term);
    for (const [key, values] of Object.entries(SYNONYMS)) {
      if (term.includes(key)) expanded.push(...values);
    }
  }
  return [...new Set(expanded)];
}

interface CandidateEvidence {
  id: string;
  text: string;
  /** role ordering, most recent first is 0 */
  recency: number;
}

function buildEvidence(profile: CandidateProfile): CandidateEvidence[] {
  const evidence: CandidateEvidence[] = [];
  profile.roles.forEach((role, index) => {
    evidence.push({ id: role.id, text: `${role.title} ${role.organization} ${role.summary ?? ""}`, recency: index });
    for (const bullet of role.bullets) {
      evidence.push({ id: bullet.id, text: bullet.text, recency: index });
    }
  });
  for (const skill of profile.skills) {
    evidence.push({ id: skill.id, text: skill.name, recency: 99 });
  }
  for (const project of profile.projects) {
    evidence.push({ id: project.id, text: `${project.name} ${project.description}`, recency: 50 });
  }
  for (const cert of profile.certifications) {
    evidence.push({ id: cert.id, text: cert.name, recency: 60 });
  }
  return evidence;
}

function matchRequirement(req: Requirement, evidence: CandidateEvidence[], profile: CandidateProfile): CoverageEntry {
  const terms = termsFor(req);
  const matched: string[] = [];
  let metricMatches = 0;
  for (const item of evidence) {
    const haystack = normalize(item.text);
    const hit = terms.some((term) => haystack.includes(term));
    if (hit) {
      if (!matched.includes(item.id)) matched.push(item.id);
      if (/\d/.test(item.text)) metricMatches += 1;
    }
  }

  // Duration requirements ("10+ years of experience") are satisfied by the timeline,
  // not by a single bullet, so compute them from role dates.
  const requiredYears = /(\d{1,2})\+?\s*(?:-\s*\d{1,2}\s*)?years?/i.exec(req.text)?.[1];
  const experienceYears = totalExperienceYears(profile);
  if (requiredYears && experienceYears >= Number(requiredYears)) {
    const roleIds = profile.roles.map((r) => r.id);
    for (const id of roleIds) if (!matched.includes(id)) matched.push(id);
    metricMatches += 1;
  }

  let status: CoverageEntry["status"];
  if (matched.length === 0) status = "missing";
  else if (matched.length >= 2 || metricMatches >= 1) status = "strong";
  else status = "partial";

  const entry: CoverageEntry = {
    requirementId: req.id,
    requirement: req.text,
    priority: req.priority,
    status,
    matchedIds: matched.slice(0, 6),
  };

  if (status === "missing") {
    entry.missingEvidencePrompt =
      `No evidence found in your profile for "${req.text}". ` +
      `If you have direct experience here, add a specific achievement; do not claim it otherwise.`;
  } else if (status === "partial") {
    entry.missingEvidencePrompt =
      `You have adjacent evidence for "${req.text}" but no quantified outcome. ` +
      `Add one concrete example to move this from partial to strong.`;
  }
  return entry;
}

/** Total months of dated experience, merging overlaps so concurrent roles are not double counted. */
export function totalExperienceYears(profile: CandidateProfile): number {
  const spans = profile.roles
    .filter((r) => r.dates)
    .map((r) => {
      const start = monthIndex(r.dates!.start);
      const end = r.dates!.end === "present" ? monthIndex(new Date().toISOString().slice(0, 7)) : monthIndex(r.dates!.end);
      return { start, end };
    })
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end >= s.start)
    .sort((a, b) => a.start - b.start);

  let total = 0;
  let cursor = Number.NEGATIVE_INFINITY;
  for (const span of spans) {
    const start = Math.max(span.start, cursor);
    if (span.end > start) total += span.end - start;
    cursor = Math.max(cursor, span.end);
  }
  return total / 12;
}

function monthIndex(value: string): number {
  const [y, m] = value.split("-");
  return Number(y) * 12 + Number(m ?? 1) - 1;
}

/** Deterministic coverage matrix: which requirements the profile actually supports. */
export function buildCoverage(profile: CandidateProfile, job: JobPostingSpec): CoverageMatrix {
  const evidence = buildEvidence(profile);
  const entries = [...job.mustHaves, ...job.niceToHaves].map((req) => matchRequirement(req, evidence, profile));

  const mustEntries = entries.filter((e) => e.priority === "must_have");
  const weight = (status: CoverageEntry["status"]) => (status === "strong" ? 1 : status === "partial" ? 0.5 : 0);
  const mustHaveCoverage = mustEntries.length
    ? mustEntries.reduce((sum, e) => sum + weight(e.status), 0) / mustEntries.length
    : 1;
  const overallCoverage = entries.length
    ? entries.reduce((sum, e) => sum + weight(e.status), 0) / entries.length
    : 1;
  const niceEntries = entries.filter((e) => e.priority === "nice_to_have");
  const niceCoverage = niceEntries.length
    ? niceEntries.reduce((sum, e) => sum + weight(e.status), 0) / niceEntries.length
    : 1;

  const fitScore = Math.round((mustHaveCoverage * 0.7 + niceCoverage * 0.3) * 100);

  return { entries, mustHaveCoverage: round(mustHaveCoverage), overallCoverage: round(overallCoverage), fitScore };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Rank profile bullets by relevance to the job, used by the tailor worker. */
export function scoreBulletRelevance(
  text: string,
  job: JobPostingSpec,
): { score: number; requirementIds: string[] } {
  const haystack = normalize(text);
  let score = 0;
  const requirementIds: string[] = [];
  for (const req of [...job.mustHaves, ...job.niceToHaves]) {
    const terms = termsFor(req);
    const hits = terms.filter((t) => haystack.includes(t)).length;
    if (hits > 0) {
      requirementIds.push(req.id);
      score += (req.priority === "must_have" ? 2 : 1) * Math.min(hits, 3);
    }
  }
  if (/\d/.test(text)) score += 1.5;
  return { score, requirementIds };
}
