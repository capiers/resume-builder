import type { CandidateProfile } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import type { CritiqueReport } from "../schemas/critique";
import type { ProvenanceMapEntry, TailoredResume } from "../schemas/tailored";
import type { ModelTelemetry } from "../ai/openrouter";
import type { StoredResume } from "../store/profiles";

export type StageId =
  | "resume_parser"
  | "profile_builder"
  | "interview_questioner"
  | "job_fetcher_extractor"
  | "job_url_analyzer"
  | "resume_critic"
  | "resume_tailor"
  | "grounding_verifier"
  | "format_renderer";

export interface StageRecord {
  stage: StageId;
  status: "ok" | "error" | "skipped";
  startedAt: string;
  durationMs: number;
  detail: string;
  inputHash?: string;
  /** Present only for stages that called a model. */
  model?: {
    provider: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    latencyMs: number;
    estimatedCostUsd: number | null;
  };
}

export interface PipelineRun {
  id: string;
  createdAt: string;
  stages: StageRecord[];
  /** true when every stage that ran used no model calls */
  deterministic: boolean;
  /** Totals across the stages that called a model, for the run summary. */
  ai?: {
    calls: number;
    totalTokens: number;
    estimatedCostUsd: number | null;
    latencyMs: number;
  };
}

import { DEFAULT_SAVE_PREFERENCES, type SavePreferences, type SavedFile } from "../store/saves";

export interface WorkspaceState {
  profile?: CandidateProfile;
  job?: JobPostingSpec;
  critique?: CritiqueReport;
  resume?: TailoredResume;
  provenanceMap?: ProvenanceMapEntry[];
  dropped?: string[];
  runs: PipelineRun[];
  /** Where and how resumes are saved to disk, and which files were written. */
  savePreferences?: SavePreferences;
  savedFiles?: SavedFile[];
  /**
   * Every resume built under this profile. `resume` above mirrors whichever of these is
   * active, so existing code that reads one resume keeps working.
   */
  resumes?: StoredResume[];
  activeResumeId?: string;
}

export const EMPTY_STATE: WorkspaceState = { runs: [], savePreferences: DEFAULT_SAVE_PREFERENCES, savedFiles: [] };

function summarise(telemetry: ModelTelemetry): NonNullable<StageRecord["model"]> {
  return {
    provider: telemetry.provider,
    model: telemetry.model,
    promptTokens: telemetry.promptTokens,
    completionTokens: telemetry.completionTokens,
    totalTokens: telemetry.totalTokens,
    latencyMs: telemetry.latencyMs,
    estimatedCostUsd: telemetry.estimatedCostUsd,
  };
}

/** In-memory pipeline orchestration with stage records (used by API routes per request). */
export class PipelineRecorder {
  private readonly stages: StageRecord[] = [];
  private readonly id: string;
  private readonly createdAt: string;

  constructor(id = `run.${Date.now()}`) {
    this.id = id;
    this.createdAt = new Date().toISOString();
  }

  /** Record a deterministic stage. */
  record<T>(stage: StageId, detail: string, fn: () => T): T {
    const started = Date.now();
    try {
      const result = fn();
      this.stages.push({
        stage,
        status: "ok",
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        detail,
      });
      return result;
    } catch (error) {
      this.stages.push({
        stage,
        status: "error",
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        detail: (error as Error).message,
      });
      throw error;
    }
  }

  /** Record an async stage that called a model, capturing its telemetry. */
  async recordModel<T>(
    stage: StageId,
    detail: string,
    fn: () => Promise<{ data: T; telemetry: ModelTelemetry }>,
  ): Promise<T> {
    const started = Date.now();
    try {
      const { data, telemetry } = await fn();
      this.stages.push({
        stage,
        status: "ok",
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        detail,
        model: summarise(telemetry),
      });
      return data;
    } catch (error) {
      this.stages.push({
        stage,
        status: "error",
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        detail: (error as Error).message,
      });
      throw error;
    }
  }

  skip(stage: StageId, reason: string): void {
    this.stages.push({
      stage,
      status: "skipped",
      startedAt: new Date().toISOString(),
      durationMs: 0,
      detail: reason,
    });
  }

  toRun(): PipelineRun {
    const modelled = this.stages.filter((s) => s.model);
    const ai =
      modelled.length === 0
        ? undefined
        : {
            calls: modelled.length,
            totalTokens: modelled.reduce((n, s) => n + (s.model?.totalTokens ?? 0), 0),
            estimatedCostUsd: modelled.some((s) => s.model?.estimatedCostUsd == null)
              ? null
              : modelled.reduce((n, s) => n + (s.model?.estimatedCostUsd ?? 0), 0),
            latencyMs: modelled.reduce((n, s) => n + (s.model?.latencyMs ?? 0), 0),
          };
    return {
      id: this.id,
      createdAt: this.createdAt,
      stages: this.stages,
      deterministic: modelled.length === 0,
      ai,
    };
  }
}
