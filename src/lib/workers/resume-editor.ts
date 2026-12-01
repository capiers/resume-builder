import { z } from "zod";
import {
  TailoredResumeSchema,
  type ProvenanceMapEntry,
  type TailoredBullet,
  type TailoredResume,
} from "../schemas/tailored";
import type { Provenance } from "../schemas/provenance";
import { hasPlaceholders } from "../privacy/redact";

/**
 * Manual editing of a finished resume.
 *
 * The central rule: when a person rewrites a line, that wording is **their own
 * statement**, not the model's. So an edited line gets a `user_answer` provenance record
 * holding the new text verbatim, and its grounding passes by construction — the quote
 * matches the line exactly. This keeps the audit trail truthful: the app still never
 * originates a claim, and the provenance tab says plainly that the user wrote this line.
 *
 * Editing therefore cannot introduce fabrication by the app. It can let a user assert
 * something false, which is inherent to letting them type, and is why the UI labels
 * edited lines and keeps the original in the audit trail.
 */

/**
 * A partial edit. Fields that are absent mean "leave alone"; an empty **string** means the
 * user deliberately cleared it. Defaulting to "" instead would let a client that omits a
 * field silently wipe the summary or headline.
 */
export const ResumeEditSchema = z.object({
  summary: z.string().optional(),
  identity: z
    .object({
      name: z.string().optional(),
      headline: z.string().optional(),
    })
    .optional(),
  roles: z
    .array(
      z.object({
        /** The role this edit applies to. */
        sourceRoleId: z.string(),
        title: z.string().optional(),
        organization: z.string().optional(),
        location: z.string().optional(),
        dates: z.string().optional(),
        bullets: z
          .array(
            z.object({
              /** Existing bullet id, or omitted for a bullet the user added. */
              id: z.string().optional(),
              text: z.string(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  skills: z.array(z.string()).optional(),
  extras: z
    .object({
      projects: z.array(z.string()).optional(),
      awards: z.array(z.string()).optional(),
      publications: z.array(z.string()).optional(),
      languages: z.array(z.string()).optional(),
    })
    .optional(),
  /** Sections the user has edited directly, which have no per-line provenance of their own. */
  education: z.array(z.string()).optional(),
  certifications: z.array(z.string()).optional(),

  // ---- layout, all of which is presentation only -------------------------
  sectionOrder: z.array(z.string()).optional(),
  customSections: z
    .array(z.object({ id: z.string(), title: z.string().min(1), items: z.array(z.string()) }))
    .optional(),
  sectionTitles: z.record(z.string()).optional(),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour such as #3c2bd9")
    .nullable()
    .optional(),
  density: z.enum(["tight", "normal", "airy"]).optional(),
  fontScale: z.number().min(0.85).max(1.15).optional(),
});
export type ResumeEdit = z.infer<typeof ResumeEditSchema>;

/**
 * A fully populated edit, as the editor form holds it. Every field is present, so the form
 * can bind to it directly; `CompleteEdit` is a valid `ResumeEdit`.
 */
export interface ResumeEditDraft {
  summary: string;
  identity: { name: string; headline: string };
  skills: string[];
  education: string[];
  certifications: string[];
  extras: {
    projects: string[];
    awards: string[];
    publications: string[];
    languages: string[];
  };
  roles: Array<{
    sourceRoleId: string;
    title: string;
    organization: string;
    location: string;
    dates: string;
    bullets: Array<{ id?: string; text: string }>;
  }>;
  // ---- layout, mirrored straight onto the resume --------------------------
  sectionOrder: string[];
  customSections: Array<{ id: string; title: string; items: string[] }>;
  sectionTitles: Record<string, string>;
  accent: string | null;
  density: "tight" | "normal" | "airy";
  fontScale: number;
}

/** Build a draft from a saved resume. */
export function draftFromResume(resume: TailoredResume): ResumeEditDraft {
  return {
    identity: { name: resume.identity.name, headline: resume.identity.headline },
    summary: resume.summary.text,
    skills: [...resume.skills],
    education: [...resume.education],
    certifications: [...resume.certifications],
    extras: {
      projects: [...resume.extras.projects],
      awards: [...resume.extras.awards],
      publications: [...resume.extras.publications],
      languages: [...resume.extras.languages],
    },
    roles: resume.roles.map((role) => ({
      sourceRoleId: role.sourceRoleId,
      title: role.title,
      organization: role.organization,
      location: role.location ?? "",
      dates: role.dates ?? "",
      bullets: role.bullets.map((bullet) => ({ id: bullet.id, text: bullet.text })),
    })),
    sectionOrder: [...(resume.sectionOrder ?? [])],
    customSections: (resume.customSections ?? []).map((section) => ({ ...section, items: [...section.items] })),
    sectionTitles: { ...(resume.sectionTitles ?? {}) },
    accent: resume.accent ?? null,
    density: resume.density ?? "normal",
    fontScale: resume.fontScale ?? 1,
  };
}

export interface EditResult {
  resume: TailoredResume;
  provenanceMap: ProvenanceMapEntry[];
  /** How many lines the user changed, for the confirmation message. */
  changed: number;
  /** Lines the user blanked, which are removed rather than left as empty bullets. */
  removed: number;
  /** Bullet lines whose wording came from the user rather than the model. */
  editedCount: number;
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Apply a user's edits to a tailored resume.
 *
 * Pure: takes a resume, returns a new one. The caller persists it, so a failed save can
 * never leave the stored workspace half-edited.
 */
export function applyResumeEdits(input: {
  resume: TailoredResume;
  provenanceMap: ProvenanceMapEntry[];
  edit: ResumeEdit;
}): EditResult {
  const edit = ResumeEditSchema.parse(input.edit);
  const resume: TailoredResume = structuredClone(input.resume);
  const map: ProvenanceMapEntry[] = structuredClone(input.provenanceMap);

  let changed = 0;
  let removed = 0;
  // Every user-authored quote lives in one synthetic record per distinct sentence, so a
  // repeated edit does not accumulate junk.
  const userQuotes = new Map<string, Provenance>();

  function citeAsUser(quote: string, ref: string): string {
    const key = normalise(quote);
    const existing = userQuotes.get(key);
    if (existing) return existing.id;
    const record: Provenance = {
      id: `pv-edit-${userQuotes.size + 1}`,
      sourceType: "user_answer",
      sourceRef: ref,
      quote,
      confidence: 1,
    };
    userQuotes.set(key, record);
    return record.id;
  }

  // ---- identity ---------------------------------------------------------
  // Only touch a field that was actually supplied.
  if (edit.identity?.name !== undefined) {
    const nextName = edit.identity.name.trim();
    if (nextName && nextName !== resume.identity.name) {
      resume.identity.name = nextName;
      changed += 1;
    }
  }
  if (edit.identity?.headline !== undefined) {
    const nextHeadline = edit.identity.headline.trim();
    if (nextHeadline !== resume.identity.headline) {
      resume.identity.headline = nextHeadline;
      changed += 1;
    }
  }

  // ---- summary ----------------------------------------------------------
  if (edit.summary !== undefined) {
    const nextSummary = edit.summary.trim();
    if (nextSummary !== resume.summary.text.trim()) {
      changed += 1;
      if (!nextSummary) {
        removed += 1;
        resume.summary = { text: "", provenanceIds: [] };
        const entry = map.find((e) => e.lineId === "summary");
        if (entry) {
          entry.text = "";
          entry.provenance = [];
        }
      } else {
        const provId = citeAsUser(nextSummary, "edit:summary");
        resume.summary = { text: nextSummary, provenanceIds: [provId] };
        const existing = map.find((e) => e.lineId === "summary");
        if (existing) {
          existing.text = nextSummary;
          existing.provenance = [{ id: provId, sourceType: "user_answer", sourceRef: "edit:summary", quote: nextSummary }];
        } else {
          map.push({
            lineId: "summary",
            text: nextSummary,
            provenance: [{ id: provId, sourceType: "user_answer", sourceRef: "edit:summary", quote: nextSummary }],
            requirementIds: [],
          });
        }
      }
    }
  }

  // ---- roles ------------------------------------------------------------
  for (const roleEdit of edit.roles ?? []) {
    const role = resume.roles.find((r) => r.sourceRoleId === roleEdit.sourceRoleId);
    if (!role) continue;

    if (roleEdit.title !== undefined && roleEdit.title.trim() !== role.title) {
      role.title = roleEdit.title.trim();
      role.edited = true;
      changed += 1;
    }
    if (roleEdit.organization !== undefined && roleEdit.organization.trim() !== role.organization) {
      role.organization = roleEdit.organization.trim();
      role.edited = true;
      changed += 1;
    }
    if (roleEdit.location !== undefined && roleEdit.location.trim() !== (role.location ?? "")) {
      role.location = roleEdit.location.trim() || undefined;
      role.edited = true;
      changed += 1;
    }
    if (roleEdit.dates !== undefined && roleEdit.dates.trim() !== (role.dates ?? "")) {
      role.dates = roleEdit.dates.trim() || undefined;
      role.edited = true;
      changed += 1;
    }

    // Header edits get their own provenance record too: a changed title or employer is a
    // claim the user made, so it deserves an audit entry like any other line.
    if (role.edited) {
      const headerText = [role.title, role.organization, role.dates, role.location].filter(Boolean).join(" · ");
      if (headerText) {
        const provId = citeAsUser(headerText, `edit:${role.sourceRoleId}:header`);
        role.provenanceIds = [...new Set([...(role.provenanceIds ?? []), provId])];
        const headerLineId = `${role.sourceRoleId}.header`;
        const entry = map.find((e) => e.lineId === headerLineId);
        if (entry) {
          entry.text = headerText;
          if (!entry.provenance.some((p) => p.id === provId)) {
            entry.provenance = [...entry.provenance, { id: provId, sourceType: "user_answer", sourceRef: `edit:${role.sourceRoleId}`, quote: headerText }];
          }
        } else {
          map.push({
            lineId: headerLineId,
            text: headerText,
            provenance: [{ id: provId, sourceType: "user_answer", sourceRef: `edit:${role.sourceRoleId}`, quote: headerText }],
            requirementIds: [],
          });
        }
      }
    }

    // Bullets are only touched when supplied: a header-only edit must not delete them.
    if (roleEdit.bullets === undefined) continue;
    const nextBullets: TailoredBullet[] = [];
    roleEdit.bullets.forEach((incoming, index) => {
      const text = incoming.text.trim();
      const existing = incoming.id ? role.bullets.find((b) => b.id === incoming.id) : undefined;

      if (!text) {
        // Blanked: remove the line rather than shipping an empty bullet.
        if (existing) removed += 1;
        changed += 1;
        return;
      }

      if (existing && normalise(existing.text) === normalise(text) && existing.text === text) {
        nextBullets.push(existing);
        return;
      }

      changed += 1;
      const provId = citeAsUser(text, `edit:${role.sourceRoleId}:bullet${index + 1}`);
      const bulletId = existing?.id ?? `${role.sourceRoleId}.edit${nextBullets.length + 1}`;
      const bullet: TailoredBullet = {
        id: bulletId,
        text,
        // An edited line still credits the profile bullet it grew out of. A line the user
        // added from nothing has no profile source, so it cites itself: the truth is that
        // the user is the only source, and the `edited` flag plus the user_answer
        // provenance record say so explicitly.
        sourceBulletIds: existing?.sourceBulletIds ?? [bulletId],
        // The user's wording is added to the provenance, not swapped in. Keeping the
        // original quote means a number the model legitimately carried (and which the
        // summary may still cite) stays resolvable, and the audit trail shows both.
        provenanceIds: [...new Set([...(existing?.provenanceIds ?? []), provId])],
        requirementIds: existing?.requirementIds ?? [],
        edited: true,
      };
      nextBullets.push(bullet);

      const entry = map.find((e) => e.lineId === bullet.id);
      const provenance = [{ id: provId, sourceType: "user_answer", sourceRef: `edit:${role.sourceRoleId}`, quote: text }];
      if (entry) {
        entry.text = text;
        // Keep any earlier quotes so the line's full history survives the edit.
        if (!entry.provenance.some((p) => p.id === provId)) entry.provenance = [...entry.provenance, ...provenance];
      } else {
        map.push({ lineId: bullet.id, text, provenance, requirementIds: bullet.requirementIds });
      }
    });
    role.bullets = nextBullets;
  }

  // ---- skills and extras ------------------------------------------------
  // ---- content sections the user can edit directly ----------------------
  // These have no per-line provenance of their own in the build, so a section the user
  // changed gets one user_answer record citing what they wrote. Without this the Provenance
  // tab would show wording it could not account for.
  const userSectionEntries: ProvenanceMapEntry[] = [];
  function recordSection(lineId: string, items: string[]) {
    if (!items.length) return;
    const quotes = items.map((item) => ({
      id: citeAsUser(item, `edit:${lineId}`),
      sourceType: "user_answer",
      sourceRef: `edit:${lineId}`,
      quote: item,
    }));
    userSectionEntries.push({
      lineId,
      text: items.join(" · "),
      provenance: quotes,
      requirementIds: [],
    });
  }

  if (edit.skills) {
    const cleaned = [...new Set(edit.skills.map((s) => s.trim()).filter(Boolean))];
    if (cleaned.join("|") !== resume.skills.join("|")) {
      resume.skills = cleaned;
      changed += 1;
      recordSection("section:skills", cleaned);
    }
  }
  if (edit.extras) {
    for (const key of ["projects", "awards", "publications", "languages"] as const) {
      const incoming = edit.extras[key];
      if (!incoming) continue;
      const cleaned = incoming.map((s) => s.trim()).filter(Boolean);
      if (cleaned.join("|") !== resume.extras[key].join("|")) {
        resume.extras[key] = cleaned;
        changed += 1;
        recordSection(`section:${key}`, cleaned);
      }
    }
  }
  if (edit.education) {
    const cleaned = edit.education.map((s) => s.trim()).filter(Boolean);
    if (cleaned.join("|") !== resume.education.join("|")) {
      resume.education = cleaned;
      changed += 1;
      recordSection("section:education", cleaned);
    }
  }
  if (edit.certifications) {
    const cleaned = edit.certifications.map((s) => s.trim()).filter(Boolean);
    if (cleaned.join("|") !== resume.certifications.join("|")) {
      resume.certifications = cleaned;
      changed += 1;
      recordSection("section:certifications", cleaned);
    }
  }

  // ---- layout -----------------------------------------------------------
  // Presentation only: none of this changes which claims the document makes, so it carries
  // no provenance and is not counted as a "change" the user made to their wording.
  if (edit.sectionOrder) {
    const cleaned = edit.sectionOrder.filter((s) => typeof s === "string" && s.trim());
    if (cleaned.join("|") !== (resume.sectionOrder ?? []).join("|")) resume.sectionOrder = cleaned;
  }
  if (edit.customSections) {
    const cleaned = edit.customSections
      .map((section, index) => ({
        id: section.id || `custom-${index + 1}`,
        title: section.title.trim(),
        items: section.items.map((i) => i.trim()).filter(Boolean),
      }))
      .filter((section) => section.title && section.items.length > 0);
    if (JSON.stringify(cleaned) !== JSON.stringify(resume.customSections ?? [])) {
      resume.customSections = cleaned;
    }
  }
  if (edit.sectionTitles) {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of Object.entries(edit.sectionTitles)) {
      if (typeof value === "string" && value.trim()) cleaned[key] = value.trim();
    }
    resume.sectionTitles = cleaned;
  }
  if (edit.accent !== undefined) resume.accent = edit.accent;
  if (edit.density !== undefined) resume.density = edit.density;
  if (edit.fontScale !== undefined) resume.fontScale = edit.fontScale;

  // Omission counts are a fact about the build, not about the edit: they record what the
  // page budget left out of the profile. Recomputing them from the visible bullet count
  // would under-report as soon as the user adds a line of their own, so they are left as
  // the build recorded them.

  // Drop provenance entries for lines that no longer exist. The Provenance tab promises
  // to list the lines in this resume, so a deleted bullet must not linger there. The fact
  // that it was deleted is recorded in the notes instead.
  const liveIds = new Set<string>(["summary"]);
  for (const role of resume.roles) {
    liveIds.add(`${role.sourceRoleId}.header`);
    for (const bullet of role.bullets) liveIds.add(bullet.id);
  }
  // Section-level records are keyed by the section, not a line, so they are kept as a
  // group. A record from an earlier save must survive a later edit that touches a different
  // section, or the audit trail would lose the quote for wording the user really did write.
  // This edit's own records replace any older record for the same section.
  const currentSectionIds = new Set(userSectionEntries.map((entry) => entry.lineId));
  const prunedMap = map
    .filter(
      (entry) =>
        (liveIds.has(entry.lineId) || entry.lineId.startsWith("section:")) && !currentSectionIds.has(entry.lineId),
    )
    .concat(userSectionEntries);

  if (changed > 0) {
    resume.notes = [
      ...resume.notes.filter((n) => !/^Edited by you/.test(n)),
      `Edited by you: ${changed} change${changed === 1 ? "" : "s"}${removed > 0 ? `, ${removed} line${removed === 1 ? "" : "s"} removed` : ""}. These are your words, not the model's.`,
    ];
  }

  const parsed = TailoredResumeSchema.parse(resume);
  const editedCount = resume.roles.reduce((n, r) => n + r.bullets.filter((b) => b.edited).length, 0);
  return { resume: parsed, provenanceMap: prunedMap, changed, removed, editedCount };
}

/** True when a restored or edited resume still contains redaction placeholders. */
export function resumeLooksRedacted(resume: TailoredResume): boolean {
  const parts = [
    resume.summary.text,
    ...resume.roles.flatMap((r) => r.bullets.map((b) => b.text)),
  ];
  return parts.some((p) => hasPlaceholders(p));
}
