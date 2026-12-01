"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/client";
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

  const load = useCallback(async () => {
    try {
      const data = await api<{ ok: boolean; state: WorkspaceSnapshot }>("/api/workspace");
      setState(data.state ?? {});
    } catch {
      // The sidebar is decorative when the workspace cannot be read; pages report the error.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, pathname]);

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
