# MCP tool design for resume-builder

The concrete spec this repo follows, produced by applying the generic "determining tools &
MCP servers from a codebase" engineering process to this codebase. It records what was found,
what was built, and — as importantly — what was deliberately not built.

## 1. Codebase audit & task inventory

### Entry points found

| Surface | What it is |
| --- | --- |
| 13 Next.js API routes (`/api/ingest`, `author`, `job`, `critique`, `tailor`, `edit`, `export`, `saves`, `saves/pick`, `interview`, `contacts`, `settings`, `workspace`) | The app's actual verbs, one HTTP route per user step |
| 17 worker modules in `src/lib/workers/` | Deterministic core: parse, build, fetch, tailor, critique, render, verify |
| `src/lib/store/` | Local-first JSON persistence (workspace, saves) |
| `src/lib/privacy/` | Contact vault and redaction at the model egress point |
| 5 Zod schemas in `src/lib/schemas/` | The canonical data contracts between stages |
| `scripts/contacts.ps1`, `scripts/smoke.ps1` | Operator scripts, not agent tasks |

There was **no existing MCP server, CLI, or agent-facing surface**. Tools therefore had to be
designed from the task model, not wrapped around an existing API.

### End-to-end tasks a user or agent actually performs

1. Get a resume into the system (import a file, or type one)
2. Fill the gaps in the profile by answering targeted questions
3. Point at a target job
4. Generate a tailored resume
5. Judge whether it is any good
6. Fix a line that reads badly
7. Save the result somewhere permanent

Every tool below maps to one of those seven. Nothing maps to an internal function name.

### Failure & friction hotspots (which shaped the design)

- **Ordering is mandatory.** `tailor` refuses without a profile *and* a job; `critique` wants a
  profile. An agent needs a cheap way to see what exists rather than discovering this by error.
- **Verbose outputs.** A parsed resume, a provenance map, and a full `TailoredResume` are each
  kilobytes of JSON. Returning them by default would flood the context window on every turn.
- **Stale derived state.** Importing a new resume discards the tailored resume; analysing a new
  job does the same. A tool that did not enforce this would let an agent tailor to job A and
  present a resume built for job B.
- **Grounded-by-construction vs. verified.** Editing is attributed to the user, so an edited
  line cannot fail the grounding check; a generated line can. Tools must distinguish these.
- **Network and disk are the only outward-facing risks.** One tool fetches URLs (private hosts
  already refused by `assertHttpUrl`); one writes files (already no-overwrite by construction).

### Trust & runtime boundaries

| Concern | Reality in this codebase |
| --- | --- |
| Runtime | Local, single-process, `node` |
| State | One JSON workspace per workspace id, no server-side session |
| Secrets | Provider keys read at call time from a path outside the repo; **the MCP tools never touch them** |
| Network | Only `analyze_job` (and the model stages), behind `assertHttpUrl` |
| Disk writes | Only `save_resume`, into a user-chosen folder |

## 2. Recommended tool set

**Nine tools, four resources, two prompts, one server.** Read tools are marked `readOnlyHint`;
the destructive ones (`import_resume`, `edit_resume`) are marked so.

| # | Tool | Task | Type | Composite? | Why this granularity |
| --- | --- | --- | --- | --- | --- |
| 1 | `get_workspace` | What exists right now | read | — | One cheap snapshot replaces three near-identical getters |
| 2 | `import_resume` | Get a resume in | write (destructive) | **composite** | Extract → parse → merge → rank questions always happen together and share one error path |
| 3 | `create_profile` | Build from scratch | write (destructive) | — | Distinct input shape (typed facts), distinct from parsing a file |
| 4 | `answer_question` | Close an evidence gap | write | — | Its own failure mode (unknown id) and its own confirmation semantics |
| 5 | `analyze_job` | Point at a role | write (soft) | **composite** | Fetch → strip → isolate body → extract → cache always travel together |
| 6 | `tailor_resume` | Generate | write | **composite** | Generation + verification + lint are one outcome; splitting would let an agent skip the check |
| 7 | `critique_resume` | Judge it | read | — | Standalone, no side effects, inspectable any number of times |
| 8 | `edit_resume` | Fix a line | write (destructive) | — | Standalone with a distinct risk profile and per-line semantics |
| 9 | `save_resume` | Persist | write (outward, to disk) | — | The only tool with a filesystem side effect; must be explicit |

### Tool vs. resource vs. prompt decisions

| Need | Chosen | Why not a tool |
| --- | --- | --- |
| Full resume text | **Resource** `resume://current` | Read-only, static between mutations, may be re-read without an action |
| Resume section outline | **Resource** `resume://current/outline` | A cheap structural snapshot |
| Full profile JSON | **Resource** `profile://current` | Passive reference data |
| Target job | **Resource** `job://current` | Passive reference data; raw page text dropped |
| Open questions | **Resource** `questions://open` | Read-only list; `answer_question` is the action |
| The grounding rule | **Prompt** `grounding-rules` | A convention to inject, not a capability |
| How to review a resume | **Prompt** `review-a-tailored-resume` | A repeatable checklist, not copy-pasted into every tool description |

### Candidates rejected, and why

| Candidate | Rejected because |
| --- | --- |
| `get_profile`, `get_job`, `get_resume` | Three near-identical read schemas competing for selection every turn; one snapshot + resources covers it |
| `parse_resume`, `build_profile`, `verify_artifact` as separate tools | They never run alone; splitting forces 3–4 call choreography and loses atomic error handling |
| `set_style`, `reorder_sections`, `set_accent` | The visual editor exists for this. A tool returning a restyled document would be a "god tool" with an unrelated shape; `tailor_resume(style:)` covers the one parameter worth exposing |
| `fetch_url` | Would be an unrestricted read of any URL; `analyze_job` scopes it and reuses the private-host guard |
| `run_shell`, `read_file` | Unrestricted access where `import_resume(path)` and `save_resume(directory)` already cover the real tasks |
| Unrestricted `import_resume(path)` reading any file | Rejected in favour of a **rooted** read: only the app data folder, the save folder, and `RESUME_BUILDER_MCP_ROOTS` are readable, so it cannot become a general file-reader |
| `list_saved_files` | Belongs in `get_workspace` counts; a full listing is a UI concern |
| `export_markdown` | `resume://current` already returns Markdown; `tailor_resume(includeMarkdown:)` covers one-shot use |

## 3. Server & transport architecture

- **One server**, `resume-builder`. All nine tools share one domain (a single candidate's job
  search), one workspace id, and one local data directory. Splitting would add connection
  overhead and credential surface for no selection benefit at nine tools.
- **stdio transport.** A local, single-client host spawns it. `stdout` is reserved for JSON-RPC:
  `src/mcp/main.ts` redirects the console methods to `stderr` *and* intercepts
  `process.stdout.write`, re-opening it only once the transport is constructed. A dependency
  writing directly to stdout therefore cannot corrupt the protocol.
- **Bundled** to `mcp/server.mjs` with esbuild. The host runs plain `node`, which cannot execute
  TypeScript, and the `@/` alias only resolves through a bundler.
- **No shared mutable session.** State is the workspace JSON on disk, so a crash or restart loses
  nothing and two clients cannot disagree about an in-memory copy.
- **Error convention.** Every handler catches and returns `isError: true` with a message plus a
  `Next step:` line naming the tool or input that fixes it. Unknown ids list the valid ones.
  Nothing returns an opaque stack trace or a silent empty success.
- **Mutation safety.** `import_resume` and `analyze_job` invalidate a resume built for the old
  input, so an agent cannot present a stale artifact. `answer_question` reports when an answer
  was too vague to count rather than implying the gap closed.
- **Concurrency.** All tools are synchronous over a small local JSON file; there are no billable
  or long-running external jobs to lock.

### Why the model-backed stages are not tools

`src/lib/workers/ai-*.ts` call a provider and bill the user per call. Exposing them as tools
would let an agent spend money in a loop. The MCP surface uses the deterministic path; the
billable rewrite stays a deliberate action in the app. This is a scoping decision, not an
oversight.

## 4. Verification & tuning plan

**Automated** (`tests/mcp/service.test.ts`, 32 cases): every tool's happy path, plus the failure
paths an agent will hit — missing file, missing profile, missing job, unknown role id, unknown
question id, unwritable folder, a private-host URL, a posting with no requirements, and an answer
too vague to count. Two invariants get their own tests: a tailored resume never contains a number
absent from the source, and a save never overwrites an existing file.

**Protocol-level** (`scripts/mcp-flow.mjs`): starts the same `mcp/server.mjs` a host would, over
real stdio, and runs import → analyze → tailor → critique → edit → save, asserting on each
response. This is what proves the bundle is loadable and the schemas are valid MCP.

**Post-build tuning — merge, split or trim after real use.** Signals to watch:

- If agents call `get_workspace` then a resource then `tailor_resume` every time, the snapshot is
  doing its job; leave it.
- If `critique_resume` is rarely called before `save_resume`, add a prompt that makes the review
  step default rather than changing the tools.
- If `edit_resume` is used mostly to fix one line, it is correctly scoped. If agents try to pass
  whole documents through it, split the summary and per-role paths.
- If `create_profile` and `import_resume` are never both used in one session, keep them apart —
  different input shapes; do not merge them into a mode switch.
- If `analyze_job`'s URL path fails often in practice (gated or JS-only boards), add the
  browser-rendered fallback rather than widening the tool.

## 5. Running it

The app itself does **not** load this server. They are deliberately separate: the server is a
host-launched child process (Claude Desktop or any MCP client spawns it), and the Next.js app
never starts, imports or supervises it. The two share nothing but the workspace JSON on disk —
which is why a resume tailored in the UI is the one `resume://current` returns.

The bundle is **committed**, so the server ships with the app and needs no build step on the
user's machine. It is self-contained (dependencies are inlined), so it runs with no
`node_modules` present. Regenerate it after changing `src/mcp/`:

```bash
npm run build:mcp    # rewrites mcp/server.mjs
npm run mcp:smoke    # full workflow over real MCP stdio
```

`npm install` also rebuilds it via `postinstall`, and `tests/mcp/bundle.test.ts` fails if the
committed file drifts from `src/mcp/server.ts` — a stale bundle is caught in CI rather than by a
user. If `mcp/server.mjs` is missing, that test and `Cannot find module` at launch both point at
the same fix: run the build.

Host configuration (Claude Desktop, or any MCP client) — see `mcp/config.example.json`:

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

The server uses the same data directory as the app, so a resume tailored in the UI is the one
`resume://current` returns. Set `RESUME_INTEL_DATA_DIR` to point both at a different workspace.

`import_resume(path)` only reads inside the app data folder, the save folder, and any folder
listed in `RESUME_BUILDER_MCP_ROOTS` (path-separator delimited). Add a folder there to import
resumes from it, or pass the contents as `text` instead.
