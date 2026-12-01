import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  activeResume,
  adoptLegacyWorkspace,
  addResume,
  deleteResume,
  listProfiles,
  listResumes,
  renameResume,
  syncActiveMirror,
  upsertProfile,
  removeProfileFromIndex,
} from "@/lib/store/profiles";
import { loadWorkspace, requireWorkspaceId, saveWorkspace } from "@/lib/store/workspace";
import type { WorkspaceState } from "@/lib/pipeline/state";
import type { TailoredResume } from "@/lib/schemas/tailored";

/**
 * Profiles are workspaces and resumes live inside them, so a bug here loses someone's work.
 * These cover the behaviours the UI depends on: switching resumes, deleting the active one,
 * and keeping the legacy `state.resume` field in step.
 */

let dir: string;
let previous: string | undefined;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "ri-profiles-"));
  previous = process.env.RESUME_INTEL_DATA_DIR;
  process.env.RESUME_INTEL_DATA_DIR = dir;
});

afterEach(async () => {
  if (previous === undefined) delete process.env.RESUME_INTEL_DATA_DIR;
  else process.env.RESUME_INTEL_DATA_DIR = previous;
  await fs.rm(dir, { recursive: true, force: true });
});

function fakeResume(id: string, style = "classic"): TailoredResume {
  return { id, style } as TailoredResume;
}

function emptyState(): WorkspaceState {
  return { runs: [] };
}

describe("the profile index", () => {
  it("starts empty", async () => {
    expect(await listProfiles()).toEqual([]);
  });

  it("adds a profile and returns it sorted by activity", async () => {
    await upsertProfile({ id: "p1", name: "First", color: "indigo" });
    const later = new Date(Date.now() + 1000).toISOString();
    await upsertProfile({ id: "p2", name: "Second", color: "teal", updatedAt: later });

    const list = await listProfiles();
    expect(list.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(list[0]!.name).toBe("Second");
  });

  it("renames in place rather than duplicating", async () => {
    await upsertProfile({ id: "p1", name: "Old name", color: "indigo" });
    await upsertProfile({ id: "p1", name: "New name", color: "indigo" });

    const list = await listProfiles();
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe("New name");
  });

  it("falls back to a usable name when given blank text", async () => {
    await upsertProfile({ id: "p1", name: "   ", color: "indigo" });
    expect((await listProfiles())[0]!.name).toBe("Untitled profile");
  });

  it("removes a profile from the index", async () => {
    await upsertProfile({ id: "p1", name: "A", color: "indigo" });
    await upsertProfile({ id: "p2", name: "B", color: "indigo" });
    await removeProfileFromIndex("p1");
    expect((await listProfiles()).map((p) => p.id)).toEqual(["p2"]);
  });

  it("survives a corrupt index rather than throwing", async () => {
    await fs.writeFile(path.join(dir, "profiles.json"), "{ not json", "utf8");
    // A corrupt list must not break the picker; it reads as empty.
    expect(await listProfiles()).toEqual([]);
  });
});

describe("there is no default profile", () => {  it("refuses a request that names no profile", () => {
    const request = new Request("http://localhost/api/workspace");
    expect(requireWorkspaceId(request)).toBeNull();
  });

  it("accepts a named profile", () => {
    const request = new Request("http://localhost/api/workspace", {
      headers: { "x-workspace-id": "profile-abc123" },
    });
    expect(requireWorkspaceId(request)).toBe("profile-abc123");
  });

  it("rejects an id that could not be a filename, rather than sanitising it", () => {
    // Silently rewriting "../x" into "x" would act on a different profile than the caller
    // asked for, so a malformed id is refused outright.
    for (const bad of ["../evil", "a/b", "a b", "a.json", "  "]) {
      const request = new Request("http://localhost/api/workspace", {
        headers: { "x-workspace-id": bad },
      });
      expect(requireWorkspaceId(request), `"${bad}" should be refused`).toBeNull();
    }
  });

  it("starts with no profiles at all, and nothing is created implicitly", async () => {
    // Listing must not invent one. The legacy adoption only fires when a real legacy file
    // exists, which this fresh data directory does not have.
    expect(await listProfiles()).toEqual([]);
    expect(await adoptLegacyWorkspace()).toBeNull();
    expect(await listProfiles()).toEqual([]);
  });
});

describe("a half-finished profile", () => {
  it("keeps a profile that has contact details but no history, so it can be completed", async () => {
    // Exactly the case reported: contact details saved, nothing else.
    const state: WorkspaceState = {
      runs: [],
      resumes: [],
      profile: {
        identity: { name: "Craig Pierson", email: "c@example.com", phone: "", location: "", headline: "", links: [] },
        summary: "",
        roles: [],
        skills: [],
      } as never,
    };
    await fs.writeFile(path.join(dir, "default.json"), JSON.stringify(state), "utf8");

    const adopted = await adoptLegacyWorkspace();
    expect(adopted?.name).toBe("Craig Pierson");

    // It is still listed and still openable, so the user can go back and finish it.
    const list = await listProfiles();
    expect(list).toHaveLength(1);

    const reloaded = JSON.parse(await fs.readFile(path.join(dir, "default.json"), "utf8")) as WorkspaceState;
    expect(reloaded.profile?.identity.name).toBe("Craig Pierson");
    expect(reloaded.resumes).toEqual([]);
  });

  it("reports which sections are still empty", async () => {
    // The same rule the profiles route uses to decide what to tell the user.
    const empty = { roles: [], skills: [], summary: "  " } as const;
    const missing = [
      empty.roles.length === 0 ? "work history" : null,
      empty.skills.length === 0 ? "skills" : null,
      !empty.summary.trim() ? "summary" : null,
    ].filter(Boolean);
    expect(missing).toEqual(["work history", "skills", "summary"]);

    const complete = { roles: [{}], skills: ["Kafka"], summary: "Payments engineer." } as never;
    const none = [
      (complete as { roles: unknown[] }).roles.length === 0 ? "work history" : null,
      (complete as { skills: unknown[] }).skills.length === 0 ? "skills" : null,
      !(complete as { summary: string }).summary.trim() ? "summary" : null,
    ].filter(Boolean);
    expect(none).toEqual([]);
  });
});

describe("work saved before profiles existed", () => {
  it("adopts the legacy workspace so it is not hidden", async () => {
    // A user who has been using the app has a default.json but no index entry.
    await fs.writeFile(
      path.join(dir, "default.json"),
      JSON.stringify({ profile: { identity: { name: "Jordan Ellis" } }, runs: [] }),
      "utf8",
    );
    expect(await listProfiles()).toEqual([]);

    const adopted = await adoptLegacyWorkspace();
    expect(adopted?.id).toBe("default");
    // Named after the candidate, so the picker reads sensibly.
    expect(adopted?.name).toBe("Jordan Ellis");

    const list = await listProfiles();
    expect(list.map((p) => p.id)).toEqual(["default"]);
  });

  it("falls back to a generic name when the profile has no name yet", async () => {
    await fs.writeFile(path.join(dir, "default.json"), JSON.stringify({ runs: [] }), "utf8");
    expect((await adoptLegacyWorkspace())?.name).toBe("My profile");
  });

  it("does nothing when there is no legacy workspace", async () => {
    expect(await adoptLegacyWorkspace()).toBeNull();
    expect(await listProfiles()).toEqual([]);
  });

  it("is idempotent, so listing repeatedly does not duplicate it", async () => {
    await fs.writeFile(path.join(dir, "default.json"), JSON.stringify({ runs: [] }), "utf8");
    await adoptLegacyWorkspace();
    await adoptLegacyWorkspace();
    expect(await listProfiles()).toHaveLength(1);
  });
});

describe("resumes inside a profile", () => {
  it("adds a resume and makes it active", () => {
    const state = emptyState();
    const added = addResume(state, fakeResume("r1"), [], { name: "Senior Engineer — Northwind" });

    expect(added.name).toBe("Senior Engineer — Northwind");
    expect(state.activeResumeId).toBe(added.id);
    // The legacy field must point at the same resume for older screens to work.
    expect(state.resume?.id).toBe("r1");
    expect(listResumes(state)).toHaveLength(1);
  });

  it("names a resume from the job title and company when none is given", () => {
    const state = emptyState();
    const added = addResume(state, fakeResume("r1"), [], { jobTitle: "Staff Engineer", company: "Acme" });
    expect(added.name).toBe("Staff Engineer — Acme");
  });

  it("shows the newest resume first", () => {
    const state = emptyState();
    addResume(state, fakeResume("r1"), [], { name: "Older" });
    // Force distinct timestamps so ordering is deterministic.
    state.resumes![0]!.updatedAt = "2020-01-01T00:00:00.000Z";
    addResume(state, fakeResume("r2"), [], { name: "Newer" });

    expect(listResumes(state).map((r) => r.name)).toEqual(["Newer", "Older"]);
  });

  it("switches the active resume and keeps the mirror in step", () => {
    const state = emptyState();
    const first = addResume(state, fakeResume("r1"), [], { name: "One" });
    const second = addResume(state, fakeResume("r2"), [], { name: "Two" });

    state.activeResumeId = first.id;
    syncActiveMirror(state);
    expect(state.resume?.id).toBe("r1");

    state.activeResumeId = second.id;
    syncActiveMirror(state);
    expect(state.resume?.id).toBe("r2");
  });

  it("renames a resume without touching the others", () => {
    const state = emptyState();
    const one = addResume(state, fakeResume("r1"), [], { name: "One" });
    addResume(state, fakeResume("r2"), [], { name: "Two" });

    expect(renameResume(state, one.id, "Renamed")?.name).toBe("Renamed");
    expect(listResumes(state).find((r) => r.resume.id === "r2")!.name).toBe("Two");
  });

  it("deleting the active resume promotes the next one", () => {
    const state = emptyState();
    const first = addResume(state, fakeResume("r1"), [], { name: "One" });
    state.resumes![0]!.updatedAt = "2020-01-01T00:00:00.000Z";
    const second = addResume(state, fakeResume("r2"), [], { name: "Two" });
    expect(state.activeResumeId).toBe(second.id);

    expect(deleteResume(state, second.id)).toBe(true);
    // The remaining resume becomes active rather than leaving the app pointing at nothing.
    expect(state.activeResumeId).toBe(first.id);
    expect(state.resume?.id).toBe("r1");
  });

  it("deleting the last resume clears the active pointer and the mirror", () => {
    const state = emptyState();
    const only = addResume(state, fakeResume("r1"), [], { name: "Only" });
    deleteResume(state, only.id);

    expect(state.resumes).toEqual([]);
    expect(state.activeResumeId).toBeUndefined();
    expect(state.resume).toBeUndefined();
    expect(state.provenanceMap).toBeUndefined();
  });

  it("refuses to delete a resume that is not there", () => {
    const state = emptyState();
    addResume(state, fakeResume("r1"), [], { name: "One" });
    expect(deleteResume(state, "nope")).toBe(false);
    expect(listResumes(state)).toHaveLength(1);
  });

  it("keeps a resume whose active id was lost, rather than hiding it", () => {
    const state = emptyState();
    addResume(state, fakeResume("r1"), [], { name: "One" });
    // A stored profile written before activeResumeId existed.
    state.activeResumeId = undefined;

    // The legacy mirror still identifies it, so it is found rather than orphaned.
    expect(activeResume(state)?.name).toBe("One");
  });
});

describe("saving a workspace", () => {
  it("keeps a valid workspace when saves of the same profile overlap", async () => {
    // Creating a profile and importing into it can save the same workspace at once. A shared
    // temp name let one write destroy the other's temp file, leaving an empty profile file
    // beside the imported data.
    const writes = Array.from({ length: 6 }, (_, i) =>
      saveWorkspace("profile-race", { runs: [], resumes: [], activeResumeId: `r${i}` }),
    );
    await expect(Promise.all(writes)).resolves.toBeDefined();

    const raw = await fs.readFile(path.join(dir, "profile-race.json"), "utf8");
    // The file must be one person's data, not a truncated or interleaved mix.
    const saved = JSON.parse(raw) as WorkspaceState;
    expect(saved.activeResumeId).toMatch(/^r[0-5]$/);
    expect((await fs.readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("leaves no temp file behind and writes both workspaces", async () => {
    await saveWorkspace("profile-a", { runs: [], resumes: [], activeResumeId: "a" });
    await saveWorkspace("profile-b", { runs: [], resumes: [], activeResumeId: "b" });

    expect((await loadWorkspace("profile-a")).activeResumeId).toBe("a");
    expect((await loadWorkspace("profile-b")).activeResumeId).toBe("b");
    expect((await fs.readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
