import { NextResponse } from "next/server";
import { deleteWorkspace, loadWorkspace, redactContact, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const state = await loadWorkspace(workspaceId);
  return NextResponse.json({
    ok: true,
    state,
    // Reported so the UI never claims redaction is available when it is not wired.
    redaction: {
      available: true,
      note: "Use POST {redact: true} to receive a copy with contact details removed before sharing it with any external tool.",
    },
  });
}

/**
 * Redaction is a copy-on-request operation: the stored workspace is never mutated,
 * so nothing is silently lost and the user decides when to share a redacted view.
 */
export async function POST(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const body = (await request.json().catch(() => ({}))) as { redact?: boolean };
  const state = await loadWorkspace(workspaceId);
  if (body.redact) {
    return NextResponse.json({ ok: true, state: redactContact(state), redacted: true });
  }
  return NextResponse.json({ ok: true, state, redacted: false });
}

export async function DELETE(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  await deleteWorkspace(workspaceId);
  return NextResponse.json({ ok: true });
}
