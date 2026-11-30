import { z } from "zod";

/**
 * Every fact that can appear in a generated resume must carry provenance.
 * `sourceType` tells the audit trail where the claim came from.
 */
export const ProvenanceSourceType = z.enum([
  "resume",
  "user_answer",
  "artifact",
  "job_posting",
]);
export type ProvenanceSourceType = z.infer<typeof ProvenanceSourceType>;

export const ProvenanceSchema = z.object({
  id: z.string(),
  sourceType: ProvenanceSourceType,
  /** resume_v1, question q3 answer, https://github.com/..., job URL */
  sourceRef: z.string(),
  /** Verbatim supporting text. Never rewritten. */
  quote: z.string(),
  /** Character span in the source when known. */
  span: z.object({ start: z.number(), end: z.number() }).optional(),
  confidence: z.number().min(0).max(1),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

export function provenanceId(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}
