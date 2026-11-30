/** Data over HTTP, as the app reads it: the catalog first, other files when a question needs them. */
import type { Catalog, DataSource, ItemData, Premises, Summary } from "./types.js";

export async function httpSource(base: string, fetcher: typeof fetch = fetch): Promise<DataSource> {
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetcher(`${base.replace(/\/$/, "")}/${path}`);
    if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status}).`);
    return (await res.json()) as T;
  };
  return cachedSource(await get<Catalog>("catalog.json"), get);
}

/** Loads each file once, sharing one request between callers that ask at the same time. */
export function cachedSource(catalog: Catalog, get: <T>(path: string) => Promise<T>): DataSource {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(path: string): Promise<T> => {
    let p = cache.get(path) as Promise<T> | undefined;
    if (!p) {
      p = get<T>(path);
      p.catch(() => cache.delete(path));
      cache.set(path, p);
    }
    return p;
  };
  return {
    catalog,
    item: (code) => once<ItemData>(`items/${code}.json`),
    summary: () => once<Summary>("summary.json"),
    premises: () => once<Premises>("premises.json"),
  };
}
