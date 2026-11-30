/** The model's input for a question, rebuilt in the browser for the technical view. */
import { type Catalog, ItemIndex } from "@shelf/core";
import { buildContext, type PlannerContext } from "@shelf/planner";

const indexes = new WeakMap<Catalog, ItemIndex>();

export function buildContextFor(question: string, catalog: Catalog): PlannerContext {
  let index = indexes.get(catalog);
  if (!index) {
    index = new ItemIndex(catalog);
    indexes.set(catalog, index);
  }
  return buildContext(question, catalog, index);
}
