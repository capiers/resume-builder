"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/client";
import { IconAlert, IconCheckCircle, IconGauge, IconInfo, IconRefresh, IconShield } from "@/components/icons";
import { PageHeader } from "@/components/ui";
import { ContactVault } from "@/components/contact-vault";
import { SavePanel } from "@/components/save-panel";

interface ModelChoice {
  provider: string;
  model: string;
}

interface SettingsResponse {
  ok: boolean;
  keysPath: string;
  providers: string[];
  openrouter: string;
  defaultProvider: string;
  defaultModel: string;
  modelMap: Array<{ stage: string; provider: string; model: string }>;
  models: Record<"questioner" | "jobAnalyzer" | "critic" | "tailor", ModelChoice>;
  recentRuns: Array<{
    runId: string;
    createdAt: string;
    ai: { calls: number; totalTokens: number; estimatedCostUsd: number | null; latencyMs: number };
  }>;
  costExample: { note: string; usd: number | null };
}

const STAGE_LABEL: Record<string, string> = {
  profile_structurer: "Reading your resume",
  interview_questioner: "Writing interview questions",
  job_url_analyzer: "Analyzing job postings",
  resume_critic: "Critiquing your resume",
  resume_tailor: "Tailoring your resume",
};

function money(value: number | null): string {
  if (value === null) return "not estimated";
  if (value < 0.01) return `$${value.toFixed(5)}`;
  return `$${value.toFixed(4)}`;
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<SettingsResponse>("/api/settings"));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasOpenRouter = data?.providers.includes("openrouter") ?? false;

  return (
    <>
      <PageHeader
        step="Settings"
        title="AI and model routing"
        description="This app uses a reasoning model for interview questions, job analysis, critique, and tailoring. Deterministic code still does the file handling, provenance tracking, and the grounding check that blocks invented facts."
        actions={
          <button className="button secondary" onClick={load} disabled={loading}>
            <IconRefresh size={15} />
            {loading ? "Checking" : "Refresh"}
          </button>
        }
      />

      {error && (
        <div className="alert bad mb-16" role="alert">
          {error}
        </div>
      )}

      {/* Contact details are independent of AI settings, so they stay visible even when a
          provider key is missing — which is exactly when a user comes looking. */}
      <div className="stack mb-16">
        <ContactVault />
      </div>

      {/* Where finished resumes go. Set once here, used by every save afterwards. */}
      <div className="stack mb-16">
        <SavePanel />
      </div>

      {data && (
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <span className="card-title">
                <IconGauge size={15} />
                Provider and key
              </span>
              {hasOpenRouter ? (
                <span className="badge good">
                  <IconCheckCircle size={12} />
                  Ready
                </span>
              ) : (
                <span className="badge bad">
                  <IconAlert size={12} />
                  No key
                </span>
              )}
            </div>
            <div className="card-body stack">
              <dl className="kv">
                <dt>Key file</dt>
                <dd className="mono small" style={{ wordBreak: "break-all" }}>
                  {data.keysPath}
                </dd>
                <dt>OpenRouter</dt>
                <dd>{data.openrouter}</dd>
                <dt>Providers found</dt>
                <dd>{data.providers.length ? data.providers.join(", ") : "none"}</dd>
                <dt>Default model</dt>
                <dd className="mono small">{data.defaultModel}</dd>
              </dl>

              <div className="alert info">
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <IconInfo size={13} />
                  Keys are read from that file at call time
                </strong>
                <p style={{ marginTop: 4 }}>
                  Updating a key there takes effect on the next request &mdash; no restart, and nothing is
                  copied into this app. Only the first few and last few characters are ever displayed.
                </p>
              </div>

              {!hasOpenRouter && (
                <div className="alert warn">
                  <strong>No OpenRouter key found.</strong> Add an entry such as{" "}
                  <span className="mono">&quot;openrouter&quot;: &quot;sk-or-…&quot;</span> to the file above.
                  Until then, AI features will report the missing key rather than returning keyword-based
                  guesses.
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="card-title">Which model each step uses</span>
            </div>
            <div className="card-body">
              <div className="stack-tight">
                {data.modelMap.map((entry) => (
                  <div
                    key={entry.stage}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "minmax(0, 1fr) auto",
                      gap: 12,
                      alignItems: "baseline",
                      padding: "8px 0",
                      borderTop: "1px solid var(--line)",
                    }}
                  >
                    <span className="small">{STAGE_LABEL[entry.stage] ?? entry.stage}</span>
                    <span className="mono small muted">{entry.model}</span>
                  </div>
                ))}
              </div>
              <p className="hint" style={{ marginTop: 12 }}>
                Override any stage without changing code, for example{" "}
                <span className="mono">RESUME_AI_MODEL_RESUME_TAILOR=anthropic/claude-sonnet-4.5</span>, or set{" "}
                <span className="mono">RESUME_AI_MODEL</span> for every stage at once.
              </p>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="card-title">Recent usage</span>
              <span className="badge neutral">{data.recentRuns.length} run(s)</span>
            </div>
            <div className="card-body">
              {data.recentRuns.length === 0 ? (
                <p className="hint">
                  No AI runs recorded yet. Run a critique or tailor a resume, and token usage and cost will
                  appear here.
                </p>
              ) : (
                <div className="stack-tight">
                  {data.recentRuns
                    .slice()
                    .reverse()
                    .map((run) => (
                      <div key={run.runId} className="row row-between panel" style={{ gap: 12 }}>
                        <span className="small muted">{new Date(run.createdAt).toLocaleString()}</span>
                        <span className="small">
                          {run.ai.calls} call{run.ai.calls === 1 ? "" : "s"} &middot;{" "}
                          {run.ai.totalTokens.toLocaleString()} tokens &middot;{" "}
                          {(run.ai.latencyMs / 1000).toFixed(1)}s &middot; {money(run.ai.estimatedCostUsd)}
                        </span>
                      </div>
                    ))}
                </div>
              )}
              <p className="hint" style={{ marginTop: 12 }}>
                {data.costExample.note} Estimated at {money(data.costExample.usd)}.
              </p>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <span className="card-title">
                <IconShield size={15} />
                What the model is never allowed to do
              </span>
            </div>
            <div className="card-body">
              <ul className="bullets" style={{ margin: 0 }}>
                <li>
                  Every generated line must trace to a quote from your resume or an answer you gave. Anything
                  else is discarded and listed for you.
                </li>
                <li>
                  Numbers are checked with their units, so the model cannot turn 840ms into 840 days or 6
                  engineers into 6 million customers.
                </li>
                <li>
                  A tool, credential, or employer that is not in your profile is rejected even if the job ad
                  mentions it.
                </li>
                <li>
                  If the model is unreachable or its output fails these checks, the app reports the failure
                  instead of quietly producing keyword-matched filler.
                </li>
              </ul>
              <p className="hint" style={{ marginTop: 12 }}>
                <Link href="/import">Back to your workspace</Link>
              </p>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
