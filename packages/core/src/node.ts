/** Data from disk, for tests and evals. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cachedSource } from "./source.js";
import type { Catalog, DataSource } from "./types.js";

export async function fileSource(dir: string): Promise<DataSource> {
  const get = async <T>(path: string): Promise<T> =>
    JSON.parse(await readFile(join(dir, path), "utf8")) as T;
  return cachedSource(await get<Catalog>("catalog.json"), get);
}
