"use client";

import { currentProfileId } from "./profile-context";

/**
 * The workspace header is resolved per request, not at module load: the active profile can
 * change while the app is open, and a frozen constant would keep talking to the old one.
 */
export function workspaceHeader(): Record<string, string> {
  return { "x-workspace-id": currentProfileId() };
}

/** Kept for callers that import it directly; prefer `workspaceHeader()`. */
export const WORKSPACE_HEADER = { "x-workspace-id": "default" } as const;

/** A field-level validation problem returned by an API route. */
export interface FieldIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly issues: FieldIssue[];
  /** A concrete next step supplied by the server, for example how to fix a missing key. */
  readonly hint?: string;

  constructor(message: string, issues: FieldIssue[] = [], hint?: string) {
    super(message);
    this.name = "ApiError";
    this.issues = issues;
    this.hint = hint;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...workspaceHeader(),
      ...(init?.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });
  const text = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(`Unexpected response from ${path} (${response.status}).`);
  }
  if (!response.ok) {
    const err = data as { error?: string; hint?: string; issues?: FieldIssue[] };
    throw new ApiError(
      [err.error, err.hint].filter(Boolean).join(" ") || `Request failed (${response.status}).`,
      Array.isArray(err.issues) ? err.issues : [],
      err.hint,
    );
  }
  return data as T;
}

export function scoreTone(value: number): string {
  if (value >= 75) return "var(--good)";
  if (value >= 50) return "var(--warn)";
  return "var(--bad)";
}
