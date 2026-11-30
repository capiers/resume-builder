import { describe, expect, it } from "vitest";
import { totalExperienceYears } from "@/lib/workers/coverage";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { SAMPLE_JOB, SAMPLE_RESUME } from "./fixtures";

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
