import type { z } from "zod";
import { MissingKeyError, KeyFileError, redact, resolveKey } from "./keys";
import { estimateCost, modelFor, type ReasoningStage } from "./models";
import { describeRedaction, redactText, restoreText } from "../privacy/redact";
import { loadContacts } from "../privacy/vault";
import type { ContactInfo } from "../privacy/contacts";

/**
 * Walk a parsed model result and restore redacted values in every string it contains.
 * Done on the validated object rather than the raw text so schema validation still sees
 * the model's actual output.
 */
function restoreDeep<T>(value: T, restore: (text: string) => string): T {
  if (typeof value === "string") return restore(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => restoreDeep(item, restore)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = restoreDeep(item, restore);
    }
    return out as T;
  }
  return value;
}

/**
 * The one place the app talks to a model provider.
 *
 * Everything here is built around two rules from the spec: results must be real model
 * output (never a silent regex/synonym stand-in), and failures must be loud and
 * actionable. A missing key, a bad response, or an upstream error surfaces as a typed
 * exception the API routes turn into a clear message.
 */

export interface ModelTelemetry {
  provider: string;
  model: string;
  stage: ReasoningStage;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  estimatedCostUsd: number | null;
  finishReason?: string;
}

export class AiUnavailableError extends Error {
  readonly hint: string;
  readonly stage: ReasoningStage;

  constructor(stage: ReasoningStage, message: string, hint: string) {
    super(message);
    this.name = "AiUnavailableError";
    this.stage = stage;
    this.hint = hint;
  }
}

export class AiResponseError extends Error {
  readonly hint: string;
  readonly stage: ReasoningStage;
  readonly detail: string;

  constructor(stage: ReasoningStage, message: string, hint: string, detail = "") {
    super(message);
    this.name = "AiResponseError";
    this.stage = stage;
    this.hint = hint;
    this.detail = detail;
  }
}

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 90_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatOptions<T extends z.ZodTypeAny> {
  stage: ReasoningStage;
  schema: T;
  system: string;
  user: string;
  /** Keep completion small for list-shaped answers. */
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Extra attempts on a schema-invalid response (the model is re-asked with its own error). */
  repairAttempts?: number;
  /** Model override for tests and one-off escalations. */
  model?: { provider: string; model: string };
  fetchImpl?: typeof fetch;
  /**
   * Contact details to strip before sending. Defaults to the local vault. Passing `null`
   * disables redaction, which only tests should do.
   */
  contacts?: Partial<ContactInfo> | null;
}

interface RawCompletion {
  text: string;
  telemetry: ModelTelemetry;
}

interface OpenRouterResponse {
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string; code?: number | string };
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  // Models sometimes wrap JSON in a fenced block despite instructions.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const firstBracket = trimmed.indexOf("[");
  const starts = [firstBrace, firstBracket].filter((i) => i >= 0);
  if (starts.length === 0) return trimmed;
  const start = Math.min(...starts);
  const lastBrace = trimmed.lastIndexOf("}");
  const lastBracket = trimmed.lastIndexOf("]");
  const end = Math.max(lastBrace, lastBracket);
  return end > start ? trimmed.slice(start, end + 1) : trimmed.slice(start);
}

async function callOpenRouter(
  messages: ChatMessage[],
  choice: { provider: string; model: string },
  stage: ReasoningStage,
  maxTokens: number,
  temperature: number,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<RawCompletion> {
  let apiKey: string;
  try {
    apiKey = await resolveKey(choice.provider);
  } catch (error) {
    if (error instanceof MissingKeyError) {
      throw new AiUnavailableError(stage, error.message, error.hint);
    }
    if (error instanceof KeyFileError) {
      throw new AiUnavailableError(stage, error.message, error.hint);
    }
    throw error;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  let response: Response;
  try {
    response = await fetchImpl(`${OPENROUTER_URL}`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        // OpenRouter uses these for attribution only.
        "HTTP-Referer": "http://localhost",
        "X-Title": "Resume Intelligence",
      },
      body: JSON.stringify({
        model: choice.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
      }),
    });
  } catch (error) {
    clearTimeout(timer);
    const aborted = (error as Error).name === "AbortError";
    throw new AiUnavailableError(
      stage,
      aborted ? `The ${choice.provider} request timed out after ${Math.round(timeoutMs / 1000)}s.` : `Could not reach ${choice.provider}: ${redact((error as Error).message)}`,
      aborted ? "Try again, or raise the timeout with RESUME_AI_TIMEOUT_MS." : "Check your network connection and that the provider is reachable.",
    );
  }
  clearTimeout(timer);
  const latencyMs = Date.now() - started;

  const rawBody = await response.text();
  if (!response.ok) {
    let upstream = "";
    try {
      const parsed = JSON.parse(rawBody) as OpenRouterResponse;
      upstream = parsed.error?.message ?? "";
    } catch {
      upstream = rawBody.slice(0, 300);
    }
    const hint =
      response.status === 401 || response.status === 403
        ? "The API key was rejected. Check the key in provider-keys.json."
        : response.status === 402
          ? "The provider reports insufficient credit for this model."
          : response.status === 429
            ? "Rate limited by the provider. Wait a moment and retry."
            : response.status === 404
              ? `The model "${choice.model}" was not found on ${choice.provider}.`
              : "Check the model id and provider status.";
    throw new AiUnavailableError(
      stage,
      `${choice.provider} returned ${response.status}${upstream ? `: ${redact(upstream)}` : ""}.`,
      hint,
    );
  }

  let parsed: OpenRouterResponse;
  try {
    parsed = JSON.parse(rawBody) as OpenRouterResponse;
  } catch {
    throw new AiResponseError(stage, "The provider returned a response that was not JSON.", "Retry; if it persists the provider may be degraded.", redact(rawBody.slice(0, 300)));
  }

  if (parsed.error?.message) {
    throw new AiUnavailableError(stage, `${choice.provider}: ${redact(parsed.error.message)}`, "Check the model id and provider status.");
  }

  const text = parsed.choices?.[0]?.message?.content ?? "";
  const promptTokens = parsed.usage?.prompt_tokens ?? 0;
  const completionTokens = parsed.usage?.completion_tokens ?? 0;
  const totalTokens = parsed.usage?.total_tokens ?? promptTokens + completionTokens;

  return {
    text,
    telemetry: {
      provider: choice.provider,
      model: choice.model,
      stage,
      promptTokens,
      completionTokens,
      totalTokens,
      latencyMs,
      estimatedCostUsd: estimateCost(choice.model, promptTokens, completionTokens),
      finishReason: parsed.choices?.[0]?.finish_reason,
    },
  };
}

/**
 * Ask a stage for a schema-valid JSON object. On an invalid response the model is
 * re-asked once with its own validation error attached, which is far more effective
 * than retrying blind.
 */
export async function completeJson<T extends z.ZodTypeAny>(options: ChatOptions<T>): Promise<{
  data: z.infer<T>;
  telemetry: ModelTelemetry;
  /** What was removed before the request, so the UI can say so. */
  redaction?: { counts: Record<string, number>; note: string };
}> {
  const choice = options.model ?? modelFor(options.stage);
  const maxTokens = options.maxTokens ?? 3000;
  const temperature = options.temperature ?? 0.2;
  const timeoutMs = options.timeoutMs ?? Number(process.env.RESUME_AI_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const repairAttempts = options.repairAttempts ?? 1;
  const fetchImpl = options.fetchImpl ?? fetch;

  // The vault is read here rather than passed down, so a new contact detail takes effect
  // on the very next call without touching any worker.
  const contacts =
    options.contacts === null ? null : (options.contacts ?? (await loadContacts().catch(() => ({}))));
  const redacted = contacts ? redactText(options.user, contacts) : null;
  const userContent = redacted ? redacted.text : options.user;
  const restore = (value: string) => (redacted && redacted.map ? restoreText(value, redacted.map) : value);

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${options.system}\n\nRespond with a single JSON object and nothing else. No prose, no markdown fences.`,
    },
    { role: "user", content: userContent },
  ];

  let lastError = "";
  let telemetryTotal: ModelTelemetry | undefined;

  for (let attempt = 0; attempt <= repairAttempts; attempt += 1) {
    const result = await callOpenRouter(messages, choice, options.stage, maxTokens, temperature, timeoutMs, fetchImpl);
    const previous: ModelTelemetry | undefined = telemetryTotal;
    telemetryTotal = previous
      ? {
          ...previous,
          promptTokens: previous.promptTokens + result.telemetry.promptTokens,
          completionTokens: previous.completionTokens + result.telemetry.completionTokens,
          totalTokens: previous.totalTokens + result.telemetry.totalTokens,
          latencyMs: previous.latencyMs + result.telemetry.latencyMs,
          estimatedCostUsd:
            previous.estimatedCostUsd === null || result.telemetry.estimatedCostUsd === null
              ? null
              : previous.estimatedCostUsd + result.telemetry.estimatedCostUsd,
        }
      : result.telemetry;

    if (!result.text.trim()) {
      lastError = "The model returned an empty response.";
      messages.push({ role: "assistant", content: "(empty)" });
      messages.push({ role: "user", content: "Your last response was empty. Return only the JSON object described above." });
      continue;
    }

    let candidate: unknown;
    try {
      candidate = JSON.parse(extractJson(result.text));
    } catch (error) {
      lastError = `The response was not valid JSON: ${(error as Error).message}`;
      messages.push({ role: "assistant", content: result.text.slice(0, 2000) });
      messages.push({ role: "user", content: `That was not valid JSON. Return only a JSON object. Parser said: ${lastError}` });
      continue;
    }

    const parsed = options.schema.safeParse(candidate);
    if (parsed.success) {
      // Put real contact details back into anything the model echoed, so redaction is
      // invisible downstream while the model itself never saw them.
      const restored = redacted && Object.keys(redacted.map).length
        ? (restoreDeep(parsed.data, restore) as z.infer<T>)
        : parsed.data;
      // Report the accumulated usage so a repaired call still shows its true cost.
      return {
        data: restored,
        telemetry: telemetryTotal ?? result.telemetry,
        redaction: redacted
          ? { counts: redacted.counts, note: describeRedaction(redacted.counts) }
          : undefined,
      };
    }

    const issues = parsed.error.issues
      .slice(0, 6)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    lastError = `The JSON did not match the required shape: ${issues}`;
    messages.push({ role: "assistant", content: result.text.slice(0, 2000) });
    messages.push({
      role: "user",
      content: `That JSON failed validation. Fix exactly these problems and return the corrected object only: ${issues}`,
    });
  }

  throw new AiResponseError(
    options.stage,
    `The model did not return usable output after ${repairAttempts + 1} attempt(s).`,
    "Retry. If it keeps happening, the model may be truncating output; try a larger max token budget.",
    lastError,
  );
}

/** Cheap connectivity probe used by the settings panel. Never throws. */
export async function checkProvider(provider = "openrouter"): Promise<{
  ok: boolean;
  provider: string;
  model: string;
  detail: string;
}> {
  const choice = modelFor("resume_critic", { provider });
  try {
    const key = await resolveKey(provider);
    if (!key) throw new Error("no key");
    return { ok: true, provider: choice.provider, model: choice.model, detail: "Key found." };
  } catch (error) {
    return {
      ok: false,
      provider: choice.provider,
      model: choice.model,
      detail: redact((error as Error).message),
    };
  }
}

export const _internal = { extractJson, OPENROUTER_URL };
