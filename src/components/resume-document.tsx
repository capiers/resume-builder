import type { TailoredResume } from "@/lib/schemas/tailored";

/**
 * Render the tailored resume as it would print. Used for the on-screen preview so
 * the user sees the actual document rather than a raw markdown dump.
 */
export function ResumeDocument({ resume }: { resume: TailoredResume }) {
  const contact = [
    resume.identity.email,
    resume.identity.phone,
    resume.identity.location,
    ...resume.identity.links,
  ].filter(Boolean);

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
                    <div className="doc-role-title">{role.title}</div>
                    {role.organization && <div className="doc-headline">{role.organization}</div>}
                  </div>
                  <div className="doc-role-meta">
                    {[role.dates, role.location].filter(Boolean).join(" \u00b7 ")}
                  </div>
                </div>
                <ul className="doc-bullets">
                  {role.bullets.map((bullet) => (
                    <li key={bullet.id}>{bullet.text}</li>
                  ))}
                </ul>
              </div>
            ))}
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
