import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import {
  PROFILE_COLORS,
  adoptLegacyWorkspace,
  deleteResume,
  listProfiles,
  listResumes,
  newId,
  removeProfileFromIndex,
  renameProfile,
  renameResume,
  syncActiveMirror,
  upsertProfile,
} from "@/lib/store/profiles";
import { deleteWorkspace, loadWorkspace, saveWorkspace } from "@/lib/store/workspace";

export const runtime = "nodejs";

/**
 * Profiles, and the resumes stored inside them.
 *
 * A profile is a workspace: creating one makes a new workspace file with a blank profile, so
 * every existing route keeps working by changing only which id it is given. Deleting a profile
 * removes its workspace file and its index entry.
 */

const CreateProfileBody = z.object({
  name: z.string().trim().min(1, "Give the profile a name.").max(80),
  color: z.enum(PROFILE_COLORS).optional(),
  /** Start from another profile's candidate facts (a fresh job search for the same person). */
  copyFrom: z.string().optional(),
});

const PatchBody = z.object({
  profileId: z.string().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  resumeId: z.string().optional(),
  resumeName: z.string().trim().min(1).max(120).optional(),
  /** Make this resume the one the rest of the app shows. */
  activeResumeId: z.string().optional(),
});

/** Every profile, with a compact view of its resumes. */
export async function GET(): Promise<Response> {
  // Adopt work saved before profiles existed, so a returning user sees their data rather
  // than an empty list. Idempotent, so calling it on every list is safe.
  await adoptLegacyWorkspace().catch(() => null);
  const profiles = await listProfiles();
  const detailed = await Promise.all(
    profiles.map(async (entry) => {
      const state = await loadWorkspace(entry.id);
      const resumes = listResumes(state).map((r) => ({
        id: r.id,
        name: r.name,
        updatedAt: r.updatedAt,
        jobTitle: r.jobTitle,
        company: r.company,
        style: r.style,
        roles: r.resume?.roles?.length ?? 0,
        bullets: r.resume?.roles?.reduce((n, role) => n + role.bullets.length, 0) ?? 0,
        editedLines: r.resume?.roles?.reduce((n, role) => n + role.bullets.filter((b) => b.edited).length, 0) ?? 0,
        active: r.id === state.activeResumeId,
      }));
      return {
        ...entry,
        hasProfile: Boolean(state.profile),
        candidateName: state.profile?.identity.name ?? "",
        resumeCount: resumes.length,
        resumes,
        // What the profile still lacks, so the card can say what is unfinished rather than
        // leaving the user to guess why there is nothing to tailor.
        missing: [
          (state.profile?.roles?.length ?? 0) === 0 ? "work history" : null,
          (state.profile?.skills?.length ?? 0) === 0 ? "skills" : null,
          !state.profile?.summary?.trim() ? "summary" : null,
        ].filter(Boolean) as string[],
      };
    }),
  );
  return NextResponse.json({ ok: true, profiles: detailed });
}

/** Create a profile. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = CreateProfileBody.parse(await request.json().catch(() => ({})));
    const id = newId("profile");
    const now = new Date().toISOString();

    let profile = undefined;
    if (body.copyFrom) {
      const source = await loadWorkspace(body.copyFrom);
      if (source.profile) {
        // Copy the candidate's facts but not their saved work: a duplicate is a fresh start
        // with the same history, not a second copy of the same applications.
        profile = { ...structuredClone(source.profile), id, updatedAt: now };
      }
    }

    await saveWorkspace(id, {
      ...(profile ? { profile } : {}),
      runs: [],
      resumes: [],
    });
    const summary = await upsertProfile({ id, name: body.name, color: body.color ?? "indigo" });

    return NextResponse.json({ ok: true, profile: summary });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { ok: false, error: error.issues[0]?.message ?? "That profile could not be created." },
        { status: 422 },
      );
    }
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}

/** Rename a profile or a resume, or switch the active resume. */
export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = PatchBody.parse(await request.json().catch(() => ({})));

    if (body.resumeId && body.resumeName) {
      const profileId = body.profileId ?? "";
      const state = await loadWorkspace(profileId);
      const renamed = renameResume(state, body.resumeId, body.resumeName);
      if (!renamed) {
        return NextResponse.json({ ok: false, error: "That resume no longer exists." }, { status: 404 });
      }
      await saveWorkspace(profileId, state);
      return NextResponse.json({ ok: true, resume: { id: renamed.id, name: renamed.name } });
    }

    if (body.activeResumeId) {
      const profileId = body.profileId ?? "";
      const state = await loadWorkspace(profileId);
      const exists = (state.resumes ?? []).some((r) => r.id === body.activeResumeId);
      if (!exists) {
        return NextResponse.json({ ok: false, error: "That resume no longer exists." }, { status: 404 });
      }
      state.activeResumeId = body.activeResumeId;
      syncActiveMirror(state);
      await saveWorkspace(profileId, state);
      return NextResponse.json({ ok: true, activeResumeId: state.activeResumeId });
    }

    if (body.profileId && body.name) {
      const summary = await renameProfile(body.profileId, body.name);
      if (!summary) {
        return NextResponse.json({ ok: false, error: "That profile no longer exists." }, { status: 404 });
      }
      return NextResponse.json({ ok: true, profile: summary });
    }

    return NextResponse.json({ ok: false, error: "Nothing to change." }, { status: 400 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ ok: false, error: "That change is not valid." }, { status: 422 });
    }
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}

/** Delete a profile, or one resume inside a profile. */
export async function DELETE(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const profileId = url.searchParams.get("profileId") ?? "";
  const resumeId = url.searchParams.get("resumeId") ?? "";

  try {
    // A resume: remove it from its profile only.
    if (profileId && resumeId) {
      const state = await loadWorkspace(profileId);
      if (!deleteResume(state, resumeId)) {
        return NextResponse.json({ ok: false, error: "That resume no longer exists." }, { status: 404 });
      }
      await saveWorkspace(profileId, state);
      return NextResponse.json({ ok: true, deleted: "resume", activeResumeId: state.activeResumeId ?? null });
    }

    // A profile: its workspace file and its index entry.
    if (profileId) {
      await removeProfileFromIndex(profileId);
      await deleteWorkspace(profileId);
      const remaining = await listProfiles();
      return NextResponse.json({ ok: true, deleted: "profile", remaining: remaining.length });
    }

    return NextResponse.json({ ok: false, error: "Say which profile to delete." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}
