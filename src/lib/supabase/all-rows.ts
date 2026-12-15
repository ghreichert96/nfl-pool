type RangeQuery<T> = {
  range: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: unknown;
  }>;
};

// PostgREST caps each response. Season history must never be scored from a
// truncated page. Callers supply a fresh query with a stable, unique ordering.
export async function allRows<T>(
  query: () => RangeQuery<T>,
): Promise<{ data: T[] }> {
  const pageSize = 500;
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query().range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error("Competition data is unavailable");
    rows.push(...data);
    if (data.length < pageSize) return { data: rows };
  }
}

// Keep each picks query below one normal page (40 submissions × 11 picks).
// Deep offsets repeatedly evaluate visibility policies on earlier rows.
export async function picksBySubmission<T extends { id: number }>(
  ids: number[],
  query: (batch: number[]) => RangeQuery<T>,
): Promise<{ data: T[] }> {
  const batchSize = 40;
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 2 * batchSize) {
    const batches = [i, i + batchSize].filter((start) => start < ids.length);
    const results = await Promise.all(
      batches.map((start) => {
        const batch = ids.slice(start, start + batchSize);
        return allRows(() => query(batch));
      }),
    );
    for (const result of results) rows.push(...result.data);
  }
  return { data: rows.sort((a, b) => a.id - b.id) };
}
