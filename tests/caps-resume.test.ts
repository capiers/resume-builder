import { describe, expect, it } from "vitest";
import { parseResume } from "@/lib/workers/resume-parser";
import { buildProfile } from "@/lib/workers/profile-builder";
import { blankProfile } from "@/lib/workers/profile-author";

/**
 * A résumé written entirely in capitals — common for design-heavy and "resume ad" style CVs.
 * Caps alone must not mean "heading": job titles are capitalised too.
 */
const CAPS_RESUME = `STACY PARR
stacy@example.com | 555-0101

PROFILE
Senior account leader with 15 years in client services.

PROFESSIONAL EXPERIENCE
CLIENT SERVICES DIRECTOR
Acme Group, Chicago IL
Mar 2019 - Present
- Grew account revenue by 32 percent across 14 enterprise clients
- Led a team of 9 account managers

SENIOR ACCOUNT EXECUTIVE

Northwind Media
Jun 2014 - Feb 2019
- Managed a portfolio worth 12 million dollars

CONSULTANT
Bluepeak Labs
Jan 2012 - May 2014
- Delivered rebrand programmes for 6 clients

EDUCATION & AWARDS
BA Communications, University of Illinois, 2011`;

describe("a resume written in capitals", () => {
  const parsed = parseResume({ text: CAPS_RESUME, sourceLabel: "text:caps" });

  it("does not mistake job titles for section headings", () => {
    const custom = parsed.sections.filter((s) => s.kind === "custom").map((s) => s.label);
    for (const title of ["CLIENT SERVICES DIRECTOR", "SENIOR ACCOUNT EXECUTIVE", "CONSULTANT"]) {
      expect(custom, `"${title}" is a job title, not a heading`).not.toContain(title);
    }
    // The real headings are still found.
    expect(parsed.sections.some((s) => s.kind === "experience")).toBe(true);
  });

  it("keeps every job title, including across a blank line", () => {
    expect(parsed.roles.map((r) => r.title)).toEqual([
      "CLIENT SERVICES DIRECTOR",
      "SENIOR ACCOUNT EXECUTIVE",
      "CONSULTANT",
    ]);
    // Employers stay employers.
    expect(parsed.roles[0]?.organization).toContain("Acme Group");
    expect(parsed.roles[1]?.organization).toContain("Northwind Media");
  });

  it("keeps the achievements with their roles", () => {
    expect(parsed.roles.reduce((n, r) => n + r.bullets.length, 0)).toBe(4);
    expect(parsed.roles[0]?.bullets[0]?.text).toContain("Grew account revenue");
  });

  it("reads the candidate's own name, not someone else's", () => {
    expect(parsed.identity.name).toBe("STACY PARR");
  });
});

describe("importing a resume sets the identity", () => {
  const parsed = parseResume({ text: CAPS_RESUME, sourceLabel: "text:caps" });

  it("replaces the stored identity with the document's", () => {
    // The reported bug: importing into a profile that already had someone else's name kept
    // reporting that name in "What we found".
    const existing = {
      ...blankProfile(),
      identity: {
        name: "Craig Pierson",
        headline: "",
        email: "craig@example.com",
        phone: "",
        location: "",
        links: [],
      },
    };
    const { profile } = buildProfile({ parsed, existing, identitySource: "import" });

    expect(profile.identity.name).toBe("STACY PARR");
    expect(profile.identity.email).toBe("stacy@example.com");
  });

  it("does not leave the previous person's contact details attached", () => {
    // The reported bug had a second half: Stacy's name appeared, but Craig's phone and address
    // stayed on the profile. A resume sent out with someone else's phone number is worse than
    // an empty field, and the interview asks for anything missing.
    const existing = {
      ...blankProfile(),
      identity: {
        name: "Craig Pierson",
        headline: "Engineer",
        email: "craig@example.com",
        phone: "3108666469",
        location: "8322 Fable Ave West Hills CA 91304",
        links: ["https://github.com/craig"],
      },
    };
    const { profile } = buildProfile({ parsed, existing, identitySource: "import" });

    expect(profile.identity.name).toBe("STACY PARR");
    expect(profile.identity.phone).toBe("");
    expect(profile.identity.location).toBe("");
    expect(profile.identity.links).toEqual([]);
  });

  it("leaves interview merging unchanged: an answer fills a field, it does not replace the person", () => {
    const existing = {
      ...blankProfile(),
      identity: { name: "Craig Pierson", headline: "Engineer", email: "", phone: "", location: "", links: [] },
    };
    // Default mode is "interview", used when merging answers rather than an import.
    const { profile } = buildProfile({ parsed, existing });
    expect(profile.identity.name).toBe("Craig Pierson");
  });
});
