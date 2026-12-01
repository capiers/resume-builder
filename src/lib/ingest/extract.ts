import { createHash } from "node:crypto";

export interface ExtractedDocument {
  text: string;
  format: "pdf" | "docx" | "text" | "markdown";
  pageCount?: number;
  sourceLabel: string;
  diagnostics: string[];
}

export class ParseError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = "ParseError";
  }
}

export function contentHash(text: string): string {
  return createHash("sha256").update(text.trim()).digest("hex").slice(0, 16);
}

export function detectFormat(filename: string, declared?: string): ExtractedDocument["format"] {
  const lower = filename.toLowerCase();
  if (declared === "pdf" || lower.endsWith(".pdf")) return "pdf";
  if (declared === "docx" || lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  return "text";
}

async function extractPdf(bytes: Uint8Array, diagnostics: string[]): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  // mergePages reads every page. A resume is routinely several pages, so nothing here caps the
  // count or trims the text: a 12-page CV arrives as 12 pages of text.
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  diagnostics.push(`pdf: extracted ${totalPages} page(s)`);
  const joined = Array.isArray(text) ? text.join("\n") : text;
  const chars = joined.replace(/\s/g, "").length;
  // The warning is about *unreadable* text, not short pages: a dense one-page resume or a
  // sparse multi-page one are both normal. Only say something when it found nearly nothing.
  if (chars < 200) {
    diagnostics.push(
      "pdf: almost no text could be read - the file is probably a scan or uses text drawn as images; paste the text instead",
    );
  }
  return joined;
}

async function extractDocx(bytes: Uint8Array, diagnostics: string[]): Promise<string> {
  const mammoth = await import("mammoth");
  const buffer = Buffer.from(bytes);
  const { value, messages } = await mammoth.convertToHtml({ buffer });
  for (const m of messages.slice(0, 5)) diagnostics.push(`docx: ${m.message}`);
  return htmlToText(value);
}

/** Preserve list structure and block separation so section parsing stays reliable. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function extractDocument(input: {
  bytes?: Uint8Array;
  rawText?: string;
  filename?: string;
  declaredFormat?: string;
}): Promise<ExtractedDocument> {
  const diagnostics: string[] = [];
  const filename = input.filename ?? "pasted-text";
  const format = detectFormat(filename, input.declaredFormat);
  const sourceLabel = `${format}:${contentHash(input.rawText ?? filename)}`;

  if (input.bytes && input.bytes.byteLength > 0) {
    try {
      if (format === "pdf") {
        return { text: await extractPdf(input.bytes, diagnostics), format, sourceLabel, diagnostics };
      }
      if (format === "docx") {
        return { text: await extractDocx(input.bytes, diagnostics), format, sourceLabel, diagnostics };
      }
      return {
        text: new TextDecoder().decode(input.bytes),
        format,
        sourceLabel,
        diagnostics,
      };
    } catch (error) {
      throw new ParseError(
        `Could not read ${format} file: ${(error as Error).message}`,
        "Open the document, copy its text, and paste it into the raw text box.",
      );
    }
  }

  if (!input.rawText?.trim()) {
    throw new ParseError("No resume content provided.", "Paste resume text or upload a file.");
  }
  diagnostics.push("text: pasted or plain-text input");
  return { text: input.rawText, format, sourceLabel, diagnostics };
}

