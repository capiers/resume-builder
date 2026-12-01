import { contactLiterals, digitsOnly, type ContactInfo } from "./contacts";

/**
 * Contact redaction for anything leaving the process.
 *
 * Two sources of truth, in order of reliability:
 *
 *  1. Exact literals from the local contact vault. These are certain matches.
 *  2. Patterns for emails, phone numbers and postal addresses, which catch details the
 *     vault does not know about — a recruiter's email quoted in a resume, a client's
 *     number in a bullet, an address written differently from the vault.
 *
 * Redaction is reversible: each match becomes a stable token, and `restore` puts the
 * original text back into model output before the output is stored or exported. The
 * model therefore does the reasoning on redacted text, and the resume you receive still
 * has its real contact details.
 *
 * Numbers in a resume are almost always metrics, not phone numbers, so phone detection is
 * deliberately conservative: it needs either a phone-shaped separator pattern or ten-plus
 * digits, and it refuses to match anything glued to a unit or currency symbol.
 */

export interface RedactionResult {
  text: string;
  /** token → original value */
  map: Record<string, string>;
  /** How many of each kind were replaced, for reporting. */
  counts: Record<string, number>;
}

const PLACEHOLDER_START = "⟦";
const PLACEHOLDER_END = "⟧";

function token(kind: string, index: number): string {
  return `${PLACEHOLDER_START}${kind}${index}${PLACEHOLDER_END}`;
}

/** Units and currency that mean a digit run is a metric, not a phone number. */
const METRIC_SUFFIX = /^(?:%|ms|s|x|k|m|bn|b|gb|tb|pb|px|fps|d|h|wk|mo|yr)\b/i;
const METRIC_PREFIX = /[$€£]/;

/**
 * A run of digits that looks like a phone number.
 *
 * Rejects metric shapes: "840ms", "4.2%", "$18M", "40M", "3.5x", "99.99%". Those are the
 * facts the whole app depends on, and mangling them would be far worse than leaking a
 * number that is not contact information anyway.
 */
function looksLikePhone(raw: string, before: string, after: string): boolean {
  const digits = digitsOnly(raw);
  if (digits.length < 7) return false;
  if (METRIC_PREFIX.test(before.slice(-1))) return false;
  if (METRIC_SUFFIX.test(after.trimStart())) return false;

  const hasPlus = raw.trimStart().startsWith("+");
  const hasSeparators = /[\s().-]/.test(raw.trim());
  const grouped = /^\s*\+?[\d\s().-]{7,}$/.test(raw);

  // A bare long digit run is more likely an id or a metric; require structure or a long
  // enough number that it cannot plausibly be a measurement.
  if (!grouped) return false;
  if (hasPlus && digits.length >= 8) return true;
  if (hasSeparators && digits.length >= 9) return true;
  return digits.length >= 11;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/** Phone-like substrings, including international prefixes and common separators. */
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d[\d\s().-]{6,}\d/g;

/** Street addresses: number + words + a street suffix. Never spans a line break. */
const STREET_RE =
  /\b\d{1,6}[ \t]+(?:[A-Za-z][A-Za-z'.-]*[ \t]+){0,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Place|Pl|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy|Close|Crescent|Square|Sq)\b\.?(?:[ \t]*,?[ \t]*(?:Apt|Apartment|Suite|Ste|Unit|Flat|#)[ \t]*[\w-]+)?/gi;

/**
 * A full postal address: "City, ST 12345". The ZIP is required.
 *
 * Without the ZIP this pattern matches any "Word, Word" pair, which in a real resume means
 * it eats `TypeScript, Go` or `Acme Commerce, Seattle` — destroying the content the model
 * is supposed to reason about. An employer's city is also useful context and is not
 * identifying, so only the user's own address (matched as a literal from the vault) is
 * removed when no ZIP is present.
 */
const CITY_STATE_ZIP_RE = /\b[A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+)*,[ \t]*[A-Z]{2}[ \t]+\d{5}(?:-\d{4})?\b/g;

/** UK / CA / AU style postcodes, e.g. "SW1A 1AA" or "K1A 0B1". */
const POSTCODE_RE = /\b(?:[A-Z]{1,2}\d[A-Z\d]?[ \t]*\d[A-Z]{2}|[A-Z]\d[A-Z][ \t]*\d[A-Z]\d)\b/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replace literals first (certain), then patterns. */
export function redactText(
  input: string,
  contacts: Partial<ContactInfo> = {},
  options: { redactName?: boolean; redactAddress?: boolean } = {},
): RedactionResult {
  const redactName = options.redactName ?? true;
  const redactAddress = options.redactAddress ?? true;
  const map: Record<string, string> = {};
  const counts: Record<string, number> = {};
  let text = input;
  let index = 0;

  const replace = (kind: string, pattern: RegExp | string, value?: string) => {
    if (typeof pattern === "string") {
      if (!pattern) return;
      const re = new RegExp(escapeRegExp(pattern), "gi");
      text = text.replace(re, () => {
        index += 1;
        const t = token(kind, index);
        map[t] = value ?? pattern;
        counts[kind] = (counts[kind] ?? 0) + 1;
        return t;
      });
      return;
    }
    text = text.replace(pattern, (match, ...args) => {
      // Guard against matching inside an existing placeholder.
      if (match.includes(PLACEHOLDER_START) || match.includes(PLACEHOLDER_END)) return match;
      const offset = args[args.length - 2] as number;
      const whole = args[args.length - 1] as string;
      if (typeof offset === "number" && typeof whole === "string") {
        const before = whole.slice(0, offset);
        const after = whole.slice(offset + match.length);
        if (pattern === PHONE_RE && !looksLikePhone(match, before, after)) return match;
      }
      index += 1;
      const t = token(kind, index);
      map[t] = match;
      counts[kind] = (counts[kind] ?? 0) + 1;
      return t;
    });
  };

  // 1. Vault literals. The name and address are only stripped when asked, because the
  //    resume header is rebuilt locally and the name is often needed for context.
  for (const literal of contactLiterals(contacts)) {
    const isName = redactName && contacts.fullName && literal === contacts.fullName.trim();
    const isAddressPart =
      (contacts.address && literal === contacts.address.trim()) ||
      (contacts.city && literal === contacts.city.trim()) ||
      (contacts.region && literal === contacts.region.trim()) ||
      (contacts.postalCode && literal === contacts.postalCode.trim());
    const isPhone = literal === contacts.phone?.trim() || literal === contacts.mobile?.trim();
    const isEmail = literal === contacts.email?.trim();
    if (isName) replace("NAME", literal);
    else if (isPhone) replace("PHONE", literal);
    else if (isEmail) replace("EMAIL", literal);
    else if (isAddressPart) {
      if (redactAddress) replace("ADDRESS", literal);
    } else {
      replace("LINK", literal);
    }
  }

  // 2. Patterns, so details the vault does not know about are still caught.
  replace("EMAIL", EMAIL_RE);
  replace("PHONE", PHONE_RE);
  if (redactAddress) {
    replace("ADDRESS", STREET_RE);
    replace("ADDRESS", CITY_STATE_ZIP_RE);
    replace("ADDRESS", POSTCODE_RE);
  }

  return { text, map, counts };
}

/**
 * Put redacted values back. Tolerant of the model touching surrounding whitespace, and
 * of it dropping the enclosing brackets.
 */
export function restoreText(text: string, map: Record<string, string>): string {
  let out = text;
  for (const [t, original] of Object.entries(map)) {
    const inner = t.slice(1, -1);
    if (out.includes(t)) {
      out = out.split(t).join(original);
      continue;
    }
    // The model may strip the fancy brackets; match the bare token if it is unambiguous.
    const loose = new RegExp(`\\[?${escapeRegExp(inner)}\\]?`, "g");
    if (loose.test(out)) out = out.replace(loose, original);
  }
  return out;
}

/** True when any placeholder survived, which means restoration was incomplete. */
export function hasPlaceholders(text: string): boolean {
  return text.includes(PLACEHOLDER_START) || text.includes(PLACEHOLDER_END);
}

/** Strip a profile's identity block entirely: the model never needs it. */
export function withoutIdentity<T extends { identity?: Record<string, unknown> }>(value: T): T {
  const clone = structuredClone(value);
  if (clone.identity) {
    clone.identity = {
      ...clone.identity,
      name: "",
      email: "",
      phone: "",
      location: "",
      links: [],
    };
  }
  return clone;
}

/** One-line summary for the UI: what would be removed, and how much was found. */
export function describeRedaction(counts: Record<string, number>): string {
  const label: Record<string, { one: string; many: string }> = {
    EMAIL: { one: "email address", many: "email addresses" },
    PHONE: { one: "phone number", many: "phone numbers" },
    ADDRESS: { one: "postal address", many: "postal addresses" },
    NAME: { one: "name", many: "names" },
    LINK: { one: "personal link", many: "personal links" },
  };
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => {
      const entry = label[kind] ?? { one: kind.toLowerCase(), many: kind.toLowerCase() };
      return `${n} ${n === 1 ? entry.one : entry.many}`;
    });
  return parts.length ? parts.join(", ") : "nothing detected";
}
