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

/** Ink and accent colours shared by DOCX and PDF. */
export const INK = { r: 0.07, g: 0.08, b: 0.1 };
export const ACCENT = { r: 0.24, g: 0.17, b: 0.85 };
export const MUTED = { r: 0.35, g: 0.37, b: 0.42 };
