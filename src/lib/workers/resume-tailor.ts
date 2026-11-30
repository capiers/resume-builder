import type { CandidateProfile, Role } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import type { CritiqueReport } from "../schemas/critique";
import {
  TailoredResumeSchema,
  type TailoredResume,
  type TailoredBullet,
  type ProvenanceMapEntry,
} from "../schemas/tailored";
import { buildCoverage, scoreBulletRelevance } from "./coverage";
import { rangeToLabel } from "../ingest/text";

export interface TailorOptions {
  targetLength: "one_page" | "two_page" | "full_cv";
  layout: "chronological" | "skills_highlighted";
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

const NUMBER_RE = /\d[\d,.]*\s*(?:%|percent|x\b)?|\$\s?\d[\d,.]*/gi;

function numbersIn(text: string): string[] {
  return (text.match(NUMBER_RE) ?? []).map((n) => n.replace(/[\s,]/g, "").toLowerCase());
}

/**
 * Grounding guard: every number in a generated line must already exist in the
 * profile text it claims to come from. Anything else is dropped, not kept.
 */
export function assertGrounded(
  bullet: { text: string; provenanceIds: string[] },
  sourceQuotes: string[],
): { ok: boolean; offending: string[] } {
  const sourceNumbers = new Set(sourceQuotes.flatMap(numbersIn));
  const offending = numbersIn(bullet.text).filter((n) => !sourceNumbers.has(n));
  return { ok: offending.length === 0 && bullet.provenanceIds.length > 0, offending };
}

function roleRelevance(role: Role, job: JobPostingSpec): number {
  const score = role.bullets.reduce((sum, b) => sum + scoreBulletRelevance(b.text, job).score, 0);
  const titleHit = scoreBulletRelevance(`${role.title} ${role.organization}`, job).score;
  return score + titleHit * 2;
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
  const jobTitle = job.title && !/not detected/.test(job.title) ? job.title.replace(/,\s*.*$/, "") : "";

  const sentences: string[] = [];
  sentences.push(headline.replace(/[.\s]+$/, "") + ".");
  if (orgs.length > 0) {
    sentences.push(`Background across ${listJoin(orgs)}.`);
  }
  if (topBullet) {
    sentences.push(topBullet.replace(/[.\s]+$/, "") + ".");
  }
  if (jobTitle) {
    const phrase = jobTitle.charAt(0).toLowerCase() + jobTitle.slice(1);
    const prefixed = `${/^(senior|staff|principal|lead|junior)/i.test(phrase) ? "" : "senior "}${phrase}`;
    sentences.push(`Targeting ${prefixed.charAt(0).toUpperCase() + prefixed.slice(1)} roles.`);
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
  };
  const notes: string[] = [];
  const dropped: string[] = [];
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));

  const rankedRoles = profile.roles
    .map((role) => ({ role, relevance: roleRelevance(role, job) }))
    .sort((a, b) => b.relevance - a.relevance);
  const maxRelevance = Math.max(1, ...rankedRoles.map((r) => r.relevance));

  const ordered = options.layout === "chronological" ? [...profile.roles] : rankedRoles.map((r) => r.role);

  const budget = BULLET_BUDGET[options.targetLength];
  const chosen: Array<{ role: Role; bullets: Array<{ text: string; provenanceIds: string[]; requirementIds: string[]; sourceBulletId: string }> }> = [];
  let used = 0;

  for (const role of ordered) {
    if (used >= budget) break;
    const scored = role.bullets
      .map((b) => ({ bullet: b, ...scoreBulletRelevance(b.text, job) }))
      .sort((a, b) => b.score - a.score);
    const keep = scored.slice(0, Math.min(scored.length, Math.max(2, Math.ceil(budget / Math.max(ordered.length, 1)))));
    const kept: Array<{ text: string; provenanceIds: string[]; requirementIds: string[]; sourceBulletId: string }> = [];
    for (const { bullet, requirementIds } of keep) {
      if (used >= budget) break;
      const quotes = bullet.provenanceIds.map((id) => provById.get(id)?.quote ?? "").filter(Boolean);
      const text = tighten(bullet.text);
      const guard = assertGrounded({ text, provenanceIds: bullet.provenanceIds }, quotes.length ? quotes : [bullet.text]);
      if (!guard.ok) {
        dropped.push(
          `${bullet.text.slice(0, 70)}${guard.offending.length ? ` (unsupported: ${guard.offending.join(", ")})` : " (no provenance)"}`,
        );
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
    })),
  }));

  const topBullet = roles.flatMap((r) => r.bullets).find((b) => /\d/.test(b.text))?.text;
  const summary = summarize(profile, topBullet, job);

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
  if (options.targetLength === "one_page" && used > 0 && used >= budget) {
    notes.push(`Trimmed to ${budget} bullets to stay within a one-page budget.`);
  }

  const provenanceMap: ProvenanceMapEntry[] = [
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
    coverage,
    gaps,
    notes,
  });

  return { resume, provenanceMap, dropped };
}
