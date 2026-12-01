"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/client";
import { useProfile } from "@/components/profile-context";
import { IconLock, IconShield } from "@/components/icons";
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
    try {
      const data = await api<{ ok: boolean; state: WorkspaceSnapshot }>("/api/workspace");
      setState(data.state ?? {});
    } catch {
      // The sidebar is decorative when the workspace cannot be read; pages report the error.
    }
    try {
      const list = await api<{
        ok: boolean;
        profiles: Array<{ id: string; name: string; color: string; resumeCount: number }>;
      }>("/api/profiles");
      const rows = list.profiles ?? [];
      setProfiles(rows);

      // If the remembered profile no longer exists — deleted here or in another window — adopt
      // the first available one. Otherwise the sidebar keeps announcing a profile that is gone
      // and nothing is active.
      if (rows.length > 0 && !rows.some((p) => p.id === profileId)) {
        setProfile(rows[0]!.id);
      }
    } catch {
      // A profile list is optional chrome; the workspace itself still loads.
    }
  }, [profileId, setProfile]);

  useEffect(() => {
    void load();
  }, [load, pathname, profileId]);

  const active = profiles.find((p) => p.id === profileId);
  const activeName = active?.name ?? "Default profile";

  return (
    <aside className="sidebar">
      <Link href="/import" className="brand">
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
          <Link href="/profiles" className="profile-switch" aria-label={`Current profile: ${activeName}. Manage profiles`}>
            <span className={`profile-dot ${active?.color ?? "indigo"}`} aria-hidden="true" />
            <span className="profile-switch-name">{activeName}</span>
            <span className="profile-meta" aria-hidden="true">
              {profiles.length > 1 ? `${profiles.length}` : ""}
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
