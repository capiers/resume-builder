"use client";

export const WORKSPACE_HEADER = { "x-workspace-id": "default" } as const;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...WORKSPACE_HEADER, ...(init?.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}), ...init?.headers },
    cache: "no-store",
  });
  const text = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Unexpected response from ${path} (${response.status}).`);
  }
  if (!response.ok) {
    const err = data as { error?: string; hint?: string };
    throw new Error([err.error, err.hint].filter(Boolean).join(" "));
  }
  return data as T;
}

export function scoreTone(value: number): string {
  if (value >= 75) return "#1f6f4a";
  if (value >= 50) return "#8a5a12";
  return "#8c2f2f";
}
