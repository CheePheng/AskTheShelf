/**
 * Ask the Shelf on Cloudflare Workers. The app and the price files are static assets served
 * without running this script; only /api/* reaches it (`run_worker_first`). On the Free plan a
 * request gets about 10 ms of CPU: enough for item search over the catalog and checking a plan.
 */
import { type Catalog, ItemIndex } from "@shelf/core";
import { type ApiDeps, handleApi } from "./api.js";
import { apiError, visitorNetwork } from "./http.js";

export { Meter } from "./meter.js";

type RunAi = (model: string, input: unknown) => Promise<unknown>;

// Kept for the life of the isolate; a deploy brings new data and a new isolate.
let catalogPromise: Promise<Catalog> | undefined;
let indexPromise: Promise<ItemIndex> | undefined;

async function rateKey(network: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rate:${network}`));
  return [...new Uint8Array(digest)]
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.split("/").filter(Boolean);
    if (path[0] !== "api") return env.ASSETS.fetch(request);

    const network = visitorNetwork(request.headers.get("cf-connecting-ip"));
    let key: string | undefined;
    const catalog = () => {
      catalogPromise ??= env.ASSETS.fetch(new URL("/data/catalog.json", url)).then(async (res) => {
        if (!res.ok) throw new Error(`catalog: ${res.status}`);
        return (await res.json()) as Catalog;
      });
      catalogPromise.catch(() => {
        catalogPromise = undefined;
      });
      return catalogPromise;
    };
    const deps: ApiDeps = {
      meter: env.METER.get(env.METER.idFromName("global")),
      ai: (model, input) => (env.AI.run as unknown as RunAi)(model, input),
      catalog,
      index: () => {
        indexPromise ??= catalog().then((c) => new ItemIndex(c));
        return indexPromise;
      },
      network,
      recorderKey: env.RECORDER_KEY,
      async rateLimit() {
        key ??= await rateKey(network);
        return (await env.ASK_LIMIT.limit({ key })).success;
      },
      aiTimeoutMs: 30_000,
    };
    try {
      return await handleApi(request, path.slice(1), deps);
    } catch (err) {
      console.error("api request failed", String(err));
      return apiError(500, "server_error", "Something went wrong. Please try again.");
    }
  },
} satisfies ExportedHandler<Env>;
