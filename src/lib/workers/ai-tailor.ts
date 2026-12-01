import { z } from "zod";
import { completeJson, type ModelTelemetry } from "../ai/openrouter";
import type { CandidateProfile } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import type { CritiqueReport } from "../schemas/critique";
import { numbersIn } from "./resume-tailor";
import type { ProvenanceMapEntry, TailoredResume, TailoredBullet, TailoredRole } from "../schemas/tailored";
import { TailoredResumeSchema } from "../schemas/tailored";
import { buildCoverage } from "./coverage";
import { rangeToLabel } from "../ingest/text";
import { loadContacts } from "../privacy/vault";
import type { TailorOptions } from "./resume-tailor";

/**
 * resume_tailor (LLM + deterministic grounding guard).
 *
 * Unlike the deterministic critic's rewrites, tailoring is *supposed* to rephrase at
 * length, so a word-for-word guard would reject every good rewrite. The guard here is
 * fact-level instead: every number in a generated line must exist in that line's source
 * quote (unit-aware), and any tool, employer or credential the model introduces must
 * appear somewhere in the profile. Anything else is discarded and reported.
 */

const LlmTailorSchema = z.object({
  summary: z.string().default(""),
  roles: z
    .array(
      z.object({
        roleId: z.string(),
        bullets: z.array(
          z.object({
            sourceBulletIds: z.array(z.string()).min(1),
            text: z.string(),
          }),
        ),
      }),
    )
    .default([]),
  skillOrder: z.array(z.string()).default([]),
});

const SYSTEM = `You rewrite a candidate's resume for one specific job. You are an expert technical resume writer.

Hard rules, non-negotiable:
- You may rephrase, reorder, tighten and change verbs. You may NOT invent, exaggerate, or add any fact.
- Every number that appears in your output must appear verbatim in the source bullets you were given for that line.
- Do not add tools, technologies, employers, job titles, certifications or metrics that are not already in the profile.
- Keep bullets in past tense and start with an action verb where the original allows it.
- Each output bullet must cite the source bullet id(s) it was written from.`;

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function profileForPrompt(profile: CandidateProfile): string {
  const provById = new Map(profile.provenance.map((p) => [p.id, p]));
  const roles = profile.roles.map((role) => {
    const dates = role.dates ? `${role.dates.start} to ${role.dates.end}` : "undated";
    const bullets = role.bullets.map((b) => {
      const quotes = b.provenanceIds.map((id) => provById.get(id)?.quote).filter((q): q is string => Boolean(q));
      return `  - id=${b.id} :: ${b.text}\n    quote: "${quotes.join(" | ") || b.text}"`;
    });
    return [
      `ROLE id=${role.id} "${role.title}" @ "${role.organization}" (${dates})`,
      ...bullets,
    ].join("\n");
  });
  return [
    `NAME: ${profile.identity.name}`,
    `HEADLINE: ${profile.identity.headline || "(none)"}`,
    `SUMMARY: ${profile.summary || "(none)"}`,
    `SKILLS: ${profile.skills.map((s) => s.name).join(", ") || "(none)"}`,
    "ROLES AND SOURCE BULLETS:",
    ...(roles.length ? roles : ["(no roles)"]),
  ].join("\n");
}

function jobForPrompt(job: JobPostingSpec): string {
  return [
    `TITLE: ${job.title}`,
    `COMPANY: ${job.company || "(not stated)"}`,
    `SENIORITY: ${job.seniority}`,
    "MUST-HAVES:",
    ...(job.mustHaves.length ? job.mustHaves.map((r) => `  - ${r.text}`) : ["  (none)"]),
    "NICE-TO-HAVES:",
    ...(job.niceToHaves.length ? job.niceToHaves.map((r) => `  - ${r.text}`) : ["  (none)"]),
    "RESPONSIBILITIES:",
    ...(job.responsibilities.length ? job.responsibilities.map((r) => `  - ${r}`) : ["  (none)"]),
    `DOMAIN KEYWORDS: ${job.domainKeywords.join(", ") || "(none)"}`,
  ].join("\n");
}

const BULLET_BUDGET: Record<TailorOptions["targetLength"], number> = {
  one_page: 11,
  two_page: 20,
  full_cv: Number.MAX_SAFE_INTEGER,
};

/**
 * Terms a resume must not acquire from the job ad: capitalised words mid-sentence
 * (tools, products, vendors), and well-known technology names. Ordinary verbs and
 * adjectives are ignored because rephrasing is the point of tailoring.
 */
const KNOWN_TECH = new Set([
  "rust", "graphql", "kubernetes", "docker", "terraform", "kafka", "aws", "gcp", "azure",
  "postgres", "postgresql", "mysql", "mongodb", "redis", "python", "typescript", "javascript",
  "java", "golang", "react", "vue", "angular", "node", "spark", "hadoop", "airflow", "snowflake",
  "databricks", "salesforce", "sap", "tableau", "looker", "figma", "jira", "splunk", "datadog",
]);

const SENTENCE_STARTERS = new Set(["the", "a", "an", "led", "built", "designed", "reduced", "increased"]);

export function extractedNamedTerms(text: string): string[] {
  const found = new Set<string>();
  // Capitalised words that are not at the start of the sentence.
  const words = text.split(/(?<=[.;!?]\s)|\n/);
  for (const sentence of words) {
    const tokens = sentence.trim().split(/\s+/);
    tokens.forEach((token, index) => {
      const clean = token.replace(/^[("'\[\]]+|[),.;:!"'\]]+$/g, "");
      if (!clean) return;
      const isCapitalised = /^[A-Z][A-Za-z0-9+#.]{2,}$/.test(clean) && !/^[A-Z]+$/.test(clean);
      const firstWord = index === 0 || SENTENCE_STARTERS.has(clean.toLowerCase());
      if (isCapitalised && !firstWord) found.add(clean);
      if (KNOWN_TECH.has(clean.toLowerCase())) found.add(clean);
    });
  }
  return [...found];
}

export interface AiTailorResult {
  resume: TailoredResume;
  provenanceMap: ProvenanceMapEntry[];
  dropped: string[];
  /** True when the model output failed the guard and the deterministic tailor was used. */
  usedFallback: boolean;
  telemetry: ModelTelemetry;
}

/**
 * A tailored resume's header comes from the vault when it has values, so the user
 * maintains their address and phone in exactly one place. Whatever the profile already
 * holds is the fallback, which keeps older workspaces working.
 */
async function headerFor(profile: CandidateProfile): Promise<{
  name: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
}> {
  const contacts = await loadContacts().catch(() => null);
  if (!contacts) {
    return {
      name: profile.identity.name,
      email: profile.identity.email,
      phone: profile.identity.phone,
      location: profile.identity.location,
      links: profile.identity.links,
    };
  }
  return {
    name: contacts.fullName || profile.identity.name,
    email: contacts.email || profile.identity.email,
    phone: contacts.phone || contacts.mobile || profile.identity.phone,
    location: contacts.city || contacts.region || profile.identity.location,
    links: contacts.links.length ? contacts.links : profile.identity.links,
  };
}

export async function tailorResumeWithModel(input: {
  profile: CandidateProfile;
  job: JobPostingSpec;
  critique?: CritiqueReport;
  options?: Partial<TailorOptions>;
  now?: string;
  fetchImpl?: typeof fetch;
}): Promise<AiTailorResult> {
  const { profile, job } = input;
  const options: TailorOptions = {
    targetLength: input.options?.targetLength ?? "one_page",
    layout: input.options?.layout ?? "chronological",
    style: input.options?.style ?? "classic",
  };

  const user = [
    "Tailor this candidate's resume to the target job.",
    "",
    "PROFILE",
    profileForPrompt(profile),
    "",
    "TARGET JOB",
    jobForPrompt(job),
    input.critique
      ? `\nCRITIQUE TO ADDRESS\n${input.critique.findings.map((f) => `- ${f.finding}`).join("\n")}`
      : "",
    "",
    `Write a summary of at most 3 sentences and at most ${BULLET_BUDGET[options.targetLength] === Number.MAX_SAFE_INTEGER ? "all relevant" : BULLET_BUDGET[options.targetLength]} bullets total, prioritising evidence that matches the must-haves.`,
    "Group bullets under the role they came from, using the role id exactly as given.",
    "For each bullet include sourceBulletIds (the ids you drew from).",
    "Return JSON: {summary, roles:[{roleId, bullets:[{sourceBulletIds, text}]}], skillOrder:[skill names, most job-relevant first]}.",
  ].join("\n");

  const { data, telemetry } = await completeJson({
    stage: "resume_tailor",
    schema: LlmTailorSchema,
    system: SYSTEM,
    user,
    maxTokens: 4000,
    temperature: 0.35,
    fetchImpl: input.fetchImpl,
  });

  const provById = new Map(profile.provenance.map((p) => [p.id, p]));
  const bulletById = new Map(profile.roles.flatMap((r) => r.bullets.map((b) => [b.id, b] as const)));
  const roleById = new Map(profile.roles.map((r) => [r.id, r] as const));
  const dropped: string[] = [];

  // Everything the candidate can legitimately claim, used to catch a model introducing
  // a tool or employer that is nowhere in the profile.
  const profileVocabulary = new Set(
    [
      ...profile.skills.map((s) => s.name),
      ...profile.certifications.map((c) => c.name),
      ...profile.roles.map((r) => `${r.title} ${r.organization}`),
      ...profile.roles.flatMap((r) => r.bullets.map((b) => b.text)),
      ...profile.provenance.map((p) => p.quote),
      profile.identity.headline,
    ]
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((w) => w.length > 2),
  );

  const roleOut: TailoredRole[] = [];
  let used = 0;
  const budget = BULLET_BUDGET[options.targetLength];
  const totalProfileBullets = profile.roles.reduce((n, r) => n + r.bullets.length, 0);

  for (const generated of data.roles) {
    if (used >= budget) break;
    const role = roleById.get(generated.roleId);
    if (!role) {
      dropped.push(`model referenced unknown role "${generated.roleId}"`);
      continue;
    }
    const kept: TailoredBullet[] = [];
    for (const bullet of generated.bullets) {
      if (used >= budget) break;
      const sources = bullet.sourceBulletIds.map((id) => bulletById.get(id)).filter((b) => Boolean(b));
      if (sources.length === 0) {
        dropped.push(`"${bullet.text.slice(0, 60)}" (cited no known source bullet)`);
        continue;
      }
      // Numbers must exist in the cited sources, unit-aware.
      const sourceQuotes = sources.flatMap((s) => {
        const quotes = s!.provenanceIds.map((id) => provById.get(id)?.quote ?? "").filter(Boolean);
        return quotes.length ? quotes : [s!.text];
      });
      const sourceNumbers = new Set(sourceQuotes.flatMap((q) => numbersIn(q)));
      const invented = numbersIn(bullet.text).filter((n) => !sourceNumbers.has(n));
      if (invented.length > 0) {
        dropped.push(`"${bullet.text.slice(0, 60)}" (invented number: ${invented.join(", ")})`);
        continue;
      }
      // Catch a tool or technology the model pulled from the job ad rather than the
      // profile. Only capitalised or technical-looking terms are checked: a rewrite is
      // *supposed* to rephrase freely, so judging every ordinary word would reject
      // good work. What must not appear is a named entity the candidate never claimed.
      const inventedTerms = extractedNamedTerms(bullet.text).filter(
        (term) => !profileVocabulary.has(term.toLowerCase()),
      );
      if (inventedTerms.length > 0) {
        dropped.push(
          `"${bullet.text.slice(0, 60)}" (introduced ${inventedTerms.slice(0, 3).join(", ")}, which is not in your profile)`,
        );
        continue;
      }

      const provenanceIds = [...new Set(sources.flatMap((s) => s!.provenanceIds))];
      kept.push({
        id: `${role.id}.t${kept.length + 1}`,
        text: bullet.text.trim(),
        sourceBulletIds: [...new Set(sources.map((s) => s!.id))],
        provenanceIds,
        requirementIds: [],
        edited: false,
      });
      used += 1;
    }
    if (kept.length > 0) {
      roleOut.push({
        sourceRoleId: role.id,
        title: role.title,
        organization: role.organization,
        location: role.location,
        dates: role.dates ? rangeToLabel(role.dates.start, role.dates.end) : undefined,
        relevance: 1,
        bullets: kept,
        provenanceIds: [],
        edited: false,
      });
    }
  }

  if (used === 0 || roleOut.length === 0) {
    throw new Error("The model produced no bullet that could be verified against your profile.");
  }

  const coverage = buildCoverage(profile, job);
  const gaps = coverage.entries
    .filter((e) => e.status === "missing")
    .map((e) => ({
      requirementId: e.requirementId,
      requirement: e.requirement,
      prompt: e.missingEvidencePrompt ?? `No evidence for "${e.requirement}".`,
    }));

  // Skills: keep the model's order where it names real profile skills, then append the rest.
  const realSkills = new Set(profile.skills.map((s) => s.name));
  const orderedSkills = [
    ...data.skillOrder.filter((s) => realSkills.has(s)),
    ...profile.skills.map((s) => s.name).filter((name) => !data.skillOrder.includes(name)),
  ];

  const summaryText = data.summary.trim();
  const allProvenanceNumbers = new Set(profile.provenance.flatMap((p) => numbersIn(p.quote)));
  const summaryGuardNumbers = numbersIn(summaryText).filter((n) => !allProvenanceNumbers.has(n));

  let safeSummary: { text: string; provenanceIds: string[] };
  if (summaryText && summaryGuardNumbers.length === 0) {
    safeSummary = {
      text: summaryText,
      provenanceIds: [...new Set(profile.roles.flatMap((r) => r.provenanceIds))],
    };
  } else {
    if (summaryGuardNumbers.length > 0) {
      dropped.push(`summary (invented number: ${summaryGuardNumbers.join(", ")})`);
    }
    // Assemble from the candidate's own words rather than shipping an empty section.
    const headline = profile.identity.headline || profile.roles[0]?.title || "";
    const orgs = profile.roles.slice(0, 3).map((r) => r.organization).filter(Boolean);
    const orgList =
      orgs.length <= 1
        ? (orgs[0] ?? "")
        : `${orgs.slice(0, -1).join(", ")}, and ${orgs[orgs.length - 1]}`;
    const strongBullet = roleOut.flatMap((r) => r.bullets).find((b) => /\d/.test(b.text))?.text;
    const parts = [
      headline ? `${headline.replace(/[.\s]+$/, "")}.` : "",
      orgList ? `Background across ${orgList}.` : "",
      strongBullet ? `${strongBullet.replace(/[.\s]+$/, "")}.` : "",
    ].filter(Boolean);
    safeSummary = {
      text: parts.join(" "),
      provenanceIds: parts.length ? [...new Set(profile.roles.flatMap((r) => r.provenanceIds))] : [],
    };
  }

  const notes: string[] = [];
  if (telemetry.finishReason === "length") {
    notes.push(
      "The model hit its output limit, so this resume may be missing achievements. Rebuild, or choose Full CV, to include everything.",
    );
  }
  if (dropped.length > 0) {
    notes.push(
      `${dropped.length} line(s) were rewritten by the model but rejected by the grounding guard because they introduced facts not in your profile.`,
    );
  }

  const provenanceMap: ProvenanceMapEntry[] = roleOut.flatMap((role) =>
    role.bullets.map((b) => ({
      lineId: b.id,
      text: b.text,
      provenance: b.provenanceIds
        .map((id) => provById.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => ({ id: p.id, sourceType: p.sourceType, sourceRef: p.sourceRef, quote: p.quote })),
      requirementIds: b.requirementIds,
    })),
  );

  const resume = TailoredResumeSchema.parse({
    id: `resume.${job.id}`,
    createdAt: input.now ?? new Date().toISOString(),
    jobId: job.id,
    profileVersion: profile.version,
    targetLength: options.targetLength,
    layout: options.layout,
    identity: {
      ...(await headerFor(profile)),
      headline: profile.identity.headline,
    },
    summary: safeSummary,
    roles: roleOut,
    skills: orderedSkills,
    skillProvenance: Object.fromEntries(
      profile.skills.map((s) => [s.name, s.provenanceIds]),
    ),
    education: profile.education.map((e) => `${e.credential}${e.institution ? `, ${e.institution}` : ""}`),
    certifications: profile.certifications.map((c) => c.name),
    style: options.style,
    // Carried through verbatim: dropping them would lose things the candidate wrote.
    extras: {
      projects: profile.projects.map((p) => [p.name, p.description].filter(Boolean).join(" — ")),
      awards: profile.awards,
      publications: profile.publications,
    },
    omitted: {
      bullets: Math.max(0, totalProfileBullets - used),
      roles: Math.max(0, profile.roles.length - roleOut.length),
      totalBullets: totalProfileBullets,
      totalRoles: profile.roles.length,
    },
    coverage,
    gaps,
    notes,
  });

  // Report whether the model's own confidence maps to real coverage.
  void clamp;

  return { resume, provenanceMap, dropped, usedFallback: false, telemetry };
}
