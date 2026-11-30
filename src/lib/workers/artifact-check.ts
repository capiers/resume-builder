import type { ProvenanceMapEntry, TailoredResume } from "../schemas/tailored";
import { assertGrounded } from "./resume-tailor";

export interface ArtifactCheck {
  ok: boolean;
  findings: Array<{ severity: "critical" | "high" | "medium"; finding: string }>;
  checkedLines: number;
}

/**
 * resume_critic pass over the generated artifact (not the profile). It re-runs the
 * grounding guard against each line's recorded source quotes, so a line whose text
 * drifted from its provenance is caught here even if the tailor let it through.
 */
export function verifyArtifact(resume: TailoredResume, provenanceMap: ProvenanceMapEntry[]): ArtifactCheck {
  const findings: ArtifactCheck["findings"] = [];
  const byLine = new Map(provenanceMap.map((entry) => [entry.lineId, entry]));

  let checkedLines = 0;
  for (const role of resume.roles) {
    for (const bullet of role.bullets) {
      checkedLines += 1;
      if (bullet.provenanceIds.length === 0) {
        findings.push({
          severity: "critical",
          finding: `Line ${bullet.id} has no provenance and must not ship.`,
        });
        continue;
      }
      const entry = byLine.get(bullet.id);
      if (!entry || entry.provenance.length === 0) {
        findings.push({
          severity: "critical",
          finding: `Line ${bullet.id} claims provenance but no source quote could be resolved.`,
        });
        continue;
      }
      const guard = assertGrounded(
        { text: bullet.text, provenanceIds: bullet.provenanceIds },
        entry.provenance.map((p) => p.quote),
      );
      if (!guard.ok) {
        findings.push({
          severity: "critical",
          finding: `Line ${bullet.id} does not match its source quote (${
            [...guard.offending, ...guard.unsupportedWords].join(", ") || "no provenance"
          }).`,
        });
      }
    }
  }

  if (resume.summary.text) {
    if (resume.summary.provenanceIds.length === 0) {
      findings.push({ severity: "high", finding: "The summary has no provenance and must not ship." });
    } else {
      const byId = new Map(provenanceMap.flatMap((e) => e.provenance).map((p) => [p.id, p]));
      const quotes = resume.summary.provenanceIds
        .map((id) => byId.get(id)?.quote)
        .filter((q): q is string => Boolean(q));
      if (quotes.length === 0) {
        findings.push({ severity: "high", finding: "The summary references provenance that cannot be resolved." });
      }
    }
  }

  if (resume.roles.length === 0) {
    findings.push({
      severity: "critical",
      finding: "No experience section was produced; nothing on this resume has been verified against evidence.",
    });
  }
  if (checkedLines === 0) {
    findings.push({ severity: "critical", finding: "The resume contains no bullet lines." });
  }
  if (!resume.identity.email) {
    findings.push({ severity: "medium", finding: "No email address; some ATS parsers reject the file." });
  }
  if (resume.skills.length === 0) {
    findings.push({ severity: "medium", finding: "No skills section; keyword matching will undercount this resume." });
  }
  for (const role of resume.roles) {
    if (!role.dates) {
      findings.push({ severity: "medium", finding: `Role "${role.title}" has no dates.` });
    }
  }

  return {
    ok: findings.every((f) => f.severity !== "critical" && f.severity !== "high"),
    findings,
    checkedLines,
  };
}
