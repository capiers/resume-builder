import type { ResumeSectionKey, TailoredResume } from "../schemas/tailored";
import { SECTION_TITLES } from "../schemas/tailored";

/**
 * One description of the document, shared by every renderer and the on-screen preview.
 *
 * Before this existed, Markdown, plain text, DOCX and PDF each walked the resume in their
 * own hard-coded order. That meant the editor could not reorder anything, a section added
 * by hand could not appear, and the preview could disagree with the exported file. A single
 * plan removes the possibility of the four formats drifting apart, so what the user arranges
 * in the editor is what every export prints.
 *
 * Grounding is unaffected: this decides *order and presentation*, never which facts exist.
 */

export type Block =
  | { kind: "summary"; key: string; title: string; text: string }
  | { kind: "skills"; key: string; title: string; items: string[] }
  /** Inline list: education and languages read best as "a, b, c" rather than bullets. */
  | { kind: "inline"; key: string; title: string; items: string[] }
  | { kind: "bullets"; key: string; title: string; items: string[] }
  | {
      kind: "experience";
      key: string;
      title: string;
      roles: Array<{
        id: string;
        title: string;
        organization: string;
        location?: string;
        dates?: string;
        bullets: Array<{ id: string; text: string; edited: boolean }>;
      }>;
    };

export interface RenderPlan {
  name: string;
  headline: string;
  contact: string[];
  blocks: Block[];
  /**
   * Sections that hold content but are not in the order, so the UI can offer them back.
   * Standard sections appear by key; custom sections by `custom:<id>`.
   */
  hidden: string[];
}

const INLINE_SECTIONS: ResumeSectionKey[] = ["education", "languages"];

function itemsFor(resume: TailoredResume, key: ResumeSectionKey): string[] {
  switch (key) {
    case "skills":
      return resume.skills;
    case "education":
      return resume.education;
    case "certifications":
      return resume.certifications;
    case "projects":
      return resume.extras.projects;
    case "awards":
      return resume.extras.awards;
    case "publications":
      return resume.extras.publications;
    case "languages":
      return resume.extras.languages;
    default:
      return [];
  }
}

/** Heading wording: the user's override wins, then the standard title. */
export function sectionTitle(resume: TailoredResume, key: string): string {
  const override = resume.sectionTitles?.[key];
  if (override && override.trim()) return override.trim();
  return SECTION_TITLES[key as ResumeSectionKey] ?? key;
}

/** The order used when a resume predates user-controlled sections, or has no order yet. */
export const DEFAULT_SECTION_ORDER: string[] = [
  "summary",
  "skills",
  "experience",
  "education",
  "certifications",
  "projects",
  "awards",
  "publications",
  "languages",
];

/**
 * Build the printable document. Sections appear in the user's order; a section with no
 * content is skipped so the page never shows an empty heading.
 */
export function planResume(resume: TailoredResume): RenderPlan {
  // A resume stored before this feature existed has no order. Falling back to the standard
  // order keeps it printing exactly as before rather than rendering an empty page.
  const order = Array.isArray(resume.sectionOrder) ? resume.sectionOrder : DEFAULT_SECTION_ORDER;
  const custom = resume.customSections ?? [];
  const blocks: Block[] = [];
  const seen = new Set<string>();

  for (const entry of order) {
    if (seen.has(entry)) continue;
    seen.add(entry);

    // Custom sections live in the same order list. Accept both the bare id and the
    // "custom:<id>" form, so a caller cannot silently mis-key and lose the section.
    const customSection = custom.find((c) => `custom:${c.id}` === entry || c.id === entry);
    if (customSection) {
      const items = customSection.items.filter((i) => i.trim());
      if (items.length) {
        blocks.push({
          kind: "bullets",
          key: `custom:${customSection.id}`,
          title: customSection.title || "Section",
          items,
        });
      }
      continue;
    }

    const key = entry as ResumeSectionKey;

    if (key === "summary") {
      const text = resume.summary.text.trim();
      if (text) blocks.push({ kind: "summary", key, title: sectionTitle(resume, key), text });
      continue;
    }

    if (key === "experience") {
      if (!resume.roles.length) continue;
      blocks.push({
        kind: "experience",
        key,
        title: sectionTitle(resume, key),
        roles: resume.roles.map((role) => ({
          id: role.sourceRoleId,
          title: role.title,
          organization: role.organization,
          location: role.location,
          dates: role.dates,
          bullets: role.bullets.map((b) => ({ id: b.id, text: b.text, edited: b.edited })),
        })),
      });
      continue;
    }

    if (key === "skills") {
      const items = itemsFor(resume, key).filter((i) => i.trim());
      if (items.length) blocks.push({ kind: "skills", key, title: sectionTitle(resume, key), items });
      continue;
    }

    // Every remaining section is list-shaped. Reading them through one branch means a section
    // added to the schema cannot be silently skipped here — which is how certifications went
    // missing after the editor made them editable.
    const items = itemsFor(resume, key).filter((i) => i.trim());
    if (!items.length) continue;
    blocks.push(
      INLINE_SECTIONS.includes(key)
        ? { kind: "inline", key, title: sectionTitle(resume, key), items }
        : { kind: "bullets", key, title: sectionTitle(resume, key), items },
    );
  }

  // A section the user removed from the order, or one that arrived after the order was
  // saved, must not vanish without a word: report it so the editor can offer it back. Custom
  // sections are titleless in the enum, so they are checked by their own id here too.
  const hiddenCustom = custom.filter(
    (section) => section.items.some((i) => i.trim()) && !order.some((entry) => entry === `custom:${section.id}` || entry === section.id),
  );
  const hidden = [
    ...(Object.keys(SECTION_TITLES) as ResumeSectionKey[]).filter((key) => {
      if (order.includes(key)) return false;
      if (key === "summary") return Boolean(resume.summary.text.trim());
      if (key === "experience") return resume.roles.length > 0;
      return itemsFor(resume, key).some((i) => i.trim());
    }),
    // Reported by the key the layout uses, so the caller can put it back.
    ...hiddenCustom.map((section) => `custom:${section.id}`),
  ];

  return {
    name: resume.identity.name,
    headline: resume.identity.headline,
    contact: [resume.identity.email, resume.identity.phone, resume.identity.location, ...resume.identity.links].filter(
      Boolean,
    ),
    blocks,
    hidden,
  };
}

/** Section keys that currently hold content, for the editor's "add section" menu. */
export function availableSections(resume: TailoredResume): ResumeSectionKey[] {
  return (Object.keys(SECTION_TITLES) as ResumeSectionKey[]).filter((key) => {
    if (key === "summary") return Boolean(resume.summary.text.trim());
    if (key === "experience") return resume.roles.length > 0;
    return itemsFor(resume, key).some((i) => i.trim());
  });
}

/** Sections with content that are currently NOT printed, so they can be restored. */
export function hiddenSections(resume: TailoredResume): string[] {
  return planResume(resume).hidden;
}
