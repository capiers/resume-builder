import { z } from "zod";
import { completeJson, type ModelTelemetry } from "../ai/openrouter";
import { JobPostingSpecSchema, type JobPostingSpec } from "../schemas/job";
import { extractJobSpec } from "./job-fetcher";

/**
 * job_url_analyzer (hybrid).
 *
 * Fetching and cleaning the page stays deterministic; deciding which sentences are the
 * actual must-haves, what the posting implies about seniority and scope, and which
 * vocabulary the hiring manager is fishing for is the model's job.
 */

const LlmJobSchema = z.object({
  title: z.string().default(""),
  company: z.string().default(""),
  location: z.string().default(""),
  workModel: z.string().default("unknown"),
  seniority: z.string().default("unknown"),
  mustHaves: z.array(z.string()).default([]),
  niceToHaves: z.array(z.string()).default([]),
  responsibilities: z.array(z.string()).default([]),
  implicitSignals: z.array(z.string()).default([]),
  domainKeywords: z.array(z.string()).default([]),
  alignmentThemes: z.array(z.string()).default([]),
});

const WORK_MODELS = ["remote", "hybrid", "onsite", "unknown"] as const;
const SENIORITIES = [
  "intern", "junior", "mid", "senior", "staff", "principal", "director", "executive", "unknown",
] as const;

const SYSTEM = `You extract job requirements from a posting. Be precise about what the employer actually requires versus what is aspirational, and do not soften hard requirements.

- mustHaves: things a candidate must demonstrably have to be considered (years of experience, specific mandatory technologies, required credentials).
- niceToHaves: everything marked preferred/bonus/plus, and anything clearly optional.
- responsibilities: what the person will actually spend their time doing.
- implicitSignals: what the wording implies but does not say — regulated environment, greenfield build, executive exposure, on-call, high ambiguity.
- alignmentThemes: 2-4 short phrases naming what this employer is really buying (for example "scale under audit" or "build a team from nothing").

Do not invent requirements that are not in the text.`;

function normaliseWorkModel(value: string): (typeof WORK_MODELS)[number] {
  const lower = value.toLowerCase().trim();
  return (WORK_MODELS.find((w) => lower.includes(w)) ?? "unknown") as (typeof WORK_MODELS)[number];
}

function normaliseSeniority(value: string): (typeof SENIORITIES)[number] {
  const lower = value.toLowerCase().trim();
  return (SENIORITIES.find((s) => lower.includes(s)) ?? "unknown") as (typeof SENIORITIES)[number];
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (text.length < 3) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** Reject the placeholder strings models produce when a field is absent. */
function realValue(value: string | undefined, fallback: string): string {
  const text = (value ?? "").trim();
  if (!text) return fallback;
  if (/^(not specified|unknown|n\/a|none|null|not stated|not provided)$/i.test(text)) return fallback;
  return text;
}

export async function analyzeJobWithModel(input: {
  text: string;
  sourceUrl?: string;
  diagnostics?: string[];
  id?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ job: JobPostingSpec; telemetry: ModelTelemetry; alignmentThemes: string[] }> {
  // Deterministic extraction gives the model a clean baseline and gives us fallback
  // structure if the model omits a field.
  const baseline = extractJobSpec({
    text: input.text,
    sourceUrl: input.sourceUrl,
    diagnostics: input.diagnostics,
    id: input.id,
  });

  // Keep prompts bounded; job pages can be enormous. The deterministic cleaner strips
  // the title/company header, so include the raw opening lines as well, otherwise the
  // model has no way to know what the role is called.
  const body = baseline.rawText.slice(0, 12_000);
  const opening = input.text.slice(0, 800);

  const { data, telemetry } = await completeJson({
    stage: "job_url_analyzer",
    schema: LlmJobSchema,
    system: SYSTEM,
    user: `Extract the structured posting from this job description.\n\n<opening_lines>\n${opening}\n</opening_lines>\n\n<body>\n${body}\n</body>\n\nReturn JSON with title, company, location, workModel, seniority, mustHaves[], niceToHaves[], responsibilities[], implicitSignals[], domainKeywords[], alignmentThemes[].`,
    maxTokens: 2500,
    temperature: 0.15,
    fetchImpl: input.fetchImpl,
  });

  const mustHaves = dedupe(data.mustHaves).slice(0, 20).map((text, i) => ({
    id: `req.must.${i + 1}`,
    text,
    keywords: baseline.mustHaves.flatMap((r) => (r.text === text ? r.keywords : [])),
    priority: "must_have" as const,
  }));
  const niceToHaves = dedupe(data.niceToHaves).slice(0, 20).map((text, i) => ({
    id: `req.nice.${i + 1}`,
    text,
    keywords: baseline.niceToHaves.flatMap((r) => (r.text === text ? r.keywords : [])),
    priority: "nice_to_have" as const,
  }));

  const job = JobPostingSpecSchema.parse({
    id: input.id ?? baseline.id,
    sourceUrl: input.sourceUrl,
    fetchedAt: new Date().toISOString(),
    title: realValue(data.title, baseline.title),
    company: realValue(data.company, baseline.company),
    location: realValue(data.location, baseline.location),
    workModel: normaliseWorkModel(realValue(data.workModel, baseline.workModel)),
    seniority: normaliseSeniority(realValue(data.seniority, baseline.seniority)),
    implicitSignals: dedupe(data.implicitSignals).slice(0, 8),
    // Fall back per field rather than wholesale, so one empty array does not throw away
    // the deterministic result.
    mustHaves: mustHaves.length ? mustHaves : baseline.mustHaves,
    niceToHaves: niceToHaves.length ? niceToHaves : baseline.niceToHaves,
    responsibilities: dedupe(data.responsibilities).slice(0, 15).length
      ? dedupe(data.responsibilities).slice(0, 15)
      : baseline.responsibilities,
    domainKeywords: dedupe([...data.domainKeywords, ...baseline.domainKeywords]).slice(0, 40),
    rawText: baseline.rawText,
    diagnostics: baseline.diagnostics,
  });

  return { job, telemetry, alignmentThemes: dedupe(data.alignmentThemes).slice(0, 5) };
}
