export interface TextLine {
  index: number;
  text: string;
  /** a blank line appeared directly above this line in the source */
  blankBefore: boolean;
}

/**
 * Bullet markers, with or without a trailing space. A Markdown list item is "- text" but
 * a pasted web page often gives "-text", and requiring the space silently turned every
 * bullet into body text.
 */
/**
 * Bullet markers. Symbol bullets and Markdown allow no space after the marker; a numeric
 * marker needs one, so a line starting "2021. Led the migration" keeps its year.
 */
const BULLET_PREFIX = /^\s*(?:[-*•·▪◦‣]\s*|\d{1,2}[.)]\s+)/;

/** Markdown heading / emphasis markers, stripped so "### Staff Engineer" reads as a title. */
const MARKDOWN_PREFIX = /^\s*(?:#{1,6}\s*|>\s*|\*\*|__)/;
const MARKDOWN_SUFFIX = /(?:\*\*|__)\s*$/;

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    // Normalise every dash-like character, including the ones Word inserts.
    .replace(/[\u2013\u2014\u2012\u2212]/g, "-")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Remove Markdown decoration from one line while keeping its text, so a Markdown resume
 * parses exactly like the plain-text version of the same document.
 */
export function stripMarkdown(line: string): string {
  let text = line.replace(MARKDOWN_PREFIX, "").trim();
  text = text.replace(MARKDOWN_SUFFIX, "").trim();
  // A whole line wrapped in single emphasis markers is running text, not a bullet:
  // "*Mar 2021 - Present*" must stay a date line.
  if (/^[*_][^*_].*[^*_][*_]$/.test(text) && text.length > 2) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

export function toLines(normalized: string): TextLine[] {
  const result: TextLine[] = [];
  let blankBefore = true;
  for (const raw of normalized.split("\n")) {
    // Horizontal rules carry no content and would otherwise look like a heading.
    if (/^\s*(?:[-*_]\s*){3,}$/.test(raw)) continue;
    const text = raw.trim();
    if (!text) {
      blankBefore = true;
      continue;
    }
    result.push({ index: result.length, text: stripMarkdown(text), blankBefore });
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
    patterns: [
      /^(professional\s+|career\s+|personal\s+)?(summary|profile|objective|about( me)?|executive summary)$/i,
      /^(profile|summary)\s*(&|and)?\s*(objective|statement)$/i,
      /^(berufliches\s+profil|profil|zusammenfassung|kurzprofil)$/i,
      /^(profil|résumé|resume)$/i,
    ],
  },
  {
    kind: "experience",
    patterns: [
      /^(professional\s+|work\s+|employment\s+|relevant\s+)?(experience|history|background)$/i,
      /^(professional|work|employment)\s+(background|record)$/i,
      /^(work\s+)?history$/i,
      /^career (summary|history|highlights)$/i,
      /^(current|previous)\s+(position|role)s?$/i,
      /^(berufserfahrung|beruflicher\s+werdegang|werdegang|arbeitserfahrung|tätigkeiten)$/i,
      /^(expérience|expériences)\s*(professionnelle?s?)?$/i,
      /^(experiencia|experiencia\s+profesional|trayectoria)$/i,
      /^(ervaring|werkervaring)$/i,
      // A creative heading only counts when it is clearly about work history.
      /^(my\s+)?(journey|background|what i('| ha)ve done|track record|career)$/i,
    ],
  },
  { kind: "education", patterns: [/^education( and training)?$/i, /^academic background$/i, /^(ausbildung|bildungsweg|studium)$/i, /^(formation|études)$/i, /^(formación|educación)$/i] },
  {
    kind: "skills",
    patterns: [
      /^(technical\s+|core\s+|key\s+|professional\s+)?(skills|competencies|competences|expertise|technologies|stack)$/i,
      /^tools?\s*(&|and)?\s*(technologies|tech)$/i,
      /^(what i do|areas of expertise|proficiencies)$/i,
      /^(kenntnisse|fähigkeiten|kompetenzen|technologien)$/i,
      /^(compétences|compétences\s+techniques)$/i,
      /^(habilidades|conocimientos|competencias)$/i,
    ],
  },
  { kind: "projects", patterns: [/^(selected\s+|key\s+|side\s+)?projects$/i, /^portfolio$/i, /^personal\s+projects$/i, /^(projekte|projets|proyectos)$/i] },
  {
    kind: "certifications",
    patterns: [
      /^(certifications?|licenses?|licences?)( and certifications)?$/i,
      /^(professional\s+)?(development|certifications?)$/i,
      /^(zertifikate|zertifizierungen)$/i,
      /^(certifications?|certificats)$/i,
      /^(certificaciones)$/i,
    ],
  },
  { kind: "awards", patterns: [/^(awards?|honors?|honours?|achievements?|recognitions?|accomplishments?)$/i, /^(auszeichnungen)$/i, /^(distinctions)$/i] },
  {
    kind: "publications",
    patterns: [
      /^(publications?|papers?|patents?|research|research\s+(interests|output))$/i,
      /^(journal\s+articles?|conference\s+papers?|talks|presentations)$/i,
      /^(publikationen|veröffentlichungen)$/i,
      /^(publications|travaux)$/i,
    ],
  },
  { kind: "languages", patterns: [/^(languages?|sprachen|langues|idiomas)$/i] },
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
    // An all-caps résumé writes its job titles in caps too ("CLIENT SERVICES DIRECTOR"), so
    // caps alone cannot mean "heading". A line naming a role is a title, and treating it as a
    // heading turned the employer underneath into the job title and dumped the achievements
    // into an unparsed pile.
    if (namesARole(clean)) return null;
    return { kind: "custom", label: clean };
  }
  return null;
}

/** Caps words that name a job rather than a section of the document. */
const ROLE_WORD =
  /\b(director|manager|engineer|developer|consultant|analyst|executive|specialist|coordinator|supervisor|officer|president|founder|partner|associate|architect|scientist|designer|accountant|attorney|technician|administrator|lead|head|chief|vp|svp|evp|intern|fellow|researcher|writer|editor|producer|advisor|strategist|representative|assistant|agent|broker|recruiter|programmer|owner|principal)\b/i;

/** Section words that appear in a heading, whatever else it contains. */
const SECTION_WORD =
  /\b(experience|history|profile|summary|objective|skills|competencies|expertise|education|training|awards|honors|honours|publications|projects|languages|certifications|licenses|interests|references|volunteer|affiliations|background)\b/i;

function namesARole(line: string): boolean {
  if (SECTION_WORD.test(line)) return false;
  return ROLE_WORD.test(line);
}

/** Month names in the languages people actually paste, mapped to their number. */
const MONTH_NAMES: Array<[RegExp, number]> = [
  [/^(jan|januar|janvier|enero|januari)/i, 1],
  [/^(feb|februar|février|fevrier|febrero|februari)/i, 2],
  [/^(mar|märz|maerz|mars|marzo|maart)/i, 3],
  [/^(apr|april|avril|abril)/i, 4],
  [/^(may|mai|mayo|mei)/i, 5],
  [/^(jun|juni|juin|junio)/i, 6],
  [/^(jul|juli|juillet|julio)/i, 7],
  [/^(aug|august|août|aout|agosto)/i, 8],
  [/^(sep|sept|september|septembre|septiembre)/i, 9],
  [/^(oct|okt|oktober|octobre|octubre)/i, 10],
  [/^(nov|november|novembre|noviembre)/i, 11],
  [/^(dec|dez|dezember|décembre|decembre|diciembre)/i, 12],
];

/** "present" in the languages a resume may be written in. */
const PRESENT_WORDS = "present|current|now|heute|jetzt|actuel|aujourd'hui|actualidad|actual|heden";

export interface DateMatch {
  start: string;
  end: string;
  matched: string;
  startIndex: number;
  endIndex: number;
  raw: string;
}

const YEAR = "(?:19|20)\\d{2}";
/**
 * A date token is one of:
 *   Mon YYYY · YYYY-MM · MM/YYYY · YYYY/MM · YYYY
 * The numeric forms matter for European resumes, where "03/2019 - heute" is the norm and
 * the old pattern found no roles at all.
 */
/**
 * Localised month names, so "März 2021" and "Septiembre 2019" keep their month instead of
 * matching the bare-year branch and losing it.
 */
const MONTHS_I18N =
  "jan(?:uary|uar|vier|uari)?|feb(?:ruary|ruar|ruari|rero|rier)?|m(?:ar(?:ch|z|s|zo|zo|ço|art)?|ärz|aerz|ai|är|ayo|aggio|ei)|apr(?:il|il|ile)?|may|mai|mayo|mei|jun(?:e|i|io|ho|y)?|jul(?:y|i|io|ho|let)?|aug(?:ust|ust|sto|ustus)?|ao(?:ut|ût)|sep(?:t|tember|tembre|tiembre|tembro)?|oct(?:ober|obre|ubre|obre)|okt(?:ober)?|nov(?:ember|embre|iembre|embro)?|dec(?:ember|embre|iembre|embro)?|d(?:ez|éc|ic)(?:ember|embre|iembre)?";

const DATE_TOKEN = `(?:(?:${MONTHS_I18N})\\.?\\s*${YEAR}|${YEAR}-\\d{2}|\\d{1,2}/${YEAR}|${YEAR}/\\d{1,2}|${YEAR})`;
const DATE_RANGE_RE = new RegExp(
  `(${DATE_TOKEN})\\s*(?:-|to|through|until|bis)\\s*(${PRESENT_WORDS}|${DATE_TOKEN})`,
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
    end: new RegExp(`^(?:${PRESENT_WORDS})$`, "i").test(endRaw.trim()) ? "present" : toYearMonth(endRaw),
    matched,
    startIndex,
    endIndex: startIndex + matched.length,
    raw: matched,
  };
}

export function toYearMonth(token: string): string {
  const year = new RegExp(YEAR).exec(token)?.[0] ?? "";
  const lower = token.toLowerCase().trim();
  const month = MONTH_NAMES.find(([re]) => re.test(lower))?.[1];
  if (month) return `${year}-${String(month).padStart(2, "0")}`;
  // MM/YYYY (European) versus YYYY/MM (ISO-ish).
  const euro = /^(\d{1,2})\/(\d{4})$/.exec(lower);
  if (euro) return `${euro[2]}-${euro[1]!.padStart(2, "0")}`;
  const iso = /^(\d{4})\/(\d{1,2})$/.exec(lower);
  if (iso) return `${iso[1]}-${iso[2]!.padStart(2, "0")}`;
  return year;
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
