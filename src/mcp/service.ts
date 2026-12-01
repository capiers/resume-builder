import { promises as fs } from "node:fs";
import path from "node:path";
import { extractDocument, ParseError } from "../lib/ingest/extract";
import { parseResume, type ParsedResume } from "../lib/workers/resume-parser";
import { buildProfile, nextQuestionBatch } from "../lib/workers/profile-builder";
import { authorProfile } from "../lib/workers/profile-author";
import { extractJobSpec, fetchJobUrl } from "../lib/workers/job-fetcher";
import { critiqueResume } from "../lib/workers/resume-critic";
import { tailorResume } from "../lib/workers/resume-tailor";
import { applyResumeEdits, draftFromResume, type ResumeEditDraft } from "../lib/workers/resume-editor";
import { verifyArtifact } from "../lib/workers/artifact-check";
import { layoutLint, renderMarkdown } from "../lib/workers/renderer";
import { planResume } from "../lib/workers/render-plan";
import { saveResume, SavePreferencesSchema, FORMAT_LABEL, type SaveFormat } from "../lib/store/saves";
import { loadWorkspace, saveWorkspace } from "../lib/store/workspace";
import type { CandidateProfile } from "../lib/schemas/profile";
import type { TailoredResume } from "../lib/schemas/tailored";
import type { JobPostingSpec } from "../lib/schemas/job";

/**
 * The task layer the MCP tools call.
 *
 * Every function here is one *task* an agent actually wants — "import this resume",
 * "tailor to this job" — not one internal function. Each returns a compact result plus an
 * optional drill-down handle, so a tool response never dumps a whole document into the
 * model's context. Keeping this layer free of MCP types is what lets the tools be tested
 * as plain functions.
 */

export interface ToolIssue {
  /** What went wrong, in the user's terms. */
  error: string;
  /** The concrete next step, mirroring ParseError.hint elsewhere in the app. */
  hint: string;
}

/** Throw this for a failure the model can act on. */
export class ToolError extends Error {
  readonly hint: string;
  constructor(error: string, hint: string) {
    super(error);
    this.name = "ToolError";
    this.hint = hint;
  }
}

function toIssue(error: unknown): ToolIssue {
  if (error instanceof ParseError) return { error: error.message, hint: error.hint };
  if (error instanceof ToolError) return { error: error.message, hint: error.hint };
  const message = (error as Error)?.message ?? String(error);
  return { error: message, hint: "Check the input and try again. Nothing was changed." };
}

/* ---------------------------------------------------------------- reading */

export interface WorkspaceSummary {
  hasProfile: boolean;
  profile?: {
    name: string;
    headline: string;
    roles: number;
    bullets: number;
    skills: number;
    openQuestions: number;
  };
  job?: { title: string; company: string; requirements: number };
  resume?: {
    /** Where the full document can be read without asking for it again. */
    resource: string;
    roles: number;
    bullets: number;
    editedLines: number;
    gaps: number;
    notes: string[];
  };
  savePreferences?: { directory: string; formats: string[]; autoSaveOnBuild: boolean };
  savedFiles: number;
}

/**
 * One compact snapshot of everything an agent needs before choosing a tool. This replaces
 * separate get_profile / get_job / get_resume tools: three near-identical read tools compete
 * for selection and cost schema tokens every turn.
 */
export async function readWorkspace(workspaceId: string): Promise<WorkspaceSummary> {
  const state = await loadWorkspace(workspaceId);
  const profile = state.profile;
  const summary: WorkspaceSummary = {
    hasProfile: Boolean(profile),
    savedFiles: (state.savedFiles ?? []).length,
  };

  if (profile) {
    const bullets = profile.roles.reduce((n, role) => n + role.bullets.length, 0);
    summary.profile = {
      name: profile.identity.name,
      headline: profile.identity.headline,
      roles: profile.roles.length,
      bullets,
      skills: profile.skills.length,
      openQuestions: nextQuestionBatch(profile, 200).length,
    };
  }
  if (state.job) {
    summary.job = {
      title: state.job.title,
      company: state.job.company,
      requirements: state.job.mustHaves.length + state.job.niceToHaves.length,
    };
  }
  if (state.resume) {
    const editedLines = state.resume.roles.reduce((n, role) => n + role.bullets.filter((b) => b.edited).length, 0);
    summary.resume = {
      resource: "resume://current",
      roles: state.resume.roles.length,
      bullets: state.resume.roles.reduce((n, role) => n + role.bullets.length, 0),
      editedLines,
      gaps: state.resume.gaps.length,
      notes: state.resume.notes,
    };
  }
  if (state.savePreferences) {
    summary.savePreferences = {
      directory: state.savePreferences.directory || "(default: Documents\\Resume Builder)",
      formats: state.savePreferences.formats,
      autoSaveOnBuild: state.savePreferences.autoSaveOnBuild,
    };
  }
  return summary;
}

/** The full document, as a resource. Not a tool: this is passive context. */
export async function readResumeDocument(
  workspaceId: string,
): Promise<{ markdown: string; resume: TailoredResume } | null> {
  const state = await loadWorkspace(workspaceId);
  if (!state.resume) return null;
  return { markdown: renderMarkdown(state.resume), resume: state.resume };
}

/** The profile, as a resource, in a form a model can reason about without huge raw JSON. */
export async function readProfileDocument(
  workspaceId: string,
): Promise<{ profile: CandidateProfile } | null> {
  const state = await loadWorkspace(workspaceId);
  return state.profile ? { profile: state.profile } : null;
}

/**
 * The analyzed posting, as a resource.
 *
 * The job is small (a title, a company and a requirement list), so returning it whole is
 * reasonable in a way that returning the full resume is not. The raw page text is dropped:
 * it is the largest field and nothing needs it again after extraction.
 */
export async function readJobDocument(workspaceId: string): Promise<{
  title: string;
  company: string;
  location: string;
  seniority: string;
  workModel: string;
  mustHaves: string[];
  niceToHaves: string[];
  responsibilities: string[];
  diagnostics: string[];
} | null> {
  const state = await loadWorkspace(workspaceId);
  if (!state.job) return null;
  const job = state.job;
  return {
    title: job.title,
    company: job.company,
    location: job.location,
    seniority: job.seniority,
    workModel: job.workModel,
    mustHaves: job.mustHaves.map((r) => r.text),
    niceToHaves: job.niceToHaves.map((r) => r.text),
    responsibilities: job.responsibilities,
    diagnostics: job.diagnostics,
  };
}

/* --------------------------------------------------------------- importing */

const MAX_FILE_BYTES = 12 * 1024 * 1024;

/**
 * Where `import_resume(path)` is allowed to read from.
 *
 * The tool exists to read a resume the user points at, which means it reads a file path. Left
 * unrestricted it would be a general-purpose `read_file` for the whole machine, which the
 * design spec says to reject. It is therefore limited to directories the user has declared:
 * the app's own data directory, the configured save folder, and anything listed in
 * `RESUME_BUILDER_MCP_ROOTS` (path-separator delimited). The error names the allowed roots so
 * the caller can fix it rather than guess.
 */
function allowedRoots(): string[] {
  const roots = [
    path.join(process.env.APPDATA ?? process.env.HOME ?? process.cwd(), "ResumeIntelligence"),
    path.join(process.env.USERPROFILE ?? process.env.HOME ?? process.cwd(), "Documents", "Resume Builder"),
  ];
  if (process.env.RESUME_INTEL_DATA_DIR) roots.push(process.env.RESUME_INTEL_DATA_DIR);
  const extra = process.env.RESUME_BUILDER_MCP_ROOTS;
  if (extra) roots.push(...extra.split(path.delimiter).filter(Boolean));
  return roots.map((r) => path.resolve(r));
}

function isInside(file: string, root: string): boolean {
  const rel = path.relative(root, file);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Resolve a path to import, refusing anything outside the declared roots. */
export function resolveImportPath(requested: string): string {
  const resolved = path.resolve(requested);
  const roots = allowedRoots();
  if (!roots.some((root) => isInside(resolved, root))) {
    throw new ToolError(
      `That file is outside the folders this server may read (${resolved}).`,
      `Move the resume into one of these, or add the folder to RESUME_BUILDER_MCP_ROOTS: ` +
        `${roots.join(", ")}. Alternatively pass the resume contents as \`text\`.`,
    );
  }
  return resolved;
}

/**
 * Import a resume from a path on disk or from pasted text, then merge it into the profile.
 *
 * This is the composite tool the spec calls for: extraction, parsing, profile merge and
 * question ranking always happen together, share one error path, and produce one coherent
 * result. Exposing them separately would force the model to chain four calls and carry the
 * intermediate parse between turns.
 */
export async function importResume(input: {
  workspaceId: string;
  path?: string;
  text?: string;
}): Promise<{
  profile: {
    name: string;
    roles: number;
    bullets: number;
    skills: number;
    education: number;
    certifications: number;
    languages: number;
  };
  /** Things the importer could not read, surfaced rather than guessed. */
  diagnostics: string[];
  questions: Array<{ id: string; prompt: string; why: string }>;
  resource: string;
}> {
  if (!input.path && !input.text) {
    throw new ToolError(
      "No resume given.",
      "Pass `path` to a PDF, DOCX, Markdown or text file, or `text` with the resume contents.",
    );
  }

  let extracted;
  try {
    if (input.path) {
      const resolved = resolveImportPath(input.path);
      const stat = await fs.stat(resolved).catch(() => null);
      if (!stat) {
        throw new ToolError(
          `No file at ${resolved}.`,
          "Check the path. Use an absolute path, or paste the resume contents as `text`.",
        );
      }
      if (stat.size > MAX_FILE_BYTES) {
        throw new ToolError("That file is larger than 12MB.", "Import a smaller file, or paste the text.");
      }
      const bytes = new Uint8Array(await fs.readFile(resolved));
      extracted = await extractDocument({ bytes, filename: path.basename(resolved) });
    } else {
      extracted = await extractDocument({ rawText: input.text });
    }
  } catch (error) {
    toIssue(error);
    throw error;
  }

  const parsed: ParsedResume = parseResume({
    text: extracted.text,
    sourceLabel: extracted.sourceLabel,
  });
  const previous = await loadWorkspace(input.workspaceId);
  const { profile, questions } = buildProfile({ parsed, existing: previous.profile });

  const state = {
    ...previous,
    profile,
    // A new base resume invalidates anything derived from the old one.
    critique: undefined,
    resume: undefined,
    provenanceMap: undefined,
  };
  await saveWorkspace(input.workspaceId, state);

  return {
    profile: {
      name: profile.identity.name,
      roles: profile.roles.length,
      bullets: profile.roles.reduce((n, r) => n + r.bullets.length, 0),
      skills: profile.skills.length,
      education: profile.education.length,
      certifications: profile.certifications.length,
      languages: profile.languages.length,
    },
    diagnostics: [...extracted.diagnostics, ...parsed.diagnostics],
    questions: questions.slice(0, 5).map((q) => ({ id: q.id, prompt: q.question, why: q.context ?? q.kind })),
    resource: "profile://current",
  };
}

/** Build a profile from typed facts, for a candidate with no resume yet. */
export async function createProfile(input: {
  workspaceId: string;
  manual: Parameters<typeof authorProfile>[0]["manual"];
}): Promise<{ profile: { name: string; roles: number; bullets: number }; resource: string }> {
  const previous = await loadWorkspace(input.workspaceId);
  const profile = authorProfile({ manual: input.manual, existing: previous.profile });
  await saveWorkspace(input.workspaceId, {
    ...previous,
    profile,
    critique: undefined,
    resume: undefined,
    provenanceMap: undefined,
  });
  return {
    profile: {
      name: profile.identity.name,
      roles: profile.roles.length,
      bullets: profile.roles.reduce((n, r) => n + r.bullets.length, 0),
    },
    resource: "profile://current",
  };
}

/* -------------------------------------------------------------- job intake */

/**
 * Analyze a job posting from a URL or pasted text.
 *
 * Fetching, HTML reduction, requirement extraction and caching always travel together, so
 * one tool covers the whole task. A URL that cannot be fetched returns the reason plus the
 * fallback, rather than a bare failure the model has to guess at.
 */
export async function analyzeJob(input: {
  workspaceId: string;
  url?: string;
  text?: string;
}): Promise<{
  title: string;
  company: string;
  requirements: number;
  mustHaves: number;
  route: "fetched" | "pasted";
  diagnostics: string[];
  resource: string;
}> {
  if (!input.url && !input.text) {
    throw new ToolError(
      "No job posting given.",
      "Pass `url` for a public posting, or `text` with the description pasted in.",
    );
  }

  let spec: JobPostingSpec;
  let diagnostics: string[] = [];

  if (input.url) {
    const fetched = await fetchJobUrl(input.url);
    if (!fetched.ok) {
      throw new ToolError(
        `Could not fetch that job posting: ${fetched.diagnostics.join("; ") || "the page returned no text"}.`,
        "The page may be gated, JavaScript-only or gone. Paste the description as `text` instead.",
      );
    }
    diagnostics = fetched.diagnostics;
    spec = extractJobSpec({ text: fetched.text, id: input.url, sourceUrl: input.url });
  } else {
    spec = extractJobSpec({ text: input.text!, id: `pasted-${Date.now()}` });
  }

  if (spec.mustHaves.length + spec.niceToHaves.length === 0) {
    throw new ToolError(
      "No requirements could be read from that posting.",
      "It may be a landing page rather than the full description. Paste the requirements section as `text`.",
    );
  }

  const previous = await loadWorkspace(input.workspaceId);
  // A new target job invalidates a resume tailored to the old one.
  await saveWorkspace(input.workspaceId, { ...previous, job: spec, resume: undefined, provenanceMap: undefined });

  return {
    title: spec.title,
    company: spec.company,
    requirements: spec.mustHaves.length + spec.niceToHaves.length,
    mustHaves: spec.mustHaves.length,
    route: input.url ? "fetched" : "pasted",
    diagnostics,
    resource: "job://current",
  };
}

/* ---------------------------------------------------------------- tailoring */


/**
 * Tailor the profile to the current job, then verify and lint it in the same call.
 *
 * The verification is not a separate tool on purpose: a resume that fails the grounding
 * check is not a finished artifact, and letting the model choose to skip the check would
 * make the app's central promise optional.
 */
export async function tailorCurrent(input: {
  workspaceId: string;
  targetLength?: "one_page" | "two_page" | "full_cv";
  layout?: "chronological" | "skills_highlighted";
  style?: "classic" | "modern" | "executive" | "compact";
  includeMarkdown?: boolean;
}): Promise<{
  ok: boolean;
  summary: string;
  counts: { roles: number; bullets: number; omittedBullets: number; dropped: number };
  verification: { ok: boolean; checkedLines: number; findings: string[] };
  layout: { warnings: string[]; pageEstimate: number };
  gaps: Array<{ requirement: string; prompt: string }>;
  notes: string[];
  markdown?: string;
  resource: string;
}> {
  const state = await loadWorkspace(input.workspaceId);
  if (!state.profile) {
    throw new ToolError(
      "There is no profile to tailor yet.",
      "Import a resume with import_resume, or build one with create_profile, then try again.",
    );
  }
  if (!state.job) {
    throw new ToolError(
      "No target job has been analyzed.",
      "Call analyze_job with the posting URL or text first.",
    );
  }

  const options = {
    targetLength: input.targetLength ?? "one_page",
    layout: input.layout ?? "chronological",
    style: input.style ?? "classic",
  } as const;

  const result = tailorResume({ profile: state.profile, job: state.job, options });
  const verification = verifyArtifact(result.resume, result.provenanceMap);
  const lint = layoutLint(renderMarkdown(result.resume), result.resume.targetLength);

  // Auto-save only when the user turned it on; a failure is reported, never thrown, so a
  // disk problem cannot lose a resume that was built successfully.
  let autoSaved: string[] = [];
  let autoSaveError: string | undefined;
  if (state.savePreferences?.autoSaveOnBuild) {
    try {
      const saved = await saveResume({
        resume: result.resume,
        preferences: state.savePreferences,
        company: state.job.company,
        automatic: true,
      });
      autoSaved = saved.files.map((f) => f.path);
      state.savedFiles = [...(state.savedFiles ?? []), ...saved.files].slice(-200);
    } catch (error) {
      autoSaveError = (error as Error).message;
    }
  }

  await saveWorkspace(input.workspaceId, {
    ...state,
    resume: result.resume,
    provenanceMap: result.provenanceMap,
    dropped: result.dropped,
  });

  const markdown = renderMarkdown(result.resume);
  return {
    ok: verification.ok,
    summary: `${result.resume.roles.length} role(s), ${result.resume.roles.reduce((n, r) => n + r.bullets.length, 0)} achievement line(s) for ${state.job.title || "the target role"}.`,
    counts: {
      roles: result.resume.roles.length,
      bullets: result.resume.roles.reduce((n, r) => n + r.bullets.length, 0),
      omittedBullets: result.resume.omitted.bullets,
      dropped: result.dropped.length,
    },
    verification: {
      ok: verification.ok,
      checkedLines: verification.checkedLines,
      findings: verification.findings.map((f) => `[${f.severity}] ${f.finding}`),
    },
    layout: { warnings: lint.warnings, pageEstimate: lint.pageEstimate },
    gaps: result.resume.gaps.map((g) => ({ requirement: g.requirement, prompt: g.prompt })),
    notes: [
      ...result.resume.notes,
      ...(autoSaved.length ? [`Saved to disk: ${autoSaved.join(", ")}`] : []),
      ...(autoSaveError ? [`Could not auto-save: ${autoSaveError}`] : []),
    ],
    ...(input.includeMarkdown ? { markdown } : {}),
    resource: "resume://current",
  };
}

/* ----------------------------------------------------------------- critique */

/** Critique the profile — optionally against the current job. Read-only. */
export async function critiqueCurrent(input: {
  workspaceId: string;
  againstJob?: boolean;
}): Promise<{
  overall: number;
  grounding: number;
  findings: Array<{ severity: string; area: string; finding: string; fix: string }>;
  gaps: string[];
  strengths: string[];
}> {
  const state = await loadWorkspace(input.workspaceId);
  if (!state.profile) {
    throw new ToolError("There is no profile to critique.", "Import a resume first with import_resume.");
  }
  const report = critiqueResume({
    profile: state.profile,
    job: input.againstJob === false ? undefined : state.job,
  });
  await saveWorkspace(input.workspaceId, { ...state, critique: report });

  return {
    overall: report.scores.overall,
    grounding: report.scores.grounding,
    // Cap the list: a 60-finding dump is not more useful than the worst 12.
    findings: report.findings.slice(0, 12).map((f) => ({
      severity: f.severity,
      area: f.area,
      finding: f.finding,
      fix: f.suggestion,
    })),
    gaps: report.gapAlerts.slice(0, 10),
    strengths: report.strengths.slice(0, 6),
  };
}

/* ------------------------------------------------------------------ editing */

/**
 * Edit the saved resume. Wording changes are attributed to the user, exactly as in the UI.
 *
 * Kept deliberately narrow: a summary, a headline, and per-role bullet or header updates by
 * id. Layout and typography live in the app's editor, where a person can see the result, so
 * the tool surface does not grow a second, competing design API.
 */
export async function editCurrent(input: {
  workspaceId: string;
  summary?: string;
  headline?: string;
  roles?: Array<{
    roleId: string;
    title?: string;
    organization?: string;
    dates?: string;
    location?: string;
    bullets?: Array<{ id?: string; text: string }>;
  }>;
}): Promise<{
  changed: number;
  removed: number;
  editedLines: number;
  verification: { ok: boolean; findings: string[] };
  resource: string;
}> {
  const state = await loadWorkspace(input.workspaceId);
  if (!state.resume) {
    throw new ToolError(
      "There is no resume to edit.",
      "Run tailor_resume first, then edit the result.",
    );
  }

  const draft: ResumeEditDraft = draftFromResume(state.resume);
  if (input.summary !== undefined) draft.summary = input.summary;
  if (input.headline !== undefined) draft.identity = { ...draft.identity, headline: input.headline };
  for (const edit of input.roles ?? []) {
    const role = draft.roles.find((r) => r.sourceRoleId === edit.roleId);
    if (!role) {
      throw new ToolError(
        `No role with id "${edit.roleId}" in this resume.`,
        `Valid ids: ${draft.roles.map((r) => r.sourceRoleId).join(", ") || "(none)"}.`,
      );
    }
    if (edit.title !== undefined) role.title = edit.title;
    if (edit.organization !== undefined) role.organization = edit.organization;
    if (edit.dates !== undefined) role.dates = edit.dates;
    if (edit.location !== undefined) role.location = edit.location;
    if (edit.bullets) role.bullets = edit.bullets.map((b) => ({ id: b.id, text: b.text }));
  }

  const result = applyResumeEdits({
    resume: state.resume,
    provenanceMap: state.provenanceMap ?? [],
    edit: draft,
  });
  const verification = verifyArtifact(result.resume, result.provenanceMap);

  await saveWorkspace(input.workspaceId, {
    ...state,
    resume: result.resume,
    provenanceMap: result.provenanceMap,
  });

  return {
    changed: result.changed,
    removed: result.removed,
    editedLines: result.editedCount,
    verification: {
      ok: verification.ok,
      findings: verification.findings.map((f) => `[${f.severity}] ${f.finding}`),
    },
    resource: "resume://current",
  };
}

/* ------------------------------------------------------------------ saving */

/**
 * Write the resume to disk. The one tool with an outward-facing side effect, so it says so
 * in its name and reports every path it wrote.
 */
export async function saveCurrent(input: {
  workspaceId: string;
  directory?: string;
  formats?: SaveFormat[];
  filenameTemplate?: string;
}): Promise<{
  files: Array<{ format: string; path: string; bytes: number }>;
  directory: string;
  note: string;
}> {
  const state = await loadWorkspace(input.workspaceId);
  if (!state.resume) {
    throw new ToolError("There is no resume to save.", "Run tailor_resume first, then save the result.");
  }

  const preferences = SavePreferencesSchema.parse({
    ...(state.savePreferences ?? {}),
    ...(input.directory ? { directory: input.directory } : {}),
    ...(input.formats ? { formats: input.formats } : {}),
    ...(input.filenameTemplate ? { filenameTemplate: input.filenameTemplate } : {}),
  });

  let result;
  try {
    result = await saveResume({
      resume: state.resume,
      preferences,
      company: state.job?.company ?? "",
    });
  } catch (error) {
    throw new ToolError(
      `Could not save the resume: ${(error as Error).message}`,
      "Check the folder exists and is writable, or pass a different `directory`.",
    );
  }

  await saveWorkspace(input.workspaceId, {
    ...state,
    savePreferences: preferences,
    savedFiles: [...(state.savedFiles ?? []), ...result.files].slice(-200),
  });

  return {
    files: result.files.map((f) => ({
      format: FORMAT_LABEL[f.format as SaveFormat] ?? f.format,
      path: f.path,
      bytes: f.bytes,
    })),
    directory: result.directory,
    note: "Existing files are never overwritten; a repeated name gets a number.",
  };
}

/* ---------------------------------------------------------------- interview */

/**
 * Answer an outstanding profile question, merging the answer into the profile.
 *
 * This is the one write that improves evidence over time, so it is its own focused tool: it
 * has a distinct failure mode (unknown question id) and its own confirmation semantics.
 */
export async function answerQuestion(input: {
  workspaceId: string;
  questionId: string;
  answer: string;
}): Promise<{ accepted: boolean; openQuestions: number; interpretation: string; note: string }> {
  const state = await loadWorkspace(input.workspaceId);
  if (!state.profile) {
    throw new ToolError("There is no profile yet.", "Import a resume first with import_resume.");
  }
  const batch = nextQuestionBatch(state.profile, 200);
  const question = batch.find((q) => q.id === input.questionId);
  if (!question) {
    throw new ToolError(
      `No open question with id "${input.questionId}".`,
      `Open ids: ${batch.slice(0, 10).map((q) => q.id).join(", ") || "(none)"}.`,
    );
  }

  const { buildProfile: merge, skillVerdict } = await import("../lib/workers/profile-builder");
  const previous = await loadWorkspace(input.workspaceId);
  // Reuse the same merge path the UI uses, so an answer cannot enter the profile by a
  // different route with different rules.
  const { blankProfile } = await import("../lib/workers/profile-author");
  const parsed = parseResume({ text: "", sourceLabel: "interview" });
  const { profile } = merge({
    parsed,
    existing: previous.profile ?? blankProfile(),
    answers: [{ questionId: input.questionId, targetId: question.targetId, answer: input.answer, facts: {} }],
  });

  await saveWorkspace(input.workspaceId, { ...previous, profile, critique: undefined });
  const remaining = nextQuestionBatch(profile, 200);
  const stillOpen = remaining.some((q) => q.id === input.questionId);

  // A skill answer is read by the same classifier the app uses. When it comes out ambiguous
  // the question legitimately stays open, and the agent must be told so rather than being
  // left to assume the gap is closed.
  const isSkillQuestion = question.kind === "missing_skill_evidence";
  const verdict = isSkillQuestion ? skillVerdict(input.answer) : "n/a";
  if (isSkillQuestion && verdict === "ambiguous") {
    return {
      accepted: true,
      openQuestions: remaining.length,
      interpretation: "ambiguous",
      note:
        `The answer was not clearly a yes or a no about this skill, so it is not counted as evidence ` +
        `and the question stays open. Rephrase it with what was built and where — for example ` +
        `"Yes, I built X with it at Y" or "No, I have not used it".`,
    };
  }

  return {
    accepted: true,
    openQuestions: remaining.length,
    interpretation: isSkillQuestion ? verdict : "recorded",
    note: stillOpen
      ? `${remaining.length} question${remaining.length === 1 ? "" : "s"} still open.`
      : remaining.length === 0
        ? "That was the last open question. The profile is ready to tailor."
        : `${remaining.length} question${remaining.length === 1 ? "" : "s"} still open.`,
  };
}

/** The outstanding questions, as a resource for progressive disclosure. */
export async function readQuestions(
  workspaceId: string,
): Promise<{ questions: Array<{ id: string; prompt: string; why: string; gain: number }> }> {
  const state = await loadWorkspace(workspaceId);
  if (!state.profile) return { questions: [] };
  return {
    questions: nextQuestionBatch(state.profile, 20).map((q) => ({
      id: q.id,
      prompt: q.question,
      why: q.context ?? q.kind,
      gain: q.gain,
    })),
  };
}

/** Just the section headings currently set to print, for a quick structural check. */
export async function readResumeOutline(
  workspaceId: string,
): Promise<{ sections: string[]; hidden: string[] } | null> {
  const state = await loadWorkspace(workspaceId);
  if (!state.resume) return null;
  const plan = planResume(state.resume);
  return { sections: plan.blocks.map((b) => b.title), hidden: plan.hidden };
}
