// Copies the built price files (data/, made by the pipeline) into public/data, where both the
// app and the Worker's asset binding read them.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = join(web, "..", "..", "data");
const out = join(web, "public", "data");

if (!existsSync(join(data, "catalog.json"))) {
  console.error("No price data yet: run `npm run data -- all` at the repo root first.");
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ["catalog.json", "summary.json", "premises.json"]) {
  cpSync(join(data, name), join(out, name));
}
cpSync(join(data, "items"), join(out, "items"), { recursive: true });
