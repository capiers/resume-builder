"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/client";
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconCheckCircle,
  IconDownload,
  IconInfo,
  IconLink,
  IconSearch,
  IconShield,
  IconTarget,
} from "@/components/icons";
import { ResumeDocument } from "@/components/resume-document";
import { ResumeEditor } from "@/components/resume-editor";
import { SavePanel } from "@/components/save-panel";
import { draftFromResume, type ResumeEditDraft } from "@/lib/workers/resume-editor";
import { hiddenSections } from "@/lib/workers/render-plan";
import { EmptyState, PageHeader } from "@/components/ui";
import type { CoverageMatrix, JobPostingSpec } from "@/lib/schemas/job";
import type { ProvenanceMapEntry, ResumeStyle, TailoredResume } from "@/lib/schemas/tailored";
import { SECTION_TITLES, STYLE_LABELS } from "@/lib/schemas/tailored";
import { NeedsProfile, useProfileGate } from "@/components/needs-profile";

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
  /** Absent when the result was restored from a saved workspace rather than just built. */
  verification?: { ok: boolean; findings: VerificationFinding[]; checkedLines: number };
  /** True when the model's output was rejected and the deterministic tailor rebuilt it. */
  usedFallback?: boolean;
  markdown: string;
}

type Tab = "preview" | "coverage" | "provenance" | "gaps";

const STATUS_LABEL: Record<string, string> = {
  strong: "Strong match",
  partial: "Partial",
  missing: "No evidence",
};

const LENGTH_LABEL: Record<string, string> = {
  one_page: "One page",
  two_page: "Two pages",
  full_cv: "Full CV",
};

export default function TailorPage() {
  // Read before any early return: a hook must run in the same order on every render.
  const { hasProfile: profileChosen } = useProfileGate();

  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [job, setJob] = useState<JobPostingSpec | null>(null);
  const [coverage, setCoverage] = useState<CoverageMatrix | null>(null);
  const [jobBusy, setJobBusy] = useState(false);
  const [jobError, setJobError] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);

  const [targetLength, setTargetLength] = useState<"one_page" | "two_page" | "full_cv">("one_page");
  const [layout, setLayout] = useState<"chronological" | "skills_highlighted">("chronological");
  const [style, setStyle] = useState<ResumeStyle>("classic");
  const [result, setResult] = useState<TailorResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [draft, setDraft] = useState<ResumeEditDraft | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("preview");
  const [loaded, setLoaded] = useState(false);
  const [hasProfile, setHasProfile] = useState(true);
  const [hasRoles, setHasRoles] = useState(true);
  const previewRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{
        ok: boolean;
        state: {
          job?: JobPostingSpec;
          resume?: TailoredResume;
          provenanceMap?: ProvenanceMapEntry[];
          dropped?: string[];
          profile?: { roles?: unknown[] };
        };
      }>("/api/workspace");
      setHasProfile(Boolean(data.state.profile));
      setHasRoles((data.state.profile?.roles?.length ?? 0) > 0);
      if (data.state.job) setJob(data.state.job);
      if (data.state.resume) {
        // Restored from disk: we know the provenance map exists, but the artifact
        // check ran in a previous session, so it is not re-claimed here.
        setResult({
          ok: true,
          resume: data.state.resume,
          provenanceMap: data.state.provenanceMap ?? [],
          dropped: data.state.dropped ?? [],
          lint: { warnings: [], pageEstimate: 0, lineCount: 0 },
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

  // `?edit=1` opens straight into the editor, which is also how a tester or a bookmark
  // reaches it without clicking through a rebuild. A ref makes it apply once, so saving
  // an edit does not immediately reopen the form.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current || typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("edit") !== "1") return;
    if (!result) return;
    deepLinkApplied.current = true;
    setDraft(draftFromResume(result.resume));
    setEditing(true);
    setTab("preview");
  }, [result]);

  async function analyzeJob() {
    setJobBusy(true);
    setJobError(null);
    try {
      const data = await api<{ ok: boolean; job: JobPostingSpec; coverage?: CoverageMatrix }>(
        "/api/job",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: url.trim() || undefined, text: text.trim() || undefined }),
        },
      );
      setJob(data.job);
      setCoverage(data.coverage ?? null);
      setResult(null);
    } catch (err) {
      const message = (err as Error).message;
      setJobError(message);
      if (/paste/i.test(message)) setPasteMode(true);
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
        body: JSON.stringify({ targetLength, layout, style }),
      });
      setResult(data);
      setCoverage(data.resume.coverage);
      setTab("preview");
      requestAnimationFrame(() => previewRef.current?.scrollIntoView({ block: "start" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const canAnalyze = url.trim().length > 8 || text.trim().length > 80;

  function beginEdit() {
    if (!result) return;
    setDraft(draftFromResume(result.resume));
    setEditing(true);
    setEditError(null);
    setEditNotice(null);
    setTab("preview");
  }

  function cancelEdit() {
    setEditing(false);
    setDraft(null);
    setEditError(null);
  }

  async function saveEdit() {
    if (!draft || !result) return;
    setSavingEdit(true);
    setEditError(null);
    setEditNotice(null);
    try {
      const data = await api<{
        ok: boolean;
        resume: TailoredResume;
        provenanceMap: ProvenanceMapEntry[];
        changed: number;
        removed: number;
        verification: { ok: boolean; findings: VerificationFinding[]; checkedLines: number };
        lint: { warnings: string[]; pageEstimate: number; lineCount: number };
        markdown: string;
      }>("/api/edit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ edit: draft }),
      });
      setResult((prev) =>
        prev
          ? {
              ...prev,
              resume: data.resume,
              provenanceMap: data.provenanceMap,
              verification: data.verification,
              lint: data.lint,
              markdown: data.markdown,
            }
          : prev,
      );
      setEditing(false);
      setDraft(null);
      setEditNotice(
        data.changed === 0
          ? "No changes to save."
          : `Saved ${data.changed} change${data.changed === 1 ? "" : "s"}${data.removed > 0 ? `, removed ${data.removed} line${data.removed === 1 ? "" : "s"}` : ""}. Exports now use the edited version.`,
      );
    } catch (err) {
      setEditError((err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  }
  if (loaded && !hasProfile) {
    return (
      <>
        <PageHeader
          step="Step 4 of 4"
          title="Tailor to a role"
          description="Match a job posting against evidence you actually have, then generate a grounded variant."
        />
        <EmptyState icon={<IconTarget size={18} />} title="You need a profile first">
          Tailoring pulls from your master profile. Import a resume, or type your history in.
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
          step="Step 4 of 4"
          title="Tailor to a role"
          description="Match a job posting against evidence you actually have, then generate a grounded variant."
        />
        <EmptyState icon={<IconTarget size={18} />} title="Your profile has no roles yet">
          A tailored resume is assembled from your roles and achievements, so add at least one first.
        </EmptyState>
        <div className="row mt-16" style={{ gap: 10 }}>
          <Link href="/build" className="button primary">
            Add your work history
          </Link>
        </div>
      </>
    );
  }

  const coverageSummary = coverage ?? result?.resume.coverage ?? null;
  const fitTone = (value: number) =>
    value >= 70 ? "var(--good)" : value >= 45 ? "var(--warn)" : "var(--bad)";

  if (!profileChosen) return <NeedsProfile />;

  return (
    <>
      <PageHeader
        step="Step 4 of 4"
        title="Tailor to a role"
        description="Paste a job posting. We map each requirement to evidence you actually have, then build a variant where every line traces back to your profile."
      />

      <section className="card mb-16">
        <div className="card-head">
          <span className="card-title">
            <IconLink size={15} />
            The job posting
          </span>
          {job && (
            <span className="row" style={{ gap: 6 }}>
              <span className="badge accent">{job.seniority === "unknown" ? "Level not stated" : job.seniority}</span>
              <span className="badge neutral">{job.workModel === "unknown" ? "Location unclear" : job.workModel}</span>
            </span>
          )}
        </div>
        <div className="card-body stack">
          <div>
            <div className="label-row">
              <label className="label" htmlFor="url">
                Job URL
              </label>
              <button
                type="button"
                className="button ghost small"
                onClick={() => setPasteMode((v) => !v)}
              >
                {pasteMode ? "Use a URL instead" : "Paste the description instead"}
              </button>
            </div>
            {!pasteMode ? (
              <>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id="url"
                    type="url"
                    placeholder="https://company.com/careers/job/123"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && canAnalyze) void analyzeJob();
                    }}
                  />
                  <button className="button primary" onClick={analyzeJob} disabled={jobBusy || !canAnalyze}>
                    {jobBusy ? <span className="spin" /> : <IconSearch size={15} />}
                    {jobBusy ? "Reading" : "Analyze"}
                  </button>
                </div>
                <p className="hint" style={{ marginTop: 7 }}>
                  Static career pages fetch cleanly. If the site is gated or JavaScript-heavy, switch to
                  pasting the text.
                </p>
              </>
            ) : (
              <>
                <textarea
                  id="url"
                  rows={7}
                  placeholder={"Paste the full posting here, including the requirements section."}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
                <div className="row row-end" style={{ marginTop: 10 }}>
                  <button className="button primary" onClick={analyzeJob} disabled={jobBusy || !canAnalyze}>
                    {jobBusy ? <span className="spin" /> : <IconSearch size={15} />}
                    {jobBusy ? "Reading" : "Analyze posting"}
                  </button>
                </div>
              </>
            )}
          </div>

          {jobError && (
            <div className="alert bad" role="alert">
              <strong>We could not read that posting.</strong> {jobError}
            </div>
          )}

          {job && (
            <>
              <hr className="divider" />
              <div className="grid grid-3">
                <div className="stat">
                  <span className="stat-value" style={{ fontSize: 17 }}>
                    {job.title}
                  </span>
                  <span className="stat-label">Role</span>
                </div>
                <div className="stat">
                  <span className="stat-value" style={{ fontSize: 17 }}>
                    {job.company || "Not stated"}
                  </span>
                  <span className="stat-label">Company</span>
                </div>
                <div className="stat">
                  <span className="stat-value" style={{ fontSize: 17 }}>
                    {job.mustHaves.length} + {job.niceToHaves.length}
                  </span>
                  <span className="stat-label">Requirements</span>
                </div>
              </div>
              {job.implicitSignals.length > 0 && (
                <div>
                  <div className="section-label">Signals in the posting</div>
                  <div className="row" style={{ gap: 6 }}>
                    {job.implicitSignals.map((signal) => (
                      <span className="chip" key={signal}>
                        {signal}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {job.diagnostics.length > 0 && (
                <div className="alert warn">
                  <ul>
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

      {coverageSummary && (
        <section className="card mb-16">
          <div className="card-head">
            <span className="card-title">How well you match</span>
            <span className="row" style={{ gap: 8 }}>
              <span
                className="badge"
                style={{
                  background: "var(--surface-3)",
                  borderColor: "var(--line)",
                  color: fitTone(coverageSummary.fitScore),
                }}
              >
                Fit {coverageSummary.fitScore}/100
              </span>
              <span className="badge neutral">
                Must-haves {Math.round(coverageSummary.mustHaveCoverage * 100)}%
              </span>
            </span>
          </div>
          <div className="card-body">
            <div className="grid grid-3 mb-16">
              {(["strong", "partial", "missing"] as const).map((status) => {
                const count = coverageSummary.entries.filter((e) => e.status === status).length;
                return (
                  <div className="stat-card" key={status}>
                    <span className="stat-value">{count}</span>
                    <span className="stat-label">{STATUS_LABEL[status]}</span>
                  </div>
                );
              })}
            </div>
            <div className="stack-tight">
              {coverageSummary.entries.map((entry) => (
                <div
                  key={entry.requirementId}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    gap: 12,
                    alignItems: "start",
                    padding: "9px 0",
                    borderTop: "1px solid var(--line)",
                  }}
                >
                  <div>
                    <p className="small" style={{ color: "var(--ink)" }}>
                      {entry.requirement}
                    </p>
                    {entry.status !== "strong" && entry.missingEvidencePrompt && (
                      <p className="hint" style={{ marginTop: 3 }}>
                        {entry.missingEvidencePrompt}
                      </p>
                    )}
                  </div>
                  <span className={`chip ${entry.status}`}>{STATUS_LABEL[entry.status]}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="card" ref={previewRef}>
        <div className="card-head">
          <span className="card-title">
            <IconTarget size={15} />
            Your tailored resume
          </span>
          <div className="row" style={{ gap: 8 }}>
            <select
              aria-label="Resume length"
              value={targetLength}
              onChange={(event) => setTargetLength(event.target.value as typeof targetLength)}
              style={{ width: 128 }}
            >
              {Object.entries(LENGTH_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Resume layout"
              value={layout}
              onChange={(event) => setLayout(event.target.value as typeof layout)}
              style={{ width: 160 }}
            >
              <option value="chronological">Chronological</option>
              <option value="skills_highlighted">Skills first</option>
            </select>
            <select
              aria-label="Resume style"
              value={style}
              onChange={(event) => setStyle(event.target.value as ResumeStyle)}
              style={{ width: 210 }}
            >
              {(Object.keys(STYLE_LABELS) as ResumeStyle[]).map((key) => (
                <option key={key} value={key}>
                  {STYLE_LABELS[key]}
                </option>
              ))}
            </select>
            <button className="button primary" onClick={tailor} disabled={busy || !job}>
              {busy ? <span className="spin" /> : <IconCheck size={15} />}
              {busy ? "Building" : result ? "Rebuild" : "Build resume"}
            </button>
          </div>
        </div>
        <div className="card-body">
          {error && (
            <div className="alert bad mb-16" role="alert">
              {error}
            </div>
          )}

          {loaded && !job && !result && (
            <EmptyState icon={<IconSearch size={18} />} title="Analyze a posting to begin">
              Add a job URL above, or paste the description. Then build a resume that speaks to that role
              using only evidence you have.
            </EmptyState>
          )}

          {job && !result && !busy && (
            <EmptyState icon={<IconTarget size={18} />} title="Ready to build">
              Press <strong>Build resume</strong>. You will see a preview, the requirement coverage, and a
              line-by-line audit of where every claim came from.
            </EmptyState>
          )}

          {busy && !result && (
            <div className="stack">
              <div className="skeleton" style={{ height: 380 }} />
            </div>
          )}

          {result && (
            <>
              <div
                className="tabs"
                role="tablist"
                aria-label="Tailored resume views"
                onKeyDown={(event) => {
                  // Roving focus: arrows and Home/End move between tabs.
                  const order: Tab[] = ["preview", "coverage", "provenance", "gaps"];
                  const index = order.indexOf(tab);
                  const next =
                    event.key === "ArrowRight"
                      ? order[(index + 1) % order.length]
                      : event.key === "ArrowLeft"
                        ? order[(index - 1 + order.length) % order.length]
                        : event.key === "Home"
                          ? order[0]
                          : event.key === "End"
                            ? order[order.length - 1]
                            : undefined;
                  if (!next) return;
                  event.preventDefault();
                  setTab(next);
                  document.getElementById(`tab-${next}`)?.focus();
                }}
              >
                {(
                  [
                    ["preview", "Preview", null],
                    ["coverage", "Coverage", result.resume.coverage.entries.length],
                    ["provenance", "Where it came from", result.provenanceMap.length],
                    ["gaps", "Gaps", result.resume.gaps.length],
                  ] as Array<[Tab, string, number | null]>
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    id={`tab-${key}`}
                    role="tab"
                    type="button"
                    aria-selected={tab === key}
                    aria-controls="tailor-panel"
                    tabIndex={tab === key ? 0 : -1}
                    className={`tab ${tab === key ? "active" : ""}`}
                    onClick={() => setTab(key)}
                  >
                    {label}
                    {count !== null && count > 0 && <span className="tab-count">{count}</span>}
                  </button>
                ))}
              </div>

              <div
                id="tailor-panel"
                role="tabpanel"
                aria-labelledby={`tab-${tab}`}
                tabIndex={0}
                style={{ outlineOffset: 4 }}
              >
              {tab === "preview" && (
                <>
                  <div className="row row-between mb-16" style={{ gap: 10 }}>
                    <div className="row" style={{ gap: 6 }}>
                      {result.verification ? (
                        (() => {
                          const editedCount = result.resume.roles.reduce(
                            (n, r) => n + r.bullets.filter((b) => b.edited).length,
                            0,
                          );
                          // Once the user has rewritten lines, "Verified" would overstate the
                          // check: their wording is their own assertion, not something traced
                          // to a source. Say which is which.
                          if (editedCount > 0) {
                            return (
                              <span
                                className="badge warn"
                                title="Lines you wrote are your own words, not copied from your profile; the rest still trace to their sources."
                              >
                                <IconShield size={12} />
                                {editedCount} line{editedCount === 1 ? "" : "s"} written by you
                              </span>
                            );
                          }
                          return (
                            <span className={`badge ${result.verification.ok ? "good" : "bad"}`}>
                              {result.verification.ok ? <IconShield size={12} /> : <IconAlert size={12} />}
                              {result.verification.ok
                                ? `Verified \u00b7 ${result.verification.checkedLines} lines traced`
                                : "Verification needs attention"}
                            </span>
                          );
                        })()
                      ) : (
                        <span className="badge neutral" title="Verification ran when this resume was built.">
                          <IconShield size={12} />
                          Built from your profile
                        </span>
                      )}
                      <span className="badge neutral">{LENGTH_LABEL[result.resume.targetLength]}</span>
                      <span className="badge neutral">{STYLE_LABELS[result.resume.style].split(" (")[0]}</span>
                      {result.resume.omitted.bullets > 0 && (
                        <span
                          className="badge warn"
                          title="Achievement lines left out to fit the chosen length"
                        >
                          {result.resume.omitted.bullets} of {result.resume.omitted.totalBullets} lines shown
                        </span>
                      )}
                      {result.lint.pageEstimate > 0 && (
                        <span className="badge neutral">
                          ~{result.lint.pageEstimate} page{result.lint.pageEstimate === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                    <div className="row" style={{ gap: 8 }}>
                      <button
                        type="button"
                        className={`button small ${editing ? "" : "secondary"}`}
                        onClick={() => (editing ? cancelEdit() : beginEdit())}
                        disabled={savingEdit}
                      >
                        {editing ? "Cancel editing" : "Edit resume"}
                      </button>
                      <span
                        aria-hidden="true"
                        style={{ width: 1, height: 20, background: "var(--line)" }}
                      />
                      <span className="hint" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <IconDownload size={12} />
                        Download
                      </span>
                      {editing
                        ? (["PDF", "DOCX", "TXT", "MD"] as const).map((label) => (
                            // A link cannot be truly disabled, so while editing these become
                            // genuinely inert text with an explanation, rather than anchors
                            // that look disabled but still navigate.
                            <span
                              key={label}
                              className="button small secondary"
                              aria-disabled="true"
                              title="Save your changes before downloading, so the file matches what you see"
                              style={{ opacity: 0.45, cursor: "not-allowed" }}
                            >
                              {label}
                            </span>
                          ))
                        : (
                            [
                              ["pdf", "PDF"],
                              ["docx", "DOCX"],
                              ["txt", "TXT"],
                              ["md", "MD"],
                            ] as const
                          ).map(([format, label]) => (
                            <a
                              key={format}
                              className={`button small ${format === "pdf" ? "primary" : "secondary"}`}
                              href={`/api/export?format=${format}`}
                            >
                              {label}
                            </a>
                          ))}
                    </div>
                  </div>

                  {editError && (
                    <div className="alert bad mb-16" role="alert">
                      {editError}
                    </div>
                  )}
                  {editNotice && (
                    <div className="alert good mb-16" role="status">
                      {editNotice}
                    </div>
                  )}
                  {/* A hidden section keeps its content but is not printed, so say which ones
                      are not in the document rather than letting them vanish from the export. */}
                  {!editing && result.resume.sectionOrder && hiddenSections(result.resume).length > 0 && (
                    <div className="alert warn mb-16" role="status">
                      <strong>
                        {hiddenSections(result.resume).length} section
                        {hiddenSections(result.resume).length === 1 ? " is" : "s are"} hidden from the document
                      </strong>
                      <p style={{ marginTop: 4 }}>
                        {hiddenSections(result.resume)
                          .map((key) => {
                            // Custom sections are keyed "custom:<id>"; show their real title.
                            if (key.startsWith("custom:")) {
                              const id = key.slice("custom:".length);
                              return (
                                result.resume.customSections.find((section) => section.id === id)?.title ?? "Untitled section"
                              );
                            }
                            return SECTION_TITLES[key as keyof typeof SECTION_TITLES] ?? key;
                          })
                          .join(", ")}{" "}
                        kept, but not printed.{" "}
                        <button
                          className="button ghost small"
                          style={{ padding: "1px 4px" }}
                          onClick={() => {
                            if (!result) return;
                            const draft = draftFromResume(result.resume);
                            draft.sectionOrder = [...draft.sectionOrder, ...hiddenSections(result.resume)];
                            setDraft(draft);
                            setEditing(true);
                            setTab("preview");
                          }}
                        >                          Add them back
                        </button>
                      </p>
                    </div>
                  )}

                  {editing && draft ? (
                    <div className="editor-split">
                      <ResumeEditor
                        draft={draft}
                        onChange={setDraft}
                        onSave={saveEdit}
                        onCancel={cancelEdit}
                        saving={savingEdit}
                        error={editError}
                      />
                      <div className="editor-preview">
                        <div className="row row-between mb-8">
                          <span className="hint">Live preview — exactly what exports print</span>
                        </div>
                        <ResumeDocument
                          resume={result.resume}
                          draft={draft}
                          density={draft.density}
                          fontScale={draft.fontScale}
                          accent={draft.accent}
                        />
                      </div>
                    </div>
                  ) : (
                    <ResumeDocument resume={result.resume} />
                  )}

                  {/* Saving to disk belongs next to the document it saves, not only in Settings. */}
                  {!editing && (
                    <div style={{ marginTop: 16 }}>
                      <SavePanel variant="compact" />
                    </div>
                  )}

                  {result.verification && result.verification.findings.length > 0 && (
                    <div className="alert bad mt-16">
                      <strong>Needs attention</strong>
                      <ul>
                        {result.verification.findings.map((f) => (
                          <li key={f.finding}>
                            [{f.severity}] {f.finding}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {result.usedFallback && (
                    <div className="alert warn mt-16">
                      <strong>The model&apos;s rewrite was rejected by the grounding check.</strong>
                      <p style={{ marginTop: 4 }}>
                        Every line it produced introduced something that could not be traced to your
                        profile, so this version was rebuilt from your own wording instead. Nothing was
                        invented to fill the gap.
                      </p>
                    </div>
                  )}

                  {result.lint.warnings.length > 0 && (
                    <div className="alert warn mt-16">
                      <strong>Layout notes</strong>
                      <ul>
                        {result.lint.warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {result.resume.notes.length > 0 && (
                    <div className="alert info mt-16">
                      <strong>What changed</strong>
                      <ul>
                        {result.resume.notes.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {result.resume.gaps.length > 0 && (
                    <div className="alert warn mt-16">
                      <strong>
                        {`${result.resume.gaps.length} requirement${result.resume.gaps.length === 1 ? "" : "s"} left out`}
                      </strong>
                      <p style={{ marginTop: 4 }}>
                        We did not pad these with claims you cannot support.{" "}
                        <button
                          className="button ghost small"
                          onClick={() => setTab("gaps")}
                          style={{ padding: "1px 4px" }}
                        >
                          See the gaps
                        </button>
                      </p>
                    </div>
                  )}
                </>
              )}

              {tab === "coverage" && (
                <div>
                  <p className="hint mb-16" style={{ display: "flex", gap: 6 }}>
                    <IconInfo size={13} style={{ flex: "none", marginTop: 2 }} />
                    Every requirement in the posting, and whether your profile contains evidence for it.
                  </p>
                  {result.resume.coverage.entries.map((entry) => (
                    <div className="finding" key={entry.requirementId}>
                      <div>
                        <span className={`chip ${entry.status}`}>{STATUS_LABEL[entry.status]}</span>
                      </div>
                      <div>
                        <p className="small" style={{ color: "var(--ink)" }}>
                          {entry.requirement}
                        </p>
                        {entry.missingEvidencePrompt && (
                          <p className="hint" style={{ marginTop: 3 }}>
                            {entry.missingEvidencePrompt}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === "provenance" && (
                <div>
                  <p className="hint mb-16" style={{ display: "flex", gap: 6 }}>
                    <IconInfo size={13} style={{ flex: "none", marginTop: 2 }} />
                    Each generated line, the exact words it came from, and the requirements it addresses.
                  </p>
                  {result.provenanceMap.map((entry) => (
                    <div className="finding" key={entry.lineId} style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
                      <div>
                        <p className="small" style={{ color: "var(--ink)" }}>
                          {entry.text}
                        </p>
                        {entry.requirementIds.length > 0 && (
                          <div className="row" style={{ gap: 4, marginTop: 5 }}>
                            {entry.requirementIds.map((id) => (
                              <span className="chip" key={id}>
                                {id}
                              </span>
                            ))}
                          </div>
                        )}
                        <details className="prov">
                          <summary>
                            {entry.provenance.length} source quote
                            {entry.provenance.length === 1 ? "" : "s"}
                          </summary>
                          {entry.provenance.map((p) => (
                            <p className="prov-quote" key={p.id}>
                              &ldquo;{p.quote}&rdquo; <span className="muted">&mdash; {p.sourceType}</span>
                            </p>
                          ))}
                        </details>
                      </div>
                    </div>
                  ))}
                  {result.dropped.length > 0 && (
                    <div className="alert bad mt-16">
                      <strong>Removed by the grounding check</strong>
                      <p style={{ marginTop: 4 }}>
                        These lines carried claims we could not trace to your profile:
                      </p>
                      <ul>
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
                      <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <IconCheckCircle size={13} />
                        Every requirement has supporting evidence.
                      </strong>
                    </div>
                  ) : (
                    <>
                      <p className="hint mb-16">
                        These requirements have no supporting evidence in your profile, so they are
                        reported here rather than invented in the resume.
                      </p>
                      {result.resume.gaps.map((gap) => (
                        <div className="finding" key={gap.requirementId}>
                          <div>
                            <span className="badge warn">Gap</span>
                          </div>
                          <div>
                            <p className="small" style={{ color: "var(--ink)" }}>
                              {gap.requirement}
                            </p>
                            <p className="hint" style={{ marginTop: 3 }}>
                              {gap.prompt}
                            </p>
                            <Link
                              href="/profile"
                              className="small"
                              style={{ display: "inline-block", marginTop: 6 }}
                            >
                              Add evidence in the interview
                            </Link>
                          </div>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
              </div>
            </>
          )}
        </div>
      </section>
    </>
  );
}
