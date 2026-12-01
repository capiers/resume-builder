"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type FieldIssue } from "@/components/client";
import { IconAlert, IconArrowRight, IconCheckCircle, IconInfo, IconPlus, IconTrash } from "@/components/icons";
import { PageHeader, StepRail, type StepInfo } from "@/components/ui";
import type { CandidateProfile } from "@/lib/schemas/profile";
import { NeedsProfile, useProfileGate } from "@/components/needs-profile";

interface RoleDraft {
  key: string;
  title: string;
  organization: string;
  location: string;
  start: string;
  end: string;
  current: boolean;
  achievements: string;
}

interface EducationDraft {
  key: string;
  credential: string;
  institution: string;
  year: string;
}

const STEPS: StepInfo[] = [
  { title: "Import, or start here", description: "Use a file, or type it in yourself.", state: "done" },
  { title: "Fill in the basics", description: "Contact details and your roles.", state: "now" },
  { title: "Critique the draft", description: "See exactly what a recruiter sees.", state: "todo" },
  { title: "Tailor to a role", description: "One grounded resume per application.", state: "todo" },
];

let keyCounter = 0;
function nextKey(prefix: string): string {
  keyCounter += 1;
  return `${prefix}-${keyCounter}`;
}

function emptyRole(): RoleDraft {
  return {
    key: nextKey("role"),
    title: "",
    organization: "",
    location: "",
    start: "",
    end: "",
    current: true,
    achievements: "",
  };
}

function emptyEducation(): EducationDraft {
  return { key: nextKey("edu"), credential: "", institution: "", year: "" };
}

/**
 * The guided sections, in the order a resume is normally written: who you are, what you have
 * done, what you can do, then a summary. Splitting this way keeps each step short enough that
 * it is not intimidating, which is the whole point of a guided flow.
 */
const GUIDED_STEPS = ["About you", "Work history", "Skills and education", "Summary and save"];

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}

export default function BuildPage() {  const router = useRouter();
  const [loaded, setLoaded] = useState(false);
  const [hadResume, setHadResume] = useState(false);

  const [name, setName] = useState("");
  const [headline, setHeadline] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [links, setLinks] = useState("");

  const [roles, setRoles] = useState<RoleDraft[]>([emptyRole()]);
  const [skills, setSkills] = useState("");
  const [education, setEducation] = useState<EducationDraft[]>([]);
  const [certifications, setCertifications] = useState("");
  const [summary, setSummary] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);

  /**
   * Guided mode walks the same form one section at a time. It reads `?mode=guided` rather than
   * being a separate page, so the values already typed here are shared and there is only one
   * place that builds a profile.
   */
  const [guided, setGuided] = useState(false);
  const [guidedStep, setGuidedStep] = useState(0);
  useEffect(() => {
    setGuided(new URLSearchParams(window.location.search).get("mode") === "guided");
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await api<{ ok: boolean; state: { profile?: CandidateProfile } }>("/api/workspace");
      const profile = data.state.profile;
      if (profile) {
        setHadResume(profile.roles.length > 0 || profile.provenance.some((p) => p.sourceType === "resume"));
        setName(profile.identity.name);
        setHeadline(profile.identity.headline);
        setEmail(profile.identity.email);
        setPhone(profile.identity.phone);
        setLocation(profile.identity.location);
        setLinks(profile.identity.links.join("\n"));
        setSummary(profile.summary);
        setSkills(profile.skills.map((s) => s.name).join(", "));
        setCertifications(profile.certifications.map((c) => c.name).join("\n"));
        if (profile.roles.length) {
          setRoles(
            profile.roles.map((role) => ({
              key: nextKey("role"),
              title: role.title,
              organization: role.organization,
              location: role.location ?? "",
              start: role.dates?.start ?? "",
              end: role.dates && role.dates.end !== "present" ? role.dates.end : "",
              current: role.dates?.end === "present",
              achievements: role.bullets.map((b) => b.text).join("\n"),
            })),
          );
        }
        if (profile.education.length) {
          setEducation(
            profile.education.map((edu) => ({
              key: nextKey("edu"),
              credential: edu.credential,
              institution: edu.institution,
              year: edu.dates?.start ?? "",
            })),
          );
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateRole(key: string, patch: Partial<RoleDraft>) {
    setRoles((prev) => prev.map((role) => (role.key === key ? { ...role, ...patch } : role)));
  }

  function updateEducation(key: string, patch: Partial<EducationDraft>) {
    setEducation((prev) => prev.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setIssues([]);
    // Catch the two mistakes a form user actually makes before a round trip.
    const incomplete = roles.filter(
      (role) => Boolean(role.title.trim()) !== Boolean(role.organization.trim()),
    );
    if (incomplete.length) {
      setError("Some details need fixing.");
      setIssues([
        {
          path: "roles",
          message: "Each role needs both a job title and an employer.",
        },
      ]);
      setBusy(false);
      return;
    }
    const reversed = roles.filter(
      (role) => !role.current && role.start && role.end && role.end < role.start,
    );
    if (reversed.length) {
      setError("Some details need fixing.");
      setIssues([{ path: "roles", message: "A role ends before it starts. Check the dates." }]);
      setBusy(false);
      return;
    }
    try {
      const payload = {
        manual: {
          name,
          headline,
          email,
          phone,
          location,
          links: splitLines(links),
          summary,
          roles: roles
            .filter((role) => role.title.trim() || role.organization.trim())
            .map((role) => ({
              title: role.title.trim(),
              organization: role.organization.trim(),
              location: role.location.trim() || undefined,
              start: role.start.trim(),
              end: role.current ? "present" : role.end.trim(),
              bullets: splitLines(role.achievements),
            })),
          skills: skills
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          education: education
            .filter((entry) => entry.credential.trim())
            .map((entry) => ({
              credential: entry.credential.trim(),
              institution: entry.institution.trim(),
              year: entry.year.trim() || undefined,
            })),
          certifications: splitLines(certifications),
        },
      };
      await api<{ ok: boolean }>("/api/author", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      router.push("/profile");
    } catch (err) {
      setError((err as Error).message);
      setIssues(err instanceof ApiError ? err.issues : []);
    } finally {
      setBusy(false);
    }
  }

  const achievementCount = roles.reduce((n, role) => n + splitLines(role.achievements).length, 0);
  const canSubmit = name.trim().length > 0;

  // A new person has to choose or create a profile before this screen can do anything.
  // Without this the page would try to read a workspace that does not exist yet.
  const { hasProfile: profileChosen } = useProfileGate();
  if (!profileChosen) return <NeedsProfile />;

  return (
    <>
      <PageHeader
        step={guided ? "Guided start" : "Build from scratch"}
        title={guided ? "Let's build your resume step by step" : "Create your resume without an old one"}
        description={
          guided
            ? "Four short steps. We ask only what a resume needs, one section at a time, and you can go back and change anything before saving."
            : "No file to upload? Type the essentials here and you get the same master profile, critique, and tailored output. Everything you enter is treated as your own statement, so it is cited the same way an imported resume would be."
        }
        actions={
          guided ? (
            <Link href="/build" className="button secondary">
              Show the whole form instead
            </Link>
          ) : (
            <Link href="/import" className="button secondary">
              Import a file instead
            </Link>
          )
        }
      />

      {guided && (
        <nav className="steps guided-steps mb-16" aria-label="Guided progress">
          {GUIDED_STEPS.map((title, index) => {
            const state = index === guidedStep ? "is-now" : index < guidedStep ? "is-done" : "";
            return (
              <button
                key={title}
                type="button"
                className={`step ${state}`}
                onClick={() => setGuidedStep(index)}
                aria-current={index === guidedStep ? "step" : undefined}
                style={{ background: "none", border: 0, cursor: "pointer", textAlign: "left", padding: 0 }}
              >
                <span className="step-num" aria-hidden="true">
                  {index < guidedStep ? "\u2713" : index + 1}
                </span>
                <span>
                  <span className="step-title">{title}</span>
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {!loaded && <div className="skeleton" style={{ height: 120 }} />}

      {loaded && (
        <div className="split">
          <div className="stack">
            {hadResume && (
              <div className="alert info">
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <IconInfo size={13} />
                  You already have a profile
                </strong>
                <p style={{ marginTop: 4 }}>
                  It is loaded below. Editing it here replaces those details with what you type, so leave a
                  field alone if you want to keep it.
                </p>
              </div>
            )}

            {(!guided || guidedStep === 0) && (<section className="card" data-guided="0">
              <div className="card-head">
                <span className="card-title">About you</span>
                <span className="hint">Required fields are marked</span>
              </div>
              <div className="card-body stack">
                <div className="grid grid-2">
                  <div>
                    <label className="label" htmlFor="name">
                      Full name <span aria-hidden="true">*</span>
                    </label>
                    <input
                      id="name"
                      type="text"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Jordan Ellis"
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="headline">
                      Headline
                    </label>
                    <input
                      id="headline"
                      type="text"
                      value={headline}
                      onChange={(event) => setHeadline(event.target.value)}
                      placeholder="Staff Software Engineer - Payments"
                    />
                  </div>
                </div>
                <div className="grid grid-2">
                  <div>
                    <label className="label" htmlFor="email">
                      Email
                    </label>
                    <input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="jordan@example.com"
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="phone">
                      Phone
                    </label>
                    <input
                      id="phone"
                      type="text"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      placeholder="(415) 555-0142"
                    />
                  </div>
                </div>
                <div className="grid grid-2">
                  <div>
                    <label className="label" htmlFor="location">
                      Location
                    </label>
                    <input
                      id="location"
                      type="text"
                      value={location}
                      onChange={(event) => setLocation(event.target.value)}
                      placeholder="San Francisco, CA"
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="links">
                      Links, one per line
                    </label>
                    <input
                      id="links"
                      type="text"
                      value={links}
                      onChange={(event) => setLinks(event.target.value)}
                      placeholder="linkedin.com/in/jordanellis"
                    />
                  </div>
                </div>
              </div>
            </section>)}

            {(!guided || guidedStep === 1) && (<section className="card" data-guided="1">
              <div className="card-head">
                <span className="card-title">Work history</span>
                <span className="hint">
                  {roles.length} role{roles.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="card-body stack">
                {roles.map((role, index) => (
                  <div className="panel" key={role.key}>
                    <div className="row row-between" style={{ marginBottom: 10 }}>
                      <span className="section-label" style={{ margin: 0 }}>
                        Role {index + 1}
                      </span>
                      {roles.length > 1 && (
                        <button
                          type="button"
                          className="button ghost small"
                          onClick={() => setRoles((prev) => prev.filter((r) => r.key !== role.key))}
                        >
                          <IconTrash size={13} />
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="stack" style={{ gap: 12 }}>
                      <div className="grid grid-2">
                        <div>
                          <label className="label" htmlFor={`title-${role.key}`}>
                            Job title
                          </label>
                          <input
                            id={`title-${role.key}`}
                            type="text"
                            value={role.title}
                            onChange={(event) => updateRole(role.key, { title: event.target.value })}
                            placeholder="Software Engineer"
                          />
                        </div>
                        <div>
                          <label className="label" htmlFor={`org-${role.key}`}>
                            Employer
                          </label>
                          <input
                            id={`org-${role.key}`}
                            type="text"
                            value={role.organization}
                            onChange={(event) => updateRole(role.key, { organization: event.target.value })}
                            placeholder="Northwind Payments"
                          />
                        </div>
                      </div>
                      <div className="grid grid-3">
                        <div>
                          <label className="label" htmlFor={`start-${role.key}`}>
                            Started
                          </label>
                          <input
                            id={`start-${role.key}`}
                            type="month"
                            value={role.start}
                            onChange={(event) => updateRole(role.key, { start: event.target.value })}
                          />
                        </div>
                        <div>
                          <label className="label" htmlFor={`end-${role.key}`}>
                            Ended
                          </label>
                          <input
                            id={`end-${role.key}`}
                            type="month"
                            value={role.end}
                            disabled={role.current}
                            onChange={(event) => updateRole(role.key, { end: event.target.value })}
                          />
                        </div>
                        <div>
                          <label className="label" htmlFor={`loc-${role.key}`}>
                            Location
                          </label>
                          <input
                            id={`loc-${role.key}`}
                            type="text"
                            value={role.location}
                            onChange={(event) => updateRole(role.key, { location: event.target.value })}
                            placeholder="Remote"
                          />
                        </div>
                      </div>
                      <label
                        className="row"
                        style={{ gap: 8, fontSize: 13, color: "var(--ink-2)", cursor: "pointer" }}
                      >
                        <input
                          type="checkbox"
                          checked={role.current}
                          onChange={(event) =>
                            updateRole(role.key, { current: event.target.checked, end: "" })
                          }
                          style={{ width: "auto" }}
                        />
                        I currently work here
                      </label>
                      <div>
                        <div className="label-row">
                          <label className="label" htmlFor={`ach-${role.key}`}>
                            Achievements, one per line
                          </label>
                          <span className="hint">{splitLines(role.achievements).length} lines</span>
                        </div>
                        <textarea
                          id={`ach-${role.key}`}
                          rows={4}
                          value={role.achievements}
                          onChange={(event) => updateRole(role.key, { achievements: event.target.value })}
                          placeholder={
                            "Led the migration to event-sourced services, cutting p99 latency from 840ms to 210ms\nCut reconciliation incidents by 63%"
                          }
                        />
                        <p className="hint" style={{ marginTop: 5 }}>
                          Start with what you did, then the result. A number makes a line far stronger, and
                          you can add more later in the interview.
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setRoles((prev) => [...prev, emptyRole()])}
                >
                  <IconPlus size={14} />
                  Add another role
                </button>
              </div>
            </section>)}

            {(!guided || guidedStep === 2) && (<section className="card" data-guided="2">
              <div className="card-head">
                <span className="card-title">Skills and education</span>
              </div>
              <div className="card-body stack">
                <div>
                  <label className="label" htmlFor="skills">
                    Skills, separated by commas
                  </label>
                  <input
                    id="skills"
                    type="text"
                    value={skills}
                    onChange={(event) => setSkills(event.target.value)}
                    placeholder="TypeScript, PostgreSQL, Kubernetes"
                  />
                </div>

                {education.map((entry, index) => (
                  <div className="panel" key={entry.key}>
                    <div className="row row-between" style={{ marginBottom: 10 }}>
                      <span className="section-label" style={{ margin: 0 }}>
                        Education {index + 1}
                      </span>
                      <button
                        type="button"
                        className="button ghost small"
                        onClick={() => setEducation((prev) => prev.filter((e) => e.key !== entry.key))}
                      >
                        <IconTrash size={13} />
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-3">
                      <div>
                        <label className="label" htmlFor={`cred-${entry.key}`}>
                          Qualification
                        </label>
                        <input
                          id={`cred-${entry.key}`}
                          type="text"
                          value={entry.credential}
                          onChange={(event) => updateEducation(entry.key, { credential: event.target.value })}
                          placeholder="BSc Computer Science"
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`inst-${entry.key}`}>
                          School
                        </label>
                        <input
                          id={`inst-${entry.key}`}
                          type="text"
                          value={entry.institution}
                          onChange={(event) => updateEducation(entry.key, { institution: event.target.value })}
                          placeholder="University of Washington"
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`year-${entry.key}`}>
                          Year
                        </label>
                        <input
                          id={`year-${entry.key}`}
                          type="text"
                          inputMode="numeric"
                          value={entry.year}
                          onChange={(event) => updateEducation(entry.key, { year: event.target.value })}
                          placeholder="2014"
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setEducation((prev) => [...prev, emptyEducation()])}
                >
                  <IconPlus size={14} />
                  Add education
                </button>

                <div>
                  <label className="label" htmlFor="certs">
                    Certifications, one per line
                  </label>
                  <textarea
                    id="certs"
                    rows={2}
                    value={certifications}
                    onChange={(event) => setCertifications(event.target.value)}
                    placeholder="AWS Certified Solutions Architect - Professional (2022)"
                  />
                </div>

                <div>
                  <label className="label" htmlFor="summary">
                    Summary (optional)
                  </label>
                  <textarea
                    id="summary"
                    rows={3}
                    value={summary}
                    onChange={(event) => setSummary(event.target.value)}
                    placeholder="One or two sentences on what you do and the results you get."
                  />
                  <p className="hint" style={{ marginTop: 5 }}>
                    Leave this blank if you would rather generate it from your roles later.
                  </p>
                </div>
              </div>
            </section>)}

            {error && (
              <div className="alert bad" role="alert">
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <IconAlert size={13} />
                  {error}
                </strong>
                {issues.length > 0 && (
                  <ul>
                    {issues.map((issue) => (
                      <li key={`${issue.path}-${issue.message}`}>
                        {issue.path ? <span className="mono">{issue.path}</span> : "Form"}: {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="row row-end">
              <Link href="/import" className="button ghost">
                Cancel
              </Link>
              {guided && guidedStep > 0 && (
                <button className="button ghost" onClick={() => setGuidedStep((s) => Math.max(0, s - 1))}>
                  Back
                </button>
              )}
              {guided && guidedStep < GUIDED_STEPS.length - 1 ? (
                <button
                  className="button primary large"
                  onClick={() => setGuidedStep((s) => Math.min(GUIDED_STEPS.length - 1, s + 1))}
                  // The first step needs a name: nothing else can be saved without one, so
                  // advancing without it would only postpone the problem to the last step.
                  disabled={guidedStep === 0 && !canSubmit}
                  title={guidedStep === 0 && !canSubmit ? "Enter your name to continue" : undefined}
                >
                  Next: {GUIDED_STEPS[guidedStep + 1]}
                  <IconArrowRight size={15} />
                </button>
              ) : (
                <button className="button primary large" onClick={submit} disabled={busy || !canSubmit}>
                  {busy ? <span className="spin" /> : <IconArrowRight size={15} />}
                  {busy ? "Building your profile" : "Create my profile"}
                </button>
              )}
            </div>
          </div>

          <aside className="stack">
            <div className="card card-pad">
              <div className="section-label">Where this goes</div>
              <StepRail steps={STEPS} />
            </div>

            <div className="card card-pad">
              <div className="section-label">Your progress</div>
              <div className="stat-row" style={{ gap: 20 }}>
                <div className="stat">
                  <span className="stat-value">{roles.filter((r) => r.title.trim()).length}</span>
                  <span className="stat-label">Roles</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{achievementCount}</span>
                  <span className="stat-label">Achievement lines</span>
                </div>
                <div className="stat">
                  <span className="stat-value">
                    {skills.split(",").filter((s) => s.trim()).length}
                  </span>
                  <span className="stat-label">Skills</span>
                </div>
              </div>
            </div>

            <div className="card card-pad">
              <div className="card-title" style={{ marginBottom: 6 }}>
                <IconCheckCircle size={14} />
                What you get
              </div>
              <ul className="bullets" style={{ margin: 0 }}>
                <li>A master profile you can keep updating</li>
                <li>A recruiter-eye critique with a score per dimension</li>
                <li>A tailored resume for any job posting</li>
                <li>PDF, DOCX, TXT and Markdown export</li>
              </ul>
              <p className="hint" style={{ marginTop: 10 }}>
                Only what you type here can appear in your resume. We never add metrics, employers, or
                skills on your behalf.
              </p>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
