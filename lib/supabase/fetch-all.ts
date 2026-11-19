/**
 * Page through a Supabase/PostgREST query until every row is read.
 *
 * PostgREST caps every response at 1,000 rows and returns no error when it
 * truncates, so any query that can match more than 1,000 rows silently
 * loses the rest. `.limit(5000)` does not help: the server cap wins.
 *
 * 2026-11-19: the weekly recap's YTD reach (950,262) and the dashboard's
 * YTD reach (415,300) were both computed from 1,000 of ~1,700 posts. Each
 * dropped a different, arbitrary set of rows, so the two never agreed.
 *
 * `build(from, to)` must return a query with `.range(from, to)` applied and
 * a stable `.order(...)` (unordered pages can repeat or skip rows).
 * `maxPages` is a runaway guard, not a business limit.
 */
export async function fetchAllRows<T>(
  label: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  build: (from: number, to: number) => any,
  { pageSize = 1000, maxPages = 60 }: { pageSize?: number; maxPages?: number } = {},
): Promise<{ data: T[]; error: unknown | null }> {
  const out: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) {
      console.error(`[fetchAllRows] ${label} page ${page} failed:`, error);
      return { data: out, error };
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) return { data: out, error: null };
  }
  console.warn(
    `[fetchAllRows] ${label} hit the ${maxPages}-page guard at ${out.length} rows; result may be truncated`,
  );
  return { data: out, error: null };
}
