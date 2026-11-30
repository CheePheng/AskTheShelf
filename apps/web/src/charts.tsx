/**
 * The answer charts, in SVG and HTML: a line chart for prices over time, ranked bars for places
 * and kinds of shop (diverging bars for changes), and a histogram of shop prices. Each has a
 * hover and keyboard readout, and a table view with the same numbers.
 */
import { type Chart, money, monthName, type ShopQuery, shortMonth } from "@shelf/core";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

/** Three series at most: validated for colour-blind readers in every pairing. */
const SERIES = ["#257de0", "#f47230", "#00b894"];
const DATA = "var(--color-data)";
const CONTEXT = "var(--color-context)";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.round(el.getBoundingClientRect().width));
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round tick values: steps of 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const raw = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
  }
  return ticks;
}

const tickMoney = (v: number, step: number) =>
  step >= 1 && Number.isInteger(v) ? `RM ${v}` : money(v);

export const signedPercent = (v: number) =>
  `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.round(Math.abs(v) * 10) / 10}%`;

function TableToggle({ children, label }: { children: ReactNode; label: string }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="inline-flex items-center gap-1.5 text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">
        {label}
      </summary>
      <div className="mt-2 overflow-x-auto">{children}</div>
    </details>
  );
}

// ---- line ----

export function LineChart({
  chart,
  onDrill,
}: {
  chart: Extract<Chart, { kind: "line" }>;
  /** Opens the shops for a month that has them. */
  onDrill?: (month: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const drillable = (i: number | null) =>
    !!onDrill && i !== null && (chart.drill?.months.includes(chart.months[i] ?? "") ?? false);
  const titleId = useId();
  const { months, series } = chart;
  const multi = series.filter((s) => s.main).length > 1;
  const color = (i: number) => {
    const s = series[i]!;
    if (multi) return SERIES[i % SERIES.length]!;
    return s.main ? DATA : CONTEXT;
  };
  const values = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const height = 240;
  const narrow = width < 520;
  const m = { top: 16, right: narrow ? 18 : 132, bottom: 40, left: 58 };
  const iw = Math.max(10, width - m.left - m.right);
  const ih = height - m.top - m.bottom;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // A flat line (a price-controlled item) gets room around it instead of a magnified axis.
  const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 0.04, 0.05);
  const ticks = niceTicks(lo - pad, hi + pad, 4);
  const y0 = Math.min(lo - pad, ticks[0] ?? lo);
  const y1 = Math.max(hi + pad, ticks.at(-1) ?? hi);
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : 1;
  const x = (i: number) => m.left + (months.length === 1 ? iw / 2 : (i / (months.length - 1)) * iw);
  const y = (v: number) => m.top + ih - ((v - y0) / (y1 - y0)) * ih;
  const every = Math.max(1, Math.ceil(months.length / (narrow ? 4 : 7)));

  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  // End labels, dropped for any that would collide with the main series' label.
  const ends = series
    .map((s, i) => {
      const last = s.values.findLastIndex((v) => v !== null);
      return last < 0 ? null : { i, last, v: s.values[last]!, label: s.label, main: s.main };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .sort((a, b) => Number(b.main) - Number(a.main));
  const placed: typeof ends = [];
  for (const e of ends) {
    if (placed.every((p) => Math.abs(y(p.v) - y(e.v)) > 30)) placed.push(e);
  }

  const readout = (i: number) =>
    `${monthName(months[i]!)}: ${series
      .map((s) => `${s.label} ${s.values[i] == null ? "no prices" : money(s.values[i]!)}`)
      .join(", ")}`;

  const pick = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left - m.left;
    const i = Math.round((px / iw) * (months.length - 1));
    setHover(Math.max(0, Math.min(months.length - 1, i)));
  };

  return (
    <figure className="m-0">
      <figcaption id={titleId} className="sr-only">
        {series.map((s) => s.label).join(" and ")}, typical price each month
      </figcaption>
      {series.length > 1 && (
        <ul className="m-0 mb-2 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-sm text-ink-2">
          {series.map((s, i) => (
            <li key={s.label} className="flex items-center gap-2">
              <svg width="18" height="8" aria-hidden="true">
                <line
                  x1="1"
                  y1="4"
                  x2="17"
                  y2="4"
                  stroke={color(i)}
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={ref}
        className="relative outline-none focus-visible:outline-2 focus-visible:outline-fall"
        // Arrow keys step through the months, read out like a slider.
        role="slider"
        aria-labelledby={titleId}
        aria-valuemin={0}
        aria-valuemax={months.length - 1}
        aria-valuenow={hover ?? months.length - 1}
        aria-valuetext={readout(hover ?? months.length - 1)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const d = e.key === "ArrowRight" ? 1 : -1;
            setHover((h) => Math.max(0, Math.min(months.length - 1, (h ?? months.length - 1) + d)));
          } else if (e.key === "Escape") setHover(null);
          else if (e.key === "Enter") {
            const i = hover ?? months.length - 1;
            if (drillable(i)) onDrill?.(months[i]!);
          }
        }}
        onBlur={() => setHover(null)}
      >
        {width > 0 && (
          <svg
            className="chart block"
            width={width}
            height={height}
            aria-hidden="true"
            onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerLeave={() => setHover(null)}
            onClick={() => {
              if (drillable(hover)) onDrill?.(months[hover!]!);
            }}
            style={{ cursor: drillable(hover) ? "pointer" : undefined }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line className="grid" x1={m.left} x2={m.left + iw} y1={y(t)} y2={y(t)} />
                <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="nums">
                  {tickMoney(t, step)}
                </text>
              </g>
            ))}
            {months.map((mo, i) => {
              // Ticks counted back from the latest month; the year only where it starts or changes.
              if ((months.length - 1 - i) % every !== 0) return null;
              const prev = i - every >= 0 ? months[i - every]! : null;
              const year = !prev || prev.slice(0, 4) !== mo.slice(0, 4);
              return (
                <text key={mo} x={x(i)} y={height - 18} textAnchor="middle">
                  <tspan>{shortMonth(mo, false)}</tspan>
                  {year && (
                    <tspan x={x(i)} dy="1.2em">
                      {mo.slice(0, 4)}
                    </tspan>
                  )}
                </text>
              );
            })}
            {/* Context lines first, so the main line is drawn on top. */}
            {series
              .map((s, i) => ({ s, i }))
              .sort((a, b) => Number(a.s.main) - Number(b.s.main))
              .map(({ s, i }) => (
                <path
                  key={s.label}
                  d={path(s.values)}
                  fill="none"
                  stroke={color(i)}
                  strokeWidth={s.main ? 2.5 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
            {ends.map((e) => (
              <circle
                key={e.label}
                cx={x(e.last)}
                cy={y(e.v)}
                r={4}
                fill={color(e.i)}
                stroke="#fff"
                strokeWidth={2}
              />
            ))}
            {!narrow &&
              placed.map((e) => (
                <g key={e.label}>
                  <text
                    x={x(e.last) + 10}
                    y={y(e.v) - 6}
                    className="nums"
                    style={{ fill: "var(--color-ink)", fontWeight: 600 }}
                  >
                    {money(e.v)}
                  </text>
                  <text x={x(e.last) + 10} y={y(e.v) + 10}>
                    {e.label.length > 18 ? `${e.label.slice(0, 17)}…` : e.label}
                  </text>
                </g>
              ))}
            {hover !== null && (
              <g>
                <line
                  x1={x(hover)}
                  x2={x(hover)}
                  y1={m.top}
                  y2={m.top + ih}
                  stroke="#8d968f"
                  strokeWidth={1}
                />
                {series.map((s, i) => {
                  const v = s.values[hover];
                  return v === null || v === undefined ? null : (
                    <circle
                      key={s.label}
                      cx={x(hover)}
                      cy={y(v)}
                      r={4.5}
                      fill={color(i)}
                      stroke="#fff"
                      strokeWidth={2}
                    />
                  );
                })}
              </g>
            )}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <div
            className="tooltip absolute top-1 z-10 min-w-36 rounded-md bg-surface px-3 py-2 text-sm ring-1 ring-line"
            style={
              x(hover) > width / 2 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }
            }
          >
            <div className="mb-1 text-ink-2">{monthName(months[hover]!)}</div>
            {series.map((s, i) => {
              const v = s.values[hover];
              return (
                <div key={s.label} className="flex items-center gap-2">
                  <svg width="12" height="6" aria-hidden="true">
                    <line
                      x1="1"
                      y1="3"
                      x2="11"
                      y2="3"
                      stroke={color(i)}
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="nums font-semibold">
                    {v === null || v === undefined ? "No prices" : money(v)}
                  </span>
                  <span className="text-ink-2">{s.label}</span>
                </div>
              );
            })}
            {drillable(hover) && (
              <div className="mt-1 text-xs text-ink-2">Click to see the shops.</div>
            )}
          </div>
        )}
      </div>
      <TableToggle label="Show these figures as a table">
        <table className="nums w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-ink-2">
              <th className="py-1.5 pr-4 font-normal">Month</th>
              {series.map((s) => (
                <th key={s.label} className="py-1.5 pr-4 text-right font-normal">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((mo, i) => (
              <tr key={mo} className="border-b border-line/60">
                <td className="py-1 pr-4">{monthName(mo)}</td>
                {series.map((s) => {
                  const v = s.values[i];
                  return (
                    <td key={s.label} className="py-1 pr-4 text-right">
                      {v === null || v === undefined ? "–" : money(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </figure>
  );
}

// ---- bars ----

export function BarChart({
  chart,
  onDrill,
}: {
  chart: Extract<Chart, { kind: "bars" }>;
  onDrill?: (query: ShopQuery) => void;
}) {
  const [active, setActive] = useState<number | null>(null);
  const { bars, format, reference } = chart;
  const percent = format === "percent";
  const fmt = (v: number) => (percent ? signedPercent(v) : money(v));
  const lo = percent ? Math.min(0, ...bars.map((b) => b.value)) : 0;
  const hi = Math.max(0, ...bars.map((b) => b.value), reference?.value ?? 0);
  const span = hi - lo || 1;
  const pos = (v: number) => ((v - lo) / span) * 100;
  const zero = pos(0);
  const anyMain = bars.some((b) => b.main);
  const fill = (b: (typeof bars)[number]) =>
    percent
      ? b.value >= 0
        ? "var(--color-rise)"
        : "var(--color-fall)"
      : anyMain && !b.main
        ? CONTEXT
        : DATA;

  return (
    <figure className="m-0">
      {percent && (
        <ul className="m-0 mb-3 flex list-none gap-5 p-0 text-sm text-ink-2">
          <li className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-3.5 rounded-sm"
              style={{ background: "var(--color-rise)" }}
            />
            Got dearer
          </li>
          <li className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-3.5 rounded-sm"
              style={{ background: "var(--color-fall)" }}
            />
            Got cheaper
          </li>
        </ul>
      )}
      <div className="relative">
        {reference && (
          <div className="pointer-events-none absolute inset-y-0 right-[5.5rem] left-[min(40%,11rem)] max-sm:right-[5rem] max-sm:left-[38%]">
            <div
              className="absolute inset-y-0 w-px bg-ink-2/50"
              style={{ left: `${pos(reference.value)}%` }}
            />
            <div
              className="nums absolute -top-5 -translate-x-1/2 whitespace-nowrap text-xs text-ink-2"
              style={{ left: `${pos(reference.value)}%` }}
            >
              {reference.label} {money(reference.value)}
            </div>
          </div>
        )}
        <ol className={`m-0 list-none p-0 ${reference ? "pt-5" : ""}`}>
          {bars.map((b, i) => {
            const a = pos(Math.min(0, b.value));
            const w = Math.abs(pos(b.value) - zero);
            const neg = b.value < 0;
            const drill = onDrill && b.drill ? b.drill : null;
            const grid =
              "grid w-full grid-cols-[min(40%,11rem)_1fr_5.5rem] items-center gap-x-0 py-[5px] text-left text-sm max-sm:grid-cols-[38%_1fr_5rem]";
            const cells = (
              <>
                <span
                  className={`truncate pr-3 ${b.main ? "font-semibold text-ink" : "text-ink-2"} ${drill ? "underline decoration-line decoration-dotted underline-offset-4" : ""}`}
                  title={b.label}
                >
                  {b.label}
                </span>
                <span className="relative h-3.5">
                  {percent && (
                    <span
                      className="absolute -inset-y-1.5 w-px bg-[#c2c8c3]"
                      style={{ left: `${zero}%` }}
                    />
                  )}
                  <span
                    className="absolute inset-y-0 transition-[filter] duration-100"
                    style={{
                      left: `${a}%`,
                      width: `max(${w}%, 2px)`,
                      background: fill(b),
                      borderRadius: neg ? "4px 0 0 4px" : "0 4px 4px 0",
                      filter: active === i ? "brightness(1.12)" : undefined,
                    }}
                  />
                </span>
                <span className={`nums pl-3 text-right ${b.main ? "font-semibold" : ""}`}>
                  {fmt(b.value)}
                </span>
              </>
            );
            return (
              <li
                key={b.label}
                className="relative"
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
              >
                {drill ? (
                  <button
                    type="button"
                    className={`${grid} cursor-pointer rounded-sm hover:bg-[#e4e9e2]`}
                    onClick={() => onDrill?.(drill)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    aria-label={`${b.label}: ${fmt(b.value)}${b.note ? `, ${b.note}` : ""}. See the shops.`}
                  >
                    {cells}
                  </button>
                ) : (
                  <div className={grid}>{cells}</div>
                )}
                {active === i && b.note && (
                  <span className="tooltip absolute top-full right-0 z-10 rounded-md bg-surface px-2.5 py-1.5 text-xs ring-1 ring-line">
                    <span className="nums font-semibold">{fmt(b.value)}</span>{" "}
                    <span className="text-ink-2">
                      {b.label}, {b.note}
                      {drill ? ". Click to see them." : ""}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <TableToggle label="Show these figures as a table">
        <table className="nums w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-ink-2">
              <th className="py-1.5 pr-4 font-normal">
                {percent ? "Item" : "Place or kind of shop"}
              </th>
              <th className="py-1.5 pr-4 text-right font-normal">
                {percent ? "Change" : "Typical price"}
              </th>
              <th className="py-1.5 font-normal">{percent ? "Pack" : "Checked in"}</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.label} className="border-b border-line/60">
                <td className="py-1 pr-4">{b.label}</td>
                <td className="py-1 pr-4 text-right">{fmt(b.value)}</td>
                <td className="py-1 text-ink-2">{b.note ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </figure>
  );
}

// ---- distribution of shop prices ----

export function PriceSpread({
  chart,
  listedLabel,
  onDrill,
}: {
  chart: Extract<Chart, { kind: "dots" }>;
  listedLabel: string;
  onDrill?: (query: ShopQuery) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const drill = onDrill && chart.drill ? chart.drill : null;
  const [active, setActive] = useState<number | null>(null);
  const usual = chart.dots.filter((d) => !d.unusual);
  const unusual = chart.dots.length - usual.length;
  const prices = usual.map((d) => d.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const bins = Math.max(1, Math.min(28, Math.ceil(Math.sqrt(usual.length) * 2)));
  const raw = (hi - lo) / bins || 0.1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const size = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  const start = Math.floor(lo / size) * size;
  const n = Math.max(1, Math.floor((hi - start) / size + 1e-9) + 1);
  const counts = Array.from({ length: n }, (_, i) => ({
    from: start + i * size,
    listed: 0,
    other: 0,
  }));
  for (const d of usual) {
    const b = counts[Math.min(n - 1, Math.floor((d.price - start) / size + 1e-9))]!;
    if (d.listed) b.listed++;
    else b.other++;
  }
  const max = Math.max(...counts.map((c) => c.listed + c.other));
  const height = 150;
  const m = { top: 22, right: 8, bottom: 26, left: 8 };
  const iw = Math.max(10, width - m.left - m.right);
  const ih = height - m.top - m.bottom;
  const bw = iw / n;
  const x = (v: number) => m.left + ((v - start) / (n * size)) * iw;
  const h = (c: number) => (c / max) * ih;
  const ticks = niceTicks(start, start + n * size, width < 520 ? 3 : 5);
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : 1;

  return (
    <figure className="m-0">
      <ul className="m-0 mb-2 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-sm text-ink-2">
        <li className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-3.5 rounded-sm bg-data" />
          {listedLabel}
        </li>
        <li className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-3.5 rounded-sm bg-context" />
          Other shops
        </li>
      </ul>
      <div ref={ref} className="relative">
        {width > 0 && (
          <svg
            className="chart block"
            width={width}
            height={height}
            role={drill ? "group" : "img"}
            aria-label={`Shop prices, from ${money(lo)} to ${money(hi)}${drill ? ". Each bar opens its shops." : ""}`}
          >
            {counts.map((c, i) => {
              const total = c.listed + c.other;
              if (!total) return null;
              const bx = m.left + i * bw + 1;
              const w = Math.max(1, bw - 2);
              const base = m.top + ih;
              const hl = h(c.listed);
              const ho = h(c.other);
              const open = () =>
                drill &&
                onDrill?.({
                  ...drill,
                  priceFrom: Math.round(c.from * 100) / 100,
                  priceTo: Math.round((c.from + size) * 100) / 100,
                });
              return (
                <g
                  key={c.from}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                  style={{
                    filter: active === i ? "brightness(1.1)" : undefined,
                    cursor: drill ? "pointer" : undefined,
                  }}
                  {...(drill
                    ? {
                        role: "button",
                        tabIndex: 0,
                        "aria-label": `${total} ${total === 1 ? "shop" : "shops"} priced ${money(c.from)} to ${money(c.from + size - 0.01)}. See them.`,
                        onClick: open,
                        onFocus: () => setActive(i),
                        onBlur: () => setActive(null),
                        onKeyDown: (e: React.KeyboardEvent) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            open();
                          }
                        },
                      }
                    : {})}
                >
                  <rect x={m.left + i * bw} y={m.top} width={bw} height={ih} fill="transparent" />
                  {c.listed > 0 && (
                    <rect
                      x={bx}
                      y={base - hl}
                      width={w}
                      height={hl}
                      fill={DATA}
                      rx={c.other ? 0 : Math.min(3, w / 2)}
                    />
                  )}
                  {c.other > 0 && (
                    <rect
                      x={bx}
                      y={base - hl - ho - (c.listed ? 2 : 0)}
                      width={w}
                      height={ho}
                      fill={CONTEXT}
                      rx={Math.min(3, w / 2)}
                    />
                  )}
                </g>
              );
            })}
            <line className="axis" x1={m.left} x2={m.left + iw} y1={m.top + ih} y2={m.top + ih} />
            <line
              x1={x(chart.typical)}
              x2={x(chart.typical)}
              y1={m.top - 4}
              y2={m.top + ih}
              stroke="var(--color-ink)"
              strokeWidth={1}
            />
            <text
              x={x(chart.typical)}
              y={m.top - 9}
              textAnchor={
                x(chart.typical) > width - 90 ? "end" : x(chart.typical) < 90 ? "start" : "middle"
              }
              style={{ fill: "var(--color-ink)", fontWeight: 600 }}
              className="nums"
            >
              Typical {money(chart.typical)}
            </text>
            {ticks.map((t) => (
              <text
                key={t}
                x={x(t)}
                y={height - 7}
                textAnchor={
                  x(t) < m.left + 24 ? "start" : x(t) > width - m.right - 24 ? "end" : "middle"
                }
                className="nums"
              >
                {tickMoney(t, step)}
              </text>
            ))}
          </svg>
        )}
        {active !== null && width > 0 && (
          <div
            className="tooltip absolute top-0 z-10 rounded-md bg-surface px-2.5 py-1.5 text-xs ring-1 ring-line"
            style={
              x(counts[active]!.from) > width / 2
                ? { right: width - x(counts[active]!.from) + 6 }
                : { left: x(counts[active]!.from + size) + 6 }
            }
          >
            <div className="nums font-semibold">
              {counts[active]!.listed + counts[active]!.other}{" "}
              {counts[active]!.listed + counts[active]!.other === 1 ? "shop" : "shops"}
            </div>
            <div className="nums text-ink-2">
              {money(counts[active]!.from)} to {money(counts[active]!.from + size - 0.01)}
              {counts[active]!.listed ? `, ${counts[active]!.listed} listed` : ""}
              {drill ? ". Click to see them." : ""}
            </div>
          </div>
        )}
      </div>
      <TableToggle label="Show a summary as a table">
        <table className="nums text-left text-sm">
          <tbody>
            {[
              ["Shops", String(chart.dots.length)],
              ["Lowest usual price", money(lo)],
              ["Typical (median)", money(chart.typical)],
              ["Highest usual price", money(hi)],
              ["Unusual prices left out", String(unusual)],
              ...(chart.fence
                ? [["Usual range", `${money(chart.fence[0])} to ${money(chart.fence[1])}`]]
                : []),
            ].map(([k, v]) => (
              <tr key={k} className="border-b border-line/60">
                <td className="py-1 pr-6 text-ink-2">{k}</td>
                <td className="py-1 text-right">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableToggle>
    </figure>
  );
}
