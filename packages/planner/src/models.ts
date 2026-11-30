/** The Workers AI models the planner can use, with their prices. */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelInput {
  messages: ChatMessage[];
  max_tokens: number;
  temperature: number;
}

export interface ModelReply {
  text: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
}

export interface WorkersAiModel {
  key: string;
  id: string;
  label: string;
  /** Neurons per million tokens (Workers AI pricing, checked 2026-11-26). */
  neuronsPerMTok: { input: number; output: number };
  /** Template options, e.g. thinking off for Gemma. */
  templateKwargs?: Record<string, unknown>;
}

export type ModelRunner = (model: WorkersAiModel, input: ModelInput) => Promise<ModelReply>;

export const WORKERS_AI_MODELS: readonly WorkersAiModel[] = [
  {
    key: "gemma-4",
    id: "@cf/google/gemma-4-26b-a4b-it",
    label: "Gemma 4 26B",
    neuronsPerMTok: { input: 9091, output: 27273 },
    templateKwargs: { enable_thinking: false },
  },
];

export const findModel = (key: string) => WORKERS_AI_MODELS.find((m) => m.key === key);

/** Neurons for a call: what Workers AI reported, or the price table applied to the token counts. */
export function neuronsOf(model: WorkersAiModel, usage: ModelReply["usage"]): number {
  if (usage?.neurons !== undefined) return usage.neurons;
  const input = usage?.prompt_tokens ?? 0;
  const output = usage?.completion_tokens ?? 0;
  return (input * model.neuronsPerMTok.input + output * model.neuronsPerMTok.output) / 1e6;
}
