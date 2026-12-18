"use client";

import { easternLocalToIso } from "@/lib/eastern-time";
import { useRef, useState } from "react";
import {
  formatSpread,
  MOVEMENT_WINDOW_MS,
  type Game,
  type LinePoint,
} from "./model";

type Market = "spread" | "total";
export function movement(game: Game, side: "away" | "home" | "over" | "under") {
  const key = side === "away" || side === "home" ? "spread" : "total";
  const cutoff = Math.min(game.asOf ?? Infinity, game.kickoffAt ?? Infinity);
  const points = (game.history ?? []).filter((p) => p.at <= cutoff);
  const latest = points.at(-1);
  if (
    !latest ||
    latest[key] !== (key === "spread" ? game.awaySpread : game.total)
  )
    return;
  for (let i = points.length - 1; i > 0; i--) {
    if (cutoff - points[i].at >= MOVEMENT_WINDOW_MS) return;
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

const weekday = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  weekday: "short",
});
const calendar = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

// Give each Eastern calendar day one column, even across DST transitions.
function dayNumber(at: number) {
  const [month, date, year] = calendar.format(at).split("/").map(Number);
  return Date.UTC(year, month - 1, date) / 86400000;
}

function HistoryCharts({ game, points }: { game: Game; points: LinePoint[] }) {
  const start = dayNumber(points[0].at);
  const end = Math.max(
    points.at(-1)!.at,
    Math.min(game.asOf ?? points[0].at, game.kickoffAt ?? Infinity),
  );
  const count = dayNumber(end) - start + 1;
  const x = (at: number) => {
    const dayIndex = dayNumber(at);
    const midnight = (n: number) =>
      Date.parse(
        easternLocalToIso(
          new Date(n * 86400000).toISOString().slice(0, 10) + "T00:00",
        ),
      );
    const left = midnight(dayIndex);
    return (
      8 +
      (264 *
        (dayIndex - start + (at - left) / (midnight(dayIndex + 1) - left))) /
        count
    );
  };
  const [detail, setDetail] = useState("");
  const ticks = Array.from(
    { length: count },
    (_, i) => (start + i) * 86400000 + 43200000,
  );
  return (
    <>
      {(["away", "home", "total"] as const).map((side) => {
        const market: Market = side === "total" ? "total" : "spread";
        const label =
          side === "total" ? "Total" : game[side].abbreviation + " spread";
        const format = market === "total" ? String : formatSpread;
        const values = points
          .filter((p, i) => !i || p[market] !== points[i - 1][market])
          .map((p) => ({
            at: p.at,
            value: p[market] * (side === "home" ? -1 : 1),
          }));
        const last = values.at(-1)!;
        const delta = last.value - values[0].value;
        const low = Math.min(...values.map((p) => p.value)),
          high = Math.max(...values.map((p) => p.value));
        const y = (v: number) =>
          high === low ? 30 : 51 - (42 * (v - low)) / (high - low);
        return (
          <section key={side} className="mt-3 text-xs tabular-nums">
            <div className="flex justify-between">
              <strong>{label}</strong>
              <span>
                {format(values[0].value)} → <b>{format(last.value)}</b>
                {delta !== 0 && (
                  <span
                    aria-label={delta > 0 ? "Increased" : "Decreased"}
                    className={
                      side === "total"
                        ? "text-slate-400"
                        : delta > 0
                          ? "text-emerald-400"
                          : "text-red-400"
                    }
                  >
                    {" "}
                    {delta > 0 ? "▲" : "▼"}
                  </span>
                )}
              </span>
            </div>
            <svg
              viewBox="0 0 280 60"
              className="mt-1 w-full rounded bg-slate-950/50"
              aria-label={label + " movement"}
            >
              {ticks.slice(1).map((t, i) => (
                <path
                  key={t}
                  d={"M" + (8 + (264 * (i + 1)) / count) + " 0v60"}
                  stroke="currentColor"
                  opacity=".1"
                />
              ))}
              <path
                d={
                  "M" +
                  x(values[0].at) +
                  " " +
                  y(values[0].value) +
                  values
                    .slice(1)
                    .map((p) => " H" + x(p.at) + " V" + y(p.value))
                    .join("") +
                  " H" +
                  x(end)
                }
                stroke="currentColor"
                className="text-sky-400"
                fill="none"
                strokeWidth="2"
              />
              {values.map((p, i) => {
                const text =
                  label +
                  " " +
                  format(p.value) +
                  " · " +
                  stamp.format(p.at) +
                  " ET";
                const show = () => setDetail(text);
                return (
                  <g
                    key={i}
                    role="button"
                    tabIndex={0}
                    aria-label={text}
                    onFocus={show}
                    onPointerEnter={show}
                    onClick={show}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        show();
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={x(p.at)}
                      cy={y(p.value)}
                      r="10"
                      fill="transparent"
                    />
                    <circle
                      cx={x(p.at)}
                      cy={y(p.value)}
                      r={p === last ? 4.5 : 2.5}
                      fill={p === last ? "#facc15" : "#94a3b8"}
                    />
                  </g>
                );
              })}
            </svg>
          </section>
        );
      })}
      <div className="mt-1 flex justify-around px-[2.86%] text-center text-[9px] text-slate-400">
        {ticks.map((t, i) => (
          <span key={t} className="min-w-0 flex-1">
            {i % Math.ceil(count / 8) === 0 && (
              <>
                <b className="block text-slate-200">{weekday.format(t)}</b>
                {day.format(t)}
              </>
            )}
          </span>
        ))}
      </div>
      <div
        aria-live="polite"
        className="mt-2 min-h-4 text-center text-[10px] text-slate-300"
      >
        {detail || "Tap a point for its value and time."}
      </div>
    </>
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
        className="relative z-10 grid size-6 shrink-0 place-items-center text-slate-300 hover:text-white"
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
        {open && <HistoryCharts game={game} points={game.history} />}
      </dialog>
    </>
  );
}
