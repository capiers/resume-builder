import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STARTED_AT = new Date().toISOString();

/**
 * Identity endpoint for the desktop shortcuts.
 *
 * The launchers on the Desktop open and stop this app by asking a port who it is. Without a
 * stable identifier they could only guess from the port number, which is how a shortcut for
 * one app ends up opening — or killing — a different one. `app` therefore differs per app:
 * "resume-builder" here, "vision-studio" for Vision Studio.
 *
 * `pid` lets the stop shortcut terminate exactly the process that answered, rather than
 * whatever happens to hold the port a moment later.
 *
 * Deliberately free of workspace data: it must stay cheap, and it must never touch the
 * contact vault or provider keys.
 */
export function GET(): Response {
  return NextResponse.json(
    {
      app: "resume-builder",
      name: "Resume Builder",
      pid: process.pid,
      startedAt: STARTED_AT,
    },
    {
      headers: {
        // A cached health check would report a process that has since stopped.
        "cache-control": "no-store",
      },
    },
  );
}
