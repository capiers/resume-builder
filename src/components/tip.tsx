"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A tooltip that explains what a control does.
 *
 * Shown on hover *and* on keyboard focus, because a tooltip that only appears for a mouse is
 * useless to anyone tabbing through the app. `aria-describedby` ties the text to the control,
 * so a screen reader announces it as the description rather than as extra content.
 *
 * Two placements only — above and below — because a tooltip that can appear anywhere needs
 * collision detection to stay usable, and two fixed choices cover this layout.
 */
export function Tip({
  label,
  children,
  placement = "top",
  className,
}: {
  /** The explanation. Keep it to one short sentence: what the control does, not how it works. */
  label: string;
  children: ReactNode;
  placement?: "top" | "bottom";
  /** Extra class for the wrapper, e.g. "tip-grow" when it should stretch inside a flex row. */
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);

  // A tooltip left open while the page scrolls would float away from its control.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);

  return (
    <span
      ref={wrapper}
      className={["tip-wrap", className].filter(Boolean).join(" ")}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      // Escape dismisses it, which matters when it covers the thing underneath.
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <span aria-describedby={open ? id : undefined}>{children}</span>
      {open && (
        <span className={`tip tip-${placement}`} role="tooltip" id={id}>
          {label}
        </span>
      )}
    </span>
  );
}
