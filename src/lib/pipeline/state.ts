import type { CandidateProfile } from "../schemas/profile";
import type { JobPostingSpec } from "../schemas/job";
import type { CritiqueReport } from "../schemas/critique";
import type { ProvenanceMapEntry, TailoredResume } from "../schemas/tailored";

export type StageId =
  | "resume_parser"
  | "profile_builder"
  | "job_fetcher_extractor"
  | "resume_critic"
  | "resume_tailor"
  | "format_renderer";

export interface StageRecord {
  stage: StageId;
  status: "ok" | "error" | "skipped";
  startedAt: string;
  durationMs: number;
  detail: string;
  inputHash?: string;
}

export interface PipelineRun {
  id: string;
  createdAt: string;
  stages: StageRecord[];
  /** true when every stage that ran used no model calls */
  deterministic: boolean;
}

export interface WorkspaceState {
  profile?: CandidateProfile;
  job?: JobPostingSpec;
  critique?: CritiqueReport;
  resume?: TailoredResume;
  provenanceMap?: ProvenanceMapEntry[];
  dropped?: string[];
  runs: PipelineRun[];
}

export const EMPTY_STATE: WorkspaceState = { runs: [] };

/** In-memory pipeline orchestration with stage records (used by API routes per request). */
export class PipelineRecorder {
  private readonly stages: StageRecord[] = [];
  private readonly id: string;
  private readonly createdAt: string;

  constructor(id = `run.${Date.now()}`) {
    this.id = id;
    this.createdAt = new Date().toISOString();
  }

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
    return { id: this.id, createdAt: this.createdAt, stages: this.stages, deterministic: true };
  }
}
