/** What the Worker's API sends, shared by the Worker and the app. */
import type { Plan } from "@shelf/core";

export interface MeterStatus {
  day: string;
  dailyCap: number;
  spent: number;
  reserved: number;
  available: number;
  visitorCallsLeft: number;
  live: boolean;
  resetsAt: number;
}

export interface ModelInfo {
  key: string;
  id: string;
  label: string;
}

export interface StatusResponse {
  live: MeterStatus;
  model: ModelInfo;
  promptVersion: string;
}

/** A question turned into a plan. The app works out the answer from the plan. */
export interface Planned {
  question: string;
  plan: Plan | null;
  fixes: string[];
  /** Why the model's last reply couldn't be used, when there is no plan. */
  errors: string[];
  model: ModelInfo;
  promptVersion: string;
  plannedAt: string;
  attempts: number;
  neurons: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  replies: string[];
}

export interface AskResponse extends Planned {
  /** True when the plan came from the cache: the same question was asked before. */
  cached: boolean;
  /** True for an example question answered from its recording (no call made). */
  recorded?: boolean;
  meter: MeterStatus | null;
}

export interface SqlResponse {
  question: string;
  sql: string | null;
  reply: string;
  model: ModelInfo;
  promptVersion: string;
  neurons: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
