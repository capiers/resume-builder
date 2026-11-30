"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/components/client";
import type { CandidateProfile, OpenQuestion } from "@/lib/schemas/profile";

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

export default function ImportPage() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IngestResponse | null>(null);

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

  return (
    <>
      <header className="page-head">
        <div>
          <div className="eyebrow">Step 01 - Ingestion</div>
          <h1>Import your current resume</h1>
          <p className="lede">
            Upload a PDF or DOCX, or paste the text. The parser keeps verbatim quotes for every claim so later
            tailoring can only reuse what you actually wrote.
          </p>
        </div>
      </header>

      <div className="grid grid-2">
        <section className="card">
          <div className="card-head">
            <span className="card-title">Source document</span>
            {file && <span className="badge accent">{file.name}</span>}
          </div>
          <div className="card-body stack">
            <div>
              <label className="label" htmlFor="file">
                Upload PDF or DOCX
              </label>
              <input
                id="file"
                type="file"
                accept=".pdf,.docx,.txt,.md"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  setFile(next);
                  if (next) setText("");
                }}
              />
              <p className="hint" style={{ marginTop: 6 }}>
                Text-based PDFs only. Scanned images need pasting as text.
              </p>
            </div>
            <div>
              <label className="label" htmlFor="text">
                Or paste resume text
              </label>
              <textarea
                id="text"
                className="mono"
                rows={14}
                placeholder={"Jordan Ellis\nStaff Software Engineer\njordan@example.com\n\nEXPERIENCE\n..."}
                value={text}
                disabled={Boolean(file)}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
            {error && <div className="alert bad">{error}</div>}
            <div className="row row-end">
              <button className="button" onClick={submit} disabled={busy || (!file && text.trim().length < 40)}>
                {busy && <span className="spin" />}
                {busy ? "Parsing" : "Parse resume"}
              </button>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <span className="card-title">Parse result</span>
            {result && (
              <span className="badge good">
                {result.parsed.roleCount} role{result.parsed.roleCount === 1 ? "" : "s"} found
              </span>
            )}
          </div>
          <div className="card-body stack">
            {!result && (
              <div className="empty">
                No parse yet. Import a resume to build the master profile and unlock the interview.
              </div>
            )}
            {result && (
              <>
                <dl className="kv">
                  <dt>Name</dt>
                  <dd>{result.profile.identity.name || "Not detected"}</dd>
                  <dt>Headline</dt>
                  <dd>{result.profile.identity.headline || "None"}</dd>
                  <dt>Email</dt>
                  <dd>{result.profile.identity.email || "Not detected"}</dd>
                  <dt>Roles</dt>
                  <dd>{result.profile.roles.length}</dd>
                  <dt>Skills</dt>
                  <dd>{result.profile.skills.length}</dd>
                  <dt>Provenance</dt>
                  <dd>{result.profile.provenance.length} verbatim records</dd>
                </dl>
                <div>
                  <div className="section-label">Sections</div>
                  <div className="row" style={{ gap: 6 }}>
                    {result.parsed.sections.length ? (
                      result.parsed.sections.map((s) => (
                        <span className="chip" key={s.label}>
                          {s.label}
                        </span>
                      ))
                    ) : (
                      <span className="muted small">No headings detected.</span>
                    )}
                  </div>
                </div>
                {result.parsed.diagnostics.length > 0 && (
                  <div className="alert warn">
                    <strong>Parser notes</strong>
                    <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                      {result.parsed.diagnostics.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {result.parsed.unparsedLines.length > 0 && (
                  <details>
                    <summary className="small muted">
                      {result.parsed.unparsedLines.length} line(s) outside known sections
                    </summary>
                    <pre className="dump">{result.parsed.unparsedLines.join("\n")}</pre>
                  </details>
                )}
                <div className="divider" />
                <div className="row row-end">
                  <button className="button ghost" onClick={() => router.push("/profile")}>
                    Open master profile
                  </button>
                  <button className="button" onClick={() => router.push("/profile")}>
                    Start interview ({result.questions.length})
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <p className="hint" style={{ marginTop: 18 }}>
        Prefer to jump ahead? You can <Link href="/critique">critique the resume now</Link> or{" "}
        <Link href="/tailor">analyze a target job</Link> and come back to enrichment later.
      </p>
    </>
  );
}
