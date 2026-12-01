"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/client";
import { useProfile } from "@/components/profile-context";
import { Tip } from "@/components/tip";
import {
  IconArrowRight,
  IconCheckCircle,
  IconFile,
  IconInfo,
  IconPencil,
  IconPlus,
  IconSparkles,
  IconTarget,
} from "@/components/icons";
import { PageHeader } from "@/components/ui";

/**
 * The guided start, and the first thing a new person sees.
 *
 * On a shared machine this is the screen that decides *who* you are before anything else
 * happens: it lists the existing profiles so a returning user can pick theirs, and offers a
 * create button so a new one can start immediately. Only once a profile is in hand does it
 * offer the three ways to build a resume — an existing file, a form, or questions.
 *
 * There is no default profile, so with none chosen the screen never pretends otherwise.
 */

type Path = "import" | "scratch" | "guided";

interface Snapshot {
  profile?: { identity?: { name?: string }; roles?: unknown[] };
  job?: unknown;
  resume?: unknown;
  resumes?: unknown[];
  activeResumeId?: string;
}

interface ProfileRow {
  id: string;
  name: string;
  color: string;
  candidateName: string;
  resumeCount: number;
}

export default function StartPage() {
  const router = useRouter();
  const { profileId, setProfile, ready } = useProfile();
  const [state, setState] = useState<Snapshot>({});
  const [loaded, setLoaded] = useState(false);
  const [chosen, setChosen] = useState<Path | null>(null);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // The profile list is readable without a profile, and is what a new person needs first.
    try {
      const list = await api<{ ok: boolean; profiles: ProfileRow[] }>("/api/profiles");
      setProfiles(list.profiles ?? []);
    } catch {
      setProfiles([]);
    }

    // With no profile chosen there is no workspace to read. That is a normal first-run state,
    // not an error, so it resolves to an empty snapshot quietly.
    if (!profileId) {
      setState({});
      setLoaded(true);
      return;
    }
    try {
      const data = await api<{ ok: boolean; state: Snapshot }>("/api/workspace");
      setState(data.state ?? {});
    } catch {
      setState({});
    } finally {
      setLoaded(true);
    }
  }, [profileId]);

  useEffect(() => {
    void load();
  }, [load, profileId]);

  async function createProfile() {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    setError(null);
    try {
      const data = await api<{ ok: boolean; profile: { id: string; name: string } }>("/api/profiles", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setNewName("");
      setProfile(data.profile.id);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const hasProfile = Boolean(state.profile);
  const hasResume = Boolean(state.resume);
  const hasJob = Boolean(state.job);
  const resumeCount = state.resumes?.length ?? 0;
  const activeProfileName =
    profiles.find((p) => p.id === profileId)?.name ?? state.profile?.identity?.name ?? "your profile";

  const paths: Array<{
    id: Path;
    title: string;
    desc: string;
    best: string;
    icon: React.ReactNode;
    go: () => void;
    cta: string;
  }> = [
    {
      id: "import",
      title: "I already have a resume",
      desc:
        "Upload a PDF, Word or Markdown file, or paste the text. We read it, keep every claim traceable to your own words, and ask you about anything that looks thin.",
      best: "Fastest if your resume is roughly up to date.",
      icon: <IconFile size={16} />,
      cta: "Import my resume",
      go: () => router.push("/import"),
    },
    {
      id: "scratch",
      title: "I don't have one",
      desc:
        "Type your roles and achievements into a short form. Nothing is invented — if you leave a number out, it stays out rather than being estimated for you.",
      best: "Best if you are starting from nothing.",
      icon: <IconPencil size={16} />,
      cta: "Build it from scratch",
      go: () => router.push("/build"),
    },
    {
      id: "guided",
      title: "Ask me questions",
      desc:
        "Answer a handful of targeted questions about what you did and the results you got. The questions are ranked by what would most improve your resume.",
      best: "Best when you know your work but struggle to write it down.",
      icon: <IconSparkles size={16} />,
      cta: "Start the questions",
      go: () => router.push("/build?mode=guided"),
    },
  ];

  return (
    <>
      <PageHeader
        step="Start"
        title={!profileId ? "Create a resume" : hasProfile ? "What would you like to do next?" : "Add a resume to this profile"}
        description={
          !profileId
            ? "This app keeps each person's career history in their own profile. Tell us who you are below, then choose how to build your first resume."
            : hasProfile
              ? "You already have a profile here. Pick up where you left off, or start a new resume for a different job."
              : "Three ways to get started. Choose the one that matches what you have — you can switch later, and nothing is lost."
        }
      />

      {loaded && hasProfile && (
        <div className="alert good mb-16" role="status">
          <IconCheckCircle size={13} />
          <span>
            <strong>{state.profile?.identity?.name || "Your profile"}</strong> is set up
            {state.profile?.roles?.length ? ` with ${state.profile.roles.length} role${state.profile.roles.length === 1 ? "" : "s"}` : ""}
            {resumeCount > 0 ? ` and ${resumeCount} resume${resumeCount === 1 ? "" : "s"}` : ""}.
            {hasJob && hasResume
              ? " You have a tailored resume ready to review or export."
              : hasJob
                ? " A target job is loaded — the next step is tailoring."
                : " The next step is choosing a target job."}
          </span>
        </div>
      )}

      {/* Who you are comes first. On a shared machine this is the screen that decides whose
          data you are about to work on, so it is never skipped or assumed. */}
      {ready && !profileId && (
        <section className="card mb-16" aria-labelledby="choose-profile">
          <div className="card-head">
            <span className="card-title" id="choose-profile">
              Who are you?
            </span>
          </div>
          <div className="card-body">
            <p className="hint mb-16">
              Each person has their own profile, and nothing is shared between them. Pick yours below, or
              create one — it takes a moment and needs only a name.
            </p>

            {error && (
              <div className="alert bad mb-16" role="alert">
                {error}
              </div>
            )}

            {profiles.length > 0 && (
              <div className="stack-tight mb-16">
                {profiles.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="profile-pick"
                    onClick={() => setProfile(row.id)}
                  >
                    <span className={`profile-dot ${row.color}`} aria-hidden="true" />
                    <span className="profile-pick-name">{row.name}</span>
                    <span className="profile-meta">
                      {row.candidateName || "Empty"} · {row.resumeCount} resume
                      {row.resumeCount === 1 ? "" : "s"}
                    </span>
                    <IconArrowRight size={14} />
                  </button>
                ))}
              </div>
            )}

            <label className="label" htmlFor="new-profile-name">
              {profiles.length > 0 ? "Or create a new profile" : "Create your profile"}
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="new-profile-name"
                type="text"
                value={newName}
                placeholder="Your name"
                autoComplete="name"
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void createProfile();
                }}
                style={{ maxWidth: 300 }}
              />
              <button
                className="button primary"
                onClick={() => void createProfile()}
                disabled={!newName.trim() || creating}
                title={!newName.trim() ? "Enter a name to create your profile" : undefined}
              >
                {creating ? <span className="spin" /> : <IconPlus size={15} />}
                Create profile
              </button>
            </div>
          </div>
        </section>
      )}

      {profileId && (
        <>
          <div className="alert good mb-16" role="status">
            <IconCheckCircle size={13} />
            <span>
              {hasProfile ? (
                <>
                  Working in <strong>{activeProfileName}</strong>
                  {state.profile?.roles?.length
                    ? ` — ${state.profile.roles.length} role${state.profile.roles.length === 1 ? "" : "s"}`
                    : ""}
                  {resumeCount > 0 ? `, ${resumeCount} resume${resumeCount === 1 ? "" : "s"}` : ""}.
                </>
              ) : (
                <>
                  Working in <strong>{activeProfileName}</strong>, which has no resume yet. Pick a path below to add
                  one.
                </>
              )}
            </span>
            <button className="button ghost small" onClick={() => router.push("/profiles")}>
              Switch profile
            </button>
          </div>

          <div className="choice-grid">
            {paths.map((path) => (
              <Tip key={path.id} label={path.desc} placement="bottom">
                <button
                  type="button"
                  className="choice-card"
                  onClick={() => {
                    setChosen(path.id);
                    path.go();
                  }}
                  aria-label={`${path.title}. ${path.best}`}
                >
                  <span className="choice-title">
                    {path.icon}
                    {path.title}
                  </span>
                  <span className="choice-desc">{path.desc}</span>
                  <span className="choice-best">{path.best}</span>
                  <span
                    className="button secondary small"
                    style={{ alignSelf: "flex-start", marginTop: 4, pointerEvents: "none" }}
                  >
                    {chosen === path.id ? "Opening…" : path.cta}
                    <IconArrowRight size={13} />
                  </span>
                </button>
              </Tip>
            ))}
          </div>
        </>
      )}

      {hasProfile && (
        <section className="card mt-16">
          <div className="card-head">
            <span className="card-title">Pick up where you left off</span>
          </div>
          <div className="card-body">
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Tip label="Review and improve the career history the rest of the app draws from.">
                <button className="button secondary small" onClick={() => router.push("/profile")}>
                  Master profile
                </button>
              </Tip>
              <Tip label="Score the profile and see the most important fixes first.">
                <button className="button secondary small" onClick={() => router.push("/critique")}>
                  Critique
                </button>
              </Tip>
              <Tip label="Paste a job posting and tailor a resume to it.">
                <button className="button secondary small" onClick={() => router.push("/tailor")}>
                  <IconTarget size={13} />
                  Target a job
                </button>
              </Tip>
              <Tip label="Switch profiles, or choose among the resumes you have already built.">
                <button className="button secondary small" onClick={() => router.push("/profiles")}>
                  Profiles &amp; resumes
                </button>
              </Tip>
            </div>
          </div>
        </section>
      )}

      {/* Only meaningful once a profile exists: the paths below are what needs a profile, so
          saying "start from zero" before one is chosen would be misleading. */}
      {hasProfile && loaded && (
        <div className="alert info mt-16">
          <IconInfo size={13} /> This profile has no resume yet. Whichever path you pick, your work is saved on this
          machine as you go.
        </div>
      )}

      <p className="hint mt-16">
        New to the app? <a href="/help">Read how it works</a> — it takes about two minutes and explains what each screen
        does and why the app refuses to invent anything.
      </p>
    </>
  );
}
