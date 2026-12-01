import { describe, expect, it } from "vitest";
import { applyResumeEdits, draftFromResume, ResumeEditSchema, resumeLooksRedacted } from "@/lib/workers/resume-editor";
import { verifyArtifact } from "@/lib/workers/artifact-check";
import { renderMarkdown, renderPlainText } from "@/lib/workers/renderer";
import { hiddenSections } from "@/lib/workers/render-plan";
import { authorProfile } from "@/lib/workers/profile-author";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { tailorResume } from "@/lib/workers/resume-tailor";

function build() {
  const profile = authorProfile({
    manual: {
      name: "Jordan Ellis",
      headline: "Staff Software Engineer",
      email: "jordan@example.com",
      phone: "",
      location: "",
      links: [],
      summary: "Payments engineer.",
      roles: [
        {
          title: "Staff Engineer",
          organization: "Northwind",
          start: "2021-03",
          end: "present",
          bullets: [
            "Led migration cutting p99 from 840ms to 210ms for 40M accounts",
            "Reduced reconciliation incidents by 63%",
          ],
        },
      ],
      skills: ["TypeScript", "Kafka"],
      education: [],
      certifications: [],
    },
  });
  const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "job.edit" });
  return tailorResume({ profile, job, options: { targetLength: "one_page", layout: "chronological", style: "classic" } });
}

describe("editing a finished resume", () => {
  it("rewrites a bullet and attributes it to the user", () => {
    const { resume, provenanceMap } = build();
    const bulletId = resume.roles[0]!.bullets[0]!.id;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: resume.roles[0]!.sourceRoleId,
            bullets: resume.roles[0]!.bullets.map((b) =>
              b.id === bulletId ? { id: b.id, text: "Rebuilt the ledger, cutting p99 from 840ms to 210ms" } : { id: b.id, text: b.text },
            ),
          },
        ],
      },
    });

    const edited = result.resume.roles[0]!.bullets[0]!;
    expect(edited.text).toBe("Rebuilt the ledger, cutting p99 from 840ms to 210ms");
    expect(edited.edited).toBe(true);
    expect(result.changed).toBe(1);

    // The provenance must include a record of the edit whose quote is the new text, and
    // the original quote must still be there so the audit trail is intact. A profile built
    // from scratch is also user-authored, so identify the edit by its sourceRef.
    const entry = result.provenanceMap.find((e) => e.lineId === edited.id)!;
    const editRecord = entry.provenance.find((p) => p.sourceRef.startsWith("edit:"));
    expect(editRecord?.quote).toBe(edited.text);
    expect(entry.provenance.length).toBeGreaterThan(1);
  });

  it("passes the artifact check after an edit, because the line cites itself", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [{ id: role.bullets[0]!.id, text: "Cut p99 latency by 75% for 40M accounts" }, { id: role.bullets[1]!.id, text: role.bullets[1]!.text }],
          },
        ],
      },
    });
    const check = verifyArtifact(result.resume, result.provenanceMap);
    expect(check.ok).toBe(true);
  });

  it("lets the user add a bullet that did not exist", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const before = role.bullets.length;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [
              ...role.bullets.map((b) => ({ id: b.id, text: b.text })),
              { text: "Introduced idempotency keys across 12 services" },
            ],
          },
        ],
      },
    });
    const bullets = result.resume.roles[0]!.bullets;
    expect(bullets).toHaveLength(before + 1);
    expect(bullets.at(-1)!.text).toContain("idempotency keys");
    expect(bullets.at(-1)!.edited).toBe(true);
    // It has a resolvable provenance record like any other line.
    expect(result.provenanceMap.some((e) => e.lineId === bullets.at(-1)!.id)).toBe(true);
  });

  it("removes a line the user blanks rather than leaving an empty bullet", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [{ id: role.bullets[0]!.id, text: "" }, { id: role.bullets[1]!.id, text: role.bullets[1]!.text }],
          },
        ],
      },
    });
    expect(result.resume.roles[0]!.bullets).toHaveLength(role.bullets.length - 1);
    expect(result.resume.roles[0]!.bullets.every((b) => b.text.trim().length > 0)).toBe(true);
    expect(result.removed).toBe(1);
  });

  it("edits the summary and marks the resume as edited", () => {
    const { resume, provenanceMap } = build();
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: { summary: "Staff engineer who owns ledger reliability end to end." },
    });
    expect(result.resume.summary.text).toBe("Staff engineer who owns ledger reliability end to end.");
    expect(result.resume.summary.provenanceIds).toHaveLength(1);
    expect(result.resume.notes.join(" ")).toMatch(/Edited by you/);
    expect(result.resume.notes.join(" ")).toMatch(/your words, not the model's/);
  });

  it("edits role title, employer and dates", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            title: "Principal Engineer",
            organization: "Northwind Payments Inc.",
            dates: "Mar 2021 – Present",
            bullets: role.bullets.map((b) => ({ id: b.id, text: b.text })),
          },
        ],
      },
    });
    const edited = result.resume.roles[0]!;
    expect(edited.title).toBe("Principal Engineer");
    expect(edited.organization).toBe("Northwind Payments Inc.");
    expect(edited.dates).toBe("Mar 2021 – Present");
    expect(edited.edited).toBe(true);
  });

  it("changes nothing when the draft matches the saved resume", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        summary: resume.summary.text,
        identity: { name: resume.identity.name, headline: resume.identity.headline },
        skills: resume.skills,
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            title: role.title,
            organization: role.organization,
            dates: role.dates,
            bullets: role.bullets.map((b) => ({ id: b.id, text: b.text })),
          },
        ],
      },
    });
    expect(result.changed).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.resume.roles[0]!.bullets.every((b) => !b.edited)).toBe(true);
  });

  it("carries edits into the exported markdown", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [{ id: role.bullets[0]!.id, text: "Owned the ledger migration for 40M accounts" }, { id: role.bullets[1]!.id, text: role.bullets[1]!.text }],
          },
        ],
      },
    });
    const md = renderMarkdown(result.resume);
    expect(md).toContain("Owned the ledger migration for 40M accounts");
    // The bullet line itself is replaced; the summary may legitimately quote the same
    // facts, so check under the Experience heading rather than across the document.
    const experience = md.slice(md.indexOf("## Experience"));
    expect(experience).not.toContain("Led migration cutting p99");
  });

  it("leaves the build's omission counts alone when lines are added", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const before = { ...resume.omitted };
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [
              ...role.bullets.map((b) => ({ id: b.id, text: b.text })),
              { text: "Another achievement entirely" },
            ],
          },
        ],
      },
    });
    // Omissions describe what the page budget dropped from the profile; adding a line of
    // the user's own must not make them look as though nothing was dropped.
    expect(result.resume.omitted).toEqual(before);
  });

  it("drops provenance for a deleted line rather than leaving it in the audit trail", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const deletedId = role.bullets[1]!.id;
    expect(provenanceMap.some((e) => e.lineId === deletedId)).toBe(true);

    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [{ id: role.bullets[0]!.id, text: role.bullets[0]!.text }],
          },
        ],
      },
    });
    // The Provenance tab lists the lines in this resume, so a deleted line must not remain.
    expect(result.provenanceMap.some((e) => e.lineId === deletedId)).toBe(false);
    const live = new Set([
      "summary",
      ...result.resume.roles.flatMap((r) => r.bullets.map((b) => b.id)),
    ]);
    expect(result.provenanceMap.every((e) => live.has(e.lineId))).toBe(true);
  });

  it("records a provenance entry for a changed role header", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [{ sourceRoleId: role.sourceRoleId, title: "Principal Engineer" }],
      },
    });
    const edited = result.resume.roles[0]!;
    expect(edited.provenanceIds.length).toBeGreaterThan(0);
    const entry = result.provenanceMap.find((e) => e.lineId === `${role.sourceRoleId}.header`);
    expect(entry).toBeDefined();
    expect(entry!.provenance.some((p) => p.sourceType === "user_answer" && p.quote.includes("Principal Engineer"))).toBe(
      true,
    );
    // A header-only edit must leave the bullets untouched.
    expect(edited.bullets).toHaveLength(role.bullets.length);
  });

  it("counts the lines the user wrote", () => {
    const { resume, provenanceMap } = build();
    const role = resume.roles[0]!;
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: {
        roles: [
          {
            sourceRoleId: role.sourceRoleId,
            bullets: [
              { id: role.bullets[0]!.id, text: "Rewritten by the user" },
              { id: role.bullets[1]!.id, text: role.bullets[1]!.text },
            ],
          },
        ],
      },
    });
    expect(result.editedCount).toBe(1);
  });

  it("reports a redacted document so the UI can warn", () => {
    const { resume } = build();
    expect(resumeLooksRedacted(resume)).toBe(false);
    const withToken = structuredClone(resume);
    withToken.roles[0]!.bullets[0]!.text = "Contact \u27e6EMAIL1\u27e7 for details";
    expect(resumeLooksRedacted(withToken)).toBe(true);
  });

  it("ignores an edit aimed at a role that is not in the resume", () => {
    const { resume, provenanceMap } = build();
    const result = applyResumeEdits({
      resume,
      provenanceMap,
      edit: { roles: [{ sourceRoleId: "no-such-role", bullets: [{ text: "ghost" }] }] },
    });
    expect(result.changed).toBe(0);
    expect(result.resume.roles[0]!.bullets).toHaveLength(resume.roles[0]!.bullets.length);
  });

  it("validates the edit shape", () => {
    expect(ResumeEditSchema.safeParse({ roles: "nope" }).success).toBe(false);
    expect(ResumeEditSchema.safeParse({}).success).toBe(true);
  });
});

/**
 * The built-in editor exists to let a user arrange the document, so these cover the promise
 * that matters: what is arranged in the editor is what every exporter prints.
 */
describe("editor layout and design", () => {
  it("prints sections in the order the user set", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.education = ["BSc Computer Science, University of Washington, 2014"];
    draft.sectionOrder = ["experience", "skills", "summary", "education"];
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    const headings = renderMarkdown(result.resume)
      .split("\n")
      .filter((line) => line.startsWith("## "))
      .map((line) => line.replace("## ", ""));
    expect(headings).toEqual(["Experience", "Skills", "Summary", "Education"]);
  });

  it("keeps a hidden section's content and offers it back", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.sectionOrder = draft.sectionOrder.filter((key) => key !== "skills");
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    // Not printed...
    expect(renderMarkdown(result.resume)).not.toContain("## Skills");
    // ...but the content is still there, so it can be restored without retyping.
    expect(result.resume.skills).toEqual(resume.skills);
    expect(hiddenSections(result.resume)).toContain("skills");
  });

  it("prints a custom section and its heading", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.customSections = [{ id: "custom-1", title: "Speaking", items: ["QCon 2023: Ledger at scale"] }];
    draft.sectionOrder = [...draft.sectionOrder, "custom-1"];
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    const md = renderMarkdown(result.resume);
    expect(md).toContain("## Speaking");
    expect(md).toContain("QCon 2023: Ledger at scale");
  });

  it("applies a renamed heading in every format", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.sectionTitles = { experience: "Employment History" };
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    expect(renderMarkdown(result.resume)).toContain("## Employment History");
    expect(renderPlainText(result.resume)).toContain("EMPLOYMENT HISTORY");
  });

  it("records provenance for a section the user edited directly", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.certifications = ["AWS Solutions Architect (2022)"];
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    const entry = result.provenanceMap.find((e) => e.lineId === "section:certifications");
    expect(entry).toBeDefined();
    expect(entry!.provenance[0]!.sourceType).toBe("user_answer");
    expect(entry!.provenance[0]!.quote).toBe("AWS Solutions Architect (2022)");
    // The audit trail must stay consistent after the edit.
    expect(verifyArtifact(result.resume, result.provenanceMap).ok).toBe(true);
  });

  it("applies design choices without counting them as wording changes", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.accent = "#c0392b";
    draft.density = "tight";
    draft.fontScale = 1.1;
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    expect(result.resume.accent).toBe("#c0392b");
    expect(result.resume.density).toBe("tight");
    expect(result.resume.fontScale).toBe(1.1);
    // Presentation is not a claim the user made, so nothing is attributed to them.
    expect(result.changed).toBe(0);
    expect(result.provenanceMap.every((e) => !e.lineId.startsWith("section:"))).toBe(true);
  });

  it("rejects an accent that is not a hex colour and clamps the type scale", () => {
    expect(ResumeEditSchema.safeParse({ accent: "red" }).success).toBe(false);
    expect(ResumeEditSchema.safeParse({ accent: "#c0392b" }).success).toBe(true);
    expect(ResumeEditSchema.safeParse({ fontScale: 3 }).success).toBe(false);
    expect(ResumeEditSchema.safeParse({ density: "enormous" }).success).toBe(false);
  });

  it("drops a custom section that has a title but no lines", () => {
    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    draft.customSections = [{ id: "custom-1", title: "Speaking", items: ["   "] }];
    draft.sectionOrder = [...draft.sectionOrder, "custom-1"];
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });

    expect(result.resume.customSections ?? []).toHaveLength(0);
    expect(renderMarkdown(result.resume)).not.toContain("## Speaking");
  });

  it("still prints a resume saved before the editor had sections", () => {    const { resume } = build();
    // Simulate data written by an older version: no order, no custom sections.
    const legacy = { ...resume } as Record<string, unknown>;
    delete legacy.sectionOrder;
    delete legacy.customSections;
    delete legacy.sectionTitles;
    delete legacy.accent;

    const md = renderMarkdown(legacy as typeof resume);
    expect(md).toContain("## Summary");
    expect(md).toContain("## Skills");
    expect(md).toContain("## Experience");
    // The standard order, exactly as the fixed renderer used to produce.
    expect(md.indexOf("## Summary")).toBeLessThan(md.indexOf("## Experience"));
  });

  it("prints every section that has content, so none can be silently skipped", () => {    const { resume, provenanceMap } = build();
    const draft = draftFromResume(resume);
    // Populate every section the editor can edit.
    draft.certifications = ["AWS Solutions Architect (2022)"];
    draft.education = ["BSc Computer Science, University of Washington, 2014"];
    draft.extras = {
      projects: ["Ledger Kit - an open-source double-entry library"],
      awards: ["Engineer of the Year 2023"],
      publications: ["Lovelace A. (2020). Event Sourcing at Scale. VLDB."],
      languages: ["English", "German (B2)"],
    };
    const result = applyResumeEdits({ resume, provenanceMap, edit: draft });
    const md = renderMarkdown(result.resume);

    // Regression guard: certifications were once stored, ordered, and never printed.
    const expected: Array<[string, string]> = [
      ["## Summary", "Summary"],
      ["## Skills", "Skills"],
      ["## Experience", "Experience"],
      ["## Education", "Education"],
      ["## Certifications", "Certifications"],
      ["## Projects", "Projects"],
      ["## Awards", "Awards"],
      ["## Publications", "Publications"],
      ["## Languages", "Languages"],
    ];
    for (const [heading, name] of expected) {
      expect(md, `${name} must print`).toContain(heading);
    }
    expect(md).toContain("AWS Solutions Architect (2022)");
    expect(md).toContain("German (B2)");
  });

  it("reports a hidden custom section so it can be brought back", () => {
    const { resume, provenanceMap } = build();
    const added = draftFromResume(resume);
    added.customSections = [{ id: "spk", title: "Speaking", items: ["QCon 2023"] }];
    added.sectionOrder = [...added.sectionOrder, "spk"];
    const withSection = applyResumeEdits({ resume, provenanceMap, edit: added });
    expect(renderMarkdown(withSection.resume)).toContain("## Speaking");
    expect(hiddenSections(withSection.resume)).toHaveLength(0);

    // Hiding it keeps the content but must report it, not quietly drop the section.
    const hiddenDraft = draftFromResume(withSection.resume);
    hiddenDraft.sectionOrder = hiddenDraft.sectionOrder.filter((entry) => entry !== "spk");
    const hidden = applyResumeEdits({
      resume: withSection.resume,
      provenanceMap: withSection.provenanceMap,
      edit: hiddenDraft,
    });

    expect(renderMarkdown(hidden.resume)).not.toContain("## Speaking");
    expect(hidden.resume.customSections).toHaveLength(1);
    expect(hiddenSections(hidden.resume)).toContain("custom:spk");
  });
});
