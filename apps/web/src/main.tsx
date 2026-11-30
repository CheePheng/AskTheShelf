import "@fontsource-variable/mona-sans/standard.css";
import {
  type Answer,
  type Catalog,
  type DataSource,
  dayName,
  execute,
  httpSource,
} from "@shelf/core";
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnswerView, Rich, Worked } from "./Answer.js";
import { ApiError, ask, getStatus } from "./api.js";
import type { AskResponse, Planned, StatusResponse } from "./api-types.js";
import { EXAMPLES } from "./examples.js";
import { HowItWorks, TheData } from "./How.js";
import recorded from "./recorded.json";
import { Tested } from "./Tested.js";
import "./styles.css";

const MAX_QUESTION = 200;

type Result = { asked: AskResponse; answer: Answer | null };

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="var(--color-shelf)" />
      <rect x="6" y="7" width="14" height="9" rx="1.5" fill="var(--color-tag)" />
      <path
        d="M5 20h22M5 26h22"
        stroke="#fff"
        strokeOpacity=".85"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function App() {
  const [data, setData] = useState<DataSource | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answerRef = useRef<HTMLElement>(null);
  const started = useRef(false);

  useEffect(() => {
    httpSource("/data")
      .then(setData)
      .catch(() => setLoadError("The price data didn't load. Refresh the page to try again."));
    getStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const run = useCallback(async (q: string, source: DataSource, focus = true) => {
    const text = q.replace(/\s+/g, " ").trim();
    if (!text) return;
    setQuestion(text);
    setPending(text);
    setError(null);
    try {
      // Example questions are answered from their recorded plans: instant, and free.
      const saved = (recorded.plans as Record<string, Planned>)[text];
      const asked: AskResponse = saved
        ? { ...saved, question: text, cached: false, recorded: true, meter: null }
        : await ask(text);
      const answer = asked.plan ? await execute(asked.plan, source) : null;
      setResult({ asked, answer });
      const meter = asked.meter;
      if (meter) setStatus((s) => (s ? { ...s, live: meter } : s));
      const url = new URL(window.location.href);
      url.searchParams.set("q", text);
      window.history.replaceState(null, "", url);
      if (focus) requestAnimationFrame(() => answerRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Something went wrong working out the answer. Try again.",
      );
    } finally {
      setPending(null);
    }
  }, []);

  // A question in the link is asked on arrival; otherwise the first example is shown.
  useEffect(() => {
    if (!data || started.current) return;
    started.current = true;
    const q = new URL(window.location.href).searchParams.get("q");
    void run(q?.slice(0, MAX_QUESTION) || EXAMPLES[0]!.question, data, false);
  }, [data, run]);

  const catalog: Catalog | null = data?.catalog ?? null;
  const live = status?.live;
  const paused = live && (!live.live || live.available < 20);

  return (
    <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
      <header className="flex items-center justify-between gap-4 py-5">
        <a
          href="/"
          className="flex items-center gap-2.5 text-[1.05rem] font-semibold text-ink no-underline"
        >
          <Logo />
          Ask the Shelf
        </a>
        <nav className="flex gap-5 text-sm">
          <a className="text-ink-2 hover:text-ink" href="#how">
            How it works
          </a>
          <a className="text-ink-2 hover:text-ink max-sm:hidden" href="#tested">
            How well it works
          </a>
          <a className="text-ink-2 hover:text-ink" href="#data">
            The data
          </a>
        </nav>
      </header>

      <main>
        <section className="pt-6 pb-8 sm:pt-12" aria-labelledby="ask-title">
          <h1
            id="ask-title"
            className="m-0 max-w-[18ch] text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.015em] text-balance sm:text-[3.3rem]"
            style={{ fontStretch: "92%" }}
          >
            Ask anything about grocery prices in Malaysia.
          </h1>
          <p className="mt-4 mb-0 max-w-[60ch] text-[1.05rem] leading-relaxed text-ink-2">
            {catalog ? (
              <>
                Answers come from PriceCatcher, the government's survey of{" "}
                {catalog.items.length.toLocaleString("en-MY")} everyday items in about 2,000 shops,
                with prices up to {dayName(catalog.latestDay)} {catalog.latestDay.slice(0, 4)}.
              </>
            ) : (
              "Answers come from PriceCatcher, the government's survey of everyday items in about 2,000 shops."
            )}
          </p>
          <form
            className="mt-7 flex max-w-3xl gap-2 max-sm:flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (data && !pending) void run(question, data);
            }}
          >
            <label htmlFor="q" className="sr-only">
              Your question
            </label>
            <input
              id="q"
              name="q"
              value={question}
              maxLength={MAX_QUESTION}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="How much is cooking oil in Kuantan?"
              autoComplete="off"
              className="min-w-0 flex-1 rounded-md border border-[#b9c2ba] bg-surface px-4 py-3.5 text-[1.05rem] text-ink outline-none placeholder:text-[#7d877f] focus:border-shelf focus:ring-2 focus:ring-shelf/25"
            />
            <button
              type="submit"
              disabled={!data || !!pending || !question.trim()}
              className="rounded-md bg-shelf px-6 py-3.5 text-[1.05rem] font-semibold text-white hover:bg-[#0f3022] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {pending ? "Working it out…" : "Ask"}
            </button>
          </form>
          <div className="-mx-5 mt-4 flex max-w-4xl items-center gap-2 overflow-x-auto px-5 pb-1 text-sm sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>*]:flex-none">
            <span className="mr-1 text-ink-2">Or try</span>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.question}
                type="button"
                disabled={!data || !!pending}
                onClick={() => data && void run(ex.question, data)}
                className="rounded-full border border-[#c3cbc4] bg-transparent px-3 py-1.5 text-ink hover:border-shelf hover:bg-surface disabled:opacity-55"
              >
                {ex.short}
              </button>
            ))}
          </div>
          {live && (
            <p className="mt-4 mb-0 text-sm text-ink-2">
              {paused
                ? "New questions are paused for today. The examples, and questions asked before, still work."
                : `You can ask ${live.visitorCallsLeft} new ${live.visitorCallsLeft === 1 ? "question" : "questions"} today. Examples and questions asked before are free.`}
            </p>
          )}
        </section>

        <section
          ref={answerRef}
          tabIndex={-1}
          aria-live="polite"
          aria-busy={!!pending}
          aria-label="Answer"
          className="border-t border-line py-9 outline-none"
        >
          {loadError && <p className="m-0">{loadError}</p>}
          {error && (
            <div className="max-w-2xl">
              <p className="m-0 text-[1.15rem] font-medium">{error}</p>
              <p className="mt-2 mb-0 text-ink-2">The examples above always work.</p>
            </div>
          )}
          {!error && pending && !result && (
            <p className="m-0 text-ink-2">Working out the answer…</p>
          )}
          {!error && result && catalog && (
            <div className={`transition-opacity ${pending ? "opacity-55" : ""}`}>
              <p className="mt-0 mb-5 text-sm text-ink-2">
                You asked: <span className="text-ink">“{result.asked.question}”</span>
              </p>
              {result.answer ? (
                <AnswerView
                  key={`${result.asked.question}|${result.asked.plannedAt}`}
                  answer={result.answer}
                  asked={result.asked}
                  catalog={catalog}
                />
              ) : (
                <div className="max-w-2xl">
                  <h2 className="m-0 text-[1.35rem] leading-snug font-normal">
                    <Rich text="I couldn't turn that into a price question I can answer." />
                  </h2>
                  <p className="mt-3 mb-6">
                    Try naming an item and a place, such as “How much is sugar in Kuching?” or
                    “Where is rice cheapest in Penang?”
                  </p>
                  <Worked asked={result.asked} plan={null} catalog={catalog} />
                </div>
              )}
            </div>
          )}
        </section>

        <HowItWorks />
        <Tested />
        <TheData catalog={catalog} />
      </main>

      <footer className="border-t border-line py-8 text-sm leading-relaxed text-ink-2">
        <p className="m-0 max-w-[70ch]">
          Ask the Shelf is an independent open-source project, not a government service. Prices are
          as the survey recorded them: check in the shop before you buy.
        </p>
        <p className="mt-2 mb-0 max-w-[70ch]">
          Contains data from{" "}
          <a
            className="text-ink-2 underline underline-offset-2"
            href="https://open.dosm.gov.my/data-catalogue/pricecatcher"
          >
            PriceCatcher
          </a>{" "}
          by the Ministry of Domestic Trade and Cost of Living (KPDN), published by the Department
          of Statistics Malaysia under{" "}
          <a
            className="text-ink-2 underline underline-offset-2"
            href="https://creativecommons.org/licenses/by/4.0/"
          >
            CC BY 4.0
          </a>
          .
        </p>
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
