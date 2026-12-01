import { z } from "zod";
import { CoverageMatrixSchema } from "./job";

export const TailoredBulletSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** the profile bullet(s) this line was derived from */
  sourceBulletIds: z.array(z.string()).min(1),
  provenanceIds: z.array(z.string()).min(1),
  /** job requirement ids this bullet is tuned toward */
  requirementIds: z.array(z.string()).default([]),
  /**
   * True when the user rewrote this line themselves. Their wording then carries a
   * `user_answer` provenance record, so the line still traces to a statement they made
   * rather than to the model.
   */
  edited: z.boolean().default(false),
});
export type TailoredBullet = z.infer<typeof TailoredBulletSchema>;

export const TailoredRoleSchema = z.object({
  sourceRoleId: z.string(),
  title: z.string(),
  organization: z.string(),
  location: z.string().optional(),
  dates: z.string().optional(),
  bullets: z.array(TailoredBulletSchema),
  relevance: z.number().min(0).max(1),
  /** Provenance for the header itself when the user corrected it. */
  provenanceIds: z.array(z.string()).default([]),
  edited: z.boolean().default(false),
});
export type TailoredRole = z.infer<typeof TailoredRoleSchema>;

/**
 * Visual templates. All are single-column and ATS-safe; they differ in typography,
 * heading treatment and spacing rather than in structure, so switching one never changes
 * which facts appear.
 */
export const ResumeStyleSchema = z.enum(["classic", "modern", "executive", "compact"]).default("classic");
export type ResumeStyle = z.infer<typeof ResumeStyleSchema>;

export const STYLE_LABELS: Record<ResumeStyle, string> = {
  classic: "Classic (traditional serif)",
  modern: "Modern (sans-serif, accent headings)",
  executive: "Executive (centered, formal)",
  compact: "Compact (tight spacing, dense)",
};

export const TailoredResumeSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  jobId: z.string(),
  profileVersion: z.number().int(),
  targetLength: z.enum(["one_page", "two_page", "full_cv"]).default("one_page"),
  layout: z.enum(["chronological", "skills_highlighted"]).default("chronological"),
  style: ResumeStyleSchema,
  identity: z.object({
    name: z.string(),
    headline: z.string(),
    email: z.string(),
    phone: z.string(),
    location: z.string(),
    links: z.array(z.string()),
  }),
  summary: z.object({
    text: z.string(),
    provenanceIds: z.array(z.string()),
  }),
  roles: z.array(TailoredRoleSchema),
  skills: z.array(z.string()),
  skillProvenance: z.record(z.array(z.string())),
  education: z.array(z.string()),
  certifications: z.array(z.string()),
  /**
   * Profile sections that are not tailored per job but must not be silently lost:
   * projects, awards, publications and languages. They are carried through verbatim.
   */
  extras: z
    .object({
      projects: z.array(z.string()).default([]),
      awards: z.array(z.string()).default([]),
      publications: z.array(z.string()).default([]),
      languages: z.array(z.string()).default([]),
    })
    .default({ projects: [], awards: [], publications: [], languages: [] }),
  coverage: CoverageMatrixSchema,
  /** requirements where the candidate has no supporting evidence */
  gaps: z.array(
    z.object({
      requirementId: z.string(),
      requirement: z.string(),
      prompt: z.string(),
    }),
  ),
  /**
   * What the page budget cost, so the UI can offer a longer setting instead of leaving the
   * user to wonder where a bullet went.
   */
  omitted: z
    .object({
      bullets: z.number().int().default(0),
      roles: z.number().int().default(0),
      totalBullets: z.number().int().default(0),
      totalRoles: z.number().int().default(0),
    })
    .default({ bullets: 0, roles: 0, totalBullets: 0, totalRoles: 0 }),
  notes: z.array(z.string()).default([]),
});
export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

export const ProvenanceMapEntrySchema = z.object({
  lineId: z.string(),
  text: z.string(),
  provenance: z.array(
    z.object({
      id: z.string(),
      sourceType: z.string(),
      sourceRef: z.string(),
      quote: z.string(),
    }),
  ),
  requirementIds: z.array(z.string()),
});
export type ProvenanceMapEntry = z.infer<typeof ProvenanceMapEntrySchema>;
