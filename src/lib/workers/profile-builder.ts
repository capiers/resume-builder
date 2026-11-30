import {
  CandidateProfileSchema,
  type CandidateProfile,
  type InterviewAnswer,
  type OpenQuestion,
  type Role,
} from "../schemas/profile";
import type { ParsedResume, ParsedRole } from "./resume-parser";
import { rangeToLabel } from "../ingest/text";

function emptyProfile(id = "profile"): CandidateProfile {
  return CandidateProfileSchema.parse({
    id,
    version: 1,
    updatedAt: new Date(0).toISOString(),
    identity: {},
  });
}

function monthValue(v: string | undefined): number {
  if (!v || v === "present") return Number.MAX_SAFE_INTEGER;
  const [y, m] = v.split("-");
  return Number(y) * 12 + Number(m ?? 1);
}

function toRole(parsed: ParsedRole, existing?: Role): Role {
  return {
    id: existing?.id ?? parsed.id,
    title: parsed.title,
    organization: parsed.organization,
    location: parsed.location,
    dates: parsed.dates ? { start: parsed.dates.start, end: parsed.dates.end } : existing?.dates,
    summary: existing?.summary,
    skills: existing?.skills ?? [],
    confirmed: existing?.confirmed ?? false,
    provenanceIds: existing ? [...new Set([...existing.provenanceIds, parsed.provenanceId])] : [parsed.provenanceId],
    bullets: parsed.bullets.map((b) => {
      const prior = existing?.bullets.find((eb) => normalize(eb.text) === normalize(b.text));
      return {
        id: prior?.id ?? b.id,
        text: b.text,
        hasMetric: b.hasMetric,
        vague: b.vagueReasons.length > 0,
        provenanceIds: prior ? [...new Set([...prior.provenanceIds, b.provenanceId])] : [b.provenanceId],
        confirmed: prior?.confirmed ?? false,
      };
    }),
  };
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const SKILL_CATEGORY = (name: string): "technical" | "domain" | "leadership" | "tool" | "other" => {
  const t = name.toLowerCase();
  if (/(react|typescript|python|go|rust|java|kafka|postgres|kubernetes|aws|terraform|graphql)/.test(t)) return "technical";
  if (/(fintech|payments|compliance|healthcare|ledger)/.test(t)) return "domain";
  if (/(leadership|mentoring|management)/.test(t)) return "leadership";
  if (/(jira|figma|excel|salesforce|datadog)/.test(t)) return "tool";
  return "technical";
};

/** Merge a parse into an existing profile without dropping confirmed facts. */
export function buildProfile(input: {
  parsed: ParsedResume;
  existing?: CandidateProfile;
  answers?: InterviewAnswer[];
  now?: string;
}): { profile: CandidateProfile; questions: OpenQuestion[] } {
  const base = input.existing ?? emptyProfile();
  const now = input.now ?? new Date().toISOString();
  const provenance = [...base.provenance, ...input.parsed.provenance];
  const provById = new Map(provenance.map((p) => [p.id, p]));

  const roles: Role[] = [];
  if (input.parsed.roles.length === 0) {
    // Interview-only update (or a parse that found no roles): keep what the profile already has.
    roles.push(...base.roles);
  } else {
    for (const parsed of input.parsed.roles) {
      const sameRole = base.roles.find(
        (r) =>
          normalize(r.title) === normalize(parsed.title) &&
          normalize(r.organization) === normalize(parsed.organization),
      );
      roles.push(toRole(parsed, sameRole));
    }
    // keep manually-confirmed roles that this parse did not produce
    for (const existing of base.roles) {
      if (existing.confirmed && !roles.some((r) => r.id === existing.id) && !input.parsed.roles.some((p) => sameOrg(p, existing))) {
        roles.push(existing);
      }
    }
  }

  const skillMap = new Map<string, CandidateProfile["skills"][number]>();
  for (const skill of base.skills) skillMap.set(normalize(skill.name), skill);
  for (const name of input.parsed.skills) {
    const key = normalize(name);
    if (!key || skillMap.has(key)) continue;
    skillMap.set(key, {
      id: `skill.${key.replace(/\s+/g, "-")}`,
      name,
      proficiency: "proficient",
      category: SKILL_CATEGORY(name),
      provenanceIds: [],
      confirmed: false,
    });
  }

  const profile = CandidateProfileSchema.parse({
    ...base,
    id: base.id,
    // A brand-new profile is version 1; any update to an existing profile bumps it.
    version: input.existing ? base.version + 1 : 1,
    updatedAt: now,
    identity: {
      name: base.identity.name || input.parsed.identity.name,
      headline: base.identity.headline || input.parsed.identity.headline,
      email: base.identity.email || input.parsed.identity.email,
      phone: base.identity.phone || input.parsed.identity.phone,
      location: base.identity.location || input.parsed.identity.location,
      links: [...new Set([...base.identity.links, ...input.parsed.identity.links])],
    },
    summary: base.summary || input.parsed.summary,
    roles,
    // Interview-only merges must not wipe skills either.
    skills: input.parsed.roles.length === 0 ? base.skills : [...skillMap.values()],
    education: profileEducation(base, input.parsed),
    certifications: mergeCertifications(base, input.parsed),
    domainContext: base.domainContext,
    preferences: base.preferences,
    unverifiedClaims: base.unverifiedClaims,
    provenance: [...new Map(provenance.map((p) => [p.id, p])).values()],
  });

  const withAnswers = applyAnswers(profile, input.answers ?? [], provById, now);
  const questions = rankQuestions(collectQuestions(withAnswers), withAnswers);
  return { profile: withAnswers, questions };
}

function sameOrg(parsed: ParsedRole, role: Role): boolean {
  return normalize(parsed.organization) === normalize(role.organization);
}

function profileEducation(base: CandidateProfile, parsed: ParsedResume): CandidateProfile["education"] {
  const existing = [...base.education];
  for (const edu of parsed.education) {
    const dup = existing.some(
      (e) => normalize(e.credential) === normalize(edu.credential) && normalize(e.institution) === normalize(edu.institution),
    );
    if (dup) continue;
    const prov = parsed.provenance.find((p) => p.quote.includes(edu.raw.slice(0, Math.min(24, edu.raw.length))));
    existing.push({
      id: `edu.${existing.length + 1}`,
      credential: edu.credential,
      institution: edu.institution,
      provenanceIds: prov ? [prov.id] : parsed.provenance.length ? [parsed.provenance[parsed.provenance.length - 1]!.id] : [],
    });
  }
  return existing.filter((e) => e.provenanceIds.length > 0);
}

function mergeCertifications(base: CandidateProfile, parsed: ParsedResume): CandidateProfile["certifications"] {
  const existing = [...base.certifications];
  for (const name of parsed.certifications) {
    if (existing.some((c) => normalize(c.name) === normalize(name))) continue;
    const prov = parsed.provenance[parsed.provenance.length - 1];
    existing.push({
      id: `cert.${existing.length + 1}`,
      name,
      year: /\((\d{4})\)/.exec(name)?.[1],
      provenanceIds: prov ? [prov.id] : [],
    });
  }
  return existing.filter((c) => c.provenanceIds.length > 0);
}

/**
 * Interview answers become first-class facts: each answer is recorded as a
 * `user_answer` provenance item and attached to the entity it enriches.
 */
function applyAnswers(
  profile: CandidateProfile,
  answers: InterviewAnswer[],
  _provById: Map<string, { id: string }>,
  now: string,
): CandidateProfile {
  if (!answers.length) return profile;
  const next: CandidateProfile = structuredClone(profile);
  for (const answer of answers) {
    const provId = `pv-answer-${answer.questionId}`;
    if (!next.provenance.some((p) => p.id === provId)) {
      next.provenance.push({
        id: provId,
        sourceType: "user_answer",
        sourceRef: answer.questionId,
        quote: answer.answer,
        confidence: 1,
      });
    }

    if (answer.targetId === "identity") {
      if (answer.facts.name) next.identity.name = answer.facts.name;
      if (answer.facts.headline) next.identity.headline = answer.facts.headline;
      if (answer.facts.email) next.identity.email = answer.facts.email;
      if (answer.facts.location) next.identity.location = answer.facts.location;
      next.updatedAt = now;
      continue;
    }

    // Bullet-level answer: the answer adds evidence to that specific bullet.
    const bulletOwner = next.roles.find((r) => r.bullets.some((b) => b.id === answer.targetId));
    if (bulletOwner) {
      const bullet = bulletOwner.bullets.find((b) => b.id === answer.targetId)!;
      bullet.provenanceIds = [...new Set([...bullet.provenanceIds, provId])];
      if (answer.facts.text) {
        bullet.text = answer.facts.text;
        bullet.hasMetric = /\d/.test(answer.facts.text);
      } else if (answer.facts.metric) {
        bullet.text = `${bullet.text.replace(/\s*\(.*?\)\s*$/, "")} (${answer.facts.metric})`;
        bullet.hasMetric = true;
      }
      bullet.vague = false;
      bullet.confirmed = true;
      next.updatedAt = now;
      continue;
    }

    // Role-level answer: dates, title/org corrections, or an extra achievement.
    const role = next.roles.find((r) => r.id === answer.targetId);
    if (role) {
      if (answer.facts.dates) {
        const [start, end] = answer.facts.dates.split("|");
        if (start) role.dates = { start: start.trim(), end: (end ?? "present").trim() || "present" };
      }
      if (answer.facts.title) role.title = answer.facts.title;
      if (answer.facts.organization) role.organization = answer.facts.organization;
      if (answer.facts.addBullet === "true" || answer.facts.addBullet === undefined) {
        const isNew = !role.bullets.some((b) => normalize(b.text) === normalize(answer.answer));
        if (isNew && !answer.facts.dates && !answer.facts.title) {
          role.bullets.push({
            id: `${role.id}.answer.${role.bullets.length + 1}`,
            text: answer.answer.trim(),
            hasMetric: /\d/.test(answer.answer),
            provenanceIds: [provId],
            vague: false,
            confirmed: true,
          });
        }
      }
      role.confirmed = true;
      next.updatedAt = now;
      continue;
    }

    // Skill answer: confirm the skill and attach evidence.
    const skillKey = normalize(answer.facts.skill ?? answer.targetId);
    const skill = next.skills.find((s) => normalize(s.name) === skillKey || s.id === answer.targetId);
    if (skill) {
      skill.provenanceIds = [...new Set([...skill.provenanceIds, provId])];
      skill.confirmed = answer.facts.confirmed !== "false";
      if (answer.facts.proficiency === "expert" || answer.facts.proficiency === "familiar") {
        skill.proficiency = answer.facts.proficiency;
      }
      next.updatedAt = now;
    }
  }
  return CandidateProfileSchema.parse(next);
}

function collectQuestions(profile: CandidateProfile): OpenQuestion[] {
  const questions: OpenQuestion[] = [];
  let n = 0;
  const add = (q: Omit<OpenQuestion, "id">) => {
    n += 1;
    questions.push({ ...q, id: `q${n}` });
  };

  if (!profile.identity.name) {
    add({
      kind: "missing_contact",
      question: "What name should appear at the top of your resume?",
      gain: 0.9,
      targetId: "identity",
    });
  }

  for (const role of profile.roles) {
    const roleId = role.id;
    const range = role.dates ? rangeToLabel(role.dates.start, role.dates.end) : "undated";
    if (!role.dates) {
      add({
        kind: "missing_dates",
        question: `What were your start and end dates at ${role.organization}? (format: YYYY-MM - YYYY-MM or present)`,
        gain: 0.95,
        targetId: roleId,
        context: role.title,
      });
    }
    const vague = role.bullets.filter((b) => b.vague);
    for (const bullet of vague.slice(0, 2)) {
      const metricGap = !bullet.hasMetric;
      add({
        kind: metricGap ? "missing_metric" : "missing_scope",
        question: metricGap
          ? `At ${role.organization} (${range}), you wrote "${trim(bullet.text)}". What measurable result did this produce - a percentage, dollar amount, volume, or time saved?`
          : `At ${role.organization} (${range}), "${trim(bullet.text)}" describes a duty rather than an outcome. What changed because of your work, and how large was the scope?`,
        gain: 0.8,
        targetId: bullet.id,
        context: bullet.text,
      });
    }
    if (/not detected/.test(role.title)) {
      add({
        kind: "missing_ownership",
        question: `What was your job title at ${role.organization}, and did you lead people or work as an individual contributor?`,
        gain: 0.92,
        targetId: roleId,
        context: role.organization,
      });
    }
    const noMetric = role.bullets.filter((b) => !b.hasMetric && !b.vague);
    if (role.bullets.length > 0 && role.bullets.every((b) => !b.hasMetric) && noMetric.length > 0) {
      add({
        kind: "missing_metric",
        question: `None of your bullets at ${role.organization} include a number. What scale applied to your work there - users, revenue, team size, or latency?`,
        gain: 0.7,
        targetId: roleId,
        context: role.title,
      });
    }
    const unquantified = noMetric.filter((b) => b.hasMetric === false).slice(0, 1)[0];
    if (role.bullets.some((b) => b.hasMetric) && unquantified) {
      add({
        kind: "missing_scope",
        question: `At ${role.organization}, "${trim(unquantified.text)}" has no scale attached. How many people, systems, or customers did it affect?`,
        gain: 0.6,
        targetId: unquantified.id,
        context: unquantified.text,
      });
    }
  }

  // timeline reconciliation: overlapping employment
  const dated = profile.roles.filter((r) => r.dates);
  for (let i = 0; i < dated.length; i += 1) {
    for (let j = i + 1; j < dated.length; j += 1) {
      const a = dated[i]!;
      const b = dated[j]!;
      if (!a.dates || !b.dates) continue;
      const aStart = monthValue(a.dates.start);
      const aEnd = monthValue(a.dates.end);
      const bStart = monthValue(b.dates.start);
      const bEnd = monthValue(b.dates.end);
      if (aStart <= bEnd && bStart <= aEnd) {
        add({
          kind: "contradiction",
          question: `Your dates at ${a.organization} (${rangeToLabel(a.dates.start, a.dates.end)}) overlap with ${b.organization} (${rangeToLabel(b.dates.start, b.dates.end)}). Were these concurrent, and how should each be shown?`,
          gain: 0.85,
          targetId: a.id,
        });
      }
    }
  }

  for (const skill of profile.skills.filter((s) => !s.confirmed).slice(0, 3)) {
    add({
      kind: "missing_skill_evidence",
      question: `Where did you use ${skill.name}, and what did you build with it?`,
      gain: 0.55,
      targetId: skill.id,
      context: skill.name,
    });
  }

  return questions;
}

function trim(text: string, max = 120): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}...`;
}

/** Rank by information gain, de-duplicate near-identical prompts, keep the batch focused. */
export function rankQuestions(questions: OpenQuestion[], _profile: CandidateProfile, batchSize = 5): OpenQuestion[] {
  const seen = new Set<string>();
  const unique: OpenQuestion[] = [];
  for (const q of questions) {
    const key = normalize(q.question).slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(q);
  }
  return unique.sort((a, b) => b.gain - a.gain).slice(0, batchSize);
}

export function nextQuestionBatch(profile: CandidateProfile, batchSize = 5): OpenQuestion[] {
  return rankQuestions(collectQuestions(profile), profile, batchSize);
}

export { emptyProfile };
