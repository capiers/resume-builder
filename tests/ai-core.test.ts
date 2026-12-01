import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { availableProviders, clearKeyCache, collectProviderKeys, hasKey, keysPath, maskKey, redact, resolveKey } from "@/lib/ai/keys";
import { DEFAULT_MODEL, estimateCost, modelFor } from "@/lib/ai/models";
import { completeJson, AiResponseError, AiUnavailableError } from "@/lib/ai/openrouter";
import { z } from "zod";

let dir: string;
let keyFile: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "ri-keys-"));
  keyFile = path.join(dir, "provider-keys.json");
  await fs.writeFile(
    keyFile,
    JSON.stringify({
      openrouter: "sk-or-v1-abcdefghijklmnop",
      openai: "sk-proj-abcdefghijklmnop",
      anthropic: "sk-ant-abcdefghijklmnop",
    }),
    "utf8",
  );
  process.env.PROVIDER_KEYS_PATH = keyFile;
  clearKeyCache();
});

afterEach(async () => {
  delete process.env.PROVIDER_KEYS_PATH;
  delete process.env.RESUME_AI_MODEL;
  delete process.env.RESUME_AI_PROVIDER;
  clearKeyCache();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("key resolver", () => {
  it("reads the provider from a flat key map", async () => {
    expect(await resolveKey("openrouter")).toBe("sk-or-v1-abcdefghijklmnop");
    expect(await hasKey("anthropic")).toBe(true);
  });

  it("handles nested provider maps and provider objects", () => {
    const nested = { providers: { openrouter: "sk-or-v1-nested-key-1234" } };
    const out: string[] = [];
    collectProviderKeys(nested, "openrouter", out);
    expect(out).toEqual(["sk-or-v1-nested-key-1234"]);

    const objectShape = { openrouter: { apiKey: "sk-or-v1-object-key-5678" } };
    const out2: string[] = [];
    collectProviderKeys(objectShape, "openrouter", out2);
    expect(out2).toEqual(["sk-or-v1-object-key-5678"]);
  });

  it("accepts the OPENROUTER_API_KEY spelling", () => {
    const out: string[] = [];
    collectProviderKeys({ OPENROUTER_API_KEY: "sk-or-v1-env-style-9999" }, "openrouter", out);
    expect(out).toEqual(["sk-or-v1-env-style-9999"]);
  });

  it("picks up a rotated key without a restart", async () => {
    expect(await resolveKey("openrouter")).toBe("sk-or-v1-abcdefghijklmnop");
    // Give the file a distinct mtime so the cache invalidates the way it would on Windows.
    await new Promise((r) => setTimeout(r, 20));
    await fs.writeFile(keyFile, JSON.stringify({ openrouter: "sk-or-v1-rotated-key-0000" }), "utf8");
    expect(await resolveKey("openrouter")).toBe("sk-or-v1-rotated-key-0000");
  });

  it("reports which providers are available without exposing secrets", async () => {
    const providers = await availableProviders();
    expect(providers).toEqual(["anthropic", "openai", "openrouter"]);
  });

  it("fails with an actionable message when a provider is absent", async () => {
    await fs.writeFile(keyFile, JSON.stringify({ openai: "sk-proj-abcdefghijklmnop" }), "utf8");
    clearKeyCache();
    await expect(resolveKey("openrouter")).rejects.toThrow(/No API key for "openrouter"/);
    try {
      await resolveKey("openrouter");
    } catch (error) {
      expect((error as { hint: string }).hint).toContain("picked up immediately");
    }
  });

  it("reports the configured path", () => {
    expect(keysPath()).toBe(keyFile);
  });

  it("redacts secrets from arbitrary text", () => {
    const text = "Authorization: Bearer sk-or-v1-abcdefghijklmnop and api_key=sk-proj-secretvalue123";
    const safe = redact(text);
    expect(safe).not.toContain("abcdefghijklmnop");
    expect(safe).not.toContain("secretvalue123");
  });

  it("masks a key for display", () => {
    const masked = maskKey("sk-or-v1-abcdefghijklmnop");
    expect(masked).toContain("…");
    expect(masked).not.toContain("abcdefghijklmnop");
  });
});

describe("model routing", () => {
  it("defaults every stage to the configured OpenRouter model", () => {
    for (const stage of ["resume_critic", "resume_tailor", "interview_questioner", "job_url_analyzer"] as const) {
      const choice = modelFor(stage);
      expect(choice.provider).toBe("openrouter");
      expect(choice.model).toBe(DEFAULT_MODEL);
    }
  });

  it("allows a per-stage escalation without touching worker code", () => {
    process.env.RESUME_AI_MODEL_RESUME_TAILOR = "anthropic/claude-sonnet-4.5";
    expect(modelFor("resume_tailor").model).toBe("anthropic/claude-sonnet-4.5");
    // Other stages are unaffected.
    expect(modelFor("resume_critic").model).toBe(DEFAULT_MODEL);
  });

  it("keeps an OpenRouter vendor-prefixed model id intact", () => {
    // "anthropic/claude-…" is a model id on OpenRouter, not a request to change provider.
    process.env.RESUME_AI_MODEL = "anthropic/claude-sonnet-4.5";
    const choice = modelFor("resume_critic");
    expect(choice.provider).toBe("openrouter");
    expect(choice.model).toBe("anthropic/claude-sonnet-4.5");
  });

  it("switches provider only when asked explicitly", () => {
    process.env.RESUME_AI_PROVIDER = "openai";
    process.env.RESUME_AI_MODEL = "gpt-5";
    const choice = modelFor("resume_critic");
    expect(choice.provider).toBe("openai");
    expect(choice.model).toBe("gpt-5");
  });

  it("strips an explicit openrouter/ prefix so the API gets a valid id", () => {
    process.env.RESUME_AI_MODEL = "openrouter/deepseek/deepseek-v4.1-flash-1017";
    expect(modelFor("resume_critic").model).toBe("deepseek/deepseek-v4.1-flash-1017");
  });

  it("estimates cost only for known models", () => {
    expect(estimateCost(DEFAULT_MODEL, 1_000_000, 0)).toBeGreaterThan(0);
    expect(estimateCost("some/unknown-model", 1000, 1000)).toBeNull();
  });
});

const Echo = z.object({ answer: z.string() });

function mockFetch(content: string, usage = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }) {
  return (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;
}

describe("model client", () => {
  it("returns validated data and real telemetry", async () => {
    const result = await completeJson({
      stage: "resume_critic",
      schema: Echo,
      system: "s",
      user: "u",
      fetchImpl: mockFetch('{"answer":"hello"}'),
    });
    expect(result.data.answer).toBe("hello");
    expect(result.telemetry.totalTokens).toBe(18);
    expect(result.telemetry.model).toBe(DEFAULT_MODEL);
    expect(result.telemetry.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("recovers when JSON is wrapped in a markdown fence", async () => {
    const result = await completeJson({
      stage: "resume_critic",
      schema: Echo,
      system: "s",
      user: "u",
      fetchImpl: mockFetch('```json\n{"answer":"fenced"}\n```'),
    });
    expect(result.data.answer).toBe("fenced");
  });

  it("re-asks the model with its own validation error, then succeeds", async () => {
    let call = 0;
    const fetchImpl = (async () => {
      call += 1;
      const content = call === 1 ? '{"wrong":true}' : '{"answer":"fixed"}';
      return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const result = await completeJson({ stage: "resume_critic", schema: Echo, system: "s", user: "u", fetchImpl });
    expect(result.data.answer).toBe("fixed");
    expect(call).toBe(2);
  });

  it("fails loudly rather than inventing output when the model never complies", async () => {
    await expect(
      completeJson({ stage: "resume_critic", schema: Echo, system: "s", user: "u", fetchImpl: mockFetch("not json at all") }),
    ).rejects.toBeInstanceOf(AiResponseError);
  });

  it("surfaces a rejected key as an actionable error, not a silent fallback", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    try {
      await completeJson({ stage: "resume_critic", schema: Echo, system: "s", user: "u", fetchImpl });
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AiUnavailableError);
      expect((error as AiUnavailableError).hint).toMatch(/rejected/i);
    }
  });

  it("reports a missing key before making a request", async () => {
    await fs.writeFile(keyFile, JSON.stringify({ openai: "sk-proj-abcdefghijklmnop" }), "utf8");
    clearKeyCache();
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    await expect(
      completeJson({ stage: "resume_critic", schema: Echo, system: "s", user: "u", fetchImpl }),
    ).rejects.toBeInstanceOf(AiUnavailableError);
    expect(called).toBe(false);
  });
});
