import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";

function fields(row: unknown): Record<string, unknown> {
  return row && typeof row === "object" ? (row as Record<string, unknown>) : {};
}
export function creationTime(row: unknown): string {
  const r = fields(row);
  const time = r.created_at ?? r.at;
  return typeof time === "string" ? time : "";
}
export function localDay(timestamp: string) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function CreatedTime({ row }: { row: unknown }) {
  const stamp = creationTime(row);
  return localDay(stamp) ? (
    <time className="whitespace-nowrap text-xs tabular-nums" dateTime={stamp}>
      {new Date(stamp).toLocaleString()}
    </time>
  ) : (
    <span className="text-xs text-muted-foreground">Not recorded</span>
  );
}

function facetValue(row: unknown) {
  const r = fields(row);
  return String(
    r.status ?? r.type ?? (typeof r.active === "boolean" ? (r.active ? "Active" : "Inactive") : ""),
  );
}
function searchable(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);
  return Object.values(value).map(searchable).join(" ");
}
export interface RegisterOptions<T> {
  name?: string;
  facetLabel?: string;
  facet?: (row: T) => string;
  text?: (row: T) => string;
}
const control =
  "h-9 w-full min-w-0 rounded-lg border border-border bg-card px-2.5 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-primary";
export function useRecordFilters<T>(records: T[], options: RegisterOptions<T> = {}) {
  const [query, search] = useState("");
  const [status, select] = useState("");
  const [from, start] = useState("");
  const [through, end] = useState("");
  const {
    name = "records",
    facet = facetValue,
    facetLabel = "Status",
    text = searchable,
  } = options;
  const statuses = useMemo(
    () => [...new Set(records.map(facet).filter(Boolean))].sort(),
    [records, facet],
  );
  const invalid = Boolean(from && through && from > through);
  const rows = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return records.filter((row) => {
      if (
        invalid ||
        (status && facet(row) !== status) ||
        (term && !text(row).toLocaleLowerCase().includes(term))
      )
        return false;
      if (!from && !through) return true;
      const day = localDay(creationTime(row));
      return day && (!from || day >= from) && (!through || day <= through);
    });
  }, [records, query, status, from, through, facet, text, invalid]);
  const active = !!(query || status || from || through);
  const toolbar = (
    <div className="space-y-2">
      <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2.5 lg:flex">
        <label className="col-span-2 min-w-0 lg:flex-[3_1_14rem] text-xs font-medium">
          Search {name}
          <span className="relative mt-1 block">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={`Search ${name}`}
              className={control + " pl-8"}
            />
          </span>
        </label>
        {(statuses.length > 0 || status) && (
          <label className="col-span-2 min-w-0 lg:flex-[1_1_8rem] text-xs font-medium">
            {facetLabel}
            <select
              aria-label={facetLabel}
              className={control + " mt-1"}
              value={status}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">
                All {facetLabel === "Status" ? "statuses" : facetLabel.toLowerCase()}
              </option>
              {statuses.map((s) => (
                <option value={s} key={s}>
                  {s.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="min-w-0 lg:flex-[1_1_8rem] text-xs font-medium">
          Created from
          <input
            type="date"
            max={through || undefined}
            value={from}
            onChange={(e) => start(e.target.value)}
            className={control + " mt-1"}
          />
        </label>
        <label className="min-w-0 lg:flex-[1_1_8rem] text-xs font-medium">
          Created through
          <input
            type="date"
            min={from || undefined}
            value={through}
            onChange={(e) => end(e.target.value)}
            className={control + " mt-1"}
          />
        </label>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span role="status">
          {invalid ? "Created through must be on or after Created from." : `${rows.length} ${name}`}
        </span>
        {active && (
          <button
            type="button"
            className="rounded px-2 py-1 font-medium text-primary hover:underline"
            onClick={() => {
              search("");
              select("");
              start("");
              end("");
            }}
          >
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
  return { rows, toolbar, filterKey: JSON.stringify([query, status, from, through]) };
}

export function RecordRegister<T>({
  rows,
  options,
  children,
}: {
  rows: T[];
  options?: RegisterOptions<T>;
  children: (visible: T[]) => ReactNode;
}) {
  const view = useRecordFilters(rows, options);
  return (
    <div className="space-y-3">
      {view.toolbar}
      <div className="overflow-x-auto">{children(view.rows)}</div>
    </div>
  );
}
