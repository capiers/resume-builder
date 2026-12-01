import { NextResponse } from "next/server";
import { AiResponseError, AiUnavailableError } from "../ai/openrouter";
import { KeyFileError, MissingKeyError, redact } from "../ai/keys";

/**
 * Turn an AI failure into a response a user can act on.
 *
 * The spec is explicit that the app must never quietly fall back to keyword stubs when
 * the model is unavailable, so every route returns a 502 with the provider's reason and
 * a concrete next step instead of degraded output.
 */
export function aiErrorResponse(error: unknown): NextResponse {
  if (error instanceof AiUnavailableError) {
    return NextResponse.json(
      { ok: false, error: redact(error.message), hint: error.hint, stage: error.stage, ai: true },
      { status: 502 },
    );
  }
  if (error instanceof AiResponseError) {
    return NextResponse.json(
      {
        ok: false,
        error: redact(error.message),
        hint: error.hint,
        detail: error.detail ? redact(error.detail) : undefined,
        stage: error.stage,
        ai: true,
      },
      { status: 502 },
    );
  }
  if (error instanceof MissingKeyError || error instanceof KeyFileError) {
    return NextResponse.json(
      { ok: false, error: redact(error.message), hint: error.hint, ai: true },
      { status: 502 },
    );
  }
  return NextResponse.json(
    { ok: false, error: redact((error as Error).message ?? "Unexpected error.") },
    { status: 400 },
  );
}
