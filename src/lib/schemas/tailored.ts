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
});
export type TailoredRole = z.infer<typeof TailoredRoleSchema>;

export const TailoredResumeSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  jobId: z.string(),
  profileVersion: z.number().int(),
  targetLength: z.enum(["one_page", "two_page", "full_cv"]).default("one_page"),
  layout: z.enum(["chronological", "skills_highlighted"]).default("chronological"),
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
  coverage: CoverageMatrixSchema,
  /** requirements where the candidate has no supporting evidence */
  gaps: z.array(
    z.object({
      requirementId: z.string(),
      requirement: z.string(),
      prompt: z.string(),
    }),
  ),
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
