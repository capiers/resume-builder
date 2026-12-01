import { z } from "zod";

export const CritiqueFindingSchema = z.object({
  id: z.string(),
  severity: z.enum(["critical", "high", "medium", "low"]),
  area: z.enum([
    "positioning",
    "recruiter_scan",
    "impact_evidence",
    "level_calibration",
    "ats",
    "grounding",
  ]),
  finding: z.string(),
  /** concrete, grounded fix; may reference profile ids */
  suggestion: z.string(),
  targetIds: z.array(z.string()).default([]),
});
export type CritiqueFinding = z.infer<typeof CritiqueFindingSchema>;

export const RewriteSuggestionSchema = z.object({
  id: z.string(),
  bulletId: z.string(),
  before: z.string(),
  after: z.string(),
  /** profile/provenance ids supporting every element of `after` */
  provenanceIds: z.array(z.string()).min(1),
  rationale: z.string(),
});
export type RewriteSuggestion = z.infer<typeof RewriteSuggestionSchema>;

export const CritiqueReportSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  /** How the report was produced, surfaced so the UI never implies AI when there was none. */
  source: z.enum(["llm", "deterministic"]).default("deterministic"),
  scores: z.object({
    /** 0-100 per rubric */
    clarity: z.number().min(0).max(100),
    impactDensity: z.number().min(0).max(100),
    specificity: z.number().min(0).max(100),
    levelCalibration: z.number().min(0).max(100),
    atsReadiness: z.number().min(0).max(100),
    grounding: z.number().min(0).max(100),
    overall: z.number().min(0).max(100),
  }),
  /** What already works, so a critique is not only a list of faults. */
  strengths: z.array(z.string()).default([]),
  findings: z.array(CritiqueFindingSchema),
  rewrites: z.array(RewriteSuggestionSchema),
  gapAlerts: z.array(z.string()),
});
export type CritiqueReport = z.infer<typeof CritiqueReportSchema>;
