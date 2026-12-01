"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api } from "@/components/client";
import {
  IconAlert,
  IconArrowRight,
  IconCheckCircle,
  IconClose,
  IconFile,
  IconInfo,
  IconPencil,
  IconUpload,
} from "@/components/icons";
import { EmptyState, StepRail, type StepInfo } from "@/components/ui";
import type { CandidateProfile, OpenQuestion } from "@/lib/schemas/profile";
import { NeedsProfile, useProfileGate } from "@/components/needs-profile";

interface IngestResponse {
  ok: boolean;
  profile: CandidateProfile;
  questions: OpenQuestion[];
  parsed: {
    sourceLabel: string;
    diagnostics: string[];
    sections: Array<{ kind: string; label: string }>;
    unparsedLines: string[];
    roleCount: number;
  };
}

const ACCEPTED = ".pdf,.docx,.txt,.md";

const START_STEPS: StepInfo[] = [
  { title: "Import your resume", description: "Upload a file or paste the text.", state: "now" },
  { title: "Answer a few questions", description: "Add the metrics your resume left out.", state: "todo" },
  { title: "Critique the draft", description: "See exactly what a recruiter sees.", state: "todo" },
  { title: "Tailor to a role", description: "One grounded resume per application.", state: "todo" },
];

export default function ImportPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IngestResponse | null>(null);

  function acceptFile(next: File | null) {
    setFile(next);
    setResult(null);
    if (next) setText("");
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      let response: IngestResponse;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        response = await api<IngestResponse>("/api/ingest", { method: "POST", body: form });
      } else {
        response = await api<IngestResponse>("/api/ingest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text }),
        });
      }
      setResult(response);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ready = Boolean(file) || text.trim().length >= 40;

  // A new person has to choose or create a profile before this screen can do anything.
  // Without this the page would try to read a workspace that does not exist yet.
  const { hasProfile: profileChosen } = useProfileGate();
  if (!profileChosen) return <NeedsProfile />;

  return (
    <>
      <section className="hero">
        <div className="hero-grid">
          <div>
            <div className="eyebrow">
              <span className="eyebrow-dot" />
              Start here
            </div>
            <h1>Turn your resume into a profile you can trust.</h1>
            <p className="lede">
              Import your current resume and get three things back: a structured career profile, a
              recruiter-eye critique, and a resume tailored to any job posting &mdash; with every claim
              traced to something you actually wrote. About two minutes.
            </p>
            <div className="hero-actions">
              <button
                className="button primary large"
                onClick={() => inputRef.current?.click()}
                disabled={busy}
              >
                <IconUpload size={16} />
                Import your resume
              </button>
              <Link className="button secondary large" href="/build">
                <IconPencil size={16} />
                No resume? Build one
              </Link>
            </div>
            <p className="hero-note" style={{ marginTop: 14 }}>
              <IconInfo size={13} />
              PDF, DOCX, TXT, or Markdown. Starting from nothing works too &mdash; or paste text below.
            </p>
          </div>

          <div className="panel" style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
            <div className="section-label">What happens next</div>
            <StepRail steps={START_STEPS} />
          </div>
        </div>
      </section>

      <div
        className="row row-between mb-16"
        style={{ alignItems: "baseline", gap: 12 }}
      >
        <div>
          <div className="eyebrow" style={{ marginBottom: 4 }}>
            <span className="eyebrow-dot" />
            Step 1 of 4 &middot; Import
          </div>
          <p className="hint" style={{ maxWidth: "62ch" }}>
            Any layout is fine: PDF, Word, Markdown or pasted text, in English, German, French or
            Spanish. We split the document into roles and lines and keep a verbatim quote for every
            claim. Nothing is summarised or invented at this stage.
          </p>
        </div>
      </div>

      <div className="split">
        <section className="card" aria-labelledby="document-heading">
          <div className="card-head">
            <span className="card-title" id="document-heading">
              <IconFile size={15} />
              Your document
            </span>
            {file && (
              <span className="file-pill">
                {file.name}
                <button
                  type="button"
                  onClick={() => acceptFile(null)}
                  aria-label={`Remove ${file.name}`}
                >
                  <IconClose size={12} />
                </button>
              </span>
            )}
          </div>
          <div className="card-body stack">
            {/* A real <label> wrapping a visually hidden file input: one interactive
                control, no nested buttons, keyboard and screen-reader friendly. */}
            <label
              className={`dropzone ${dragging ? "is-dragging" : ""} ${file ? "has-file" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                acceptFile(event.dataTransfer.files?.[0] ?? null);
              }}
            >
              <input
                ref={inputRef}
                className="visually-hidden"
                type="file"
                accept={ACCEPTED}
                onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
              />
              <span className="dropzone-icon" aria-hidden="true">
                {file ? <IconCheckCircle size={19} /> : <IconUpload size={19} />}
              </span>
              <span className="dropzone-title">
                {file ? "File ready to import" : "Drop your resume here, or browse"}
              </span>
              <span className="dropzone-hint">
                {file ? "Press Import below when you are ready." : "PDF, DOCX, TXT, MD \u00b7 up to 12 MB"}
              </span>
            </label>

            <div className="or-divider">or paste it</div>

            <div>
              <div className="label-row">
                <label className="label" htmlFor="text">
                  Resume text
                </label>
                <span className="hint">{text.trim() ? `${text.trim().split(/\s+/).length} words` : ""}</span>
              </div>
              <textarea
                id="text"
                rows={9}
                placeholder={
                  "Jordan Ellis\nStaff Software Engineer\njordan@example.com\n\nEXPERIENCE\nStaff Software Engineer - Northwind Payments\nMar 2021 - Present\n- Led migration of the ledger service..."
                }
                value={text}
                disabled={Boolean(file)}
                onChange={(event) => {
                  setText(event.target.value);
                  setResult(null);
                }}
              />
              <p className="hint" style={{ marginTop: 6 }}>
                Paste the whole document, including section headings. Headings like EXPERIENCE and
                EDUCATION are what let us split roles correctly.
              </p>
            </div>

            {error && (
              <div className="alert bad" role="alert">
                <strong>We could not read that.</strong> {error}
              </div>
            )}

            <div className="row row-end">
              <button className="button primary" onClick={submit} disabled={busy || !ready}>
                {busy ? <span className="spin" /> : <IconArrowRight size={15} />}
                {busy ? "Reading your resume" : "Import resume"}
              </button>
            </div>

            <p className="hint" style={{ marginTop: 2 }}>
              In a hurry? After importing you can go straight to the{" "}
              <Link href="/critique">critique</Link> or <Link href="/tailor">a target job</Link>, and
              fill in profile details later.
            </p>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <span className="card-title">What we found</span>
            {result && (
              <span className="badge good">
                <IconCheckCircle size={12} />
                {result.parsed.roleCount} role{result.parsed.roleCount === 1 ? "" : "s"} detected
              </span>
            )}
          </div>
          <div className="card-body stack">
            {!result && (
              <EmptyState icon={<IconFile size={18} />} title="Waiting for your resume">
                Add a file or paste your text on the left. Results appear here, and you will be able to
                jump straight into the interview.
              </EmptyState>
            )}

            {result && (
              <>
                <dl className="kv">
                  <dt>Name</dt>
                  <dd>{result.profile.identity.name || <span className="muted">Not detected</span>}</dd>
                  <dt>Headline</dt>
                  <dd>{result.profile.identity.headline || <span className="muted">Not detected</span>}</dd>
                  <dt>Contact</dt>
                  <dd>
                    {[result.profile.identity.email, result.profile.identity.phone]
                      .filter(Boolean)
                      .join(" \u00b7 ") || <span className="muted">Missing</span>}
                  </dd>
                  <dt>Roles</dt>
                  <dd>{result.profile.roles.length}</dd>
                  <dt>Skills</dt>
                  <dd>{result.profile.skills.length}</dd>
                  <dt>Evidence</dt>
                  <dd>{result.profile.provenance.length} quoted lines</dd>
                </dl>

                <div>
                  <div className="section-label">Sections recognised</div>
                  <div className="row" style={{ gap: 6 }}>
                    {result.parsed.sections.length ? (
                      result.parsed.sections.map((section) => (
                        <span className="chip" key={section.label}>
                          {section.label}
                        </span>
                      ))
                    ) : (
                      <span className="muted small">
                        No headings found. Add EXPERIENCE and EDUCATION headings for a cleaner split.
                      </span>
                    )}
                  </div>
                </div>

                {result.parsed.diagnostics.length > 0 && (
                  <div className="alert warn">
                    <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <IconAlert size={13} />
                      Worth a quick check
                    </strong>
                    <ul>
                      {result.parsed.diagnostics.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.questions.length > 0 && (
                  <div className="alert info">
                    <strong>{result.questions.length} quick questions ready.</strong> They target the
                    strongest gaps in your resume, starting with missing numbers.
                  </div>
                )}

                {result.parsed.unparsedLines.length > 0 && (
                  <details>
                    <summary className="small muted" style={{ cursor: "pointer" }}>
                      {result.parsed.unparsedLines.length} line(s) outside recognised sections
                    </summary>
                    <pre className="dump" style={{ marginTop: 8 }}>
                      {result.parsed.unparsedLines.join("\n")}
                    </pre>
                  </details>
                )}
              </>
            )}
          </div>
        </section>
      </div>

      {result && (
        <div
          className="card row-between row"
          style={{ padding: "18px 20px", marginTop: 16, gap: 18, borderColor: "#c5e8d8" }}
        >
          <div>
            <div className="section-label" style={{ marginBottom: 2 }}>
              Next: step 2 of 4
            </div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>Enrich your profile</div>
            <div className="hint">
              Answer {result.questions.length || "a few"} short questions to turn vague lines into
              quantified achievements.
            </div>
          </div>
          <button className="button primary" onClick={() => router.push("/profile")}>
            Go to the interview
            <IconArrowRight size={15} />
          </button>
        </div>
      )}
    </>
  );
}
