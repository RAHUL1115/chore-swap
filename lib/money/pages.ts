/** Rows per request when reading a whole table: at most the API's row limit (1000 on Supabase). */
export const READ_PAGE = 1000;

type Page<T> = { data: T[] | null; error: unknown };

/**
 * Every row of a query, page by page (`fetchPage(from, to)`, inclusive, with
 * a deterministic order), so nothing is silently cut off at the API's row
 * limit. Stops at the first short page; throws the first error.
 */
export async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>,
  pageSize = READ_PAGE,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) return all;
  }
}
