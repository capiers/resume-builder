# Resume Intelligence

An agentic resume and CV intelligence application. It ingests an existing resume, builds a
structured **Candidate Career Graph**, asks high-leverage follow-up questions, analyzes a target
job posting, critiques the resume against concrete rubrics, and generates a tailored variant that
contains **no fabricated facts**.

## The non-negotiable grounding rule

Every claim in a generated resume must trace to one of:

1. the source resume / CV,
2. an explicit answer you gave during profile enrichment, or
3. a verified artifact you provided.

**How it is enforced.** `assertGrounded` runs over every generated **bullet line** and the
**summary** before either is emitted. A line passes only when all three hold:

- it carries at least one provenance id that resolves to a real record;
- every number **with its unit** appears in a source quote (`840 days` never satisfies `840ms`;
  `6 million users` never satisfies `6 engineers`);
- every content word appears in a source quote or is one of a tiny set of connectives the tailor
  may add (`background`, `targeting`, `roles`).

Failing lines are recorded in `dropped` and shown in the UI. There is no fallback that treats a
line as its own source.

**What is deliberately not generated.** The summary's "targeting" sentence uses a *role noun*
derived from the job title (`Senior Software Engineer - $250,000` becomes `senior engineer`), never
the title verbatim, so compensation in a posting can never become a resume claim.

Requirement gaps are surfaced as explicit `gaps` with a missing-evidence prompt. The resume body is
never padded with synthetic metrics for them.

**Interview answers.** A skill answer is classified as affirmed, denied, or ambiguous by
`skillVerdict`. A denial **removes** the skill; an ambiguous answer records evidence but leaves the
skill unconfirmed; only an affirmative answer confirms it. A bare `No` counts as ambiguous rather
than denied, so the skill is never confirmed on a weak answer.

A typed answer containing a number becomes the bullet it answers and is cited from that answer's own
provenance record. An explicit `facts.metric` is appended to the existing line rather than replacing
it. An answer that only corrects dates, a title, or an employer is treated as metadata and never
turns into an achievement bullet.

**User-asserted vs verified.** The rule permits an answer to introduce a fact, so a user who types
"won a Nobel prize" will see it cited to their own answer. That is user assertion, not verification:
the app cannot tell a true claim from a false one. What it does guarantee is that the app never
originates such a claim itself.

## Architecture

Stateful pipeline + specialized workers backed by a local workspace store.

```
resume_parser -> profile_builder <-> interview (HITL)
                         |
             resume_critic (standalone, or with a job)
                         |
job_fetcher_extractor -> coverage -> resume_tailor -> format_renderer -> final critic pass
```

| Worker | Input | Output |
| --- | --- | --- |
| `resume_parser` | file bytes / text | sectioned document tree, roles, verbatim claims with spans |
| `profile_builder` | parsed claims + existing profile + answers | `CandidateProfile` + ranked `OpenQuestion[]` |
| `job_fetcher_extractor` | job URL or pasted text | `JobPostingSpec` + fetch diagnostics |
| `resume_critic` | profile (+ optional job) | `CritiqueReport` (scores, findings, grounded rewrites) |
| `resume_tailor` | profile + job + critique + options | `TailoredResume` + `ProvenanceMap` + `CoverageMatrix` |
| `artifact_check` | tailored resume + provenance map | `ArtifactCheck` (per-line provenance and ATS findings) |
| `format_renderer` | tailored resume | Markdown, plain text, DOCX, PDF + layout lint |

## Editing a finished resume

Any tailored resume can be edited from the Build screen (`/tailor` → **Edit resume**). The editor and
the preview sit side by side, and **the preview is drawn from the same render plan the exporters use**,
so what you arrange is what the PDF, DOCX, TXT and Markdown files print. There are three panels:

**Content** — name and headline, summary, role titles, employers, dates and locations, every
achievement line (edit, add, or blank one to remove it), plus skills, education, certifications,
projects, awards, publications and languages.

**Sections & order** — reorder any section, hide one without losing its content, add a section of your
own (Speaking, Volunteering, Patents), and rename any heading (Experience → Employment History). The
section list is exactly the set the exporters can print, so nothing you arrange here is unrepresentable
in the file. Hiding removes a section from the print order and keeps its data, so it can be brought back
without retyping.

**Design** — density (tight/normal/airy), type scale (85–115%), and an accent colour. These change
presentation only, are clamped in the schema, and are never counted as you asserting a fact.

**Wording is attributed to you, not the model.** Saving a changed line appends a `user_answer`
provenance record holding your new text verbatim, and keeps the original quote alongside it. A section
you edited directly (skills, education, certifications, languages, projects, awards, publications) gets
its own section-level record for the same reason. So:

- the audit trail stays truthful — it shows what you wrote and what the line came from;
- grounding still passes honestly, rather than being bypassed;
- the line is marked `edited` in the stored artifact and labelled in the preview.

The app therefore still never originates a claim. It can let *you* assert something false, which is
inherent to letting you type; the provenance tab makes clear which lines are yours.

Saving is a local operation: no model call, and it re-runs the artifact check and layout lint so a
broken document surfaces immediately. Exports then use the edited version — and while the editor has
unsaved changes, the download buttons refuse with a message rather than silently handing over the
pre-edit file.

## Output formats and templates

Four export formats, all produced from the same tailored resume:

| Format | Notes |
| --- | --- |
| **PDF** | A4/Letter (`612×792`), embedded standard fonts, chosen template |
| **DOCX** | Real Word file, single column, no tables or text boxes |
| **Markdown** | Plain structure, for editing or version control |
| **TXT** | Deliberately unformatted, for pasting into a web form |

Four templates, selectable per build. All are **single-column and ATS-safe**; they differ in
typography, heading treatment and spacing, never in which facts appear:

| Template | Character |
| --- | --- |
| **Classic** | Traditional serif (Times/Georgia), ruled uppercase headings, left-aligned header |
| **Modern** | Sans-serif, accent-coloured headings without a rule, roomier spacing |
| **Executive** | Serif, centred header, title-case ruled headings, generous margins |
| **Compact** | Sans-serif, tight spacing and smaller body text, to fit more on one page |

A test asserts that switching template leaves the bullet text byte-identical, so a style change
cannot silently drop content.

## Saving a resume to your hard drive

The download buttons hand your browser one copy, in whichever folder it decides. **Save to disk**
is the durable version: it writes the formats you pick into the folder you choose, and remembers
what it wrote.

- **Folder.** Set once in Settings → *Save to your hard drive*, or with **Choose…**, which opens the
  Windows folder picker. Types work too. Left empty, files go to `Documents\Resume Builder`.
- **Formats.** PDF, DOCX, Markdown and plain text — any combination, at least one.
- **File name.** A template with `{name}`, `{company}`, `{role}` and `{date}`, so a folder of
  applications stays legible: `Jordan Ellis - Northwind Payments - 2026-11-30.pdf`.
- **Auto-save.** Optional: save automatically whenever a resume is rebuilt, so the folder always
  holds the current version.

Two guarantees the code enforces and the tests check:

- **A save never overwrites a file.** An existing name gets a number — `cv.pdf`, `cv (2).pdf` — so an
  older version sent to an employer is never replaced. Writes use `wx`, so the promise holds even if
  another program creates the file at the same moment.
- **A file name can never be a path.** Each token is sanitised and the result reduced to a single
  segment, so a template like `../../escaped` writes inside the chosen folder rather than above it.
  Windows-illegal characters, trailing dots and reserved device names (`CON`, `NUL`, `LPT1`) are
  handled too.

Everything is written by the local app; nothing is uploaded. A failed save (missing drive, read-only
folder, full disk) is reported in plain words naming the folder, and an auto-save failure never fails
the build you asked for. **Open folder** and **Show** reveal a saved file using only paths this app
recorded, so the endpoint cannot be used to launch an arbitrary path on the machine.

## Importing a resume that does not match the expected shape

There is no required template. The importer reads PDF, DOCX, Markdown, pasted text and plain text,
and accommodates the layouts people actually have:

- **Any layout, including Markdown.** `#`, `**` and `-` markers are stripped before parsing, so a
  Markdown resume parses exactly like its plain-text twin. Symbol bullets work with or without a
  following space.
- **Headings in plain English, creative phrasing or another language.** Recognised section labels
  cover `CAREER HISTORY`, `MY JOURNEY`, `WHAT I DO`, `PROFESSIONAL BACKGROUND`, `RESEARCH`,
  `PUBLICATIONS`, and the German, French and Spanish equivalents (`BERUFSERFAHRUNG`, `AUSBILDUNG`,
  `KENNTNISSE`, `EXPÉRIENCE`, `FORMATION`, `COMPÉTENCES`, `EXPERIENCIA`, `FORMACIÓN`, `HABILIDADES`,
  `PUBLICACIONES`). An unrecognised all-caps heading is kept as a custom section rather than discarded.
- **No headings at all.** Date-bearing lines become role anchors, and known diagnostics say so.
- **Dates in any common form.** `Mar 2021 - Present`, `March 2021 to Present`, `2021-Present`,
  `03/2019 - heute`, `2019/03`, `2019 - 2021`, and en/em dashes. Month names and "present" are read in
  English, German, French and Spanish.
- **Title above or below the dates**, `Title, Employer` or `Title — Employer` on one line, employer and
  city separated, and `Title at Employer`. Prose never becomes a job title: lines that start with an
  action verb are treated as achievements, not headers.
- **Contact details anywhere in the header**, and non-ASCII names (`Müller`, `Ó Súilleabháin`).
- **Inline sections**, such as a single `Skills: TypeScript, Kafka` line.

**What cannot be recovered automatically is reported, never guessed.** The import screen shows every
diagnostic the parser emits — no name found, no experience heading, no dated roles — so the user sees
exactly what to add. For scans, image-only PDFs, or documents whose text order is scrambled by a
two-column or table layout, the route is: paste the text, or choose *Build one* (`/build`) and enter the
history by hand. That manual path is grounded the same way as an imported resume, so nothing typed is
invented and nothing parsed is dropped.



Everything below is reported to the user, not hidden:

- **Page budget.** A one-page resume carries at most 11 achievement lines; two pages carry 20. The
  result records `omitted.bullets` and `omitted.totalBullets`, the UI shows "N of M lines shown", and
  the notes say how many were left out for space. **Full CV omits nothing.** Nothing is ever silently
  trimmed.
- **Grounding rejections.** A line whose numbers or named tools are not traceable to the profile is
  listed in `dropped` and shown in the Provenance tab. This is deliberate: those lines were fabricated
  by the model.
- **Model output limits.** If the model stops because it hit its token ceiling
  (`finishReason === "length"`), the resume carries a note saying it may be incomplete, rather than
  looking merely short.
- **Coverage gaps.** Requirements with no supporting evidence appear in the Gaps tab and are never
  padded into the body.

Sections that are not tuned per job — **projects, awards and publications** — are carried through
verbatim into all four formats. They used to be dropped entirely; that is fixed.

All schemas are Zod-first in `src/lib/schemas/`:
`CandidateProfile`, `OpenQuestion`, `JobPostingSpec`, `CoverageMatrix`, `CritiqueReport`, `TailoredResume`.

Extraction, provenance, guarding and export are deterministic and local. The reasoning steps —
interview questions, job analysis, critique and tailoring — call a large language model through
OpenRouter, so **the text of the resume or job posting is sent to that provider** when you ask for
those steps. Files, the stored workspace, and anything you do not run through a reasoning step never
leave the machine. See *AI layer* below, including how to run without a model.

## AI layer

Four stages use a model; everything else is deterministic:

| Stage | Uses a model for |
| --- | --- |
| `interview_questioner` | Questions about the specific ambiguity in your history |
| `job_url_analyzer` | Separating must-haves from nice-to-haves, seniority, implied signals |
| `resume_critic` | Positioning, impact and level judgement from a hiring-manager perspective |
| `resume_tailor` | Rephrasing and prioritising bullets for one posting |

### Keys

Keys are read at call time from `C:\Users\Craig\Documents\AI APIKeys\provider-keys.json` (override with
`PROVIDER_KEYS_PATH`). Nothing is copied into `.env` files, the workspace store, or build output. The
file is cached against its mtime, so **editing a key takes effect on the next request without a
restart**. The resolver accepts a flat map (`{"openrouter": "…"}`), `OPENROUTER_API_KEY`-style names,
nested provider maps, and `{"openrouter": {"apiKey": "…"}}`.

Only a masked form (`sk-or-…cc7b`) is ever displayed, and upstream error text is passed through
`redact()` before it reaches a log or a response.

### Models

Default: OpenRouter `deepseek/deepseek-v4.1-flash-1017`. Per-stage overrides need no code change:

```bash
RESUME_AI_MODEL_RESUME_TAILOR=anthropic/claude-sonnet-4.5   # one stage
RESUME_AI_MODEL=deepseek/deepseek-chat                       # every stage
RESUME_AI_PROVIDER=openai                                    # switch provider explicitly
```

On OpenRouter, ids legitimately contain a slash, so a vendor prefix in the model id is preserved
rather than treated as a provider switch. `/settings` shows the resolved routing table, which
providers have keys, and recent token/latency/cost totals per run.

### Failure behaviour

There is no silent fallback to keyword matching. If the key is missing, the provider rejects it, the
call times out, or the output fails its schema, the route returns a 502 naming the stage and the next
step, and the UI says so. The deterministic pipeline is available only when explicitly requested
(`useDeterministic` on the critique and tailor routes, `?deterministic=1` on the interview).

### What the model may not do

`assertGrounded` runs over everything it writes:

- every generated line must trace to a quote from the resume or a typed answer;
- numbers are compared **value and unit**, so 840ms cannot become 840 days and 6 engineers cannot
  become 6 million customers;
- a named tool, vendor or credential must already exist somewhere in the profile, so a posting asking
  for Rust cannot put Rust in your resume.

Tailoring is deliberately allowed to **rephrase**, because that is the point of it — so the tailor
guard judges facts rather than wording, and a second `verifyArtifact` pass re-checks the finished
document. Rejected lines are reported, never quietly dropped. When the model's rewrite fails entirely,
the deterministic tailor rebuilds from the candidate's own words and the UI says that is what
happened.

No extraction is deterministic-and-model-free any more, but every fact the model proposes is still
schema-validated and provenance-checked before it is stored.

## Running it

```bash
npm install
npm run dev          # http://localhost:3000
npm run verify       # typecheck + lint + tests + production build
```

The production smoke test exercises every API route end to end:

```powershell
npm run build
npm run start -- -p 3411
powershell -ExecutionPolicy Bypass -File scripts/smoke.ps1
```

Workspace data is stored as JSON under the OS app-data directory
(`%APPDATA%\ResumeIntelligence` on Windows). Override it with `RESUME_INTEL_DATA_DIR`.

## Agent access (MCP server)

The server **ships with the app**: `mcp/server.mjs` is committed and self-contained, so a user
needs no build step and no `node_modules` to launch it. The app still does not start it — a host
spawns it as a separate process, and the two share only the workspace file on disk. It runs over
stdio and never touches the provider keys.

Regenerate the bundle after changing `src/mcp/`:

```bash
npm run build:mcp    # rewrites the committed mcp/server.mjs
npm run mcp:smoke    # runs a full workflow over real MCP stdio
```

Nine tools cover the whole workflow: `get_workspace`, `import_resume`, `create_profile`,
`answer_question`, `analyze_job`, `tailor_resume`, `critique_resume`, `edit_resume`,
`save_resume`. Full documents are exposed as **resources** (`resume://current`, `profile://current`,
`job://current`, `questions://open`) rather than as tool output, so an agent reads them only when it
needs them. Two **prompts** carry the grounding rule and a review checklist.

`import_resume(path)` only reads inside the app data folder, the save folder, and folders listed in
`RESUME_BUILDER_MCP_ROOTS`, so it cannot become a general-purpose file reader.

The tool set is deliberately smaller than the internal API. There is no separate getter per
document, no per-stage tool, and no shell or raw-fetch tool — the reasoning behind each inclusion
and rejection is written up in [docs/mcp-tool-design.md](docs/mcp-tool-design.md).

Add it to a client's config:

```json
{
  "mcpServers": {
    "resume-builder": {
      "command": "node",
      "args": ["C:/repos/resume-builder/mcp/server.mjs"]
    }
  }
}
```

## Screens

`/start` is the entry point and the only screen that belongs to no profile. It offers a resume
upload, shows what the parser found without saving anything, and creates a profile for the person
the resume names. Existing profiles are listed below it and are entered only by an explicit click:
there is no default profile, and no profile is ever selected on a visitor's behalf.

The four screens form a single guided flow, and every page states which step it is and what to do
next. The sidebar marks completed steps with a check.

1. **Import or build** (`/import`) - upload PDF/DOCX, paste text, or choose *Build one* (`/build`) when
   there is no existing resume. Both routes produce the same master profile.
2. **Master profile** (`/profile`) - adaptive interview ranked by information gain, plus the
   provenanced career timeline.
3. **Critique** (`/critique`) - rubric scores, prioritized findings, and grounded rewrites.
4. **Target job** (`/tailor`) - fetch or paste a posting, inspect requirement coverage, generate a
   variant, audit provenance line by line, review open gaps.

### Profiles and who owns a resume

A profile is a person, and a profile *is* a workspace: `workspaceId === profileId`, sent as the
`x-workspace-id` header. A request without one is refused rather than defaulting to shared data.

`/api/ingest` protects the boundary in three ways:

- **No header, no write.** The parse is returned as a preview so a caller can create a profile from
  it first.
- **`x-import-mode: preview`** parses without writing, even when a profile header is present. The
  start page uses this so dropping a resume there can never land in whoever happens to be selected.
- **`x-import-intent`** answers the person question. When the resume names someone other than the
  open profile, nothing is written and the response carries `needsIdentityChoice`; the client then
  sends `new` (save under the resume's person) or `existing` (confirm it is the same person).
  Imported documents are the authority on identity, so a re-import replaces the previous person's
  contact details rather than merging them.

### Starting without a resume

`/build` is a form for candidates who have no document to upload. They enter contact details, roles
with dates, achievement lines, skills, education, and certifications.

`authorProfile` (in `src/lib/workers/profile-author.ts`) turns that input into a normal
`CandidateProfile`. Every entry is recorded as a `user_answer` provenance record holding the typed
text verbatim, so the same `assertGrounded` guard that protects imported resumes also protects typed
ones: a line can only ship if it traces to something the candidate actually stated. Unchanged rows
keep their previous citations, so re-saving a profile that began life as a resume does not discard
its resume provenance.

`/api/interview` also bootstraps: when no profile exists it returns a blank one plus backbone
questions (name, email, most recent role, a first achievement, strongest skills) instead of a 404, so
someone can also start from the interview rather than the form.

UI conventions live in `src/app/globals.css` (design tokens, components) and
`src/components/` (`ui.tsx` for page header/empty state/step rail, `icons.tsx` for the inline icon
set, `resume-document.tsx` for the print-style preview). Fonts are self-hosted through the `geist`
package, so the build needs no network access. Each page implements its own loading, empty, and
error states; empty states always name the next action.

## Grounding guard in detail

`assertGrounded` (in `src/lib/workers/resume-tailor.ts`) is deliberately strict. It is applied to
every bullet and to the generated summary:

- a generated line with no resolvable provenance is rejected;
- number tokens are compared as **value|unit**, so `840 days`, `840ms`, and `840` are all different
  claims and `6 million` is not satisfied by `6`;
- content words that appear nowhere in the source quotes are rejected, which catches invented
  awards, technologies, and narrative even when no number is involved;
- rejected lines are listed in the response as `dropped` and in the resume's `notes`.

This is what makes the adversarial "the job asks for Rust" case safe: Rust is reported as a gap and
never appears in the generated resume. See `tests/grounding.test.ts`.

`verifyArtifact` then re-checks the finished document: it re-runs `assertGrounded` against each
line's recorded source quotes, so a line whose text drifted from its provenance is caught even if the
tailor let it through. It also requires the summary to be provenanced and the structure to be
ATS-readable.

## Coverage scoring

Requirement matching is word-based, not single-keyword. Each requirement is reduced to significant
words (generic words like "experience", "years", "strong" are dropped), stemmed so
"leading"/"led" and "migrations"/"migration" can meet, and expanded with a small synonym table. A
requirement is covered when at least half its significant words plus a synonym hit appear in a
candidate line.

Two deliberate rules prevent inflated fit scores:

- **Tenure is not skill evidence.** `10+ years of software engineering experience` is satisfied by
  the dated timeline; `5+ years Kubernetes` is **not**, because tenure says nothing about Kubernetes.
- **A bare keyword list is not evidence.** A skill only counts once it has a provenance record or
  the user has confirmed it.
- **Short terms need a distinctive match.** A two-character skill like `Go` cannot be satisfied by
  "going-live": short words are only considered when they are on a small allow-list of real skills
  (`go`, `c`, `r`, `sql`, `qa`, `ml`, and similar).

## Testing

```bash
npm test
```

Coverage includes: multi-format parsing, chronology and role segmentation, vague-claim detection,
question ranking and stable question ids, contradiction detection on overlapping dates, job
requirement bucketing, private URL rejection including every redirect hop, coverage scoring
(including the tenure-vs-skill distinction, short skills like SQL, and stemming that does not
double-count a word), critique scoring, tailoring provenance, the
hallucination guard (unit substitution, magnitude changes, invented awards, missing provenance),
interview denial handling, education/certification provenance, from-scratch authoring and its
bootstrap interview, artifact verification, one-page
budgets, layout options, and DOCX/PDF byte validity.

## Milestone status

| Milestone | Status |
| --- | --- |
| Foundation and schemas | Done |
| Parser + profile + Q&A loop | Done |
| Job URL pipeline + matching | Done |
| Critic + tailor + renderer | Done |
| Evaluation and guardrails | Done (164 tests) |

## Deliberately not included yet

These are listed in the product brief as enhancements. They are **not** stubbed, and the UI does not
pretend to offer them:

- Cover letter / outreach angle generator
- Interview-prep story bank
- Multi-job comparison matrix
- Optional role researcher (external company research)
- Master "brag / evidence vault" beyond the running profile

**Redaction** is applied automatically to every outbound model request, not on demand.

The **contact vault** lives in one local file (`%APPDATA%\ResumeIntelligence\contacts.json`,
override with `RESUME_INTEL_CONTACTS_PATH`) holding name, email, phone, mobile, postal address and
links. It serves two purposes: it is the source of the header on every generated resume, and it is the
list of literals stripped before a request leaves the process. Edit it in **Settings → Contact
details**, or with the script:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action show
powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action set -Email me@example.com -Phone "(415) 555-0142"
powershell -ExecutionPolicy Bypass -File scripts/contacts.ps1 -Action preview   # what a model would receive
```

Redaction is **reversible**: each match becomes a token (`⟦EMAIL1⟧`), the model reasons over tokens,
and the real values are restored into its output before anything is stored or exported. So the model
never sees your details and the resume you get back still has them.

Pattern detection runs alongside the vault, so an email or phone the vault does not know about — a
reference's address, a client's number in a bullet — is still removed. Deliberately conservative:

- a digit run next to a unit or currency (`840ms`, `$18M`, `4.2%`, `99.99%`) is a metric, never a phone;
- a "City, ST" pair only counts as an address when it carries a real postcode, because otherwise it
  matches `TypeScript, Go` and deletes the skills section — this was found in a live run and is now a
  regression test;
- nothing matches across a line break.

Verified on a real OpenRouter call: the outgoing body contained none of the name, email, phone or
address, while `840ms` survived intact and the critique still score 70.




