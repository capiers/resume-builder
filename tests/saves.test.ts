import { describe, expect, it, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  DEFAULT_SAVE_PREFERENCES,
  SavePreferencesSchema,
  describeSaveError,
  buildFilename,
  isOpenableDirectory,
  safeSegment,
  saveResume,
  uniquePath,
} from "@/lib/store/saves";
import { authorProfile } from "@/lib/workers/profile-author";
import { extractJobSpec } from "@/lib/workers/job-fetcher";
import { tailorResume } from "@/lib/workers/resume-tailor";

/**
 * Saving to disk writes real files, so these tests work in a throwaway temp folder and clean
 * up after themselves. The guarantees under test are the ones a user would notice: files
 * land where they said, twice is not a collision, and no template can escape the folder.
 */

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "ri-saves-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

function build() {
  const profile = authorProfile({
    manual: {
      name: "Jordan Ellis",
      headline: "Staff Software Engineer",
      email: "jordan@example.com",
      phone: "",
      location: "San Francisco, CA",
      links: [],
      summary: "Payments engineer.",
      roles: [
        {
          title: "Staff Engineer",
          organization: "Northwind Payments",
          start: "2021-03",
          end: "present",
          bullets: ["Led migration cutting p99 from 840ms to 210ms for 40M accounts"],
        },
      ],
      skills: ["TypeScript", "Kafka"],
      education: [],
      certifications: [],
    } as never,
  });
  const job = extractJobSpec({ text: "Senior Engineer\nRequirements\n- Kafka\n", id: "job.save" });
  return tailorResume({
    profile,
    job,
    options: { targetLength: "one_page", layout: "chronological", style: "classic" },
  });
}

describe("saving a resume to disk", () => {
  it("writes every requested format into the chosen folder", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const result = await saveResume({
      resume,
      preferences: { directory: dir, formats: ["pdf", "docx", "txt"], filenameTemplate: "{name} - {date}" },
      company: "Northwind Payments",
      now: new Date(2026, 10, 30),
    });

    expect(result.directory).toBe(path.resolve(dir));
    expect(result.files.map((f) => f.format).sort()).toEqual(["docx", "pdf", "txt"]);

    for (const file of result.files) {
      const stat = await fs.stat(file.path);
      expect(stat.size).toBeGreaterThan(0);
      expect(path.dirname(file.path)).toBe(path.resolve(dir));
      // The name came from the template, not a random one.
      expect(path.basename(file.path)).toContain("Jordan Ellis");
      expect(path.basename(file.path)).toContain("2026-11-30");
    }

    // The PDF must really be a PDF, not an empty placeholder.
    const pdf = result.files.find((f) => f.format === "pdf")!;
    const head = await fs.readFile(pdf.path);
    expect(head.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("never overwrites an earlier save of the same name", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const prefs = { directory: dir, formats: ["txt"] as const, filenameTemplate: "resume" };
    const now = new Date(2026, 10, 30);

    const first = await saveResume({ resume, preferences: { ...prefs, formats: ["txt"] }, now });
    await fs.writeFile(first.files[0]!.path, "ORIGINAL", "utf8");

    const second = await saveResume({ resume, preferences: { ...prefs, formats: ["txt"] }, now });

    expect(second.files[0]!.path).not.toBe(first.files[0]!.path);
    // The first file is untouched: this is the promise that matters most.
    expect(await fs.readFile(first.files[0]!.path, "utf8")).toBe("ORIGINAL");
    expect(path.basename(second.files[0]!.path)).toBe("resume (2).txt");
  });

  it("keeps writing distinct names on a third and fourth save", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const now = new Date(2026, 10, 30);
    const names: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const result = await saveResume({
        resume,
        preferences: { directory: dir, formats: ["md"], filenameTemplate: "cv" },
        now,
      });
      names.push(path.basename(result.files[0]!.path));
    }
    expect(names).toEqual(["cv.md", "cv (2).md", "cv (3).md", "cv (4).md"]);
  });

  it("creates the folder if it does not exist yet", async () => {
    const parent = await tempDir();
    const nested = path.join(parent, "deep", "resumes");
    const { resume } = build();
    const result = await saveResume({
      resume,
      preferences: { directory: nested, formats: ["txt"], filenameTemplate: "cv" },
    });
    expect((await fs.stat(result.directory)).isDirectory()).toBe(true);
    expect((await fs.stat(result.files[0]!.path)).isFile()).toBe(true);
  });

  it("stores the company and role on each saved file for the history list", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const result = await saveResume({
      resume,
      preferences: { directory: dir, formats: ["txt"], filenameTemplate: "cv" },
      company: "Northwind Payments",
    });
    expect(result.files[0]!.company).toBe("Northwind Payments");
    expect(result.files[0]!.role).toBe(resume.identity.headline);
    expect(result.files[0]!.bytes).toBeGreaterThan(0);
  });
});

describe("file naming", () => {
  it("substitutes every documented token", () => {
    const { resume } = build();
    const name = buildFilename({
      template: "{name} - {company} - {role} - {date}",
      resume,
      company: "Northwind",
      now: new Date(2026, 0, 5),
    });
    expect(name).toBe("Jordan Ellis - Northwind - Staff Software Engineer - 2026-01-05");
  });

  it("collapses the gap an empty token leaves", () => {
    const { resume } = build();
    const name = buildFilename({
      template: "{name} - {company} - {date}",
      resume,
      company: "",
      now: new Date(2026, 0, 5),
    });
    expect(name).toBe("Jordan Ellis - 2026-01-05");
  });

  it("leaves an unknown token visible instead of dropping it silently", () => {
    const { resume } = build();
    const name = buildFilename({ template: "{name} - {agency}", resume, company: "", now: new Date() });
    expect(name).toContain("{agency}");
  });

  it("strips characters Windows forbids and never produces a path", () => {
    expect(safeSegment('a/b\\c:d*e?f"g<h>i|j')).toBe("a-b-c-d-e-f-g-h-i-j");
    expect(safeSegment("../../etc/passwd")).not.toContain("/");
    expect(safeSegment("../../etc/passwd")).not.toContain("..");
    // A name that is only dots or spaces has to become something usable.
    expect(safeSegment("   ")).toBe("Untitled");
    expect(safeSegment("...")).toBe("Untitled");
  });

  it("avoids Windows reserved device names", () => {
    expect(safeSegment("CON")).toBe("CON-file");
    expect(safeSegment("lpt1")).toBe("lpt1-file");
    expect(safeSegment("nul")).toBe("nul-file");
    // Windows treats these as the device regardless of extension.
    expect(safeSegment("CON.txt")).toBe("CON.txt-file");
    expect(safeSegment("aux.md")).toBe("aux.md-file");
  });

  it("keeps a long name inside the Windows path limit", () => {
    const long = "a".repeat(400);
    const result = safeSegment(long);
    expect(result.length).toBeLessThanOrEqual(120);
    expect(result.length).toBeGreaterThan(0);
  });

  it("cannot escape the target folder through the template", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const result = await saveResume({
      resume,
      // A template that tries to climb out of the folder and land in the parent.
      preferences: { directory: dir, formats: ["txt"], filenameTemplate: "../../escaped" },
    });
    const written = path.resolve(result.files[0]!.path);
    expect(path.dirname(written)).toBe(path.resolve(dir));
    await expect(fs.stat(path.join(path.dirname(dir), "escaped.txt"))).rejects.toThrow();
  });
});

describe("save preferences", () => {
  it("requires at least one format", () => {
    expect(SavePreferencesSchema.safeParse({ formats: [] }).success).toBe(false);
    expect(SavePreferencesSchema.safeParse({ formats: ["pdf"] }).success).toBe(true);
  });

  it("rejects a format the app cannot render", () => {
    expect(SavePreferencesSchema.safeParse({ formats: ["rtf"] }).success).toBe(false);
  });

  it("defaults to a sensible template and formats", () => {
    expect(DEFAULT_SAVE_PREFERENCES.filenameTemplate).toContain("{name}");
    expect(DEFAULT_SAVE_PREFERENCES.formats.length).toBeGreaterThan(0);
    expect(DEFAULT_SAVE_PREFERENCES.autoSaveOnBuild).toBe(false);
  });
});

describe("opening a folder", () => {
  it("only allows a folder the app has saved into, or the default", async () => {
    const dir = await tempDir();
    const { resume } = build();
    const result = await saveResume({
      resume,
      preferences: { directory: dir, formats: ["txt"], filenameTemplate: "cv" },
    });

    expect(isOpenableDirectory(dir, result.files)).toBe(true);
    // An arbitrary directory on the machine must be refused, so this cannot be turned into
    // a way to launch any path.
    expect(isOpenableDirectory("C:\\Windows\\System32", result.files)).toBe(false);
    expect(isOpenableDirectory(await tempDir(), result.files)).toBe(false);
  });
});

describe("unique path selection", () => {
  it("returns the plain name when it is free", async () => {
    const dir = await tempDir();
    expect(await uniquePath(dir, "cv", "pdf")).toBe(path.join(dir, "cv.pdf"));
  });

  it("counts up past names that exist", async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, "cv.pdf"), "x");
    await fs.writeFile(path.join(dir, "cv (2).pdf"), "x");
    expect(await uniquePath(dir, "cv", "pdf")).toBe(path.join(dir, "cv (3).pdf"));
  });
});

describe("save failures", () => {
  it("explains a folder that cannot be created, naming it", async () => {
    const { resume } = build();
    // A drive letter that does not exist on this machine.
    const impossible = process.platform === "win32" ? "Z:\\nope\\resumes" : "/proc/does-not-exist/resumes";
    await expect(
      saveResume({ resume, preferences: { directory: impossible, formats: ["txt"], filenameTemplate: "cv" } }),
    ).rejects.toThrow(new RegExp(escapeRegExp(impossible)));
  });

  it("turns a raw filesystem code into a sentence a person can act on", () => {
    const err = Object.assign(new Error("mkdir '\\\\?'"), { code: "ENOENT" });
    const message = describeSaveError(err, "Z:\\nope");
    expect(message).toContain("Z:\\nope");
    expect(message).toContain("drive exists");
    // The raw doubled-backslash message must not reach the user.
    expect(message).not.toContain("\\\\?");
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
