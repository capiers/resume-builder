"use client";

import type { ResumeEditDraft } from "@/lib/workers/resume-editor";
import { planResume } from "@/lib/workers/render-plan";
import type { TailoredResume } from "@/lib/schemas/tailored";

/**
 * The live document preview.
 *
 * It renders from `planResume`, the same description the PDF, DOCX, TXT and Markdown
 * exporters consume, so a section the user moves or hides here cannot appear differently in
 * the downloaded file. When a draft is supplied the preview shows the unsaved edit, which is
 * what makes the editor WYSIWYG rather than a guess at what saving will do.
 *
 * Typography approximates the chosen template for readability on screen; the authoritative
 * layout is the export. This is the same content in the same order.
 */
export function ResumeDocument({
  resume,
  draft,
  density,
  fontScale,
  accent,
}: {
  resume: TailoredResume;
  draft?: ResumeEditDraft;
  density?: "tight" | "normal" | "airy";
  fontScale?: number;
  accent?: string | null;
}) {
  // Build the resume-shaped object the plan reads, using draft content where it exists.
  const source: TailoredResume = draft
    ? ({
        ...resume,
        identity: {
          ...resume.identity,
          name: draft.identity.name,
          headline: draft.identity.headline,
        },
        summary: { text: draft.summary, provenanceIds: [] },
        skills: draft.skills,
        education: draft.education,
        certifications: draft.certifications,
        extras: {
          projects: draft.extras.projects,
          awards: draft.extras.awards,
          publications: draft.extras.publications,
          languages: draft.extras.languages,
        },
        roles: draft.roles.map((role) => {
          const existing = resume.roles.find((r) => r.sourceRoleId === role.sourceRoleId);
          return {
            sourceRoleId: role.sourceRoleId,
            title: role.title,
            organization: role.organization,
            location: role.location || undefined,
            dates: role.dates || undefined,
            relevance: existing?.relevance ?? 1,
            provenanceIds: existing?.provenanceIds ?? [],
            edited: true,
            bullets: role.bullets.map((bullet, index) => ({
              id: bullet.id ?? `${role.sourceRoleId}.draft${index}`,
              text: bullet.text,
              sourceBulletIds: [bullet.id ?? "draft"],
              provenanceIds: ["draft"],
              requirementIds: [],
              edited: true,
            })),
          };
        }),
        sectionOrder: draft.sectionOrder,
        customSections: draft.customSections.map((section) => ({
          ...section,
          items: section.items.filter(Boolean),
        })),
        sectionTitles: draft.sectionTitles,
      } as TailoredResume)
    : resume;

  const plan = planResume(source);
  const contact = [
    resume.identity.email,
    resume.identity.phone,
    resume.identity.location,
    ...resume.identity.links,
  ].filter(Boolean);

  const gap = density === "tight" ? 8 : density === "airy" ? 18 : 12;
  const scale = fontScale ?? 1;

  return (
    <div className="doc-frame">
      <article
        className="doc-page"
        style={{
          fontSize: `${12.5 * scale}pt`,
          ...(accent ? ({ "--doc-accent": accent } as Record<string, string>) : {}),
        }}
      >
        <div className="doc-name">{plan.name || "Candidate"}</div>
        {plan.headline && <div className="doc-headline">{plan.headline}</div>}
        {contact.length > 0 && <div className="doc-contact">{contact.join("  ·  ")}</div>}

        {plan.blocks.length === 0 && (
          <p className="hint" style={{ marginTop: 16 }}>
            Nothing to print yet. Add a section in the editor to see it here.
          </p>
        )}

        {plan.blocks.map((block) => (
          <section className="doc-section" key={block.key} style={{ marginTop: gap }}>
            <h2 className="doc-section-title">{block.title}</h2>
            {block.kind === "summary" && <p>{block.text}</p>}
            {(block.kind === "skills" || block.kind === "inline") && (
              <p>{block.items.join(block.kind === "inline" ? ", " : "  ·  ")}</p>
            )}
            {block.kind === "bullets" && (
              <ul className="doc-bullets">
                {block.items.map((item, index) => (
                  <li key={`${block.key}-${index}`}>{item}</li>
                ))}
              </ul>
            )}
            {block.kind === "experience" &&
              block.roles.map((role) => (
                <div className="doc-role" key={role.id}>
                  <div className="doc-role-head">
                    <div>
                      <div className="doc-role-title">{role.title}</div>
                      {role.organization && <div className="doc-headline">{role.organization}</div>}
                    </div>
                    <div className="doc-role-meta">
                      {[role.dates, role.location].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <ul className="doc-bullets">
                    {role.bullets.map((bullet) => (
                      <li key={bullet.id}>
                        {bullet.text}
                        {bullet.edited && (
                          <span className="edit-mark" title="You wrote or edited this line">
                            edited
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </section>
        ))}
      </article>
    </div>
  );
}
