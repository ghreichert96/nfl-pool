import { describe, expect, it, vi } from "vitest";
import { allRows, picksBySubmission } from "./all-rows";

describe("allRows", () => {
  it("reads past the API cap without dropping or duplicating rows", async () => {
    const rows = Array.from({ length: 1095 }, (_, id) => ({ id }));
    const range = vi.fn(async (from: number, to: number) => ({
      data: rows.slice(from, to + 1),
      error: null,
    }));
    expect((await allRows(() => ({ range }))).data).toEqual(rows);
    expect(range.mock.calls).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
    ]);
  });
  it("checks for the end after an exactly full page", async () => {
    const rows = Array.from({ length: 500 }, (_, id) => id);
    const range = vi.fn(async (from: number, to: number) => ({
      data: rows.slice(from, to + 1),
      error: null,
    }));
    expect((await allRows(() => ({ range }))).data).toEqual(rows);
    expect(range).toHaveBeenCalledTimes(2);
  });
  it("fails instead of scoring partial history when a later page fails", async () => {
    const error = new Error("Database unavailable");
    const range = vi
      .fn()
      .mockResolvedValueOnce({ data: Array(500).fill(1), error: null })
      .mockResolvedValueOnce({ data: null, error });
    await expect(allRows(() => ({ range }))).rejects.toBe(error);
  });
});

describe("picksBySubmission", () => {
  it("reads a season in bounded requests and restores global pick order", async () => {
    const ids = Array.from({ length: 224 }, (_, i) => i);
    const rows = ids.flatMap((id) =>
      Array.from({ length: 11 }, (_, n) => ({
        id: id * 11 + n,
        submission: id,
      })),
    );
    const range = vi.fn();
    const result = await picksBySubmission([...ids].reverse(), (batch) => ({
      range: async (from, to) => {
        range(from, to);
        return {
          data: rows
            .filter((row) => batch.includes(row.submission))
            .slice(from, to + 1),
          error: null,
        };
      },
    }));
    expect(result.data).toEqual(rows);
    expect(range).toHaveBeenCalledTimes(6);
    for (const [from] of range.mock.calls) expect(from).toBe(0);
  });

  it("rejects the entire history when a batch fails", async () => {
    const error = new Error("timeout");
    await expect(
      picksBySubmission(
        Array.from({ length: 81 }, (_, i) => i),
        (batch) => ({
          range: async () => ({
            data: [{ id: batch[0] }],
            error: batch.includes(80) ? error : null,
          }),
        }),
      ),
    ).rejects.toBe(error);
  });
});
