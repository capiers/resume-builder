export interface TextLine {
  index: number;
  text: string;
  /** a blank line appeared directly above this line in the source */
  blankBefore: boolean;
}

const BULLET_PREFIX = /^\s*(?:[-*•·▪◦‣–—]|\d{1,2}[.)])\s+/;

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function toLines(normalized: string): TextLine[] {
  const result: TextLine[] = [];
  let blankBefore = true;
  for (const raw of normalized.split("\n")) {
    const text = raw.trim();
    if (!text) {
      blankBefore = true;
      continue;
    }
    result.push({ index: result.length, text, blankBefore });
    blankBefore = false;
  }
  return result;
}

export function stripBulletPrefix(line: string): string {
  return line.replace(BULLET_PREFIX, "").trim();
}

export function isBulletLine(line: string): boolean {
  return BULLET_PREFIX.test(line);
}

const SECTION_KEYWORDS: Array<{ kind: string; patterns: RegExp[] }> = [
  {
    kind: "summary",
    patterns: [/^(professional\s+)?(summary|profile|objective|about( me)?|executive summary)$/i],
  },
  {
    kind: "experience",
    patterns: [
      /^(professional\s+|work\s+|employment\s+|relevant\s+)?(experience|history)$/i,
      /^(work\s+)?history$/i,
      /^career (summary|history)$/i,
    ],
  },
  { kind: "education", patterns: [/^education( and training)?$/i, /^academic background$/i] },
  { kind: "skills", patterns: [/^(technical\s+|core\s+)?(skills|competencies|expertise|technologies)$/i] },
  { kind: "projects", patterns: [/^(selected\s+|key\s+)?projects$/i, /^portfolio$/i] },
  { kind: "certifications", patterns: [/^(certifications?|licenses?)( and certifications)?$/i] },
  { kind: "awards", patterns: [/^(awards?|honors?|achievements?|recognitions?)$/i] },
  { kind: "publications", patterns: [/^(publications?|papers?|patents?|research)$/i] },
  { kind: "languages", patterns: [/^languages$/i] },
];

/**
 * A heading is short, has no sentence-ending punctuation, and either matches a
 * known section keyword or is fully upper-case with few words.
 */
export function detectSectionHeading(line: string): { kind: string; label: string } | null {
  const clean = line.replace(/[:\s]+$/, "").trim();
  if (!clean || clean.length > 60) return null;
  if (/[.!?]$/.test(clean) && clean.split(" ").length > 3) return null;

  for (const entry of SECTION_KEYWORDS) {
    if (entry.patterns.some((p) => p.test(clean))) {
      return { kind: entry.kind, label: clean };
    }
  }

  const words = clean.split(/\s+/);
  const letters = clean.replace(/[^A-Za-z]/g, "");
  const isUpper = letters.length >= 3 && clean === clean.toUpperCase();
  if (isUpper && words.length <= 6 && !/\d/.test(clean)) {
    return { kind: "custom", label: clean };
  }
  return null;
}

const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

export interface DateMatch {
  start: string;
  end: string;
  matched: string;
  startIndex: number;
  endIndex: number;
  raw: string;
}

const YEAR = "(?:19|20)\\d{2}";
// A date token is either "Mon YYYY" or a bare year; the month must stay attached
// to its year or the range separator would be matched inside the month group.
const DATE_TOKEN = `(?:(?:${MONTHS})\\.?\\s*${YEAR}|${YEAR}(?:-\\d{2})?)`;
const DATE_RANGE_RE = new RegExp(
  `(${DATE_TOKEN})\\s*(?:-|to|through|until)\\s*(present|current|now|${DATE_TOKEN})`,
  "i",
);

export function parseDateRange(text: string): DateMatch | null {
  const match = DATE_RANGE_RE.exec(text);
  if (!match) return null;
  const startRaw = match[1] ?? "";
  const endRaw = match[2] ?? "";
  const matched = match[0];
  const startIndex = match.index;
  return {
    start: toYearMonth(startRaw),
    end: /present|current|now/i.test(endRaw) ? "present" : toYearMonth(endRaw),
    matched,
    startIndex,
    endIndex: startIndex + matched.length,
    raw: matched,
  };
}

export function toYearMonth(token: string): string {
  const year = new RegExp(YEAR).exec(token)?.[0] ?? "";
  const monthNames = [
    "jan", "feb", "mar", "apr", "may", "jun",
    "jul", "aug", "sep", "oct", "nov", "dec",
  ];
  const lower = token.toLowerCase();
  const monthIdx = monthNames.findIndex((m) => lower.startsWith(m));
  const slash = /(\d{1,2})\/(\d{4})/.exec(token);
  if (slash) return `${slash[2]}-${(slash[1] ?? "1").padStart(2, "0")}`;
  return monthIdx >= 0 ? `${year}-${String(monthIdx + 1).padStart(2, "0")}` : year;
}

export function rangeToLabel(start: string, end: string): string {
  const fmt = (v: string) => {
    if (v === "present") return "Present";
    const [y, m] = v.split("-");
    if (!m) return y ?? v;
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${names[Number(m) - 1] ?? m} ${y}`;
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

const METRIC_RE =
  /\b\d[\d,.]*\s*(?:%|percent|x|k\b|m\b|bn\b|billion|million|hours?|days?|weeks?|months?|years?|people|engineers|reports|users|customers|clients|requests|calls|transactions|ms|seconds?|gb|tb|pb|million|billion)\b|\$\s?\d|\b\d{2,}\b/i;

export function hasMetric(text: string): boolean {
  return METRIC_RE.test(text);
}

const VAGUE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /^responsible for\b/i, label: "duty-style phrasing instead of an outcome" },
  { re: /\b(helped|assisted)\b/i, label: "contribution level unclear (helped/assisted)" },
  { re: /\bworked on\b/i, label: "outcome not stated (worked on)" },
  { re: /\binvolved in\b/i, label: "role not stated (involved in)" },
  { re: /\bparticipated in\b/i, label: "ownership not stated (participated in)" },
  { re: /\bvarious\b|\bseveral\b|\bmany\b|\bmultiple\b/i, label: "scope stated as vague quantity" },
  { re: /\butili[sz]ed\b/i, label: "passive tool mention" },
];

export function findVagueness(text: string): string[] {
  return VAGUE_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.label);
}

export function sentenceCase(text: string): string {
  const clean = text.trim();
  if (!clean) return clean;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
