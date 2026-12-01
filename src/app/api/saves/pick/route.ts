import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveSaveDir } from "@/lib/store/saves";

export const runtime = "nodejs";

const run = promisify(execFile);

/**
 * Ask the OS for a folder, so the user does not have to type a path.
 *
 * Windows has a one-line shell picker. Other platforms return `available: false` and the
 * settings screen simply shows the text field, which always works.
 */
export async function POST(request: Request): Promise<Response> {
  let startIn = "";
  try {
    const body = (await request.json().catch(() => ({}))) as { directory?: unknown };
    if (typeof body.directory === "string" && body.directory.trim()) startIn = body.directory.trim();
  } catch {
    // A malformed body just means "no starting folder".
  }

  if (process.platform !== "win32") {
    return NextResponse.json({
      ok: false,
      available: false,
      error: "The folder picker is available on Windows. Type the folder path instead.",
    });
  }

  const escaped = (value: string) => value.replace(/'/g, "''");
  // Shell.Application opens the modern "select a folder" dialog on Vista and later.
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$dialog.Description = 'Choose where saved resumes go'",
    "$dialog.ShowNewFolderButton = $true",
    startIn ? `$dialog.SelectedPath = '${escaped(startIn)}'` : "",
    "$result = $dialog.ShowDialog()",
    "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }",
  ]
    .filter(Boolean)
    .join("; ");

  try {
    const { stdout } = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
      { timeout: 120_000, windowsHide: false },
    );
    const chosen = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
    if (!chosen) return NextResponse.json({ ok: false, available: true, cancelled: true });
    return NextResponse.json({ ok: true, available: true, directory: resolveSaveDir({ directory: chosen }) });
  } catch (error) {
    return NextResponse.json({ ok: false, available: true, error: (error as Error).message }, { status: 500 });
  }
}
