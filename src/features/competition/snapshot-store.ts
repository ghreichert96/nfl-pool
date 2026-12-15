import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadCompetition } from "./data";
import { buildSnapshot, type CompletedSnapshot } from "./snapshot";

async function state(seasonId: number, withPayload: boolean) {
  const { data, error } = await createAdminClient().rpc(
    "completed_standings_state",
    { target_season: seasonId, with_payload: withPayload },
  );
  if (error) throw error;
  return data as {
    through: number | null;
    fingerprint: string;
    ready: boolean;
    payload: CompletedSnapshot | null;
  };
}

async function rebuild(seasonId: number) {
  const initial = await state(seasonId, false);
  if (!initial.through || initial.ready) return;
  const admin = createAdminClient();
  const data = await loadCompetition(admin, seasonId, initial.through, {
    includeTeams: false,
    includeComments: false,
  });
  const payload = buildSnapshot(data, initial.through);
  const current = await state(seasonId, false);
  if (current.fingerprint !== initial.fingerprint || current.ready) return;
  const { error } = await admin.from("completed_standings").upsert({
    season_id: seasonId,
    fingerprint: initial.fingerprint,
    payload,
    built_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function refreshSnapshots(seasonId?: number) {
  try {
    if (seasonId !== undefined) return await rebuild(seasonId);
    const { data, error } = await createAdminClient()
      .from("seasons")
      .select("id");
    if (error) throw error;
    for (const season of data) await rebuild(season.id);
  } catch (error) {
    console.error("Standings snapshot refresh failed", error);
  }
}

// Only call with the season from a membership-checked pool entry.
export async function readSnapshot(seasonId: number) {
  try {
    const current = await state(seasonId, true);
    if (current.ready && current.payload) return current.payload;
    if (current.through) after(() => refreshSnapshots(seasonId));
  } catch (error) {
    console.error("Using live standings after snapshot read failed", error);
  }
  return undefined;
}

export async function readPriorStandings(seasonId: number, week: number) {
  if (week < 1) return undefined;
  try {
    const { data, error } = await createAdminClient().rpc(
      "grid_prior_standings",
      { target_season: seasonId, prior_week: week },
    );
    if (error) throw error;
    if (data)
      return data as Pick<
        CompletedSnapshot["results"][number],
        "standings" | "sdContests"
      >;
  } catch (error) {
    console.error(
      "Using live Grid standings after snapshot read failed",
      error,
    );
  }
  return undefined;
}
