import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  ToolError,
  analyzeJob,
  answerQuestion,
  createProfile,
  critiqueCurrent,
  editCurrent,
  importResume,
  readProfileDocument,
  readQuestions,
  readResumeDocument,
  readResumeOutline,
  readWorkspace,
  saveCurrent,
  tailorCurrent,
} from "@/mcp/service";

/**
 * These test the task layer the MCP tools wrap. Each one is a workflow an agent actually
 * runs, in a throwaway data directory, so a failure here is a failure an agent would hit.
 *
 * The protocol itself is covered separately by scripts/mcp-flow.mjs, which drives the real
 * bundled server over stdio.
 */

const RESUME = [
  "Jordan Ellis",
  "jordan@example.com",
  "",
  "PROFESSIONAL SUMMARY",
  "Payments engineer with nine years building ledger systems.",
  "",
  "EXPERIENCE",
  "Staff Software Engineer, Northwind Payments",
  "Mar 2021 - Present",
  "- Led migration cutting p99 from 840ms to 210ms for 40M accounts",
  "- Reduced reconciliation incidents by 63%",
  "",
  "Software Engineer, Acme Commerce",
  "Jun 2017 - Feb 2021",
  "- Rebuilt fraud scoring pipeline processing 2M events daily",
  "",
  "SKILLS",
  "TypeScript, Kafka, PostgreSQL",
].join("\n");

const JOB = [
  "Senior Engineer, Platform",
  "Northwind is hiring a senior platform engineer.",
  "",
  "Requirements:",
  "- 6+ years building distributed systems",
  "- Strong Kafka and PostgreSQL experience",
  "- Led incident reduction work",
].join("\n");

let dataDir: string;
let saveDir: string;
let previous: string | undefined;

beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(tmpdir(), "ri-mcp-test-"));
  saveDir = await fs.mkdtemp(path.join(tmpdir(), "ri-mcp-save-"));
  previous = process.env.RESUME_INTEL_DATA_DIR;
  process.env.RESUME_INTEL_DATA_DIR = dataDir;
});

afterEach(async () => {
  if (previous === undefined) delete process.env.RESUME_INTEL_DATA_DIR;
  else process.env.RESUME_INTEL_DATA_DIR = previous;
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(saveDir, { recursive: true, force: true });
});

const ws = "default";

/** Prepare a workspace with a profile and a target job. */
async function prepared(): Promise<void> {
  await importResume({ workspaceId: ws, text: RESUME });
  await analyzeJob({ workspaceId: ws, text: JOB });
}

describe("reading the workspace", () => {
  it("reports an empty workspace without throwing", async () => {
    const snapshot = await readWorkspace(ws);
    expect(snapshot.hasProfile).toBe(false);
    expect(snapshot.profile).toBeUndefined();
    expect(snapshot.resume).toBeUndefined();
    expect(snapshot.savedFiles).toBe(0);
  });

  it("summarises counts rather than dumping the profile", async () => {
    await prepared();
    const snapshot = await readWorkspace(ws);
    expect(snapshot.profile).toMatchObject({ name: "Jordan Ellis", roles: 2, bullets: 3, skills: 3 });
    expect(snapshot.job?.title).toContain("Senior Engineer");
    // The snapshot must stay small: it is read on every turn.
    expect(JSON.stringify(snapshot).length).toBeLessThan(1200);
  });

  it("returns the full document only through the resource path", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const doc = await readResumeDocument(ws);
    expect(doc?.markdown).toContain("## Experience");
    expect(doc?.resume.roles).toHaveLength(2);
  });
});

describe("importing a resume", () => {
  it("parses roles and achievements from pasted text", async () => {
    const result = await importResume({ workspaceId: ws, text: RESUME });
    expect(result.profile.roles).toBe(2);
    expect(result.profile.bullets).toBe(3);
    expect(result.profile.skills).toBe(3);
    expect(result.resource).toBe("profile://current");
  });

  it("reads a file from disk", async () => {
    const file = path.join(dataDir, "resume.md");
    await fs.writeFile(file, `# Jordan Ellis\n\n## Experience\nStaff Engineer, Acme\nJan 2020 - Present\n- Led the rewrite\n`);
    const result = await importResume({ workspaceId: ws, path: file });
    expect(result.profile.roles).toBeGreaterThanOrEqual(1);
  });

  it("refuses to read a file outside the declared roots", async () => {
    // A path the server has no business reading, such as a system file.
    const outside = process.platform === "win32" ? "C:\\Windows\\win.ini" : "/etc/passwd";
    const error = await importResume({ workspaceId: ws, path: outside }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).message).toContain("outside the folders");
    // The error must name the allowed roots so the caller can act on it.
    expect((error as ToolError).hint).toContain("RESUME_BUILDER_MCP_ROOTS");
  });

  it("refuses a traversal path that climbs out of an allowed root", async () => {
    const sneaky = path.join(dataDir, "..", "..", "..", "..", "Windows", "win.ini");
    const error = await importResume({ workspaceId: ws, path: sneaky }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).message).toContain("outside the folders");
  });

  it("rejects a missing path with a path to the fix", async () => {
    const error = await importResume({ workspaceId: ws, path: path.join(dataDir, "nope.pdf") }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).message).toContain("No file at");
    expect((error as ToolError).hint).toContain("text");
  });

  it("rejects an empty call with an actionable hint", async () => {
    const error = await importResume({ workspaceId: ws }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("path");
  });

  it("surfaces what it could not parse instead of guessing", async () => {
    const result = await importResume({ workspaceId: ws, text: "some words with no structure at all" });
    // Either a diagnostic about the missing structure, or questions about the gaps.
    expect(result.diagnostics.length + result.questions.length).toBeGreaterThan(0);
  });
});

describe("building a profile from scratch", () => {
  it("creates roles from typed facts", async () => {
    const result = await createProfile({
      workspaceId: ws,
      manual: {
        name: "Casey Lin",
        headline: "Engineering Manager",
        email: "casey@example.com",
        phone: "",
        location: "",
        links: [],
        summary: "Leads platform teams.",
        roles: [
          {
            title: "Engineering Manager",
            organization: "Alpha",
            start: "2020-01",
            end: "present",
            bullets: ["Grew the team from 4 to 11 engineers"],
          },
        ],
        skills: ["Kubernetes"],
        education: [],
        certifications: [],
      } as never,
    });
    expect(result.profile.name).toBe("Casey Lin");
    expect(result.profile.roles).toBe(1);
    expect(result.profile.bullets).toBe(1);
  });
});

describe("analyzing a job", () => {
  it("extracts requirements from pasted text", async () => {
    const result = await analyzeJob({ workspaceId: ws, text: JOB });
    expect(result.title).toContain("Senior Engineer");
    expect(result.requirements).toBeGreaterThan(0);
    expect(result.route).toBe("pasted");
  });

  it("refuses a private host rather than fetching it", async () => {
    const error = await analyzeJob({ workspaceId: ws, url: "http://127.0.0.1:8080/job" }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).message.toLowerCase()).toContain("could not fetch");
    // The model needs to know the fallback exists.
    expect((error as ToolError).hint).toContain("text");
  });

  it("rejects a posting with no readable requirements", async () => {
    const error = await analyzeJob({ workspaceId: ws, text: "Welcome to our careers page." }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("requirements");
  });

  it("invalidates a resume tailored to the previous job", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    expect((await readWorkspace(ws)).resume).toBeDefined();

    await analyzeJob({ workspaceId: ws, text: JOB.replace("Platform", "Reliability") });
    expect((await readWorkspace(ws)).resume).toBeUndefined();
  });
});

describe("tailoring", () => {
  it("produces a verified resume and reports counts", async () => {
    await prepared();
    const result = await tailorCurrent({ workspaceId: ws, targetLength: "one_page", style: "modern" });
    expect(result.ok).toBe(true);
    expect(result.verification.ok).toBe(true);
    expect(result.counts.bullets).toBeGreaterThan(0);
    expect(result.resource).toBe("resume://current");
  });

  it("includes the document only when asked", async () => {
    await prepared();
    const without = await tailorCurrent({ workspaceId: ws });
    expect(without.markdown).toBeUndefined();

    const withMarkdown = await tailorCurrent({ workspaceId: ws, includeMarkdown: true });
    expect(withMarkdown.markdown).toContain("# Jordan Ellis");
  });

  it("fails with a next step when there is no profile", async () => {
    const error = await tailorCurrent({ workspaceId: ws }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("import_resume");
  });

  it("fails with a next step when no job is analyzed", async () => {
    await importResume({ workspaceId: ws, text: RESUME });
    const error = await tailorCurrent({ workspaceId: ws }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("analyze_job");
  });

  it("never invents a number the profile does not contain", async () => {
    await prepared();
    const result = await tailorCurrent({ workspaceId: ws, includeMarkdown: true });
    const output = result.markdown ?? "";

    // Extract every number that appears in the generated document and prove each one is
    // present in the source resume. A test that only looked for known-good numbers would
    // pass even if an invented "increased revenue 45%" line were added.
    const generated = [...output.matchAll(/\b\d[\d,]*(?:\.\d+)?\b/g)].map((m) => m[0].replace(/,/g, ""));
    expect(generated.length).toBeGreaterThan(0);
    const source = new Set([...RESUME.matchAll(/\b\d[\d,]*(?:\.\d+)?\b/g)].map((m) => m[0].replace(/,/g, "")));
    const invented = generated.filter((n) => !source.has(n));
    expect(invented).toEqual([]);
  });
});

describe("critiquing", () => {
  it("scores a profile and caps the finding list", async () => {
    await importResume({ workspaceId: ws, text: RESUME });
    const report = await critiqueCurrent({ workspaceId: ws });
    expect(report.overall).toBeGreaterThan(0);
    expect(report.grounding).toBeGreaterThan(0);
    expect(report.findings.length).toBeLessThanOrEqual(12);
  });

  it("fails cleanly with no profile", async () => {
    const error = await critiqueCurrent({ workspaceId: ws }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("import_resume");
  });
});

describe("editing", () => {
  it("records an edited line as the user's own words", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const doc = await readResumeDocument(ws);
    const role = doc!.resume.roles[0]!;

    const result = await editCurrent({
      workspaceId: ws,
      roles: [
        {
          roleId: role.sourceRoleId,
          bullets: [{ id: role.bullets[0]!.id, text: "Owned the ledger migration for 40M accounts" }],
        },
      ],
    });
    expect(result.changed).toBeGreaterThan(0);
    expect(result.verification.ok).toBe(true);

    const after = await readResumeDocument(ws);
    expect(after!.markdown).toContain("Owned the ledger migration");
  });

  it("rejects an unknown role id and lists the valid ones", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const error = await editCurrent({
      workspaceId: ws,
      roles: [{ roleId: "not-a-role", title: "X" }],
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("resume_v1.role");
  });

  it("fails cleanly with no resume", async () => {
    const error = await editCurrent({ workspaceId: ws, summary: "x" }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("tailor_resume");
  });
});

describe("saving", () => {
  it("writes the requested formats and returns their paths", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const result = await saveCurrent({
      workspaceId: ws,
      directory: saveDir,
      formats: ["txt", "md"],
    });
    expect(result.files).toHaveLength(2);
    for (const file of result.files) {
      expect((await fs.stat(file.path)).size).toBeGreaterThan(0);
    }
  });

  it("does not overwrite an existing file", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const first = await saveCurrent({ workspaceId: ws, directory: saveDir, formats: ["txt"] });
    const second = await saveCurrent({ workspaceId: ws, directory: saveDir, formats: ["txt"] });
    expect(second.files[0]!.path).not.toBe(first.files[0]!.path);
    expect((await fs.stat(first.files[0]!.path)).size).toBeGreaterThan(0);
  });

  it("fails cleanly with no resume", async () => {
    const error = await saveCurrent({ workspaceId: ws }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toContain("tailor_resume");
  });

  it("explains an unwritable folder", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const impossible = process.platform === "win32" ? "Z:\\no-such-drive\\out" : "/proc/nope/out";
    const error = await saveCurrent({ workspaceId: ws, directory: impossible }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).message).toContain("Could not save");
  });
});

describe("answering a question", () => {
  it("merges an affirming answer and closes that question", async () => {
    await importResume({ workspaceId: ws, text: RESUME });
    const { questions } = await readQuestions(ws);
    expect(questions.length).toBeGreaterThan(0);

    const result = await answerQuestion({
      workspaceId: ws,
      questionId: questions[0]!.id,
      answer: "Yes, I built the Kafka event pipeline at Northwind.",
    });
    expect(result.accepted).toBe(true);
    expect(result.interpretation).toBe("affirmed");
    expect(result.openQuestions).toBeLessThan(questions.length);
  });

  it("says plainly when an answer is too vague to count as evidence", async () => {
    await importResume({ workspaceId: ws, text: RESUME });
    const { questions } = await readQuestions(ws);
    const result = await answerQuestion({
      workspaceId: ws,
      questionId: questions[0]!.id,
      answer: "It depends.",
    });
    // The question legitimately stays open; the agent must be told, not left to assume.
    expect(result.interpretation).toBe("ambiguous");
    expect(result.note).toContain("stays open");
  });

  it("rejects an unknown question id and lists the open ones", async () => {
    await importResume({ workspaceId: ws, text: RESUME });
    const error = await answerQuestion({
      workspaceId: ws,
      questionId: "not-a-question",
      answer: "x",
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).hint).toMatch(/Open ids/);
  });
});

describe("resources", () => {
  it("returns an outline of the printing sections", async () => {
    await prepared();
    await tailorCurrent({ workspaceId: ws });
    const outline = await readResumeOutline(ws);
    expect(outline?.sections).toContain("Experience");
    expect(outline?.sections).toContain("Summary");
  });

  it("returns null for documents that do not exist yet", async () => {
    expect(await readResumeDocument(ws)).toBeNull();
    expect(await readProfileDocument(ws)).toBeNull();
    expect(await readResumeOutline(ws)).toBeNull();
    expect((await readQuestions(ws)).questions).toEqual([]);
  });
});
