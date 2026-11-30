import { NextResponse } from "next/server";
import { deleteWorkspace, loadWorkspace } from "@/lib/store/workspace";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  const state = await loadWorkspace(workspaceId);
  return NextResponse.json({ ok: true, state });
}

export async function DELETE(request: Request): Promise<Response> {
  const workspaceId = request.headers.get("x-workspace-id") ?? "default";
  await deleteWorkspace(workspaceId);
  return NextResponse.json({ ok: true });
}
