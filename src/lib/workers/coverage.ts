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
  "event sourcing": ["event-driven", "event sourced", "event streaming", "event-sourced", "event driven"],
  "distributed systems": ["microservices", "distributed", "scalability", "distributed system"],
  "data pipelines": ["etl", "dag", "airflow"],
  "leadership": ["led", "lead", "mentored", "managed"],
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
}

/** Light stemming so "leading"/"led" and "migrations"/"migration" can meet. */
function stem(term: string): string[] {
  const out = new Set<string>([term]);
  const words = term.split(" ").filter(Boolean).map((w) => {
    if (w.length > 4 && w.endsWith("ing")) return w.slice(0, -3);
    if (w.length > 3 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
    if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
    if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
    return w;
  });
  out.add(words.join(" "));
  return [...out];
}

const VERB_FORMS: Record<string, string> = {
  leading: "led",
  leading2: "led",
  building: "built",
  driving: "drove",
  managing: "managed",
  scaling: "scaled",
  migrating: "migrated",
  designing: "designed",
  owning: "owned",
  running: "ran",
  growing: "grew",
  reducing: "reduced",
  increasing: "increased",
  improving: "improved",
  delivering: "delivered",
};

function termsFor(req: Requirement): string[] {
  const base = [req.text, ...req.keywords].map(normalize).filter((t) => t.length > 2);
  const expanded: string[] = [];
  for (const term of base) {
    expanded.push(term, ...stem(term));
    for (const [key, values] of Object.entries(SYNONYMS)) {
      if (term.includes(key)) expanded.push(...values);
    }
    for (const [ing, past] of Object.entries(VERB_FORMS)) {
      if (ing === "leading2") continue;
      if (term.includes(ing)) expanded.push(term.split(ing).join(past));
    }
  }
  return [...new Set(expanded)];
}

interface CandidateEvidence {
  id: string;
  text: string;
  /** role ordering, most recent first is 0 */
  recency: number;
  /** skills only count when the skill itself is backed by a work line */
  kind: "role" | "bullet" | "skill" | "project" | "cert";
  /** a skill with no supporting work line is not evidence of anything */
  backed?: boolean;
}

function buildEvidence(profile: CandidateProfile): CandidateEvidence[] {
  const evidence: CandidateEvidence[] = [];
  profile.roles.forEach((role, index) => {
    // Role headers describe scope, not skills, so they are kept separate.
    evidence.push({ id: role.id, text: role.summary ?? "", recency: index, kind: "role" });
    for (const bullet of role.bullets) {
      evidence.push({ id: bullet.id, text: bullet.text, recency: index, kind: "bullet" });
    }
  });
  for (const skill of profile.skills) {
    // A listed skill is evidence for its own requirement, provided it came from the resume.
    const backed = skill.provenanceIds.length > 0 || skill.confirmed;
    evidence.push({ id: skill.id, text: skill.name, recency: 99, kind: "skill", backed });
  }
  for (const project of profile.projects) {
    evidence.push({ id: project.id, text: `${project.name} ${project.description}`, recency: 50, kind: "project" });
  }
  for (const cert of profile.certifications) {
    evidence.push({ id: cert.id, text: cert.name, recency: 60, kind: "cert" });
  }
  return evidence;
}

/**
 * A years requirement counts against the timeline only when what follows the
 * duration is generic ("10+ years of software engineering experience"). Anything
 * else - "5+ years Kubernetes" - names a skill that tenure cannot vouch for.
 */
function genericYearsRequirement(text: string): number | null {
  const years = /^\s*(?:at least\s+)?(\d{1,2})\+?\s*(?:-\s*\d{1,2}\s*)?(?:years?|yrs?)\b/i.exec(text);
  if (!years?.[1]) return null;
  const rest = text.slice(years[0].length).trim();
  const genericOnly =
    /^(?:(?:of|in|with)\s+)?(?:professional\s+|relevant\s+|hands-on\s+)?(?:software\s+|full-stack\s+)?(?:engineering\s+|development\s+)?(?:experience|work)?[.,]?$/i.test(
      rest,
    );
  return genericOnly ? Number(years[1]) : null;
}

const GENERIC_WORDS = new Set([
  "experience", "experienced", "years", "year", "strong", "deep", "background", "working",
  "knowledge", "ability", "skills", "skill", "familiarity", "including", "preferred", "plus",
  "must", "have", "has", "with", "in", "of", "and", "or", "a", "an", "the", "to", "for",
  "using", "build", "building", "track", "record", "proven", "demonstrated", "solid",
]);

/**
 * Significant words of a requirement, stemmed. A requirement is covered when most of
 * these appear in a candidate evidence line, which tolerates normal phrasing
 * differences without matching on a single shared keyword.
 */
function requirementTerms(req: Requirement): { words: string[]; synonyms: string[] } {
  const text = `${req.text} ${req.keywords.join(" ")}`.toLowerCase();
  const rawWords = [
    ...new Set(
      text.split(/[^a-z0-9+#.]+/).filter((w) => w.length > 2 && !GENERIC_WORDS.has(w)),
    ),
  ];
  const words = [...new Set(rawWords.flatMap((w) => stem(w)))];
  const synonyms: string[] = [];
  for (const term of rawWords) {
    for (const [key, values] of Object.entries(SYNONYMS)) {
      if (term.includes(key)) synonyms.push(...values.flatMap((v) => stem(v)));
    }
    // Tense variants must be derived from the raw word, not the stem.
    for (const [ing, past] of Object.entries(VERB_FORMS)) {
      if (ing === "leading2") continue;
      if (term.includes(ing)) synonyms.push(...stem(term.split(ing).join(past)));
    }
  }
  return { words, synonyms };
}

function evidenceMatchesWords(
  item: CandidateEvidence,
  terms: { words: string[]; synonyms: string[] },
): boolean {
  const haystack = normalize(item.text);
  if (!haystack) return false;
  const haystackWords = new Set(haystack.split(" ").flatMap((w) => stem(w)));
  if (terms.words.length === 0) return false;
  // Single-token skills must match a whole word: "Go" must not match "going-live".
  const wordHits = terms.words.filter((w) => haystackWords.has(w)).length;
  const synonymHit = terms.synonyms.some((s) => {
    if (s.includes(" ")) return haystack.includes(s);
    // Multi-letter synonyms also need whole-word equality for the same reason.
    return haystackWords.has(s);
  });
  // Short terms (<= 3 chars) are too ambiguous to satisfy a requirement on their own.
  const distinctiveHits = terms.words.filter((w) => w.length > 3 && haystackWords.has(w)).length;
  if (distinctiveHits === 0 && !synonymHit) return false;
  const hits = wordHits + (synonymHit ? 2 : 0);
  const needed = Math.max(1, Math.ceil(terms.words.length * 0.5));
  return hits >= needed;
}

function matchRequirement(req: Requirement, evidence: CandidateEvidence[], profile: CandidateProfile): CoverageEntry {
  const terms = requirementTerms(req);
  const matched: string[] = [];
  let metricMatches = 0;
  for (const item of evidence) {
    if (item.kind === "skill" && !item.backed) continue;
    if (!evidenceMatchesWords(item, terms)) continue;
    if (!matched.includes(item.id)) matched.push(item.id);
    if (/\d/.test(item.text)) metricMatches += 1;
  }

  // Generic tenure requirements are satisfied by the timeline. Skill-specific
  // "N years of X" requirements still need actual evidence of X.
  const requiredYears = genericYearsRequirement(req.text);
  const experienceYears = totalExperienceYears(profile);
  if (requiredYears !== null && experienceYears >= requiredYears) {
    for (const role of profile.roles) if (!matched.includes(role.id)) matched.push(role.id);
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
