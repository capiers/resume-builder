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
    title: existing?.title ?? parsed.title,
    organization: existing?.organization ?? parsed.organization,
    location: existing?.location ?? parsed.location,
    // A confirmed role's details came from the user, so a later re-import must not
    // silently revert a corrected title, employer, or date span.
    dates: existing?.confirmed && existing.dates ? existing.dates : parsed.dates ? { start: parsed.dates.start, end: parsed.dates.end } : existing?.dates,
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
  /**
   * "interview" (default) keeps the existing identity, because an answer is one field at a time
   * and must not restate the whole person.
   *
   * "import" lets the document win instead. A resume the user explicitly imported is the
   * authority on who it belongs to — importing Stacy's CV into Craig's profile must not keep
   * producing Craig. Fields the document lacks still fall back to the existing profile.
   */
  identitySource?: "interview" | "import";
}): { profile: CandidateProfile; questions: OpenQuestion[] } {
  const base = input.existing ?? emptyProfile();
  const imported = input.identitySource === "import";
  /**
   * Import: the document defines the person.
   *
   * This replaces the saved value rather than filling only the blanks. An imported resume is
   * the authority on who the profile is about, so importing one person's CV into another's
   * profile must not leave the second person's phone number attached — a resume sent out with
   * the wrong contact details is worse than a field being empty, and the interview already asks
   * for anything missing.
   *
   * Interview (the default) keeps the saved value: an answer is one field at a time and must
   * not restate the whole person.
   */
  const pick = (saved: string, parsed: string): string => (imported ? parsed : saved || parsed);
  const now = input.now ?? new Date().toISOString();
  const provenance = [...base.provenance, ...input.parsed.provenance];
  const provById = new Map(provenance.map((p) => [p.id, p]));

  /** Find the provenance record that quotes a given text, exactly or as a substring. */
  function provLookup(quote: string): string | undefined {
    const target = normalize(quote);
    if (!target) return undefined;
    const exact = provenance.find((p) => normalize(p.quote) === target);
    if (exact) return exact.id;
    const partial = provenance.find(
      (p) => normalize(p.quote).includes(target) || target.includes(normalize(p.quote)),
    );
    return partial?.id;
  }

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
    // The skills section heading line is the source for a listed skill.
    const sourceLine =
      input.parsed.provenance.find((p) => normalize(p.quote).includes(key)) ??
      input.parsed.provenance.find((p) => p.quote.length > 0 && normalize(p.quote).split(/[,;]/).some((part) => normalize(part) === key));
    skillMap.set(key, {
      id: `skill.${key.replace(/\s+/g, "-")}`,
      name,
      proficiency: "proficient",
      category: SKILL_CATEGORY(name),
      provenanceIds: sourceLine ? [sourceLine.id] : [],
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
      name: pick(base.identity.name, input.parsed.identity.name),
      headline: pick(base.identity.headline, input.parsed.identity.headline),
      email: pick(base.identity.email, input.parsed.identity.email),
      phone: pick(base.identity.phone, input.parsed.identity.phone),
      location: pick(base.identity.location, input.parsed.identity.location),
      links: imported
        ? [...new Set(input.parsed.identity.links)]
        : [...new Set([...base.identity.links, ...input.parsed.identity.links])],
    },
    summary: pick(base.summary, input.parsed.summary),
    roles,
    // Interview-only merges must not wipe skills either.
    skills: input.parsed.roles.length === 0 ? base.skills : [...skillMap.values()],
    education: profileEducation(base, input.parsed, provLookup),
    certifications: mergeCertifications(base, input.parsed, provLookup),
    // Languages survive a re-import and an interview-only merge alike.
    languages: [...new Set([...base.languages, ...(input.parsed.languages ?? [])])],
    awards: [...new Set([...base.awards, ...(input.parsed.awards ?? [])])],
    publications: [...new Set([...base.publications, ...(input.parsed.publications ?? [])])],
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

/** Education and certifications must cite their own line, never an unrelated record. */
function profileEducation(
  base: CandidateProfile,
  parsed: ParsedResume,
  provLookup: (quote: string) => string | undefined,
): CandidateProfile["education"] {
  const existing = [...base.education];
  for (const edu of parsed.education) {
    const dup = existing.some(
      (e) => normalize(e.credential) === normalize(edu.credential) && normalize(e.institution) === normalize(edu.institution),
    );
    if (dup) continue;
    const provIds = [edu.raw, edu.credential, edu.institution]
      .map((quote) => (quote ? provLookup(quote) : undefined))
      .filter((id): id is string => Boolean(id));
    if (provIds.length === 0) continue;
    existing.push({
      id: `edu.${existing.length + 1}`,
      credential: edu.credential,
      institution: edu.institution,
      provenanceIds: [...new Set(provIds)],
    });
  }
  return existing;
}

function mergeCertifications(
  base: CandidateProfile,
  parsed: ParsedResume,
  provLookup: (quote: string) => string | undefined,
): CandidateProfile["certifications"] {
  const existing = [...base.certifications];
  for (const name of parsed.certifications) {
    if (existing.some((c) => normalize(c.name) === normalize(name))) continue;
    const provId = provLookup(name);
    if (!provId) continue;
    existing.push({
      id: `cert.${existing.length + 1}`,
      name,
      year: /\((\d{4})\)/.exec(name)?.[1],
      provenanceIds: [provId],
    });
  }
  return existing;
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

    const identityField =
      answer.targetId === "identity"
        ? "name"
        : answer.targetId.startsWith("identity.")
          ? answer.targetId.slice("identity.".length)
          : null;
    if (identityField && (identityField === "name" || identityField === "email" || identityField === "headline" || identityField === "location")) {
      // The UI sends free text rather than structured facts, so the typed answer is
      // the value. Trailing punctuation is trimmed so "Jordan Ellis." is a clean name.
      const typed = answer.answer.trim().replace(/^["']|["'.]+$/g, "").trim();
      const value = (answer.facts[identityField] ?? typed) || "";
      if (value) {
        // An explicit fact always wins; free text only fills a field that is empty,
        // so one answer cannot silently overwrite another.
        if (answer.facts[identityField] || !next.identity[identityField]) {
          next.identity[identityField] = value;
        }
      }
      next.updatedAt = now;
      continue;
    }

    // The from-scratch interview can create the first role and skill set, because
    // there is no parsed document to attach those answers to.
    if (answer.targetId === "role.new.1") {
      const text = answer.answer.trim();
      const match = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(text);
      const title = match?.[1]?.trim() || text;
      const organization = match?.[2]?.trim() || "";
      const already = next.roles.find(
        (r) => normalize(r.title) === normalize(title) && normalize(r.organization) === normalize(organization),
      );
      if (!already) {
        next.roles.push({
          id: "role.manual.1",
          title,
          organization,
          bullets: [],
          skills: [],
          provenanceIds: [provId],
          confirmed: true,
        });
      }
      next.updatedAt = now;
      continue;
    }

    if (answer.targetId === "skills.new") {
      const names = answer.answer
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 1 && s.length < 40);
      for (const name of names) {
        const key = normalize(name);
        if (next.skills.some((s) => normalize(s.name) === key)) continue;
        next.skills.push({
          id: `skill.${key.replace(/\s+/g, "-")}`,
          name,
          proficiency: "proficient",
          category: "technical",
          provenanceIds: [provId],
          confirmed: true,
        });
      }
      next.updatedAt = now;
      continue;
    }

    const newBullet = /^role\.new\.(\d+)\.bullet\.(\d+)$/.exec(answer.targetId);
    if (newBullet) {
      const roleId = `role.manual.${newBullet[1]}`;
      const target = next.roles.find((r) => r.id === roleId);
      const text = answer.answer.trim();
      if (target && text) {
        const isNew = !target.bullets.some((b) => normalize(b.text) === normalize(text));
        if (isNew) {
          target.bullets.push({
            id: `${roleId}.mb${target.bullets.length + 1}`,
            text,
            hasMetric: /\d/.test(text),
            provenanceIds: [provId],
            vague: false,
            confirmed: true,
          });
        }
      }
      next.updatedAt = now;
      continue;
    }

    // Bullet-level answer: the answer becomes an additional citable source for that
    // bullet, so any number in the answer is grounded in the answer's own quote.
    const bulletOwner = next.roles.find((r) => r.bullets.some((b) => b.id === answer.targetId));
    if (bulletOwner) {
      const bullet = bulletOwner.bullets.find((b) => b.id === answer.targetId)!;
      bullet.provenanceIds = [...new Set([...bullet.provenanceIds, provId])];
      const replacement = answer.facts.text;
      if (replacement && replacement.trim().length > 3) {
        // The user supplied the full line; use it verbatim and cite their answer.
        bullet.text = replacement.trim();
        bullet.hasMetric = /\d/.test(replacement);
      } else if (answer.facts.metric) {
        // A bare metric enriches the existing line; it never replaces it.
        const metric = answer.facts.metric.trim();
        if (metric && !normalize(bullet.text).includes(normalize(metric))) {
          bullet.text = `${bullet.text.replace(/[.\s]+$/, "")} (${metric})`;
        }
        bullet.hasMetric = true;
      } else if (!bullet.hasMetric && /\d/.test(answer.answer) && answer.answer.length <= 400 && answer.answer.split(/\s+/).length >= 5) {
        // A typed answer that states a full result becomes the bullet, cited from the answer.
        bullet.text = answer.answer.trim();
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
      // An answer that only corrects metadata must never become an achievement bullet.
      const isMetadataAnswer = Boolean(answer.facts.dates || answer.facts.title || answer.facts.organization);
      if (answer.facts.addBullet === "true" || (answer.facts.addBullet === undefined && !isMetadataAnswer)) {
        const isNew = !role.bullets.some((b) => normalize(b.text) === normalize(answer.answer));
        const looksLikeAchievement = /\d/.test(answer.answer) || answer.answer.split(/\s+/).length >= 8;
        if (isNew && looksLikeAchievement) {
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

    // Skill answer: only an affirmative answer confirms a skill. A denial removes it.
    const skillKey = normalize(answer.facts.skill ?? answer.targetId);
    const skill = next.skills.find((s) => normalize(s.name) === skillKey || s.id === answer.targetId);
    if (skill) {
      const verdict = skillVerdict(answer.answer, answer.facts.confirmed);
      if (verdict === "denied") {
        next.skills = next.skills.filter((s) => s.id !== skill.id);
      } else if (verdict === "affirmed") {
        skill.provenanceIds = [...new Set([...skill.provenanceIds, provId])];
        skill.confirmed = true;
        if (answer.facts.proficiency === "expert" || answer.facts.proficiency === "familiar") {
          skill.proficiency = answer.facts.proficiency;
        }
      } else {
        // Ambiguous answer: record it as evidence but keep the skill unconfirmed.
        skill.provenanceIds = [...new Set([...skill.provenanceIds, provId])];
        skill.confirmed = false;
      }
      next.updatedAt = now;
    }
  }
  return CandidateProfileSchema.parse(next);
}

const DENIAL_RE =
  /\b(never|not used|have not|haven't|haven't|no experience|without|didn't|did not|do not|don't|cannot|can't|unfamiliar|no knowledge)\b/i;
const AFFIRM_RE =
  /\b(yes|used|worked with|built|shipped|wrote|led|maintained|expert|proficient|familiar|daily|extensively|years?)\b/i;

/**
 * Decide whether an interview answer affirms or denies a skill. Denials win over
 * affirmations when both appear ("I used it once, but never for production").
 */
export function skillVerdict(answer: string, explicit?: string): "affirmed" | "denied" | "ambiguous" {
  if (explicit === "false") return "denied";
  if (explicit === "true") return "affirmed";
  if (DENIAL_RE.test(answer)) return "denied";
  if (AFFIRM_RE.test(answer)) return "affirmed";
  return "ambiguous";
}

function collectQuestions(profile: CandidateProfile): OpenQuestion[] {
  const questions: OpenQuestion[] = [];
  let n = 0;
  // Question ids must be stable across merges so a later answer cannot overwrite
  // an earlier one's provenance record. Base the suffix on the target entity.
  const add = (q: Omit<OpenQuestion, "id">) => {
    n += 1;
    // Ids are derived from the entity and gap kind, never from list position, so an
    // answer recorded for `role1.metric` stays distinct from `role2.metric`.
    const entity = q.targetId.replace(/[^a-zA-Z0-9]+/g, "");
    const id = `${q.kind}-${entity}`;
    if (questions.some((existing) => existing.id === id)) return;
    questions.push({ ...q, id });
    void n;
  };

  if (!profile.identity.name) {
    add({
      kind: "missing_contact",
      question: "What name should appear at the top of your resume?",
      gain: 0.95,
      targetId: "identity",
    });
  }

  // A profile started from scratch has no resume behind it, so the first round has
  // to gather the backbone: contact details and the most recent role.
  if (profile.roles.length === 0 && profile.provenance.length === 0) {
    if (!profile.identity.email) {
      add({
        kind: "missing_contact",
        question: "What email address should employers use to reach you?",
        gain: 0.9,
        targetId: "identity.email",
      });
    }
    add({
      kind: "missing_ownership",
      question:
        "What is the most recent job title you have held, and where did you hold it? Answer as 'Title at Employer'.",
      gain: 0.94,
      targetId: "role.new.1",
      context: "Your most recent role",
    });
    add({
      kind: "missing_scope",
      question:
        "What did you achieve in that role? One line, starting with an action verb and including a number if you can.",
      gain: 0.9,
      targetId: "role.new.1.bullet.1",
      context: "Your most recent role",
    });
    add({
      kind: "missing_skill_evidence",
      question: "Which three skills or tools are you strongest with?",
      gain: 0.75,
      targetId: "skills.new",
      context: "Skills",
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
