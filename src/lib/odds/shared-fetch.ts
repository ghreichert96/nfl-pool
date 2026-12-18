import { fetchNflOdds } from "./provider";

export function oddsWindow(anchor: string, now = Date.now()) {
  const freeze = Date.parse(anchor);
  return {
    from: Math.max(now, freeze - 66 * 3600000),
    to: freeze + 102 * 3600000 - 1,
  };
}

// Keep one promise per slot, including provider failures. Never assign a
// newly discovered game to both weeks when Sunday slates overlap.
export function sharedOdds(
  apiKey: string,
  anchors: string[],
  deadline: number,
) {
  const now = Date.now();
  const windows = anchors.map((anchor) => oddsWindow(anchor, now));
  const from = Math.min(...windows.map((w) => w.from));
  const to = Math.max(...windows.map((w) => w.to));
  let pending: ReturnType<typeof fetchNflOdds> | undefined;
  return async (anchor: string) => {
    if (Date.now() >= deadline) throw new Error("Odds refresh window expired");
    pending ??= fetchNflOdds(apiKey, {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    });
    const response = await pending;
    const window = oddsWindow(anchor, now);
    return {
      ...response,
      events: response.events.filter((event) => {
        const kickoff = Date.parse(event.commence_time);
        return kickoff >= window.from && kickoff <= window.to;
      }),
    };
  };
}

// One region and two markets cost two credits. Reserve 50 for corrections.
export function hasScheduledQuota(
  last: { quota_remaining: number; requested_at: string } | null,
  now: Date,
) {
  return (
    !last ||
    last.requested_at.slice(0, 7) !== now.toISOString().slice(0, 7) ||
    last.quota_remaining >= 52
  );
}
