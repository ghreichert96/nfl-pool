import { scoreCompetition, type loadCompetition } from "./data";
import { performanceHistory, type PerformancePoint } from "./performance";
import type { ScoringGame, ScoringPick } from "./scoring";

type Result = ReturnType<typeof scoreCompetition>;
type SavedResult = Omit<Result, "financials"> & {
  financials: [number, NonNullable<ReturnType<Result["financials"]["get"]>>][];
};
export type CompletedSnapshot = {
  games: ScoringGame[];
  picks: ScoringPick[];
  results: Record<number, SavedResult>;
  history: [number, PerformancePoint[]][];
};

export function buildSnapshot(
  data: Awaited<ReturnType<typeof loadCompetition>>,
  through: number,
): CompletedSnapshot {
  const { games, picks, entries, sdContests, payoutRows, sidePots, weeks } =
    data;
  if (
    weeks.at(-1)?.week_number !== through ||
    weeks.some((w) => !games.some((g) => g.weekId === w.id)) ||
    games.some(
      (g) =>
        g.status !== "final" ||
        g.awayScore == null ||
        g.homeScore == null ||
        !g.kickoffAt ||
        !(Date.parse(g.kickoffAt) <= Date.now()),
    )
  )
    throw new Error("Cannot snapshot unfinished weeks");
  const results: CompletedSnapshot["results"] = {};
  for (const { week_number: week } of weeks) {
    const slate = games.filter((g) => g.weekNumber <= week);
    const {
      standings,
      financials,
      sdContests: contests,
    } = scoreCompetition(
      entries,
      slate,
      picks,
      week,
      payoutRows,
      { sd_pot: sidePots.sd, ud_pot: sidePots.ud },
      sdContests,
    );
    results[week] = {
      standings,
      financials: [...financials],
      sdContests: contests,
    };
  }
  const history = performanceHistory(
    entries.map((e) => e.id),
    games,
    picks,
    undefined,
    data,
  );
  return { games, picks, results, history: [...history] };
}
