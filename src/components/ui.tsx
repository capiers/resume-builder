import type { ReactNode } from "react";

export function PageHeader({
  step,
  title,
  description,
  actions,
}: {
  step: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-row">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            {step}
          </div>
          <h1>{title}</h1>
          {description && <p className="lede">{description}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </header>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="empty-title">{title}</div>
      {children && <p>{children}</p>}
      {action && <div className="mt-16">{action}</div>}
    </div>
  );
}

export interface StepInfo {
  title: string;
  description: string;
  state: "done" | "now" | "todo";
}

export function StepRail({ steps }: { steps: StepInfo[] }) {
  return (
    <ol className="steps" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {steps.map((step, index) => (
        <li
          key={step.title}
          className={`step ${step.state === "now" ? "is-now" : step.state === "done" ? "is-done" : ""}`}
        >
          <span className="step-num" aria-hidden="true">
            {step.state === "done" ? "\u2713" : index + 1}
          </span>
          <div>
            <div className="step-title">
              {step.title}
              {step.state === "now" && <span className="visually-hidden"> (current step)</span>}
            </div>
            <div className="step-desc">{step.description}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ScoreDial({ value, label }: { value: number; label: string }) {
  const tone =
    value >= 75 ? "var(--good)" : value >= 50 ? "var(--warn)" : "var(--bad)";
  return (
    <div
      className="score-dial"
      style={{ ["--value" as string]: value, ["--tone" as string]: tone }}
      role="img"
      aria-label={`${label}: ${value} out of 100`}
    >
      <span className="score-dial-inner">
        <span className="score-dial-value">{value}</span>
        <br />
        <span className="score-dial-label">{label}</span>
      </span>
    </div>
  );
}
