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
  IconRefresh,
  IconShield,
} from "@/components/icons";
import { EmptyState, PageHeader, ScoreDial } from "@/components/ui";
import type { CritiqueReport } from "@/lib/schemas/critique";
import { NeedsProfile, useProfileGate } from "@/components/needs-profile";

const RUBRIC: Array<{ key: keyof CritiqueReport["scores"]; label: string; hint: string }> = [
  { key: "clarity", label: "Clarity", hint: "Can a recruiter tell what you do in 6 seconds?" },
  { key: "impactDensity", label: "Impact", hint: "How much of it is results, not duties?" },
  { key: "specificity", label: "Specificity", hint: "Numbers, scale, and concrete outcomes." },
  { key: "levelCalibration", label: "Seniority fit", hint: "Does the scope match the level you want?" },
  { key: "atsReadiness", label: "ATS readiness", hint: "Will applicant tracking systems parse it?" },
  { key: "grounding", label: "Evidence", hint: "Is every claim traceable to a source?" },
];

const AREA_LABEL: Record<string, string> = {
  positioning: "Positioning",
  recruiter_scan: "Recruiter scan",
  impact_evidence: "Impact",
  level_calibration: "Seniority",
  ats: "ATS",
  grounding: "Evidence",
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: "Fix first",
  high: "Important",
  medium: "Worth doing",
  low: "Polish",
};

function severityClass(severity: string): string {
  if (severity === "critical") return "bad";
  if (severity === "high") return "warn";
  return "neutral";
}

export default function CritiquePage() {
  // Read before any early return: a hook must run in the same order on every render.
  const { hasProfile: profileChosen } = useProfileGate();

  const [report, setReport] = useState<CritiqueReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [hasProfile, setHasProfile] = useState(true);
  const [hasRoles, setHasRoles] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api<{
        ok: boolean;
        state: { critique?: CritiqueReport; profile?: { roles?: unknown[] } };
      }>("/api/workspace");
      setReport(data.state.critique ?? null);
      setHasProfile(Boolean(data.state.profile));
      setHasRoles((data.state.profile?.roles?.length ?? 0) > 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
    setBusy(true);
    setError(null);
    setHint(null);
    try {
      const data = await api<{ ok: boolean; critique: CritiqueReport }>("/api/critique", {
        method: "POST",
      });
      setReport(data.critique);
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError) setHint(err.hint ?? null);
    } finally {
      setBusy(false);
    }
  }

  if (loaded && !hasProfile) {
    return (
      <>
        <PageHeader
          step="Step 3 of 4"
          title="Executive critique"
          description="A recruiter-eye review of your resume, scored on six concrete dimensions."
        />
        <EmptyState icon={<IconGauge size={18} />} title="Add your details to get a critique">
          The critique needs roles and achievements to read. Import a resume, or type your history in.
        </EmptyState>
        <div className="row mt-16" style={{ gap: 10 }}>
          <Link href="/import" className="button primary">
            <IconArrowRight size={15} />
            Import a resume
          </Link>
          <Link href="/build" className="button secondary">
            Build from scratch
          </Link>
        </div>
      </>
    );
  }

  if (loaded && hasProfile && !hasRoles) {
    return (
      <>
        <PageHeader
          step="Step 3 of 4"
          title="Executive critique"
          description="A recruiter-eye review of your resume, scored on six concrete dimensions."
        />
        <EmptyState icon={<IconGauge size={18} />} title="Your profile has no roles yet">
          A critique scores your achievements, so it needs at least one role with a few bullet lines.
        </EmptyState>
        <div className="row mt-16" style={{ gap: 10 }}>
          <Link href="/build" className="button primary">
            Add your work history
          </Link>
        </div>
      </>
    );
  }

  const critical = report?.findings.filter((f) => f.severity === "critical").length ?? 0;

  if (!profileChosen) return <NeedsProfile />;

  return (
    <>
      <PageHeader
        step="Step 3 of 4"
        title="Executive critique"
        description={
          report
            ? "Scored on the dimensions that decide whether a resume advances. Findings are ordered by impact, and every rewrite suggestion reuses only what is already in your profile."
            : "See how a recruiter reads your resume, and exactly which fixes move the needle most."
        }
        actions={
          <button className="button primary" onClick={run} disabled={busy}>
            {busy ? <span className="spin" /> : report ? <IconRefresh size={15} /> : <IconGauge size={15} />}
            {busy ? "Reviewing" : report ? "Re-run critique" : "Run critique"}
          </button>
        }
      />

      {error && (
        <div className="alert bad mb-16" role="alert">
          <strong>Could not complete the AI review.</strong> {error}
          {hint && <p style={{ marginTop: 4 }}>{hint}</p>}
          <p style={{ marginTop: 8 }}>
            <Link href="/settings" className="small">
              Check AI settings
            </Link>
          </p>
        </div>
      )}

      {loaded && !report && !error && (
        <EmptyState
          icon={<IconGauge size={18} />}
          title="Ready when you are"
          action={
            <button className="button primary" onClick={run} disabled={busy}>
              {busy ? <span className="spin" /> : <IconGauge size={15} />}
              {busy ? "Reviewing" : "Run the critique"}
            </button>
          }
        >
          Six scores, a prioritised list of what to fix, and grounded before/after rewrites. Takes a
          second and stays on this machine.
        </EmptyState>
      )}

      {report && (
        <>
          <div className="split mb-16">
            <section className="card">
              <div className="card-head">
                <span className="card-title">Your scores</span>
                <span className="row" style={{ gap: 6 }}>
                  {report.source === "llm" ? (
                    <span className="badge accent" title="Scored by the reasoning model">
                      AI review
                    </span>
                  ) : (
                    <span className="badge neutral" title="Scored by the built-in rubric, no model call">
                      Built-in rubric
                    </span>
                  )}
                  {report.gapAlerts.length > 0 ? (
                    <span className="badge bad">
                      <IconAlert size={12} />
                      {`${report.gapAlerts.length} uncovered requirement${report.gapAlerts.length === 1 ? "" : "s"}`}
                    </span>
                  ) : (
                    <span className="badge good">
                      <IconCheckCircle size={12} />
                      No open gaps
                    </span>
                  )}
                </span>
              </div>
              <div className="card-body">
                <div className="score-hero">
                  <ScoreDial value={report.scores.overall} label="Overall" />
                  <div>
                    <div style={{ fontSize: 14.5, fontWeight: 600, letterSpacing: "-0.012em" }}>
                      {report.scores.overall >= 75
                        ? "Strong. Tighten the weakest dimension."
                        : report.scores.overall >= 50
                          ? "Solid foundation, uneven execution."
                          : "Significant work will move this fast."}
                    </div>
                    <p className="hint" style={{ marginTop: 3 }}>
                      {report.findings.length} findings
                      {critical > 0 ? `, ${critical} marked fix-first` : ""}. Start at the top of the
                      list.
                    </p>
                  </div>
                </div>

                <div className="score-list">
                  {RUBRIC.map(({ key, label, hint }) => {
                    const value = report.scores[key];
                    const tone =
                      value >= 75 ? "var(--good)" : value >= 50 ? "var(--warn)" : "var(--bad)";
                    return (
                      <div key={key} title={hint}>
                        <div
                          className="score-row"
                          role="img"
                          aria-label={`${label}: ${value} out of 100. ${hint}`}
                        >
                          <span aria-hidden="true">{label}</span>
                          <div className="score-track" aria-hidden="true">
                            <div
                              className="score-fill"
                              style={{ width: `${value}%`, background: tone }}
                            />
                          </div>
                          <span className="score-value" aria-hidden="true">
                            {value}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {report.strengths.length > 0 && (
                  <>
                    <hr className="divider" />
                    <div className="section-label">What already works</div>
                    <ul className="bullets" style={{ margin: 0 }}>
                      {report.strengths.map((strength) => (
                        <li key={strength}>{strength}</li>
                      ))}
                    </ul>
                  </>
                )}

                {report.gapAlerts.length > 0 && (
                  <>
                    <hr className="divider" />
                    <div className="alert bad">
                      <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <IconAlert size={13} />
                        Requirements with no evidence
                      </strong>
                      <ul>
                        {report.gapAlerts.map((gap) => (
                          <li key={gap}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  </>
                )}
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <span className="card-title">What to fix, in order</span>
                <span className="badge neutral">{report.findings.length}</span>
              </div>
              <div className="card-body">
                {report.findings.length === 0 ? (
                  <div className="alert good">
                    <IconCheckCircle size={13} /> Nothing to fix. Your resume passes every check.
                  </div>
                ) : (
                  report.findings.map((finding) => (
                    <div className="finding" key={finding.id}>
                      <div>
                        <span className={`badge ${severityClass(finding.severity)}`}>
                          {SEVERITY_LABEL[finding.severity] ?? finding.severity}
                        </span>
                        <div className="hint" style={{ marginTop: 5 }}>
                          {AREA_LABEL[finding.area] ?? finding.area}
                        </div>
                      </div>
                      <div className="finding-body">
                        <p style={{ fontSize: 13.5 }}>{finding.finding}</p>
                        <p className="muted small">{finding.suggestion}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {report.rewrites.length > 0 && (
            <section className="card">
              <div className="card-head">
                <span className="card-title">
                  <IconShield size={15} />
                  Rewrites you can copy
                </span>
                <span className="badge good">No new facts added</span>
              </div>
              <div className="card-body">
                <p className="hint mb-16" style={{ display: "flex", gap: 6 }}>
                  <IconInfo size={13} style={{ flex: "none", marginTop: 2 }} />
                  These only remove duty-style openers. Nothing factual is changed, so they are safe to
                  paste straight into your resume.
                </p>
                <div className="grid grid-2">
                  {report.rewrites.map((rewrite) => (
                    <div key={rewrite.id} className="panel">
                      <div className="section-label" style={{ marginBottom: 5 }}>
                        Before
                      </div>
                      <p className="small muted" style={{ textDecoration: "line-through", opacity: 0.75 }}>
                        {rewrite.before}
                      </p>
                      <div className="section-label" style={{ margin: "12px 0 5px" }}>
                        After
                      </div>
                      <p className="small">{rewrite.after}</p>
                      <p className="hint" style={{ marginTop: 8 }}>
                        {rewrite.rationale}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          <div className="card row-between row" style={{ padding: "16px 20px", marginTop: 16, gap: 16 }}>
            <div>
              <div className="section-label" style={{ marginBottom: 2 }}>
                Next: step 4 of 4
              </div>
              <div style={{ fontSize: 13.5, color: "var(--ink-2)" }}>
                Paste a job posting and get a resume tailored to it.
              </div>
            </div>
            <Link href="/tailor" className="button primary">
              Tailor to a job
              <IconArrowRight size={15} />
            </Link>
          </div>
        </>
      )}
    </>
  );
}
