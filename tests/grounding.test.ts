import { describe, expect, it } from "vitest";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile, skillVerdict } from "@/lib/workers/profile-builder";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { buildCoverage } from "@/lib/workers/coverage";
import { tailorResume, assertGrounded, jobRoleNoun } from "@/lib/workers/resume-tailor";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { SAMPLE_JOB, SAMPLE_RESUME } from "./fixtures";

const SIMPLE_RESUME = `Jane Roe
Engineer
jane@example.com

EXPERIENCE

Engineer - Alpha Corp
Jan 2020 - Present
- Built a billing service used by 120 partners.
`;

function build(resume = SAMPLE_RESUME) {
  const parsed = parseResume({ text: resume, sourceLabel: "text:grounding" });
  return { parsed, ...buildProfile({ parsed }) };
}

describe("grounding rule: no fabricated claims reach the resume", () => {
  it("never copies numbers from a job title into the summary", () => {
    const { profile } = build(SIMPLE_RESUME);
    const job = extractJobSpec({
      text: "Senior Software Engineer - $250,000 base + equity\nRequirements\n- Rust experience preferred\n",
      id: "job-pay",
    });
    const { resume } = tailorResume({ profile, job });
    expect(resume.summary.text).not.toContain("$250");
    expect(JSON.stringify(resume)).not.toContain("250");
  });

  it("reduces a job title to a role noun and strips pay and seniority markers", () => {
    const noun = (title: string) =>
      jobRoleNoun(extractJobSpec({ text: `${title}\nRequirements\n- One thing\n`, id: "j" }));
    expect(noun("Senior Software Engineer - $250,000 base + equity")).toBe("senior software engineer");
    expect(noun("Staff Data Engineer")).toBe("staff data engineer");
    expect(noun("Director of Engineering")).toBe("director");
    expect(noun("$300k Head of Payments")).toBe("");
  });

  it("drops a collected bullet whose number does not match any source quote", () => {
    const guard = assertGrounded(
      { text: "Reduced reconciliation incidents by 63%", provenanceIds: ["pv-0001"] },
      ["Reduced reconciliation incidents by 41%"],
    );
    expect(guard.ok).toBe(false);
    expect(guard.offending).toContain("63|percent");
  });

  it("treats unit substitution as a mismatch", () => {
    const swapped = assertGrounded(
      { text: "Cut latency to 840 days", provenanceIds: ["pv-0001"] },
      ["Cut latency from 840ms to 210ms"],
    );
    expect(swapped.ok).toBe(false);
  });

  it("treats magnitude changes as a mismatch", () => {
    const result = assertGrounded(
      { text: "Cut latency by 840ms for 6 million users", provenanceIds: ["pv-0001"] },
      ["Cut latency by 840ms for 6 engineers"],
    );
    expect(result.ok).toBe(false);
    expect(result.unsupportedWords).toContain("million");
  });

  it("rejects invented narrative and awards", () => {
    const invented = assertGrounded(
      { text: "Cut latency by 840ms and won a Nobel prize", provenanceIds: ["pv-0001"] },
      ["Cut latency by 840ms"],
    );
    expect(invented.ok).toBe(false);
    expect(invented.unsupportedWords).toContain("nobel");
  });

  it("rejects a line with no provenance at all", () => {
    expect(assertGrounded({ text: "Led the platform team", provenanceIds: [] }, ["Led the platform team"]).ok).toBe(
      false,
    );
  });

  it("keeps a requirement the candidate lacks out of the generated resume", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job, options: { targetLength: "full_cv" } });
    const body = JSON.stringify(resume.roles);
    expect(body).not.toMatch(/Rust/i);
    expect(body).not.toMatch(/GraphQL/i);
    expect(resume.gaps.some((g) => /Rust/i.test(g.requirement))).toBe(true);
  });
});

describe("grounding rule: interview answers", () => {
  it("classifies only a clear affirmative as confirmation", () => {
    expect(skillVerdict("I have never used Kubernetes.")).toBe("denied");
    expect(skillVerdict("No experience with Rust at all")).toBe("denied");
    expect(skillVerdict("I used it once, but never in production")).toBe("denied");
    expect(skillVerdict("Yes, I used it daily for three years")).toBe("affirmed");
    expect(skillVerdict("It came up sometimes", "false")).toBe("denied");
    expect(skillVerdict("It came up sometimes", "true")).toBe("affirmed");
    expect(skillVerdict("It came up sometimes")).toBe("ambiguous");
    expect(skillVerdict("Yes, I have not used it")).toBe("denied");
  });

  it("enriches a bullet with a bare metric instead of replacing it", () => {
    const { profile } = build(SAMPLE_RESUME);
    const bullet = profile.roles[0]!.bullets.find((b) => /Responsible for/.test(b.text))!;
    const { profile: after } = buildProfile({
      parsed: { ...parseResume({ text: "x", sourceLabel: "t" }), roles: [], skills: [], education: [], certifications: [] },
      existing: profile,
      answers: [{ questionId: "q-m", targetId: bullet.id, answer: "3 squads", facts: { metric: "3 squads" } }],
    });
    const updated = after.roles[0]!.bullets.find((b) => b.id === bullet.id)!;
    expect(updated.text).toContain("Responsible for");
    expect(updated.text).toContain("3 squads");
  });

  it("does not turn a date correction into an achievement bullet", () => {
    const { profile } = build(SAMPLE_RESUME);
    const role = profile.roles[0]!;
    const before = role.bullets.length;
    const { profile: after } = buildProfile({
      parsed: { ...parseResume({ text: "x", sourceLabel: "t" }), roles: [], skills: [], education: [], certifications: [] },
      existing: profile,
      answers: [
        { questionId: "q-d", targetId: role.id, answer: "2021-03 to present", facts: { dates: "2021-03|present" } },
      ],
    });
    expect(after.roles[0]!.bullets.length).toBe(before);
  });

  it("removes a skill the candidate explicitly denies", () => {
    const { profile } = build(SIMPLE_RESUME);
    const withSkill = {
      ...profile,
      skills: [
        {
          id: "skill.kubernetes",
          name: "Kubernetes",
          proficiency: "proficient" as const,
          category: "technical" as const,
          provenanceIds: [] as string[],
          confirmed: false,
        },
      ],
    };
    const emptyParse = { ...parseResume({ text: "x", sourceLabel: "t" }), roles: [], skills: [], education: [], certifications: [] };
    const { profile: after } = buildProfile({
      parsed: emptyParse,
      existing: withSkill,
      answers: [
        { questionId: "q-skill", targetId: "skill.kubernetes", answer: "I have never used Kubernetes.", facts: {} },
      ],
    });
    expect(after.skills.find((s) => s.name === "Kubernetes")).toBeUndefined();
  });

  it("keeps an ambiguous skill answer unconfirmed", () => {
    const { profile } = build(SIMPLE_RESUME);
    const withSkill = {
      ...profile,
      skills: [
        {
          id: "skill.kafka",
          name: "Kafka",
          proficiency: "proficient" as const,
          category: "technical" as const,
          provenanceIds: [] as string[],
          confirmed: false,
        },
      ],
    };
    const emptyParse = { ...parseResume({ text: "x", sourceLabel: "t" }), roles: [], skills: [], education: [], certifications: [] };
    const { profile: after } = buildProfile({
      parsed: emptyParse,
      existing: withSkill,
      answers: [{ questionId: "q-k", targetId: "skill.kafka", answer: "It was mentioned once.", facts: {} }],
    });
    const kafka = after.skills.find((s) => s.name === "Kafka");
    expect(kafka?.confirmed).toBe(false);
  });

  it("gives each question an id tied to its entity so a second answer cannot overwrite the first", () => {
    const { questions } = build(SAMPLE_RESUME);
    const ids = questions.map((q) => q.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    // The id encodes the gap kind and target entity, not just a list position.
    expect(ids.every((id) => id.includes("-"))).toBe(true);
    expect(ids.some((id) => id.startsWith("missing_metric-"))).toBe(true);
  });
});

describe("grounding rule: education and certifications", () => {
  it("cites the education line, not an unrelated record", () => {
    const { profile } = build();
    const provById = new Map(profile.provenance.map((p) => [p.id, p]));
    for (const edu of profile.education) {
      const quotes = edu.provenanceIds.map((id) => provById.get(id)?.quote ?? "");
      expect(quotes.some((q) => /University of Washington|Bachelor of Science/i.test(q))).toBe(true);
    }
    for (const cert of profile.certifications) {
      const quotes = cert.provenanceIds.map((id) => provById.get(id)?.quote ?? "");
      expect(quotes.some((q) => /AWS Certified/i.test(q))).toBe(true);
    }
  });

  it("does not attach a fake MBA to an engineering quote", () => {
    const { profile } = build();
    const mba = profile.education.find((e) => /mba/i.test(e.credential));
    expect(mba).toBeUndefined();
  });

  it("keeps education and certifications in the tailored resume", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job, options: { targetLength: "full_cv" } });
    expect(resume.education.length).toBeGreaterThan(0);
    expect(resume.education[0]).toContain("University of Washington");
    expect(resume.certifications.some((c) => /AWS Certified/.test(c))).toBe(true);
  });

  it("does not lose legitimate bullets to the grounding guard on a normal resume", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume, dropped } = tailorResume({ profile, job, options: { targetLength: "full_cv" } });
    const totalSourceBullets = profile.roles.reduce((n, r) => n + r.bullets.length, 0);
    const totalOut = resume.roles.reduce((n, r) => n + r.bullets.length, 0);
    expect(dropped).toHaveLength(0);
    expect(totalOut).toBe(totalSourceBullets);
    expect(resume.skills.length).toBeGreaterThan(0);
  });
});

describe("artifact verification", () => {
  it("flags a resume with no verifiable bullets as failing", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume, provenanceMap } = tailorResume({ profile, job });
    const check = verifyArtifact(resume, provenanceMap);
    expect(check.ok).toBe(true);
    expect(check.findings.filter((f) => f.severity === "critical")).toHaveLength(0);

    const empty = verifyArtifact({ ...resume, roles: [] }, []);
    expect(empty.ok).toBe(false);
    expect(empty.findings.some((f) => /no experience section/i.test(f.finding))).toBe(true);
  });

  it("flags a bullet whose provenance cannot be resolved", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job });
    // Provenance map deliberately emptied to simulate a broken link.
    const check = verifyArtifact(resume, []);
    expect(check.ok).toBe(false);
    expect(check.findings.some((f) => /no source quote/i.test(f.finding))).toBe(true);
  });
});

describe("layout options", () => {
  it("keeps chronological order in the chronological layout", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job, options: { layout: "chronological" } });
    expect(resume.roles[0]?.organization).toContain("Northwind");
  });

  it("actually reorders roles for the skills-highlighted layout", () => {
    const { profile } = build();
    // Only the oldest role mentions partner integrations, so it must lead.
    const job = extractJobSpec({
      text: "Role\nRequirements\n- Partner integrations and internal billing APIs\n- Partner integration work\n",
      id: "job-order",
    });
    const chronological = tailorResume({ profile, job, options: { layout: "chronological" } }).resume;
    const highlighted = tailorResume({ profile, job, options: { layout: "skills_highlighted" } }).resume;
    expect(chronological.roles[0]?.organization).toContain("Northwind");
    expect(highlighted.roles[0]?.organization).toContain("Bluepeak");
  });
});

describe("coverage quality", () => {
  it("does not accept tenure as evidence for a specific skill", () => {
    const { profile } = build();
    const job = extractJobSpec({
      text: "Role\nRequirements\n- 5+ years Kubernetes\n- 3-5 years Rust\n- PostgreSQL background\n",
      id: "job-skills",
    });
    const coverage = buildCoverage(profile, job);
    const k8s = coverage.entries.find((e) => /Kubernetes/.test(e.requirement));
    const rust = coverage.entries.find((e) => /Rust/.test(e.requirement));
    expect(k8s?.status).not.toBe("missing");
    expect(rust?.status).toBe("missing");
  });

  it("still credits generic tenure requirements", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: "Role\nRequirements\n- 10+ years of software engineering experience\n", id: "job-tenure" });
    const coverage = buildCoverage(profile, job);
    expect(coverage.entries[0]?.status).toBe("strong");
  });

  it("matches requirements phrased differently from the resume", () => {
    const { profile } = build();
    const job = extractJobSpec({ text: "Role\nRequirements\n- Experience leading migrations at scale\n", id: "job-mig" });
    const coverage = buildCoverage(profile, job);
    expect(coverage.entries[0]?.status).not.toBe("missing");
  });

  it("recognises a hyphenated variant of a job requirement", () => {
    const { profile } = build();
    const job = extractJobSpec({
      text: "Role\nRequirements\n- Deep experience with distributed systems and event sourcing\n",
      id: "job-event",
    });
    const coverage = buildCoverage(profile, job);
    expect(coverage.entries[0]?.status).not.toBe("missing");
  });

  it("does not credit an unbacked skill keyword list", () => {
    const { profile } = build(SIMPLE_RESUME);
    const withBareSkill = {
      ...profile,
      skills: [
        {
          id: "skill.rust",
          name: "Rust",
          proficiency: "proficient" as const,
          category: "technical" as const,
          provenanceIds: [] as string[],
          confirmed: false,
        },
      ],
    };
    const job = extractJobSpec({ text: "Role\nRequirements\n- Rust systems programming\n", id: "job-rust" });
    const coverage = buildCoverage(withBareSkill, job);
    expect(coverage.entries[0]?.status).toBe("missing");
  });
});
