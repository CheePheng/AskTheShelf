/** A plan in plain words: what the app understood the question to be. */
import {
  type Catalog,
  itemLabel,
  list,
  monthName,
  type Plan,
  placeName,
  shiftMonth,
} from "@shelf/core";

export function describePlan(plan: Plan, catalog: Catalog): string {
  const byCode = new Map(catalog.items.map((i) => [i.code, i]));
  const items = list(
    plan.items.map((c) => (byCode.get(c) ? itemLabel(byCode.get(c)!) : `item ${c}`)),
  );
  const where = placeName(plan.place);
  const shop = plan.shopType
    ? ` at ${(catalog.shopTypes.find((t) => t.ms === plan.shopType)?.en ?? plan.shopType).toLowerCase()}s`
    : "";
  const from = monthName(plan.from ?? shiftMonth(catalog.latest, -12));
  const category = plan.category
    ? catalog.categories.find((c) => c.ms === plan.category)?.en
    : null;
  switch (plan.type) {
    case "price":
      return `the typical price of ${items}${shop} in ${where}, now`;
    case "trend":
      return `how the price of ${items} in ${where} has changed since ${from}`;
    case "cheapest":
      return `the cheapest shops${shop} for ${items} in ${where}`;
    case "dearest":
      return `the dearest shops${shop} for ${items} in ${where}`;
    case "places":
      if (plan.places.length >= 2)
        return `how ${items} compares in ${list(plan.places.map(placeName))}`;
      if (plan.place.state)
        return `which parts of ${placeName({ state: plan.place.state, district: null })} have the cheapest ${items}`;
      return `which states have the cheapest ${items}`;
    case "shop_types":
      return `which kind of shop is cheapest for ${items} in ${where}`;
    case "changes": {
      const what = plan.items.length ? items : category ? category.toLowerCase() : "all items";
      return `which of ${what} got ${plan.direction === "up" ? "dearer" : "cheaper"} in ${where} since ${from}`;
    }
    case "basket":
      return `what ${items} cost together in ${where}`;
    case "not_covered":
      return "a price question about something PriceCatcher doesn't cover";
    case "off_topic":
      return "not a question about prices";
  }
}
