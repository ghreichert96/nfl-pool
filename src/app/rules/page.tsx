import { CompactPageHeader } from "@/components/compact-page-header";
import { PageShell } from "@/components/page-shell";
import { getPoolContext } from "@/lib/pool-context";

export default async function RulesPage() {
  const { supabase, entry, isCommissioner } = await getPoolContext();
  const [{ data: payoutRows }, { data: season }, { data: contests }] =
    await Promise.all([
      entry
        ? supabase
            .from("payout_schedules")
            .select("rank,amount")
            .order("rank")
            .eq("season_id", entry.season_id)
        : Promise.resolve({ data: [] }),
      entry
        ? supabase
            .from("seasons")
            .select("sd_pot,ud_pot")
            .eq("id", entry.season_id)
            .single()
        : Promise.resolve({ data: null }),
      entry
        ? supabase
            .from("sd_contests")
            .select("number,start_week,strike_limit,pot")
            .eq("season_id", entry.season_id)
            .order("number")
        : Promise.resolve({ data: [] }),
    ]);
  const sd2 = contests?.find((c) => c.number === 2);
  const sd = Number(season?.sd_pot ?? 225);
  const ud = Number(season?.ud_pot ?? 225);
  const amounts = (payoutRows ?? []).map((row) => Number(row.amount));
  const high = amounts.length ? Math.max(...amounts) : 350;
  const low = amounts.length ? Math.min(...amounts) : -350;
  const pools = [
    [
      "SD1",
      "$" + sd,
      "Complete · Week 7",
      "One outright winner per week. SD1 results are final. All teams became available again for SD2.",
    ],
    [
      "SD2",
      "$" + (sd2?.pot ?? 225),
      "2 unused teams per week · Weeks 15–18",
      <>
        Weeks {sd2?.start_week ?? 8}–14 required one pick. Now pick two distinct
        teams, together or separately. You can take both opponents. Hold SD to
        flip teams, then tap to select. Both count as used.
        <br />
        <br />
        Each loss or missing pick adds one strike. Ties add none.{" "}
        {sd2?.strike_limit ?? 2} strikes eliminate you. If everyone left would
        be eliminated, nobody takes a strike that week. The last survivor after
        a completed week wins. Survivors after Week 18 split the pot.
      </>,
    ],
    [
      "UD",
      "$" + ud,
      "1 underdog per week",
      "An outright win earns the locked spread in points. A tie, loss or missing pick earns zero.",
    ],
    [
      "Playoffs",
      "$20 / entry",
      "100 points · Top 3 paid",
      "First, second and third place share the playoff pot.",
    ],
  ] as const;
  return (
    <PageShell
      entryCode={entry?.entry_code}
      isCommissioner={isCommissioner}
      compact
    >
      <CompactPageHeader sticky title="Rules" className="mb-3" />
      <div className="mx-auto max-w-2xl space-y-3 pb-5 text-xs leading-5 tabular-nums">
        <section className="game-card rounded-xl border p-3">
          <h2 className="flex items-baseline justify-between text-base font-black">
            Main pool{" "}
            <span className="text-xs text-amber-300">
              9 picks · 10 points weekly
            </span>
          </h2>
          <table className="mt-2 w-full text-right">
            <thead className="text-slate-400">
              <tr>
                <th className="text-left">Weekly card</th>
                <th>Picks</th>
                <th>Value</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["ATS", 5, 1],
                ["ATS · Best Bet", 1, 2],
                ["Over / Under", 3, 1],
              ].map(([label, n, v]) => (
                <tr className="border-t border-slate-700" key={label}>
                  <th className="py-1 text-left">{label}</th>
                  <td>{n}</td>
                  <td>×{v}</td>
                  <td className="font-bold">{Number(n) * Number(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-slate-400">
            Missing picks count as losses. Pushes count as ties.
          </p>
          <h3 className="mt-3 font-bold">Regular-season payout</h3>
          <div className="flex items-center gap-2 font-black">
            <span className="text-emerald-400">{formatMoney(high)}</span>
            <span className="h-px flex-1 bg-gradient-to-r from-emerald-400 to-slate-600" />
            $0
            <span className="h-px flex-1 bg-gradient-to-r from-slate-600 to-red-400" />
            <span className="text-red-400">{formatMoney(low)}</span>
          </div>
          <details>
            <summary className="cursor-pointer py-1 text-slate-300">
              Payouts by rank
            </summary>
            Tied entries average the payouts for the ranks they occupy.
            <div className="mt-1 grid grid-cols-2 gap-x-5">
              {payoutRows?.map((row) => (
                <div
                  key={row.rank}
                  className="flex justify-between border-t border-slate-800 py-1"
                >
                  <span>#{row.rank}</span>
                  <strong>{formatMoney(Number(row.amount))}</strong>
                </div>
              ))}
            </div>
          </details>
        </section>
        <section className="game-card rounded-xl border p-3">
          <h2 className="text-base font-black">Side pools</h2>
          {pools.map(([label, pot, summary, detail]) => (
            <details key={label} className="border-b border-slate-700 py-2">
              <summary className="cursor-pointer">
                <b>{label}</b>
                <strong className="float-right text-amber-300">{pot}</strong>
                <span className="block text-slate-300">{summary}</span>
              </summary>
              <p className="pt-2">{detail}</p>
            </details>
          ))}
          <p className="mt-2 text-slate-400">
            SD and UD winners split each pot. Non-winners split the cost. If
            everyone ties, nobody pays. Settle after the season via Venmo or
            Zelle.
          </p>
        </section>
        <section className="game-card rounded-xl border p-3">
          <h2 className="mb-2 text-base font-black">Weekly schedule · ET</h2>
          <dl>
            {[
              ["Sunday noon", "Next week opens"],
              ["Midnight & noon", "Open lines refresh daily"],
              ["1 hour before kickoff", "Lines lock"],
              ["Kickoff", "Picks lock and become public"],
            ].map(([time, event]) => (
              <div
                key={time}
                className="grid grid-cols-[44%_1fr] border-t border-slate-700 py-1"
              >
                <dt className="font-bold">{time}</dt>
                <dd>{event}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2">
            All picks use the locked line. A 1 PM game locks at noon before the
            refresh. Only the commissioner can correct a locked line before
            kickoff, with a logged reason.
          </p>
        </section>
      </div>
    </PageShell>
  );
}

function formatMoney(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}$${Math.abs(value).toFixed(value % 1 ? 2 : 0)}`;
}
