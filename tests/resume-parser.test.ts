import { describe, expect, it } from "vitest";
import { parseResume } from "@/lib/workers/resume-parser";
import { SAMPLE_RESUME } from "./fixtures";

describe("resume_parser", () => {
  const parsed = parseResume({ text: SAMPLE_RESUME, sourceLabel: "text:test" });

  it("extracts identity fields", () => {
    expect(parsed.identity.name).toBe("Jordan Ellis");
    expect(parsed.identity.email).toBe("jordan.ellis@example.com");
    expect(parsed.identity.phone).toContain("415");
    expect(parsed.identity.links.length).toBeGreaterThanOrEqual(2);
  });

  it("segments all three roles with dates and organizations", () => {
    expect(parsed.roles).toHaveLength(3);
    const [first, second, third] = parsed.roles;
    expect(first?.title).toBe("Staff Software Engineer");
    expect(first?.organization).toContain("Northwind Payments");
    expect(first?.dates).toEqual({ start: "2021-03", end: "present", raw: "Mar 2021 - Present" });
    expect(second?.dates?.start).toBe("2017-06");
    expect(third?.dates?.end).toBe("2017-05");
  });

  it("separates the employer from the city in role headers", () => {
    expect(parsed.roles[0]?.organization).toBe("Northwind Payments");
    expect(parsed.roles[0]?.location).toContain("San Francisco");
    expect(parsed.roles[1]?.organization).toBe("Acme Commerce");
    expect(parsed.roles[2]?.organization).toBe("Bluepeak Labs");
  });

  it("groups bullets under the right role", () => {
    expect(parsed.roles[0]?.bullets).toHaveLength(5);
    expect(parsed.roles[1]?.bullets).toHaveLength(3);
    expect(parsed.roles[2]?.bullets).toHaveLength(2);
  });

  it("detects quantified metrics", () => {
    const first = parsed.roles[0]!.bullets[0]!;
    expect(first.hasMetric).toBe(true);
    expect(first.text).toContain("840ms to 210ms");
  });

  it("flags vague claims with reasons", () => {
    const responsibility = parsed.roles[0]!.bullets.find((b) => /Responsible for/.test(b.text));
    expect(responsibility?.vagueReasons.length).toBeGreaterThan(0);
    const various = parsed.roles[0]!.bullets.find((b) => /various/.test(b.text));
    expect(various?.vagueReasons.join(" ")).toContain("vague quantity");
  });

  it("gives every bullet a provenance record with a verbatim quote", () => {
    const byId = new Map(parsed.provenance.map((p) => [p.id, p]));
    for (const role of parsed.roles) {
      for (const bullet of role.bullets) {
        const prov = byId.get(bullet.provenanceId);
        expect(prov?.quote).toBe(bullet.text);
        expect(prov?.sourceRef).toBe("resume_v1");
      }
    }
    const ids = parsed.provenance.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("extracts skills, education and certifications", () => {
    expect(parsed.skills).toContain("Event Sourcing");
    expect(parsed.skills).toContain("Kubernetes");
    expect(parsed.education[0]?.credential).toContain("Bachelor of Science");
    expect(parsed.certifications[0]).toContain("AWS Certified");
  });

  it("does not invent content absent from the resume", () => {
    const all = JSON.stringify(parsed);
    expect(all).not.toContain("Rust");
    expect(all).not.toContain("GraphQL");
  });
});

/**
 * A resume that does not match the expected shape must still be read without losing
 * information. Each case here is a format real users paste in.
 */
describe("unfamiliar resume formats", () => {
  const parse = (text: string) => parseResume({ text, sourceLabel: "text:test" });

  it("reads a Markdown resume as if it were plain text", () => {
    const parsed = parse(`# Jordan Ellis
Staff Engineer

## Experience
### Staff Engineer — Northwind
*Mar 2021 - Present*
- Led migration cutting p99 from 840ms to 210ms

## Skills
TypeScript, Kafka`);

    expect(parsed.identity.name).toBe("Jordan Ellis");
    expect(parsed.roles).toHaveLength(1);
    expect(parsed.roles[0]?.title).toBe("Staff Engineer");
    expect(parsed.roles[0]?.dates?.start).toBe("2021-03");
    expect(parsed.roles[0]?.bullets).toHaveLength(1);
    expect(parsed.skills).toEqual(["TypeScript", "Kafka"]);
  });

  it("reads European numeric dates and present-tense words", () => {
    const parsed = parse(`Hans Müller
hans@example.de

BERUFSERFAHRUNG
Senior Entwickler, Berlin GmbH
03/2019 - heute
- Led a team of 4 engineers`);

    expect(parsed.identity.name).toBe("Hans Müller");
    expect(parsed.roles).toHaveLength(1);
    expect(parsed.roles[0]?.dates).toEqual({ start: "2019-03", end: "present", raw: "03/2019 - heute" });
  });

  it("reads a heading on the second line instead of consuming it as a headline", () => {
    const parsed = parse(`Jordan Ellis
EXPERIENCE
Staff Engineer, Northwind
2021 - Present
- Led migration of the ledger service`);

    expect(parsed.identity.headline).toBe("");
    expect(parsed.roles).toHaveLength(1);
    expect(parsed.roles[0]?.title).toBe("Staff Engineer");
  });

  it("reads a date-first layout and keeps the title off the prose", () => {
    const parsed = parse(`Jordan Ellis

EXPERIENCE
Mar 2021 - Present
Staff Software Engineer
Northwind Payments
- Led migration cutting p99 from 840ms to 210ms`);

    expect(parsed.roles[0]?.title).toBe("Staff Software Engineer");
    expect(parsed.roles[0]?.organization).toBe("Northwind Payments");
    expect(parsed.roles[0]?.bullets).toHaveLength(1);
  });

  it("keeps prose out of a title when a resume has no bullets and no headings", () => {
    const parsed = parse(`Jordan Ellis
jordan@example.com
Staff Engineer at Northwind Payments
Mar 2021 - Present
Led migration cutting p99 from 840ms to 210ms
Senior Engineer at Acme
Jun 2017 - Feb 2021
Rebuilt fraud scoring`);

    expect(parsed.roles).toHaveLength(2);
    expect(parsed.roles[0]?.title).toBe("Staff Engineer");
    expect(parsed.roles[1]?.title).toBe("Senior Engineer");
    for (const role of parsed.roles) {
      expect(role.title).not.toMatch(/^Led|^Rebuilt/);
    }
  });

  it("picks up a one-line 'Skills:' field inside the body", () => {
    const parsed = parse(`Jordan Ellis
jordan@example.com

Experience
Staff Engineer at Northwind (Mar 2021 - Present)
Led migration cutting p99 from 840ms to 210ms

Skills: TypeScript, Kafka, PostgreSQL`);

    expect(parsed.roles).toHaveLength(1);
    expect(parsed.skills).toEqual(["TypeScript", "Kafka", "PostgreSQL"]);
  });

  it("understands creative and translated section headings", () => {
    const journey = parse(`Jordan Ellis

MY JOURNEY
Senior Designer - Studio Nine
2019 - Present
- Led brand systems for 3 product launches

WHAT I DO
Brand design, Design systems`);

    expect(journey.roles[0]?.title).toBe("Senior Designer");
    expect(journey.roles[0]?.bullets).toHaveLength(1);
    expect(journey.skills).toContain("Brand design");
  });

  it("does not turn an academic CV's publications into the person's title", () => {    const parsed = parse(`Dr. Ada Lovelace
ada@uni.edu

RESEARCH
2018 - Present
Postdoctoral Fellow, MIT
- Published 12 papers on distributed systems

PUBLICATIONS
Lovelace A. (2020). Event Sourcing at Scale. VLDB.

EDUCATION
PhD Computer Science, Stanford, 2018`);

    expect(parsed.identity.name).toBe("Dr. Ada Lovelace");
    expect(parsed.roles[0]?.title).toBe("Postdoctoral Fellow");
    expect(parsed.roles[0]?.organization).toBe("MIT");
  });

  it("keeps every value from a one-line labelled field", () => {
    const parsed = parse(`Jordan Ellis
jordan@example.com

Summary: Staff engineer with 9 years building payment systems.

Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Education: BSc Computer Science, University of Washington, 2014

Certifications: AWS Certified Solutions Architect`);

    expect(parsed.summary).toContain("9 years building payment systems");
    expect(parsed.education[0]?.credential).toContain("BSc Computer Science");
    expect(parsed.certifications).toEqual(["AWS Certified Solutions Architect"]);
    expect(parsed.roles[0]?.title).toBe("Staff Engineer");
  });

  it("does not split a specialisation off a job title", () => {
    const parsed = parse(`Jordan Ellis
EXPERIENCE
Senior Engineer, Platform
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms`);

    expect(parsed.roles[0]?.title).toBe("Senior Engineer, Platform");
  });

  it("accepts a title that opens with a management verb", () => {
    const parsed = parse(`Jordan Ellis
EXPERIENCE
Managed Services Engineer, Acme
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms`);

    expect(parsed.roles[0]?.title).toBe("Managed Services Engineer");
    expect(parsed.roles[0]?.organization).toBe("Acme");
  });

  it("keeps the month for non-English month names", () => {
    const german = parse(`Hans Müller
BERUFSERFAHRUNG
Senior Entwickler, Berlin GmbH
März 2019 - heute
- Led a team of 4 engineers`);
    expect(german.roles[0]?.dates?.start).toBe("2019-03");
    expect(german.roles[0]?.dates?.end).toBe("present");

    const spanish = parse(`Ana Ruiz
EXPERIENCIA
Analista, Banco Uno
Septiembre 2019 - Actualidad
- Led a team of 4 engineers`);
    expect(spanish.roles[0]?.dates?.start).toBe("2019-09");
    expect(spanish.roles[0]?.dates?.end).toBe("present");
  });

  it("recognises 'Professional Background' as the experience section", () => {
    const parsed = parse(`Jordan Ellis
PROFESSIONAL BACKGROUND
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms`);

    expect(parsed.roles[0]?.title).toBe("Staff Engineer");
    expect(parsed.diagnostics).toHaveLength(0);
  });

  it("does not accept prose that merely mentions a role as a job title", () => {
    for (const prose of [
      "Managed the roadmap with the engineering director",
      "Worked with the head of design to ship the app",
    ]) {
      const parsed = parse(`Jordan Ellis
EXPERIENCE
${prose}
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms`);

      expect(parsed.roles[0]?.title).toBe("(title not detected)");
    }
  });

  it("captures languages and continuation lines under a list label", () => {
    const parsed = parse(`Jordan Ellis
jordan@example.com

Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Languages: English, German
Technologies:
Kafka
PostgreSQL`);

    expect(parsed.languages).toEqual(["English", "German"]);
    expect(parsed.skills).toEqual(["Kafka", "PostgreSQL"]);
    expect(parsed.unparsedLines).toHaveLength(0);
  });

  it("reads a languages heading with proficiency levels", () => {
    const parsed = parse(`Jordan Ellis
LANGUAGES
English (native), German (B2), Spanish (A2)`);

    expect(parsed.languages).toEqual(["English (native)", "German (B2)", "Spanish (A2)"]);
  });

  it("does not let a list label swallow the role that follows it", () => {    const parsed = parse(`Jordan Ellis
jordan@example.com

Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Technologies: Kafka, PostgreSQL
Senior Engineer, Acme
Jun 2017 - Feb 2021
- Rebuilt fraud scoring`);

    expect(parsed.skills).toEqual(["Kafka", "PostgreSQL"]);
    expect(parsed.roles.map((r) => r.title)).toEqual(["Staff Engineer", "Senior Engineer"]);
  });

  it("does not let an empty list label absorb the following role", () => {
    const parsed = parse(`Jordan Ellis
jordan@example.com

Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Technologies:
Kafka
Senior Engineer, Acme
Jun 2017 - Feb 2021
- Rebuilt fraud scoring`);

    expect(parsed.roles.map((r) => r.title)).toEqual(["Staff Engineer", "Senior Engineer"]);
    expect(parsed.skills).toEqual(["Kafka"]);
  });

  it("reads awards and publications whether written as headings or inline labels", () => {
    const headings = parse(`Jordan Ellis
AWARDS
Engineer of the Year 2023
Dean's List 2014

PUBLICATIONS
Lovelace A. (2020). Event Sourcing at Scale. VLDB.`);
    expect(headings.awards).toEqual(["Engineer of the Year 2023", "Dean's List 2014"]);
    expect(headings.publications[0]).toContain("Event Sourcing at Scale");

    const inline = parse(`Jordan Ellis
Experience
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms

Awards: Engineer of the Year 2023
Publications: Lovelace A. (2020). Event Sourcing at Scale.`);
    expect(inline.awards).toEqual(["Engineer of the Year 2023"]);
    expect(inline.publications[0]).toContain("Event Sourcing at Scale");
    // The award must not be appended to the role's achievement list.
    expect(inline.roles[0]?.bullets).toHaveLength(1);
  });

  it("reports a header line it could not use instead of dropping it", () => {
    const parsed = parse(`Jordan Ellis
Objective: seeking a staff role
jordan@example.com

EXPERIENCE
Staff Engineer, Northwind
Mar 2021 - Present
- Led migration cutting p99 from 840ms to 210ms`);

    expect(parsed.diagnostics.some((d) => d.includes("Objective: seeking a staff role"))).toBe(true);
    // A stated objective is not the person's job headline.
    expect(parsed.identity.headline).not.toContain("Objective");
  });

  it("does not fabricate a role from a date inside a skills list", () => {
    const parsed = parse(`Jordan Ellis
Skills:
AWS Certified Solution Architect
2020 - Present
Kafka`);

    expect(parsed.roles.map((r) => r.title)).not.toContain("Kafka");
  });
});
