import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  ToolError,
  analyzeJob,
  answerQuestion,
  createProfile,
  critiqueCurrent,
  editCurrent,
  importResume,
  readProfileDocument,
  readJobDocument,
  readQuestions,
  readResumeDocument,
  readResumeOutline,
  readWorkspace,
  saveCurrent,
  tailorCurrent,
} from "./service";

/**
 * The resume-builder MCP server.
 *
 * Designed from the task inventory, not the internal API. Ten tools cover the whole
 * workflow; everything that is passive context is a resource, and the two repeatable
 * judgement calls a model reliably gets wrong are prompts.
 *
 * Deliberate omissions, per the spec's rejection rules:
 *  - No separate get_profile / get_job / get_resume tools: one `get_workspace` snapshot plus
 *    resources covers those reads without three near-identical schemas competing for
 *    selection on every turn.
 *  - No layout or typography tool: the app's visual editor exists for that, and a second
 *    design API would be a "god tool" with an unrelated return shape.
 *  - No raw fetch or shell tool: analyze_job scopes URL access and rejects private hosts.
 *  - No individual pipeline stage tools (parse / build / verify): they always run together.
 */

/**
 * Which profile the agent works in.
 *
 * There is no default profile, so the agent must be told: `RESUME_BUILDER_PROFILE` names the
 * profile id (the same id the app stores). Without it, read tools that need a profile return a
 * clear error rather than acting on a workspace that does not exist.
 */
const WORKSPACE = process.env.RESUME_BUILDER_PROFILE?.trim() ?? "";

/** Refuse early and explain, instead of reading a workspace that cannot exist. */
function requireWorkspace(): string {
  if (!WORKSPACE) {
    throw new ToolError(
      "No profile is selected for this server.",
      "Start the MCP server with RESUME_BUILDER_PROFILE set to a profile id, or create a profile in the app first and copy its id from Profiles & resumes.",
    );
  }
  return WORKSPACE;
}

/** One place to turn a thrown error into an actionable tool error. */
function describe(error: unknown): { content: Array<{ type: "text"; text: string }>; isError: true } {
  const message = (error as Error)?.message ?? String(error);
  const hint = error instanceof ToolError ? error.hint : "Nothing was changed. Check the inputs and try again.";
  return { content: [{ type: "text", text: `${message}\n\nNext step: ${hint}` }], isError: true };
}

function ok(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "resume-builder", version: "1.0.0" },
    {
      instructions:
        "Resume intelligence with a hard grounding rule: no metric, employer, date, tool or claim is " +
        "ever invented. Every line traces to the candidate's own resume or to an answer they gave.\n\n" +
        "Typical flow: get_workspace → import_resume (or create_profile) → answer_question for gaps → " +
        "analyze_job → tailor_resume → critique_resume → save_resume.\n\n" +
        "Read full documents from the resources (resume://current, profile://current, questions://open) " +
        "rather than passing large text around. Gaps reported by tailor_resume and critique_resume are " +
        "requirements the candidate has no evidence for; surface them, never fill them with invented detail.",
    },
  );

  /* ------------------------------------------------------------ read tools */

  server.registerTool(
    "get_workspace",
    {
      title: "Get workspace",
      description:
        "One compact snapshot: whether a profile, target job and resume exist, their counts, the open " +
        "question total, and where saves go. Call this first to decide what to do next. Use the " +
        "resources for full document text.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return ok(await readWorkspace(requireWorkspace()));
      } catch (error) {
        return describe(error);
      }
    },
  );

  /* ---------------------------------------------------------- write tools */

  server.registerTool(
    "import_resume",
    {
      title: "Import a resume",
      description:
        "Read a resume from a file path or pasted text, parse it into roles and achievements, merge it " +
        "into the candidate profile, and return any high-value clarifying questions. Handles PDF, DOCX, " +
        "Markdown and plain text, in English, German, French or Spanish. Replaces any previous profile " +
        "and discards a resume tailored to an older profile.",
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe("Absolute path to a PDF, DOCX, .md or .txt resume. Omit when passing `text`."),
        text: z
          .string()
          .optional()
          .describe("The resume contents, when it is already on screen or was pasted in."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(await importResume({ workspaceId: requireWorkspace(), path: args.path, text: args.text }));
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "create_profile",
    {
      title: "Create a profile from scratch",
      description:
        "Build the candidate profile from typed facts when there is no resume to import. Each role " +
        "becomes evidence that tailoring can cite.",
      inputSchema: {
        name: z.string().describe("Full name, as it should appear on the resume."),
        headline: z.string().optional().describe("Current title, e.g. “Staff Software Engineer”."),
        email: z.string().optional(),
        location: z.string().optional(),
        summary: z.string().optional().describe("A few sentences of positioning, in the candidate's words."),
        roles: z
          .array(
            z.object({
              title: z.string(),
              organization: z.string(),
              start: z.string().describe("YYYY-MM, or YYYY when the month is unknown."),
              end: z.string().describe("YYYY-MM, YYYY, or “present”."),
              bullets: z.array(z.string()).describe("Achievements, ideally with numbers the candidate gave."),
            }),
          )
          .optional(),
        skills: z.array(z.string()).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(
          await createProfile({
            workspaceId: requireWorkspace(),
            manual: {
              name: args.name,
              headline: args.headline ?? "",
              email: args.email ?? "",
              phone: "",
              location: args.location ?? "",
              links: [],
              summary: args.summary ?? "",
              roles: (args.roles ?? []).map((role) => ({
                title: role.title,
                organization: role.organization,
                start: role.start,
                end: role.end,
                bullets: role.bullets ?? [],
              })),
              skills: args.skills ?? [],
              education: [],
              certifications: [],
            } as never,
          }),
        );
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "answer_question",
    {
      title: "Answer a profile question",
      description:
        "Record the candidate's answer to one open question, merging it into the profile as their own " +
        "statement. This is how missing metrics and scope get filled in truthfully. Get ids from " +
        "get_workspace or the questions://open resource.",
      inputSchema: {
        questionId: z.string().describe("The question id, e.g. “q-role1-metric”."),
        answer: z.string().describe("What the candidate said, in their own words. Do not embellish."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(
          await answerQuestion({
            workspaceId: requireWorkspace(),
            questionId: args.questionId,
            answer: args.answer,
          }),
        );
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "analyze_job",
    {
      title: "Analyze a job posting",
      description:
        "Fetch a public job posting URL (or take pasted text) and extract the role, company, seniority " +
        "and requirements. Private and local hosts are refused. If the page cannot be fetched, the error " +
        "says so and asks for the text instead. Discards a resume tailored to the previous job.",
      inputSchema: {
        url: z.string().optional().describe("Public http(s) job posting URL. Omit when passing `text`."),
        text: z.string().optional().describe("The posting text, for gated or JavaScript-only pages."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        return ok(await analyzeJob({ workspaceId: requireWorkspace(), url: args.url, text: args.text }));
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "tailor_resume",
    {
      title: "Tailor the resume",
      description:
        "Produce a resume for the current target job, then verify every line against the profile and " +
        "lint the layout in the same call. Returns counts, verification findings, coverage gaps and notes. " +
        "Pass includeMarkdown only when you need the text inline; otherwise read resume://current.",
      inputSchema: {
        targetLength: z.enum(["one_page", "two_page", "full_cv"]).optional().describe("Defaults to one_page."),
        style: z.enum(["classic", "modern", "executive", "compact"]).optional().describe("Defaults to classic."),
        includeMarkdown: z.boolean().optional().describe("Include the full document text in the response."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(
          await tailorCurrent({
            workspaceId: requireWorkspace(),
            targetLength: args.targetLength,
            style: args.style,
            includeMarkdown: args.includeMarkdown,
          }),
        );
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "critique_resume",
    {
      title: "Critique the profile",
      description:
        "Score the profile on clarity, impact, specificity, level calibration, ATS readiness and " +
        "grounding, and list the most important findings with a concrete fix each. Read-only: changes " +
        "nothing.",
      inputSchema: {
        againstJob: z
          .boolean()
          .optional()
          .describe("Compare against the current target job. Defaults to true when one is analyzed."),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(await critiqueCurrent({ workspaceId: requireWorkspace(), againstJob: args.againstJob }));
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "edit_resume",
    {
      title: "Edit the finished resume",
      description:
        "Change the summary, the headline, or a role's header and achievement lines by id. Wording is " +
        "recorded as the candidate's own words, so it stays honest in the audit trail. Blank a line's " +
        "text to remove it. Layout and typography are not editable here; use the app's visual editor.",
      inputSchema: {
        summary: z.string().optional(),
        headline: z.string().optional(),
        roles: z
          .array(
            z.object({
              roleId: z.string().describe("A role id from resume://current, e.g. “resume.role1”."),
              title: z.string().optional(),
              organization: z.string().optional(),
              dates: z.string().optional(),
              location: z.string().optional(),
              bullets: z
                .array(z.object({ id: z.string().optional(), text: z.string() }))
                .optional()
                .describe("The full replacement list for that role, in order."),
            }),
          )
          .optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(
          await editCurrent({
            workspaceId: requireWorkspace(),
            summary: args.summary,
            headline: args.headline,
            roles: args.roles,
          }),
        );
      } catch (error) {
        return describe(error);
      }
    },
  );

  server.registerTool(
    "save_resume",
    {
      title: "Save the resume to disk",
      description:
        "Write the resume to a folder on this machine. An existing file is never overwritten: a " +
        "repeated name gets a number. Returns the full path of every file written.",
      inputSchema: {
        directory: z.string().optional().describe("Absolute folder path. Defaults to the configured folder."),
        formats: z
          .array(z.enum(["pdf", "docx", "md", "txt"]))
          .optional()
          .describe("Any combination. Defaults to the configured formats."),
        filenameTemplate: z
          .string()
          .optional()
          .describe("Tokens: {name}, {company}, {role}, {date}. Default is “{name} - {company} - {date}”."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return ok(
          await saveCurrent({
            workspaceId: requireWorkspace(),
            directory: args.directory,
            formats: args.formats,
            filenameTemplate: args.filenameTemplate,
          }),
        );
      } catch (error) {
        return describe(error);
      }
    },
  );

  /* -------------------------------------------------------------- resources */

  server.registerResource(
    "resume",
    "resume://current",
    {
      title: "Current tailored resume",
      description: "The finished resume as Markdown, plus its structure. Empty until tailor_resume runs.",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const doc = await readResumeDocument(requireWorkspace());
      if (!doc) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: "No tailored resume yet. Run tailor_resume after importing a resume and analyzing a job.",
            },
          ],
        };
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: doc.markdown }] };
    },
  );

  server.registerResource(
    "resume-outline",
    "resume://current/outline",
    {
      title: "Resume section outline",
      description: "Which sections currently print, and which are hidden. Cheap structural check.",
      mimeType: "application/json",
    },
    async (uri) => {
      const outline = await readResumeOutline(requireWorkspace());
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              outline ?? { sections: [], hidden: [], note: "No resume yet." },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    "profile",
    "profile://current",
    {
      title: "Candidate profile",
      description:
        "The candidate's profile: identity, roles with their achievements, skills, education, and provenance.",
      mimeType: "application/json",
    },
    async (uri) => {
      const doc = await readProfileDocument(requireWorkspace());
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: doc
              ? JSON.stringify(doc.profile, null, 2)
              : JSON.stringify({ note: "No profile yet. Run import_resume or create_profile." }),
          },
        ],
      };
    },
  );

  server.registerResource(
    "job",
    "job://current",
    {
      title: "Target job posting",
      description:
        "The analyzed posting: role, company, seniority and requirements. Empty until analyze_job runs.",
      mimeType: "application/json",
    },
    async (uri) => {
      const doc = await readJobDocument(requireWorkspace());
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: doc
              ? JSON.stringify(doc, null, 2)
              : JSON.stringify({ note: "No target job yet. Run analyze_job with a URL or the posting text." }),
          },
        ],
      };
    },
  );

  server.registerResource(
    "questions",
    "questions://open",
    {
      title: "Open profile questions",
      description:
        "Questions that would improve the profile, ranked by information gain, with the id needed for " +
        "answer_question.",
      mimeType: "application/json",
    },
    async (uri) => {
      const { questions } = await readQuestions(requireWorkspace());
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(questions, null, 2) }],
      };
    },
  );

  /* ---------------------------------------------------------------- prompts */

  server.registerPrompt(
    "grounding-rules",
    {
      title: "The grounding rule",
      description:
        "The rule this app cannot break. Include this before writing or rewriting any resume content.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "When working on this candidate's resume, follow these rules without exception:",
              "",
              "1. Never invent a metric, employer, date, tool, credential or responsibility.",
              "2. Every claim must trace to the profile or to an answer the candidate actually gave.",
              "3. When a requirement has no supporting evidence, say so plainly and name what evidence would fill it.",
              "   Never pad a bullet to cover the gap.",
              "4. Prefer the candidate's own wording. Tighten it, do not embellish it.",
              "5. If a number is not in the profile, leave it out rather than estimating one.",
              "",
              "Coverage gaps returned by tailor_resume and critique_resume are facts about the candidate, not",
              "defects to paper over. Report them.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review-a-tailored-resume",
    {
      title: "Review a tailored resume",
      description: "A checklist for judging a generated resume before it is sent anywhere.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Review the current tailored resume (read resume://current) and report, in this order:",
              "",
              "1. Grounding: does every number and named tool appear in profile://current? Name any that do not.",
              "2. Alignment: which of the target job's must-have requirements does it evidence? Which does it not?",
              "3. Impact: are the achievements outcomes with results, or duties? Quote the weakest line.",
              "4. Length and layout: any warnings from the last tailor_resume call?",
              "5. Gaps: list every requirement with no evidence and the specific fact that would fix it.",
              "",
              "Do not rewrite anything in this pass. Report only.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  return server;
}

/** Entry point used by the stdio launcher. */
export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
