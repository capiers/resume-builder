import { z } from "zod";
import {
  detectSectionHeading,  findVagueness,
  hasMetric,
  isBulletLine,
  normalizeText,
  parseDateRange,
  stripBulletPrefix,
  toLines,
} from "../ingest/text";
import { provenanceId, ProvenanceSchema, type Provenance } from "../schemas/provenance";

export const ParsedBulletSchema = z.object({
  id: z.string(),
  text: z.string(),
  provenanceId: z.string(),
  hasMetric: z.boolean(),
  vagueReasons: z.array(z.string()),
  section: z.string(),
});
export type ParsedBullet = z.infer<typeof ParsedBulletSchema>;

export const ParsedRoleSchema = z.object({
  id: z.string(),
  title: z.string(),
  organization: z.string(),
  location: z.string().optional(),
  dates: z.object({ start: z.string(), end: z.string(), raw: z.string() }).optional(),
  bullets: z.array(ParsedBulletSchema),
  provenanceId: z.string(),
  confidence: z.number(),
});
export type ParsedRole = z.infer<typeof ParsedRoleSchema>;

export const ParsedResumeSchema = z.object({
  id: z.string(),
  sourceLabel: z.string(),
  rawText: z.string(),
  sections: z.array(z.object({ kind: z.string(), label: z.string(), lineStart: z.number() })),
  identity: z.object({
    name: z.string(),
    headline: z.string(),
    email: z.string(),
    phone: z.string(),
    location: z.string(),
    links: z.array(z.string()),
  }),
  summary: z.string(),
  roles: z.array(ParsedRoleSchema),
  skills: z.array(z.string()),
  education: z.array(z.object({ credential: z.string(), institution: z.string(), raw: z.string() })),
  certifications: z.array(z.string()),
    languages: z.array(z.string()).optional().default([]),
    awards: z.array(z.string()).optional().default([]),
    publications: z.array(z.string()).optional().default([]),
  projects: z.array(z.object({ name: z.string(), description: z.string(), raw: z.string() })),
  unparsedLines: z.array(z.string()),
  provenance: z.array(ProvenanceSchema),
  diagnostics: z.array(z.string()),
});
export type ParsedResume = z.infer<typeof ParsedResumeSchema>;

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]{2,}/;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const URL_RE = /https?:\/\/[^\s)>\]]+|(?:www\.|linkedin\.com\/|github\.com\/)[^\s,;)]+/i;
const LOCATION_RE = /^([A-Z][A-Za-z.\- ]+),\s*([A-Z]{2}|[A-Z][a-z]+)(,\s*[A-Za-z ]+)?$/;
const ROLE_SPLIT_RE = /\s+(?:[-–—|•·]|at|\bat\b)\s+/;

function looksLikePersonName(line: string): boolean {
  const words = line.trim().split(/\s+/);
  if (words.length < 2 || words.length > 5) return false;
  if (EMAIL_RE.test(line) || URL_RE.test(line) || PHONE_RE.test(line)) return false;
  // Unicode letters: "Müller", "Ó Súilleabháin", "Ångström" are real names.
  return words.every((w) => /^\p{Lu}[\p{L}'’.\-]*$/u.test(w));
}

/**
 * Resume prose starts with an action verb ("Led migration cutting p99…"). A title or
 * employer line does not, so this keeps bullets out of a role header when a resume uses
 * no bullet markers at all.
 */
const ACTION_VERB_START =
  /^(led|reduce[d]?|built|managed|developed|improved|drove|owned|delivered|created|designed|launched|migrated|implemented|worked|responsible|assisted|helped|supported|maintained|architected|shipped|scaled|established|coordinated|partnered|collaborated)\b/i;

/**
 * Words that commonly follow a comma as a specialisation ("Senior Engineer, Platform")
 * rather than an employer. Splitting those would turn a real title into a fake org.
 */
const SPECIALISATION_WORDS =
  /^(platform|infrastructure|infra|backend|frontend|full ?stack|mobile|data|security|cloud|devops|sre|growth|product|design|systems|core|payments|merchant|customer|support|engineering|science|analytics|research|operations|reliability|applications?|services?|network|storage|api|ui|ux|ios|android|web|machine learning|ml|ai)$/i;

/**
 * A role noun marks a line as a title — but only when the line is short and does not read
 * as a sentence. Without the length and sentence tests, prose that merely mentions a role
 * ("Managed the roadmap with the engineering director") was accepted as a job title.
 */
const ROLE_NOUN =
  /\b(engineer|developer|manager|designer|analyst|consultant|scientist|architect|director|lead|head|intern|fellow|researcher|specialist|administrator|coordinator|officer|president|founder|partner|strategist|technician|associate|programmer|writer|editor|producer|advisor|lecturer|professor)\b/i;

/** An all-caps line that names a job, e.g. "SENIOR ACCOUNT EXECUTIVE". */
function looksLikeUppercaseTitle(line: string): boolean {
  const text = line.trim();
  if (text.length < 4 || text.length > 60) return false;
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (letters.length < 4 || text !== text.toUpperCase()) return false;
  if (/\d/.test(text)) return false;
  return !/\b(experience|history|profile|summary|objective|skills|education|awards|publications|projects|languages)\b/i.test(
    text,
  );
}

/** Contact lines, sentences and prose are never a role title or employer. */
function isHeaderCandidate(line: string): boolean {  if (EMAIL_RE.test(line) || URL_RE.test(line) || PHONE_RE.test(line)) return false;
  if (line.length > 90) return false;
  const trimmed = line.trim();
  const words = trimmed.split(/\s+/);
  const opensWithVerb = ACTION_VERB_START.test(trimmed);
  if (opensWithVerb) {
    // "Managed Services Engineer, Acme" is a title: short, noun-phrase shaped, and naming a
    // role. "Managed the roadmap with the engineering director" is a sentence and stays out.
    const nounPhrase = words.length <= 7 && ROLE_NOUN.test(trimmed) && !/^(the|a|an|our|my|this|that|their)\b/i.test(trimmed.split(/\s+/)[1] ?? "");
    if (!nounPhrase) return false;
  }
  if (/[.!?]$/.test(trimmed) && words.length > 3) return false;
  return true;
}

function splitTitleOrg(header: string): { title: string; organization: string } {
  const parts = header.split(ROLE_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { title: parts[0] ?? header, organization: parts.slice(1).join(", ") };
  }
  // "Staff Engineer, Northwind" — a comma with no separator word is still a title/employer
  // pair, but only when the second part is not a city ("Austin, TX"), a date, or the
  // title's own specialisation ("Senior Engineer, Platform").
  const comma = /^(.*?),\s*(.+)$/.exec(header.trim());
  if (
    comma?.[1] &&
    comma[2] &&
    !/\b[A-Z]{2}$/.test(comma[2].trim()) &&
    !/\d/.test(comma[2]) &&
    !SPECIALISATION_WORDS.test(comma[2].trim())
  ) {
    return { title: comma[1].trim(), organization: comma[2].trim() };
  }
  return { title: header, organization: "" };
}

/** "Northwind Payments, San Francisco, CA" -> org + location, so the employer field stays clean. */
export function splitOrgLocation(value: string): { organization: string; location?: string } {
  const match = /^(.*?),\s*([A-Z][A-Za-z.'\- ]+,\s*[A-Z]{2}(?:,\s*[A-Za-z ]+)?)$/.exec(value.trim());
  if (match?.[1] && match[2]) return { organization: match[1].trim(), location: match[2].trim() };
  const remote = /^(.*?),\s*(remote)$/i.exec(value.trim());
  if (remote?.[1]) return { organization: remote[1].trim(), location: "Remote" };
  return { organization: value.trim() };
}

export interface ParseInput {
  text: string;
  sourceLabel: string;
  resumeId?: string;
}

/**
 * resume_parser: raw resume text -> sectioned document tree + verbatim claims with provenance.
 * Deterministic: no model calls, no invented values.
 */
export function parseResume(input: ParseInput): ParsedResume {
  const resumeId = input.resumeId ?? "resume_v1";
  const normalized = normalizeText(input.text);
  const lines = toLines(normalized);
  const diagnostics: string[] = [];
  const provenance: Provenance[] = [];

  function addProvenance(quote: string, confidence: number): string {
    const id = provenanceId("pv", provenance.length + 1);
    provenance.push({
      id,
      sourceType: "resume",
      sourceRef: resumeId,
      quote: quote.trim(),
      confidence,
    });
    return id;
  }

  const sections: ParsedResume["sections"] = [];
  const sectionOf: string[] = new Array(lines.length).fill("header");
  let currentSection = "header";
  let skipUntilNextHeading = false;
  /** Set while a list-style inline label is still collecting continuation lines. */
  let listSection: string | null = null;

  /**
   * True when a role header starts here: the line must itself look like a title or employer
   * AND a date range must appear on it or on the next line. Requiring both keeps a plain
   * list value ("Kafka", "AWS Certified Solution Architect") from ending a skills section
   * just because something date-like appears further down.
   */
  function looksLikeRoleStart(index: number): boolean {
    const here = (lines[index]?.text ?? "").trim();
    if (!here) return false;
    if (!isHeaderCandidate(here)) return false;
    // A date on a line that also carries a title ("Staff Engineer, Northwind  Mar 2021") is the
    // strongest signal. A line that is only a date is a date, not a role header.
    const ownDate = parseDateRange(here);
    if (ownDate && here.slice(0, ownDate.startIndex).trim().length > 2) return true;
    // Otherwise the line must be a title/employer pair ("Staff Engineer, Northwind") whose
    // date follows. A plain item such as "AWS Certified Solution Architect" is not a role
    // just because a date appears beneath it.
    const paired = /[,|]/.test(here) || /\sat\s|\s-\s/.test(here);
    if (!paired) return false;
    const next = lines[index + 1];
    if (!next || isBulletLine(next.text)) return false;
    return Boolean(parseDateRange(next.text));
  }

  /**
   * Some resumes write a section as one labelled line ("Skills: TypeScript, Kafka") instead
   * of a heading. Read the label before heading detection so those values land in the right
   * section and stop being treated as experience prose. The label also opens a section, so
   * the lines after it belong to it ("Technologies: AWS" then "Kafka" on the next line).
   */
  const inlineSections: string[] = [];
  /**
   * A label line with or without a value. "Technologies:" on its own opens a section whose
   * items follow on the next lines, so the value is optional here.
   */
  const KIND_LABEL =
    /^(skills?|technical skills|core competencies|competencies|technologies|tools|education|experience|professional experience|work experience|projects?|certifications?|languages?|awards?|honou?rs?|achievements?|recognitions?|publications?|papers?|patents?|summary|profile)\s*[:–-]\s*(.*)$/i;
  /** Labels whose values are lists rather than prose paragraphs. */
  const LIST_KINDS = new Set(["skills", "languages", "certifications", "projects", "awards", "publications"]);
  const INLINE_KIND: Record<string, string> = {
    skill: "skills",
    skills: "skills",
    "technical skill": "skills",
    "technical skills": "skills",
    "core competency": "skills",
    "core competencies": "skills",
    competencies: "skills",
    technology: "skills",
    technologies: "skills",
    tool: "skills",
    tools: "skills",
    education: "education",
    experience: "experience",
    "professional experience": "experience",
    "work experience": "experience",
    project: "projects",
    projects: "projects",
    certification: "certifications",
    certifications: "certifications",
    language: "languages",
    languages: "languages",
    award: "awards",
    awards: "awards",
    honour: "awards",
    honor: "awards",
    honours: "awards",
    honors: "awards",
    achievement: "awards",
    achievements: "awards",
    recognition: "awards",
    recognitions: "awards",
    publication: "publications",
    publications: "publications",
    paper: "publications",
    papers: "publications",
    patent: "publications",
    patents: "publications",
    summary: "summary",
    profile: "summary",
  };

  /** "Technologies" must resolve as readily as "Technology". */
  function inlineKind(label: string): string | undefined {
    const lower = label.toLowerCase().trim();
    return INLINE_KIND[lower] ?? INLINE_KIND[lower.replace(/s$/, "")];
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Line 0 and line 1 are skipped as a header, but a section heading may legitimately be
    // on line 1 ("Name\nEXPERIENCE"), so only a non-heading line is skipped there.
    if (i === 0) continue;
    if (i === 1 && !detectSectionHeading(line.text) && !KIND_LABEL.test(line.text)) continue;
    const inline = KIND_LABEL.exec(line.text);    // An empty value is allowed here ("Skills:" with its items on following lines).
    if (inline && inline[2] !== undefined) {
      const kind = inlineKind(inline[1]!);
      if (kind) {
        const value = inline[2]!.trim();
        // The line's value moves to the inline list, so exclude the raw line from the
        // section body or every skill would be read twice ("Skills: TypeScript").
        sectionOf[i] = "inline";
        if (value) inlineSections.push(`${kind}\u0000${value}`);
        // Open the section so following lines are attributed to it. A one-line field holds
        // its own value and stays closed; a list label ("Technologies:") takes continuation
        // lines, and those must count as inline values too or they would be dropped.
        if (LIST_KINDS.has(kind) || !value) {
          currentSection = kind;
          listSection = kind;
        } else {
          listSection = null;
        }
        continue;
      }
    }
    if (listSection) {
      // A continuation line of the preceding list label ("Kafka" under "Technologies:").
      // A line that begins a role ("Staff Engineer, Northwind" with its date) is not a list
      // value, so the label closes and the role is read normally. A bare date stays a value,
      // because in a list section it is item detail ("AWS Certified Solution Architect").
      const valueLine = !detectSectionHeading(line.text) && !looksLikeRoleStart(i);
      // A bare date inside a list is item detail ("AWS Certified Solution Architect" /
      // "2020 - Present"), so it stays a value rather than opening an experience section.
      if (valueLine && sectionOf[i] === "header") {
        inlineSections.push(`${listSection}\u0000${stripBulletPrefix(line.text)}`);
        sectionOf[i] = "inline";
      } else {
        listSection = null;
        if (valueLine) continue;
        currentSection = "experience";
      }
    }
    const heading = detectSectionHeading(line.text);
    if (heading) {
      currentSection = heading.kind;
      sections.push({ kind: heading.kind, label: heading.label, lineStart: i });
      skipUntilNextHeading = true;
      sectionOf[i] = "heading";
      // A list heading ("SKILLS") also collects its items, so a later role is not swallowed.
      if (LIST_KINDS.has(heading.kind)) listSection = heading.kind;
      continue;
    }
    if (skipUntilNextHeading) {
      skipUntilNextHeading = false;
    }
    // A list section (skills, languages) must not absorb a role that follows it. Without
    // this, "Technologies:" used as a heading swallowed the next role's title and dates.
    if (
      LIST_KINDS.has(currentSection) &&
      !isBulletLine(line.text) &&
      !parseDateRange(line.text) &&
      looksLikeRoleStart(i)
    ) {
      currentSection = "experience";
      listSection = null;
    }
    sectionOf[i] = currentSection;
  }

  const headerLines = lines.filter((_, i) => sectionOf[i] === "header");
  const identity = {
    name: "",
    headline: "",
    email: "",
    phone: "",
    location: "",
    links: [] as string[],
  };

  for (const line of headerLines) {
    const email = EMAIL_RE.exec(line.text)?.[0];
    if (email && !identity.email) identity.email = email;
    const phone = PHONE_RE.exec(line.text)?.[0];
    if (phone && !identity.phone) identity.phone = phone.trim();
    const urlMatches = line.text.match(new RegExp(URL_RE.source, "gi"));
    if (urlMatches) {
      for (const url of urlMatches) {
        const clean = url.replace(/[.,;]+$/, "");
        if (!identity.links.includes(clean)) identity.links.push(clean);
      }
    }
    const loc = LOCATION_RE.exec(line.text.trim());
    if (loc && !identity.location && !/inc|ltd|llc|corp/i.test(loc[1] ?? "")) {
      identity.location = line.text.trim();
    }
    if (!identity.name && looksLikePersonName(line.text)) {
      identity.name = line.text.trim();
    }
  }

  const firstContent = lines.find((l) => l.text.trim().length > 0);
  if (firstContent && !identity.name && looksLikePersonName(firstContent.text)) {
    identity.name = firstContent.text.trim();
  }
  const nameIdx = firstContent ? lines.indexOf(firstContent) : -1;
  // A heading on line 1 means the resume has no headline line; use line 2 only when it is
  // ordinary text, otherwise the section label would be reported as the job headline.
  const headlineLine = nameIdx >= 0 ? lines[nameIdx + 1] : undefined;
  const headlineIsText =
    Boolean(headlineLine) &&
    sectionOf[headlineLine!.index] === "header" &&
    !detectSectionHeading(headlineLine!.text) &&
    !KIND_LABEL.test(headlineLine!.text) &&
    // "Objective: …" is a stated goal, not the person's job headline.
    !/^[A-Za-z][A-Za-z /-]{2,30}:\s/.test(headlineLine!.text);
  if (headlineIsText && !identity.headline) {
    const candidate = headlineLine!.text;
    if (!EMAIL_RE.test(candidate) && !URL_RE.test(candidate) && !PHONE_RE.test(candidate)) {
      identity.headline = candidate;
    }
  }
  if (!identity.name) {
    diagnostics.push("identity: no candidate name detected in the header - add it in the profile editor");
  }

  // Any header line that contributed no identity field is content the user can see but the
  // app would otherwise discard without a word (an address, a stated objective).
  for (const line of headerLines) {
    const text = line.text.trim();
    if (!text || text === identity.name || text === identity.headline) continue;
    if (
      EMAIL_RE.test(text) ||
      PHONE_RE.test(text) ||
      new RegExp(URL_RE.source, "i").test(text) ||
      text === identity.location
    ) {
      continue;
    }
    const shown = text.length > 90 ? `${text.slice(0, 87)}...` : text;
    diagnostics.push(`header: line not used and needs checking - "${shown}"`);
  }

  function sectionText(kind: string): string[] {
    return lines.filter((_, i) => sectionOf[i] === kind).map((l) => l.text);
  }

  /**
   * Values from a one-line field ("Summary: …", "Education: …"). The raw line is marked
   * "inline" and excluded from section bodies, so each value must be read from here or it
   * would be dropped entirely. Lines collected under a list heading are already section
   * body, so only explicitly inline values are read.
   */
  function inlineValue(kind: string): string[] {
    const prefix = `${kind}\u0000`;
    return inlineSections.filter((s) => s.startsWith(prefix)).map((s) => s.slice(prefix.length));
  }

  /**
   * A list section's values, from exactly one place. Under a list heading the items are the
   * section body; under a "Skills:" label they were captured separately. Reading both would
   * list every item twice.
   */
  function sourced(kind: string): string[] {
    const body = sectionText(kind);
    return body.length > 0 ? body : inlineValue(kind);
  }

  const summaryLines = sectionText("summary").concat(inlineValue("summary"));
  const summary = summaryLines.join(" ").trim();

  // ---- experience -------------------------------------------------------
  const expIndices = lines.map((_, i) => i).filter((i) => sectionOf[i] === "experience");
  const roles: ParsedRole[] = [];

  if (expIndices.length === 0) {
    diagnostics.push("experience: no experience section heading found; using date-bearing lines as role anchors");
  }
  /**
   * A date line inside a list section ("2020 - Present" under skills) is usually a list
   * detail, not a role. It still anchors a role when a title-shaped line follows it, which is
   * how an academic CV writes its research positions.
   */
  function dateStartsRole(i: number): boolean {
    for (let next = i + 1; next <= i + 2 && next < lines.length; next += 1) {
      const text = lines[next]!.text;
      if (isBulletLine(text) || parseDateRange(text)) return false;
      // The line after the date must name a role or an employer ("Postdoctoral Fellow, MIT").
      // A bare skill item ("Kafka") does not make the date above it a role.
      if (ROLE_NOUN.test(text) && text.trim().split(/\s+/).length >= 2) return true;
    }
    return false;
  }

  const anchorIndices = (expIndices.length > 0 ? expIndices : lines.map((_, i) => i)).filter(
    (i) =>
      !isBulletLine(lines[i]!.text) &&
      Boolean(parseDateRange(lines[i]!.text)) &&
      sectionOf[i] !== "inline" &&
      sectionOf[i] !== "heading" &&
      (!LIST_KINDS.has(sectionOf[i] ?? "") || dateStartsRole(i)),
  );

  anchorIndices.forEach((lineIndex, idx) => {
    const dateLine = lines[lineIndex]!;
    const dateMatch = parseDateRange(dateLine.text)!;

    const sameLineHead = dateLine.text.slice(0, dateMatch.startIndex).trim().replace(/[|,\-–—\s]+$/, "");
    const afterDate = dateLine.text.slice(dateMatch.endIndex).trim().replace(/^[|,\-–—\s]+/, "");
    let title = "";
    let organization = "";
    let location: string | undefined;

    if (sameLineHead.length > 2) {
      const parts = splitTitleOrg(sameLineHead);
      title = parts.title;
      organization = parts.organization;
      if (afterDate) location = afterDate;
    } else {
      // Header block: walk back over contiguous non-bullet lines until a blank line,
      // a previous role's bullets, or a section boundary.
      const block: string[] = [];
      for (let back = 1; back <= 4; back += 1) {
        const prev = lines[lineIndex - back];
        if (!prev) break;
        if (isBulletLine(prev.text)) break;
        if (parseDateRange(prev.text)) break;
        if (sectionOf[prev.index] === "heading") break;
        if (sectionOf[prev.index] !== "experience" && expIndices.length > 0) break;
        if (!isHeaderCandidate(prev.text)) break;
        // A blank line normally ends the block, but an all-caps title is often separated from
        // its dates by one ("SENIOR ACCOUNT EXECUTIVE" / "" / "Northwind Media" / "Jun 2014").
        // Stopping there read the employer as the job title and lost the real one.
        if (prev.blankBefore && back > 1 && !(back === 2 && looksLikeUppercaseTitle(prev.text))) break;
        block.unshift(prev.text);
      }
      if (block.length >= 2) {
        const withLocation = block.filter((l) => /\b[A-Z][a-z]+,\s*[A-Z]{2}\b/.test(l));
        const withoutLocation = block.filter((l) => !withLocation.includes(l));
        title = withoutLocation[0] ?? block[0]!;
        organization = withoutLocation[1] ?? block[1] ?? "";
        location =
          withoutLocation[2] ??
          withLocation[0]?.replace(/^.*?[,\s]([A-Z][a-z]+,\s*[A-Z]{2}.*)$/, "$1");
      } else if (block.length === 1) {
        const parts = splitTitleOrg(block[0]!);
        title = parts.title;
        organization = parts.organization;
      }
    }

    // Some layouts put the date range first, with the title and employer on the lines below.
    let skipHeaderLines = 0;
    if (!title) {
      const ahead: string[] = [];
      for (let next = lineIndex + 1; next < lines.length && ahead.length < 2; next += 1) {
        const line = lines[next]!;
        if (isBulletLine(line.text) || parseDateRange(line.text)) break;
        if (sectionOf[next] === "heading") break;
        if (sectionOf[next] !== "experience" && expIndices.length > 0) break;
        if (!isHeaderCandidate(line.text)) break;
        ahead.push(line.text);
      }
      if (ahead.length >= 2) {
        title = ahead[0]!;
        organization = ahead[1]!;
        skipHeaderLines = 2;
      } else if (ahead.length === 1) {
        const parts = splitTitleOrg(ahead[0]!);
        title = parts.title;
        organization = parts.organization;
        skipHeaderLines = 1;
      }
    }

    const nextAnchor = anchorIndices[idx + 1];
    const bodyLines: string[] = [];
    for (let i = lineIndex + 1 + skipHeaderLines; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (sectionOf[i] !== "experience" && expIndices.length > 0) break;
      if (parseDateRange(line.text) && !isBulletLine(line.text)) break;
      // bullets run until the next role or section; stray non-bullet lines belong to the next header
      if (!isBulletLine(line.text) && !bodyLines.length && line.blankBefore && nextAnchor && nextAnchor - i <= 4) {
        continue;
      }
      if (!isBulletLine(line.text) && nextAnchor && nextAnchor - i <= 4) continue;
      bodyLines.push(line.text);
    }

    const bullets: ParsedBullet[] = [];
    let carry = "";
    const flush = () => {
      if (!carry) return;
      const provId = addProvenance(carry, 0.95);
      bullets.push({
        id: `${resumeId}.b${idx + 1}.${bullets.length + 1}`,
        text: carry.replace(/\s+/g, " ").trim(),
        provenanceId: provId,
        hasMetric: hasMetric(carry),
        vagueReasons: findVagueness(carry),
        section: "experience",
      });
      carry = "";
    };
    for (const raw of bodyLines) {
      const isBullet = isBulletLine(raw);
      const text = stripBulletPrefix(raw);
      if (!text) continue;
      if (isBullet) {
        flush();
        carry = text;
      } else if (carry && !/[.!?]$/.test(carry)) {
        carry = `${carry} ${text}`;
      } else {
        flush();
        carry = text;
      }
    }
    flush();

    // A single header line may still hold both fields ("Postdoctoral Fellow, MIT").
    if (!organization && title) {
      const parts = splitTitleOrg(title);
      if (parts.organization) {
        title = parts.title;
        organization = parts.organization;
      }
    }

    const cleanedOrg = splitOrgLocation(organization);
    if (!location && cleanedOrg.location) location = cleanedOrg.location;
    const finalOrg = cleanedOrg.organization || organization;
    const roleProv = addProvenance(`${title} ${finalOrg} ${dateMatch.raw}`.trim(), 0.9);
    roles.push({
      id: `${resumeId}.role${idx + 1}`,
      title: title || "(title not detected)",
      organization: finalOrg || "(organization not detected)",
      location,
      dates: { start: dateMatch.start, end: dateMatch.end, raw: dateMatch.raw },
      bullets,
      provenanceId: roleProv,
      confidence: title && finalOrg ? 0.9 : 0.6,
    });
  });

  if (roles.length === 0) {
    diagnostics.push("experience: no roles with date ranges detected; add roles manually or check the input layout");
  }

  // ---- skills ------------------------------------------------------------
  const skillLines = sourced("skills");
  const skillRaw = skillLines.join(", ");
  const skills = Array.from(
    new Set(
      skillRaw
        .split(/[,;|•·\n]|\s{3,}/)
        .map((s) => s.replace(/^[-*]\s*/, "").trim())
        .filter((s) => s.length > 1 && s.length < 40),
    ),
  );
  // Each skills line is itself a provenance record, so a listed skill is never orphaned.
  for (const line of skillLines) addProvenance(line, 0.9);

  // ---- education ---------------------------------------------------------
  const eduLines = sourced("education");
  const education: ParsedResume["education"] = [];
  for (let i = 0; i < eduLines.length; i += 1) {
    const line = eduLines[i]!;
    const next = eduLines[i + 1];
    if (!line) continue;
    if (/^(bachelor|master|phd|doctor|associate|mba|b\.?s\.?|m\.?s\.?|b\.a\.?|m\.a\.?)/i.test(line) || next) {
      const credential = line.trim();
      const institution = next && !/^(bachelor|master|phd|mba)/i.test(next) ? next.trim() : "";
      if (institution) i += 1;
      if (credential) {
        const raw = `${credential} ${institution}`.trim();
        // Each education block gets its own provenance record so the builder can cite it.
        addProvenance(raw, 0.9);
        education.push({ credential, institution, raw });
      }
    }
  }

  const certifications = sectionText("certifications")
    .concat(inlineValue("certifications"))
    .map((l) => stripBulletPrefix(l));
  for (const cert of certifications) addProvenance(cert, 0.9);
  const projects = sectionText("projects").concat(inlineValue("projects")).map((l) => {
    const text = stripBulletPrefix(l);
    const [name, ...rest] = text.split(/[:|-]/);
    return { name: (name ?? text).trim(), description: rest.join(" ").trim(), raw: text };
  });

  const languages = Array.from(
    new Set(
      sourced("languages")
        .join(", ")
        .split(/[,;|•·\n]/)
        .map((s) => stripBulletPrefix(s).trim())
        .filter((s) => s.length > 1 && s.length < 40),
    ),
  );
  for (const language of languages) addProvenance(language, 0.9);

  /** Awards and publications are list sections that were previously parsed then discarded. */
  const listValues = (kind: string): string[] => {
    const values = sourced(kind).map((l) => stripBulletPrefix(l).trim()).filter(Boolean);
    for (const value of values) addProvenance(value, 0.9);
    return values;
  };
  const awards = listValues("awards");
  const publications = listValues("publications");

  const unparsedLines = lines
    .filter((_, i) => sectionOf[i] === "custom")
    .map((l) => l.text);

  return {
    id: resumeId,
    sourceLabel: input.sourceLabel,
    rawText: normalized,
    sections,
    identity,
    summary,
    roles,
    skills,
    education,
    certifications,
    languages,
    awards,
    publications,
    projects,
    unparsedLines,
    provenance,
    diagnostics,
  };
}
