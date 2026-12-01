import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { TailoredResume } from "../schemas/tailored";
import { render, type RenderFormat } from "../workers/renderer";

/**
 * Saving resumes to the hard drive.
 *
 * The browser download is a one-off copy in whichever folder the browser chose. This is the
 * durable option: files go where the user says, in the formats they pick, and the app keeps
 * a record of every file it wrote so it can reveal it or open the folder later.
 *
 * Two rules shape the implementation:
 *  - A save never overwrites a file it did not just create. An existing name gets a numeric
 *    suffix, so an older application sent to an employer is never silently replaced.
 *  - A filename template can only produce a name, never a path. Each token is sanitised and
 *    the result is stripped to a basename, so no template can write outside the chosen
 *    folder.
 */

export const SaveFormatSchema = z.enum(["pdf", "docx", "md", "txt"]);
export type SaveFormat = z.infer<typeof SaveFormatSchema>;

export const SAVE_FORMATS: SaveFormat[] = ["pdf", "docx", "md", "txt"];

export const FORMAT_LABEL: Record<SaveFormat, string> = {
  pdf: "PDF",
  docx: "Word (DOCX)",
  md: "Markdown",
  txt: "Plain text",
};

/** Default folder: the usual Documents folder, under an app-specific subfolder. */
export function defaultSaveDir(): string {
  let documents: string;
  try {
    // Electron and some Windows setups redirect Documents; ask the OS where it is.
    const known = os.homedir();
    documents = path.join(known, "Documents");
  } catch {
    documents = process.cwd();
  }
  return path.join(documents, "Resume Builder");
}

export const SavePreferencesSchema = z.object({
  /** Absolute folder for saved resumes. Empty means the default. */
  directory: z.string().default(""),
  /** e.g. "{name} - {company} - {date}". Tokens are documented in the UI. */
  filenameTemplate: z.string().default("{name} - {company} - {date}"),
  /** Formats written on each save. At least one is required. */
  formats: z.array(SaveFormatSchema).min(1).default(["pdf", "docx"]),
  /** Whether a rebuild also saves, so the folder always holds the current version. */
  autoSaveOnBuild: z.boolean().default(false),
});
export type SavePreferences = z.infer<typeof SavePreferencesSchema>;

export const DEFAULT_SAVE_PREFERENCES: SavePreferences = SavePreferencesSchema.parse({});

export interface SavedFile {
  id: string;
  /** Absolute path of the file written. */
  path: string;
  format: SaveFormat;
  bytes: number;
  savedAt: string;
  resumeId: string;
  /** The job this variant was tailored to, for the history list. */
  company: string;
  role: string;
  /** True when the app wrote it automatically after a rebuild. */
  automatic: boolean;
}

/** Characters Windows forbids in a filename, plus control characters. */
const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * Windows refuses these names regardless of extension, so "CON.txt" is as unusable as "CON".
 * The check has to run on the stem, before the extension is appended.
 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Turn any value into something safe as one path segment (never a path). */
export function safeSegment(value: string): string {
  let cleaned = value
    .replace(ILLEGAL, "-")
    // A trailing dot or space is unusable on Windows.
    .replace(/[. ]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  // ".." carries no meaning in a filename and only looks like traversal.
  cleaned = cleaned.replace(/\.{2,}/g, "-");
  if (!cleaned) return "Untitled";
  // Windows treats "CON" and "CON.txt" as the same device name, so only the stem matters.
  const stem = cleaned.split(".")[0] ?? cleaned;
  if (RESERVED.test(stem)) cleaned = `${cleaned}-file`;
  // Leave room for the folder, the " (12)" suffix and the extension inside MAX_PATH. A
  // truncated name is better than a save that fails with ENAMETOOLONG.
  return cleaned.slice(0, 120) || "Untitled";
}

export function formatDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Resolve the filename template against this resume. Only the known tokens are substituted;
 * anything else is left alone so a typo is visible in the name rather than silently dropped.
 */
export function buildFilename(input: {
  template: string;
  resume: TailoredResume;
  company: string;
  now: Date;
}): string {
  const template = input.template.trim() || DEFAULT_SAVE_PREFERENCES.filenameTemplate;
  const tokens: Record<string, string> = {
    name: input.resume.identity.name || "Resume",
    company: input.company || "",
    role: input.resume.identity.headline || "",
    date: formatDate(input.now),
    style: input.resume.style,
  };

  let name = template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = tokens[key.toLowerCase()];
    return value === undefined ? whole : value;
  });

  // Collapse the gaps an empty token leaves behind: "A -  -  B" becomes "A - B". Looping
  // handles several empty tokens in a row, which a single pass would leave doubled.
  let previous = "";
  while (name !== previous) {
    previous = name;
    name = name
      .replace(/\s+-\s+-\s+/g, " - ")
      .replace(/^\s*-\s*/, "")
      .replace(/\s*-\s*$/, "")
      .trim();
  }

  return safeSegment(name);
}

/**
 * Pick a filename that does not exist yet. `name.pdf`, then `name (2).pdf`, and so on.
 * Only an existing name the app did not create is treated this way — nothing is overwritten.
 */
export async function uniquePath(directory: string, stem: string, extension: string): Promise<string> {
  for (let attempt = 1; attempt <= 999; attempt += 1) {
    const suffix = attempt === 1 ? "" : ` (${attempt})`;
    const candidate = path.join(directory, `${stem}${suffix}.${extension}`);
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error("Could not find a free filename after 999 attempts.");
}

/** The folder a save will write to, resolved and absolute. */
export function resolveSaveDir(preferences: Partial<SavePreferences> | undefined): string {
  const configured = preferences?.directory?.trim();
  if (!configured) return defaultSaveDir();
  return path.resolve(configured);
}

/**
 * Turn a filesystem failure into something a person can act on. A raw ENOENT with a doubled
 * backslash tells the user nothing; "the folder Z:\does-not-exist could not be created" does.
 */
export function describeSaveError(error: unknown, directory: string): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  const raw = (error as Error)?.message ?? String(error);
  switch (code) {
    case "ENOENT":
      return `The folder "${directory}" could not be created. Check that the drive exists and the path is spelled correctly.`;
    case "EACCES":
    case "EPERM":
      return `Windows would not let the app write to "${directory}". Choose a folder you own, such as Documents.`;
    case "ENOSPC":
      return "The disk is full, so the resume could not be saved. Free some space and try again.";
    case "EROFS":
      return `"${directory}" is on a read-only drive. Choose a folder that can be written to.`;
    case "EBUSY":
      return "A file in that folder is open in another program. Close it and try again.";
    case "ENAMETOOLONG":
      return `The full path for "${directory}" is too long for Windows. Choose a folder closer to the drive root, or a shorter file name template.`;
    case "ENOTDIR":
      return `Part of "${directory}" is a file, not a folder. Choose a different folder.`;
    case "EMFILE":
    case "ENFILE":
      return "Too many files are open to save right now. Try again in a moment.";
    default:
      return raw || "The resume could not be saved.";
  }
}

export interface SaveResult {
  files: SavedFile[];
  directory: string;
}

/** A save failure that already knows which folder it was writing to. */
export class SaveError extends Error {
  readonly directory: string;
  constructor(error: unknown, directory: string) {
    super(describeSaveError(error, directory));
    this.name = "SaveError";
    this.directory = directory;
  }
}

/**
 * Write the resume to disk in every requested format.
 *
 * Rendering happens first for all formats, so a failure part-way through cannot leave a
 * folder with a new PDF and an old DOCX. Nothing is written unless every format rendered.
 */
export async function saveResume(input: {
  resume: TailoredResume;
  preferences: Partial<SavePreferences> | undefined;
  company?: string;
  now?: Date;
  automatic?: boolean;
}): Promise<SaveResult> {
  const preferences = SavePreferencesSchema.parse(input.preferences ?? {});
  const directory = resolveSaveDir(preferences);
  const now = input.now ?? new Date();
  const company = input.company ?? "";
  const stem = buildFilename({ template: preferences.filenameTemplate, resume: input.resume, company, now });

  const rendered: Array<{ format: SaveFormat; body: Buffer }> = [];
  for (const format of preferences.formats) {
    const file = await render(input.resume, format as RenderFormat);
    rendered.push({
      format,
      body: typeof file.body === "string" ? Buffer.from(file.body, "utf8") : Buffer.from(file.body as Uint8Array),
    });
  }

  const saved: SavedFile[] = [];
  try {
    await fs.mkdir(directory, { recursive: true });
  } catch (error) {
    throw new SaveError(error, directory);
  }

  for (const { format, body } of rendered) {
    let written: string | null = null;
    try {
      // "wx" fails if the file appeared between the check and the write, which keeps the
      // no-overwrite promise even if something else is writing to the folder.
      for (let attempt = 0; attempt < 3 && !written; attempt += 1) {
        const target = await uniquePath(directory, stem, format);
        try {
          await fs.writeFile(target, body, { flag: "wx" });
          written = target;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
    } catch (error) {
      throw new SaveError(error, directory);
    }
    if (!written) {
      throw new SaveError(
        Object.assign(new Error("Three collisions in a row."), { code: "EBUSY" }),
        directory,
      );
    }
    saved.push(record(written, format, body.length, now, input, company));
  }

  return { files: saved, directory };
}

function record(
  filePath: string,
  format: SaveFormat,
  bytes: number,
  now: Date,
  input: { resume: TailoredResume; automatic?: boolean },
  company: string,
): SavedFile {
  return {
    id: `${now.getTime()}-${format}-${Math.random().toString(36).slice(2, 8)}`,
    path: filePath,
    format,
    bytes,
    savedAt: now.toISOString(),
    resumeId: input.resume.id,
    company,
    role: input.resume.identity.headline,
    automatic: Boolean(input.automatic),
  };
}

/**
 * Guard for "open this folder": only a directory the app itself saved into may be opened,
 * so the endpoint cannot be turned into a way to launch any path on the machine.
 */
export function isOpenableDirectory(candidate: string, history: SavedFile[]): boolean {
  const resolved = path.resolve(candidate);
  if (history.some((file) => path.dirname(path.resolve(file.path)) === resolved)) return true;
  // The configured default is offered before anything has been saved yet.
  return resolved === path.resolve(defaultSaveDir());
}
