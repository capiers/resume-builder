import { z } from "zod";

export const RequirementSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** exact keyword terms that map to matching */
  keywords: z.array(z.string()).default([]),
  /** must_have | nice_to_have */
  priority: z.enum(["must_have", "nice_to_have"]).default("must_have"),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const JobPostingSpecSchema = z.object({
  id: z.string(),
  sourceUrl: z.string().optional(),
  fetchedAt: z.string(),
  title: z.string().default(""),
  company: z.string().default(""),
  location: z.string().default(""),
  workModel: z.enum(["remote", "hybrid", "onsite", "unknown"]).default("unknown"),
  seniority: z.enum(["intern", "junior", "mid", "senior", "staff", "principal", "director", "executive", "unknown"]).default("unknown"),
  /** signals inferred from the JD text (never external research) */
  implicitSignals: z.array(z.string()).default([]),
  mustHaves: z.array(RequirementSchema).default([]),
  niceToHaves: z.array(RequirementSchema).default([]),
  responsibilities: z.array(z.string()).default([]),
  domainKeywords: z.array(z.string()).default([]),
  rawText: z.string().default(""),
  diagnostics: z.array(z.string()).default([]),
});
export type JobPostingSpec = z.infer<typeof JobPostingSpecSchema>;

export const FetchResultSchema = z.object({
  url: z.string(),
  ok: z.boolean(),
  status: z.number().optional(),
  text: z.string().default(""),
  contentType: z.string().optional(),
  diagnostics: z.array(z.string()).default([]),
});
export type FetchResult = z.infer<typeof FetchResultSchema>;

export const CoverageEntrySchema = z.object({
  requirementId: z.string(),
  requirement: z.string(),
  priority: z.enum(["must_have", "nice_to_have"]),
  status: z.enum(["strong", "partial", "missing"]),
  /** profile entity ids that support the match */
  matchedIds: z.array(z.string()).default([]),
  /** the gap text surfaced to the user when status === "missing" */
  missingEvidencePrompt: z.string().optional(),
});
export type CoverageEntry = z.infer<typeof CoverageEntrySchema>;

export const CoverageMatrixSchema = z.object({
  entries: z.array(CoverageEntrySchema),
  mustHaveCoverage: z.number().min(0).max(1),
  overallCoverage: z.number().min(0).max(1),
  fitScore: z.number().min(0).max(100),
});
export type CoverageMatrix = z.infer<typeof CoverageMatrixSchema>;
