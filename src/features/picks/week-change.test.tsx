import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PicksExperience } from "./picks-experience";

const upsert = vi.hoisted(() => vi.fn().mockResolvedValue({ error: null }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: () => ({ upsert }) }),
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("saves only edited picks against the outgoing week before switching", () => {
  vi.useFakeTimers();
  const submit = vi
    .spyOn(HTMLFormElement.prototype, "requestSubmit")
    .mockImplementation(() => {});
  const weeks = [1, 2].map((week_number) => ({
    week_number,
    label: String(week_number),
  }));
  render(
    <PicksExperience weeks={weeks} draftTarget={{ entryId: 3, weekId: 101 }} />,
  );
  vi.advanceTimersByTime(600);
  expect(upsert).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "SF +8.5" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Week" }), {
    target: { value: "2" },
  });
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      entry_id: 3,
      week_id: 101,
      payload: expect.objectContaining({
        ats: [expect.objectContaining({ team: "SF" })],
      }),
    }),
    expect.anything(),
  );
  expect(submit).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(600);
  expect(upsert).toHaveBeenCalledOnce();
});
