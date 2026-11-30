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
