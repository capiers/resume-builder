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
  IconPlus,
  IconUpload,
} from "@/components/icons";
import { EmptyState, StepRail, type StepInfo } from "@/components/ui";
import type { CandidateProfile, OpenQuestion } from "@/lib/schemas/profile";
import { setCurrentProfileId, useProfile } from "@/components/profile-context";

interface IngestPreview {
  sourceLabel: string;
  diagnostics: string[];
  sections: Array<{ kind: string; label: string }>;
  unparsedLines: string[];
  roleCount: number;
  suggestedName: string;
  /** Identity as detected, shown in the preview before any profile exists. */
  identity?: { name: string; headline: string; email: string; phone: string };
  counts: { roles: number; bullets: number; skills: number; education: number };
}

interface IngestResponse {
  ok: boolean;
  /** True when the resume was read but nothing was saved, because there is no profile yet. */
  needsProfile?: boolean;
  /**
   * True when the resume names a different person to the profile it was imported into. Nothing
   * is written until the user says which person it belongs to.
   */
  needsIdentityChoice?: boolean;
  existingProfile?: { id: string; name: string };
  detectedName?: string;
  profile?: CandidateProfile;
  questions?: OpenQuestion[];
  preview?: IngestPreview;
  parsed?: IngestPreview;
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
  // Set when a resume was read but no profile exists yet: the app then offers to create one.
  const [pendingImport, setPendingImport] = useState<IngestResponse | null>(null);
  // Set when the resume names someone other than the profile it was imported into.
  const [identityChoice, setIdentityChoice] = useState<IngestResponse | null>(null);
  const [profileName, setProfileName] = useState("");
  const [creating, setCreating] = useState(false);

  function acceptFile(next: File | null) {
    setFile(next);
    setResult(null);
    if (next) setText("");
  }

  /** Post the current file or text to the ingest route, with the person question already answered. */
  async function sendImport(intent?: "new" | "existing"): Promise<IngestResponse> {
    const headers = intent ? { "x-import-intent": intent } : undefined;
    if (file) {
      const form = new FormData();
      form.append("file", file);
      return api<IngestResponse>("/api/ingest", { method: "POST", headers, body: form });
    }
    return api<IngestResponse>("/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ text }),
    });
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setResult(null);
    setIdentityChoice(null);
    try {
      const response = await sendImport();
      setResult(response);
      // Read-only preview: the user is offered a profile instead of one being made silently.
      if (response.needsProfile) {
        setPendingImport(response);
        // Prefill the name from the resume, so creating the profile is one click. It stays
        // editable because the detected name can be wrong.
        setProfileName((current) => current || response.preview?.suggestedName || "");
      }
      // The resume belongs to someone else: ask before writing into either profile.
      if (response.needsIdentityChoice) {
        setIdentityChoice(response);
        setProfileName(response.detectedName || "");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /**
   * The resume names a different person to the open profile. "New profile" keeps both people's
   * histories intact; "same person" is for a profile that was named by job title, or where the
   * resume uses a preferred or married name.
   */
  async function answerIdentity(choice: "new" | "existing") {
    setCreating(true);
    setError(null);
    try {
      if (choice === "new") {
        // The detected name is the new profile's name: it is the person the resume describes.
        const name = profileName.trim() || identityChoice?.detectedName || "Imported profile";
        const created = await api<{ ok: boolean; profile: { id: string; name: string } }>("/api/profiles", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        // Switching also writes the id to storage, and `workspaceHeader()` reads it from there,
        // so the re-sent import lands in the new profile.
        setProfile(created.profile.id);
        setCurrentProfileId(created.profile.id);
      }

      const response = await sendImport(choice);
      setResult(response);
      setIdentityChoice(null);
      setPendingImport(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  /**
   * Turn a previewed import into a profile the user names.
   *
   * The file is re-sent after the profile exists because the parse is deterministic, so the
   * result is identical to what the preview promised — and it keeps the ingest route with one
   * code path for "save into a profile".
   */
  async function createFromImport() {
    if (!pendingImport) return;
    const name = profileName.trim();
    if (!name) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api<{ ok: boolean; profile: { id: string; name: string } }>("/api/profiles", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setProfile(created.profile.id);
      setCurrentProfileId(created.profile.id);

      const response = await sendImport();
      setResult(response);
      setPendingImport(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const ready = Boolean(file) || text.trim().length >= 40;

  /**
   * One shape for both outcomes: a resume saved into a profile, and a resume read before any
   * profile exists. The results panel then has a single thing to render, and the only
   * difference is whether it can show the "create a profile" offer.
   */
  const view = result
    ? {
        name: result.profile?.identity.name ?? result.preview?.identity?.name ?? "",
        headline: result.profile?.identity.headline ?? result.preview?.identity?.headline ?? "",
        email: result.profile?.identity.email ?? result.preview?.identity?.email ?? "",
        phone: result.profile?.identity.phone ?? result.preview?.identity?.phone ?? "",
        roles: result.profile?.roles.length ?? result.preview?.counts.roles ?? 0,
        skills: result.profile?.skills.length ?? result.preview?.counts.skills ?? 0,
        evidence: result.profile?.provenance.length ?? 0,
        sections: result.preview?.sections ?? result.parsed?.sections ?? [],
        unparsedLines: result.preview?.unparsedLines ?? result.parsed?.unparsedLines ?? [],
        diagnostics: result.preview?.diagnostics ?? result.parsed?.diagnostics ?? [],
        roleCount: result.preview?.roleCount ?? result.parsed?.roleCount ?? 0,
        saved: Boolean(result.profile),
      }
    : null;

  // Importing is the one thing a new person must be able to do without first choosing a
  // profile: the resume itself is what creates one. The workspace is therefore optional here,
  // unlike every other screen.
  const { setProfile } = useProfile();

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
            {view && (
              <span className="badge good">
                <IconCheckCircle size={12} />
                {view.roleCount} role{view.roleCount === 1 ? "" : "s"} detected
              </span>
            )}
          </div>
          <div className="card-body stack">
            {!view && (
              <EmptyState icon={<IconFile size={18} />} title="Waiting for your resume">
                Add a file or paste your text on the left. Results appear here, and you will be able to
                jump straight into the interview.
              </EmptyState>
            )}

            {view && (
              <>
                {/* The resume names someone else. Nothing was written: this is the moment the
                    app asks which person the file belongs to, instead of merging two histories. */}
                {identityChoice && (
                  <div className="alert warn" role="status">
                    <strong>
                      This resume is for {identityChoice.detectedName}, not{" "}
                      {identityChoice.existingProfile?.name}.
                    </strong>
                    <p style={{ marginTop: 4 }}>
                      Nothing has been saved yet. Put it under a profile for{" "}
                      {identityChoice.detectedName}, or keep it in the profile that is open.
                    </p>
                    <div className="row mt-16" style={{ gap: 8, flexWrap: "wrap" }}>
                      <input
                        type="text"
                        aria-label="Name for the new profile"
                        value={profileName}
                        placeholder="Profile name"
                        onChange={(event) => setProfileName(event.target.value)}
                        style={{ maxWidth: 280 }}
                      />
                      <button
                        className="button primary"
                        onClick={() => void answerIdentity("new")}
                        disabled={!profileName.trim() || creating}
                      >
                        {creating ? <span className="spin" /> : <IconPlus size={15} />}
                        Create a profile for {profileName.trim() || "this person"}
                      </button>
                      <button
                        className="button ghost"
                        onClick={() => void answerIdentity("existing")}
                        disabled={creating}
                      >
                        Same person — add to {identityChoice.existingProfile?.name}
                      </button>
                    </div>
                  </div>
                )}

                {/* No profile yet: reading worked, so offer to keep it rather than making one
                    silently. This is the moment the app asks. */}
                {!view.saved && pendingImport && !identityChoice && (
                  <div className="alert good" role="status">
                    <strong>
                      That imported cleanly — {view.roleCount} role{view.roleCount === 1 ? "" : "s"} found.
                    </strong>
                    <p style={{ marginTop: 4 }}>
                      Save it into a new profile to keep it, or look at the result without saving. A profile
                      holds this resume and every one you tailor from it.
                    </p>
                    <div className="row mt-16" style={{ gap: 8, flexWrap: "wrap" }}>
                      <input
                        type="text"
                        aria-label="Name for the new profile"
                        value={profileName}
                        placeholder="Profile name"
                        onChange={(event) => setProfileName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void createFromImport();
                        }}
                        style={{ maxWidth: 280 }}
                      />
                      <button
                        className="button primary"
                        onClick={() => void createFromImport()}
                        disabled={!profileName.trim() || creating}
                      >
                        {creating ? <span className="spin" /> : <IconPlus size={15} />}
                        Create profile from this resume
                      </button>
                      <button className="button ghost" onClick={() => setPendingImport(null)} disabled={creating}>
                        Not now
                      </button>
                    </div>
                  </div>
                )}

                <dl className="kv">
                  <dt>Name</dt>
                  <dd>{view.name || <span className="muted">Not detected</span>}</dd>
                  <dt>Headline</dt>
                  <dd>{view.headline || <span className="muted">Not detected</span>}</dd>
                  <dt>Contact</dt>
                  <dd>
                    {[view.email, view.phone]
                      .filter(Boolean)
                      .join(" \u00b7 ") || <span className="muted">Missing</span>}
                  </dd>
                  <dt>Roles</dt>
                  <dd>{view.roles}</dd>
                  <dt>Skills</dt>
                  <dd>{view.skills}</dd>
                  <dt>Evidence</dt>
                  <dd>{view.evidence} quoted lines</dd>
                </dl>

                <div>
                  <div className="section-label">Sections recognised</div>
                  <div className="row" style={{ gap: 6 }}>
                    {view.sections.length ? (
                      view.sections.map((section) => (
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

                {view.diagnostics.length > 0 && (
                  <div className="alert warn">
                    <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <IconAlert size={13} />
                      Worth a quick check
                    </strong>
                    <ul>
                      {view.diagnostics.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {(result?.questions?.length ?? 0) > 0 && (
                  <div className="alert info">
                    <strong>{result?.questions?.length} quick questions ready.</strong> They target the
                    strongest gaps in your resume, starting with missing numbers.
                  </div>
                )}

                {view.unparsedLines.length > 0 && (
                  <details>
                    <summary className="small muted" style={{ cursor: "pointer" }}>
                      {view.unparsedLines.length} line(s) outside recognised sections
                    </summary>
                    <pre className="dump" style={{ marginTop: 8 }}>
                      {view.unparsedLines.join("\n")}
                    </pre>
                  </details>
                )}
              </>
            )}
          </div>
        </section>
      </div>

      {/* Only when the import was actually saved: with no profile there is nothing to interview. */}
      {view?.saved && (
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
              Answer {result?.questions?.length || "a few"} short questions to turn vague lines into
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
