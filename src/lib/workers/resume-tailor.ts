import type { CandidateProfile, Role } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import type { CritiqueReport } from "../schemas/critique";
import {
  TailoredResumeSchema,
  type ResumeStyle,
  type TailoredResume,
  type TailoredBullet,
  type ProvenanceMapEntry,
} from "../schemas/tailored";
import { buildCoverage, scoreBulletRelevance } from "./coverage";
import { rangeToLabel } from "../ingest/text";

export interface TailorOptions {
  targetLength: "one_page" | "two_page" | "full_cv";
  layout: "chronological" | "skills_highlighted";
  style: ResumeStyle;
}

const BULLET_BUDGET: Record<TailorOptions["targetLength"], number> = {
  one_page: 11,
  two_page: 20,
  full_cv: Number.MAX_SAFE_INTEGER,
};

const WEAK_OPENER = /^(responsible for|worked on|helped|assisted|involved in|participated in|supported|contributed to)\b[\s,:;-]*/i;

const PAST_VERB =
  /^([a-z]+(?:ed|ted|ded|ced|sed|ged|ked|ped|red|ved|zed)|built|led|ran|drove|cut|saved|grew|owned|made|set|held|wrote|chose|won|spoke|taught|began|found|sold|brought|bought|caught|fought|kept|left|lost|met|paid|sent|spent|stood|took|told|thought|understood)\b/i;

/**
 * Deterministic phrasing cleanup. Never introduces a fact: it only removes a
 * duty-style opener and re-capitalizes the existing sentence. If what follows the
 * opener is a noun phrase rather than a verb, the line is left untouched so it
 * never becomes a fragment ("Responsible for the roadmap" must not become "The roadmap").
 */
function tighten(text: string): string {
  const match = WEAK_OPENER.exec(text);
  if (!match) return text;
  const rest = text.slice(match[0].length).trim();
  if (!rest || !PAST_VERB.test(rest)) return text;
  const capitalized = rest.charAt(0).toUpperCase() + rest.slice(1);
  return capitalized === text ? text : capitalized;
}

const UNIT_CANON: Record<string, string> = {
  "%": "percent",
  percent: "percent",
  pct: "percent",
  x: "x",
  ms: "ms",
  s: "second",
  sec: "second",
  secs: "second",
  second: "second",
  seconds: "second",
  min: "minute",
  mins: "minute",
  minute: "minute",
  minutes: "minute",
  h: "hour",
  hr: "hour",
  hrs: "hour",
  hour: "hour",
  hours: "hour",
  day: "day",
  days: "day",
  week: "week",
  weeks: "week",
  month: "month",
  months: "month",
  year: "year",
  years: "year",
  k: "k",
  m: "m",
  mm: "m",
  bn: "b",
  b: "b",
  billion: "b",
  million: "m",
  engineer: "engineer",
  engineers: "engineer",
  person: "person",
  people: "person",
  user: "user",
  users: "user",
  customer: "customer",
  customers: "customer",
  client: "client",
  clients: "client",
  partner: "partner",
  partners: "partner",
  team: "team",
  teams: "team",
  squad: "squad",
  squads: "squad",
  report: "report",
  reports: "report",
  request: "request",
  requests: "request",
  transaction: "transaction",
  transactions: "transaction",
  call: "call",
  calls: "call",
  account: "account",
  accounts: "account",
  gb: "gb",
  tb: "tb",
  pb: "pb",
};

const UNIT_WORDS = Object.keys(UNIT_CANON).sort((a, b) => b.length - a.length).join("|");

/**
 * Extract value+unit tokens. Unit fidelity matters: "840ms" must not be
 * satisfied by "840" or "840 days", because those are different claims.
 */
export function numbersIn(text: string): string[] {
  const re = new RegExp(
    `(\\$\\s?)?(\\d[\\d,]*(?:\\.\\d+)?)\\s*(-)?\\s?(${UNIT_WORDS})?(?![a-z])`,
    "gi",
  );
  const tokens: string[] = [];
  for (const match of text.matchAll(re)) {
    const isCurrency = Boolean(match[1]);
    const value = match[2]!.replace(/,/g, "");
    const unitRaw = (match[4] ?? "").toLowerCase();
    const unit = isCurrency ? "currency" : unitRaw ? (UNIT_CANON[unitRaw] ?? unitRaw) : "";
    tokens.push(`${isCurrency ? "$" : ""}${value}|${unit}`);
  }
  return tokens;
}

const CONTENT_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "for", "on", "with", "by", "at", "from", "as",
  "across", "into", "over", "that", "this", "which", "while", "using", "via", "than", "then",
  "was", "were", "is", "are", "be", "been", "being", "have", "has", "had", "it", "its", "their",
  "our", "we", "i", "my", "me", "his", "her", "they", "them", "not", "no", "up", "out", "per",
]);

function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9%$.]+/)
    .map((w) => w.replace(/^[.$]+|[.$]+$/g, ""))
    .filter((w) => w.length > 1 && !CONTENT_STOPWORDS.has(w) && !/^\d/.test(w));
}

/**
 * Grounding guard. A generated line passes only when:
 *  1. it carries at least one provenance id,
 *  2. every number+unit token in it appears in a source quote, and
 *  3. every content word either appears in a source quote or is a connective
 *     that the tailor is allowed to add ("background", "targeting").
 *
 * The allowed-connective list is deliberately tiny so paraphrasing cannot smuggle
 * new claims in. Any violation is reported rather than silently dropped.
 */
const ALLOWED_CONNECTIVES = new Set([
  "background", "targeting", "roles", "role", "senior", "engineering", "leader",
]);

export function assertGrounded(
  bullet: { text: string; provenanceIds: string[] },
  sourceQuotes: string[],
): { ok: boolean; offending: string[]; unsupportedWords: string[] } {
  const sourceNumberSet = new Set(sourceQuotes.flatMap(numbersIn));
  const offending = numbersIn(bullet.text).filter((n) => !sourceNumberSet.has(n));

  const sourceWordSet = new Set(sourceQuotes.flatMap(contentWords));
  const unsupportedWords = [
    ...new Set(
      contentWords(bullet.text).filter(
        (w) => !sourceWordSet.has(w) && !ALLOWED_CONNECTIVES.has(w) && !/^\d/.test(w),
      ),
    ),
  ];

  return {
    ok: bullet.provenanceIds.length > 0 && offending.length === 0 && unsupportedWords.length === 0,
    offending,
    unsupportedWords,
  };
}

function roleRelevance(role: Role, job: JobPostingSpec): number {
  const score = role.bullets.reduce((sum, b) => sum + scoreBulletRelevance(b.text, job).score, 0);
  const titleHit = scoreBulletRelevance(`${role.title} ${role.organization}`, job).score;
  return score + titleHit * 2;
}

const ROLE_NOUNS: Array<[RegExp, string]> = [
  [/\bengineering manager\b/i, "engineering manager"],
  [/\b(director)\b/i, "director"],
  [/\bsoftware engineer\b/i, "software engineer"],
  [/\bdata engineer\b/i, "data engineer"],
  [/\b(platform|infrastructure|backend|frontend|full.?stack|security|machine learning|ml|devops|site reliability)\s+engineer\b/i, "$1 engineer"],
  [/\bengineer\b/i, "engineer"],
  [/\bengineering\b/i, "engineering"],
  [/\b(analyst)\b/i, "analyst"],
  [/\b(scientist)\b/i, "scientist"],
  [/\b(designer)\b/i, "designer"],
  [/\b(architect)\b/i, "architect"],
  [/\b(product manager)\b/i, "product manager"],
  [/\b(manager)\b/i, "manager"],
  [/\b(director)\b/i, "director"],
  [/\b(vp|vice president)\b/i, "vice president"],
];

/**
 * Reduce a job title to a role noun that is safe to write in a summary. Anything
 * that is not a recognised role word yields nothing, which is better than emitting
 * a title that might carry compensation or other numbers.
 */
export function jobRoleNoun(job: JobPostingSpec): string {
  const title = job.title ?? "";
  if (!title || /not detected/i.test(title)) return "";
  const cleaned = title
    .replace(/\$\s?\d[\d,.]*\s*(?:[kKmM])?/g, " ")
    .replace(/\d[\d,.]*\s*(?:%|k|m)?/gi, " ")
    .replace(/\b(base|salary|equity|bonus|ote|plus|usd|per year|annually)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const seniority = /^(senior|sr\.?|staff|principal|lead|junior|jr\.?)/i.exec(cleaned)?.[0]?.toLowerCase() ?? "";
  for (const [re, noun] of ROLE_NOUNS) {
    if (re.test(cleaned)) {
      const base = noun.includes("$1")
        ? noun.replace("$1", (re.exec(cleaned)?.[1] ?? "").toLowerCase())
        : noun;
      return `${seniority} ${base}`.toLowerCase().replace(/\s+/g, " ").trim();
    }
  }
  return "";
}

function summarize(
  profile: CandidateProfile,
  topBullet: string | undefined,
  job: JobPostingSpec,
): { text: string; provenanceIds: string[] } {
  const latest = profile.roles[0];
  const headline = profile.identity.headline || latest?.title || "Experienced professional";
  const orgs = profile.roles
    .slice(0, 3)
    .map((r) => r.organization)
    .filter((o) => !/not detected/.test(o));

  const sentences: string[] = [];
  sentences.push(headline.replace(/[.\s]+$/, "") + ".");
  if (orgs.length > 0) {
    sentences.push(`Background across ${listJoin(orgs)}.`);
  }
  if (topBullet) {
    sentences.push(topBullet.replace(/[.\s]+$/, "") + ".");
  }
  const jobRole = jobRoleNoun(job);
  if (jobRole) {
    sentences.push(`Targeting ${jobRole} roles.`);
  }
  const provenanceIds = [...new Set(profile.roles.slice(0, 3).flatMap((r) => r.provenanceIds))];
  return { text: sentences.join(" "), provenanceIds };
}

function listJoin(items: string[]): string {
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** resume_tailor: profile + job -> tailored resume with provenance map and coverage. */
export function tailorResume(input: {
  profile: CandidateProfile;
  job: JobPostingSpec;
  critique?: CritiqueReport;
  options?: Partial<TailorOptions>;
  now?: string;
}): { resume: TailoredResume; provenanceMap: ProvenanceMapEntry[]; dropped: string[] } {
  const { profile, job } = input;
  const options: TailorOptions = {
    targetLength: input.options?.targetLength ?? "one_page",
    layout: input.options?.layout ?? "chronological",
    style: input.options?.style ?? "classic",
  };
  const notes: string[] = [];
  const dropped: string[] = [];
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));

  const rankedRoles = profile.roles
    .map((role) => ({ role, relevance: roleRelevance(role, job) }))
    .sort((a, b) => b.relevance - a.relevance);
  const maxRelevance = Math.max(1, ...rankedRoles.map((r) => r.relevance));

  const ordered = options.layout === "chronological" ? [...profile.roles] : rankedRoles.map((r) => r.role);
  // Skills-highlighted lays out the most job-relevant bullets first inside each role.
  const byRelevanceWithinRole = options.layout === "skills_highlighted";

  const budget = BULLET_BUDGET[options.targetLength];
  const chosen: Array<{ role: Role; bullets: Array<{ text: string; provenanceIds: string[]; requirementIds: string[]; sourceBulletId: string }> }> = [];
  let used = 0;
  // Everything the page budget leaves out is recorded, so a shorter resume never silently
  // discards an achievement the user cannot see went missing.
  const omittedBullets: string[] = [];

  for (const role of ordered) {
    const allBullets = role.bullets;
    if (used >= budget) {
      omittedBullets.push(...allBullets.map((b) => b.text));
      continue;
    }
    const scored = role.bullets
      .map((b) => ({ bullet: b, ...scoreBulletRelevance(b.text, job) }))
      .sort((a, b) => b.score - a.score);
    // Chronological keeps the original order so dates read consistently; the
    // skills-highlighted variant leads with the strongest matches for this role.
    if (!byRelevanceWithinRole) {
      scored.sort((a, b) => a.bullet.id.localeCompare(b.bullet.id, undefined, { numeric: true }));
    }
    const perRoleCap = Math.max(2, Math.ceil(budget / Math.max(ordered.length, 1)));
    const keep = scored.slice(0, Math.min(scored.length, perRoleCap));
    for (const skipped of scored.slice(keep.length)) omittedBullets.push(skipped.bullet.text);
    const kept: Array<{ text: string; provenanceIds: string[]; requirementIds: string[]; sourceBulletId: string }> = [];
    for (const { bullet, requirementIds } of keep) {
      if (used >= budget) {
        omittedBullets.push(bullet.text);
        continue;
      }
      const quotes = bullet.provenanceIds
        .map((id) => provById.get(id)?.quote ?? "")
        .filter(Boolean);
      if (quotes.length === 0) {
        // A bullet with provenance ids pointing at nothing cannot be verified.
        dropped.push(`${bullet.text.slice(0, 70)} (provenance records missing)`);
        continue;
      }
      const text = tighten(bullet.text);
      const guard = assertGrounded({ text, provenanceIds: bullet.provenanceIds }, quotes);
      if (!guard.ok) {
        const reasons = [
          guard.offending.length ? `unsupported numbers: ${guard.offending.join(", ")}` : "",
          guard.unsupportedWords.length ? `unsupported wording: ${guard.unsupportedWords.join(", ")}` : "",
        ].filter(Boolean);
        dropped.push(`${bullet.text.slice(0, 70)} (${reasons.join("; ") || "no provenance"})`);
        continue;
      }
      kept.push({ text, provenanceIds: bullet.provenanceIds, requirementIds, sourceBulletId: bullet.id });
      used += 1;
    }
    if (kept.length > 0) chosen.push({ role, bullets: kept });
  }

  const roles = chosen.map(({ role, bullets }) => ({
    sourceRoleId: role.id,
    title: role.title,
    organization: role.organization,
    location: role.location,
    dates: role.dates ? rangeToLabel(role.dates.start, role.dates.end) : undefined,
    relevance: Math.round((roleRelevance(role, job) / maxRelevance) * 100) / 100,
    bullets: bullets.map((b, i): TailoredBullet => ({
      id: `${role.id}.t${i + 1}`,
      text: b.text,
      sourceBulletIds: [b.sourceBulletId],
      provenanceIds: b.provenanceIds,
      requirementIds: b.requirementIds,
      edited: false,
    })),
    provenanceIds: [],
    edited: false,
  }));

  const topBullet = roles.flatMap((r) => r.bullets).find((b) => /\d/.test(b.text))?.text;

  // The summary is generated text too, so every sentence goes through the same
  // guard. Its sources are the headline, the employer names, and the reused bullet.
  const headline = profile.identity.headline || profile.roles[0]?.title || "";
  const orgs = profile.roles.slice(0, 3).map((r) => r.organization).filter(Boolean);
  const summarySources = [headline, ...orgs].filter(Boolean);
  const bodySentences = [
    headline ? `${headline.replace(/[.\s]+$/, "")}.` : "",
    orgs.length ? `Background across ${listJoin(orgs)}.` : "",
    topBullet ? `${topBullet.replace(/[.\s]+$/, "")}.` : "",
  ].filter(Boolean);

  const summary = summarize(profile, topBullet, job);
  function checkSummary(text: string): boolean {
    if (!text) return false;
    return assertGrounded({ text, provenanceIds: summary.provenanceIds }, [
      summarySources.join(" "),
      ...(topBullet ? [topBullet] : []),
    ]).ok;
  }

  // If the target sentence cannot be traced (for example the posting calls for an
  // "engineer" and the candidate is not one), drop that sentence and keep the rest
  // of the summary rather than blanking it altogether.
  if (!checkSummary(summary.text)) {
    const body = bodySentences.join(" ");
    if (checkSummary(body)) {
      dropped.push("summary: target-role sentence could not be traced");
      summary.text = body;
    } else {
      dropped.push("summary: no sentence could be traced to the profile");
      summary.text = "";
      summary.provenanceIds = [];
    }
  }

  // Skills: keep only skills present in the profile; cite the profile lines that used them.
  const skillProvenance: Record<string, string[]> = {};
  const skills = profile.skills
    .map((s) => {
      const ids = new Set<string>(s.provenanceIds);
      const needle = s.name.toLowerCase();
      for (const role of profile.roles) {
        for (const bullet of role.bullets) {
          if (bullet.text.toLowerCase().includes(needle)) {
            bullet.provenanceIds.forEach((id) => ids.add(id));
          }
        }
      }
      return { skill: s, ids: [...ids] };
    })
    .filter(({ ids, skill }) => ids.length > 0 || skill.confirmed)
    .sort((a, b) => b.ids.length - a.ids.length);
  for (const { skill, ids } of skills) skillProvenance[skill.name] = ids;

  if (profile.skills.length && skills.length === 0) {
    notes.push("No skill had supporting evidence lines; confirm skills during the interview to include them.");
  }

  const coverage = buildCoverage(profile, job);
  const gaps = coverage.entries
    .filter((e) => e.status === "missing")
    .map((e) => ({
      requirementId: e.requirementId,
      requirement: e.requirement,
      prompt: e.missingEvidencePrompt ?? `No evidence for "${e.requirement}".`,
    }));

  if (dropped.length) {
    notes.push(
      `${dropped.length} line(s) were excluded by the grounding guard because they carried numbers not traceable to your profile.`,
    );
  }
  if (options.targetLength !== "full_cv" && omittedBullets.length > 0) {
    const total = profile.roles.reduce((n, r) => n + r.bullets.length, 0);
    notes.push(
      `This ${options.targetLength === "one_page" ? "one-page" : "two-page"} resume carries ${used} of ${total} achievement lines. ${omittedBullets.length} were left out for space; choose a longer length to include them.`,
    );
  }

  const provenanceMap: ProvenanceMapEntry[] = [
    ...(summary.text && summary.provenanceIds.length
      ? [
          {
            lineId: "summary",
            text: summary.text,
            provenance: summary.provenanceIds
              .map((id) => provById.get(id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p))
              .map((p) => ({ id: p.id, sourceType: p.sourceType, sourceRef: p.sourceRef, quote: p.quote })),
            requirementIds: [],
          },
        ]
      : []),
    ...roles.flatMap((r) =>
      r.bullets.map((b) => ({
        lineId: b.id,
        text: b.text,
        provenance: b.provenanceIds
          .map((id) => provById.get(id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map((p) => ({ id: p.id, sourceType: p.sourceType, sourceRef: p.sourceRef, quote: p.quote })),
        requirementIds: b.requirementIds,
      })),
    ),
  ];

  const resume = TailoredResumeSchema.parse({
    id: `resume.${job.id}`,
    createdAt: input.now ?? new Date().toISOString(),
    jobId: job.id,
    profileVersion: profile.version,
    targetLength: options.targetLength,
    layout: options.layout,
    identity: {
      name: profile.identity.name,
      headline: profile.identity.headline,
      email: profile.identity.email,
      phone: profile.identity.phone,
      location: profile.identity.location,
      links: profile.identity.links,
    },
    summary,
    roles,
    skills: skills.map(({ skill }) => skill.name),
    skillProvenance,
    education: profile.education.map((e) => `${e.credential}${e.institution ? `, ${e.institution}` : ""}`),
    certifications: profile.certifications.map((c) => c.name),
    style: options.style,
    // Projects, awards and publications are not tuned per job, but omitting them would
    // quietly drop things the candidate wrote.
    extras: {
      projects: profile.projects.map((p) =>
        [p.name, p.description].filter(Boolean).join(" — "),
      ),
      awards: profile.awards,
      publications: profile.publications,
      languages: profile.languages,
    },
    omitted: {
      bullets: omittedBullets.length,
      roles: Math.max(0, profile.roles.length - roles.length),
      totalBullets: profile.roles.reduce((n, r) => n + r.bullets.length, 0),
      totalRoles: profile.roles.length,
    },
    coverage,
    gaps,
    notes,
  });

  return { resume, provenanceMap, dropped };
}
