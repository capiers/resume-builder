import { expect, it, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { POST as ingest } from "@/app/api/ingest/route";

/**
 * The ingest route must work both ways: with no profile it returns a preview and writes
 * nothing, and with one it saves. Importing is how a new person gets a profile, so requiring
 * one first would be a deadlock.
 */
let dir: string;
let previous: string | undefined;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "ri-ingest-"));
  previous = process.env.RESUME_INTEL_DATA_DIR;
  process.env.RESUME_INTEL_DATA_DIR = dir;
});
afterEach(async () => {
  if (previous === undefined) delete process.env.RESUME_INTEL_DATA_DIR;
  else process.env.RESUME_INTEL_DATA_DIR = previous;
  await fs.rm(dir, { recursive: true, force: true });
});

const RESUME = [
  "Jordan Ellis",
  "jordan@example.com",
  "",
  "EXPERIENCE",
  "Staff Engineer, Northwind Payments",
  "Mar 2021 - Present",
  "- Led migration cutting p99 from 840ms to 210ms for 40M accounts",
  "",
  "SKILLS",
  "TypeScript, Kafka",
].join("\n");

function post(text: string, profileId?: string): Promise<Response> {
  return ingest(
    new Request("http://localhost/api/ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(profileId ? { "x-workspace-id": profileId } : {}),
      },
      body: JSON.stringify({ text }),
    }),
  );
}

it("previews without a profile and writes nothing", async () => {
  const response = await post(RESUME);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    ok: boolean;
    needsProfile: boolean;
    preview: { counts: { roles: number; skills: number }; suggestedName: string; identity: { name: string } };
  };

  expect(body.ok).toBe(true);
  expect(body.needsProfile).toBe(true);
  expect(body.preview.counts.roles).toBe(1);
  expect(body.preview.counts.skills).toBe(2);
  // The name is offered for the profile, and shown in the preview.
  expect(body.preview.suggestedName).toBe("Jordan Ellis");
  expect(body.preview.identity.name).toBe("Jordan Ellis");

  // Nothing on disk: no profile was created behind the user's back.
  expect(await fs.readdir(dir)).toEqual([]);
});

it("saves into a profile when one is given", async () => {
  const response = await post(RESUME, "profile-abc");
  const body = (await response.json()) as {
    ok: boolean;
    needsProfile: boolean;
    profile: { roles: Array<{ title: string }>; skills: Array<string | { name: string }> };
  };

  expect(body.needsProfile).toBe(false);
  expect(body.profile.roles[0]?.title).toBe("Staff Engineer");
  // Skills are objects with a name, not bare strings.
  expect(body.profile.skills.map((s) => (typeof s === "string" ? s : s.name))).toContain("Kafka");
  expect(await fs.readdir(dir)).toContain("profile-abc.json");
});

/**
 * Importing one person's resume into another person's profile must not merge them. This is the
 * bug that put Stacy Parr's career inside a profile called Craig Pierson.
 */
async function seedProfile(profileId: string, name: string): Promise<void> {
  const { buildProfile } = await import("@/lib/workers/profile-builder");
  const { parseResume } = await import("@/lib/workers/resume-parser");
  const { saveWorkspace } = await import("@/lib/store/workspace");
  const parsed = parseResume({ text: `${name}\n${(name.split(" ")[0] ?? "").toLowerCase()}@home.test`, sourceLabel: "seed" });
  const { profile } = buildProfile({ parsed });
  await saveWorkspace(profileId, { profile: { ...profile, identity: { ...profile.identity, name } }, runs: [], resumes: [] });
}

function postAs(text: string, profileId: string, intent?: "new" | "existing"): Promise<Response> {
  return ingest(
    new Request("http://localhost/api/ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-workspace-id": profileId,
        ...(intent ? { "x-import-intent": intent } : {}),
      },
      body: JSON.stringify({ text }),
    }),
  );
}

it("asks before merging a resume that names a different person", async () => {
  await seedProfile("profile-craig", "Craig Pierson");
  const response = await postAs(RESUME, "profile-craig");
  const body = (await response.json()) as {
    needsIdentityChoice?: boolean;
    existingProfile?: { name: string };
    detectedName?: string;
    profile?: unknown;
  };

  expect(body.needsIdentityChoice).toBe(true);
  expect(body.existingProfile?.name).toBe("Craig Pierson");
  expect(body.detectedName).toBe("Jordan Ellis");
  // Nothing was written: the open profile still belongs to Craig.
  const saved = JSON.parse(await fs.readFile(path.join(dir, "profile-craig.json"), "utf8")) as {
    profile: { identity: { name: string }; roles: unknown[] };
  };
  expect(saved.profile.identity.name).toBe("Craig Pierson");
  expect(saved.profile.roles).toEqual([]);
});

it("merges when the user says it is the same person", async () => {
  await seedProfile("profile-craig", "Craig Pierson");
  const body = (await (await postAs(RESUME, "profile-craig", "existing")).json()) as {
    needsIdentityChoice?: boolean;
    profile: { roles: Array<{ title: string }> };
  };

  expect(body.needsIdentityChoice).toBeUndefined();
  expect(body.profile.roles[0]?.title).toBe("Staff Engineer");
});

it("saves under the resume's person when the user asks for a new profile", async () => {
  await seedProfile("profile-craig", "Craig Pierson");
  const body = (await (await postAs(RESUME, "profile-craig", "new")).json()) as {
    profile: { identity: { name: string; email: string } };
  };

  expect(body.profile.identity.name).toBe("Jordan Ellis");
  expect(body.profile.identity.email).toBe("jordan@example.com");
});

it("does not ask when the name matches, allowing a middle name or initial", async () => {
  await seedProfile("profile-craig", "Craig Pierson");
  const same = RESUME.replace("Jordan Ellis", "Craig A. Pierson");
  const body = (await (await postAs(same, "profile-craig")).json()) as { needsIdentityChoice?: boolean };

  expect(body.needsIdentityChoice).toBeUndefined();
});

it("names the profile after the resume when the profile had no name", async () => {
  await seedProfile("profile-blank", "");
  const body = (await (await postAs(RESUME, "profile-blank")).json()) as { profile: { identity: { name: string } } };
  expect(body.profile.identity.name).toBe("Jordan Ellis");

  const index = JSON.parse(await fs.readFile(path.join(dir, "profiles.json"), "utf8")) as {
    profiles: Array<{ id: string; name: string }>;
  };
  expect(index.profiles.find((p) => p.id === "profile-blank")?.name).toBe("Jordan Ellis");
});

/**
 * The start page reads a resume before any profile exists. Even with a profile open in the
 * sidebar it must not write, or dropping a stranger's resume on the start screen would land
 * in whichever person happened to be selected.
 */
it("previews without writing even when a profile header is present", async () => {
  await seedProfile("profile-craig", "Craig Pierson");
  const before = await fs.readFile(path.join(dir, "profile-craig.json"), "utf8");

  const response = await ingest(
    new Request("http://localhost/api/ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-workspace-id": "profile-craig",
        "x-import-mode": "preview",
      },
      body: JSON.stringify({ text: RESUME }),
    }),
  );
  const body = (await response.json()) as {
    needsProfile?: boolean;
    profile?: unknown;
    preview?: { identity: { name: string }; counts: { roles: number } };
  };

  expect(body.profile).toBeUndefined();
  expect(body.preview?.identity.name).toBe("Jordan Ellis");
  expect(body.preview?.counts.roles).toBe(1);
  // Not even the person question: nothing was attempted, so there is nothing to resolve.
  expect(await fs.readFile(path.join(dir, "profile-craig.json"), "utf8")).toBe(before);
});

it("preview suggests the name from the resume, so the profile is one click", async () => {
  const response = await ingest(
    new Request("http://localhost/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-import-mode": "preview" },
      body: JSON.stringify({ text: RESUME }),
    }),
  );
  const body = (await response.json()) as { preview: { suggestedName: string } };
  expect(body.preview.suggestedName).toBe("Jordan Ellis");
  expect(await fs.readdir(dir)).toEqual([]);
});
