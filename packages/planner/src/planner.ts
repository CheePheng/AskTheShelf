/**
 * One question to one plan: a model call through an injected runner (the Worker's AI binding, or
 * a test double), the plan checked by code, and at most one retry with the reasons it failed.
 */
import { type Catalog, type CheckResult, checkPlan, type ItemIndex, type Plan } from "@shelf/core";
import { type ChatMessage, type ModelRunner, neuronsOf, type WorkersAiModel } from "./models.js";
import { buildContext, type PlannerContext, retryMessage, systemPrompt } from "./prompt.js";

export interface PlanResult {
  plan: Plan | null;
  /** Slips code corrected, in plain words. */
  fixes: string[];
  /** Why the last reply couldn't be used, when there is no plan. */
  errors: string[];
  attempts: number;
  neurons: number;
  inputTokens: number;
  outputTokens: number;
  /** The raw replies, for the technical view and for debugging evals. */
  replies: string[];
  context: PlannerContext;
}

/** The JSON object in a reply, allowing for code fences or a sentence around it. */
export function parseReply(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "The reply has no JSON object." };
  try {
    return { ok: true, value: JSON.parse(text.slice(start, end + 1)) };
  } catch (err) {
    return { ok: false, error: `The JSON doesn't parse: ${(err as Error).message}` };
  }
}

export async function planQuestion(
  question: string,
  catalog: Catalog,
  index: ItemIndex,
  model: WorkersAiModel,
  run: ModelRunner,
  opts: { maxTokens?: number } = {},
): Promise<PlanResult> {
  const context = buildContext(question, catalog, index);
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(catalog) },
    { role: "user", content: context.message },
  ];
  const result: PlanResult = {
    plan: null,
    fixes: [],
    errors: [],
    attempts: 0,
    neurons: 0,
    inputTokens: 0,
    outputTokens: 0,
    replies: [],
    context,
  };
  while (result.attempts < 2) {
    result.attempts++;
    const reply = await run(model, {
      messages,
      max_tokens: opts.maxTokens ?? 300,
      temperature: 0,
    });
    result.replies.push(reply.text);
    result.neurons += neuronsOf(model, reply.usage);
    result.inputTokens += reply.usage?.prompt_tokens ?? 0;
    result.outputTokens += reply.usage?.completion_tokens ?? 0;
    const parsed = parseReply(reply.text);
    const checked: CheckResult = parsed.ok
      ? checkPlan(parsed.value, { catalog, offered: context.offered })
      : { ok: false, errors: [parsed.error] };
    if (checked.ok) {
      result.plan = checked.plan;
      result.fixes = checked.fixes;
      result.errors = [];
      return result;
    }
    result.errors = checked.errors;
    messages.push({ role: "assistant", content: reply.text });
    messages.push({ role: "user", content: retryMessage(checked.errors) });
  }
  return result;
}
