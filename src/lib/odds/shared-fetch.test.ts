import { it, expect, vi, afterEach } from "vitest";
import { fetchNflOdds } from "./provider";
import { hasScheduledQuota, sharedOdds } from "./shared-fetch";
import { nextOddsCheck } from "../eastern-time";
vi.mock("./provider", () => ({ fetchNflOdds: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
it("shares one pull and separates Sunday and next Thursday", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T17:00Z"));
  const anchors = ["2026-12-18T01:00Z", "2026-12-25T01:00Z"];
  const events = ["2026-12-20T21:00Z", "2026-12-25T01:15Z"].map(
    (commence_time) => ({
      commence_time,
      id: commence_time,
      sport_key: "nfl",
      away_team: "A",
      home_team: "B",
      bookmakers: [],
    }),
  );
  vi.mocked(fetchNflOdds).mockResolvedValue({
    events,
    quota: { remaining: 420, used: 80, last: 2 },
  });
  const load = sharedOdds("test", anchors, Date.now() + 300000);
  expect((await load(anchors[0])).events).toEqual([events[0]]);
  expect((await load(anchors[1])).events).toEqual([events[1]]);
  expect(fetchNflOdds).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(300000);
  await expect(load(anchors[1])).rejects.toThrow("expired");
});
it("checks the next Eastern update through DST", () => {
  expect(nextOddsCheck(Date.parse("2026-03-08T05:06Z"))).toBe(
    Date.parse("2026-03-08T16:01Z"),
  );
  expect(nextOddsCheck(Date.parse("2026-11-01T04:06Z"))).toBe(
    Date.parse("2026-11-01T17:01Z"),
  );
});
it("keeps a 50-credit reserve and releases the prior month’s hold", () => {
  const now = new Date("2026-12-18T17:00:00Z");
  const quota = { quota_remaining: 51, requested_at: now.toISOString() };
  expect(hasScheduledQuota(quota, now)).toBe(false);
  expect(hasScheduledQuota({ ...quota, quota_remaining: 52 }, now)).toBe(true);
  expect(hasScheduledQuota(quota, new Date("2027-01-01T05:00Z"))).toBe(true);
});
