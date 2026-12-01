"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/components/client";
import { useProfile } from "@/components/profile-context";
import { Tip } from "@/components/tip";
import { IconAlert, IconCheckCircle, IconInfo, IconPencil, IconPlus, IconTrash, IconUser } from "@/components/icons";
import { PageHeader } from "@/components/ui";

/**
 * Manage profiles and the resumes inside them.
 *
 * This screen answers "which of my resumes do I want to work on". Selecting a resume here sets
 * it as active, and every other page reads that single choice, so the app never shows or
 * exports the wrong document.
 *
 * Deleting is two-step rather than instant: a resume is work the user cannot get back, and a
 * stray click in a list of similar names is easy.
 */

interface ResumeSummary {
  id: string;
  name: string;
  updatedAt: string;
  jobTitle: string;
  company: string;
  style: string;
  roles: number;
  bullets: number;
  editedLines: number;
  active: boolean;
}

interface ProfileRow {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  candidateName: string;
  resumeCount: number;
  resumes: ResumeSummary[];
  /** Sections still empty: work history, skills, summary. */
  missing: string[];
}

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function ProfilesPage() {
  const router = useRouter();
  const { profileId, setProfile } = useProfile();
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ kind: "profile" | "resume"; id: string; label: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ ok: boolean; profiles: ProfileRow[] }>("/api/profiles");
      setProfiles(data.profiles ?? []);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, profileId]);

  async function createProfile() {
    const name = newName.trim();
    if (!name) return;
    setBusy("create");
    setError(null);
    setNotice(null);
    try {
      const data = await api<{ ok: boolean; profile: { id: string; name: string } }>("/api/profiles", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setNewName("");
      setProfile(data.profile.id);
      setNotice(`Created “${data.profile.name}”. It is now the profile you are working in.`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function selectProfile(id: string, name: string) {
    setProfile(id);
    setNotice(`Switched to “${name}”. Everything else in the app now applies to this profile.`);
    await load();
  }

  async function selectResume(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api("/api/profiles", {
        method: "PATCH",
        body: JSON.stringify({ profileId, activeResumeId: id }),
      });
      setNotice("That resume is now the active one. Tailor, Critique and Export use it.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function renameResume(id: string, current: string) {
    const next = window.prompt("Name this resume", current);
    if (next === null || !next.trim()) return;
    setBusy(id);
    try {
      await api("/api/profiles", {
        method: "PATCH",
        body: JSON.stringify({ profileId, resumeId: id, resumeName: next.trim() }),
      });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function confirmDelete() {
    if (!confirming) return;
    setBusy(confirming.id);
    setError(null);
    try {
      const query =
        confirming.kind === "resume"
          ? `?profileId=${encodeURIComponent(profileId ?? "")}&resumeId=${encodeURIComponent(confirming.id)}`
          : `?profileId=${encodeURIComponent(confirming.id)}`;
      const data = await api<{ ok: boolean; deleted: string }>(`/api/profiles${query}`, { method: "DELETE" });

      if (data.deleted === "profile" && confirming.id === profileId) {
        // The deleted profile was the active one. Move to whatever remains, or to no profile at
        // all — there is no default to fall back to, and the app says so plainly.
        const remaining = profiles.filter((p) => p.id !== confirming.id);
        setProfile(remaining[0]?.id ?? null);
      }
      setNotice(`Deleted “${confirming.label}”. This cannot be undone.`);
      setConfirming(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const activeProfile = profiles.find((p) => p.id === profileId);

  return (
    <>
      <PageHeader
        step="Profiles"
        title="Profiles and resumes"
        description="A profile is one person's career history. Each profile can hold as many tailored resumes as you like — one per job you apply for. Pick the resume you want to work on; every other screen uses that choice."
        actions={
          <Tip label="Opens the guided start, which walks you through creating a resume step by step.">
            <button className="button secondary" onClick={() => router.push("/start")}>
              <IconPlus size={15} />
              New resume
            </button>
          </Tip>
        }
      />

      {notice && (
        <div className="alert good mb-16" role="status">
          <IconCheckCircle size={13} /> {notice}
        </div>
      )}
      {error && (
        <div className="alert bad mb-16" role="alert">
          <IconAlert size={13} /> {error}
        </div>
      )}

      {confirming && (
        <div className="alert warn mb-16" role="alertdialog" aria-label="Confirm delete">
          <strong>Delete “{confirming.label}”?</strong>
          <p style={{ marginTop: 4 }}>
            {confirming.kind === "profile"
              ? "This removes the profile, its career history, and every resume built from it. This cannot be undone."
              : "This removes this tailored resume only. Your profile and other resumes are kept. This cannot be undone."}
          </p>
          <div className="row mt-16" style={{ gap: 8 }}>
            <button className="button primary" onClick={() => void confirmDelete()} disabled={busy !== null}>
              Yes, delete it
            </button>
            <button className="button ghost" onClick={() => setConfirming(null)} disabled={busy !== null}>
              Keep it
            </button>
          </div>
        </div>
      )}

      <section className="card mb-16">
        <div className="card-head">
          <span className="card-title">
            <IconUser size={15} />
            Add a profile
          </span>
        </div>
        <div className="card-body">
          <p className="hint mb-16">
            Use one profile per person — for example yourself and a partner, or two career tracks that should not
            share a history.
          </p>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="text"
              aria-label="New profile name"
              value={newName}
              placeholder="e.g. Jordan Ellis — engineering"
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createProfile();
              }}
              style={{ maxWidth: 320 }}
            />
            <Tip label="Creates an empty profile. You then import a resume or build one from scratch.">
              <button
                className="button primary"
                onClick={() => void createProfile()}
                disabled={!newName.trim() || busy !== null}
              >
                {busy === "create" ? <span className="spin" /> : <IconPlus size={15} />}
                Create profile
              </button>
            </Tip>
          </div>
        </div>
      </section>

      {profiles.length === 0 ? (
        <div className="alert info">
          <IconInfo size={13} /> No profiles yet. Create one above to get started — a profile holds one person&rsquo;s
          career history, and every resume you build belongs to it. Nothing is created for you automatically.
        </div>
      ) : !profileId ? (
        <div className="alert warn">
          <IconInfo size={13} /> No profile is selected. Choose one with <strong>Switch to this</strong>, or create a
          new one above.
        </div>
      ) : (
        <div className="profile-grid">
          {profiles.map((profile) => {
            const isActive = profile.id === profileId;
            return (
              <div key={profile.id} className={`profile-card ${isActive ? "is-active" : ""}`}>
                <div className="profile-head">
                  <span className={`profile-dot ${profile.color}`} aria-hidden="true" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="profile-name">{profile.name}</div>
                    <div className="profile-meta">
                      {profile.candidateName || "No candidate name yet"}
                      {isActive ? " · active" : ""}
                    </div>
                    <div className="profile-meta">
                      {profile.resumeCount} resume{profile.resumeCount === 1 ? "" : "s"} · updated {when(profile.updatedAt)}
                    </div>
                    {/* Say what is unfinished. "0 resumes" alone does not explain that the
                        career history itself is still empty. */}
                    {profile.missing && profile.missing.length > 0 && (
                      <div className="profile-meta" style={{ marginTop: 3 }}>
                        <span className="badge warn" style={{ fontSize: 10.5 }}>
                          Missing {profile.missing.join(", ")}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  {isActive ? (
                    <span className="badge good">
                      <IconCheckCircle size={12} /> Working here
                    </span>
                  ) : (
                    <Tip label="Switches the whole app to this profile. Its own history and resumes load with it.">
                      <button
                        className="button secondary small"
                        onClick={() => void selectProfile(profile.id, profile.name)}
                      >
                        Switch to this
                      </button>
                    </Tip>
                  )}
                  {/* The way in. Without this, an active card offered only Delete, so a
                      half-finished profile had no route back to the form that completes it. */}
                  <Tip
                    label={
                      profile.resumeCount > 0
                        ? "Opens the profile details so you can add or correct roles, skills and summary."
                        : "Opens the profile form with what you have already filled in, so you can finish it."
                    }
                  >
                    <Link href="/build" className="button primary small">
                      <IconPencil size={13} />
                      {profile.missing && profile.missing.length > 0 ? "Fill in the gaps" : "Edit details"}
                    </Link>
                  </Tip>
                  <Tip label="Deletes this profile and every resume built from it. Asks before deleting.">
                    <button
                      className="button ghost small"
                      onClick={() => setConfirming({ kind: "profile", id: profile.id, label: profile.name })}
                      aria-label={`Delete profile ${profile.name}`}
                    >
                      <IconTrash size={13} />
                      Delete
                    </button>
                  </Tip>
                </div>

                {isActive && (
                  <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                    <div className="profile-meta" style={{ marginBottom: 6, fontWeight: 600 }}>
                      Resumes in this profile
                    </div>
                    {profile.resumes.length === 0 ? (
                      <p className="hint" style={{ margin: 0 }}>
                        No resumes yet. <strong>Fill in the gaps</strong> above completes the career history every resume
                        is built from, or <strong>New resume</strong> at the top starts one for a specific job.
                      </p>
                    ) : (
                      <ul className="resume-list">
                        {profile.resumes.map((resume) => (
                          <li key={resume.id} className={`resume-row ${resume.active ? "is-active" : ""}`}>
                            {/* Each control gets its own Tip, and the name column keeps its
                                room because the Tip wrapper is told to grow with it. */}
                            <Tip
                              label={`${resume.name} — ${resume.roles} role(s), ${resume.bullets} achievement line(s).`}
                            >
                              <div className="resume-row-main">
                                <div className="resume-row-name">{resume.name}</div>
                                <div className="resume-row-meta">
                                  {resume.roles} role{resume.roles === 1 ? "" : "s"} · {resume.bullets} line
                                  {resume.bullets === 1 ? "" : "s"}
                                  {resume.editedLines > 0 ? ` · ${resume.editedLines} yours` : ""} · {when(resume.updatedAt)}
                                </div>
                              </div>
                            </Tip>

                            {resume.active ? (
                              <span className="chip strong">Active</span>
                            ) : (
                              <Tip label="Makes this the resume that Tailor, Critique and Export use.">
                                <button
                                  className="button secondary small"
                                  onClick={() => void selectResume(resume.id)}
                                  disabled={busy !== null}
                                >
                                  Use
                                </button>
                              </Tip>
                            )}
                            <Tip label="Renames only this resume. Useful when several target the same job title.">
                              <button
                                className="button ghost small"
                                onClick={() => void renameResume(resume.id, resume.name)}
                                aria-label={`Rename ${resume.name}`}
                              >
                                Rename
                              </button>
                            </Tip>
                            <Tip label="Deletes this resume. Your profile and other resumes are kept.">
                              <button
                                className="button ghost small"
                                onClick={() => setConfirming({ kind: "resume", id: resume.id, label: resume.name })}
                                aria-label={`Delete resume ${resume.name}`}
                              >
                                <IconTrash size={13} />
                              </button>
                            </Tip>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {activeProfile && activeProfile.resumes.length > 0 && (
        <p className="hint mt-16">
          The active resume is what every other screen shows and exports. To work on a different one, choose{" "}
          <strong>Use</strong> beside it.
        </p>
      )}
    </>
  );
}
