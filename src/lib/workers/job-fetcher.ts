import type { FetchResult, JobPostingSpec, Requirement } from "../schemas/job";
import { hasMetric } from "../ingest/text";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const MAX_BYTES = 3_000_000;

export function assertHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("That is not a valid URL. Paste the full job posting link, including https://");
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error("Only http and https job URLs are supported.");
  }
  // Block requests to local/private hosts: a pasted URL must never reach internal services.
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "[::1]"
  ) {
    throw new Error("Local and private network addresses are not fetched. Paste the job text instead.");
  }
  return parsed;
}

export async function fetchJobUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<FetchResult> {
  let parsed: URL;
  try {
    parsed = assertHttpUrl(url);
  } catch (error) {
    return { url, ok: false, text: "", diagnostics: [(error as Error).message] };
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    // Redirects are followed manually so every hop is re-validated. Following them
    // automatically would let a public URL bounce the request into a private host.
    let current = parsed;
    let response: Response | undefined;
    for (let hop = 0; hop < 5; hop += 1) {
      response = await fetchImpl(current.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": BROWSER_UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "en-US,en;q=0.9",
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        current = assertHttpUrl(new URL(location, current).toString());
        continue;
      }
      break;
    }
    clearTimeout(timeout);
    if (!response) {
      return { url, ok: false, text: "", diagnostics: ["The server did not respond."] };
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      const hint =
        response.status === 401 || response.status === 403
          ? "The site blocked automated access. Paste the job description text manually."
          : response.status === 404
            ? "The posting may have been removed. Paste the job description text instead."
            : `The server returned ${response.status}. Paste the job text if the page renders in a browser.`;
      return { url, ok: false, status: response.status, contentType, text: "", diagnostics: [hint] };
    }
    if (!/text\/html|text\/plain|application\/(xhtml\+xml|json)/.test(contentType)) {
      return {
        url,
        ok: false,
        status: response.status,
        contentType,
        text: "",
        diagnostics: ["The URL did not return a readable page. Paste the job description text."],
      };
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    const charset = /charset=([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
    const text = new TextDecoder(charset).decode(buffer);
    const diagnostics: string[] = [];
    if (size > MAX_BYTES) diagnostics.push("page: truncated because it exceeded 3MB");
    if (isLikelyJsShell(text)) {
      diagnostics.push(
        "page: little readable text found (JavaScript-rendered or bot-check page). Paste the job description text.",
      );
    }
    return { url, ok: true, status: response.status, text, contentType, diagnostics };
  } catch (error) {
    const message = (error as Error).name === "AbortError" ? "The request timed out after 20s." : (error as Error).message;
    return { url, ok: false, text: "", diagnostics: [message] };
  }
}

function isLikelyJsShell(html: string): boolean {
  const stripped = stripHtml(html);
  return stripped.split(/\s+/).length < 60;
}

const NOISE_TAGS = ["script", "style", "noscript", "svg", "nav", "header", "footer", "form", "iframe"];

export function stripHtml(html: string): string {
  let out = html;
  for (const tag of NOISE_TAGS) {
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi"), " ");
  }
  out = out.replace(/<!--[\s\S]*?-->/g, " ");
  out = out
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<h[1-6][^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(out)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeEntities(s: string): string {
  const map: Record<string, string> = {
    "&nbsp;": " ",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&mdash;": "-",
    "&ndash;": "-",
    "&rsquo;": "'",
    "&lsquo;": "'",
    "&ldquo;": '"',
    "&rdquo;": '"',
  };
  return s
    .replace(/&[a-z#0-9]+;/gi, (m) => map[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
}

/** Pull the job body out of a full page, removing site chrome that survives tag stripping. */
export function isolateJobBody(text: string): string {
  const lines = text.split("\n").map((l) => l.trim());
  const startMarkers =
    /^(about (the )?(role|job|position|team)|job description|the opportunity|role overview|what you'?ll do|responsibilities|who you are|requirements|qualifications)\b/i;
  const endMarkers = /^(apply now|similar jobs|related jobs|share this job|equal opportunity|eeo statement|privacy policy)\b/i;
  const startIndex = lines.findIndex((l) => startMarkers.test(l));
  if (startIndex < 0) return lines.filter(Boolean).join("\n");
  let endIndex = lines.length;
  for (let i = startIndex + 5; i < lines.length; i += 1) {
    if (lines[i] && endMarkers.test(lines[i]!)) {
      endIndex = i;
      break;
    }
  }
  return lines.slice(startIndex, endIndex).filter(Boolean).join("\n");
}

const SENIORITY_RULES: Array<[JobPostingSpec["seniority"], RegExp]> = [
  ["executive", /\b(chief|cto|cio|vp|vice president|head of)\b/i],
  ["director", /\bdirector\b/i],
  ["principal", /\bprincipal\b/i],
  ["staff", /\bstaff\b/i],
  ["senior", /\b(senior|sr\.?|lead)\b/i],
  ["junior", /\b(junior|jr\.?|entry.level|associate)\b/i],
  ["intern", /\b(intern|internship)\b/i],
];

const IMPLICIT_SIGNAL_RULES: Array<[string, RegExp]> = [
  ["greenfield build or platform ownership", /(greenfield|build from scratch|0 to 1|founding engineer|new platform)/i],
  ["regulated environment (compliance, audit, security)", /(pci|soc ?2|hipaa|sox|gdpr|regulated|compliance|audit)/i],
  ["high-ambiguity mandate", /(ambiguity|ambiguous|self-directed|wear many hats|fast.paced)/i],
  ["executive stakeholder management", /(executive stakeholders|c-level|board|steering committee)/i],
  ["cross-functional leadership", /(cross.functional|partner with|stakeholder)/i],
  ["on-call or production ownership", /(on.calling|on.call|pager|incident|24\/7|production support)/i],
  ["mentorship expectations", /(mentor|coach|grow engineers|develop engineers)/i],
];

function cleanRequirementLine(line: string): string {
  return line
    .replace(/^[-*•·▪◦‣]\s*/, "")
    .replace(/^\d{1,2}[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  "and", "the", "with", "for", "you", "your", "our", "that", "this", "have", "has", "are", "was",
  "experience", "years", "year", "strong", "ability", "knowledge", "including", "across", "team", "teams",
  "work", "working", "plus", "must", "will", "who", "what", "from", "into", "over", "such", "using",
]);

function keywordsOf(text: string): string[] {
  const terms = new Set<string>();
  for (const match of text.matchAll(/\b([A-Z][A-Za-z0-9+#.]{1,}(?:\s+[A-Z][A-Za-z0-9+#.]{1,})?)\b/g)) {
    const term = match[1]!.replace(/[.,]$/, "");
    if (!STOPWORDS.has(term.toLowerCase()) && term.length > 1) terms.add(term);
  }
  for (const match of text.matchAll(/\b([A-Z]{2,6})\b/g)) terms.add(match[1]!);
  for (const match of text.matchAll(/\b(kubernetes|python|typescript|javascript|react|node|go|rust|java|sql|graphql|kafka|terraform|aws|gcp|azure|docker)\b/gi)) {
    terms.add(match[1]!.replace(/^./, (c) => c.toUpperCase()));
  }
  return [...terms];
}

interface SectionBuckets {
  mustHaves: string[];
  niceToHaves: string[];
  responsibilities: string[];
  other: string[];
}

function bucketLines(lines: string[]): SectionBuckets {
  const buckets: SectionBuckets = { mustHaves: [], niceToHaves: [], responsibilities: [], other: [] };
  let mode: keyof SectionBuckets = "other";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(nice to have|preferred|bonus|plus(es)?|desirable)\b/i.test(line)) {
      mode = "niceToHaves";
      continue;
    }
    if (/^(requirements?|qualifications?|what you'?ll need|you have|must.haves?|minimum)\b/i.test(line)) {
      mode = "mustHaves";
      continue;
    }
    if (/^(responsibilities|what you'?ll do|the role|day to day|key duties|you will)\b/i.test(line)) {
      mode = "responsibilities";
      continue;
    }
    if (/^(about|benefits|perks|compensation|our (company|team|mission|values)|equal opportunity)\b/i.test(line) && line.length < 60) {
      mode = "other";
      continue;
    }
    const isBullet = /^\s*([-*•·▪◦‣–—]|\d{1,2}[.)])\s+/.test(raw);
    if (!isBullet && line.split(" ").length > 18) continue;
    if (!isBullet && buckets[mode].length > 0 && line.length < 40 && !/[.;]$/.test(line)) {
      // short non-bullet headings are skipped rather than treated as requirements
      continue;
    }
    if (line.length < 4) continue;
    buckets[mode].push(cleanRequirementLine(line));
  }
  return buckets;
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** job_fetcher_extractor: job text -> structured JobPostingSpec. Deterministic extraction only. */
export function extractJobSpec(input: {
  text: string;
  sourceUrl?: string;
  fetchedAt?: string;
  diagnostics?: string[];
  id?: string;
}): JobPostingSpec {
  const body = isolateJobBody(stripHtml(input.text));
  const lines = body.split("\n");
  const diagnostics = [...(input.diagnostics ?? [])];
  const pageText = stripHtml(input.text);

  // The role title normally sits above the job body, so look at the page head first.
  const headLines = stripHtml(input.text)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 3 && l.length < 90)
    .filter((l) => !/^(home|jobs|search|sign in|log in|menu|careers?|apply|back)\b/i.test(l))
    .filter((l) => !/^[-*•·]/.test(l))
    .slice(0, 6);

  const titleLine =
    headLines.find((l) => /(engineer|developer|manager|director|analyst|scientist|designer|architect|lead|specialist|consultant|officer)/i.test(l)) ??
    headLines[0] ??
    "";
  const [titlePart, companyPart] = titleLine.split(/\s+(?:at|@)\s+/);
  let title = (titlePart ?? "").trim();
  let company = (companyPart ?? "").trim();

  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(input.text)?.[1];
  if (h1) title = decodeEntities(h1.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() || title;

  const companyMatch = /(?:company|employer)\s*[:\-]\s*([^\n]{2,60})/i.exec(body);
  if (companyMatch?.[1]) company = companyMatch[1].trim();
  if (!company) {
    // A "Company - Remote (US)" style line directly under the title.
    const orgLine = headLines.find((l) => l !== titleLine && /\b(remote|hybrid|on.?site|,\s*[A-Z]{2}\b|\bUS\b)/i.test(l));
    if (orgLine) company = orgLine.split(/\s+[-–—|]\s+/)[0]!.replace(/\s*\((?:remote|hybrid)[^)]*\)/i, "").trim();
  }
  if (!company) {
    const banner = /at\s+([A-Z][\w&.\- ]{1,40})\b/.exec(lines.slice(0, 3).join(" "));
    company = banner?.[1]?.trim() ?? "";
  }

  const locationMatch = /\b(remote|hybrid|on.?site)\b/i.exec(pageText.slice(0, 1500));
  const workModel: JobPostingSpec["workModel"] = locationMatch
    ? locationMatch[1]!.toLowerCase().replace("-", "") as "remote" | "hybrid" | "onsite"
    : "unknown";
  const locationLine =
    pageText
      .split("\n")
      .find((l) => /(remote|hybrid|on.?site)/i.test(l) && l.length < 120)
      ?.replace(/^[-*•]\s*/, "") ?? "";

  const seniority = SENIORITY_RULES.find(([, re]) => re.test(title))?.[0] ?? "unknown";

  const buckets = bucketLines(lines);
  const mustHaves: Requirement[] = dedupe(buckets.mustHaves).map((text, i) => ({
    id: `req.must.${i + 1}`,
    text,
    keywords: keywordsOf(text),
    priority: "must_have",
  }));
  const niceToHaves: Requirement[] = dedupe(buckets.niceToHaves).map((text, i) => ({
    id: `req.nice.${i + 1}`,
    text,
    keywords: keywordsOf(text),
    priority: "nice_to_have",
  }));

  if (mustHaves.length === 0 && niceToHaves.length === 0) {
    diagnostics.push("job: no requirement bullets detected - the page may need pasting as raw text");
  }

  const implicitSignals = IMPLICIT_SIGNAL_RULES.filter(([, re]) => re.test(body)).map(([label]) => label);

  const domainKeywords = dedupe([...mustHaves, ...niceToHaves].flatMap((r) => r.keywords)).slice(0, 40);

  return {
    id: input.id ?? `job.${Date.now()}`,
    sourceUrl: input.sourceUrl,
    fetchedAt: input.fetchedAt ?? new Date().toISOString(),
    title: title || "(title not detected)",
    company,
    location: locationLine,
    workModel,
    seniority,
    implicitSignals,
    mustHaves,
    niceToHaves,
    responsibilities: dedupe(buckets.responsibilities),
    domainKeywords,
    rawText: body,
    diagnostics,
  };
}

export function jobFromUrlText(result: FetchResult, id?: string): JobPostingSpec {
  const spec = extractJobSpec({
    text: result.text,
    sourceUrl: result.url,
    diagnostics: result.diagnostics,
    id,
  });
  if (result.status && !result.ok) {
    spec.diagnostics.push(`fetch: ${result.status}`);
  }
  return spec;
}

/** Exposed for tests and the coverage matrix: does a text block mention a requirement keyword? */
export function matchesKeyword(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, "i").test(text);
}

export { hasMetric };

