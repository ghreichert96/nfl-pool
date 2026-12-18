import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { vi, afterEach, it, expect } from "vitest";
import { PicksExperience } from "./picks-experience";
import { MOCK_GAMES } from "./mock-games";
import { EMPTY_PICKS, sdSelections } from "./model";
import {
  fromSubmittedRows,
  picksSchema,
  preserveLockedPicks,
  toSubmissionPicks,
} from "./submission";
import { calculateStandings, type ScoringPick } from "../competition/scoring";
import { gridSlots } from "../competition/grid-slots";

afterEach(cleanup);
const first = { gameId: "1", team: "BUF" },
  second = { gameId: "2", team: "KC" };
const full = { ...EMPTY_PICKS, suddenDeath: first, secondSuddenDeath: second };
it("retains the submitted team at kickoff while changing the open game", () => {
  const saved = fromSubmittedRows(
    toSubmissionPicks(full).map((p) => ({
      game_id: Number(p.gameId),
      team: p.team,
      kind: p.kind,
      total_direction: null,
      is_best_bet: false,
    })),
  );
  expect(sdSelections(saved)).toEqual([first, second]);
  const replacement = { gameId: "3", team: "SEA" };
  expect(
    sdSelections(
      preserveLockedPicks({ ...EMPTY_PICKS, suddenDeath: replacement }, saved, [
        { ...MOCK_GAMES[0], id: "1", status: "live" },
        { ...MOCK_GAMES[1], id: "2", status: "upcoming" },
        { ...MOCK_GAMES[2], id: "3", status: "upcoming" },
      ]),
    ),
  ).toEqual([first, replacement]);
  expect(
    picksSchema.safeParse({
      ...full,
      secondSuddenDeath: { ...first, team: "MIA" },
    }).success,
  ).toBe(true);
  expect(
    picksSchema.safeParse({
      ...full,
      secondSuddenDeath: { ...second, team: "BUF" },
    }).success,
  ).toBe(false);
});
it("allows two games and keeps the remaining pick when clearing one", () => {
  render(
    <PicksExperience
      games={MOCK_GAMES}
      sdCount={2}
      sdLabel="SD2"
      persistDraft={false}
    />,
  );
  const [a, b, c] = screen.getAllByRole("button", { name: /^SD2 [A-Z]+$/ });
  fireEvent.click(a);
  fireEvent.click(b);
  expect(screen.getByText("SD2 2/2")).toBeInTheDocument();
  expect(c).toBeDisabled();
  fireEvent.click(a);
  expect(b).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("SD2 1/2")).toBeInTheDocument();
});
const games = [1, 2].map((id) => ({
  id,
  weekId: 15,
  weekNumber: 15,
  sdPickCount: 2,
  away: "BUF",
  home: "MIA",
  awaySpread: 3,
  total: 45,
  awayScore: 20,
  homeScore: 10,
  status: "final",
}));
function picks(entryId: number, teams: string[]): ScoringPick[] {
  return teams.map((team, i) => ({
    entryId,
    team,
    gameId: i + 1,
    kind: "sudden_death",
    totalDirection: null,
    isBestBet: false,
  }));
}
it.each([
  [["BUF", "BUF"], 0],
  [["BUF", "MIA"], 1],
  [["MIA", "MIA"], 2],
  [["BUF"], 1],
  [["MIA"], 2],
  [[], 2],
] as [string[], number][])(
  "charges each SD2 miss for %j",
  (teams, expected) => {
    const [row] = calculateStandings([1, 2], games, [
      ...picks(1, teams),
      ...picks(2, ["BUF", "BUF"]),
    ]);
    expect(row.suddenDeathStrikes).toBe(expected);
    expect(row.eliminated).toBe(expected === 2);
  },
);
it("waives simultaneous eliminations and counts ties as safe", () => {
  expect(
    calculateStandings([1, 2], games, []).map((s) => s.suddenDeathStrikes),
  ).toEqual([0, 0]);
  expect(
    calculateStandings(
      [1, 2],
      [games[0], { ...games[1], homeScore: 20 }],
      picks(1, ["BUF", "MIA"]),
    )[0].suddenDeathStrikes,
  ).toBe(0);
});
it("reveals the early game and conceals the other selection", () => {
  const [p] = picks(1, ["BUF"]);
  expect(
    gridSlots(
      [p],
      {
        ats_count: 0,
        total_count: 0,
        has_best_bet: false,
        has_sudden_death: true,
        sd_count: 2,
        has_underdog: false,
      },
      2,
    ).slice(-2),
  ).toEqual([p, "hidden"]);
});

it("holds to flip, selects both opponents and clears only the visible team", () => {
  vi.useFakeTimers();
  try {
    render(
      <PicksExperience
        games={MOCK_GAMES}
        sdCount={2}
        sdLabel="SD2"
        persistDraft={false}
      />,
    );
    const button = screen.getByRole("button", { name: "SD2 LAR" });
    fireEvent.click(button);
    fireEvent.pointerDown(button, { pointerId: 1 });
    act(() => vi.advanceTimersByTime(650));
    fireEvent.pointerUp(button);
    fireEvent.click(button);
    expect(button).toHaveAccessibleName("SD2 SF");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("SD2 1/2")).toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveTextContent("2/2");
    fireEvent.keyDown(button, { key: "ArrowUp" });
    act(() => vi.advanceTimersByTime(450));
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    expect(screen.getByLabelText("SF SD2")).toBeInTheDocument();
    expect(screen.getByText("SD2 1/2")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});
