import { type Catalog, dayName, monthName } from "@shelf/core";

const STEPS = [
  {
    title: "You ask",
    text: "In your own words, in English, Malay or a mix of both.",
  },
  {
    title: "An AI model reads the question",
    text: "It works out which item, which place and what kind of answer you want, choosing from lists the app gives it, and writes a short plan.",
  },
  {
    title: "The app works out the answer",
    text: "It checks the plan, then looks up the prices and does the sums itself. The model never sees a price, so every number on the page comes straight from the survey.",
  },
];

export function HowItWorks() {
  return (
    <section
      id="how"
      className="scroll-mt-6 border-t border-line py-12"
      aria-labelledby="how-title"
    >
      <h2 id="how-title" className="m-0 text-[1.6rem] font-semibold">
        How it works
      </h2>
      <ol className="m-0 mt-6 grid list-none gap-6 p-0 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-4">
            <span className="figure grid size-10 flex-none place-items-center rounded-full bg-tag text-[1.35rem]">
              {i + 1}
            </span>
            <div>
              <h3 className="m-0 text-[1.05rem] font-semibold">{s.title}</h3>
              <p className="mt-1.5 mb-0 leading-relaxed text-ink-2">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <details className="group mt-10 max-w-[72ch]">
        <summary className="flex items-center gap-2 font-medium">
          <span
            aria-hidden="true"
            className="inline-block transition-transform group-open:rotate-90"
          >
            ›
          </span>
          For engineers
        </summary>
        <div className="mt-3 space-y-3 leading-relaxed">
          <p className="m-0">
            The model's only output is a JSON plan: a question type (price, trend, cheapest or
            dearest shops, places, kinds of shop, what changed, a basket), item codes from a
            shortlist that keyword search finds in English and Malay, and places copied from the
            survey's own lists. Code checks every field, fixes slips that have one obvious reading,
            and sends the model its mistakes for one retry. Whatever is typed, the reply is a plan
            or nothing, so the endpoint is no use as a general chatbot.
          </p>
          <p className="m-0">
            Answers are worked out in the browser from static files built by a Python and DuckDB
            pipeline: medians of each shop's monthly median price, for the country, each state and
            each district. Prices far outside the usual range for an item that month (more than
            three interquartile ranges beyond the middle half) count as unusual and are left out of
            cheapest and dearest lists. Each plan also compiles to the SQL it stands for over the
            raw survey tables, shown under every answer.
          </p>
          <p className="m-0">
            A new question costs 10 to 20 neurons on Gemma 4 26B through Cloudflare Workers AI,
            whose free allowance is 10,000 neurons a day. Plans are cached under a hash of the
            question, so asking again costs nothing. Questions aren't stored, and neither are
            addresses: the daily limit per visitor uses a hash of the visitor's network with a key
            that changes every day.
          </p>
        </div>
      </details>
    </section>
  );
}

export function TheData({ catalog }: { catalog: Catalog | null }) {
  const millions = catalog ? (catalog.records / 1e6).toFixed(1) : null;
  return (
    <section
      id="data"
      className="scroll-mt-6 border-t border-line py-12"
      aria-labelledby="data-title"
    >
      <h2 id="data-title" className="m-0 text-[1.6rem] font-semibold">
        The data
      </h2>
      <div className="mt-5 grid max-w-[72rem] gap-x-12 gap-y-4 leading-relaxed md:grid-cols-2">
        <p className="m-0">
          PriceCatcher is the price survey of the Ministry of Domestic Trade and Cost of Living
          (KPDN), published as open data by the Department of Statistics Malaysia.
          {catalog && (
            <>
              {" "}
              Ask the Shelf uses {catalog.months.length} months of it,{" "}
              {monthName(catalog.months[0]!)} to {monthName(catalog.latest)} (up to{" "}
              {dayName(catalog.latestDay)}): {millions} million prices for {catalog.items.length}{" "}
              items.
            </>
          )}
        </p>
        <p className="m-0">
          A typical price is the median. Each shop gets one price a month, the middle of the days it
          was checked; the typical price is the middle of those shop prices, so half the shops
          charge less.
        </p>
        <p className="m-0">
          The survey covers the shops it visits, not every shop in Malaysia. Items come in set
          packs: “Chicken eggs, grade B (30 eggs)” is a tray of 30. Shops in different states often
          stock different brands, so some items can't be compared everywhere.
        </p>
        <p className="m-0">
          A few prices look like typing mistakes, or are for a different pack. Answers about the
          cheapest or dearest shops leave those out, and say how many they left out.
        </p>
      </div>
    </section>
  );
}
