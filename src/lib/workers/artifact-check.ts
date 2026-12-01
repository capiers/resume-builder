import type { ProvenanceMapEntry, TailoredResume } from "../schemas/tailored";
import { assertGrounded, numbersIn } from "./resume-tailor";

export interface ArtifactCheck {
  ok: boolean;
  findings: Array<{ severity: "critical" | "high" | "medium"; finding: string }>;
  checkedLines: number;
}

/**
 * resume_critic pass over the generated artifact (not the profile).
 *
 * A model-written line is allowed to rephrase, so this check is evidence-based: every
 * number must appear in a real source quote with its unit, provenance must resolve, and
 * the document must stay ATS-readable. `strict` restores the word-for-word check, which
 * is right for the deterministic tailor where wording is copied rather than rewritten.
 */
export function verifyArtifact(
  resume: TailoredResume,
  provenanceMap: ProvenanceMapEntry[],
  options: { strict?: boolean } = {},
): ArtifactCheck {
  const strict = options.strict ?? false;
  const findings: ArtifactCheck["findings"] = [];
  const byLine = new Map(provenanceMap.map((entry) => [entry.lineId, entry]));
  // A summary is assembled from several sources, so validate its numbers against the
  // whole profile rather than requiring one quote to contain every sentence.
  const allNumbers = new Set(provenanceMap.flatMap((e) => e.provenance.flatMap((p) => numbersIn(p.quote))));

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
      if (strict) {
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
        continue;
      }
      // Rephrasing is permitted, but a number that is not in the cited source is not.
      const sourceNumbers = new Set(entry.provenance.flatMap((p) => numbersIn(p.quote)));
      const invented = numbersIn(bullet.text).filter((n) => !sourceNumbers.has(n));
      if (invented.length > 0) {
        findings.push({
          severity: "critical",
          finding: `Line ${bullet.id} introduces ${invented.join(", ")}, which is not in its source.`,
        });
      }
    }
  }

  if (resume.summary.text) {
    if (resume.summary.provenanceIds.length === 0) {
      findings.push({ severity: "high", finding: "The summary has no provenance and must not ship." });
    } else {
      const invented = numbersIn(resume.summary.text).filter((n) => !allNumbers.has(n));
      if (invented.length > 0) {
        findings.push({
          severity: "high",
          finding: `The summary introduces ${invented.join(", ")}, which is not in your profile.`,
        });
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
