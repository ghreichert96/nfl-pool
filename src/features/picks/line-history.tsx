"use client";

import { useRef, useState } from "react";
import { formatSpread, type Game, type LinePoint } from "./model";

type Market = "spread" | "total";
export function movement(game: Game, side: "away" | "home" | "over" | "under") {
  const key = side === "away" || side === "home" ? "spread" : "total";
  const points = game.history ?? [];
  const latest = points.at(-1);
  if (
    !latest ||
    latest[key] !== (key === "spread" ? game.awaySpread : game.total)
  )
    return;
  for (let i = points.length - 1; i > 0; i--) {
    if ((game.asOf ?? Infinity) - points[i].at >= 86400000) return;
    const change = points[i][key] - points[i - 1][key];
    if (change) {
      const up = side === "home" ? change < 0 : change > 0;
      return { up, better: side === "over" ? !up : up };
    }
  }
}

export function Move({
  game,
  side,
}: {
  game: Game;
  side: Parameters<typeof movement>[1];
}) {
  const m = movement(game, side);
  if (!m) return null;
  const label = `${m.up ? "Higher" : "Lower"} · ${m.better ? "better" : "worse"} for ${side}`;
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className={`ml-0.5 text-[9px] ${m.better ? "text-emerald-400" : "text-red-400"}`}
    >
      {m.up ? "▲" : "▼"}
    </span>
  );
}

const zone = "America/New_York";
const day = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  month: "numeric",
  day: "numeric",
});
const stamp = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

function Chart({
  game,
  market,
  points,
}: {
  game: Game;
  market: Market;
  points: LinePoint[];
}) {
  const changes = points.filter(
    (p, i) => !i || p[market] !== points[i - 1][market],
  );
  const [active, setActive] = useState<number>();
  const values = changes.map((p) => p[market]);
  const low = Math.min(...values),
    high = Math.max(...values);
  const start = points[0].at;
  const end = Math.max(
    start + 1,
    points.at(-1)!.at,
    Math.min(game.asOf ?? start, game.kickoffAt ?? start),
  );
  const x = (at: number) => 8 + (264 * (at - start)) / (end - start);
  const y = (v: number) =>
    high === low ? 30 : 51 - (42 * (v - low)) / (high - low);
  const current = changes.at(-1)!;
  const selected = changes[active ?? -1] ?? current;
  const spread = market === "spread";
  const format = (v: number) => (spread ? formatSpread(v) : String(v));
  const label = spread ? game.away.abbreviation + " spread" : "Total";
  const dates = new Map<string, number>();
  // Position each date in the middle of its visible portion of the chart.
  const step = Math.max(3600000, (end - start) / 300);
  for (let t = start; t <= end; t += step) {
    const date = day.format(t);
    dates.set(date, t);
  }
  dates.set(day.format(end), end);
  const ticks = Array.from(dates).map(([date, right], i, entries) => ({
    date,
    center: x(((entries[i - 1]?.[1] ?? start) + right) / 2),
  }));
  return (
    <section className="mt-4 text-xs tabular-nums">
      <div className="flex justify-between">
        <strong>{label}</strong>
        <span>
          {format(values[0])} → <b>{format(current[market])}</b>
        </span>
      </div>
      <svg
        viewBox="0 0 280 60"
        className="mt-1 w-full rounded bg-slate-950/50"
        aria-label={label + " movement"}
      >
        <path
          d={
            "M8 " +
            y(values[0]) +
            changes
              .slice(1)
              .map((p) => " H" + x(p.at) + " V" + y(p[market]))
              .join("") +
            " H272"
          }
          fill="none"
          stroke="currentColor"
          className="text-sky-400"
          strokeWidth="2"
        />
        {changes.map((p, i) => (
          <g
            key={i}
            onPointerEnter={() => setActive(i)}
            onClick={() => setActive(i)}
            className="cursor-pointer"
          >
            <circle cx={x(p.at)} cy={y(p[market])} r="9" fill="transparent" />
            <circle
              cx={x(p.at)}
              cy={y(p[market])}
              r={p === selected ? 4 : 2.5}
              fill="currentColor"
            />
          </g>
        ))}
      </svg>
      <div className="relative h-4 text-[9px] text-slate-400">
        {ticks.map(
          ({ date, center }, i) =>
            i % Math.ceil(ticks.length / 8) === 0 && (
              <span
                key={date}
                className="absolute -translate-x-1/2"
                style={{ left: Math.max(5, Math.min(95, center / 2.8)) + "%" }}
              >
                {date}
              </span>
            ),
        )}
      </div>
      <div className="mt-1 flex items-center justify-between gap-1">
        <select
          aria-label={label + " update"}
          className="min-w-0 rounded bg-slate-800 p-1 text-[10px]! text-white"
          value={changes.indexOf(selected)}
          onChange={(e) => setActive(Number(e.target.value))}
        >
          {changes.map((p, i) => (
            <option key={i} value={i}>
              {stamp.format(p.at)} ET
            </option>
          ))}
        </select>
        <strong className="shrink-0 text-[11px]">
          {spread ? game.away.abbreviation + " " : ""}
          {format(selected[market])}
          {spread
            ? " / " + game.home.abbreviation + " " + format(-selected.spread)
            : ""}
        </strong>
      </div>
    </section>
  );
}

export function LineHistory({ game }: { game: Game }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  if (!game.history?.length) return null;
  const matchup = game.away.abbreviation + " at " + game.home.abbreviation;
  return (
    <>
      <button
        type="button"
        aria-label={"Line history for " + matchup}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
        className="relative z-10 grid size-5 place-items-center text-slate-300 hover:text-white"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M2 2v16h16M4 13l5-6 4 3 5-7" />
        </svg>
      </button>
      <dialog
        aria-label={"Line history for " + matchup}
        ref={dialog}
        onClose={() => setOpen(false)}
        className="game-card fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-sm rounded-xl border p-4 text-left text-slate-100 shadow-2xl backdrop:bg-black/65"
      >
        <div className="flex items-center justify-between text-sm">
          <strong>{matchup} · Line history</strong>
          <button
            type="button"
            className="size-7 text-xl"
            aria-label="Close history"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        {open && (
          <>
            <Chart game={game} points={game.history} market="spread" />
            <Chart game={game} points={game.history} market="total" />
          </>
        )}
      </dialog>
    </>
  );
}
