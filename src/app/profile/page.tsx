"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/client";
import type { CandidateProfile, InterviewAnswer, OpenQuestion } from "@/lib/schemas/profile";
import { rangeToLabel } from "@/lib/ingest/text";

interface InterviewResponse {
  ok: boolean;
  profile: CandidateProfile;
  questions: OpenQuestion[];
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [questions, setQuestions] = useState<OpenQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<InterviewResponse>("/api/interview");
      setProfile(data.profile);
      setQuestions(data.questions);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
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
      setNotice(`${payload.length} answer(s) merged into profile v${data.profile.version}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="empty">Loading profile…</div>;
  if (!profile) {
    return (
      <div className="empty">
        No profile yet. <Link href="/import">Import a resume</Link> to get started.
      </div>
    );
  }

  const answered = Object.values(answers).filter((a) => a.trim()).length;

  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">Step 02 - Enrichment</div>
          <h1>{profile.identity.name || "Master profile"}</h1>
          <p className="lede">
            Profile v{profile.version}. Answers become confirmed facts with their own provenance; nothing is
            inferred on your behalf.
          </p>
        </div>
        <div className="row">
          <Link className="button ghost" href="/critique">
            Skip to critique
          </Link>
          <Link className="button" href="/tailor">
            Target a job
          </Link>
        </div>
      </header>

      {error && <div className="alert bad" style={{ marginBottom: 16 }}>{error}</div>}
      {notice && <div className="alert good" style={{ marginBottom: 16 }}>{notice}</div>}

      <div className="grid grid-3" style={{ marginBottom: 18 }}>
        <div className="card card-pad stat">
          <span className="stat-value">{profile.roles.length}</span>
          <span className="stat-label">Roles</span>
        </div>
        <div className="card card-pad stat">
          <span className="stat-value">{profile.roles.reduce((n, r) => n + r.bullets.length, 0)}</span>
          <span className="stat-label">Claim lines</span>
        </div>
        <div className="card card-pad stat">
          <span className="stat-value">{profile.provenance.length}</span>
          <span className="stat-label">Provenance records</span>
        </div>
      </div>

      <div className="grid grid-2">
        <section className="card">
          <div className="card-head">
            <span className="card-title">Adaptive interview</span>
            <span className="badge accent">Batch of {questions.length}</span>
          </div>
          <div className="card-body">
            {questions.length === 0 ? (
              <div className="alert good">
                No high-value gaps detected. Your profile is ready to tailor - add achievements over time on this
                page as they happen.
              </div>
            ) : (
              <>
                <p className="hint" style={{ marginBottom: 14 }}>
                  Questions are ranked by information gain: metrics first, then scope, then contradictions.
                </p>
                {questions.map((q) => (
                  <div className="question" key={q.id}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge neutral">{q.kind.replaceAll("_", " ")}</span>
                      <span className="badge accent">gain {q.gain.toFixed(2)}</span>
                    </div>
                    <p className="question-text">{q.question}</p>
                    <textarea
                      rows={2}
                      aria-label={q.question}
                      value={answers[q.id] ?? ""}
                      onChange={(event) => setAnswers((prev) => ({ ...prev, [q.id]: event.target.value }))}
                      placeholder="Answer in your own words. Numbers you give here become citable facts."
                    />
                  </div>
                ))}
                <div className="row row-end" style={{ marginTop: 16 }}>
                  <span className="hint">{answered} answered</span>
                  <button className="button" onClick={submitAnswers} disabled={saving || answered === 0}>
                    {saving && <span className="spin" />}
                    {saving ? "Merging" : `Merge ${answered || ""} answer${answered === 1 ? "" : "s"}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <span className="card-title">Career timeline</span>
            <span className="badge neutral">Provenanced</span>
          </div>
          <div className="card-body">
            <div className="timeline">
              {profile.roles.map((role) => (
                <article className="role" key={role.id}>
                  <div className="role-head">
                    <div>
                      <div className="role-title">{role.title}</div>
                      <div className="small muted">{role.organization}</div>
                    </div>
                    <div className="role-meta">
                      {role.dates ? rangeToLabel(role.dates.start, role.dates.end) : "undated"}
                    </div>
                  </div>
                  <ul className="bullets">
                    {role.bullets.map((bullet) => (
                      <li key={bullet.id}>
                        {bullet.text}
                        {bullet.vague && <span className="badge warn" style={{ marginLeft: 8 }}>vague</span>}
                        {!bullet.hasMetric && <span className="badge neutral" style={{ marginLeft: 6 }}>no metric</span>}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
            {profile.skills.length > 0 && (
              <>
                <div className="divider" />
                <div className="section-label">Skills</div>
                <div className="row" style={{ gap: 6 }}>
                  {profile.skills.map((skill) => (
                    <span className={`chip ${skill.confirmed ? "supported" : ""}`} key={skill.id}>
                      {skill.name}
                    </span>
                  ))}
                </div>
              </>
            )}
            {profile.education.length > 0 && (
              <>
                <div className="divider" />
                <div className="section-label">Education</div>
                {profile.education.map((edu) => (
                  <p className="small" key={edu.id}>
                    {edu.credential}
                    {edu.institution ? `, ${edu.institution}` : ""}
                  </p>
                ))}
              </>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
