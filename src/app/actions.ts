"use server";

import {
  fromSubmittedRows,
  picksSchema,
  toSubmissionPicks,
} from "@/features/picks/submission";
import type { Picks } from "@/features/picks/model";
import { createClient } from "@/lib/supabase/server";

type SubmissionTarget = {
  entryId: number;
  weekId: number;
  sdContestId?: number | null;
};

export async function saveWeeklyComment(
  target: SubmissionTarget,
  body: string,
) {
  const entryId = Number(target.entryId);
  const weekId = Number(target.weekId);
  const normalized = body.trim();
  if (
    !Number.isSafeInteger(entryId) ||
    !Number.isSafeInteger(weekId) ||
    normalized.length > 40
  )
    return { ok: false as const, message: "Invalid comment" };
  const supabase = await createClient();
  const operation = normalized
    ? supabase
        .from("weekly_comments")
        .upsert({ entry_id: entryId, week_id: weekId, body: normalized })
    : supabase
        .from("weekly_comments")
        .delete()
        .eq("entry_id", entryId)
        .eq("week_id", weekId);
  const { error } = await operation;
  return error
    ? { ok: false as const, message: "Comment could not be saved" }
    : {
        ok: true as const,
        message: normalized ? "Comment saved" : "Comment removed",
      };
}

export async function submitWeeklyPicks(
  target: SubmissionTarget,
  input: Picks,
) {
  const parsedTarget = {
    entryId: Number(target.entryId),
    weekId: Number(target.weekId),
  };
  const parsedPicks = picksSchema.safeParse(input);
  if (
    !Number.isSafeInteger(parsedTarget.entryId) ||
    !Number.isSafeInteger(parsedTarget.weekId) ||
    !parsedPicks.success
  ) {
    return { ok: false as const, message: "Invalid picks" };
  }

  const supabase = await createClient();
  const { data: revision, error } = await supabase.rpc("submit_weekly_picks", {
    target_entry_id: parsedTarget.entryId,
    target_week_id: parsedTarget.weekId,
    new_picks: toSubmissionPicks(parsedPicks.data).map((pick) => ({
      game_id: Number(pick.gameId),
      kind: pick.kind,
      team: pick.team,
      total_direction: pick.totalDirection,
      is_best_bet: pick.isBestBet,
      ...(pick.kind === "sudden_death" && target.sdContestId !== undefined
        ? { sd_contest_id: target.sdContestId }
        : {}),
    })),
  });

  if (error)
    return {
      ok: false as const,
      message:
        error.message === "Sudden Death entry is eliminated"
          ? "SD is unavailable for this entry or contest. Reload to submit Main and Underdog picks."
          : "Submission failed. Please try again.",
    };

  // The RPC retains prior locked picks and skips new ones after kickoff.
  // Bind confirmation to this revision even if another tab submits meanwhile.
  const { data, error: readError } = await supabase
    .from("weekly_submissions")
    .select("picks(game_id, kind, team, total_direction, is_best_bet)")
    .eq("entry_id", parsedTarget.entryId)
    .eq("week_id", parsedTarget.weekId)
    .eq("revision", revision)
    .single();
  if (readError || !data?.picks)
    return {
      ok: false as const,
      message:
        "Could not verify your submission. Reload and check your saved picks.",
    };
  return {
    ok: true as const,
    message: "Picks submitted",
    savedPicks: fromSubmittedRows(data.picks),
  };
}
