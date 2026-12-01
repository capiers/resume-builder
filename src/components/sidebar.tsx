"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/client";
import { currentProfileId, useProfile } from "@/components/profile-context";
import { IconLock, IconPlus, IconShield } from "@/components/icons";
import { Tip } from "@/components/tip";
import type { CandidateProfile } from "@/lib/schemas/profile";
import type { JobPostingSpec } from "@/lib/schemas/job";
import type { TailoredResume } from "@/lib/schemas/tailored";

interface WorkspaceSnapshot {
  profile?: CandidateProfile;
  job?: JobPostingSpec;
  resume?: TailoredResume;
  critique?: { id: string };
}

const STEPS = [
  { href: "/import", label: "Import or build", doneWhen: "profile" as const },
  { href: "/profile", label: "Master profile", doneWhen: null },
  { href: "/critique", label: "Critique", doneWhen: "critique" as const },
  { href: "/tailor", label: "Target job", doneWhen: "resume" as const },
];

export function Sidebar() {
  const pathname = usePathname();
  const [state, setState] = useState<WorkspaceSnapshot>({});
  const [profiles, setProfiles] = useState<Array<{ id: string; name: string; color: string; resumeCount: number }>>([]);
  const { profileId, setProfile } = useProfile();

  const load = useCallback(async () => {
    // Read the profile list first: without a chosen profile the workspace call is refused, and
    // the list is what the switcher shows.
    try {
      const list = await api<{
        ok: boolean;
        profiles: Array<{ id: string; name: string; color: string; resumeCount: number }>;
      }>("/api/profiles");
      const rows = list.profiles ?? [];
      setProfiles(rows);

      /**
       * Never choose a profile on the user's behalf.
       *
       * Picking the first row made whichever profile happened to exist — here, "Craig
       * Pierson" — the implicit default for anyone who opened the app, and the start page
       * then read that person's workspace before they had selected it. A profile is a
       * person, so it is only ever entered by an explicit choice or by creating one.
       *
       * The one thing that must still happen is giving up a profile that has been deleted,
       * which is why this only ever clears and never sets.
       */
      if (currentProfileId() && !rows.some((p) => p.id === currentProfileId())) {
        setProfile(null);
      }
    } catch {
      // A profile list is optional chrome; the workspace itself still loads.
    }

    if (!currentProfileId()) {
      // Nothing chosen yet, so there is no workspace to read. Keep the nav empty rather than
      // showing stale tick marks from a profile that is no longer active.
      setState({});
      return;
    }
    try {
      const data = await api<{ ok: boolean; state: WorkspaceSnapshot }>("/api/workspace");
      setState(data.state ?? {});
    } catch {
      // The sidebar is decorative when the workspace cannot be read; pages report the error.
    }
  }, [setProfile]);

  useEffect(() => {
    void load();
  }, [load, pathname, profileId]);

  const active = profiles.find((p) => p.id === profileId);
  // No profile chosen is a real state, not a default one, so it is labelled as such.
  const activeName = active?.name ?? (profiles.length === 0 ? "No profile yet" : "Choose a profile");

  return (
    <aside className="sidebar">
      <Link href="/start" className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M6 3.5h8.5L19 8v12.5H6z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path d="M14 3.5V8h4.5" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
            <path d="M9 13h7M9 16.5h4.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </span>
        <span>
          <span className="brand-name">Resume Intelligence</span>
          <br />
          <span className="brand-sub">Nothing invented</span>
        </span>
      </Link>

      <nav className="nav" aria-label="Workspace steps">
        <div className="nav-group-label">Your profile</div>
        {/* The switcher sits at the top of the navigation because which profile you are in
            changes everything below it. */}
        <div style={{ padding: "0 4px 8px" }}>
          <Tip label="Profiles keep each person's history separate. Switch between them, or add someone new.">
            <Link href="/profiles" className="profile-switch" aria-label={`Current profile: ${activeName}. Manage profiles`}>
              <span className={`profile-dot ${active?.color ?? "indigo"}`} aria-hidden="true" />
              <span className="profile-switch-name">{activeName}</span>
              <span className="profile-meta" aria-hidden="true">
                {profiles.length > 1 ? `${profiles.length}` : ""}
              </span>
            </Link>
          </Tip>
          {/* Always reachable: on a shared machine a second person needs to add themselves
              without hunting through the step flow. */}
          <Link
            href="/profiles"
            className="profile-switch"
            style={{ marginTop: 4, color: "var(--brand)", fontSize: 12.5 }}
            aria-label="Create a new profile"
          >
            <IconPlus size={13} />
            <span className="profile-switch-name" style={{ fontWeight: 500 }}>
              New profile
            </span>
          </Link>
        </div>

        <div className="nav-group-label">Your workspace</div>
        {STEPS.map((step, index) => {
          // "Import or build" covers two routes, so /build highlights the same step.
          const active = pathname === step.href || (step.href === "/import" && pathname === "/build");
          const done = Boolean(step.doneWhen && state[step.doneWhen]);
          return (
            <Link
              key={step.href}
              href={step.href}
              className={[active ? "active" : "", done ? "done" : ""].filter(Boolean).join(" ") || undefined}
              aria-current={active ? "page" : undefined}
            >
              <span className="nav-step" aria-hidden="true">
                {done ? "\u2713" : index + 1}
              </span>
              {step.label}
              {done && <span className="visually-hidden"> (completed)</span>}
            </Link>
          );
        })}
      </nav>

      {/* Resumes, help and guided start are not steps in the flow, so they sit apart from it. */}
      <nav className="nav" aria-label="Resumes and help">
        <div className="nav-group-label">Resumes</div>
        <Link href="/profiles" className={pathname === "/profiles" ? "active" : undefined}>
          <span className="nav-step" aria-hidden="true">▤</span>
          Profiles &amp; resumes
        </Link>
        <Link href="/start" className={pathname === "/start" ? "active" : undefined}>
          <span className="nav-step" aria-hidden="true">▶</span>
          Start a new resume
        </Link>
        <Link href="/help" className={pathname === "/help" ? "active" : undefined}>
          <span className="nav-step" aria-hidden="true">?</span>
          Help
        </Link>
      </nav>


      <div className="side-card">
        <div className="side-card-title">
          <IconLock size={13} />
          Stays on this machine
        </div>
        <p>
          Files, your profile, and exports never leave it. Only the text of a resume or job posting is sent
          to the model, and only when you ask for critique or tailoring.
        </p>
        <p style={{ marginTop: 6 }}>
          <Link href="/settings" className="small">
            {pathname === "/settings" ? "AI settings" : "AI settings"}
          </Link>
        </p>
      </div>

      <div className="side-card" style={{ marginTop: 0 }}>
        <div className="side-card-title">
          <IconShield size={13} />
          Grounded output
        </div>
        <p>Every line is checked against your own words before it can appear in a resume.</p>
      </div>
    </aside>
  );
}
