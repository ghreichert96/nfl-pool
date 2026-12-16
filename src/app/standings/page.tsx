import { readSnapshot } from "@/features/competition/snapshot-store";
import {
  sdBeforeWeek,
  type SdResult,
} from "@/features/competition/sd-contests";
import { EntryPerformanceProvider } from "@/components/entry-performance";
import {
  performanceHistory,
  ranksByPayout,
  sideOrder,
} from "@/features/competition/performance";
import { resultVisualClass } from "@/features/competition/result-style";
import { TableTeam } from "@/components/table-team";
import { StrikeMark, underdogRankColor } from "@/components/standing-marks";

import { CompactPageHeader } from "@/components/compact-page-header";
import { PageShell } from "@/components/page-shell";
import { WeekSelector } from "@/components/week-selector";
import { StandingsTabs, StandingsTitle } from "@/components/standings-tabs";
import { StickyTableHeader } from "@/components/sticky-table-header";
import { loadCompetition } from "@/features/competition/data";
import {
  gamesBack,
  winningPercentage,
  suddenDeathEliminationsByWeek,
  pickOutcome,
  ranksByGamesBack,
  recordForPicks,
  type ScoringGame,
} from "@/features/competition/scoring";
import { getPoolContext } from "@/lib/pool-context";
import { selectPoolWeek } from "@/lib/pool-weeks";
import {
  StandingsRecordTable,
  type StandingsRecordRow,
} from "@/components/standings-record-table";

export const dynamic = "force-dynamic";

export default async function StandingsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; week?: string }>;
}) {
  const { supabase, entry, isCommissioner } = await getPoolContext();
  const params = await searchParams;
  const view = params.view === "sd" ? "sd1" : (params.view ?? "overall");
  const snapshotPromise = entry ? readSnapshot(entry.season_id) : undefined;
  const { data: availableWeeks } = entry
    ? await supabase
        .from("pool_weeks")
        .select("id, week_number, label, lines_freeze_at")
        .eq("season_id", entry.season_id)
        .not("published_at", "is", null)
        .order("week_number")
    : { data: [] };
  const snapshot = await snapshotPromise;
  const isSidePool = view === "sd1" || view === "sd2" || view === "ud";
  const requestedWeek = isSidePool ? NaN : Number(params.week);
  const selectedWeek = selectPoolWeek(availableWeeks ?? [], requestedWeek);
  const data =
    entry && selectedWeek
      ? await loadCompetition(
          supabase,
          entry.season_id,
          isSidePool ? undefined : selectedWeek.week_number,
          {
            snapshot,
            includeComments: false,
            includePayouts: true,
            includeTeams: view === "sd1" || view === "sd2" || view === "ud",
          },
        )
      : null;
  const entryMap = new Map(data?.entries.map((item) => [item.id, item]));
  const gameMap = new Map(data?.games.map((game) => [game.id, game]));
  const logoMap = new Map(
    data?.teams.map((team) => [team.abbreviation, team.logo_url]),
  );
  const ranks = ranksByGamesBack(data?.standings ?? []);

  const history =
    data && !isSidePool
      ? performanceHistory(
          data.entries.map((e) => e.id),
          data.games,
          data.picks,
          undefined,
          {
            payoutRows: data.payoutRows,
            sidePots: data.sidePots,
            sdContests: data.sdContests,
          },
          snapshot?.history,
        )
      : new Map();
  const payoutRanks = ranksByPayout(
    new Map(
      [...(data?.financials ?? new Map())].map(([id, amounts]) => [
        id,
        amounts.net,
      ]),
    ),
  );
  const sd1Ranks = data
    ? sideOrder(
        data.sdContests.find((contest) => contest.number === 1)?.standings ??
          data.standings,
        data.entries,
        "sd",
      ).ranks
    : new Map<number, number>();
  const sd2Ranks = data
    ? sideOrder(
        data.sdContests.find((contest) => contest.number === 2)?.standings ??
          data.standings,
        data.entries,
        "sd",
      ).ranks
    : new Map<number, number>();
  const udRanks = data
    ? sideOrder(data.standings, data.entries, "ud").ranks
    : new Map<number, number>();
  const selectedContest = data?.sdContests.find(
    (c) => c.number === (view === "sd2" ? 2 : 1),
  );
  const detailEntries = (isSidePool ? [] : (data?.standings ?? [])).map(
    ({ entryId: id }) => {
      const amounts = data!.financials.get(id)!;
      return {
        id,
        name: entryMap.get(id)?.entry_code ?? "",
        rank: ranks.get(id),
        history: history.get(id) ?? [],
        payouts: [
          {
            label: "Main",
            rank: ranks.get(id) ?? data!.entries.length,
            amount: amounts.main,
          },
          {
            label: "SD1",
            rank: sd1Ranks.get(id) ?? data!.entries.length,
            amount: amounts.sd,
          },
          {
            label: "SD2",
            rank: sd2Ranks.get(id) ?? data!.entries.length,
            amount: amounts.sd2,
          },
          {
            label: "UD",
            rank: udRanks.get(id) ?? data!.entries.length,
            amount: amounts.ud,
          },
          {
            label: "Total",
            rank: payoutRanks.get(id) ?? data!.entries.length,
            amount: amounts.net,
          },
        ],
      };
    },
  );
  const sd2Contest = data?.sdContests.find((c) => c.number === 2);
  const recordRows: StandingsRecordRow[] = data
    ? data.standings.map((standing) => {
        const picks = data.picks.filter(
          (pick) => pick.entryId === standing.entryId,
        );
        const sd2Row = sd2Contest?.standings.find(
          (row) => row.entryId === standing.entryId,
        );
        return {
          entryId: standing.entryId,
          name:
            data.entries.find((entry) => entry.id === standing.entryId)
              ?.entry_code ?? "",
          mainRank: ranks.get(standing.entryId) ?? data.entries.length,
          wins: standing.wins,
          losses: standing.losses,
          ties: standing.ties,
          winPercentage: winningPercentage(standing),
          gamesBack: gamesBack(standing, data.standings).toFixed(1),
          underdogPoints: standing.underdogPoints.toFixed(1),
          underdogRank: udRanks.get(standing.entryId) ?? 99,
          sd1Strikes: standing.suddenDeathStrikes,
          sd2Strikes: sd2Row?.suddenDeathStrikes ?? null,
          sd2StrikeLimit: sd2Contest?.strike_limit ?? 2,
          sd2Started: Boolean(sd2Contest?.started),
          bestBetRecord: displayRecord(
            recordForPicks(
              data.games,
              picks.filter((pick) => pick.isBestBet),
              ["ats"],
            ),
          ),
          atsRecord: displayRecord(
            recordForPicks(data.games, picks, ["ats"], true),
          ),
          totalRecord: displayRecord(
            recordForPicks(data.games, picks, ["total"]),
          ),
          mainPayout: data.financials.get(standing.entryId)?.main ?? 0,
          totalPayout: data.financials.get(standing.entryId)?.net ?? 0,
        };
      })
    : [];

  return (
    <PageShell
      entryCode={entry?.entry_code}
      isCommissioner={isCommissioner}
      compact
      refreshWhileLive={Boolean(
        data?.games.some((game) => game.status === "live"),
      )}
    >
      <div className="pb-3 sm:pb-5">
        <CompactPageHeader
          sticky
          title={<StandingsTitle />}
          className="mb-3"
          action={
            selectedWeek ? (
              <div className="flex items-center gap-1.5">
                <StandingsTabs
                  view={view}
                  weekNumber={selectedWeek.week_number}
                />
                {!isSidePool && (
                  <WeekSelector
                    weeks={availableWeeks ?? []}
                    selected={selectedWeek.week_number}
                    preserve={{ view }}
                  />
                )}
              </div>
            ) : undefined
          }
        />
        {view === "overall" || view === "main" ? (
          <EntryPerformanceProvider entries={detailEntries}>
            <StandingsRecordTable
              rows={recordRows}
              entryId={entry?.id}
              overall={view === "overall"}
            />
          </EntryPerformanceProvider>
        ) : (
          <SidePoolTable
            kind={view === "ud" ? "underdog" : "sudden_death"}
            contest={view === "ud" ? undefined : selectedContest}
            data={data}
            entryId={entry?.id}
            gameMap={gameMap}
            logoMap={logoMap}
          />
        )}
      </div>
    </PageShell>
  );
}

function displayRecord(record: { wins: number; losses: number; ties: number }) {
  return `${record.wins}-${record.losses}-${record.ties}`;
}

function formatMoney(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}$${Math.abs(value).toFixed(value % 1 ? 2 : 0)}`;
}

type CompetitionData = Awaited<ReturnType<typeof loadCompetition>>;
function SidePoolTable({
  kind,
  contest,
  data: sourceData,
  entryId,
  gameMap,
  logoMap,
}: {
  kind: "sudden_death" | "underdog";
  contest?: SdResult;
  data: CompetitionData | null;
  entryId?: number;
  gameMap: Map<number, ScoringGame>;
  logoMap: Map<string, string | null>;
}) {
  if (!sourceData) return null;
  const data = contest
    ? {
        ...sourceData,
        entries: sourceData.entries.filter((e) =>
          contest.participantIds.includes(e.id),
        ),
        weeks: sourceData.weeks.filter(
          (w) =>
            w.week_number >= contest.start_week &&
            w.week_number <= (contest.completedWeek ?? contest.end_week),
        ),
        standings: contest.standings,
        picks: sourceData.picks.filter((p) => p.sdContestId === contest.id),
      }
    : sourceData;
  const sd = kind === "sudden_death";
  const eliminatedByWeek = contest
    ? new Map(
        data.weeks.map((w) => {
          const prior = sdBeforeWeek(
            contest,
            sourceData.games,
            sourceData.picks,
            w.week_number,
          );
          return [
            w.id,
            new Set(
              prior.standings
                .filter((s) => s.eliminated || prior.completedWeek !== null)
                .map((s) => s.entryId),
            ),
          ];
        }),
      )
    : sd
      ? suddenDeathEliminationsByWeek(
          data.entries.map((e) => e.id),
          data.games,
          data.picks,
        )
      : new Map<number, Set<number>>();
  const { ordered, ranks } = sideOrder(
    data.standings,
    data.entries,
    sd ? "sd" : "ud",
  );
  return (
    <section className="game-card overflow-clip rounded-xl border">
      <StickyTableHeader
        columnWidths={[34, 50, ...data.weeks.map(() => (sd ? 40 : 44)), 54, 72]}
      >
        <table className="pool-table standings-table side-standings-table w-full border-separate border-spacing-0">
          <thead>
            <tr>
              <th scope="col" className="rank-cell sticky left-0 z-30">
                RK
              </th>
              <th scope="col" className="entry-cell sticky left-[34px] z-20">
                TM
              </th>
              {data.weeks.map((w) => (
                <th scope="col" key={w.id} className="text-center">
                  W{w.week_number}
                </th>
              ))}
              <th scope="col">{sd ? "Strikes" : "Points"}</th>
              <th scope="col" className="payout-cell sticky right-0 z-20">
                Payout
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((poolEntry) => {
              const standing = data.standings.find(
                (s) => s.entryId === poolEntry.id,
              )!;
              return (
                <tr
                  key={poolEntry.id}
                  className={
                    poolEntry.id === entryId ? "standings-own-entry" : undefined
                  }
                >
                  <td className="rank-cell sticky left-0 z-20">
                    {ranks.get(poolEntry.id)}
                  </td>
                  <th
                    scope="row"
                    className="entry-cell sticky left-[34px] z-10"
                  >
                    {poolEntry.entry_code}
                  </th>
                  {data.weeks.map((week) => {
                    const ineligible =
                      eliminatedByWeek.get(week.id)?.has(poolEntry.id) ?? false;
                    const selections = data.picks.filter(
                      (p) =>
                        p.entryId === poolEntry.id &&
                        p.kind === kind &&
                        gameMap.get(p.gameId)?.weekId === week.id,
                    );
                    if (sd && week.sd_pick_count === 2)
                      return (
                        <td key={week.id} className="text-center">
                          {ineligible
                            ? "—"
                            : Array.from({ length: 2 }, (_, index) => {
                                const selection = selections[index];
                                const matchup =
                                  selection && gameMap.get(selection.gameId);
                                const outcome = matchup
                                  ? pickOutcome(matchup, selection)
                                  : "pending";
                                return (
                                  <div
                                    key={index}
                                    className={
                                      matchup?.status === "final"
                                        ? resultVisualClass("final", outcome)
                                        : ""
                                    }
                                    aria-label={
                                      selection
                                        ? selection.team + ": " + outcome
                                        : "No revealed pick"
                                    }
                                  >
                                    {selection?.team ?? "—"}
                                  </div>
                                );
                              })}
                        </td>
                      );
                    const pick = selections[0];
                    const game = pick ? gameMap.get(pick.gameId) : undefined;
                    const outcome =
                      pick && game ? pickOutcome(game, pick) : "pending";
                    const points =
                      !sd && outcome === "win" && pick && game
                        ? Math.abs(game.awaySpread)
                        : 0;
                    return (
                      <td
                        key={week.id}
                        className={`text-center ${!ineligible && game?.status === "final" ? resultVisualClass("final", outcome) : ""}`}
                        aria-label={
                          ineligible
                            ? `Eliminated before Week ${week.week_number}`
                            : `${pick?.team ?? "No pick"}: ${outcome}${points ? `, +${points} points` : ""}`
                        }
                      >
                        <span className="flex min-h-6 flex-col items-center justify-center leading-tight font-black">
                          {!ineligible && pick?.team ? (
                            <TableTeam
                              team={pick.team}
                              src={logoMap.get(pick.team)}
                              size={24}
                            />
                          ) : (
                            "—"
                          )}
                          {points > 0 && (
                            <small className="text-[10px]">+{points}</small>
                          )}
                        </span>
                      </td>
                    );
                  })}
                  <td className="font-black">
                    {sd ? (
                      <StrikeMark
                        strikes={standing.suddenDeathStrikes}
                        limit={contest?.strike_limit}
                      />
                    ) : (
                      <span
                        className={underdogRankColor(
                          ranks.get(poolEntry.id) ?? 99,
                        )}
                      >
                        {standing.underdogPoints.toFixed(1)}
                      </span>
                    )}
                  </td>
                  <td className="payout-cell sticky right-0 z-10 font-black">
                    {formatMoney(
                      data.financials.get(poolEntry.id)?.[
                        sd ? (contest?.number === 2 ? "sd2" : "sd") : "ud"
                      ] ?? 0,
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </StickyTableHeader>
      <p className="border-t border-slate-700 px-3 py-2 text-xs text-slate-300">
        {contest?.completedWeek ? "Final" : "Current projected"}{" "}
        {sd ? `SD${contest?.number ?? 1}` : "Underdog"} payouts.
      </p>
    </section>
  );
}
