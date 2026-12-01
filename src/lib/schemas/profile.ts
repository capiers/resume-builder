import { z } from "zod";

const YearMonth = z.string().regex(/^\d{4}(-\d{2})?$/, "expected YYYY or YYYY-MM");

export const DateRangeSchema = z.object({
  start: YearMonth,
  end: z.union([YearMonth, z.literal("present")]),
});
export type DateRange = z.infer<typeof DateRangeSchema>;

export const SkillSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** self-reported proficiency */
  proficiency: z.enum(["familiar", "proficient", "expert"]).default("proficient"),
  /** last year the skill was used, when the resume makes it inferable */
  lastUsed: z.string().optional(),
  category: z.enum(["technical", "domain", "leadership", "tool", "other"]).default("other"),
  provenanceIds: z.array(z.string()).default([]),
  confirmed: z.boolean().default(false),
});
export type Skill = z.infer<typeof SkillSchema>;

export const BulletSchema = z.object({
  id: z.string(),
  /** Verbatim or lightly normalized source text. */
  text: z.string(),
  /** Quantified outcome present in the source text. */
  hasMetric: z.boolean().default(false),
  provenanceIds: z.array(z.string()).min(1),
  /** claims flagged as vague by the parser */
  vague: z.boolean().default(false),
  confirmed: z.boolean().default(false),
});
export type Bullet = z.infer<typeof BulletSchema>;

export const RoleSchema = z.object({
  id: z.string(),
  title: z.string(),
  organization: z.string(),
  location: z.string().optional(),
  dates: DateRangeSchema.optional(),
  summary: z.string().optional(),
  bullets: z.array(BulletSchema).default([]),
  skills: z.array(z.string()).default([]),
  provenanceIds: z.array(z.string()).min(1),
  confirmed: z.boolean().default(false),
});
export type Role = z.infer<typeof RoleSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  bullets: z.array(BulletSchema).default([]),
  provenanceIds: z.array(z.string()).min(1),
});
export type Project = z.infer<typeof ProjectSchema>;

export const EducationSchema = z.object({
  id: z.string(),
  credential: z.string(),
  institution: z.string(),
  dates: DateRangeSchema.optional(),
  provenanceIds: z.array(z.string()).min(1),
});
export type Education = z.infer<typeof EducationSchema>;

export const CertificationSchema = z.object({
  id: z.string(),
  name: z.string(),
  issuer: z.string().optional(),
  year: z.string().optional(),
  provenanceIds: z.array(z.string()).min(1),
});
export type Certification = z.infer<typeof CertificationSchema>;

export const PreferenceSchema = z.object({
  targetTitles: z.array(z.string()).default([]),
  locations: z.array(z.string()).default([]),
  workModel: z.enum(["remote", "hybrid", "onsite", "any"]).default("any"),
  compensation: z.string().optional(),
  notes: z.string().optional(),
});
export type Preference = z.infer<typeof PreferenceSchema>;

export const OpenQuestionSchema = z.object({
  id: z.string(),
  /** what kind of gap this question closes */
  kind: z.enum([
    "missing_metric",
    "missing_dates",
    "missing_scope",
    "missing_ownership",
    "missing_skill_evidence",
    "contradiction",
    "missing_contact",
  ]),
  question: z.string(),
  /** information-gain score 0..1 used for ranking */
  gain: z.number().min(0).max(1),
  /** profile entity this question would enrich */
  targetId: z.string(),
  context: z.string().optional(),
});
export type OpenQuestion = z.infer<typeof OpenQuestionSchema>;

export const UnverifiedClaimSchema = z.object({
  id: z.string(),
  text: z.string(),
  reason: z.string(),
  provenanceIds: z.array(z.string()).min(1),
});
export type UnverifiedClaim = z.infer<typeof UnverifiedClaimSchema>;

export const ProvenanceSchema = z.object({
  id: z.string(),
  sourceType: z.enum(["resume", "user_answer", "artifact", "job_posting"]),
  sourceRef: z.string(),
  quote: z.string(),
  confidence: z.number().min(0).max(1),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const CandidateProfileSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  updatedAt: z.string(),
  identity: z.object({
    name: z.string().default(""),
    headline: z.string().default(""),
    email: z.string().default(""),
    phone: z.string().default(""),
    location: z.string().default(""),
    links: z.array(z.string()).default([]),
  }),
  summary: z.string().default(""),
  roles: z.array(RoleSchema).default([]),
  projects: z.array(ProjectSchema).default([]),
  skills: z.array(SkillSchema).default([]),
  education: z.array(EducationSchema).default([]),
  certifications: z.array(CertificationSchema).default([]),
  /** Languages and proficiency as written, e.g. "German (B2)". */
  languages: z.array(z.string()).default([]),
  awards: z.array(z.string()).default([]),
  publications: z.array(z.string()).default([]),
  domainContext: z.array(z.string()).default([]),
  preferences: PreferenceSchema.default({}),
  /** Claims seen on the resume but not yet confirmed; never tailorable until confirmed. */
  unverifiedClaims: z.array(UnverifiedClaimSchema).default([]),
  provenance: z.array(ProvenanceSchema).default([]),
});
export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;

export const InterviewAnswerSchema = z.object({
  questionId: z.string(),
  targetId: z.string(),
  answer: z.string().min(1),
  /** optional structured enrichment, e.g. { metric: "40%", scope: "12 engineers" } */
  facts: z.record(z.string()).default({}),
});
export type InterviewAnswer = z.infer<typeof InterviewAnswerSchema>;
