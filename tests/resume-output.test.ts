import { describe, expect, it } from "vitest";
import { authorProfile } from "@/lib/workers/profile-author";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { tailorResume } from "@/lib/workers/resume-tailor";
import { renderDocx, renderPdf, renderMarkdown, renderPlainText } from "@/lib/workers/renderer";
import { buildProfile } from "@/lib/workers/profile-builder";
import { parseResume } from "@/lib/workers/resume-parser";

const manual = {
  name: "Jordan Ellis", headline: "Staff Software Engineer", email: "j@example.com", phone: "", location: "", links: [], summary: "Payments engineer.",
  roles: [{ title: "Staff Eng", organization: "Northwind", start: "2021-03", end: "present",
    bullets: ["Led migration cutting p99 from 840ms to 210ms for 40M accounts", "Reduced incidents by 63%"] }],
  skills: ["TypeScript", "Kafka"], education: [{ credential: "BSc CS", institution: "UW", year: "2014" }], certifications: ["AWS SA (2022)"],
};

it("every template renders valid DOCX and PDF", async () => {
  const profile = authorProfile({ manual: manual as never });
  const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "j" });
  const sizes: Record<string, { docx: number; pdf: number }> = {};
  for (const style of ["classic", "modern", "executive", "compact"] as const) {
    const { resume } = tailorResume({ profile, job, options: { targetLength: "one_page", layout: "chronological", style } });
    expect(resume.style).toBe(style);
    const docx = await renderDocx(resume);
    const pdf = await renderPdf(resume);
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
    sizes[style] = { docx: docx.length, pdf: pdf.length };
  }
  console.log("sizes by template:", JSON.stringify(sizes));
  // Templates must actually differ, not be the same file with a different label.
  const unique = new Set(Object.values(sizes).map((s) => s.pdf));
  console.log("distinct PDF byte-lengths:", unique.size, "of", Object.keys(sizes).length);
  expect(unique.size).toBeGreaterThan(1);
});

describe("page budget", () => {
  const manyBullets = {
    name: "Casey Lin", headline: "Engineering Manager", email: "", phone: "", location: "", links: [], summary: "",
    roles: [
      { title: "EM", organization: "Alpha", start: "2021-01", end: "present", bullets: Array.from({ length: 6 }, (_, i) => `Delivered initiative ${i + 1} improving throughput by ${10 + i}%`) },
      { title: "Senior Eng", organization: "Beta", start: "2018-01", end: "2020-12", bullets: Array.from({ length: 5 }, (_, i) => `Shipped system ${i + 1} reducing cost by ${5 + i}%`) },
      { title: "Eng", organization: "Gamma", start: "2015-01", end: "2017-12", bullets: Array.from({ length: 5 }, (_, i) => `Built service ${i + 1} serving ${100 + i * 10} users`) },
    ],
    skills: ["Go"], education: [], certifications: [],
  };

  it("reports exactly how many lines a shorter resume omits", () => {
    const profile = authorProfile({ manual: manyBullets as never });
    const job = extractJobSpec({ text: "Engineering Manager\nRequirements\n- Go\n", id: "j" });
    const total = profile.roles.reduce((n, r) => n + r.bullets.length, 0);

    for (const length of ["one_page", "two_page", "full_cv"] as const) {
      const { resume } = tailorResume({ profile, job, options: { targetLength: length, layout: "chronological", style: "classic" } });
      const shown = resume.roles.reduce((n, r) => n + r.bullets.length, 0);
      expect(resume.omitted.totalBullets).toBe(total);
      expect(resume.omitted.bullets).toBe(total - shown);
      if (length === "full_cv") {
        expect(resume.omitted.bullets).toBe(0);
      }
    }
  });

  it("says so in the notes rather than leaving the loss invisible", () => {
    const profile = authorProfile({ manual: manyBullets as never });
    const job = extractJobSpec({ text: "Engineering Manager\nRequirements\n- Go\n", id: "j" });
    const { resume } = tailorResume({ profile, job, options: { targetLength: "one_page", layout: "chronological", style: "classic" } });
    expect(resume.notes.join(" ")).toMatch(/left out for space|carries \d+ of \d+/);
    // Full CV must not claim any trimming.
    const full = tailorResume({ profile, job, options: { targetLength: "full_cv", layout: "chronological", style: "classic" } });
    expect(full.resume.notes.join(" ")).not.toMatch(/left out for space/);
  });
});

describe("formatting is not altered by the template", () => {
  it("keeps the same facts across every style", () => {
    const profile = authorProfile({ manual: manual as never });
    const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "j" });
    const bulletsByStyle = (["classic", "modern", "executive", "compact"] as const).map((style) => {
      const { resume } = tailorResume({ profile, job, options: { targetLength: "one_page", layout: "chronological", style } });
      return resume.roles.flatMap((r) => r.bullets.map((b) => b.text)).join("|");
    });
    // A template may change appearance, never content.
    expect(new Set(bulletsByStyle).size).toBe(1);
  });
});

it("carries projects, awards and publications into every format", async () => {  const profile = authorProfile({ manual: manual as never });
  profile.projects = [{ id: "p1", name: "Ledger Kit", description: "Open-source ledger toolkit", bullets: [], provenanceIds: ["pv-manual-001"] }];
  profile.awards = ["Engineer of the Year 2023"];
  profile.publications = ["Event Sourcing at Scale (2022)"];
  const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "j" });
  const { resume } = tailorResume({ profile, job, options: { targetLength: "full_cv", layout: "chronological", style: "classic" } });
  expect(resume.extras.projects[0]).toContain("Ledger Kit");
  expect(resume.extras.awards).toEqual(["Engineer of the Year 2023"]);
  const md = renderMarkdown(resume);
  expect(md).toContain("Projects");
  expect(md).toContain("Ledger Kit");
  expect(md).toContain("Awards");
  expect(md).toContain("Engineer of the Year 2023");
  const pdf = Buffer.from(await renderPdf(resume));
  expect(pdf.length).toBeGreaterThan(1000);
});

it("carries languages from the imported resume into the rendered output", () => {
  const { profile } = buildProfile({
    parsed: parseResume({
      text: `Jordan Ellis
jordan@example.com

Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Languages: English, German (B2)`,
      sourceLabel: "text:test",
    }),
  });
  expect(profile.languages).toEqual(["English", "German (B2)"]);

  const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "j" });
  const { resume } = tailorResume({
    profile,
    job,
    options: { targetLength: "two_page", layout: "chronological", style: "modern" },
  });

  expect(resume.extras.languages).toEqual(["English", "German (B2)"]);
  expect(renderMarkdown(resume)).toContain("## Languages");
  // The plain-text renderer uppercases headings; DOCX applies the template's transform.
  expect(renderPlainText(resume)).toContain("LANGUAGES");
  expect(renderPlainText(resume)).toContain("German (B2)");
});
