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

The `resume_tailor` worker runs a `assertGrounded` guard over every generated line: each number in a
line must already exist in that line's provenance quote. Anything else is **dropped and reported**,
never silently kept. Requirements with no supporting evidence are surfaced as **gaps**, never padded
with synthetic metrics.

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
powershell -File scripts/smoke.ps1
```

Workspace data is stored as JSON under the OS app-data directory
(`%APPDATA%\ResumeIntelligence` on Windows). Override it with `RESUME_INTEL_DATA_DIR`.

## Screens

1. **Import** (`/import`) - upload PDF/DOCX or paste text; see detected sections and parser notes.
2. **Master profile** (`/profile`) - adaptive interview ranked by information gain, plus the
   provenanced career timeline.
3. **Critique** (`/critique`) - rubric scores, prioritized findings, and grounded rewrites.
4. **Target job** (`/tailor`) - fetch or paste a posting, inspect requirement coverage, generate a
   variant, audit provenance line by line, review open gaps.

## Grounding guard in detail

`assertGrounded` (in `src/lib/workers/resume-tailor.ts`) is deliberately strict:

- a generated line with no provenance ids is rejected;
- every numeric token (`840ms`, `63%`, `$18M`) must appear in a source quote attached to that line;
- rejected lines are listed in the response as `dropped` and in the resume's `notes`.

This is what makes the adversarial "the job asks for Rust" case safe: Rust is reported as a gap and
never appears in the generated resume. See `tests/pipeline.test.ts`.

## Testing

```bash
npm test
```

Coverage includes: multi-format parsing, chronology and role segmentation, vague-claim detection,
question ranking, contradiction detection on overlapping dates, job requirement bucketing, private
URL rejection, coverage scoring, duration requirements, critique scoring, tailoring provenance,
the hallucination guard, one-page budgets, and DOCX/PDF byte validity.

## Milestone status

| Milestone | Status |
| --- | --- |
| Foundation and schemas | Done |
| Parser + profile + Q&A loop | Done |
| Job URL pipeline + matching | Done |
| Critic + tailor + renderer | Done |
| Evaluation and guardrails | Done (35 tests) |

## Deliberately not included yet

- Cover letter generator
- Interview-prep story bank
- Multi-job comparison matrix
- Optional role researcher (external company research) and any cloud model calls

These are listed in the product brief as enhancements. They are omitted here rather than stubbed,
so nothing pretends to exist that does not work.
