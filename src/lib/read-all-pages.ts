export const DEFAULT_PAGE_SIZE = 250;
const MAX_PAGES = 2000;

type IdentifiedRow = { id: string };
type Page<T> = { data: T[] | null; error: unknown };

/**
 * Use an immutable primary-key cursor, not offsets that shift when rows are
 * deleted. The caller must request id ascending with id > afterId. Do not
 * stop on a short page: the server can cap results below the requested size.
 * This is a live read, not a transactional snapshot.
 */
export async function readAllPages<T extends IdentifiedRow>(
  readPage: (afterId: string | null, limit: number) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let afterId: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await readPage(afterId, DEFAULT_PAGE_SIZE);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Invalid paginated response');
    if (data.length === 0) return rows;

    for (const row of data) {
      if (typeof row.id !== 'string' || seen.has(row.id)) {
        throw new Error('Invalid or repeated pagination key');
      }
      seen.add(row.id);
      rows.push(row);
    }
    afterId = data[data.length - 1].id;
  }
  // Never present capped results as a complete attendance/financial report.
  throw new Error('Pagination safety limit reached');
}
