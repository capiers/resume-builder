import { describe, expect, it } from "vitest";
import { authorProfile, blankProfile, ManualProfileInputSchema } from "@/lib/workers/profile-author";
import { buildProfile, nextQuestionBatch } from "@/lib/workers/profile-builder";
import { critiqueResume } from "@/lib/workers/resume-critic";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { tailorResume, assertGrounded } from "@/lib/workers/resume-tailor";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { renderMarkdown } from "@/lib/workers/renderer";
import type { ParsedResume } from "@/lib/workers/resume-parser";
import { SAMPLE_JOB } from "./fixtures";

const TYPED = {
  name: "Priya Raman",
  headline: "Operations Manager",
  email: "priya@example.com",
  phone: "",
  location: "Austin, TX",
  links: ["linkedin.com/in/priyaraman"],
  summary: "",
  roles: [
    {
      title: "Operations Manager",
      organization: "Harbor Logistics",
      location: "Austin, TX",
      start: "2019-04",
      end: "present",
      bullets: [
        "Rebuilt the dispatch schedule, cutting late deliveries by 31% across 240 weekly routes",
        "Led a team of 9 coordinators through a warehouse system migration",
      ],
    },
  ],
  skills: ["Fleet Planning", "SQL", "Process Design"],
  education: [
    { credential: "BA Economics", institution: "University of Texas", year: "2015" },
  ],
  certifications: ["Lean Six Sigma Green Belt (2018)"],
};

const emptyParse: ParsedResume = {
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

describe("from-scratch authoring", () => {
  it("builds a schema-valid profile from typed input", () => {
    const profile = authorProfile({ manual: TYPED, now: "2026-01-01T00:00:00.000Z" });
    expect(profile.identity.name).toBe("Priya Raman");
    expect(profile.roles).toHaveLength(1);
    expect(profile.roles[0]!.organization).toBe("Harbor Logistics");
    expect(profile.roles[0]!.bullets).toHaveLength(2);
    expect(profile.skills).toHaveLength(3);
    expect(profile.education[0]?.institution).toBe("University of Texas");
    expect(profile.certifications[0]?.year).toBe("2018");
  });

  it("cites every typed fact so it can be verified later", () => {
    const profile = authorProfile({ manual: TYPED });
    const byId = new Map(profile.provenance.map((p) => [p.id, p]));
    for (const role of profile.roles) {
      for (const bullet of role.bullets) {
        const quotes = bullet.provenanceIds.map((id) => byId.get(id)?.quote ?? "");
        expect(quotes).toContain(bullet.text);
        for (const id of bullet.provenanceIds) {
          expect(byId.get(id)?.sourceType).toBe("user_answer");
        }
      }
    }
  });

  it("rejects an empty name or an impossible date", () => {
    expect(ManualProfileInputSchema.safeParse({ ...TYPED, name: "" }).success).toBe(false);
    const badDate = { ...TYPED, roles: [{ ...TYPED.roles[0]!, start: "April 2019" }] };
    expect(ManualProfileInputSchema.safeParse(badDate).success).toBe(false);
  });

  it("rejects a role that ends before it starts", () => {
    const reversed = {
      ...TYPED,
      roles: [{ ...TYPED.roles[0]!, start: "2024-01", end: "2020-01" }],
    };
    const parsed = ManualProfileInputSchema.safeParse(reversed);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => /before the start date/i.test(i.message))).toBe(true);
    }
  });

  it("accepts a role that is still current", () => {
    const current = { ...TYPED, roles: [{ ...TYPED.roles[0]!, start: "2024-01", end: "present" }] };
    expect(ManualProfileInputSchema.safeParse(current).success).toBe(true);
  });

  it("never leaves a bullet citing text that no longer matches it", () => {
    const first = authorProfile({ manual: TYPED });
    // Same role, same dates, but the achievement text now carries a different number.
    const edited = {
      ...TYPED,
      roles: [{ ...TYPED.roles[0]!, bullets: ["Rebuilt the dispatch schedule, cutting late deliveries by 90%"] }],
    };
    const second = authorProfile({ manual: edited, existing: first });
    const bullet = second.roles[0]!.bullets[0]!;
    const quotes = bullet.provenanceIds.map((id) => second.provenance.find((p) => p.id === id)?.quote ?? "");
    expect(quotes).toContain(bullet.text);
    expect(assertGrounded({ text: bullet.text, provenanceIds: bullet.provenanceIds }, quotes).ok).toBe(true);
  });

  it("re-cites a role when its title changes", () => {
    const first = authorProfile({ manual: TYPED });
    const promoted = {
      ...TYPED,
      roles: [{ ...TYPED.roles[0]!, title: "Senior Operations Manager" }],
    };
    const second = authorProfile({ manual: promoted, existing: first });
    const role = second.roles[0]!;
    const quotes = role.provenanceIds.map((id) => second.provenance.find((p) => p.id === id)?.quote ?? "");
    expect(quotes.join(" ")).toContain("Senior Operations Manager");
  });

  it("keeps prior citations when an unchanged role is re-saved", () => {
    const first = authorProfile({ manual: TYPED });
    const second = authorProfile({ manual: TYPED, existing: first });
    expect(second.roles[0]!.id).toBe(first.roles[0]!.id);
    expect(second.roles[0]!.bullets[0]!.provenanceIds).toEqual(
      first.roles[0]!.bullets[0]!.provenanceIds,
    );
    expect(second.provenance).toHaveLength(first.provenance.length);
  });

  it("produces a resume that passes the grounding guard and artifact check", () => {
    const profile = authorProfile({ manual: TYPED });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume, provenanceMap, dropped } = tailorResume({ profile, job });
    // The posting asks for an engineer; this candidate is not one, so the "targeting"
    // sentence is dropped. Their own bullets must all survive.
    expect(dropped.every((d) => d.startsWith("summary"))).toBe(true);
    expect(dropped.join(" ")).not.toMatch(/deliveries|coordinators/);
    expect(resume.roles.length).toBeGreaterThan(0);
    expect(resume.roles.flatMap((r) => r.bullets)).toHaveLength(profile.roles[0]!.bullets.length);
    const check = verifyArtifact(resume, provenanceMap);
    expect(check.ok).toBe(true);
    const md = renderMarkdown(resume);
    expect(md).toContain("Priya Raman");
    expect(md).toContain("Harbor Logistics");
    expect(md).toContain("31%");
    expect(md).not.toMatch(/Nobel|invented/i);
  });

  it("critiques a typed profile without inventing anything", () => {
    const profile = authorProfile({ manual: TYPED });
    const report = critiqueResume({ profile, job: extractJobSpec({ text: SAMPLE_JOB, id: "j" }) });
    expect(report.scores.overall).toBeGreaterThan(0);
    expect(report.scores.grounding).toBe(100);
    for (const rewrite of report.rewrites) {
      expect(rewrite.provenanceIds.length).toBeGreaterThan(0);
      expect(
        assertGrounded({ text: rewrite.after, provenanceIds: rewrite.provenanceIds }, [rewrite.before]).ok,
      ).toBe(true);
    }
  });
});

describe("blank profile interview", () => {
  it("asks the backbone questions instead of returning nothing", () => {
    const blank = blankProfile();
    const questions = nextQuestionBatch(blank);
    expect(questions.length).toBeGreaterThan(0);
    const text = questions.map((q) => q.question).join(" ");
    expect(text).toMatch(/name should appear/i);
    expect(text).toMatch(/most recent job title/i);
    expect(text).toMatch(/strongest with/i);
  });

  it("understands a typed name answer", () => {    const blank = blankProfile();
    const { profile } = buildProfile({
      parsed: emptyParse,
      existing: blank,
      answers: [{ questionId: "missing_contact-identity", targetId: "identity", answer: "Priya Raman.", facts: {} }],
    });
    expect(profile.identity.name).toBe("Priya Raman");
  });

  it("turns 'Title at Employer' into a role and then accepts its first achievement", () => {
    const blank = blankProfile();
    const first = buildProfile({
      parsed: emptyParse,
      existing: blank,
      answers: [
        {
          questionId: "missing_ownership-rolenew1",
          targetId: "role.new.1",
          answer: "Operations Manager at Harbor Logistics",
          facts: {},
        },
      ],
    });
    expect(first.profile.roles).toHaveLength(1);
    expect(first.profile.roles[0]!.title).toBe("Operations Manager");
    expect(first.profile.roles[0]!.organization).toBe("Harbor Logistics");

    const second = buildProfile({
      parsed: emptyParse,
      existing: first.profile,
      answers: [
        {
          questionId: "missing_scope-rolenew1bullet1",
          targetId: "role.new.1.bullet.1",
          answer: "Cut late deliveries by 31% across 240 weekly routes",
          facts: {},
        },
      ],
    });
    const bullet = second.profile.roles[0]!.bullets[0]!;
    expect(bullet.text).toBe("Cut late deliveries by 31% across 240 weekly routes");
    expect(bullet.hasMetric).toBe(true);
    expect(bullet.confirmed).toBe(true);
  });

  it("adds skills from the typed answer", () => {
    const blank = blankProfile();
    const { profile } = buildProfile({
      parsed: emptyParse,
      existing: blank,
      answers: [
        { questionId: "missing_skill_evidence-skillsnew", targetId: "skills.new", answer: "SQL, Fleet Planning; Lean", facts: {} },
      ],
    });
    expect(profile.skills.map((s) => s.name)).toEqual(["SQL", "Fleet Planning", "Lean"]);
    expect(profile.skills.every((s) => s.confirmed)).toBe(true);
  });

  it("stops asking for a role once one exists", () => {
    const authored = authorProfile({ manual: TYPED });
    const questions = nextQuestionBatch(authored).map((q) => q.question);
    expect(questions.some((q) => /most recent job title/i.test(q))).toBe(false);
  });
});
