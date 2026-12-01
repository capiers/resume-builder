"use client";

import { currentProfileId } from "./profile-context";

/**
 * The workspace header for a request. There is no default profile, so when none is chosen the
 * header is omitted and the server refuses the request with a message rather than writing into
 * a shared workspace.
 */
export function workspaceHeader(): Record<string, string> {
  const id = currentProfileId();
  return id ? { "x-workspace-id": id } : {};
}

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
