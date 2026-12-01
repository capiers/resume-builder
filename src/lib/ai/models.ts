/**
 * Per-stage model routing.
 *
 * Every reasoning stage defaults to OpenRouter's DeepSeek V4.1 Flash, but each one can
 * be escalated independently — for example running the final tailoring polish on a
 * heavier model — by setting an environment variable or by passing an override. Worker
 * code never names a model, so routing changes need no code edits.
 */

export type ReasoningStage =
  | "interview_questioner"
  | "job_url_analyzer"
  | "resume_critic"
  | "resume_tailor"
  | "profile_structurer";

export const DEFAULT_PROVIDER = "openrouter";
export const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash-1017";

/** Models the settings panel offers for escalation, all valid OpenRouter ids. */
export const SUGGESTED_MODELS = [
  DEFAULT_MODEL,
  "anthropic/claude-sonnet-4.5",
  "openai/gpt-5",
  "google/gemini-2.5-pro",
  "deepseek/deepseek-chat",
] as const;

export interface ModelChoice {
  provider: string;
  model: string;
}


/**
 * Environment variable per stage, checked in order:
 *   RESUME_AI_MODEL_<STAGE>  e.g. RESUME_AI_MODEL_RESUME_CRITIC
 *   RESUME_AI_MODEL          applies to every stage
 */
function envFor(stage: ReasoningStage): string | undefined {
  const specific = process.env[`RESUME_AI_MODEL_${stage.toUpperCase()}`];
  if (specific?.trim()) return specific.trim();
  const global = process.env.RESUME_AI_MODEL;
  return global?.trim() || undefined;
}

function providerFor(stage: ReasoningStage): string {
  const specific = process.env[`RESUME_AI_PROVIDER_${stage.toUpperCase()}`];
  if (specific?.trim()) return specific.trim().toLowerCase();
  const global = process.env.RESUME_AI_PROVIDER;
  return global?.trim().toLowerCase() || DEFAULT_PROVIDER;
}

/**
 * Resolve a configured model string.
 *
 * On OpenRouter, ids look like "anthropic/claude-sonnet-4.5", so a slash almost never
 * means "switch provider". Only an explicit "openrouter/…" prefix is stripped, and the
 * provider is otherwise chosen with RESUME_AI_PROVIDER. That keeps model ids intact —
 * rewriting them silently would send a nonsense id to the API.
 */
function resolveConfigured(value: string, stageProvider: string): ModelChoice {
  const withoutOpenRouter = /^openrouter\/(.+)$/i.exec(value);
  if (withoutOpenRouter?.[1]) return { provider: "openrouter", model: withoutOpenRouter[1].trim() };
  return { provider: stageProvider, model: value };
}

/** Resolve the provider and model for a stage. Overrides win, then env, then default. */
export function modelFor(stage: ReasoningStage, override?: Partial<ModelChoice>): ModelChoice {
  if (override?.provider && override.model) {
    return { provider: override.provider.toLowerCase(), model: override.model };
  }
  const configured = envFor(stage);
  const provider = override?.provider ?? providerFor(stage);
  if (configured) {
    const resolved = resolveConfigured(configured, provider);
    return { provider: override?.provider ?? resolved.provider, model: override?.model ?? resolved.model };
  }
  return { provider, model: override?.model ?? DEFAULT_MODEL };
}

/** The full routing table, for diagnostics and the settings view. */
export function modelMap(): Array<{ stage: ReasoningStage; provider: string; model: string }> {
  const stages: ReasoningStage[] = [
    "profile_structurer",
    "interview_questioner",
    "job_url_analyzer",
    "resume_critic",
    "resume_tailor",
  ];
  return stages.map((stage) => ({ stage, ...modelFor(stage) }));
}

/**
 * Approximate USD per 1M tokens, used only for an order-of-magnitude cost estimate in
 * telemetry. Unknown models report no estimate rather than a made-up number.
 */
const PRICE_PER_MILLION: Record<string, { input: number; output: number }> = {
  "deepseek/deepseek-v4.1-flash": { input: 0.05, output: 0.2 },
  "deepseek/deepseek-v4.1-flash-1017": { input: 0.05, output: 0.2 },
  "deepseek/deepseek-chat": { input: 0.27, output: 1.1 },
  "anthropic/claude-sonnet-4.5": { input: 3, output: 15 },
  "openai/gpt-5": { input: 1.25, output: 10 },
  "google/gemini-2.5-pro": { input: 1.25, output: 10 },
  "google/gemini-2.5-flash": { input: 0.3, output: 2.5 },
};

export function estimateCost(model: string, promptTokens: number, completionTokens: number): number | null {
  const price = PRICE_PER_MILLION[model];
  if (!price) return null;
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output;
}
