"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, scoreTone } from "@/components/client";
import type { CoverageMatrix, JobPostingSpec } from "@/lib/schemas/job";
import type { ProvenanceMapEntry, TailoredResume } from "@/lib/schemas/tailored";

interface VerificationFinding {
  severity: "critical" | "high" | "medium";
  finding: string;
}

interface TailorResponse {
  ok: boolean;
  resume: TailoredResume;
  provenanceMap: ProvenanceMapEntry[];
  dropped: string[];
  lint: { warnings: string[]; pageEstimate: number; lineCount: number };
  verification: { ok: boolean; findings: VerificationFinding[]; checkedLines: number };
  markdown: string;
}

type Tab = "preview" | "coverage" | "provenance" | "gaps";

export default function TailorPage() {
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [job, setJob] = useState<JobPostingSpec | null>(null);
  const [coverage, setCoverage] = useState<CoverageMatrix | null>(null);
  const [jobBusy, setJobBusy] = useState(false);
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobHint, setJobHint] = useState<string | null>(null);

  const [targetLength, setTargetLength] = useState<"one_page" | "two_page" | "full_cv">("one_page");
  const [layout, setLayout] = useState<"chronological" | "skills_highlighted">("chronological");
  const [result, setResult] = useState<TailorResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("preview");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{
        ok: boolean;
        state: { job?: JobPostingSpec; resume?: TailoredResume; provenanceMap?: ProvenanceMapEntry[]; dropped?: string[] };
      }>("/api/workspace");
      if (data.state.job) setJob(data.state.job);
      if (data.state.resume) {
        setResult({
          ok: true,
          resume: data.state.resume,
          provenanceMap: data.state.provenanceMap ?? [],
          dropped: data.state.dropped ?? [],
          lint: { warnings: [], pageEstimate: 0, lineCount: 0 },
          verification: { ok: true, findings: [], checkedLines: 0 },
          markdown: "",
        });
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

  async function analyzeJob() {
    setJobBusy(true);
    setJobError(null);
    setJobHint(null);
    try {
      const data = await api<{ ok: boolean; job: JobPostingSpec; coverage?: CoverageMatrix }>("/api/job", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: url.trim() || undefined, text: text.trim() || undefined }),
      });
      setJob(data.job);
      setCoverage(data.coverage ?? null);
      setResult(null);
    } catch (err) {
      const message = (err as Error).message;
      setJobError(message);
      if (/paste/i.test(message)) setJobHint("Paste the description in the box and analyze it directly.");
    } finally {
      setJobBusy(false);
    }
  }

  async function tailor() {
    setBusy(true);
    setError(null);
    try {
      const data = await api<TailorResponse>("/api/tailor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetLength, layout }),
      });
      setResult(data);
      setCoverage(data.resume.coverage);
      setTab("preview");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const canAnalyze = url.trim().length > 8 || text.trim().length > 80;

  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">Step 04 - Alignment</div>
          <h1>Tailor to a target role</h1>
          <p className="lede">
            Fetch a posting or paste it, map requirements to evidence you actually have, then generate a variant where
            every bullet traces back to the master profile.
          </p>
        </div>
      </header>

      <section className="card" style={{ marginBottom: 18 }}>
        <div className="card-head">
          <span className="card-title">Target posting</span>
          {job && (
            <span className="row" style={{ gap: 6 }}>
              <span className="badge accent">{job.seniority}</span>
              <span className="badge neutral">{job.workModel}</span>
            </span>
          )}
        </div>
        <div className="card-body stack">
          <div className="grid grid-2">
            <div>
              <label className="label" htmlFor="url">
                Job URL
              </label>
              <input
                id="url"
                type="url"
                placeholder="https://company.com/careers/job/123"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <p className="hint" style={{ marginTop: 6 }}>
                Static pages fetch cleanly. JavaScript-heavy or gated pages need the text pasted instead.
              </p>
            </div>
            <div>
              <label className="label" htmlFor="jd">
                Or paste the job description
              </label>
              <textarea
                id="jd"
                rows={5}
                placeholder="Paste the full posting text, including requirements sections."
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
          </div>
          {jobError && (
            <div className="alert bad">
              {jobError}
              {jobHint && <p style={{ marginTop: 6 }}>{jobHint}</p>}
            </div>
          )}
          <div className="row row-end">
            <button className="button" onClick={analyzeJob} disabled={jobBusy || !canAnalyze}>
              {jobBusy && <span className="spin" />}
              {jobBusy ? "Analyzing" : "Analyze posting"}
            </button>
          </div>

          {job && (
            <>
              <div className="divider" />
              <dl className="kv">
                <dt>Role</dt>
                <dd>{job.title}</dd>
                <dt>Company</dt>
                <dd>{job.company || "Not stated"}</dd>
                <dt>Must-haves</dt>
                <dd>{job.mustHaves.length}</dd>
                <dt>Nice-to-haves</dt>
                <dd>{job.niceToHaves.length}</dd>
                <dt>Signals</dt>
                <dd>{job.implicitSignals.join("; ") || "None detected"}</dd>
              </dl>
              {job.diagnostics.length > 0 && (
                <div className="alert warn">
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {job.diagnostics.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {coverage && (
        <section className="card" style={{ marginBottom: 18 }}>
          <div className="card-head">
            <span className="card-title">Requirement coverage</span>
            <span className="row" style={{ gap: 8 }}>
              <span className="badge accent">Fit {coverage.fitScore}/100</span>
              <span className="badge neutral">
                Must-have {Math.round(coverage.mustHaveCoverage * 100)}%
              </span>
            </span>
          </div>
          <div className="card-body">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--ink-3)" }}>
                  <th style={{ padding: "4px 8px 8px 0", fontWeight: 600 }}>Requirement</th>
                  <th style={{ padding: "4px 8px 8px", fontWeight: 600 }}>Priority</th>
                  <th style={{ padding: "4px 8px 8px", fontWeight: 600 }}>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {coverage.entries.map((entry) => (
                  <tr key={entry.requirementId} style={{ borderTop: "1px solid var(--line)" }}>
                    <td style={{ padding: "8px 8px 8px 0", verticalAlign: "top" }}>{entry.requirement}</td>
                    <td style={{ padding: 8, verticalAlign: "top" }} className="small muted">
                      {entry.priority.replace("_", " ")}
                    </td>
                    <td style={{ padding: 8, verticalAlign: "top" }}>
                      <span className={`chip ${entry.status}`}>{entry.status}</span>
                      {entry.status === "missing" && (
                        <p className="hint" style={{ marginTop: 4 }}>{entry.missingEvidencePrompt}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <span className="card-title">Generate variant</span>
          <div className="row" style={{ gap: 8 }}>
            <select
              aria-label="Target length"
              value={targetLength}
              onChange={(event) => setTargetLength(event.target.value as typeof targetLength)}
              style={{ width: 150 }}
            >
              <option value="one_page">One page</option>
              <option value="two_page">Two pages</option>
              <option value="full_cv">Full CV</option>
            </select>
            <select
              aria-label="Layout"
              value={layout}
              onChange={(event) => setLayout(event.target.value as typeof layout)}
              style={{ width: 190 }}
            >
              <option value="chronological">Chronological</option>
              <option value="skills_highlighted">Skills highlighted</option>
            </select>
            <button className="button" onClick={tailor} disabled={busy || !job}>
              {busy && <span className="spin" />}
              {busy ? "Tailoring" : "Tailor resume"}
            </button>
          </div>
        </div>
        <div className="card-body">
          {error && <div className="alert bad" style={{ marginBottom: 14 }}>{error}</div>}
          {loaded && !job && <div className="empty">Analyze a posting to enable tailoring.</div>}
          {!job && !loaded && <div className="empty">Loading…</div>}
          {job && !result && <div className="empty">Ready. Generate the tailored variant.</div>}

          {result && (
            <>
              <div className="row" style={{ gap: 6, marginBottom: 16 }}>
                {(
                  [
                    ["preview", "Preview"],
                    ["coverage", "Coverage"],
                    ["provenance", "Provenance"],
                    ["gaps", `Gaps (${result.resume.gaps.length})`],
                  ] as Array<[Tab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    className={`button small ${tab === key ? "" : "ghost"}`}
                    onClick={() => setTab(key)}
                  >
                    {label}
                  </button>
                ))}
                <span style={{ flex: 1 }} />
                <a className="button small ghost" href="/api/export?format=md">
                  MD
                </a>
                <a className="button small ghost" href="/api/export?format=txt">
                  TXT
                </a>
                <a className="button small ghost" href="/api/export?format=docx">
                  DOCX
                </a>
                <a className="button small ghost" href="/api/export?format=pdf">
                  PDF
                </a>
              </div>

              {tab === "preview" && (
                <>
                  <div className="resume-preview">
                    {result.markdown ||
                      `${result.resume.identity.name}\n${result.resume.identity.headline}\n\n${result.resume.summary.text}\n\n` +
                        result.resume.roles
                          .map(
                            (r) =>
                              `${r.title} - ${r.organization}${r.dates ? ` (${r.dates})` : ""}\n` +
                              r.bullets.map((b) => `- ${b.text}`).join("\n"),
                          )
                          .join("\n\n")}
                  </div>
                  <div
                    className={`alert ${result.verification.ok ? "good" : "bad"}`}
                    style={{ marginTop: 12 }}
                  >
                    <strong>
                      {result.verification.ok
                        ? `Verified: ${result.verification.checkedLines} line(s) trace to your own words`
                        : "Verification failed"}
                    </strong>
                    {result.verification.findings.length > 0 && (
                      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                        {result.verification.findings.map((f) => (
                          <li key={f.finding}>
                            [{f.severity}] {f.finding}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {result.lint.warnings.length > 0 && (
                    <div className="alert warn" style={{ marginTop: 12 }}>
                      <strong>Layout lint</strong>
                      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                        {result.lint.warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {result.resume.notes.length > 0 && (
                    <div className="alert warn" style={{ marginTop: 12 }}>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {result.resume.notes.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {tab === "coverage" && (
                <div>
                  <div className="row" style={{ gap: 20, marginBottom: 14 }}>
                    <div className="stat">
                      <span className="stat-value" style={{ color: scoreTone(result.resume.coverage.fitScore) }}>
                        {result.resume.coverage.fitScore}
                      </span>
                      <span className="stat-label">Fit score</span>
                    </div>
                    <div className="stat">
                      <span className="stat-value">
                        {Math.round(result.resume.coverage.mustHaveCoverage * 100)}%
                      </span>
                      <span className="stat-label">Must-have coverage</span>
                    </div>
                    <div className="stat">
                      <span className="stat-value">{result.resume.gaps.length}</span>
                      <span className="stat-label">Open gaps</span>
                    </div>
                  </div>
                  {result.resume.coverage.entries.map((entry) => (
                    <div className="finding" key={entry.requirementId}>
                      <div>
                        <span className={`chip ${entry.status}`}>{entry.status}</span>
                      </div>
                      <div>
                        <p className="small">{entry.requirement}</p>
                        {entry.missingEvidencePrompt && (
                          <p className="hint" style={{ marginTop: 4 }}>{entry.missingEvidencePrompt}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === "provenance" && (
                <div>
                  <p className="hint" style={{ marginBottom: 12 }}>
                    Every generated line, the verbatim source it came from, and the requirements it addresses.
                  </p>
                  {result.provenanceMap.map((entry) => (
                    <div className="finding" key={entry.lineId}>
                      <div className="mono small muted">{entry.lineId}</div>
                      <div>
                        <p className="small">{entry.text}</p>
                        <div className="row" style={{ gap: 4, marginTop: 4 }}>
                          {entry.requirementIds.map((id) => (
                            <span className="chip" key={id}>
                              {id}
                            </span>
                          ))}
                        </div>
                        <details className="prov">
                          <summary>{entry.provenance.length} source quote(s)</summary>
                          {entry.provenance.map((p) => (
                            <p className="prov-quote" key={p.id}>
                              &ldquo;{p.quote}&rdquo; <span className="muted">- {p.sourceType}</span>
                            </p>
                          ))}
                        </details>
                      </div>
                    </div>
                  ))}
                  {result.dropped.length > 0 && (
                    <div className="alert bad" style={{ marginTop: 14 }}>
                      <strong>Excluded by the grounding guard</strong>
                      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                        {result.dropped.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {tab === "gaps" && (
                <div>
                  {result.resume.gaps.length === 0 ? (
                    <div className="alert good">
                      Every requirement has at least partial supporting evidence in your profile.
                    </div>
                  ) : (
                    <>
                      <p className="hint" style={{ marginBottom: 12 }}>
                        These requirements have no supporting evidence. They are surfaced rather than padded into the
                        resume.
                      </p>
                      {result.resume.gaps.map((gap) => (
                        <div className="finding" key={gap.requirementId}>
                          <div>
                            <span className="badge bad">{gap.requirementId}</span>
                          </div>
                          <div>
                            <p className="small">{gap.requirement}</p>
                            <p className="hint" style={{ marginTop: 4 }}>{gap.prompt}</p>
                            <p className="hint" style={{ marginTop: 6 }}>
                              If you have this experience, <Link href="/profile">answer it in the interview</Link> and
                              re-tailor.
                            </p>
                          </div>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </>
  );
}
