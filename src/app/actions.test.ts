import { expect, it, vi } from "vitest";
import { EMPTY_PICKS } from "@/features/picks/model";
import { createClient } from "@/lib/supabase/server";
import { submitWeeklyPicks } from "./actions";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

it("confirms only the rows from the returned revision and fails closed on read errors", async () => {
  const db = {
    rpc: vi.fn().mockResolvedValue({ data: 3, error: null }),
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          picks: [
            { game_id: 206, kind: "ats", team: "BUF", is_best_bet: true },
          ],
        },
      })
      .mockResolvedValueOnce({ error: { message: "timeout" } }),
  };
  vi.mocked(createClient).mockResolvedValue(
    db as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  const target = { entryId: 5, weekId: 14, sdContestId: 2 };
  const buf = { gameId: "206", team: "BUF" };
  const saved = { ...EMPTY_PICKS, ats: [buf], bestBet: buf };
  const draft = { ...saved, suddenDeath: { gameId: "198", team: "CHI" } };
  expect(await submitWeeklyPicks(target, draft)).toMatchObject({
    ok: true,
    savedPicks: saved,
  });
  expect(db.eq.mock.calls).toEqual([
    ["entry_id", 5],
    ["week_id", 14],
    ["revision", 3],
  ]);
  expect(await submitWeeklyPicks(target, draft)).toMatchObject({ ok: false });
});
