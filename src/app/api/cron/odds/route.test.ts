import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

describe("odds cron route authorization", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects an incorrect cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "correct-secret");
    const response = await POST(
      new Request("http://localhost/api/cron/odds", {
        method: "POST",
        headers: { authorization: "Bearer incorrect-secret" },
      }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects an unsupported ingestion mode", async () => {
    vi.stubEnv("CRON_SECRET", "correct-secret");
    const response = await POST(
      new Request("http://localhost/api/cron/odds?mode=tomorrow", {
        method: "POST",
        headers: { authorization: "Bearer correct-secret" },
      }),
    );
    expect(response.status).toBe(400);
  });
});

it("refreshes the Monday game after Thursday without reopening closed weeks", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T22:00:00Z"));
  vi.stubEnv("CRON_SECRET", "test");
  vi.stubEnv("ODDS_API_KEY", "test");
  const ingest = vi.fn().mockResolvedValue({ failures: [] });
  const week = {
    id: 15,
    rolling_lines: true,
    lines_frozen_at: null,
    lines_freeze_at: "2026-12-18T01:00:00Z",
    games: [
      { line_lock_at: "2026-12-19T17:00:00Z" },
      { line_lock_at: "2026-12-22T00:15:00Z" },
    ],
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [week] }),
  };
  vi.resetModules();
  vi.doMock("@/lib/supabase/admin", () => ({
    createAdminClient: () => ({ from: () => query }),
  }));
  vi.doMock("@/lib/odds/ingest", () => ({ ingestOdds: ingest }));
  try {
    const { POST: run } = await import("./route");
    const request = (mode: string) =>
      new Request("http://localhost/api/cron/odds?mode=" + mode, {
        method: "POST",
        headers: { authorization: "Bearer test" },
      });
    await run(request("refresh"));
    expect(Date.parse(query.gte.mock.calls[0][1])).toBeLessThan(
      Date.parse(week.lines_freeze_at),
    );
    expect(ingest).toHaveBeenCalledWith(
      expect.objectContaining({ weekId: 15, finalize: false }),
    );
    await run(request("finalize"));
    vi.setSystemTime(new Date("2026-12-22T00:15:00Z"));
    await run(request("refresh"));
    expect(ingest).toHaveBeenCalledTimes(1);
  } finally {
    vi.doUnmock("@/lib/supabase/admin");
    vi.doUnmock("@/lib/odds/ingest");
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
