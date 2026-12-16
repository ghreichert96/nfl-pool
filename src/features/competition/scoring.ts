export type Outcome = "win" | "loss" | "tie" | "pending";

export type ScoringGame = {
  id: number;
  weekId: number;
  weekNumber: number;
  sdPickCount?: number;
  kickoffAt?: string;
  away: string;
  home: string;
  awaySpread: number;
  total: number;
  awayScore: number | null;
  homeScore: number | null;
  status: string;
};

export type ScoringPick = {
  entryId: number;
  gameId: number;
  kind: "ats" | "total" | "sudden_death" | "underdog";
  team: string | null;
  totalDirection: "over" | "under" | null;
  isBestBet: boolean;
  sdContestId?: number | null;
};

export type EntryStanding = {
  entryId: number;
  wins: number;
  losses: number;
  ties: number;
  underdogPoints: number;
  suddenDeathStrikes: number;
  suddenDeathStrikeWeeks?: number[];
  eliminated: boolean;
  sdCompletedWeek?: number;
};

export type RecordSummary = { wins: number; losses: number; ties: number };

export function recordForPicks(
  games: ScoringGame[],
  picks: ScoringPick[],
  kinds: Array<ScoringPick["kind"]>,
  doubleBestBet = false,
): RecordSummary {
  const gameMap = new Map(games.map((game) => [game.id, game]));
  const record = { wins: 0, losses: 0, ties: 0 };
  for (const pick of picks) {
    if (!kinds.includes(pick.kind)) continue;
    const game = gameMap.get(pick.gameId);
    if (!game) continue;
    const outcome = pickOutcome(game, pick);
    if (outcome === "pending") continue;
    const weight = doubleBestBet && pick.isBestBet ? 2 : 1;
    if (outcome === "win") record.wins += weight;
    if (outcome === "loss") record.losses += weight;
    if (outcome === "tie") record.ties += weight;
  }
  return record;
}

export function teamOutcome(
  game: ScoringGame,
  team: string,
  ats = false,
): Outcome {
  if (
    game.status !== "final" ||
    game.awayScore === null ||
    game.homeScore === null
  )
    return "pending";
  const awayValue = game.awayScore + (ats ? game.awaySpread : 0);
  const homeValue = game.homeScore;
  const picked = team === game.away ? awayValue : homeValue;
  const opponent = team === game.away ? homeValue : awayValue;
  return picked === opponent ? "tie" : picked > opponent ? "win" : "loss";
}

export function totalOutcome(
  game: ScoringGame,
  direction: "over" | "under",
): Outcome {
  if (
    game.status !== "final" ||
    game.awayScore === null ||
    game.homeScore === null
  )
    return "pending";
  const scored = game.awayScore + game.homeScore;
  if (scored === game.total) return "tie";
  return scored > game.total === (direction === "over") ? "win" : "loss";
}

export function pickOutcome(game: ScoringGame, pick: ScoringPick): Outcome {
  if (pick.kind === "total") return totalOutcome(game, pick.totalDirection!);
  if (pick.kind === "ats") return teamOutcome(game, pick.team!, true);
  if (pick.kind === "sudden_death" && teamOutcome(game, pick.team!) === "tie")
    return "tie";
  return teamOutcome(game, pick.team!);
}

export function calculateStandings(
  entryIds: number[],
  games: ScoringGame[],
  picks: ScoringPick[],
  sdOptions: { strikeLimit?: number; stopAtWinner?: boolean } = {},
): EntryStanding[] {
  const strikeLimit = sdOptions.strikeLimit ?? 2;
  const gameMap = new Map(games.map((game) => [game.id, game]));
  const finalWeeks = new Map<number, ScoringGame[]>();
  for (const game of games) {
    const weekGames = finalWeeks.get(game.weekId) ?? [];
    weekGames.push(game);
    finalWeeks.set(game.weekId, weekGames);
  }

  const byEntry = new Map<number, ScoringPick[]>();
  for (const pick of picks) {
    if (!gameMap.has(pick.gameId)) continue;
    const group = byEntry.get(pick.entryId) ?? [];
    group.push(pick);
    byEntry.set(pick.entryId, group);
  }
  const standings: EntryStanding[] = entryIds.map((entryId) => {
    const entryPicks = byEntry.get(entryId) ?? [];
    let wins = 0,
      losses = 0,
      ties = 0,
      underdogPoints = 0;
    for (const pick of entryPicks) {
      const game = gameMap.get(pick.gameId);
      if (!game) continue;
      const outcome = pickOutcome(game, pick);
      if (pick.kind === "ats" || pick.kind === "total") {
        const weight = pick.isBestBet ? 2 : 1;
        if (outcome === "win") wins += weight;
        if (outcome === "loss") losses += weight;
        if (outcome === "tie") ties += weight;
      } else if (pick.kind === "underdog" && outcome === "win") {
        underdogPoints += Math.abs(
          pick.team === game.away ? game.awaySpread : -game.awaySpread,
        );
      }
    }

    for (const [weekId, weekGames] of finalWeeks) {
      if (
        !weekGames.length ||
        weekGames.some((game) => game.status !== "final")
      )
        continue;
      const weekPicks = entryPicks.filter(
        (pick) => gameMap.get(pick.gameId)?.weekId === weekId,
      );
      const main = weekPicks.filter(
        (pick) => pick.kind === "ats" || pick.kind === "total",
      );
      const decidedMain = main.filter(
        (pick) => pickOutcome(gameMap.get(pick.gameId)!, pick) !== "pending",
      );
      losses += Math.max(0, 9 - decidedMain.length);
      if (!main.some((pick) => pick.isBestBet)) losses += 1;
    }
    return {
      entryId,
      wins,
      losses,
      ties,
      underdogPoints,
      suddenDeathStrikes: 0,
      suddenDeathStrikeWeeks: [] as number[],
      eliminated: false,
    };
  });

  const standingMap = new Map(
    standings.map((standing) => [standing.entryId, standing]),
  );
  for (const [weekId, weekGames] of [...finalWeeks].sort(
    (a, b) => a[1][0].weekNumber - b[1][0].weekNumber,
  )) {
    if (!weekGames.length || weekGames.some((game) => game.status !== "final"))
      continue;
    const active = standings.filter((standing) => !standing.eliminated);
    const deltas = new Map<number, number>();
    for (const standing of active) {
      const selections = (byEntry.get(standing.entryId) ?? []).filter(
        (p) =>
          p.kind === "sudden_death" && gameMap.get(p.gameId)?.weekId === weekId,
      );
      const required = weekGames[0].sdPickCount ?? 1;
      const missed = Math.max(0, required - selections.length);
      const lost = selections.filter(
        (p) => pickOutcome(gameMap.get(p.gameId)!, p) === "loss",
      ).length;
      deltas.set(
        standing.entryId,
        Math.min(missed + lost, strikeLimit - standing.suddenDeathStrikes),
      );
    }
    const allWouldExit =
      active.length > 0 &&
      active.every(
        (standing) =>
          standing.suddenDeathStrikes + (deltas.get(standing.entryId) ?? 0) >=
          strikeLimit,
      );
    for (const standing of active) {
      const delta = allWouldExit ? 0 : (deltas.get(standing.entryId) ?? 0);
      const target = standingMap.get(standing.entryId)!;
      target.suddenDeathStrikes += delta;
      for (let i = 0; i < delta; i++)
        target.suddenDeathStrikeWeeks!.push(weekGames[0].weekNumber);
      target.eliminated = target.suddenDeathStrikes >= strikeLimit;
    }
    if (
      sdOptions.stopAtWinner &&
      standings.filter((s) => !s.eliminated).length === 1
    ) {
      for (const standing of standings)
        standing.sdCompletedWeek = weekGames[0].weekNumber;
      break;
    }
  }
  return standings;
}

export function recordMargin(record: RecordSummary) {
  return record.wins - record.losses;
}

export function decidedPicks(record: RecordSummary) {
  return record.wins + record.losses + record.ties;
}

export function compareRecords(a: RecordSummary, b: RecordSummary) {
  return (
    recordMargin(b) - recordMargin(a) ||
    b.wins - a.wins ||
    decidedPicks(b) - decidedPicks(a) ||
    b.ties - a.ties
  );
}

export function sameRank(a: RecordSummary, b: RecordSummary) {
  return recordMargin(a) === recordMargin(b);
}

export function gamesBack(standing: EntryStanding, all: EntryStanding[]) {
  if (!all.length) return 0;
  const leaderMargin = Math.max(...all.map(recordMargin));
  return (leaderMargin - recordMargin(standing)) / 2;
}

export function rankStandings(standings: EntryStanding[]) {
  return [...standings].sort(
    (a, b) => compareRecords(a, b) || a.entryId - b.entryId,
  );
}

export function ranksByGamesBack(standings: EntryStanding[]) {
  const ranks = new Map<number, number>();
  standings.forEach((standing, index) => {
    const priorEntry = index > 0 ? standings[index - 1] : undefined;
    ranks.set(
      standing.entryId,
      priorEntry && sameRank(priorEntry, standing)
        ? ranks.get(priorEntry.entryId)!
        : index + 1,
    );
  });
  return ranks;
}

export function payoutForRank(rank: number, schedule: Map<number, number>) {
  return schedule.get(rank) ?? 0;
}

export function sharedRankPayout(
  startRank: number,
  tieCount: number,
  schedule: Map<number, number>,
) {
  return (
    Array.from({ length: tieCount }, (_, index) =>
      payoutForRank(startRank + index, schedule),
    ).reduce((sum, value) => sum + value, 0) / tieCount
  );
}

export function sidePoolPayout(
  entryId: number,
  allEntryIds: number[],
  winnerEntryIds: number[],
  pot = 200,
) {
  if (
    allEntryIds.length === 0 ||
    winnerEntryIds.length === 0 ||
    winnerEntryIds.length === allEntryIds.length
  )
    return 0;
  return winnerEntryIds.includes(entryId)
    ? pot / winnerEntryIds.length
    : -pot / (allEntryIds.length - winnerEntryIds.length);
}

// Invalid historical picks remain available for audit, but must not look like
// active SD selections in weeks after an entrant was eliminated.
export function suddenDeathEliminationsByWeek(
  entryIds: number[],
  games: ScoringGame[],
  picks: ScoringPick[],
) {
  const weeks = new Map(games.map((game) => [game.weekId, game.weekNumber]));
  return new Map(
    [...weeks].map(([weekId, weekNumber]) => [
      weekId,
      new Set(
        calculateStandings(
          entryIds,
          games.filter((game) => game.weekNumber < weekNumber),
          picks,
        )
          .filter((standing) => standing.eliminated)
          .map((standing) => standing.entryId),
      ),
    ]),
  );
}

export function winningPercentage(record: RecordSummary) {
  const decisions = decidedPicks(record);
  if (!decisions) return "—";
  return ((record.wins + record.ties / 2) / decisions)
    .toFixed(3)
    .replace(/^0/, "");
}
