import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { critiqueResumeWithModel } from "@/lib/workers/ai-critic";
import { tailorResumeWithModel, extractedNamedTerms } from "@/lib/workers/ai-tailor";
import { questionWithModel } from "@/lib/workers/ai-questioner";
import { analyzeJobWithModel } from "@/lib/workers/ai-job-analyzer";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { SAMPLE_JOB, SAMPLE_RESUME } from "./fixtures";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { useFakeProviderKey } from "./helpers";

// Every call here is mocked, but the client still needs a key file to exist.
let keyCleanup: () => Promise<void>;
beforeAll(async () => {
  keyCleanup = (await useFakeProviderKey()).cleanup;
});
afterAll(async () => {
  await keyCleanup?.();
});

const { profile } = buildProfile({ parsed: parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" }) });
const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.guard" });

function envelope(content: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

const ledgerBullet = profile.roles[0]!.bullets[0]!;

describe("artifact verification distinguishes copied text from rewritten text", () => {
  it("accepts a rephrased line whose evidence is intact", () => {
    const { profile } = buildProfile({ parsed: parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" }) });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.verify" });
    const { resume, provenanceMap } = tailorResume({ profile, job });
    // The deterministic tailor copies wording, so it passes under the strict check too.
    expect(verifyArtifact(resume, provenanceMap, { strict: true }).ok).toBe(true);
    expect(verifyArtifact(resume, provenanceMap).ok).toBe(true);

    // Now rephrase a line the way a model would: same facts, different verb.
    const rephrased = structuredClone(resume);
    const first = rephrased.roles[0]!.bullets[0]!;
    first.text = first.text.replace(/^Led /, "Owned ");
    const lenient = verifyArtifact(rephrased, provenanceMap);
    const strict = verifyArtifact(rephrased, provenanceMap, { strict: true });
    expect(lenient.ok).toBe(true);
    expect(strict.ok).toBe(false);
  });

  it("still rejects an invented number in a rephrased line", () => {
    const { profile } = buildProfile({ parsed: parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" }) });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.verify2" });
    const { resume, provenanceMap } = tailorResume({ profile, job });
    const tampered = structuredClone(resume);
    tampered.roles[0]!.bullets[0]!.text = "Cut p99 latency by 97% for 40M accounts.";
    const check = verifyArtifact(tampered, provenanceMap);
    expect(check.ok).toBe(false);
    expect(check.findings.some((f) => /97/.test(f.finding))).toBe(true);
  });

  it("rejects an invented number in the summary", () => {
    const { profile } = buildProfile({ parsed: parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" }) });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.verify3" });
    const { resume, provenanceMap } = tailorResume({ profile, job });
    const tampered = structuredClone(resume);
    tampered.summary.text = `${tampered.summary.text} Saved $50M.`;
    const check = verifyArtifact(tampered, provenanceMap);
    expect(check.ok).toBe(false);
    expect(check.findings.some((f) => /50/.test(f.finding))).toBe(true);
  });
});

describe("tailor: the model is allowed to rephrase but not to invent", () => {
  it("keeps a genuine rewrite and drops a fabricated metric", async () => {
    const content = {
      summary: "",
      roles: [
        {
          roleId: "resume_v1.role1",
          bullets: [
            {
              sourceBulletIds: [ledgerBullet.id],
              text: "Rebuilt the ledger as event-sourced microservices, cutting p99 latency from 840ms to 210ms across 40M accounts.",
            },
            {
              sourceBulletIds: [ledgerBullet.id],
              text: "Cut p99 latency by 96% for 40M accounts.",
            },
          ],
        },
      ],
      skillOrder: [],
    };
    const result = await tailorResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    const texts = result.resume.roles.flatMap((r) => r.bullets.map((b) => b.text));
    expect(texts.some((t) => /840ms to 210ms/.test(t))).toBe(true);
    // 96% is not in the source, so it cannot survive.
    expect(texts.some((t) => /96%/.test(t))).toBe(false);
    expect(result.dropped.join(" ")).toMatch(/invented number/);
  });

  it("rejects a technology the profile never mentions", async () => {
    const content = {
      summary: "",
      roles: [
        {
          roleId: "resume_v1.role1",
          bullets: [{ sourceBulletIds: [ledgerBullet.id], text: "Rebuilt the ledger using Rust and GraphQL federation." }],
        },
      ],
      skillOrder: [],
    };
    const result = await tailorResumeWithModel({ profile, job, fetchImpl: envelope(content) }).catch((e) => e);
    // Everything was rejected, so the call fails rather than shipping an empty resume.
    expect(result).toBeInstanceOf(Error);
    expect(String(result.message)).toMatch(/no bullet that could be verified/i);
  });

  it("never lets the model add a number to the summary", async () => {
    const content = {
      summary: "Staff engineer who saved $42M in payment costs.",
      roles: [{ roleId: "resume_v1.role1", bullets: [{ sourceBulletIds: [ledgerBullet.id], text: ledgerBullet.text }] }],
      skillOrder: [],
    };
    const result = await tailorResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    expect(result.resume.summary.text).not.toContain("42");
    expect(result.dropped.join(" ")).toMatch(/summary/);
    // A usable summary is still produced from the candidate's own words.
    expect(result.resume.summary.text.length).toBeGreaterThan(0);
  });

  it("allows a reordered skill list but only from real skills", async () => {
    const content = {
      summary: "",
      roles: [{ roleId: "resume_v1.role1", bullets: [{ sourceBulletIds: [ledgerBullet.id], text: ledgerBullet.text }] }],
      skillOrder: ["Kafka", "TotallyNotASkill", "TypeScript"],
    };
    const result = await tailorResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    expect(result.resume.skills[0]).toBe("Kafka");
    expect(result.resume.skills).not.toContain("TotallyNotASkill");
  });

  it("rejects a bullet that cites a source bullet id that does not exist", async () => {
    const content = {
      summary: "",
      roles: [{ roleId: "resume_v1.role1", bullets: [{ sourceBulletIds: ["resume_v1.b99"], text: "Did something vague." }] }],
      skillOrder: [],
    };
    await expect(tailorResumeWithModel({ profile, job, fetchImpl: envelope(content) })).rejects.toThrow(
      /no bullet that could be verified/i,
    );
  });

  it("finds named entities but ignores ordinary verbs", () => {
    expect(extractedNamedTerms("Rebuilt the ledger using Rust and Kafka.")).toContain("Rust");
    expect(extractedNamedTerms("Led migration of the ledger service")).not.toContain("Led");
    expect(extractedNamedTerms("Reduced reconciliation incidents by 63%")).toHaveLength(0);
  });
});

describe("critic: rewrites go through the same guard", () => {
  it("drops a model rewrite that invents a metric", async () => {
    const content = {
      scores: { clarity: 70, impactDensity: 60, specificity: 50, levelCalibration: 80, atsReadiness: 90 },
      strengths: ["Strong quantified outcomes"],
      findings: [{ severity: "high", area: "impact_evidence", finding: "Some bullets are duties.", suggestion: "Add results." }],
      rewrites: [
        { bulletId: ledgerBullet.id, after: "Cut latency by 99% for 40M accounts.", rationale: "stronger" },
      ],
      gapAlerts: [],
    };
    const { report } = await critiqueResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    expect(report.rewrites).toHaveLength(0);
    expect((report as { rejectedRewrites?: string[] }).rejectedRewrites?.length).toBe(1);
    expect(report.source).toBe("llm");
  });

  it("keeps the deterministic grounding score even if the model flatters it", async () => {
    const content = {
      scores: { clarity: 95, impactDensity: 95, specificity: 95, levelCalibration: 95, atsReadiness: 95 },
      strengths: [],
      findings: [],
      rewrites: [],
      gapAlerts: [],
    };
    const { report } = await critiqueResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    // The profile is fully provenanced, so grounding stays at 100 from the deterministic pass.
    expect(report.scores.grounding).toBe(100);
    expect(report.scores.overall).toBeLessThan(100);
  });

  it("accepts findings as plain strings, which is a common model shape", async () => {
    const content = {
      scores: { clarity: 60, impactDensity: 50, specificity: 50, levelCalibration: 60, atsReadiness: 70 },
      strengths: [],
      findings: ["The summary reads as a job description rather than a positioning statement."],
      rewrites: [],
      gapAlerts: [],
    };
    const { report } = await critiqueResumeWithModel({ profile, job, fetchImpl: envelope(content) });
    expect(report.findings.at(0)?.finding).toMatch(/positioning statement/);
  });
});

describe("questioner: only asks about things that exist", () => {
  it("discards questions aimed at unknown profile ids", async () => {
    const content = {
      questions: [
        { targetId: "made-up-id", kind: "missing_metric", question: "Fabricated target?", gain: 0.9 },
        { targetId: ledgerBullet.id, kind: "missing_scope", question: "How many accounts did the ledger migration cover day to day?", why: "Scale", gain: 0.8 },
      ],
    };
    const { questions } = await questionWithModel({ profile, fetchImpl: envelope(content) });
    expect(questions.some((q) => q.question.includes("Fabricated target"))).toBe(false);
    expect(questions.some((q) => q.targetId === ledgerBullet.id)).toBe(true);
  });

  it("falls back to the deterministic set when the model returns nothing usable", async () => {
    const { questions } = await questionWithModel({ profile, fetchImpl: envelope({ questions: [] }) });
    expect(questions.length).toBeGreaterThan(0);
  });
});

describe("job analyzer: model output is validated and normalised", () => {
  it("normalises seniority and work model, and ignores placeholder strings", async () => {
    const content = {
      title: "Not specified",
      company: "Meridian Financial",
      location: "Not specified",
      workModel: "Remote (US)",
      seniority: "Staff level",
      mustHaves: ["10+ years of software engineering experience"],
      niceToHaves: ["Open source contributions"],
      responsibilities: ["Own the ledger architecture"],
      implicitSignals: ["Regulated environment"],
      domainKeywords: ["Kafka", "ledger"],
      alignmentThemes: ["scale under audit"],
    };
    const { job: analysed, alignmentThemes } = await analyzeJobWithModel({
      text: SAMPLE_JOB,
      id: "job.live",
      fetchImpl: envelope(content),
    });
    expect(analysed.title).toBe("Senior Staff Engineer, Payments Platform");
    expect(analysed.workModel).toBe("remote");
    expect(analysed.seniority).toBe("staff");
    expect(analysed.mustHaves[0]?.text).toMatch(/10\+ years/);
    expect(alignmentThemes).toEqual(["scale under audit"]);
  });

  it("keeps the deterministic requirements when the model returns none", async () => {
    const content = { mustHaves: [], niceToHaves: [], responsibilities: [] };
    const { job: analysed } = await analyzeJobWithModel({ text: SAMPLE_JOB, id: "job.fallback", fetchImpl: envelope(content) });
    expect(analysed.mustHaves.length).toBeGreaterThan(0);
  });
});
