import type { ResumeStyle } from "../schemas/tailored";

/**
 * Presentation for each template. Structure never changes — every template is single
 * column, no tables, no text boxes, no icons in the body — because those are the things
 * that break ATS parsers. What differs is typography, heading treatment and spacing.
 *
 * Sizes are half-points for DOCX and points for PDF, so one table serves both.
 */
export interface StyleSpec {
  font: "serif" | "sans";
  /** Half-points in DOCX, points in PDF. */
  nameSize: number;
  headlineSize: number;
  contactSize: number;
  bodySize: number;
  sectionSize: number;
  headingTransform: "upper" | "title";
  /** Rule under section headings. */
  sectionRule: boolean;
  /** Heading drawn in the accent colour rather than ink. */
  accentHeadings: boolean;
  /** Header block centred instead of left-aligned. */
  centeredHeader: boolean;
  spaceBeforeSection: number;
  spaceAfterSection: number;
  lineGap: number;
  bulletIndent: number;
  margin: number;
}

const CLASSIC: StyleSpec = {
  font: "serif",
  nameSize: 40,
  headlineSize: 22,
  contactSize: 19,
  bodySize: 21,
  sectionSize: 22,
  headingTransform: "upper",
  sectionRule: true,
  accentHeadings: false,
  centeredHeader: false,
  spaceBeforeSection: 280,
  spaceAfterSection: 90,
  lineGap: 0,
  bulletIndent: 0,
  margin: 56,
};

const MODERN: StyleSpec = {
  font: "sans",
  nameSize: 44,
  headlineSize: 23,
  contactSize: 19,
  bodySize: 21,
  sectionSize: 22,
  headingTransform: "upper",
  sectionRule: false,
  accentHeadings: true,
  centeredHeader: false,
  spaceBeforeSection: 300,
  spaceAfterSection: 110,
  lineGap: 2,
  bulletIndent: 0,
  margin: 54,
};

const EXECUTIVE: StyleSpec = {
  font: "serif",
  nameSize: 46,
  headlineSize: 24,
  contactSize: 19,
  bodySize: 21,
  sectionSize: 23,
  headingTransform: "title",
  sectionRule: true,
  accentHeadings: false,
  centeredHeader: true,
  spaceBeforeSection: 320,
  spaceAfterSection: 100,
  lineGap: 1,
  bulletIndent: 0,
  margin: 60,
};

const COMPACT: StyleSpec = {
  font: "sans",
  nameSize: 36,
  headlineSize: 21,
  contactSize: 18,
  bodySize: 20,
  sectionSize: 21,
  headingTransform: "upper",
  sectionRule: true,
  accentHeadings: false,
  centeredHeader: false,
  spaceBeforeSection: 180,
  spaceAfterSection: 60,
  lineGap: -1,
  bulletIndent: 0,
  margin: 46,
};

export const STYLES: Record<ResumeStyle, StyleSpec> = {
  classic: CLASSIC,
  modern: MODERN,
  executive: EXECUTIVE,
  compact: COMPACT,
};

export function styleFor(style: ResumeStyle | undefined): StyleSpec {
  return STYLES[style ?? "classic"] ?? CLASSIC;
}

/**
 * Apply the user's own typography choices on top of a template.
 *
 * Only presentation values change, so a resume can be made denser or recoloured without any
 * risk of altering which facts it contains. Clamping happens in the schema; the maths here
 * keeps spacing from collapsing to zero.
 */
export function styleWithOverrides(
  style: ResumeStyle | undefined,
  overrides: { accent?: string | null; density?: "tight" | "normal" | "airy"; fontScale?: number } = {},
): StyleSpec {
  const base = styleFor(style);
  const scale = overrides.fontScale ?? 1;
  const density = overrides.density ?? "normal";
  const densityFactor = density === "tight" ? 0.72 : density === "airy" ? 1.35 : 1;
  const round = (n: number) => Math.max(1, Math.round(n));
  return {
    ...base,
    nameSize: round(base.nameSize * scale),
    headlineSize: round(base.headlineSize * scale),
    contactSize: round(base.contactSize * scale),
    bodySize: round(base.bodySize * scale),
    sectionSize: round(base.sectionSize * scale),
    spaceBeforeSection: round(base.spaceBeforeSection * densityFactor),
    spaceAfterSection: round(base.spaceAfterSection * densityFactor),
    lineGap: Math.round(base.lineGap * densityFactor),
    // A colour the user picked must actually appear in the file. Without this the accent
    // only affected templates that already colour their headings, so the preview showed
    // colour while Classic, Executive and Compact exported in plain ink.
    accentHeadings: overrides.accent ? true : base.accentHeadings,
  };
}

/** Parse "#3c2bd9" into 0-1 RGB, falling back to the template accent. */
export function parseAccent(hex: string | null | undefined): { r: number; g: number; b: number } {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return ACCENT;
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
  };
}

/** The same accent without the leading "#", for DOCX. */
export function accentHex(hex: string | null | undefined): string {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return "3C2BD9";
  return hex.slice(1).toUpperCase();
}

/** Ink and accent colours shared by DOCX and PDF. */
export const INK = { r: 0.07, g: 0.08, b: 0.1 };
export const ACCENT = { r: 0.24, g: 0.17, b: 0.85 };
export const MUTED = { r: 0.35, g: 0.37, b: 0.42 };
