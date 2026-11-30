"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, scoreTone } from "@/components/client";
import type { CritiqueReport } from "@/lib/schemas/critique";

const LABELS: Array<[keyof CritiqueReport["scores"], string]> = [
  ["clarity", "Clarity"],
  ["impactDensity", "Impact density"],
  ["specificity", "Specificity"],
  ["levelCalibration", "Level fit"],
  ["atsReadiness", "ATS readiness"],
  ["grounding", "Grounding"],
  ["overall", "Overall"],
];

export default function CritiquePage() {
  const [report, setReport] = useState<CritiqueReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ ok: boolean; state: { critique?: CritiqueReport } }>("/api/workspace");
      setReport(data.state.critique ?? null);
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
    try {
      const data = await api<{ ok: boolean; critique: CritiqueReport }>("/api/critique", { method: "POST" });
      setReport(data.critique);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">Step 03 - Critique</div>
          <h1>Executive resume critique</h1>
          <p className="lede">
            Scored against recruiter scan, impact evidence, level calibration, ATS mechanics, and grounding. Rewrites
            only reuse claims already in your profile.
          </p>
        </div>
        <button className="button" onClick={run} disabled={busy}>
          {busy && <span className="spin" />}
          {report ? "Re-run critique" : "Run critique"}
        </button>
      </header>

      {error && <div className="alert bad" style={{ marginBottom: 16 }}>{error}</div>}
      {loaded && !report && !error && (
        <div className="empty">
          No critique yet. <Link href="/import">Import a resume</Link>, then run the critique.
        </div>
      )}

      {report && (
        <div className="grid grid-2">
          <section className="card">
            <div className="card-head">
              <span className="card-title">Rubric</span>
              <span className="badge accent">Overall {report.scores.overall}</span>
            </div>
            <div className="card-body">
              <div className="score-list">
                {LABELS.map(([key, label]) => {
                  const value = report.scores[key];
                  return (
                    <div className="score-row" key={key}>
                      <span>{label}</span>
                      <div className="score-track">
                        <div className="score-fill" style={{ width: `${value}%`, background: scoreTone(value) }} />
                      </div>
                      <span className="score-value">{value}</span>
                    </div>
                  );
                })}
              </div>
              {report.gapAlerts.length > 0 && (
                <>
                  <div className="divider" />
                  <div className="alert bad">
                    <strong>{report.gapAlerts.length} uncovered requirement(s)</strong>
                    <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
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
              <span className="card-title">Prioritized findings</span>
              <span className="badge neutral">{report.findings.length}</span>
            </div>
            <div className="card-body">
              {report.findings.map((finding) => (
                <div className="finding" key={finding.id}>
                  <div>
                    <span
                      className={`badge ${finding.severity === "critical" ? "bad" : finding.severity === "high" ? "warn" : "neutral"}`}
                    >
                      {finding.severity}
                    </span>
                    <div className="hint" style={{ marginTop: 5 }}>
                      {finding.area.replaceAll("_", " ")}
                    </div>
                  </div>
                  <div className="finding-body">
                    <p>{finding.finding}</p>
                    <p className="muted small">{finding.suggestion}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {report.rewrites.length > 0 && (
            <section className="card" style={{ gridColumn: "1 / -1" }}>
              <div className="card-head">
                <span className="card-title">Grounded rewrite suggestions</span>
                <span className="badge good">No new facts</span>
              </div>
              <div className="card-body stack">
                {report.rewrites.map((rewrite) => (
                  <div key={rewrite.id} className="question">
                    <div className="section-label" style={{ marginBottom: 6 }}>Before</div>
                    <p className="small muted">{rewrite.before}</p>
                    <div className="section-label" style={{ margin: "10px 0 6px" }}>After</div>
                    <p className="small">{rewrite.after}</p>
                    <p className="hint" style={{ marginTop: 8 }}>{rewrite.rationale}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
