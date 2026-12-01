"use client";

import type { TailoredResume } from "@/lib/schemas/tailored";
import type { ResumeEditDraft } from "@/lib/workers/resume-editor";

/**
 * The tailored resume, either as a print-style preview or as an editable form.
 *
 * Editing happens in place on the document itself rather than in a separate panel, so a
 * person sees the resume they are actually sending. Only fields that are safe to change
 * freely are editable; contact details come from the contact vault rather than being
 * retyped per application.
 */
export function ResumeDocument({
  resume,
  editing = false,
  draft,
  onDraftChange,
}: {
  resume: TailoredResume;
  editing?: boolean;
  draft?: ResumeEditDraft;
  onDraftChange?: (next: ResumeEditDraft) => void;
}) {
  const contact = [
    resume.identity.email,
    resume.identity.phone,
    resume.identity.location,
    ...resume.identity.links,
  ].filter(Boolean);

  /** The draft starts as a copy of the resume; helpers update it immutably. */
  function update(patch: Partial<ResumeEditDraft>) {
    if (!draft || !onDraftChange) return;
    onDraftChange({ ...draft, ...patch });
  }

  function updateRole(
    sourceRoleId: string,
    patch: Partial<{ title: string; organization: string; location: string; dates: string }>,
  ) {
    if (!draft || !onDraftChange) return;
    update({
      roles: draft.roles.map((role) =>
        role.sourceRoleId === sourceRoleId ? { ...role, ...patch } : role,
      ),
    });
  }

  function updateBullet(sourceRoleId: string, index: number, text: string) {
    if (!draft || !onDraftChange) return;
    update({
      roles: draft.roles.map((role) => {
        if (role.sourceRoleId !== sourceRoleId) return role;
        const bullets = [...role.bullets];
        bullets[index] = { ...bullets[index]!, text };
        return { ...role, bullets };
      }),
    });
  }

  function addBullet(sourceRoleId: string) {
    if (!draft || !onDraftChange) return;
    update({
      roles: draft.roles.map((role) =>
        role.sourceRoleId === sourceRoleId
          ? { ...role, bullets: [...role.bullets, { text: "" }] }
          : role,
      ),
    });
  }

  function removeBullet(sourceRoleId: string, index: number) {
    if (!draft || !onDraftChange) return;
    update({
      roles: draft.roles.map((role) =>
        role.sourceRoleId === sourceRoleId
          ? { ...role, bullets: role.bullets.filter((_, i) => i !== index) }
          : role,
      ),
    });
  }

  if (editing && draft) {
    const draftRole = (id: string) => draft.roles.find((r) => r.sourceRoleId === id);

    return (
      <div className="doc-frame">
        <article className="doc-page">
          <div className="edit-hint">
            <strong>Editing</strong> — your changes are saved as your own words, not the model&apos;s.
            Contact details come from your contact vault.
          </div>

          <div className="edit-grid">
            <div>
              <label className="label" htmlFor="edit-name">
                Name
              </label>
              <input
                id="edit-name"
                type="text"
                value={draft.identity.name}
                onChange={(event) => update({ identity: { ...draft.identity, name: event.target.value } })}
              />
            </div>
            <div>
              <label className="label" htmlFor="edit-headline">
                Headline
              </label>
              <input
                id="edit-headline"
                type="text"
                value={draft.identity.headline}
                onChange={(event) =>
                  update({ identity: { ...draft.identity, headline: event.target.value } })
                }
              />
            </div>
          </div>
          {contact.length > 0 && <div className="doc-contact">{contact.join("  \u00b7  ")}</div>}

          <section className="doc-section">
            <h2 className="doc-section-title">Summary</h2>
            <textarea
              rows={4}
              aria-label="Summary"
              value={draft.summary}
              onChange={(event) => update({ summary: event.target.value })}
              placeholder="A short positioning statement, in your own words."
            />
          </section>

          <section className="doc-section">
            <h2 className="doc-section-title">Skills</h2>
            <textarea
              rows={2}
              aria-label="Skills, separated by commas"
              value={(draft.skills ?? resume.skills).join(", ")}
              onChange={(event) =>
                update({
                  skills: event.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </section>

          {resume.roles.length > 0 && (
            <section className="doc-section">
              <h2 className="doc-section-title">Experience</h2>
              {resume.roles.map((role) => {
                const edit = draftRole(role.sourceRoleId);
                if (!edit) return null;
                return (
                  <div className="doc-role" key={role.sourceRoleId}>
                    <div className="edit-grid">
                      <div>
                        <label className="label" htmlFor={`title-${role.sourceRoleId}`}>
                          Job title
                        </label>
                        <input
                          id={`title-${role.sourceRoleId}`}
                          type="text"
                          value={edit.title ?? role.title}
                          onChange={(event) =>
                            updateRole(role.sourceRoleId, { title: event.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`org-${role.sourceRoleId}`}>
                          Employer
                        </label>
                        <input
                          id={`org-${role.sourceRoleId}`}
                          type="text"
                          value={edit.organization ?? role.organization}
                          onChange={(event) =>
                            updateRole(role.sourceRoleId, { organization: event.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`dates-${role.sourceRoleId}`}>
                          Dates
                        </label>
                        <input
                          id={`dates-${role.sourceRoleId}`}
                          type="text"
                          value={edit.dates ?? role.dates ?? ""}
                          onChange={(event) => updateRole(role.sourceRoleId, { dates: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`loc-${role.sourceRoleId}`}>
                          Location
                        </label>
                        <input
                          id={`loc-${role.sourceRoleId}`}
                          type="text"
                          value={edit.location ?? role.location ?? ""}
                          onChange={(event) => updateRole(role.sourceRoleId, { location: event.target.value })}
                        />
                      </div>
                    </div>

                    <div className="stack-tight" style={{ marginTop: 10 }}>
                      {edit.bullets.map((bullet, index) => (
                        <div key={bullet.id ?? `new-${index}`} className="edit-bullet">
                          <textarea
                            rows={2}
                            aria-label={`Achievement ${index + 1} at ${role.organization}`}
                            value={bullet.text}
                            onChange={(event) => updateBullet(role.sourceRoleId, index, event.target.value)}
                            placeholder="What you did, and the result."
                          />
                          <button
                            type="button"
                            className="button ghost small"
                            aria-label={`Remove achievement ${index + 1}`}
                            onClick={() => removeBullet(role.sourceRoleId, index)}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => addBullet(role.sourceRoleId)}
                      >
                        + Add an achievement
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {resume.education.length > 0 && (
            <section className="doc-section">
              <h2 className="doc-section-title">Education</h2>
              <ul className="doc-bullets">
                {resume.education.map((edu) => (
                  <li key={edu}>{edu}</li>
                ))}
              </ul>
            </section>
          )}

          {resume.certifications.length > 0 && (
            <section className="doc-section">
              <h2 className="doc-section-title">Certifications</h2>
              <ul className="doc-bullets">
                {resume.certifications.map((cert) => (
                  <li key={cert}>{cert}</li>
                ))}
              </ul>
            </section>
          )}
        </article>
      </div>
    );
  }

  return (
    <div className="doc-frame">
      <article className="doc-page">
        <div className="doc-name">{resume.identity.name || "Candidate"}</div>
        {resume.identity.headline && <div className="doc-headline">{resume.identity.headline}</div>}
        {contact.length > 0 && <div className="doc-contact">{contact.join("  \u00b7  ")}</div>}

        {resume.summary.text && (
          <section className="doc-section">
            <h2 className="doc-section-title">Summary</h2>
            <p>{resume.summary.text}</p>
          </section>
        )}

        {resume.skills.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Skills</h2>
            <p>{resume.skills.join("  \u00b7  ")}</p>
          </section>
        )}

        {resume.roles.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Experience</h2>
            {resume.roles.map((role) => (
              <div className="doc-role" key={role.sourceRoleId}>
                <div className="doc-role-head">
                  <div>
                    <div className="doc-role-title">
                      {role.title}
                      {role.edited && (
                        <span className="edit-mark" title="You edited this role">
                          edited
                        </span>
                      )}
                    </div>
                    {role.organization && <div className="doc-headline">{role.organization}</div>}
                  </div>
                  <div className="doc-role-meta">
                    {[role.dates, role.location].filter(Boolean).join(" \u00b7 ")}
                  </div>
                </div>
                <ul className="doc-bullets">
                  {role.bullets.map((bullet) => (
                    <li key={bullet.id}>
                      {bullet.text}
                      {bullet.edited && (
                        <span className="edit-mark" title="You edited this line">
                          edited
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}

        {resume.extras.projects.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Projects</h2>
            <ul className="doc-bullets">
              {resume.extras.projects.map((project) => (
                <li key={project}>{project}</li>
              ))}
            </ul>
          </section>
        )}

        {resume.education.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Education</h2>
            <ul className="doc-bullets">
              {resume.education.map((edu) => (
                <li key={edu}>{edu}</li>
              ))}
            </ul>
          </section>
        )}

        {resume.certifications.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Certifications</h2>
            <ul className="doc-bullets">
              {resume.certifications.map((cert) => (
                <li key={cert}>{cert}</li>
              ))}
            </ul>
          </section>
        )}

        {resume.extras.awards.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Awards</h2>
            <ul className="doc-bullets">
              {resume.extras.awards.map((award) => (
                <li key={award}>{award}</li>
              ))}
            </ul>
          </section>
        )}

        {resume.extras.publications.length > 0 && (
          <section className="doc-section">
            <h2 className="doc-section-title">Publications</h2>
            <ul className="doc-bullets">
              {resume.extras.publications.map((pub) => (
                <li key={pub}>{pub}</li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
}
