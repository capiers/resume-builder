"use client";

import { api } from "./client";
import type { CandidateProfile, OpenQuestion } from "@/lib/schemas/profile";

/** What the parser found, shown before anything is saved. */
export interface IngestPreview {
  sourceLabel: string;
  diagnostics: string[];
  sections: Array<{ kind: string; label: string }>;
  unparsedLines: string[];
  roleCount: number;
  /** What a profile made from this file would be called. */
  suggestedName: string;
  identity?: { name: string; headline: string; email: string; phone: string };
  counts: { roles: number; bullets: number; skills: number; education: number };
}

export interface IngestResponse {
  ok: boolean;
  /** Read but not saved, because no profile was open. The caller offers to create one. */
  needsProfile?: boolean;
  /** The resume names someone other than the open profile. Nothing was written. */
  needsIdentityChoice?: boolean;
  existingProfile?: { id: string; name: string };
  detectedName?: string;
  profile?: CandidateProfile;
  questions?: OpenQuestion[];
  preview?: IngestPreview;
  parsed?: IngestPreview;
}

/**
 * Send a resume to the ingest route.
 *
 * Extracted so every screen that accepts a resume makes the same request: a file goes up as a
 * form, pasted text as JSON, and the person question travels in a header rather than the body
 * so it reads the same whether or not there is a file.
 */
export async function postResume(input: {
  file?: File | null;
  text?: string;
  intent?: "new" | "existing";
  /** "preview" reads the document without writing to any profile. */
  mode?: "preview";
}): Promise<IngestResponse> {
  const headers: Record<string, string> = {};
  if (input.intent) headers["x-import-intent"] = input.intent;
  if (input.mode) headers["x-import-mode"] = input.mode;

  if (input.file) {
    const form = new FormData();
    form.append("file", input.file);
    return api<IngestResponse>("/api/ingest", { method: "POST", headers, body: form });
  }

  return api<IngestResponse>("/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ text: input.text ?? "" }),
  });
}

/** The response in one shape, whether it was saved or is still only a preview. */
export interface IntakeView {
  name: string;
  headline: string;
  email: string;
  phone: string;
  roles: number;
  skills: number;
  evidence: number;
  sections: Array<{ kind: string; label: string }>;
  unparsedLines: string[];
  diagnostics: string[];
  roleCount: number;
  saved: boolean;
}

export function toIntakeView(result: IngestResponse | null): IntakeView | null {
  if (!result) return null;
  return {
    name: result.profile?.identity.name ?? result.preview?.identity?.name ?? "",
    headline: result.profile?.identity.headline ?? result.preview?.identity?.headline ?? "",
    email: result.profile?.identity.email ?? result.preview?.identity?.email ?? "",
    phone: result.profile?.identity.phone ?? result.preview?.identity?.phone ?? "",
    roles: result.profile?.roles.length ?? result.preview?.counts.roles ?? 0,
    skills: result.profile?.skills.length ?? result.preview?.counts.skills ?? 0,
    evidence: result.profile?.provenance.length ?? 0,
    sections: result.preview?.sections ?? result.parsed?.sections ?? [],
    unparsedLines: result.preview?.unparsedLines ?? result.parsed?.unparsedLines ?? [],
    diagnostics: result.preview?.diagnostics ?? result.parsed?.diagnostics ?? [],
    roleCount: result.preview?.roleCount ?? result.parsed?.roleCount ?? 0,
    saved: Boolean(result.profile),
  };
}
