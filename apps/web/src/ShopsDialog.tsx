/**
 * The shops behind a figure, opened from a chart or the "See all shops" button. Everything comes
 * from the files the answer already loaded, so opening it costs nothing.
 */
import {
  type DataSource,
  listShops,
  money,
  monthName,
  type ShopList,
  type ShopQuery,
  shopsCsv,
} from "@shelf/core";
import { useEffect, useMemo, useRef, useState } from "react";

type Sort = "cheap" | "dear" | "name";

export function ShopsDialog({
  data,
  query,
  onClose,
}: {
  data: DataSource;
  query: ShopQuery | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<ShopList | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<Sort>("cheap");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (query) {
      setList(null);
      setFailed(false);
      setFilter("");
      setSort("cheap");
      if (!dialog.open) dialog.showModal();
      listShops(data, query)
        .then(setList)
        .catch(() => setFailed(true));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [data, query]);

  const shown = useMemo(() => {
    if (!list) return [];
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = list.shops.filter((s) => {
      const text = `${s.name} ${s.address} ${s.district} ${s.state} ${s.type}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (sort === "dear") rows.sort((a, b) => b.price - a.price || a.name.localeCompare(b.name));
    if (sort === "name") rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows;
  }, [list, filter, sort]);

  const usual = list?.shops.filter((s) => !s.unusual) ?? [];
  const unusual = (list?.shops.length ?? 0) - usual.length;
  const kind = list?.shopType ? `${list.shopType.toLowerCase()}s` : "shops";
  const range =
    query?.priceFrom !== undefined && query.priceTo !== undefined
      ? `, priced ${money(query.priceFrom)} to ${money(query.priceTo - 0.01)}`
      : "";

  const download = () => {
    if (!list) return;
    const url = URL.createObjectURL(new Blob([shopsCsv(list)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${list.item.en.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${list.where.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${list.query.month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="shops-title"
      className="m-auto max-h-[min(88vh,52rem)] w-[min(56rem,94vw)] overflow-hidden rounded-lg bg-surface p-0 text-ink shadow-2xl backdrop:bg-[#17201b]/45"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 pt-4 pb-3 sm:px-6">
          <div className="min-w-0">
            <h2 id="shops-title" className="m-0 text-[1.15rem] leading-snug font-semibold">
              {list ? `${list.item.en} (${list.item.unit})` : "Loading the shops…"}
            </h2>
            {list && (
              <p className="m-0 mt-1 text-sm text-ink-2">
                {list.shops.length.toLocaleString("en-MY")}{" "}
                {list.shops.length === 1 ? kind.replace(/s$/, "") : kind} in {list.where},{" "}
                {monthName(list.query.month)}
                {range}
                {list.typical !== null ? `. Typical ${money(list.typical)}.` : "."}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="-mr-1 grid size-9 flex-none place-items-center rounded-md text-xl leading-none text-ink-2 hover:bg-page hover:text-ink"
            aria-label="Close the shop list"
          >
            ×
          </button>
        </div>

        {failed && (
          <p className="m-0 px-6 py-5">The shop list didn't load. Close this and try again.</p>
        )}

        {list && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-sm sm:px-6">
              <label className="sr-only" htmlFor="shops-filter">
                Filter shops
              </label>
              <input
                id="shops-filter"
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter by shop, area or kind of shop"
                className="min-w-0 flex-[1_1_14rem] rounded-md border border-[#b9c2ba] bg-surface px-3 py-2 text-ink outline-none focus:border-shelf focus:ring-2 focus:ring-shelf/25"
              />
              <label className="sr-only" htmlFor="shops-sort">
                Sort shops
              </label>
              <select
                id="shops-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                className="rounded-md border border-[#b9c2ba] bg-surface px-2 py-2 text-ink"
              >
                <option value="cheap">Cheapest first</option>
                <option value="dear">Dearest first</option>
                <option value="name">Shop name, A to Z</option>
              </select>
              <button
                type="button"
                onClick={download}
                className="rounded-md border border-[#b9c2ba] px-3 py-2 text-ink hover:border-shelf"
              >
                Download CSV
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6">
              {shown.length === 0 ? (
                <p className="m-0 py-5 text-ink-2">No shop matches “{filter}”.</p>
              ) : (
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-surface">
                    <tr className="border-b border-line text-ink-2">
                      <th className="py-2 pr-4 font-normal">Shop</th>
                      <th className="py-2 pr-4 font-normal max-sm:hidden">Area</th>
                      <th className="py-2 pr-4 font-normal max-sm:hidden">Kind</th>
                      <th className="py-2 text-right font-normal">Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr
                        key={s.code}
                        className={`border-b border-line/60 align-top ${s.unusual ? "text-ink-2" : ""}`}
                      >
                        <td className="py-1.5 pr-4">
                          <span className="font-medium">{s.name}</span>
                          <span className="mt-0.5 block text-xs text-ink-2">{s.address}</span>
                          <span className="mt-0.5 block text-xs text-ink-2 sm:hidden">
                            {s.district}, {s.state}, {s.type}
                          </span>
                        </td>
                        <td className="py-1.5 pr-4 max-sm:hidden">
                          {s.district}, {s.state}
                        </td>
                        <td className="py-1.5 pr-4 max-sm:hidden">{s.type}</td>
                        <td className="nums py-1.5 text-right whitespace-nowrap">
                          {money(s.price)}
                          {s.unusual && (
                            <span className="mt-0.5 block text-xs text-[#8a5a00]">unusual</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <p className="m-0 border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-2 sm:px-6">
              Each shop's price is the middle of the days it was checked that month.
              {unusual > 0 && list.fence
                ? ` ${unusual} ${unusual === 1 ? "price is" : "prices are"} marked unusual: outside ${money(list.fence[0])} to ${money(list.fence[1])}, the usual range across the country that month, so most likely a typing mistake or another pack size.`
                : ""}{" "}
              From PriceCatcher (KPDN, published by DOSM, CC BY 4.0).
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
