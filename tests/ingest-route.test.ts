import { describe, expect, it, beforeEach, afterEach } from "vitest";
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
