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

All schemas are Zod-first in `src/lib/schemas/`:
`CandidateProfile`, `OpenQuestion`, `JobPostingSpec`, `CoverageMatrix`, `CritiqueReport`, `TailoredResume`.

Every extraction is deterministic and local. No model calls are made, so results are reproducible and
no career data leaves the machine.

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

## Screens

The four screens form a single guided flow, and every page states which step it is and what to do
next. The sidebar marks completed steps with a check.

1. **Import or build** (`/import`) - upload PDF/DOCX, paste text, or choose *Build one* (`/build`) when
   there is no existing resume. Both routes produce the same master profile.
2. **Master profile** (`/profile`) - adaptive interview ranked by information gain, plus the
   provenanced career timeline.
3. **Critique** (`/critique`) - rubric scores, prioritized findings, and grounded rewrites.
4. **Target job** (`/tailor`) - fetch or paste a posting, inspect requirement coverage, generate a
   variant, audit provenance line by line, review open gaps.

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
| Evaluation and guardrails | Done (80 tests) |

## Deliberately not included yet

These are listed in the product brief as enhancements. They are **not** stubbed, and the UI does not
pretend to offer them:

- Cover letter / outreach angle generator
- Interview-prep story bank
- Multi-job comparison matrix
- Optional role researcher (external company research)
- Master "brag / evidence vault" beyond the running profile

**Redaction** exists as a real but narrow feature: `POST /api/workspace {redact: true}` returns a
copy of the workspace with name, email, phone, location, and links replaced, leaving the stored
workspace untouched. It is not applied automatically to any outbound call, because this build makes
no outbound model calls at all. If cloud model calls are added later, redaction must be wired into
that path before it ships.
