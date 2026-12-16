import { z } from "zod";

import { sdFields, sdSelections } from "./model";
import type { Game, Picks, TeamPick, TotalPick } from "./model";

const teamPickSchema = z.object({
  gameId: z.string().min(1),
  team: z.string().regex(/^[A-Z]{2,3}$/),
});

const totalPickSchema = z.object({
  gameId: z.string().min(1),
  direction: z.enum(["over", "under"]),
});

export const picksSchema = z
  .object({
    ats: z.array(teamPickSchema).max(6),
    totals: z.array(totalPickSchema).max(3),
    bestBet: teamPickSchema.nullable(),
    suddenDeath: teamPickSchema.nullable(),
    secondSuddenDeath: teamPickSchema.optional(),
    underdog: teamPickSchema.nullable(),
  })
  .refine(
    (p) =>
      !p.secondSuddenDeath ||
      (p.suddenDeath &&
        p.suddenDeath.gameId !== p.secondSuddenDeath.gameId &&
        p.suddenDeath.team !== p.secondSuddenDeath.team),
    "Choose different SD teams in different games",
  );

export type SubmissionPick = {
  gameId: string;
  kind: "ats" | "total" | "sudden_death" | "underdog";
  team: string | null;
  totalDirection: "over" | "under" | null;
  isBestBet: boolean;
};

function isLocked(gameId: string, games: Game[]) {
  return games.find((game) => game.id === gameId)?.status !== "upcoming";
}

function mergeTeamPicks(draft: TeamPick[], saved: TeamPick[], games: Game[]) {
  const unlocked = draft.filter((pick) => !isLocked(pick.gameId, games));
  const locked = saved.filter((pick) => isLocked(pick.gameId, games));
  return [...locked, ...unlocked];
}

function mergeTotalPicks(
  draft: TotalPick[],
  saved: TotalPick[],
  games: Game[],
) {
  const unlocked = draft.filter((pick) => !isLocked(pick.gameId, games));
  const locked = saved.filter((pick) => isLocked(pick.gameId, games));
  return [...locked, ...unlocked];
}

export function preserveLockedPicks(
  draft: Picks,
  saved: Picks,
  games: Game[],
): Picks {
  const ats = mergeTeamPicks(draft.ats, saved.ats, games);
  const totals = mergeTotalPicks(draft.totals, saved.totals, games);

  const lockedBestBet = saved.bestBet?.gameId
    ? isLocked(saved.bestBet.gameId, games)
    : false;
  const sd = mergeTeamPicks(sdSelections(draft), sdSelections(saved), games);
  const lockedUnderdog = saved.underdog?.gameId
    ? isLocked(saved.underdog.gameId, games)
    : false;

  return {
    ats,
    totals,
    bestBet: lockedBestBet ? saved.bestBet : draft.bestBet,
    ...sdFields(sd),
    underdog: lockedUnderdog ? saved.underdog : draft.underdog,
  };
}

export function toSubmissionPicks(input: Picks): SubmissionPick[] {
  const picks = picksSchema.parse(input);

  return [
    ...picks.ats.map((pick) => ({
      gameId: pick.gameId,
      kind: "ats" as const,
      team: pick.team,
      totalDirection: null,
      isBestBet:
        picks.bestBet?.gameId === pick.gameId &&
        picks.bestBet.team === pick.team,
    })),
    ...picks.totals.map((pick) => ({
      gameId: pick.gameId,
      kind: "total" as const,
      team: null,
      totalDirection: pick.direction,
      isBestBet: false,
    })),
    ...sdSelections(picks).map(({ gameId, team }) => ({
      gameId,
      team,
      kind: "sudden_death" as const,
      totalDirection: null,
      isBestBet: false,
    })),
    ...(picks.underdog
      ? [
          {
            gameId: picks.underdog.gameId,
            kind: "underdog" as const,
            team: picks.underdog.team,
            totalDirection: null,
            isBestBet: false,
          },
        ]
      : []),
  ];
}

export function fromSubmittedRows(
  submittedRows: {
    game_id: number;
    kind: string;
    team: string | null;
    total_direction: string | null;
    is_best_bet: boolean;
  }[],
): Picks {
  return {
    ats: submittedRows
      .filter((pick) => pick.kind === "ats")
      .map((pick) => ({ gameId: String(pick.game_id), team: pick.team! })),
    totals: submittedRows
      .filter((pick) => pick.kind === "total")
      .map((pick) => ({
        gameId: String(pick.game_id),
        direction: pick.total_direction as "over" | "under",
      })),
    bestBet: (() => {
      const pick = submittedRows.find(
        (item) => item.kind === "ats" && item.is_best_bet,
      );
      return pick ? { gameId: String(pick.game_id), team: pick.team! } : null;
    })(),
    ...sdFields(
      submittedRows
        .filter((row) => row.kind === "sudden_death")
        .map((row) => ({ gameId: String(row.game_id), team: row.team! })),
    ),
    underdog: (() => {
      const pick = submittedRows.find((item) => item.kind === "underdog");
      return pick ? { gameId: String(pick.game_id), team: pick.team! } : null;
    })(),
  };
}
