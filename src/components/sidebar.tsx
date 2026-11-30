"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/import", index: "01", label: "Import resume" },
  { href: "/profile", index: "02", label: "Master profile" },
  { href: "/critique", index: "03", label: "Critique" },
  { href: "/tailor", index: "04", label: "Target job" },
];

export function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">R</div>
        <div>
          <div className="brand-name">Resume Intelligence</div>
          <div className="brand-sub">Grounding-first</div>
        </div>
      </div>
      <nav className="nav">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className={pathname === link.href ? "active" : undefined}
            aria-current={pathname === link.href ? "page" : undefined}
          >
            <span className="nav-index">{link.index}</span>
            {link.label}
          </Link>
        ))}
      </nav>
      <div className="side-foot">
        Local-first. Nothing leaves this machine. Every generated line traces back to your resume or your answers.
      </div>
    </aside>
  );
}
