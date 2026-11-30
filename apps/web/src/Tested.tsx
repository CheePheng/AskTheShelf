/**
 * The eval results, read from evals/summary.json as the scorer wrote it (the full results, with
 * every query, are in evals/results.json). Nothing here is typed in by hand: with no run, the
 * section isn't shown.
 */
import { plainText } from "@shelf/core";
import results from "../../../evals/summary.json";

interface Miss {
  question: string;
  set: string;
  headline: string | null;
  error: string | null;
}

interface Results {
  ranAt: string;
  model: string;
  promptVersion: string;
  summary: {
    cases: number;
    planner: number;
    baseline: number | null;
    baselineSqlErrors: number;
    referenceConsistent: number;
    referenceChecked: number;
    avgNeuronsPlanner: number | null;
    avgNeuronsBaseline: number | null;
    bySet: Record<string, { cases: number; planner: number; baseline: number }>;
    byType: Record<string, { cases: number; planner: number; baseline: number }>;
  };
  misses: Miss[];
}

const TYPE_NAMES: Record<string, string> = {
  price: "What it costs",
  trend: "How a price moved",
  cheapest: "Cheapest shops",
  dearest: "Dearest shops",
  places: "Comparing places",
  shop_types: "Kinds of shop",
  changes: "What got dearer or cheaper",
  basket: "A basket of items",
  not_covered: "Things the survey doesn't cover",
  off_topic: "Not about prices",
};

function Meter({
  label,
  right,
  of,
  main,
}: {
  label: string;
  right: number;
  of: number;
  main?: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,15rem)_1fr_auto] items-center gap-x-4 py-1.5 max-sm:grid-cols-[1fr_auto] max-sm:gap-y-1">
      <span className={main ? "font-semibold" : "text-ink-2"}>{label}</span>
      <span className="relative h-3 rounded-full bg-[#dfe4de] max-sm:col-span-2 max-sm:row-start-2">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${(right / of) * 100}%`,
            background: main ? "var(--color-data)" : "var(--color-context)",
          }}
        />
      </span>
      <span className="nums text-right whitespace-nowrap max-sm:col-start-2 max-sm:row-start-1">
        <strong className="font-semibold">{right}</strong> of {of} right
      </span>
    </div>
  );
}

export function Tested() {
  const r = results as unknown as Results | { ranAt: null };
  if (!r.ranAt) return null;
  const { summary, misses: missed } = r as Results;
  const date = new Date((r as Results).ranAt).toLocaleDateString("en-MY", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const dev = summary.bySet.dev;
  const holdout = summary.bySet.holdout;
  return (
    <section
      id="tested"
      className="scroll-mt-6 border-t border-line py-12"
      aria-labelledby="tested-title"
    >
      <h2 id="tested-title" className="m-0 text-[1.6rem] font-semibold">
        How well it works
      </h2>
      <p className="mt-3 mb-0 max-w-[68ch] leading-relaxed">
        It was tested on {summary.cases} questions with answers checked by hand, asked the way
        people ask them, in English and Malay. An answer counts as right when its key figure is
        right: the typical price, the cheapest shop's price, the cheapest place, the item that rose
        most or the total. For comparison, the same model was asked to write SQL over the raw survey
        instead, which is how many “chat with your data” tools work.
      </p>
      <div className="mt-6 max-w-3xl">
        <Meter
          label="Ask the Shelf: a plan, then code"
          right={summary.planner}
          of={summary.cases}
          main
        />
        {summary.baseline !== null && (
          <Meter label="The same model writing SQL" right={summary.baseline} of={summary.cases} />
        )}
      </div>
      {dev && holdout && (
        <p className="mt-4 mb-0 max-w-[68ch] text-sm leading-relaxed text-ink-2">
          {holdout.cases} of the questions were written before the prompt was revised and kept aside
          until it was final: the plan got {holdout.planner} of {holdout.cases} of those right
          {summary.baseline !== null ? `, and the SQL ${holdout.baseline}` : ""}. On the other{" "}
          {dev.cases}, used while writing the prompt: {dev.planner}
          {summary.baseline !== null ? ` and ${dev.baseline}` : ""}.
        </p>
      )}
      <p className="mt-3 mb-0 max-w-[68ch] text-sm leading-relaxed text-ink-2">
        Run on {date} with {r.model === "@cf/google/gemma-4-26b-a4b-it" ? "Gemma 4 26B" : r.model}{" "}
        on Cloudflare Workers AI, prompt version {(r as Results).promptVersion}. The SQL ran on
        DuckDB over every raw price.
        {summary.avgNeuronsPlanner !== null &&
          ` A plan cost ${summary.avgNeuronsPlanner} neurons on average${summary.avgNeuronsBaseline !== null ? `, the SQL ${summary.avgNeuronsBaseline}` : ""}.`}{" "}
        The app's own figures agree with SQL on the raw data for {summary.referenceConsistent} of{" "}
        {summary.referenceChecked} questions.
      </p>
      <details className="group mt-6 max-w-4xl">
        <summary className="flex items-center gap-2 font-medium">
          <span
            aria-hidden="true"
            className="inline-block transition-transform group-open:rotate-90"
          >
            ›
          </span>
          Results by kind of question, and what it got wrong
        </summary>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line text-ink-2">
                <th className="py-2 pr-4 font-normal">Kind of question</th>
                <th className="py-2 pr-4 text-right font-normal">Questions</th>
                <th className="py-2 pr-4 text-right font-normal">Plan right</th>
                {summary.baseline !== null && (
                  <th className="py-2 text-right font-normal">SQL right</th>
                )}
              </tr>
            </thead>
            <tbody>
              {Object.entries(summary.byType).map(([type, t]) => (
                <tr key={type} className="border-b border-line/60">
                  <td className="py-1.5 pr-4">{TYPE_NAMES[type] ?? type}</td>
                  <td className="nums py-1.5 pr-4 text-right">{t.cases}</td>
                  <td className="nums py-1.5 pr-4 text-right">{t.planner}</td>
                  {summary.baseline !== null && (
                    <td className="nums py-1.5 text-right">{t.baseline}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {missed.length > 0 && (
          <>
            <h3 className="mt-6 mb-2 text-base font-semibold">Where the plan went wrong</h3>
            <ul className="m-0 list-disc space-y-2 pl-5 text-sm leading-relaxed">
              {missed.map((c) => (
                <li key={c.question}>
                  “{c.question}”
                  <span className="text-ink-2">
                    {" "}
                    {c.headline ? `answered: ${plainText(c.headline)}` : (c.error ?? "no plan")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
    </section>
  );
}
