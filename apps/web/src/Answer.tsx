import {
  type Answer,
  type Catalog,
  type DataSource,
  type Label,
  money,
  monthName,
  normalize,
  type Plan,
  placeName,
  planJson,
  planSql,
  type ShopQuery,
  samePlace,
  titleCase,
} from "@shelf/core";
import { useState } from "react";
import type { AskResponse } from "./api-types.js";
import { BarChart, LineChart, PriceSpread, signedPercent } from "./charts.js";
import { buildContextFor } from "./context.js";
import { describePlan } from "./describe.js";
import { ShopsDialog } from "./ShopsDialog.js";

/** Text with item names marked **like this**, set in bold. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {parts.map((p, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string
        i % 2 ? <strong key={i}>{p}</strong> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

function ShelfLabel({ label }: { label: Label }) {
  const { value, format } = label.figure;
  return (
    <div className="shelf label-drop">
      <div className="label-card flex flex-wrap items-stretch overflow-hidden rounded-[5px] bg-surface">
        <div className="min-w-0 flex-[9999_1_14rem] px-5 py-4">
          <p className="m-0 text-[1.15rem] leading-snug font-semibold text-balance">
            {label.title}
          </p>
          {label.detail && <p className="m-0 mt-0.5 text-ink-2">{label.detail}</p>}
          <p className="m-0 mt-3 text-sm leading-snug text-ink-2">
            {label.place}
            <br />
            {monthName(label.month)}
          </p>
        </div>
        <div className="flex flex-[1_1_auto] flex-col justify-center bg-tag px-5 py-3.5">
          <p className="m-0 text-sm leading-tight font-medium">{label.caption}</p>
          <p className="figure m-0 mt-1.5 text-[3.4rem] max-sm:text-[2.9rem]">
            {format === "money" ? (
              <>
                <span className="mr-1 align-[0.62em] text-[0.42em] font-bold">RM</span>
                {money(value).replace("RM ", "")}
              </>
            ) : (
              signedPercent(value)
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

function cellText(
  key: string,
  numeric: boolean | undefined,
  v: string | number | null | undefined,
) {
  if (v === null || v === undefined) return "–";
  return typeof v === "number" && numeric && key !== "shops" ? money(v) : String(v);
}

/** On phones the text columns after the first fold under it, so the table keeps two columns. */
function ShopTable({ table }: { table: NonNullable<Answer["table"]> }) {
  const [first, ...rest] = table.columns;
  const folded = rest.filter((c) => !c.numeric);
  return (
    <div className="mt-5 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line text-ink-2">
            {table.columns.map((c) => (
              <th
                key={c.key}
                className={`py-2 pr-4 font-normal ${c.numeric ? "text-right" : ""} ${folded.includes(c) ? "max-sm:hidden" : ""}`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own
            <tr key={i} className="border-b border-line/60 align-top">
              {table.columns.map((c) =>
                c === first ? (
                  <td key={c.key} className="py-1.5 pr-4">
                    {cellText(c.key, c.numeric, r[c.key])}
                    {folded.length > 0 && (
                      <span className="mt-0.5 block text-xs text-ink-2 sm:hidden">
                        {folded.map((f) => cellText(f.key, f.numeric, r[f.key])).join(", ")}
                      </span>
                    )}
                  </td>
                ) : (
                  <td
                    key={c.key}
                    className={`py-1.5 pr-4 ${c.numeric ? "nums text-right whitespace-nowrap" : ""} ${folded.includes(c) ? "max-sm:hidden" : ""}`}
                  >
                    {cellText(c.key, c.numeric, r[c.key])}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartFor({ answer, onDrill }: { answer: Answer; onDrill: (query: ShopQuery) => void }) {
  const c = answer.chart;
  if (!c) return null;
  if (c.kind === "line") {
    const drill = c.drill;
    return (
      <LineChart
        chart={c}
        {...(drill
          ? {
              onDrill: (month: string) =>
                onDrill({ item: drill.item, place: drill.place, shopType: null, month }),
            }
          : {})}
      />
    );
  }
  if (c.kind === "bars") return <BarChart chart={c} onDrill={onDrill} />;
  return (
    <PriceSpread
      chart={c}
      onDrill={onDrill}
      listedLabel={
        answer.type === "price"
          ? "This kind of shop"
          : `The ${answer.type === "dearest" ? "dearest" : "cheapest"} 10`
      }
    />
  );
}

export function AnswerView({
  answer,
  asked,
  data,
}: {
  answer: Answer;
  asked: AskResponse;
  data: DataSource;
}) {
  const catalog = data.catalog;
  const [drill, setDrill] = useState<ShopQuery | null>(null);
  const wide = !!answer.chart || !!answer.table;
  const shops = answer.shops;
  const shopKind = shops?.shopType
    ? `${(catalog.shopTypes.find((t) => t.ms === shops.shopType)?.en ?? "shop").toLowerCase()}s`
    : "shops";
  // A town filed under a bigger district: say that the answer covers the whole district.
  const towns = asked.plan
    ? buildContextFor(asked.question, catalog).places.filter((m) => {
        const d = m.place.district;
        if (!d || !samePlace(m.place, asked.plan!.place)) return false;
        const initials = d
          .split(/\s+/)
          .map((w) => w[0])
          .join("")
          .toLowerCase();
        return normalize(m.text) !== normalize(d) && normalize(m.text) !== initials;
      })
    : [];
  return (
    <article className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className={wide ? "" : "lg:col-span-2 lg:max-w-2xl"}>
        {answer.label && <ShelfLabel label={answer.label} />}
        {shops && shops.count > 0 && (
          <button
            type="button"
            onClick={() => setDrill(shops)}
            className="mt-3 inline-flex items-center gap-2 rounded-md border border-[#b9c2ba] bg-surface px-3.5 py-2 text-sm font-medium text-ink hover:border-shelf"
          >
            See{" "}
            {shops.count === 1
              ? "the shop"
              : `all ${shops.count.toLocaleString("en-MY")} ${shopKind}`}
            <span aria-hidden="true" className="text-ink-2">
              ›
            </span>
          </button>
        )}
        <h2 className="rich mt-6 mb-0 text-[1.35rem] leading-snug font-normal text-pretty">
          <Rich text={answer.headline} />
        </h2>
        {answer.details.map((d) => (
          <p key={d} className="rich mt-3 mb-0 leading-relaxed text-pretty">
            <Rich text={d} />
          </p>
        ))}
        {towns.map((m) => (
          <p key={m.text} className="mt-3 mb-0 leading-relaxed text-ink-2">
            The survey files {titleCase(m.text)} under the {m.place.district} district, so this
            covers all of {placeName(m.place)}.
          </p>
        ))}
        {answer.warnings.length > 0 && (
          <ul className="m-0 mt-4 list-none space-y-2 p-0">
            {answer.warnings.map((w) => (
              <li key={w} className="rich flex gap-2.5 text-sm leading-relaxed">
                <span
                  aria-hidden="true"
                  className="mt-0.5 grid size-4.5 flex-none place-items-center rounded-full bg-[#f4d36b] text-[0.7rem] font-bold text-ink"
                >
                  !
                </span>
                <span>
                  <span className="sr-only">Note: </span>
                  <Rich text={w} />
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-5 mb-0 text-sm leading-relaxed text-ink-2">{answer.basis}</p>
      </div>
      {wide && (
        <div className="min-w-0">
          <ChartFor answer={answer} onDrill={setDrill} />
          {answer.table && <ShopTable table={answer.table} />}
        </div>
      )}
      <div className="lg:col-span-2">
        <Worked asked={asked} plan={asked.plan} catalog={catalog} />
      </div>
      <ShopsDialog data={data} query={drill} onClose={() => setDrill(null)} />
    </article>
  );
}

export function Worked({
  asked,
  plan,
  catalog,
}: {
  asked: AskResponse;
  plan: Plan | null;
  catalog: Catalog;
}) {
  const context = buildContextFor(asked.question, catalog);
  const sql = plan ? planSql(plan, catalog) : null;
  return (
    <details className="group border-t border-line pt-4">
      <summary className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        How this answer was worked out
      </summary>
      <div className="mt-4 grid gap-6 text-[0.95rem] leading-relaxed lg:grid-cols-3">
        <div>
          <h3 className="m-0 text-base font-semibold">1. Reading the question</h3>
          <p className="mt-1.5 mb-0">
            {plan ? (
              <>
                An AI model read it as asking for{" "}
                <strong className="font-semibold">{describePlan(plan, catalog)}</strong>.
              </>
            ) : (
              "An AI model tried to read it, but couldn't turn it into a question the app can answer."
            )}{" "}
            It chose from lists the app gave it:{" "}
            {context.offered.length
              ? `${context.offered.length} matching items`
              : "no matching items"}
            {context.places.length ? ", the places named" : ""} and the kinds of answer the app
            knows.
          </p>
        </div>
        <div>
          <h3 className="m-0 text-base font-semibold">2. Checking the plan</h3>
          <p className="mt-1.5 mb-0">
            The app checked every part of the model's plan against the data before using it.
            {asked.fixes.length
              ? ` It tidied ${asked.fixes.length === 1 ? "one thing" : `${asked.fixes.length} things`}: ${asked.fixes.join(" ")}`
              : " Nothing needed fixing."}
          </p>
        </div>
        <div>
          <h3 className="m-0 text-base font-semibold">3. Working out the answer</h3>
          <p className="mt-1.5 mb-0">
            The app looked up the prices and did the sums itself. The model never sees a price, so
            it can't make one up.
          </p>
        </div>
      </div>
      <details className="mt-6 rounded-md bg-surface px-4 py-3 ring-1 ring-line">
        <summary className="text-sm font-medium">Technical details</summary>
        <dl className="nums mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-ink-2">Model</dt>
          <dd className="m-0">
            {asked.model.label} on Cloudflare Workers AI ({asked.model.id})
          </dd>
          <dt className="text-ink-2">This plan</dt>
          <dd className="m-0">
            {asked.recorded
              ? `Recorded on ${new Date(asked.plannedAt).toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric" })}: the examples were planned by the model once, when they were set up, so they answer instantly and cost nothing.`
              : asked.cached
                ? `From the cache: the same question was planned on ${new Date(asked.plannedAt).toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric" })}, so asking it again cost nothing.`
                : `Planned just now in ${(asked.latencyMs / 1000).toFixed(1)} s.`}{" "}
            {asked.attempts} {asked.attempts === 1 ? "attempt" : "attempts"},{" "}
            {asked.inputTokens.toLocaleString("en-MY")} tokens in, {asked.outputTokens} out,{" "}
            {asked.neurons.toFixed(1)} neurons.
          </dd>
          <dt className="text-ink-2">Prompt</dt>
          <dd className="m-0">Version {asked.promptVersion}</dd>
        </dl>
        {plan && (
          <>
            <h4 className="mt-4 mb-1 text-sm font-semibold">The plan, after checking</h4>
            <pre className="m-0 rounded bg-page p-3 text-xs">
              {JSON.stringify(planJson(plan), null, 2)}
            </pre>
          </>
        )}
        {asked.errors.length > 0 && (
          <>
            <h4 className="mt-4 mb-1 text-sm font-semibold">
              Why the model's plan couldn't be used
            </h4>
            <ul className="m-0 pl-5 text-sm">
              {asked.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </>
        )}
        {sql && (
          <>
            <h4 className="mt-4 mb-1 text-sm font-semibold">
              The SQL this plan stands for, over the raw survey tables
            </h4>
            <pre className="m-0 rounded bg-page p-3 text-xs">{sql}</pre>
          </>
        )}
        <h4 className="mt-4 mb-1 text-sm font-semibold">
          What the model was given with the question
        </h4>
        <pre className="m-0 max-h-80 overflow-y-auto rounded bg-page p-3 text-xs">
          {context.message}
        </pre>
        <h4 className="mt-4 mb-1 text-sm font-semibold">The model's reply</h4>
        <pre className="m-0 rounded bg-page p-3 text-xs">
          {asked.replies.join("\n\n--- retry ---\n\n")}
        </pre>
      </details>
    </details>
  );
}
