import { NextResponse } from "next/server";
import { render, type RenderFormat } from "@/lib/workers/renderer";
import { loadWorkspace, requireWorkspaceId, NO_PROFILE } from "@/lib/store/workspace";

export const runtime = "nodejs";

const FORMATS = new Set<RenderFormat>(["md", "txt", "docx", "pdf"]);

export async function GET(request: Request): Promise<Response> {
  const workspaceId = requireWorkspaceId(request);
  if (!workspaceId) return NextResponse.json(NO_PROFILE, { status: 400 });
  const url = new URL(request.url);
  const format = (url.searchParams.get("format") ?? "md") as RenderFormat;
  if (!FORMATS.has(format)) {
    return NextResponse.json({ ok: false, error: "Unsupported format. Use md, txt, docx, or pdf." }, { status: 400 });
  }
  const state = await loadWorkspace(workspaceId);
  if (!state.resume) {
    return NextResponse.json({ ok: false, error: "No tailored resume yet." }, { status: 404 });
  }
  const file = await render(state.resume, format);
  const body = typeof file.body === "string" ? file.body : Buffer.from(file.body as Uint8Array);
  return new Response(body as unknown as BodyInit, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "no-store",
    },
  });
}
