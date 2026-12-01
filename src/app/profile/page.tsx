"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/components/client";
import {
  IconAlert,
  IconArrowRight,
  IconCheckCircle,
  IconGauge,
  IconInfo,
  IconPencil,
  IconSparkles,
  IconUpload,
  IconUser,
} from "@/components/icons";
import { EmptyState, PageHeader } from "@/components/ui";
import { rangeToLabel } from "@/lib/ingest/text";
import type { CandidateProfile, InterviewAnswer, OpenQuestion } from "@/lib/schemas/profile";
import { NeedsProfile, useProfileGate } from "@/components/needs-profile";

interface InterviewResponse {
  ok: boolean;
  profile: CandidateProfile;
  questions: OpenQuestion[];
  /** Which generator produced the questions, so AI output is never implied falsely. */
  source?: "llm" | "deterministic";
}

/** Plain-language labels for the question categories. */
const KIND_LABEL: Record<OpenQuestion["kind"], string> = {
  missing_metric: "Add a number",
  missing_dates: "Confirm dates",
  missing_scope: "Describe the scope",
  missing_ownership: "Clarify your role",
  missing_skill_evidence: "Show where you used it",
  contradiction: "Dates overlap",
  missing_contact: "Add contact details",
};

const KIND_TONE: Record<OpenQuestion["kind"], string> = {
  missing_metric: "accent",
  missing_dates: "neutral",
  missing_scope: "neutral",
  missing_ownership: "neutral",
  missing_skill_evidence: "neutral",
  contradiction: "warn",
  missing_contact: "neutral",
};

/** A hint that matches the question, so a contact field never asks for a number. */
const ANSWER_PLACEHOLDER: Record<OpenQuestion["kind"], string> = {
  missing_metric: "e.g. Cut reconciliation incidents by 63%",
  missing_dates: "e.g. 2021-03 to present",
  missing_scope: "e.g. 3 squads, 9 engineers, 40M accounts",
  missing_ownership: "e.g. Led the platform team of 6",
  missing_skill_evidence: "e.g. Used it to rebuild our billing pipeline",
  contradiction: "e.g. These overlapped; the second was part-time",
  missing_contact: "Type your answer",
};

export default function ProfilePage() {
  // Read before any early return: a hook must run in the same order on every render.
  const { hasProfile: profileChosen } = useProfileGate();

  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [questions, setQuestions] = useState<OpenQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reachable, setReachable] = useState(true);
  const [questionSource, setQuestionSource] = useState<"llm" | "deterministic" | null>(null);
  const [questionsBusy, setQuestionsBusy] = useState(false);
  const [questionsError, setQuestionsError] = useState<string | null>(null);

  /** Load the profile cheaply; question generation is a separate, explicit action. */
  const load = useCallback(async () => {
    try {
      const data = await api<InterviewResponse>("/api/interview?deterministic=1");
      setProfile(data.profile);
      setQuestions(data.questions);
      setQuestionSource("deterministic");
    } catch (err) {
      const message = (err as Error).message;
      if (/no profile/i.test(message)) setReachable(false);
      else setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshQuestions = useCallback(async () => {
    setQuestionsBusy(true);
    setQuestionsError(null);
    try {
      const data = await api<InterviewResponse>("/api/interview");
      setQuestions(data.questions);
      setQuestionSource(data.source ?? "llm");
    } catch (err) {
      setQuestionsError((err as Error).message);
      if (err instanceof ApiError && err.hint) setQuestionsError(`${err.message} ${err.hint}`);
    } finally {
      setQuestionsBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitAnswers() {
    const payload: InterviewAnswer[] = questions
      .filter((q) => answers[q.id]?.trim())
      .map((q) => ({ questionId: q.id, targetId: q.targetId, answer: answers[q.id]!.trim(), facts: {} }));
    if (!payload.length) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api<InterviewResponse>("/api/interview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answers: payload }),
      });
      setProfile(data.profile);
      setQuestions(data.questions);
      setAnswers({});
      setNotice(
        `Saved. ${payload.length} answer${payload.length === 1 ? "" : "s"} added to your profile (v${data.profile.version}).`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <>
        <PageHeader step="Step 2 of 4" title="Master profile" description="Loading your profile…" />
        <div className="grid grid-3">
          {[0, 1, 2].map((i) => (
            <div className="skeleton" key={i} style={{ height: 78 }} />
          ))}
        </div>
      </>
    );
  }

  if (!reachable || !profile) {
    return (
      <>
        <PageHeader
          step="Step 2 of 4"
          title="Master profile"
          description="Your profile is built from a resume you import, or from details you type in."
        />
        {error && <div className="alert bad mb-16">{error}</div>}
        <EmptyState
          icon={<IconUser size={18} />}
          title="Nothing to show yet"
        >
          Start with Step 1. You can import an existing resume in about a minute, or build a profile from
          scratch if you do not have one.
        </EmptyState>
        <div className="row mt-16" style={{ gap: 10 }}>
          <Link href="/import" className="button primary">
            <IconUpload size={15} />
            Import a resume
          </Link>
          <Link href="/build" className="button secondary">
            <IconPencil size={15} />
            Build from scratch
          </Link>
        </div>
      </>
    );
  }

  const answeredCount = Object.values(answers).filter((a) => a.trim()).length;
  const bulletCount = profile.roles.reduce((n, r) => n + r.bullets.length, 0);
  const withMetrics = profile.roles.reduce(
    (n, r) => n + r.bullets.filter((b) => b.hasMetric).length,
    0,
  );
  const metricPct = bulletCount ? Math.round((withMetrics / bulletCount) * 100) : 0;

  if (!profileChosen) return <NeedsProfile />;

  return (
    <>
      <PageHeader
        step="Step 2 of 4"
        title={profile.identity.name || "Your master profile"}
        description={
          <>
            Version {profile.version}. Answers are saved as facts with their own source, so nothing is
            inferred on your behalf. Skip any question you do not want to answer.
          </>
        }
        actions={
          <>
            <Link href="/critique" className="button secondary">
              <IconGauge size={15} />
              Critique instead
            </Link>
            <Link href="/tailor" className="button primary">
              Target a job
              <IconArrowRight size={15} />
            </Link>
          </>
        }
      />

      {error && (
        <div className="alert bad mb-16" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert good mb-16" role="status">
          <IconCheckCircle size={13} /> {notice}
        </div>
      )}

      <div className="grid grid-3 mb-16">
        <div className="stat-card">
          <span className="stat-value">{profile.roles.length}</span>
          <span className="stat-label">Roles on your resume</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">
            {metricPct}
            <span style={{ fontSize: 15, fontWeight: 500, color: "var(--ink-3)" }}>%</span>
          </span>
          <span className="stat-label">Lines with a measurable result</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{questions.length}</span>
          <span className="stat-label">Questions left this round</span>
        </div>
      </div>

      <div className="split">
        <section className="card">
          <div className="card-head">
            <span className="card-title">
              <IconUser size={15} />
              Make your resume compelling
            </span>
            <span className="row" style={{ gap: 6 }}>
              {questionSource === "llm" && (
                <span className="badge accent" title="Written by the reasoning model for your history">
                  AI questions
                </span>
              )}
              {questions.length > 0 && <span className="badge neutral">{questions.length} to answer</span>}
            </span>
          </div>
          <div className="card-body">
            {questionsError && (
              <div className="alert bad mb-16" role="alert">
                {questionsError}
              </div>
            )}

            {questionSource !== "llm" && (
              <div
                className="row row-between panel mb-16"
                style={{ gap: 12 }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>Get questions written for your history</div>
                  <p className="hint" style={{ marginTop: 2 }}>
                    The model reads your roles and asks about the specific gaps it finds, instead of
                    generic prompts.
                  </p>
                </div>
                <button
                  className="button primary small"
                  onClick={refreshQuestions}
                  disabled={questionsBusy}
                >
                  {questionsBusy ? <span className="spin" /> : <IconSparkles size={14} />}
                  {questionsBusy ? "Thinking" : "Ask the AI"}
                </button>
              </div>
            )}

            {questions.length === 0 ? (
              <div className="alert good">
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <IconCheckCircle size={14} />
                  You have answered everything we can find.
                </strong>
                <p style={{ marginTop: 5 }}>
                  Your profile is ready to critique or tailor. Come back here any time you have a new
                  achievement to add.
                </p>
              </div>
            ) : (
              <>
                <p className="hint" style={{ marginBottom: 14, display: "flex", gap: 6 }}>
                  <IconInfo size={13} style={{ flex: "none", marginTop: 2 }} />
                  These are the highest-impact gaps, ranked. A number you give here becomes a citable fact
                  in every future resume.
                </p>
                {questions.map((q) => (
                  <div className="question" key={q.id}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className={`badge ${KIND_TONE[q.kind]}`}>{KIND_LABEL[q.kind]}</span>
                    </div>
                    <p className="question-text">{q.question}</p>
                    <textarea
                      rows={2}
                      aria-label={q.question}
                      value={answers[q.id] ?? ""}
                      onChange={(event) => setAnswers((prev) => ({ ...prev, [q.id]: event.target.value }))}
                      placeholder={ANSWER_PLACEHOLDER[q.kind] ?? "Answer in your own words."}
                    />
                  </div>
                ))}
                <div className="row row-end mt-16">
                  <span className="hint">
                    {answeredCount} of {questions.length} answered
                  </span>
                  <button
                    className="button primary"
                    onClick={submitAnswers}
                    disabled={saving || answeredCount === 0}
                  >
                    {saving ? <span className="spin" /> : <IconCheckCircle size={15} />}
                    {saving ? "Saving" : "Save answers"}
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <span className="card-title">Your career timeline</span>
            <span className="badge neutral">{profile.roles.length} roles</span>
          </div>
          <div className="card-body">
            {profile.roles.length === 0 ? (
              <EmptyState icon={<IconUser size={18} />} title="No roles yet">
                Add your work history so the critique and tailored resumes have something to work
                with. You can do that here or in the builder.
                <span style={{ display: "block", marginTop: 8 }}>
                  <Link href="/build" className="small">
                    Add your work history
                  </Link>
                </span>
              </EmptyState>
            ) : (
            <div className="timeline">
              {profile.roles.map((role) => (
                <article className="role" key={role.id}>
                  <div className="role-head">
                    <div>
                      <div className="role-title">{role.title}</div>
                      <div className="role-org">{role.organization}</div>
                    </div>
                    <div className="role-meta">
                      {role.dates ? rangeToLabel(role.dates.start, role.dates.end) : "Dates missing"}
                    </div>
                  </div>
                  <ul className="bullets">
                    {role.bullets.map((bullet) => (
                      <li key={bullet.id}>
                        {bullet.text}
                        {bullet.vague && (
                          <span className="badge warn" style={{ marginLeft: 8 }}>
                            <IconAlert size={11} />
                            vague
                          </span>
                        )}
                        {!bullet.hasMetric && !bullet.vague && (
                          <span className="badge neutral" style={{ marginLeft: 8 }}>
                            no number
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
            )}

            {profile.skills.length > 0 && (
              <>
                <hr className="divider" />
                <div className="section-label">Skills</div>
                <div className="row" style={{ gap: 6 }}>
                  {profile.skills.map((skill) => (
                    <span className={`chip ${skill.confirmed ? "supported" : ""}`} key={skill.id}>
                      {skill.confirmed && <IconCheckCircle size={11} />}
                      {skill.name}
                    </span>
                  ))}
                </div>
                <p className="hint" style={{ marginTop: 8 }}>
                  A check mark means you confirmed this skill yourself.
                </p>
              </>
            )}

            {profile.education.length > 0 && (
              <>
                <hr className="divider" />
                <div className="section-label">Education</div>
                {profile.education.map((edu) => (
                  <p className="small" key={edu.id} style={{ marginBottom: 3 }}>
                    {edu.credential}
                    {edu.institution ? `, ${edu.institution}` : ""}
                  </p>
                ))}
              </>
            )}

            {profile.certifications.length > 0 && (
              <>
                <hr className="divider" />
                <div className="section-label">Certifications</div>
                {profile.certifications.map((cert) => (
                  <p className="small" key={cert.id} style={{ marginBottom: 3 }}>
                    {cert.name}
                  </p>
                ))}
              </>
            )}
          </div>
        </section>
      </div>

      <div className="card row-between row" style={{ padding: "16px 20px", marginTop: 16, gap: 16 }}>
        <div>
          <div className="section-label" style={{ marginBottom: 2 }}>
            Next: step 3 of 4
          </div>
          <div style={{ fontSize: 13.5, color: "var(--ink-2)" }}>
            Run the critique to see your resume the way a recruiter reads it.
          </div>
        </div>
        <Link href="/critique" className="button primary">
          Critique my resume
          <IconArrowRight size={15} />
        </Link>
      </div>
    </>
  );
}
