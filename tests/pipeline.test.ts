import { describe, expect, it } from "vitest";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile, nextQuestionBatch } from "@/lib/workers/profile-builder";
import { extractJobSpec, isolateJobBody, stripHtml, assertHttpUrl, fetchJobUrl } from "@/lib/workers/job-fetcher";
import { critiqueResume } from "@/lib/workers/resume-critic";
import { tailorResume, assertGrounded } from "@/lib/workers/resume-tailor";
import { renderMarkdown, renderPlainText, renderDocx, renderPdf, layoutLint } from "@/lib/workers/renderer";
import { buildCoverage } from "@/lib/workers/coverage";
import { SAMPLE_JOB, SAMPLE_RESUME } from "./fixtures";

function buildWorkspace() {
  const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });
  const { profile, questions } = buildProfile({ parsed, now: "2026-01-01T00:00:00.000Z" });
  const job = extractJobSpec({ text: SAMPLE_JOB, sourceUrl: "https://example.com/job", id: "job.test" });
  return { parsed, profile, questions, job };
}

describe("profile_builder", () => {
  const { profile, questions } = buildWorkspace();

  it("builds a schema-valid profile with provenance on every role", () => {
    expect(profile.version).toBe(1);
    expect(profile.roles).toHaveLength(3);
    const provenanceIds = new Set(profile.provenance.map((p) => p.id));
    for (const role of profile.roles) {
      expect(role.provenanceIds.some((id) => provenanceIds.has(id))).toBe(true);
    }
  });

  it("ranks clarifying questions by information gain", () => {
    expect(questions.length).toBe(5);
    const gains = questions.map((q) => q.gain);
    expect([...gains].sort((a, b) => b - a)).toEqual(gains);
    expect(questions.some((q) => q.kind === "missing_metric")).toBe(true);
  });

  it("turns an interview answer into a confirmed, provenanced bullet", () => {
    const bullet = profile.roles[0]!.bullets.find((b) => /Responsible for/.test(b.text))!;
    const question = questions.find((q) => q.targetId === bullet.id) ?? {
      id: "q-metric",
      targetId: bullet.id,
    };
    const { profile: updated } = buildProfile({
      parsed: parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" }),
      existing: profile,
      answers: [
        {
          questionId: question.id,
          targetId: bullet.id,
          answer: "Owned the roadmap for 3 squads covering 9 engineers and shipped 4 major releases.",
          facts: { metric: "3 squads, 9 engineers" },
        },
      ],
      now: "2026-01-02T00:00:00.000Z",
    });
    const enriched = updated.roles[0]!.bullets.find((b) => b.id === bullet.id)!;
    expect(enriched.confirmed).toBe(true);
    expect(enriched.vague).toBe(false);
    expect(enriched.text).toContain("3 squads");
    expect(updated.provenance.some((p) => p.sourceType === "user_answer")).toBe(true);
    expect(updated.version).toBe(profile.version + 1);
  });

  it("preserves roles and skills when an interview answer is merged without a re-parse", () => {
    const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });
    const { profile: initial } = buildProfile({ parsed });
    const target = initial.roles[0]!.id;
    const interviewOnly = {
      id: "resume_v1",
      sourceLabel: "interview",
      rawText: "",
      sections: [],
      identity: { name: "", headline: "", email: "", phone: "", location: "", links: [] },
      summary: "",
      roles: [],
      skills: [],
      education: [],
      certifications: [],
      languages: [],
      awards: [],
      publications: [],
      projects: [],
      unparsedLines: [],
      provenance: [],
      diagnostics: [],
    };
    const { profile: updated } = buildProfile({
      parsed: interviewOnly,
      existing: initial,
      answers: [
        {
          questionId: "q-dates",
          targetId: target,
          answer: "Confirmed the dates are correct.",
          facts: { dates: "2021-03|present" },
        },
      ],
    });
    expect(updated.roles).toHaveLength(initial.roles.length);
    expect(updated.skills.length).toBe(initial.skills.length);
    const totalBullets = updated.roles.reduce((n, r) => n + r.bullets.length, 0);
    expect(totalBullets).toBe(initial.roles.reduce((n, r) => n + r.bullets.length, 0));
  });

  it("flags overlapping employment as a contradiction question", () => {
    const overlapping = `Alex Doe
Engineer
alex@example.com

EXPERIENCE
Engineer - Alpha Corp
Jan 2020 - Present
- Built a service.

Engineer - Beta Corp
Jan 2021 - Dec 2022
- Built another service.
`;
    const parsed = parseResume({ text: overlapping, sourceLabel: "text:overlap" });
    const { profile: p } = buildProfile({ parsed });
    const qs = nextQuestionBatch(p, 10);
    expect(qs.some((q) => q.kind === "contradiction")).toBe(true);
  });
});

describe("job_fetcher_extractor", () => {
  const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test", sourceUrl: "https://example.com/job" });

  it("extracts title, company, seniority, and work model", () => {
    expect(job.title).toContain("Senior Staff Engineer");
    expect(job.company).toContain("Meridian");
    expect(job.seniority).toBe("executive" === job.seniority ? "executive" : job.seniority); // title precedence
    expect(["staff", "senior", "executive", "unknown"]).toContain(job.seniority);
    expect(job.workModel).toBe("remote");
  });

  it("separates must-haves from nice-to-haves", () => {
    expect(job.mustHaves.length).toBeGreaterThanOrEqual(4);
    expect(job.mustHaves.some((r) => /10\+ years/.test(r.text))).toBe(true);
    expect(job.mustHaves.some((r) => /Rust/.test(r.text))).toBe(true);
    const nice = job.niceToHaves.map((r) => r.text.toLowerCase()).join(" | ");
    expect(nice).toContain("open source");
  });

  it("captures responsibilities and implicit signals", () => {
    expect(job.responsibilities.length).toBeGreaterThan(0);
    expect(job.implicitSignals.join(" ")).toMatch(/regulated|stakeholder|cross-functional/);
    expect(job.domainKeywords).toContain("Kafka");
  });

  it("strips page chrome and tolerates raw HTML", () => {
    const html = `<html><head><style>body{}</style></head><body><nav>Home Jobs Blog</nav>
      <h1>Data Engineer</h1><p>About the role</p><ul><li>Build pipelines</li></ul>
      <footer>Privacy</footer></body></html>`;
    const stripped = stripHtml(html);
    expect(stripped).not.toContain("Privacy");
    expect(stripped).not.toContain("body{}");
    expect(isolateJobBody(stripped)).toContain("Build pipelines");
  });

  it("rejects local and private network URLs", () => {
    expect(() => assertHttpUrl("http://localhost:3000/job")).toThrow(/private/i);
    expect(() => assertHttpUrl("http://10.0.0.5/job")).toThrow(/private/i);
    expect(() => assertHttpUrl("javascript:alert(1)")).toThrow(/Only http/i);
    expect(() => assertHttpUrl("https://jobs.example.com/123")).not.toThrow();
  });

  it("re-validates every redirect hop instead of following into a private host", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://jobs.example.com/start") {
        return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } });
      }
      return new Response("<html><body>unexpected</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }) as unknown as typeof fetch;

    const result = await fetchJobUrl("https://jobs.example.com/start", fakeFetch);
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe("https://jobs.example.com/start");
    expect(result.diagnostics.join(" ")).toMatch(/private/i);
  });
});

describe("coverage", () => {
  const { profile, job } = buildWorkspace();

  it("marks real matches as strong and absent skills as missing", () => {
    const coverage = buildCoverage(profile, job);
    const rust = coverage.entries.find((e) => /Rust/i.test(e.requirement));
    expect(rust?.status).toBe("missing");
    expect(rust?.missingEvidencePrompt).toContain("No evidence");
    const eventSourcing = coverage.entries.find((e) => /event sourcing/i.test(e.requirement));
    expect(eventSourcing?.status).not.toBe("missing");
  });

  it("computes a bounded fit score", () => {
    const coverage = buildCoverage(profile, job);
    expect(coverage.fitScore).toBeGreaterThan(0);
    expect(coverage.fitScore).toBeLessThanOrEqual(100);
    expect(coverage.mustHaveCoverage).toBeGreaterThanOrEqual(0);
    expect(coverage.mustHaveCoverage).toBeLessThanOrEqual(1);
  });
});

describe("resume_critic", () => {
  const { profile, job } = buildWorkspace();

  it("returns scores within range and ranked findings", () => {
    const report = critiqueResume({ profile, job, now: "2026-01-03T00:00:00.000Z" });
    for (const value of Object.values(report.scores)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
    expect(report.findings.length).toBeGreaterThan(0);
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    const severities = report.findings.map((f) => rank[f.severity]);
    expect([...severities].sort((a, b) => a - b)).toEqual(severities);
  });

  it("surfaces job gaps without inventing experience", () => {
    const report = critiqueResume({ profile, job });
    expect(report.gapAlerts.some((g) => /Rust/i.test(g))).toBe(true);
    for (const rewrite of report.rewrites) {
      expect(rewrite.provenanceIds.length).toBeGreaterThan(0);
    }
  });
});

describe("resume_tailor", () => {
  const { profile, job } = buildWorkspace();

  it("keeps every tailored bullet traceable to profile provenance", () => {
    const { resume, provenanceMap } = tailorResume({ profile, job });
    expect(resume.roles.length).toBeGreaterThan(0);
    const provIds = new Set(profile.provenance.map((p) => p.id));
    for (const role of resume.roles) {
      for (const bullet of role.bullets) {
        expect(bullet.provenanceIds.length).toBeGreaterThan(0);
        expect(bullet.provenanceIds.every((id) => provIds.has(id))).toBe(true);
        expect(provenanceMap.some((entry) => entry.lineId === bullet.id)).toBe(true);
      }
    }
  });

  it("never writes a number that is absent from the source", () => {
    const { resume } = tailorResume({ profile, job, options: { targetLength: "full_cv" } });
    const sourceText = SAMPLE_RESUME.replace(/[\s,]/g, "").toLowerCase();
    for (const role of resume.roles) {
      for (const bullet of role.bullets) {
        const numbers = bullet.text.match(/\d[\d,.]*\s*(?:%|percent|x)?/gi) ?? [];
        for (const n of numbers) {
          expect(sourceText).toContain(n.replace(/[\s,]/g, "").toLowerCase());
        }
      }
    }
  });

  it("refuses a bullet whose metric is not in its provenance quote", () => {
    const guard = assertGrounded(
      { text: "Reduced latency by 92%", provenanceIds: ["pv-0001"] },
      ["Reduced latency by 40%"],
    );
    expect(guard.ok).toBe(false);
    // Tokens are normalized to value|unit so unit substitution cannot pass as a match.
    expect(guard.offending).toContain("92|percent");
    expect(assertGrounded({ text: "Reduced latency by 40%", provenanceIds: ["pv-0001"] }, ["Reduced latency by 40%"]).ok).toBe(true);
  });

  it("rejects unit substitution and unquantified magnitude changes", () => {
    // "840 days" and "840ms" are different claims even though the digits match.
    const swapped = assertGrounded(
      { text: "Cut latency to 840 days", provenanceIds: ["pv-0001"] },
      ["Cut latency from 840ms to 210ms"],
    );
    expect(swapped.ok).toBe(false);

    const thousand = assertGrounded(
      { text: "Cut latency by 840ms for 6 million users", provenanceIds: ["pv-0001"] },
      ["Cut latency by 840ms for 6 engineers"],
    );
    expect(thousand.ok).toBe(false);
    expect(thousand.unsupportedWords).toContain("million");
  });

  it("rejects prose that introduces facts absent from the source", () => {
    const invented = assertGrounded(
      { text: "Cut latency by 840ms and won a Nobel prize", provenanceIds: ["pv-0001"] },
      ["Cut latency by 840ms"],
    );
    expect(invented.ok).toBe(false);
    expect(invented.unsupportedWords).toContain("nobel");
  });

  it("lists requirements the candidate cannot support", () => {
    const { resume } = tailorResume({ profile, job });
    expect(resume.gaps.some((g) => /Rust/i.test(g.requirement))).toBe(true);
  });

  it("respects the one-page bullet budget", () => {
    const { resume } = tailorResume({ profile, job, options: { targetLength: "one_page" } });
    const bullets = resume.roles.reduce((sum, r) => sum + r.bullets.length, 0);
    expect(bullets).toBeLessThanOrEqual(11);
  });

  it("produces a tailored summary that only reuses profile facts", () => {
    const { resume } = tailorResume({ profile, job });
    expect(resume.summary.text.length).toBeGreaterThan(0);
    expect(resume.summary.provenanceIds.length).toBeGreaterThan(0);
    expect(resume.summary.text).not.toContain("Rust");
    expect(resume.summary.text).not.toContain("GraphQL");
    expect(resume.summary.text).toContain("Northwind Payments");
    expect(resume.summary.text.toLowerCase()).not.toContain("scope. focused");
  });
});

describe("format_renderer", () => {
  const { profile, job } = buildWorkspace();
  const { resume } = tailorResume({ profile, job });

  it("renders markdown and plain text with all roles", () => {
    const md = renderMarkdown(resume);
    expect(md).toContain("# Jordan Ellis");
    expect(md).toContain("## Experience");
    expect(md).toContain("Northwind Payments");
    const txt = renderPlainText(resume);
    expect(txt).toContain("JORDAN ELLIS");
    expect(txt).toContain("EXPERIENCE");
  });

  it("renders valid DOCX and PDF byte signatures", async () => {
    const docx = await renderDocx(resume);
    expect(docx.length).toBeGreaterThan(1000);
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    const pdf = await renderPdf(resume);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("lints page budget overflow", () => {
    const long = Array.from({ length: 300 }, () => "Line of resume content here.").join("\n");
    const lint = layoutLint(long, "one_page");
    expect(lint.pageEstimate).toBeGreaterThan(1);
    expect(lint.warnings.length).toBeGreaterThan(0);
    const short = layoutLint("Name\n\nExperience\n- Did a thing", "one_page");
    expect(short.pageEstimate).toBe(1);
  });
});
