/**
 * The SQL a plan stands for, over PriceCatcher's raw tables. The app shows it to engineers, and the
 * evals run it on DuckDB against every raw price to check the app's answers.
 *
 *   prices(date DATE, premise_code BIGINT, item_code BIGINT, price DOUBLE)
 *   premises(premise_code BIGINT, premise, address, premise_type, state, district)
 *   items(item_code BIGINT, item, unit, item_group, item_category)
 */
import type { Plan } from "./plan.js";
import type { Catalog } from "./types.js";
import { shiftMonth } from "./words.js";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

function monthRange(from: string, to: string): string {
  return `p.date >= DATE ${q(`${from}-01`)} AND p.date < DATE ${q(`${shiftMonth(to, 1)}-01`)}`;
}

/**
 * One price per shop, item and month: the median of the days it was checked. `where` filters
 * shops (state, district, type); the fence always uses every shop in the country.
 */
function shopMonth(items: number[], from: string, to: string, where: string[] = []): string {
  return `shop_month AS (
  SELECT strftime(p.date, '%Y-%m') AS month, p.item_code, p.premise_code,
         s.state, s.district, s.premise_type, median(p.price) AS price
  FROM prices p JOIN premises s USING (premise_code)
  WHERE p.price > 0${items.length ? ` AND p.item_code IN (${items.join(", ")})` : ""}
    AND ${monthRange(from, to)}${where.map((w) => `\n    AND ${w}`).join("")}
  GROUP BY ALL
)`;
}

function placeFilters(plan: Plan, shopType = true): string[] {
  const out: string[] = [];
  if (plan.place.state) out.push(`s.state = ${q(plan.place.state)}`);
  if (plan.place.district) out.push(`s.district = ${q(plan.place.district)}`);
  if (shopType && plan.shopType) out.push(`s.premise_type = ${q(plan.shopType)}`);
  return out;
}

export function planSql(plan: Plan, catalog: Catalog): string | null {
  const latest = catalog.latest;
  const from = plan.from ?? shiftMonth(latest, -12);
  switch (plan.type) {
    case "price":
    case "basket": {
      const inner = `WITH ${shopMonth(plan.items, latest, latest, placeFilters(plan))}
SELECT item_code, median(price) AS typical_price, count(*) AS shops
FROM shop_month
GROUP BY item_code
ORDER BY item_code`;
      return plan.type === "basket"
        ? `SELECT sum(typical_price) AS total FROM (\n${inner}\n)`
        : inner;
    }
    case "trend":
      return `WITH ${shopMonth(plan.items, from, latest, placeFilters(plan, false))}
SELECT item_code, month, median(price) AS typical_price, count(*) AS shops
FROM shop_month
GROUP BY item_code, month
ORDER BY item_code, month`;
    case "cheapest":
    case "dearest": {
      const { k, floor } = catalog.fence;
      return `WITH ${shopMonth(plan.items, latest, latest)},
quartiles AS (
  SELECT quantile_cont(price, 0.25) AS q1, quantile_cont(price, 0.75) AS q3, median(price) AS med
  FROM shop_month
),
fence AS (
  SELECT greatest(0, q1 - ${k} * greatest(q3 - q1, ${floor} * med)) AS low,
         q3 + ${k} * greatest(q3 - q1, ${floor} * med) AS high
  FROM quartiles
)
SELECT m.premise_code, s.premise, s.address, s.district, s.premise_type, round(m.price, 2) AS price
FROM shop_month m JOIN premises s USING (premise_code), fence
WHERE m.price BETWEEN fence.low AND fence.high${placeFilters(plan)
        .map((w) => `\n  AND ${w}`)
        .join("")}
ORDER BY m.price ${plan.type === "cheapest" ? "ASC" : "DESC"}, m.premise_code
LIMIT 10`;
    }
    case "places": {
      const byDistrict =
        plan.places.length >= 2
          ? plan.places.some((p) => p.district)
          : !!(plan.places[0]?.district || plan.place.state);
      const state = plan.places[0]?.district ? plan.places[0].state : plan.place.state;
      const where =
        plan.places.length >= 2
          ? [
              `(${plan.places
                .map((p) =>
                  p.district
                    ? `(s.state = ${q(p.state!)} AND s.district = ${q(p.district)})`
                    : `s.state = ${q(p.state!)}`,
                )
                .join(" OR ")})`,
            ]
          : byDistrict && state
            ? [`s.state = ${q(state)}`]
            : [];
      const group = byDistrict ? "state, district" : "state";
      return `WITH ${shopMonth(plan.items, latest, latest, where)}
SELECT ${group}, median(price) AS typical_price, count(*) AS shops
FROM shop_month
GROUP BY ${group}
ORDER BY typical_price, ${group}`;
    }
    case "shop_types":
      return `WITH ${shopMonth(plan.items, latest, latest, placeFilters(plan, false))}
SELECT premise_type, median(price) AS typical_price, count(*) AS shops
FROM shop_month
WHERE premise_type IS NOT NULL
GROUP BY premise_type
ORDER BY typical_price`;
    case "changes": {
      const filters = [
        ...(plan.place.state ? [`s.state = ${q(plan.place.state)}`] : []),
        ...(plan.category && !plan.items.length
          ? [
              `p.item_code IN (SELECT item_code FROM items WHERE item_category = ${q(plan.category)})`,
            ]
          : []),
      ];
      const min = plan.items.length ? 3 : plan.place.state ? 5 : 20;
      return `WITH ${shopMonth(plan.items, from, latest, filters)},
by_month AS (
  SELECT item_code, month, median(price) AS typical_price, count(*) AS shops
  FROM shop_month
  WHERE month IN (${q(from)}, ${q(latest)})
  GROUP BY item_code, month
)
SELECT a.item_code, a.typical_price AS price_from, b.typical_price AS price_to,
       round(100 * (b.typical_price - a.typical_price) / a.typical_price, 1) AS change_pct
FROM by_month a JOIN by_month b USING (item_code)
WHERE a.month = ${q(from)} AND b.month = ${q(latest)} AND a.shops >= ${min} AND b.shops >= ${min}
ORDER BY change_pct ${plan.direction === "up" ? "DESC" : "ASC"}, a.item_code
LIMIT 10`;
    }
    case "not_covered":
    case "off_topic":
      return null;
  }
}
