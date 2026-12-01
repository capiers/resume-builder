"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/client";
import { postResume, toIntakeView, type IngestResponse } from "@/components/ingest";
import { setCurrentProfileId, useProfile } from "@/components/profile-context";
import { Tip } from "@/components/tip";
import { EmptyState, PageHeader } from "@/components/ui";
import {
  IconArrowRight,
  IconCheckCircle,
  IconClose,
  IconFile,
  IconInfo,
  IconPencil,
  IconUpload,
  IconUser,
} from "@/components/icons";

/**
 * The first screen, and the only one that belongs to nobody.
 *
 * It is deliberately not tied to a profile: importing a resume is how a profile comes into
 * existence, so asking the user to pick one first is backwards. Uploading here reads the file
 * and shows what was found without touching any stored profile, then creates a profile for the
 * person the resume names.
 *
 * A returning user reaches their own work by an explicit click in the list below. Whichever
 * profiles already exist — on this machine, one called "Craig Pierson" — are not anyone's
 * default and play no part here until a person is chosen.
 */

interface ProfileRow {
  id: string;
  name: string;
  color: string;
  candidateName: string;
  resumeCount: number;
  hasProfile: boolean;
  missing: string[];
}

const ACCEPTED = ".pdf,.docx,.txt,.md";

export default function StartPage() {
  const router = useRouter();
  const { profileId, setProfile } = useProfile();
  const inputRef = useRef<HTMLInputElement>(null);

  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<IngestResponse | null>(null);
  const [profileName, setProfileName] = useState("");
  const [scratchName, setScratchName] = useState("");
  const [creating, setCreating] = useState(false);

  const loadProfiles = useCallback(async () => {
    try {
      const list = await api<{ ok: boolean; profiles: ProfileRow[] }>("/api/profiles");
      setProfiles(list.profiles ?? []);
    } catch {
      setProfiles([]);
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  function acceptFile(next: File | null) {
    setFile(next);
    setPreview(null);
    setError(null);
    if (next) setText("");
  }

  /**
   * Read the resume without saving it.
   *
   * `preview` mode is enforced by the route rather than by simply leaving the profile out of
   * the header: a profile may well be open in the sidebar, and it must not receive someone
   * else's resume merely because a file was dropped on the start screen.
   */
  async function readResume() {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const response = await postResume({ file, text, mode: "preview" });
      setPreview(response);
      // Prefilled so creating the profile is one click, and editable because a detected name
      // can be wrong or missing.
      setProfileName((current) => current || response.preview?.suggestedName || "");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Create the profile the resume describes, save the resume into it, and open it. */
  async function createFromResume() {
    if (!preview) return;
    setCreating(true);
    setError(null);
    try {
      const name = profileName.trim() || preview.preview?.suggestedName || "My profile";
      const created = await api<{ ok: boolean; profile: { id: string; name: string } }>("/api/profiles", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      // Switching writes the id to storage, which is where the api helper reads the workspace
      // header from, so the save below lands in the profile just made.
      setProfile(created.profile.id);
      setCurrentProfileId(created.profile.id);

      await postResume({ file, text, intent: "new" });
      router.push("/profile");
    } catch (err) {
      setError((err as Error).message);
      setCreating(false);
    }
  }

  /** An empty profile, for someone with no resume file to upload yet. */
  async function createScratch() {
    const name = scratchName.trim() || profileName.trim();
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
      router.push("/build");
    } catch (err) {
      setError((err as Error).message);
      setCreating(false);
    }
  }

  /** Enter an existing profile. Only an explicit click makes one active. */
  function continueProfile(id: string) {
    setProfile(id);
    setCurrentProfileId(id);
    router.push("/profiles");
  }

  const view = toIntakeView(preview);
  const readyToRead = Boolean(file) || text.trim().length >= 40;

  return (
    <>
      <PageHeader
        step="Start"
        title="Create a profile from your resume."
        description="Upload the resume you already have. We read it, show you exactly what was found, and start a profile for the person named in it. Nothing is invented, and no other profile is touched."
      />

      {error && (
        <div className="alert bad mb-16" role="alert">
          <strong>That did not work.</strong> {error}
        </div>
      )}

      <div className="split">
        <section className="card" aria-labelledby="upload-heading">
          <div className="card-head">
            <span className="card-title" id="upload-heading">
              <IconUpload size={15} />
              Your resume
            </span>
            {file && (
              <span className="file-pill">
                {file.name}
                <button type="button" onClick={() => acceptFile(null)} aria-label={`Remove ${file.name}`}>
                  <IconClose size={12} />
                </button>
              </span>
            )}
          </div>
          <div className="card-body stack">
            {/* A label wrapping the hidden input: one control, and keyboard- and
                screen-reader-friendly without nesting a button inside a label. */}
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
                {file ? "File ready to read" : "Drop your resume here, or browse"}
              </span>
              <span className="dropzone-hint">
                {file ? "Press Read my resume when you are ready." : "PDF, DOCX, TXT or Markdown · up to 12 MB"}
              </span>
            </label>

            {!showPaste ? (
              <button
                type="button"
                className="button ghost small"
                style={{ alignSelf: "flex-start" }}
                onClick={() => setShowPaste(true)}
              >
                <IconPencil size={13} />
                Or paste the text instead
              </button>
            ) : (
              <div>
                <div className="label-row">
                  <label className="label" htmlFor="start-text">
                    Resume text
                  </label>
                  <span className="hint">{text.trim() ? `${text.trim().split(/\s+/).length} words` : ""}</span>
                </div>
                <textarea
                  id="start-text"
                  rows={8}
                  placeholder={
                    "Jordan Ellis\njordan@example.com\n\nEXPERIENCE\nStaff Software Engineer - Northwind Payments\nMar 2021 - Present\n- Led migration of the ledger service..."
                  }
                  value={text}
                  disabled={Boolean(file)}
                  onChange={(event) => {
                    setText(event.target.value);
                    setPreview(null);
                  }}
                />
                <p className="hint" style={{ marginTop: 6 }}>
                  Paste the whole document. Headings like EXPERIENCE and EDUCATION are what let us split
                  roles correctly.
                </p>
              </div>
            )}

            <div className="row row-end">
              <button
                className="button primary"
                onClick={() => void readResume()}
                disabled={busy || !readyToRead}
                title={!readyToRead ? "Add a file, or paste at least a few lines of text" : undefined}
              >
                {busy ? <span className="spin" /> : <IconArrowRight size={15} />}
                {busy ? "Reading your resume" : "Read my resume"}
              </button>
            </div>

            <p className="hint" style={{ marginBottom: 0 }}>
              <IconInfo size={13} /> Reading saves nothing. You name the profile, and only then is
              anything written.
            </p>
          </div>
        </section>

        <section className="card" aria-labelledby="found-heading">
          <div className="card-head">
            <span className="card-title" id="found-heading">
              <IconFile size={15} />
              What we found
            </span>
            {view && (
              <span className="badge good">
                <IconCheckCircle size={12} />
                {view.roleCount} role{view.roleCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <div className="card-body">
            {!view && (
              <EmptyState icon={<IconFile size={18} />} title="Nothing read yet">
                Add your resume on the left and press Read my resume. You will see the name, roles and
                skills found before anything is created.
              </EmptyState>
            )}

            {view && (
              <div className="stack">
                <dl className="kv">
                  <dt>Name</dt>
                  <dd>{view.name || <span className="muted">Not detected</span>}</dd>
                  <dt>Contact</dt>
                  <dd>
                    {[view.email, view.phone].filter(Boolean).join(" · ") || (
                      <span className="muted">Not detected</span>
                    )}
                  </dd>
                  <dt>Roles</dt>
                  <dd>{view.roles}</dd>
                  <dt>Skills</dt>
                  <dd>{view.skills}</dd>
                  <dt>Evidence</dt>
                  <dd>{view.evidence} quoted lines</dd>
                </dl>

                {view.sections.length > 0 && (
                  <div>
                    <div className="section-label">Sections recognised</div>
                    <div className="row" style={{ gap: 6 }}>
                      {view.sections.map((section) => (
                        <span className="chip" key={section.label}>
                          {section.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {!view.name && (
                  <div className="alert warn">
                    <strong>No name found in the document.</strong> Type the name below — you can add
                    the rest of their details on the next screen.
                  </div>
                )}

                <div>
                  {view.name && (
                    <div className="alert info" style={{ marginBottom: 12 }}>
                      <strong>We read the name {view.name} in your resume.</strong> Confirm it below and
                      this becomes the name of the new profile. Edit it if the resume spells it
                      differently from how you want to see it.
                    </div>
                  )}
                  <label className="label" htmlFor="start-profile-name">
                    Profile name
                  </label>
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      id="start-profile-name"
                      type="text"
                      value={profileName}
                      placeholder="The person this resume belongs to"
                      autoComplete="name"
                      onChange={(event) => setProfileName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void createFromResume();
                      }}
                      style={{ maxWidth: 300 }}
                    />
                    <button
                      className="button primary"
                      onClick={() => void createFromResume()}
                      disabled={creating || !(profileName.trim() || view.name)}
                    >
                      {creating ? <span className="spin" /> : <IconCheckCircle size={15} />}
                      {profileName.trim() ? `Create profile “${profileName.trim()}”` : "Create profile"}
                    </button>
                  </div>
                  <p className="hint" style={{ marginTop: 6, marginBottom: 0 }}>
                    This starts a new profile holding this resume. Any profile you already have stays
                    exactly as it is.
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* A returning user's way in. Clicking is the only thing that makes a profile active. */}
      <section className="card mt-16" aria-labelledby="existing-heading">
        <div className="card-head">
          <span className="card-title" id="existing-heading">
            <IconUser size={15} />
            {profiles.length > 0 ? "Or continue with a profile" : "No profiles on this machine yet"}
          </span>
        </div>
        <div className="card-body stack">
          {profiles.length > 0 ? (
            <>
              <p className="hint" style={{ marginBottom: 0 }}>
                These profiles exist on this machine. None of them is selected until you choose it.
              </p>
              <div className="stack-tight">
                {profiles.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="profile-pick"
                    onClick={() => continueProfile(row.id)}
                    aria-label={`Open ${row.name}`}
                  >
                    <span className={`profile-dot ${row.color}`} aria-hidden="true" />
                    <span className="profile-pick-name">{row.name}</span>
                    <span className="profile-meta">
                      {row.hasProfile ? row.candidateName || "No details yet" : "Empty"}
                      {row.resumeCount > 0
                        ? ` · ${row.resumeCount} resume${row.resumeCount === 1 ? "" : "s"}`
                        : ""}
                      {row.missing.length > 0 ? ` · needs ${row.missing.join(", ")}` : ""}
                      {row.id === profileId ? " · selected" : ""}
                    </span>
                    <IconArrowRight size={14} />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="hint" style={{ marginBottom: 0 }}>
              Uploading a resume above creates the first one. No resume file yet? Start with a blank
              profile below.
            </p>
          )}

          <div>
            <label className="label" htmlFor="scratch-name">
              {profiles.length > 0 ? "New profile without a resume" : "Or start with just a name"}
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="scratch-name"
                type="text"
                value={scratchName}
                placeholder="Your name"
                autoComplete="name"
                onChange={(event) => setScratchName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createScratch();
                }}
                style={{ maxWidth: 300 }}
              />
              <Tip label="Starts a blank profile for someone with no resume file to upload yet.">
                <button
                  className="button secondary"
                  onClick={() => void createScratch()}
                  disabled={!scratchName.trim() || creating}
                  title={!scratchName.trim() ? "Enter a name first" : undefined}
                >
                  <IconPencil size={14} />
                  Build from scratch
                </button>
              </Tip>
            </div>
            <p className="hint" style={{ marginTop: 6, marginBottom: 0 }}>
              A blank profile works too — you can type your roles on the next screen.
            </p>
          </div>
        </div>
      </section>

      <p className="hint mt-16">
        New here? <a href="/help">Read how it works</a> — two minutes, and it explains what each screen
        does and why the app refuses to invent anything.
      </p>
    </>
  );
}
