import { describe, expect, it } from "vitest";
import { buildCoverage, totalExperienceYears } from "@/lib/workers/coverage";
import { authorProfile } from "@/lib/workers/profile-author";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { SAMPLE_JOB, SAMPLE_RESUME } from "./fixtures";

describe("matching a requirement to evidence", () => {
  const profile = (() => {
    const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });
    return buildProfile({ parsed }).profile;
  })();

  function statusFor(requirement: string): string {
    const job = extractJobSpec({ text: `Role\nRequirements\n- ${requirement}\n`, id: "job.req" });
    return buildCoverage(profile, job).entries[0]?.status ?? "missing";
  }

  it("recognises a short skill like SQL instead of discarding it", () => {
    // A three-character skill used to be filtered out as noise, so a candidate who
    // listed it still showed as having no evidence.
    const withSql = authorProfile({
      manual: {
        name: "Ada Byron",
        headline: "Analyst",
        email: "",
        phone: "",
        location: "",
        links: [],
        summary: "",
        roles: [],
        skills: ["SQL", "Reporting"],
        education: [],
        certifications: [],
      },
    });
    const job = extractJobSpec({ text: "Role\nRequirements\n- SQL and reporting\n", id: "job.sql" });
    expect(buildCoverage(withSql, job).entries[0]?.status).not.toBe("missing");
  });

  it("does not double-count a word and its stem", () => {
    // Stemming used to emit both "migration" and "migrations", halving the match rate.
    expect(statusFor("Experience leading migrations at scale")).not.toBe("missing");
  });

  it("matches a requirement to the job title itself", () => {
    // The role title is real evidence, so a title requirement should not be missing.
    expect(statusFor("Staff Software Engineer")).not.toBe("missing");
  });

  it("still refuses a skill the candidate does not have", () => {
    expect(statusFor("Rust systems programming")).toBe("missing");
    expect(statusFor("Experience with GraphQL federation")).toBe("missing");
  });
});

describe("duration requirements", () => {
  it("computes experience years without double-counting concurrent roles", () => {
    const resume = `Sam Rivera
Engineer
sam@example.com

EXPERIENCE

Engineer - Alpha Corp
Jan 2020 - Present
- Built a system.

Engineer - Beta Corp
Jan 2021 - Dec 2022
- Built another system.
`;
    const parsed = parseResume({ text: resume, sourceLabel: "text:dur" });
    const { profile } = buildProfile({ parsed });
    const years = totalExperienceYears(profile);
    // Jan 2020 -> now, not the sum of both spans. Allow a month of slack because the
    // profile stores "present" as the current month.
    const months = (new Date().getFullYear() - 2020) * 12 + new Date().getMonth() + 1;
    expect(Math.abs(years - months / 12)).toBeLessThanOrEqual(0.1);
    expect(years).toBeLessThan(months / 12 + 3);
  });

  it("treats a '10+ years' requirement as covered when the timeline supports it", () => {
    const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });
    const { profile } = buildProfile({ parsed });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job });
    expect(resume.gaps.some((g) => /years/i.test(g.requirement))).toBe(false);
  });
});

describe("phrasing guard", () => {
  it("leaves a noun-phrase duty line intact instead of stranding a fragment", () => {
    const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });
    const { profile } = buildProfile({ parsed });
    const job = extractJobSpec({ text: SAMPLE_JOB, id: "job.test" });
    const { resume } = tailorResume({ profile, job, options: { targetLength: "full_cv" } });
    const lines = resume.roles.flatMap((r) => r.bullets.map((b) => b.text));
    expect(lines.some((line) => /^Responsible for/i.test(line))).toBe(true);
    for (const line of lines) {
      expect(line).toMatch(/^[A-Z]/);
      expect(line.split(" ").length).toBeGreaterThan(3);
    }
  });
});
