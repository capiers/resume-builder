"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/client";
import { useProfile } from "@/components/profile-context";
import { Tip } from "@/components/tip";
import { IconArrowRight, IconCheckCircle, IconFile, IconInfo, IconPencil, IconSparkles, IconTarget } from "@/components/icons";
import { PageHeader } from "@/components/ui";

/**
 * The guided start.
 *
 * Three honest paths, chosen by what the user actually has rather than by what the app prefers:
 * an existing resume, no resume at all, or nothing written down and a preference for being
 * asked questions. Each path leads somewhere that exists — none of these buttons is decoration.
 *
 * The screen also shows where the user is up to, so returning mid-way makes clear what is
 * already done and what the next step is.
 */

type Path = "import" | "scratch" | "guided";

interface Snapshot {
  profile?: { identity?: { name?: string }; roles?: unknown[] };
  job?: unknown;
  resume?: unknown;
  resumes?: unknown[];
  activeResumeId?: string;
}

export default function StartPage() {
  const router = useRouter();
  const { profileId } = useProfile();
  const [state, setState] = useState<Snapshot>({});
  const [loaded, setLoaded] = useState(false);
  const [chosen, setChosen] = useState<Path | null>(null);

  const load = useCallback(async () => {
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

  const hasProfile = Boolean(state.profile);
  const hasResume = Boolean(state.resume);
  const hasJob = Boolean(state.job);
  const resumeCount = state.resumes?.length ?? 0;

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
        title={hasProfile ? "What would you like to do next?" : "Create a resume"}
        description={
          hasProfile
            ? "You already have a profile in this workspace. Pick up where you left off, or start a new resume for a different job."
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

      <div className="choice-grid">
        {paths.map((path) => (
          <Tip
            key={path.id}
            label={path.desc}
            placement="bottom"
          >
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
              <span className="button secondary small" style={{ alignSelf: "flex-start", marginTop: 4, pointerEvents: "none" }}>
                {chosen === path.id ? "Opening…" : path.cta}
                <IconArrowRight size={13} />
              </span>
            </button>
          </Tip>
        ))}
      </div>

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

      {!hasProfile && loaded && (
        <div className="alert info mt-16">
          <IconInfo size={13} /> Nothing has been imported yet, so all three paths start from zero. Whichever you pick,
          your work is saved on this machine as you go.
        </div>
      )}

      {loaded && !profileId && (
        <div className="alert warn mt-16">
          <IconInfo size={13} /> You have no profile yet. Any of the three paths above will create one for you as you
          go, or you can <a href="/profiles">create a named profile</a> first.
        </div>
      )}

      <p className="hint mt-16">
        New to the app? <a href="/help">Read how it works</a> — it takes about two minutes and explains what each screen
        does and why the app refuses to invent anything.
      </p>
    </>
  );
}
