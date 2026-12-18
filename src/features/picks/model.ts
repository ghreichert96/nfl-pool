export const MOVEMENT_WINDOW_MS = 36 * 60 * 60 * 1000;
export type LinePoint = { at: number; spread: number; total: number };
export type Team = {
  abbreviation: string;
  name: string;
  logoUrl?: string | null;
};

export type Game = {
  id: string;
  away: Team;
  home: Team;
  awaySpread: number;
  total: number;
  badge: string;
  kickoff: string;
  location: string;
  status?: "upcoming" | "live" | "final";
  lineFrozen?: boolean;
  history?: LinePoint[];
  asOf?: number;
  kickoffAt?: number;
  correctionOpen?: boolean;
  lineUpdatedAt?: string;
  score?: {
    away: number;
    home: number;
    detail: string;
  };
  result?: {
    atsWinner: string | null;
    totalWinner: "over" | "under" | null;
    winner: string | null;
  };
};

export type TeamPick = {
  gameId: string;
  team: string;
};

export type TotalPick = {
  gameId: string;
  direction: "over" | "under";
};

export type Picks = {
  ats: TeamPick[];
  totals: TotalPick[];
  bestBet: TeamPick | null;
  suddenDeath: TeamPick | null;
  secondSuddenDeath?: TeamPick;
  underdog: TeamPick | null;
};

// Preserve the original draft field for existing one-pick cards.
export const sdSelections = (picks: Picks) =>
  [picks.suddenDeath, picks.secondSuddenDeath].filter(
    (pick): pick is TeamPick => Boolean(pick),
  );

export function sdFields(teams: TeamPick[]) {
  return { suddenDeath: teams[0] ?? null, secondSuddenDeath: teams[1] };
}

export const EMPTY_PICKS: Picks = {
  ats: [],
  totals: [],
  bestBet: null,
  suddenDeath: null,
  underdog: null,
};

export const pickKey = (pick: TeamPick) => `${pick.gameId}:${pick.team}`;

export const spreadFor = (game: Game, team: string) =>
  team === game.away.abbreviation ? game.awaySpread : -game.awaySpread;

export const favoriteFor = (game: Game) =>
  game.awaySpread < 0 ? game.away.abbreviation : game.home.abbreviation;

export const underdogFor = (game: Game) =>
  game.awaySpread > 0 ? game.away.abbreviation : game.home.abbreviation;

export function formatSpread(spread: number) {
  if (spread === 0) return "PK";
  return spread > 0 ? `+${spread}` : String(spread);
}

export function deriveGameResult(
  game: Pick<Game, "away" | "home" | "awaySpread" | "total" | "score">,
): Game["result"] {
  if (!game.score) return undefined;
  const awayAts = game.score.away + game.awaySpread;
  const totalScore = game.score.away + game.score.home;
  return {
    atsWinner:
      awayAts === game.score.home
        ? null
        : awayAts > game.score.home
          ? game.away.abbreviation
          : game.home.abbreviation,
    totalWinner:
      totalScore === game.total
        ? null
        : totalScore > game.total
          ? "over"
          : "under",
    winner:
      game.score.away === game.score.home
        ? null
        : game.score.away > game.score.home
          ? game.away.abbreviation
          : game.home.abbreviation,
  };
}

export function toggleTeamPick(
  picks: TeamPick[],
  next: TeamPick,
  limit: number,
) {
  const sameGame = picks.find((pick) => pick.gameId === next.gameId);

  if (sameGame && sameGame.team === next.team) {
    return picks.filter((pick) => pickKey(pick) !== pickKey(next));
  }

  if (sameGame) {
    return picks.map((pick) => (pick.gameId === next.gameId ? next : pick));
  }

  return picks.length < limit ? [...picks, next] : picks;
}

export function toggleTotalPick(
  picks: TotalPick[],
  next: TotalPick,
  limit: number,
) {
  const sameGame = picks.find((pick) => pick.gameId === next.gameId);

  if (sameGame?.direction === next.direction) {
    return picks.filter((pick) => pick.gameId !== next.gameId);
  }

  if (sameGame) {
    return picks.map((pick) => (pick.gameId === next.gameId ? next : pick));
  }

  return picks.length < limit ? [...picks, next] : picks;
}

export function validationMessage(picks: Picks, sdCount = 1) {
  const missing = [
    picks.ats.length === 6 ? null : `${6 - picks.ats.length} ATS`,
    picks.totals.length === 3 ? null : `${3 - picks.totals.length} O/U`,
    picks.bestBet ? null : "Best Bet",
    sdSelections(picks).length >= sdCount
      ? null
      : sdCount === 2
        ? 2 - sdSelections(picks).length + " SD2"
        : "SD",
    picks.underdog ? null : "Underdog",
  ].filter(Boolean);

  return missing.length === 0
    ? "All required picks selected."
    : `Still needed: ${missing.join(", ")}.`;
}
