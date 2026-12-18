import { nextOddsCheck } from "@/lib/eastern-time";
import { loadSdEligibility } from "@/features/picks/sd-eligibility";
import { scoreFreshness as getScoreFreshness } from "@/lib/scores/freshness";
import Link from "next/link";
import { redirect } from "next/navigation";

import { MatchupPicksProvider } from "@/components/matchup-picks";
import { canShowMatchupPicks } from "@/features/picks/matchup-picks";
import { PageShell } from "@/components/page-shell";
import {
  deriveGameResult,
  MOVEMENT_WINDOW_MS,
  type Game,
} from "@/features/picks/model";
import { PicksExperience } from "@/features/picks/picks-experience";
import { fromSubmittedRows, picksSchema } from "@/features/picks/submission";
import { selectPoolWeek } from "@/lib/pool-weeks";
import { createClient } from "@/lib/supabase/server";

import { saveWeeklyComment, submitWeeklyPicks } from "./actions";

export const dynamic = "force-dynamic";

function gameBadge(gameType: string, kickoffAt: string) {
  const named: Record<string, string> = {
    international: "INT",
    special: "SPE",
    holiday: "HOL",
    tnf: "TNF",
    snf: "SNF",
    mnf: "MNF",
  };
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
  }).format(new Date(kickoffAt));
  if (["Wed", "Fri", "Sat"].includes(weekday)) return "SPE";
  if (named[gameType]) return named[gameType];

  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hourCycle: "h23",
    }).format(new Date(kickoffAt)),
  );
  return hour < 16 ? "1 PM" : "4 PM";
}

function EmptyState() {
  return (
    <main className="pick-shell gunmetal mx-auto grid min-h-screen max-w-2xl place-items-center bg-slate-950 px-4 text-slate-100">
      <section className="game-card w-full max-w-sm rounded-xl border p-5 text-center shadow-xl">
        <h1 className="text-xl font-black">No pool entry yet</h1>
        <p className="mt-2 text-sm text-slate-400">
          Use the invitation sent by the commissioner to join the 2026 pool.
        </p>
        <Link
          href="/account"
          className="control-raised mt-5 grid min-h-11 place-items-center rounded-lg border text-sm font-black"
        >
          OPEN ACCOUNT
        </Link>
      </section>
    </main>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");

  const [{ data: entry }, { data: commissioner }] = await Promise.all([
    supabase
      .from("pool_entries")
      .select("id, entry_code, season_id")
      .eq("user_id", userId)
      .limit(1)
      .maybeSingle(),
    supabase
      .from("pool_memberships")
      .select("pool_id")
      .eq("user_id", userId)
      .eq("role", "commissioner")
      .limit(1)
      .maybeSingle(),
  ]);
  if (!entry) {
    if (commissioner) redirect("/admin/picks");
    return <EmptyState />;
  }

  const { data: availableWeeks } = await supabase
    .from("pool_weeks")
    .select(
      "id, week_number, sd_pick_count, label, lines_freeze_at, lines_frozen_at",
    )
    .eq("season_id", entry.season_id)
    .not("published_at", "is", null)
    .order("week_number");
  const requestedWeek = Number((await searchParams).week);
  const week = selectPoolWeek(availableWeeks ?? [], requestedWeek);
  if (!week) return <EmptyState />;

  const [
    { data: gameRows },
    { data: teams },
    { data: draft },
    { data: comment },
    { data: latestSubmission, error: submissionError },
    sdEligibility,
    { data: history, error: historyError },
  ] = await Promise.all([
    supabase
      .from("games")
      .select(
        "id, away_team, home_team, kickoff_at, line_lock_at, line_lock_override, venue, game_type, status, away_score, home_score, status_detail, live_status_updated_at, pool_lines(away_spread, total, updated_at)",
      )
      .eq("week_id", week.id)
      .order("kickoff_at"),
    supabase.from("teams").select("abbreviation, name, logo_url"),
    supabase
      .from("weekly_drafts")
      .select("payload")
      .eq("entry_id", entry.id)
      .eq("week_id", week.id)
      .maybeSingle(),
    supabase
      .from("weekly_comments")
      .select("body")
      .eq("entry_id", entry.id)
      .eq("week_id", week.id)
      .maybeSingle(),
    supabase
      .from("weekly_submissions")
      .select(
        "id, revision, picks(game_id, kind, team, total_direction, is_best_bet)",
      )
      .eq("entry_id", entry.id)
      .eq("week_id", week.id)
      .order("revision", { ascending: false })
      .limit(1)
      .maybeSingle(),
    loadSdEligibility(supabase, entry.id, week.id),
    supabase
      .from("line_audit_events")
      .select("game_id,created_at,new_away_spread,new_total")
      .eq("week_id", week.id)
      .eq("event_type", "line_changed")
      .order("created_at")
      .order("id"),
  ]);
  if (historyError)
    console.error("Line history unavailable", historyError.code);
  const suddenDeathEliminated = sdEligibility.unavailable;
  if (submissionError) throw submissionError;
  const submittedRows = latestSubmission?.picks ?? [];
  const teamNames = new Map(
    (teams ?? []).map((team) => [team.abbreviation, team.name]),
  );
  const teamLogos = new Map(
    (teams ?? []).map((team) => [team.abbreviation, team.logo_url]),
  );
  // Request-time status is intentionally dynamic for kickoff locking.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const games: Game[] = (gameRows ?? []).flatMap((row) => {
    const line = Array.isArray(row.pool_lines)
      ? row.pool_lines[0]
      : row.pool_lines;
    if (!line) return [];

    const kickoff = new Date(row.kickoff_at);
    const status: Game["status"] =
      row.status === "final"
        ? "final"
        : kickoff.getTime() <= now
          ? "live"
          : "upcoming";

    const mappedGame: Game = {
      id: String(row.id),
      away: {
        abbreviation: row.away_team,
        name: teamNames.get(row.away_team) ?? row.away_team,
        logoUrl: teamLogos.get(row.away_team),
      },
      home: {
        abbreviation: row.home_team,
        name: teamNames.get(row.home_team) ?? row.home_team,
        logoUrl: teamLogos.get(row.home_team),
      },
      awaySpread: Number(line.away_spread),
      total: Number(line.total),
      badge: gameBadge(row.game_type, row.kickoff_at),
      kickoff: new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(kickoff),
      location: row.venue ?? "",
      status,
      lineFrozen:
        status !== "upcoming" ||
        row.line_lock_override === true ||
        Date.parse(row.line_lock_at) <= now ||
        Boolean(week.lines_frozen_at),
      correctionOpen: status === "upcoming" && row.line_lock_override === false,
      asOf: now,
      kickoffAt: Date.parse(row.kickoff_at),
      history: (history ?? [])
        .filter(
          (h) =>
            h.game_id === row.id &&
            h.new_away_spread != null &&
            h.new_total != null,
        )
        .map((h) => ({
          at: Date.parse(h.created_at),
          spread: Number(h.new_away_spread),
          total: Number(h.new_total),
        })),
      lineUpdatedAt:
        commissioner && status === "upcoming" && row.status === "scheduled"
          ? line.updated_at
          : undefined,
      ...(row.away_score !== null && row.home_score !== null
        ? {
            score: {
              away: row.away_score,
              home: row.home_score,
              // ESPN final scores are final immediately.
              detail:
                status === "final"
                  ? "Final"
                  : (row.status_detail ?? status.toUpperCase()),
            },
          }
        : {}),
    };
    if (status === "final") mappedGame.result = deriveGameResult(mappedGame);
    return [mappedGame];
  });
  const nextDeadline = Math.min(
    nextOddsCheck(now),
    ...games.flatMap((game) =>
      (game.history ?? [])
        .map((point) => point.at + MOVEMENT_WINDOW_MS)
        .filter((t) => t > now && t < (game.kickoffAt ?? Infinity)),
    ),
    ...(gameRows ?? [])
      .flatMap((game) => [
        Date.parse(game.kickoff_at),
        Date.parse(game.line_lock_at),
      ])
      .filter((deadline) => deadline > now),
  );
  const parsedDraft = picksSchema.safeParse(draft?.payload);
  const hasLiveGames = games.some((game) => game.status === "live");
  const scoreFreshness = getScoreFreshness(gameRows ?? [], now);
  const submittedPicks = latestSubmission
    ? fromSubmittedRows(submittedRows)
    : undefined;

  return (
    <PageShell
      entryCode={entry.entry_code}
      isCommissioner={Boolean(commissioner)}
      compact
      refreshWhileLive={hasLiveGames}
      deadlineDelayMs={
        Number.isFinite(nextDeadline) ? nextDeadline - now : undefined
      }
    >
      <MatchupPicksProvider
        gameIds={(gameRows ?? [])
          .filter((game) =>
            canShowMatchupPicks(game.status, game.kickoff_at, now),
          )
          .map((game) => game.id)}
      >
        <PicksExperience
          games={games}
          key={`${entry.id}:${week.id}:${sdEligibility.contestId}`}
          sdCount={week.sd_pick_count}
          sdLabel={sdEligibility.label}
          initialPicks={
            parsedDraft.success
              ? {
                  ...parsedDraft.data,
                  secondSuddenDeath:
                    draft?.payload?.sdContestId === sdEligibility.contestId
                      ? parsedDraft.data.secondSuddenDeath
                      : submittedPicks?.secondSuddenDeath,
                  suddenDeath:
                    draft?.payload?.sdContestId === sdEligibility.contestId
                      ? parsedDraft.data.suddenDeath
                      : (submittedPicks?.suddenDeath ?? null),
                }
              : submittedPicks
          }
          initialSubmittedPicks={submittedPicks}
          draftTarget={{
            entryId: entry.id,
            weekId: week.id,
            sdContestId: sdEligibility.contestId,
          }}
          entryCode={entry.entry_code}
          weekNumber={week.week_number}
          submitAction={submitWeeklyPicks}
          commentAction={saveWeeklyComment}
          initialComment={comment?.body ?? ""}
          commentLocked={
            games.length > 0 &&
            games.every((game) => game.status !== "upcoming")
          }
          suddenDeathEliminated={suddenDeathEliminated}
          usedSuddenDeathTeams={sdEligibility.usedTeams}
          weeks={(availableWeeks ?? []).map(({ week_number, label }) => ({
            week_number,
            label,
          }))}
          linesFrozen={
            games.length > 0
              ? games.every((game) => game.lineFrozen && !game.correctionOpen)
              : Boolean(week.lines_frozen_at)
          }
          scoreFreshness={scoreFreshness}
        />
      </MatchupPicksProvider>
    </PageShell>
  );
}
