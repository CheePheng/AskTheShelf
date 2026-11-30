/**
 *   GET  /api/status  today's allowance and the model
 *   POST /api/ask     { question }: the question turned into a checked plan. The app works out
 *                     the answer from the plan and the price files; the model never sees prices.
 *   POST /api/sql     { question }: the evals' comparison, the model writing SQL instead.
 *                     Recorder key only.
 *
 * Whatever is asked, the reply is a plan (or reasons there is none), never the model's text, so
 * this is no use as a general chatbot. Every model call is metered against the app's daily cap,
 * and a plan is cached under a hash of the question so asking again costs nothing. Neither the
 * question nor the visitor's address is stored.
 */
import { type Catalog, type ItemIndex, normalize } from "@shelf/core";
import {
  buildSqlContext,
  findModel,
  type ModelInput,
  type ModelReply,
  type ModelRunner,
  neuronsOf,
  PROMPT_VERSION,
  parseSql,
  planQuestion,
  SQL_PROMPT_VERSION,
  SQL_SYSTEM_PROMPT,
  type WorkersAiModel,
} from "@shelf/planner";
import type {
  AskResponse,
  MeterStatus,
  ModelInfo,
  Planned,
  SqlResponse,
  StatusResponse,
} from "../src/api-types.js";
import { apiError, isAllowanceError, json, TimeoutError, withTimeout } from "./http.js";
import type { ReserveResult } from "./meter-store.js";

export interface MeterApi {
  status(network: string): Promise<MeterStatus>;
  reserve(opts: { network: string; recorder: boolean }): Promise<ReserveResult>;
  settle(opts: { id: string; neurons: number; network: string }): Promise<MeterStatus>;
  cachedPlan(key: string): Promise<string | null>;
  rememberPlan(key: string, value: string): Promise<void>;
}

export interface ApiDeps {
  meter: MeterApi;
  ai: (model: string, input: unknown) => Promise<unknown>;
  catalog: () => Promise<Catalog>;
  index: () => Promise<ItemIndex>;
  network: string;
  recorderKey?: string | undefined;
  rateLimit: () => Promise<boolean>;
  aiTimeoutMs: number;
  now?: () => number;
}

export const MAX_QUESTION = 200;
const MODEL = findModel("gemma-4")!;
const info = (m: WorkersAiModel): ModelInfo => ({ key: m.key, id: m.id, label: m.label });

export async function handleApi(
  request: Request,
  path: string[],
  deps: ApiDeps,
): Promise<Response> {
  if (path.length === 1 && path[0] === "status" && request.method === "GET") {
    const body: StatusResponse = {
      live: await deps.meter.status(deps.network),
      model: info(MODEL),
      promptVersion: PROMPT_VERSION,
    };
    return json(body);
  }
  if (path.length === 1 && path[0] === "ask" && request.method === "POST") {
    return ask(request, deps);
  }
  if (path.length === 1 && path[0] === "sql" && request.method === "POST") {
    return sql(request, deps);
  }
  return apiError(404, "not_found", "Not found.");
}

/** Workers AI chat replies come as OpenAI-style choices or, for some models, a `response` field. */
export function toReply(raw: unknown): ModelReply {
  const r = (raw ?? {}) as {
    choices?: { message?: { content?: string | null } }[];
    response?: unknown;
    usage?: ModelReply["usage"];
  };
  const content =
    r.choices?.[0]?.message?.content ??
    (typeof r.response === "string" ? r.response : r.response ? JSON.stringify(r.response) : "");
  const text = (content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  return r.usage ? { text, usage: r.usage } : { text };
}

async function readQuestion(
  request: Request,
): Promise<{ question: string; fresh: boolean } | Response> {
  let body: { question?: unknown; fresh?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return apiError(400, "invalid_request", "Send a JSON body: { question }.");
  }
  const question =
    typeof body.question === "string" ? body.question.replace(/\s+/g, " ").trim() : "";
  if (question.length < 2) return apiError(400, "invalid_request", "Ask a question first.");
  if (question.length > MAX_QUESTION) {
    return apiError(400, "too_long", `Keep the question under ${MAX_QUESTION} characters.`);
  }
  return { question, fresh: body.fresh === true };
}

async function cacheKey(question: string, catalog: Catalog): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${PROMPT_VERSION}|${catalog.latest}|${normalize(question)}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Reserves the call's estimate, runs `work`, and settles what it really cost. */
async function metered<T>(
  deps: ApiDeps,
  recorder: boolean,
  work: (run: ModelRunner) => Promise<{ value: T; neurons: number }>,
): Promise<{ value: T; meter: MeterStatus } | Response> {
  if (!recorder && !(await deps.rateLimit())) {
    return apiError(429, "rate_limited", "Too many questions at once. Try again in a minute.");
  }
  const reservation = await deps.meter.reserve({ network: deps.network, recorder });
  if (!reservation.ok) {
    return apiError(
      reservation.code === "live_off" ? 503 : 429,
      reservation.code,
      reservation.message,
    );
  }
  let timedOut = false;
  let spent = 0;
  const run: ModelRunner = async (m, input: ModelInput) => {
    try {
      const raw = await withTimeout(
        deps.ai(m.id, {
          messages: input.messages,
          max_completion_tokens: input.max_tokens,
          temperature: input.temperature,
          ...(m.templateKwargs ? { chat_template_kwargs: m.templateKwargs } : {}),
        }),
        deps.aiTimeoutMs,
      );
      const reply = toReply(raw);
      spent += neuronsOf(m, reply.usage);
      return reply;
    } catch (err) {
      if (err instanceof TimeoutError) timedOut = true;
      throw err;
    }
  };
  try {
    const { value, neurons } = await work(run);
    const meter = await deps.meter.settle({ id: reservation.id, neurons, network: deps.network });
    return { value, meter };
  } catch (err) {
    // A timed-out call may still run and be billed, so it counts at the estimate.
    await deps.meter.settle({
      id: reservation.id,
      neurons: timedOut ? Math.max(spent, reservation.estimate) : spent,
      network: deps.network,
    });
    if (timedOut) return apiError(504, "model_timeout", "The model didn't answer in time.");
    if (isAllowanceError(err)) {
      return apiError(
        503,
        "allowance_used",
        "The account's free AI allowance is used up for today.",
      );
    }
    console.error("workers ai call failed", String(err));
    return apiError(502, "model_error", "The model call failed. Try again.");
  }
}

async function ask(request: Request, deps: ApiDeps): Promise<Response> {
  const read = await readQuestion(request);
  if (read instanceof Response) return read;
  const recorder =
    !!deps.recorderKey && request.headers.get("x-shelf-recorder") === deps.recorderKey;
  const catalog = await deps.catalog();
  const key = await cacheKey(read.question, catalog);

  if (!(read.fresh && recorder)) {
    const hit = await deps.meter.cachedPlan(key);
    if (hit) {
      if (!recorder && !(await deps.rateLimit())) {
        return apiError(429, "rate_limited", "Too many questions at once. Try again in a minute.");
      }
      const planned = JSON.parse(hit) as Omit<Planned, "question">;
      const body: AskResponse = { ...planned, question: read.question, cached: true, meter: null };
      return json(body);
    }
  }

  const index = await deps.index();
  const now = deps.now ?? Date.now;
  const started = now();
  const result = await metered(deps, recorder, async (run) => {
    const r = await planQuestion(read.question, catalog, index, MODEL, run);
    return { value: r, neurons: r.neurons };
  });
  if (result instanceof Response) return result;
  const r = result.value;
  const planned: Omit<Planned, "question"> = {
    plan: r.plan,
    fixes: r.fixes,
    errors: r.errors,
    model: info(MODEL),
    promptVersion: PROMPT_VERSION,
    plannedAt: new Date(started).toISOString(),
    attempts: r.attempts,
    neurons: Math.round(r.neurons * 1000) / 1000,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    latencyMs: now() - started,
    replies: r.replies,
  };
  if (r.plan) await deps.meter.rememberPlan(key, JSON.stringify(planned));
  const body: AskResponse = {
    ...planned,
    question: read.question,
    cached: false,
    meter: result.meter,
  };
  return json(body);
}

async function sql(request: Request, deps: ApiDeps): Promise<Response> {
  const recorder =
    !!deps.recorderKey && request.headers.get("x-shelf-recorder") === deps.recorderKey;
  if (!recorder) return apiError(403, "recorder_only", "This endpoint is only for the evals.");
  const read = await readQuestion(request);
  if (read instanceof Response) return read;
  const catalog = await deps.catalog();
  const context = buildSqlContext(read.question, catalog, await deps.index());
  const now = deps.now ?? Date.now;
  const started = now();
  const result = await metered(deps, true, async (run) => {
    const reply = await run(MODEL, {
      messages: [
        { role: "system", content: SQL_SYSTEM_PROMPT },
        { role: "user", content: context.message },
      ],
      max_tokens: 900,
      temperature: 0,
    });
    return { value: reply, neurons: neuronsOf(MODEL, reply.usage) };
  });
  if (result instanceof Response) return result;
  const reply = result.value;
  const body: SqlResponse = {
    question: read.question,
    sql: parseSql(reply.text),
    reply: reply.text,
    model: info(MODEL),
    promptVersion: SQL_PROMPT_VERSION,
    neurons: Math.round(neuronsOf(MODEL, reply.usage) * 1000) / 1000,
    inputTokens: reply.usage?.prompt_tokens ?? 0,
    outputTokens: reply.usage?.completion_tokens ?? 0,
    latencyMs: now() - started,
  };
  return json(body);
}
