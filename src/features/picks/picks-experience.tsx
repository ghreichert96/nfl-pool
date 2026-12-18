"use client";
import { MatchupPicksTrigger } from "@/components/matchup-picks";
import { UpdateStatus } from "@/components/update-status";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { TeamLogo } from "@/components/team-logo";
import { resultVisualClass } from "@/features/competition/result-style";
import { WeekSelector } from "@/components/week-selector";
import { CompactPageHeader } from "@/components/compact-page-header";
import {
  FINAL_GAMES_MINIMIZED_KEY,
  PREVIEW_MINIMIZED_KEY,
} from "@/components/profile-preferences";
import { createClient } from "../../lib/supabase/client";
import { LineHistory, Move } from "./line-history";
import { PregameLineEditor, PregameLineLock } from "./pregame-line-controls";
import { preserveLockedPicks, toSubmissionPicks } from "./submission";

import { MOCK_GAMES } from "./mock-games";
import {
  sdSelections,
  sdFields,
  EMPTY_PICKS,
  favoriteFor,
  formatSpread,
  pickKey,
  spreadFor,
  toggleTeamPick,
  toggleTotalPick,
  underdogFor,
  type Game,
  type Picks,
  type TeamPick,
  type TotalPick,
} from "./model";

const SdCountContext = createContext(1);
const SdLabelContext = createContext("SD1");
const draftStorageKey = "hppp:2026:week-1:draft";
const selectedClass = "control-pressed";
const idleClass = "control-raised text-slate-100";

function serializePicks(picks: Picks) {
  return JSON.stringify({
    ats: [...picks.ats].sort(
      (a, b) =>
        a.gameId.localeCompare(b.gameId) || a.team.localeCompare(b.team),
    ),
    totals: [...picks.totals].sort(
      (a, b) =>
        a.gameId.localeCompare(b.gameId) ||
        a.direction.localeCompare(b.direction),
    ),
    bestBet: picks.bestBet,
    ...sdFields(
      sdSelections(picks).sort(
        (a, b) =>
          a.gameId.localeCompare(b.gameId) || a.team.localeCompare(b.team),
      ),
    ),
    underdog: picks.underdog,
  });
}

function picksAreComplete(
  picks: Picks | null,
  suddenDeathEliminated = false,
  sdCount = 1,
) {
  return Boolean(
    picks &&
    picks.ats.length === 6 &&
    picks.totals.length === 3 &&
    picks.bestBet &&
    (suddenDeathEliminated || sdSelections(picks).length === sdCount) &&
    picks.underdog,
  );
}

function isTeamSelected(pick: TeamPick | null, gameId: string, team: string) {
  return pick?.gameId === gameId && pick.team === team;
}

function resultClass(result?: "win" | "loss" | "tie") {
  return resultVisualClass("final", result ?? "pending");
}

function badgeColorClass(badge: string) {
  const normalized = badge.toUpperCase();
  if (normalized === "TNF") return "bg-teal-400 text-slate-950";
  if (normalized === "INT") return "bg-cyan-400 text-slate-950";
  if (normalized === "SPE" || normalized === "HOL")
    return "bg-amber-300 text-slate-950";
  if (normalized === "1 PM") return "bg-blue-400 text-slate-950";
  if (normalized === "4 PM") return "bg-orange-400 text-slate-950";
  if (normalized === "SNF") return "bg-violet-400 text-slate-950";
  if (normalized === "MNF") return "bg-fuchsia-400 text-slate-950";
  return "bg-amber-800 text-amber-50";
}

function liveResultClass(result?: "win" | "loss" | "tie") {
  return resultVisualClass("live", result ?? "pending");
}

function lockedControlClass(
  status: Game["status"],
  selected: boolean,
  result?: "win" | "loss" | "tie",
) {
  if (!selected) return "border-slate-700 bg-slate-900/70 text-slate-600";
  return status === "final" ? resultClass(result) : liveResultClass(result);
}

function ResultMark({ result }: { result?: "win" | "loss" | "tie" }) {
  if (!result) return null;
  return (
    <span
      aria-label={`${result} result`}
      title={result}
      className={`pointer-events-none font-black leading-none drop-shadow-[0_1px_1px_rgb(0_0_0/0.9)] ${result === "win" ? "text-emerald-300" : result === "loss" ? "text-red-300" : "text-amber-300"}`}
    >
      {result === "win" ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12.5 4.2 4.2L19 7" />
        </svg>
      ) : result === "loss" ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.25"
          strokeLinecap="round"
        >
          <path d="m7 7 10 10M17 7 7 17" />
        </svg>
      ) : (
        <span aria-hidden="true" className="block text-[9px] leading-none">
          P
        </span>
      )}
    </span>
  );
}

function HeaderStatusIcon({
  kind,
  active,
  partial = false,
}: {
  kind: "lines" | "picks";
  active: boolean;
  partial?: boolean;
}) {
  if (kind === "lines")
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M3 6h10v7H3z" />
        <path
          d={active ? "M5 6V4.5a3 3 0 0 1 6 0V6" : "M5 6V4.5a3 3 0 0 1 5.7-1.3"}
        />
      </svg>
    );
  if (partial)
    return (
      <span aria-hidden="true" className="text-sm leading-none">
        —
      </span>
    );
  return active ? (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-3"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12.5 4.2 4.2L19 7" />
    </svg>
  ) : (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
    >
      <path d="m7 7 10 10M17 7 7 17" />
    </svg>
  );
}

function standingForTeam(
  game: Game | undefined,
  team: string,
  kind: "ats" | "side",
) {
  if (!game) return undefined;
  if (game.status === "final") return teamResult(game, team, kind);
  if (game.status !== "live" || !game.score) return undefined;

  const away =
    kind === "ats" ? game.score.away + game.awaySpread : game.score.away;
  const home = game.score.home;
  const teamValue = team === game.away.abbreviation ? away : home;
  const opponentValue = team === game.away.abbreviation ? home : away;
  if (teamValue === opponentValue) return "tie" as const;
  return teamValue > opponentValue ? ("win" as const) : ("loss" as const);
}

function standingForTotal(
  game: Game | undefined,
  direction: TotalPick["direction"],
) {
  if (!game) return undefined;
  if (game.status === "final") return totalResult(game, direction);
  if (game.status !== "live" || !game.score) return undefined;

  const currentTotal = game.score.away + game.score.home;
  if (currentTotal === game.total) return "tie" as const;
  const over = currentTotal > game.total;
  return (direction === "over") === over ? ("win" as const) : ("loss" as const);
}

function previewResultClass(
  game: Game | undefined,
  result?: "win" | "loss" | "tie",
) {
  if (game?.status === "live") return liveResultClass(result);
  if (game?.status === "final") return resultClass(result);
  return idleClass;
}

function Logo({
  abbreviation,
  logoUrl,
  compact = false,
  bare = false,
  preview = false,
  contrast = "auto",
}: {
  abbreviation: string;
  logoUrl?: string | null;
  compact?: boolean;
  bare?: boolean;
  preview?: boolean;
  contrast?: "auto" | "dark";
}) {
  return (
    <span
      aria-hidden="true"
      className={`${bare ? "team-logo-bare" : "team-logo rounded-full border-2"} grid shrink-0 place-items-center text-[11px] font-black ${preview ? "size-9" : compact ? "size-8" : bare ? "size-12" : "size-10"}`}
    >
      <TeamLogo
        team={abbreviation}
        src={logoUrl}
        size={preview ? 36 : compact ? 28 : bare ? 44 : 32}
        contrast={contrast}
        className={
          preview ? "size-9" : compact ? "size-7" : bare ? "size-11" : "size-8"
        }
      />
    </span>
  );
}

function LockIcon({ locked }: { locked: boolean }) {
  return locked ? (
    <svg
      aria-label="Locked"
      viewBox="0 0 24 24"
      className="size-4 text-white"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
    >
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  ) : (
    <svg
      aria-label="Unlocked"
      viewBox="0 0 24 24"
      className="size-4 text-amber-300"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
    >
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 7.5-2" />
    </svg>
  );
}

function CrownIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 18"
      className={className}
      fill="currentColor"
    >
      <path d="M2 4l5 5 5-8 5 8 5-5-2 12H4L2 4Z" />
    </svg>
  );
}

function TeamToggle({
  game,
  team,
  selected,
  disabled,
  onClick,
  side,
  bestBet,
  onBestBet,
  allowLockedEdit = false,
}: {
  game: Game;
  team: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  side: "away" | "home";
  bestBet: boolean;
  onBestBet: () => void;
  allowLockedEdit?: boolean;
}) {
  const status = game.status ?? "upcoming";
  const selectedStateClass =
    status === "live"
      ? `${liveResultClass(standingForTeam(game, team, "ats"))} shadow-[inset_0_3px_5px_rgb(0_0_0/0.5)]`
      : status === "final"
        ? resultClass(standingForTeam(game, team, "ats"))
        : selectedClass;
  const tileStateClass =
    status === "live" || status === "final"
      ? selected
        ? selectedStateClass
        : "border-slate-700 bg-slate-900/70 text-slate-500"
      : selected
        ? selectedStateClass
        : idleClass;

  return (
    <div className="relative w-full">
      <button
        type="button"
        aria-label={`${team} ${formatSpread(spreadFor(game, team))}`}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
        className={`relative flex aspect-square min-h-[72px] w-full flex-col items-center justify-center rounded-lg border text-xs font-black transition-[transform,box-shadow,background-color] disabled:cursor-not-allowed ${!selected && status === "upcoming" ? "disabled:opacity-35" : ""} ${tileStateClass}`}
      >
        <span
          className={`relative z-10 grid place-items-center ${status === "final" && !selected ? "opacity-35" : ""}`}
        >
          <Logo
            abbreviation={team}
            bare
            contrast={status === "final" ? "dark" : "auto"}
            logoUrl={
              (team === game.away.abbreviation ? game.away : game.home).logoUrl
            }
          />
          <span className="mt-1 leading-none">
            {formatSpread(spreadFor(game, team))}
            <Move
              game={game}
              side={team === game.away.abbreviation ? "away" : "home"}
            />
          </span>
        </span>
        {status === "final" && !selected && (
          <span className="absolute right-1 bottom-1 z-20">
            <ResultMark result={teamResult(game, team, "ats")} />
          </span>
        )}
      </button>
      {selected && (status === "upcoming" || allowLockedEdit) && (
        <button
          type="button"
          aria-label={
            bestBet
              ? `Remove ${team} as Best Bet in game row`
              : `Make ${team} Best Bet in game row`
          }
          aria-pressed={bestBet}
          onClick={onBestBet}
          className={`absolute -top-1 z-10 grid size-6 place-items-center rounded-t-sm rounded-b-full border leading-none shadow-md ${side === "away" ? "-right-4" : "-left-4"} ${bestBet ? "border-amber-100 bg-amber-300 text-slate-950 shadow-[inset_0_2px_3px_rgb(0_0_0/0.35)]" : "control-raised text-slate-300"}`}
        >
          <CrownIcon />
        </button>
      )}
    </div>
  );
}

function SmallToggle({
  selected,
  disabled,
  children,
  onClick,
  label,
  className = "",
}: {
  selected: boolean;
  disabled: boolean;
  children: React.ReactNode;
  onClick: () => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-9 rounded-md border px-1 text-[11px] font-black leading-tight transition-[transform,box-shadow,background-color] disabled:cursor-not-allowed disabled:opacity-45 ${selected ? selectedClass : idleClass} ${className}`}
    >
      {children}
    </button>
  );
}

function PairedSd({ game, sameGame }: { game: Game; sameGame: TeamPick[] }) {
  const sdLabel = useContext(SdLabelContext);
  return (
    <span aria-label="Both SD teams selected" className="grid gap-px">
      {sameGame.map(({ team }) => (
        <span
          key={team}
          className={`rounded-sm border text-center text-[8px] font-black ${lockedControlClass(game.status ?? "final", true, standingForTeam(game, team, "side"))}`}
        >
          {team}·{sdLabel}
        </span>
      ))}
    </span>
  );
}

function GameInfo({ game, picks }: { game: Game; picks: Picks }) {
  const sdLabel = useContext(SdLabelContext);
  const status = game.status ?? "upcoming";
  const locked = status !== "upcoming";
  const lineLocked = locked || Boolean(game.lineFrozen && !game.correctionOpen);
  const canManageLine = !locked && Boolean(game.lineUpdatedAt);
  const matchupLine = (
    <strong className="mt-0.5 whitespace-nowrap text-[11px] max-[375px]:text-[10px]">
      {game.away.abbreviation} {formatSpread(game.awaySpread)} @{" "}
      {game.home.abbreviation} · O/U {game.total}
    </strong>
  );
  const favorite = favoriteFor(game);
  const underdog = underdogFor(game);
  const awayIsFavorite = favorite === game.away.abbreviation;
  const total = picks.totals.find((pick) => pick.gameId === game.id);
  const sameGame = sdSelections(picks).filter((p) => p.gameId === game.id);
  const selection = sameGame[0];
  const sdSelected = Boolean(selection);
  const udSelected = picks.underdog?.gameId === game.id;
  const sdTeam = selection?.team ?? favorite;
  const lockedControls: Array<{
    sd?: boolean;
    direction?: "over" | "under";
    label: string;
    selected: boolean;
    result: "win" | "loss" | "tie" | undefined;
  }> = [
    {
      sd: true,
      label: `${sdTeam}·${sdLabel}`,
      selected: sdSelected,
      result: standingForTeam(game, sdTeam, "side"),
    },
    {
      label: `O${game.total}`,
      direction: "over" as const,
      selected: total?.direction === "over",
      result: standingForTotal(game, "over"),
    },
    {
      label: `U${game.total}`,
      direction: "under" as const,
      selected: total?.direction === "under",
      result: standingForTotal(game, "under"),
    },
    {
      label: `${underdog}·UD`,
      selected: udSelected,
      result: standingForTeam(game, underdog, "side"),
    },
  ];
  if (!awayIsFavorite) {
    [lockedControls[0], lockedControls[3]] = [
      lockedControls[3],
      lockedControls[0],
    ];
  }

  return (
    <div
      className={`flex h-full min-w-0 flex-col items-center text-center ${locked ? "" : "justify-between py-0.5"}`}
    >
      <div
        className={`flex min-h-6 max-w-full items-center gap-1.5 ${locked ? "max-[400px]:gap-0.5" : "max-[400px]:gap-1"}`}
      >
        <span
          className={`${badgeColorClass(game.badge)} rounded px-1.5 py-0.5 text-[9px] font-black`}
        >
          {game.badge}
        </span>
        {canManageLine ? (
          <PregameLineLock game={game}>
            <LockIcon locked={lineLocked} />
          </PregameLineLock>
        ) : (
          <span className="inline-grid size-6 place-items-center">
            <LockIcon locked={lineLocked} />
          </span>
        )}
        <LineHistory game={game} />
        {locked && (
          <span className="truncate text-[10px] font-black uppercase text-amber-300">
            {status === "final" ? "Final" : game.score?.detail || "Live"}
          </span>
        )}
      </div>
      {locked ? (
        <>
          <strong className="flex flex-1 items-center whitespace-nowrap text-[11px]">
            {game.away.abbreviation} {game.score?.away ?? 0} ·{" "}
            {game.home.abbreviation} {game.score?.home ?? 0}
          </strong>
          <div className="grid w-full grid-cols-4 gap-0.5">
            {lockedControls.map((pick) =>
              sameGame.length === 2 && pick.sd ? (
                <PairedSd key="paired" game={game} sameGame={sameGame} />
              ) : (
                <span
                  key={pick.label}
                  className={`truncate rounded-sm border px-0.5 py-1 text-[8px] font-black ${lockedControlClass(status, pick.selected, pick.result)}`}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {pick.label}
                    {pick.direction && (
                      <Move game={game} side={pick.direction} />
                    )}
                    {status === "final" && !pick.selected && (
                      <ResultMark result={pick.result} />
                    )}
                  </span>
                </span>
              ),
            )}
          </div>
        </>
      ) : (
        <>
          {canManageLine && !lineLocked ? (
            <PregameLineEditor game={game}>{matchupLine}</PregameLineEditor>
          ) : (
            matchupLine
          )}
          <span className="max-w-full truncate whitespace-nowrap text-[9px] text-slate-400">
            {game.kickoff}
            {game.location ? ` · ${game.location}` : ""}
          </span>
        </>
      )}
    </div>
  );
}

function CompactFinalInfo({ game, picks }: { game: Game; picks: Picks }) {
  const sdLabel = useContext(SdLabelContext);
  const favorite = favoriteFor(game);
  const underdog = underdogFor(game);
  const total = picks.totals.find((pick) => pick.gameId === game.id);
  const sameGame = sdSelections(picks).filter((p) => p.gameId === game.id);
  const selection = sameGame[0];
  const sdSelected = Boolean(selection);
  const udSelected = picks.underdog?.gameId === game.id;
  const sdTeam = selection?.team ?? favorite;
  const controls = [
    {
      sd: true,
      label: `${sdTeam}·${sdLabel}`,
      selected: sdSelected,
      result: standingForTeam(game, sdTeam, "side"),
    },
    {
      label: `O${game.total}`,
      direction: "over" as const,
      selected: total?.direction === "over",
      result: standingForTotal(game, "over"),
    },
    {
      label: `U${game.total}`,
      direction: "under" as const,
      selected: total?.direction === "under",
      result: standingForTotal(game, "under"),
    },
    {
      label: `${underdog}·UD`,
      selected: udSelected,
      result: standingForTeam(game, underdog, "side"),
    },
  ];
  if (favorite !== game.away.abbreviation)
    [controls[0], controls[3]] = [controls[3], controls[0]];

  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex min-w-0 items-center justify-center gap-1.5 px-6 max-[430px]:gap-0.5 max-[365px]:[&>button]:size-5">
        <span
          className={`${badgeColorClass(game.badge)} rounded px-1 py-0.5 text-[8px] font-black`}
        >
          {game.badge}
        </span>
        <span className="text-slate-300">
          <LockIcon locked />
        </span>
        <LineHistory game={game} />
        <strong className="whitespace-nowrap text-[10px] max-[430px]:text-[8px] max-[365px]:tracking-tight font-black uppercase text-amber-300">
          {game.away.abbreviation} {game.score?.away ?? 0},{" "}
          {game.home.abbreviation} {game.score?.home ?? 0} F
        </strong>
      </div>
      <div className="grid grid-cols-4 gap-0.5">
        {controls.map((pick) =>
          sameGame.length === 2 && pick.sd ? (
            <PairedSd key="paired" game={game} sameGame={sameGame} />
          ) : (
            <span
              key={pick.label}
              className={`truncate rounded-sm border px-0.5 py-1 text-center text-[8px] font-black ${lockedControlClass("final", pick.selected, pick.result)}`}
            >
              <span className="inline-flex items-center gap-0.5">
                {pick.label}
                {pick.direction && <Move game={game} side={pick.direction} />}
                {!pick.selected && <ResultMark result={pick.result} />}
              </span>
            </span>
          ),
        )}
      </div>
    </div>
  );
}

function GameRow({
  game,
  picks,
  setPicks,
  usedSuddenDeathTeams,
  suddenDeathEliminated,
  allowLockedEdits,
}: {
  game: Game;
  picks: Picks;
  setPicks: React.Dispatch<React.SetStateAction<Picks>>;
  usedSuddenDeathTeams: string[];
  suddenDeathEliminated: boolean;
  allowLockedEdits: boolean;
}) {
  const sdLabel = useContext(SdLabelContext);
  const [finalCollapsed, setFinalCollapsed] = useState(false);
  const [sdDisplayOverride, setSdDisplayOverride] = useState<string | null>(
    null,
  );
  const [sdFlipping, setSdFlipping] = useState(false);
  const sdHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sdSwapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sdFlipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sdLongPressFired = useRef(false);
  const locked = (game.status ?? "upcoming") !== "upcoming";
  const ats = picks.ats.find((pick) => pick.gameId === game.id);
  const total = picks.totals.find((pick) => pick.gameId === game.id);
  const favorite = favoriteFor(game);
  const underdog = underdogFor(game);
  const sdCount = useContext(SdCountContext);
  const sameGame = sdSelections(picks).filter((p) => p.gameId === game.id);
  const selection = sameGame[0];
  const selectedSdTeam = selection?.team ?? favorite;
  const sdTeam = sdDisplayOverride ?? selectedSdTeam;
  const awayIsFavorite = favorite === game.away.abbreviation;
  const atsAtLimit = picks.ats.length >= 6 && !ats;
  const totalsAtLimit = picks.totals.length >= 3 && !total;
  const sdUnavailable = Boolean(
    suddenDeathEliminated ||
    (!selection && sdSelections(picks).length >= sdCount),
  );
  const faceSelected = sameGame.some((p) => p.team === sdTeam);
  const atLimit = !faceSelected && sdSelections(picks).length >= sdCount;
  const sdTeamUsed = usedSuddenDeathTeams.includes(sdTeam);
  const udUnavailable = Boolean(
    picks.underdog && picks.underdog.gameId !== game.id,
  );

  useEffect(() => {
    if (game.status !== "final") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- device preference is browser-only
    setFinalCollapsed(
      window.localStorage.getItem(FINAL_GAMES_MINIMIZED_KEY) === "true",
    );
  }, [game.status]);

  function toggleAts(team: string) {
    setPicks((current) => {
      const nextAts = toggleTeamPick(current.ats, { gameId: game.id, team }, 6);
      const bestBetStillSelected = current.bestBet
        ? nextAts.some((pick) => pickKey(pick) === pickKey(current.bestBet!))
        : false;
      let nextBestBet = bestBetStillSelected ? current.bestBet : null;

      if (current.bestBet && !bestBetStillSelected) {
        nextBestBet = null;
      }

      return {
        ...current,
        ats: nextAts,
        bestBet: nextBestBet,
      };
    });
  }

  function toggleTotal(direction: TotalPick["direction"]) {
    setPicks((current) => ({
      ...current,
      totals: toggleTotalPick(
        current.totals,
        { gameId: game.id, direction },
        3,
      ),
    }));
  }

  function toggleSdTeam(team: string) {
    if (suddenDeathEliminated || sdTeamUsed) return;
    setPicks((current) => {
      const teams = sdSelections(current);
      const rest = teams.filter((p) => p.team !== team);
      if (rest.length !== teams.length)
        return { ...current, ...sdFields(rest) };
      if (teams.length >= sdCount) return current;
      return { ...current, ...sdFields([...teams, { gameId: game.id, team }]) };
    });
  }

  function switchDisplayedSdTeam() {
    if (suddenDeathEliminated) return;
    const nextTeam = sdTeam === favorite ? underdog : favorite;
    setSdFlipping(true);
    if (sdSwapTimer.current) clearTimeout(sdSwapTimer.current);
    if (sdFlipTimer.current) clearTimeout(sdFlipTimer.current);
    sdSwapTimer.current = setTimeout(() => {
      setSdDisplayOverride(nextTeam);
      if (sdCount === 1)
        setPicks((current) => ({
          ...current,
          ...sdFields(
            sdSelections(current).filter((p) => p.gameId !== game.id),
          ),
        }));
    }, 210);
    sdFlipTimer.current = setTimeout(() => setSdFlipping(false), 420);
  }

  function cancelSdHold() {
    if (sdHoldTimer.current) clearTimeout(sdHoldTimer.current);
    sdHoldTimer.current = null;
  }

  function startSdHold(event: React.PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    sdLongPressFired.current = false;
    sdHoldTimer.current = setTimeout(() => {
      switchDisplayedSdTeam();
      sdLongPressFired.current = true;
      navigator.vibrate?.(20);
    }, 400);
  }

  useEffect(
    () => () => {
      if (sdHoldTimer.current) clearTimeout(sdHoldTimer.current);
      if (sdSwapTimer.current) clearTimeout(sdSwapTimer.current);
      if (sdFlipTimer.current) clearTimeout(sdFlipTimer.current);
    },
    [],
  );

  const matchupLabel = `${game.away.abbreviation} at ${game.home.abbreviation}`;
  const matchupInfo = (info: React.ReactNode) => (
    <div className="relative h-full min-w-0">
      {info}
      {locked && (
        <MatchupPicksTrigger
          gameId={Number(game.id)}
          label={matchupLabel}
          className="absolute inset-0 size-full"
        >
          <span className="sr-only">Matchup picks</span>
        </MatchupPicksTrigger>
      )}
    </div>
  );
  const finalInfo = (info: React.ReactNode) => (
    <div className="relative h-full min-w-0">
      <button
        type="button"
        aria-label={
          finalCollapsed ? "Expand final game" : "Collapse final game"
        }
        aria-expanded={!finalCollapsed}
        onClick={() => setFinalCollapsed((current) => !current)}
        className="absolute -top-[7px] right-0 z-20 grid h-6 w-6 sm:w-8 place-items-center rounded-b-md border border-slate-600 bg-slate-950 text-slate-200 shadow-md focus-visible:outline-2"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`size-4 ${finalCollapsed ? "" : "rotate-180"}`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {matchupInfo(info)}
    </div>
  );

  if (game.status === "final" && finalCollapsed) {
    const compactTeam = (team: string) => {
      const selected = ats?.team === team;
      const result = teamResult(game, team, "ats");
      return (
        <div className="relative self-stretch">
          <button
            type="button"
            disabled={!allowLockedEdits}
            aria-label={`${team} ${formatSpread(spreadFor(game, team))}`}
            className={`relative flex h-full min-h-10 w-full flex-col items-center justify-center rounded-md border text-[10px] font-black disabled:cursor-not-allowed ${selected ? resultClass(result) : "border-slate-700 bg-slate-900/70 text-slate-500"}`}
            onClick={() => toggleAts(team)}
          >
            <span className={`relative z-10 ${selected ? "" : "opacity-45"}`}>
              {team}
            </span>
            <span className={`relative z-10 ${selected ? "" : "opacity-45"}`}>
              {formatSpread(spreadFor(game, team))}
              <Move
                game={game}
                side={team === game.away.abbreviation ? "away" : "home"}
              />
            </span>
            {!selected && (
              <span className="absolute right-1 bottom-1 z-20">
                <ResultMark result={result} />
              </span>
            )}
          </button>
        </div>
      );
    };
    return (
      <article className="game-card game-card-final max-[380px]:-mx-2 relative rounded-xl border p-1.5">
        <div className="grid grid-cols-[min(18vw,72px)_minmax(0,1fr)_min(18vw,72px)] max-[365px]:grid-cols-[48px_minmax(0,1fr)_48px] items-center gap-0.5">
          {compactTeam(game.away.abbreviation)}
          {finalInfo(<CompactFinalInfo game={game} picks={picks} />)}
          {compactTeam(game.home.abbreviation)}
        </div>
      </article>
    );
  }

  return (
    <article
      className={`game-card relative rounded-xl border p-1.5 ${game.status === "live" ? "game-card-live" : ""} ${game.status === "final" ? "game-card-final max-[380px]:-mx-2" : ""}`}
    >
      <div className="grid grid-cols-[min(18vw,72px)_minmax(0,1fr)_min(18vw,72px)] max-[365px]:grid-cols-[48px_minmax(0,1fr)_48px] items-center gap-0.5">
        <TeamToggle
          game={game}
          team={game.away.abbreviation}
          selected={ats?.team === game.away.abbreviation}
          disabled={Boolean((locked && !allowLockedEdits) || atsAtLimit)}
          onClick={() => toggleAts(game.away.abbreviation)}
          side="away"
          bestBet={isTeamSelected(
            picks.bestBet,
            game.id,
            game.away.abbreviation,
          )}
          onBestBet={() =>
            setPicks((current) => ({
              ...current,
              bestBet: isTeamSelected(
                current.bestBet,
                game.id,
                game.away.abbreviation,
              )
                ? null
                : { gameId: game.id, team: game.away.abbreviation },
            }))
          }
          allowLockedEdit={allowLockedEdits}
        />
        {game.status === "final"
          ? finalInfo(<GameInfo game={game} picks={picks} />)
          : matchupInfo(<GameInfo game={game} picks={picks} />)}
        <TeamToggle
          game={game}
          team={game.home.abbreviation}
          selected={ats?.team === game.home.abbreviation}
          disabled={Boolean((locked && !allowLockedEdits) || atsAtLimit)}
          onClick={() => toggleAts(game.home.abbreviation)}
          side="home"
          bestBet={isTeamSelected(
            picks.bestBet,
            game.id,
            game.home.abbreviation,
          )}
          onBestBet={() =>
            setPicks((current) => ({
              ...current,
              bestBet: isTeamSelected(
                current.bestBet,
                game.id,
                game.home.abbreviation,
              )
                ? null
                : { gameId: game.id, team: game.home.abbreviation },
            }))
          }
          allowLockedEdit={allowLockedEdits}
        />
      </div>
      {(!locked || allowLockedEdits) && (
        <div className="mt-1 grid grid-cols-4 gap-1">
          <SmallToggle
            className="order-2"
            label={`Over ${game.total}`}
            selected={total?.direction === "over"}
            disabled={Boolean((locked && !allowLockedEdits) || totalsAtLimit)}
            onClick={() => toggleTotal("over")}
          >
            O {game.total}
            <Move game={game} side="over" />
          </SmallToggle>
          <SmallToggle
            className="order-3"
            label={`Under ${game.total}`}
            selected={total?.direction === "under"}
            disabled={Boolean((locked && !allowLockedEdits) || totalsAtLimit)}
            onClick={() => toggleTotal("under")}
          >
            U {game.total}
            <Move game={game} side="under" />
          </SmallToggle>
          <div
            className={`relative flex min-h-9 overflow-visible rounded-md border transition-colors ${awayIsFavorite ? "order-1" : "order-4"} ${sdFlipping ? "sd-card-flip" : ""} ${sdUnavailable || atLimit || sdTeamUsed ? "sd-disabled" : faceSelected ? selectedClass : idleClass}`}
          >
            <button
              type="button"
              aria-label={`${sdLabel} ${sdTeam}`}
              title={
                suddenDeathEliminated
                  ? `${sdLabel} unavailable`
                  : "Press and hold to show the other team"
              }
              aria-pressed={faceSelected}
              aria-disabled={Boolean(
                (locked && !allowLockedEdits) ||
                sdUnavailable ||
                atLimit ||
                sdTeamUsed,
              )}
              disabled={Boolean((locked && !allowLockedEdits) || sdUnavailable)}
              onPointerDown={startSdHold}
              onPointerUp={cancelSdHold}
              onPointerCancel={cancelSdHold}
              onContextMenu={(event) => event.preventDefault()}
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  switchDisplayedSdTeam();
                }
              }}
              onClick={() => {
                if (sdLongPressFired.current) {
                  sdLongPressFired.current = false;
                  return;
                }
                if (!sdTeamUsed) toggleSdTeam(sdTeam);
              }}
              className="relative min-h-9 flex-1 touch-manipulation select-none text-[11px] font-black disabled:cursor-not-allowed"
            >
              {sdTeam} · {sdLabel}{" "}
              {sameGame.length === 2 && (
                <small className="text-[9px]">2/2</small>
              )}
              {sdTeamUsed && (
                <svg
                  aria-label="Previously used team"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  <path
                    d="M0 0L100 100M100 0L0 100"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
            </button>
          </div>
          <SmallToggle
            className={awayIsFavorite ? "order-4" : "order-1"}
            label={`Underdog ${underdog}`}
            selected={isTeamSelected(picks.underdog, game.id, underdog)}
            disabled={Boolean((locked && !allowLockedEdits) || udUnavailable)}
            onClick={() =>
              setPicks((current) => ({
                ...current,
                underdog: isTeamSelected(current.underdog, game.id, underdog)
                  ? null
                  : { gameId: game.id, team: underdog },
              }))
            }
          >
            {underdog} · UD
          </SmallToggle>
        </div>
      )}
    </article>
  );
}

function teamResult(
  game: Game | undefined,
  team: string,
  kind: "ats" | "side",
) {
  if (game?.status !== "final" || !game.result) return undefined;
  const winner = kind === "ats" ? game.result.atsWinner : game.result.winner;
  if (winner === null) return "tie" as const;
  return winner === team ? ("win" as const) : ("loss" as const);
}

function totalResult(
  game: Game | undefined,
  direction: TotalPick["direction"],
) {
  if (game?.status !== "final" || !game.result) return undefined;
  if (game.result.totalWinner === null) return "tie" as const;
  return game.result.totalWinner === direction
    ? ("win" as const)
    : ("loss" as const);
}

function WeeklyCommentEditor({
  draftTarget,
  initialComment,
  locked,
  action,
}: {
  draftTarget?: {
    entryId: number;
    weekId: number;
    sdContestId?: number | null;
  };
  initialComment: string;
  locked: boolean;
  action?: (
    target: { entryId: number; weekId: number; sdContestId?: number | null },
    body: string,
  ) => Promise<{ ok: boolean; message: string }>;
}) {
  const [comment, setComment] = useState(initialComment);
  const [savedComment, setSavedComment] = useState(initialComment);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const changed = comment.trim() !== savedComment;

  return (
    <section
      className="game-card rounded-xl border p-3"
      aria-label="Weekly comment"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <label
          htmlFor="weekly-comment"
          className="text-xs font-black uppercase"
        >
          COMMENT
        </label>
        <span
          className={
            savedComment && !changed
              ? "text-[10px] text-emerald-400"
              : "text-[10px] text-slate-500"
          }
        >
          {saving
            ? "Saving…"
            : savedComment && !changed
              ? "Comment saved."
              : `${comment.length}/40`}
        </span>
      </div>
      <div className="flex gap-2">
        <input
          id="weekly-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value.slice(0, 40))}
          disabled={locked}
          maxLength={40}
          placeholder="Talk yo shit playa"
          className={`control-raised min-h-11 min-w-0 flex-1 rounded-lg border px-3 text-base ${savedComment ? "border-emerald-600 bg-emerald-950/30" : ""}`}
        />
        <button
          type="button"
          aria-label="Save weekly comment"
          disabled={locked || saving || !changed || !draftTarget || !action}
          onClick={async () => {
            if (!draftTarget || !action) return;
            setSaving(true);
            const result = await action(draftTarget, comment);
            setSaving(false);
            setStatus(result.message);
            if (result.ok) setSavedComment(comment.trim());
          }}
          className={`grid size-11 shrink-0 place-items-center rounded-lg border ${savedComment && !changed ? "submit-saved" : changed && !saving ? "submit-ready" : "submit-neutral"}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m5 12.5 4.2 4.2L19 7" />
          </svg>
        </button>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span role="status" className="text-[10px] text-slate-500">
          {locked
            ? "Comments locked after the final kickoff"
            : status && !status.toLowerCase().includes("saved")
              ? status
              : ""}
        </span>
      </div>
    </section>
  );
}

function StatusBadge({
  item,
  submitted,
}: {
  item: { label: string; filled: boolean };
  submitted: boolean;
}) {
  return (
    <span
      className={`rounded border px-1 py-0.5 ${submitted && item.filled ? "border-transparent bg-emerald-600/80 text-white" : item.filled ? "border-fuchsia-300 bg-fuchsia-900 text-fuchsia-100" : "border-amber-400 bg-amber-950 text-amber-200"}`}
    >
      {item.label}
    </span>
  );
}

function pickDifferences(
  draft: Picks,
  saved: Picks,
  games: Game[],
  sdLabel: string,
  lockedOnly: boolean,
) {
  const labels = {
    ats: "ATS",
    total: "O/U",
    sudden_death: sdLabel,
    underdog: "UD",
  };
  const differences = new Set<string>();
  for (const pick of [
    ...toSubmissionPicks(draft),
    ...toSubmissionPicks(saved),
  ]) {
    const game = games.find((item) => item.id === pick.gameId);
    if (lockedOnly && (!game?.status || game.status === "upcoming")) continue;
    const choice =
      pick.team ??
      [game?.away.abbreviation, game?.home.abbreviation].join("/") +
        " " +
        pick.totalDirection;
    const label = [labels[pick.kind], choice, pick.isBestBet ? "BB" : ""]
      .join(" ")
      .trim();
    if (!differences.delete(label)) differences.add(label);
  }
  return [...differences].join(", ");
}

function Preview({
  picks,
  setPicks,
  games,
  draftTarget,
  submitAction,
  submittedDraft,
  setSubmittedDraft,
  suddenDeathEliminated,
  allowLockedEdits,
}: {
  picks: Picks;
  setPicks: React.Dispatch<React.SetStateAction<Picks>>;
  games: Game[];
  draftTarget?: {
    entryId: number;
    weekId: number;
    sdContestId?: number | null;
  };
  submitAction?: (
    target: { entryId: number; weekId: number; sdContestId?: number | null },
    picks: Picks,
  ) => Promise<{ ok: boolean; message: string; savedPicks?: Picks }>;
  submittedDraft: string | null;
  setSubmittedDraft: React.Dispatch<React.SetStateAction<string | null>>;
  allowLockedEdits: boolean;
  suddenDeathEliminated: boolean;
}) {
  const sdLabel = useContext(SdLabelContext);
  const [message, setMessage] = useState(
    draftTarget ? "Draft saved" : "Draft saved on this device",
  );
  const [warning, setWarning] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- device preference is browser-only
    setMinimized(window.localStorage.getItem(PREVIEW_MINIMIZED_KEY) === "true");
  }, []);
  const gameMap = useMemo(
    () => new Map(games.map((game) => [game.id, game])),
    [games],
  );
  const savedPicks = useMemo(
    () => (submittedDraft ? (JSON.parse(submittedDraft) as Picks) : null),
    [submittedDraft],
  );
  const sdCount = useContext(SdCountContext);
  const serializedDraft = serializePicks(picks);
  const complete =
    picks.ats.length === 6 &&
    picks.totals.length === 3 &&
    Boolean(
      picks.bestBet &&
      (suddenDeathEliminated || sdSelections(picks).length === sdCount) &&
      picks.underdog,
    );
  const submitted = submittedDraft === serializedDraft;
  const modified = submittedDraft !== null && !submitted;
  const lockedDifferences =
    draftTarget && !allowLockedEdits && !submitted
      ? pickDifferences(picks, savedPicks ?? EMPTY_PICKS, games, sdLabel, true)
      : "";
  const alert =
    warning ||
    (lockedDifferences
      ? `Locked picks differ from your submission (${lockedDifferences}). ${savedPicks ? "Revert to see saved picks." : "No picks submitted."}`
      : "");
  const actionable =
    modified ||
    picks.ats.length > 0 ||
    picks.totals.length > 0 ||
    Boolean(picks.suddenDeath || picks.underdog);
  const statusLabel = submitted
    ? "Submitted"
    : modified
      ? "Modified"
      : "Not Submitted";
  const mainStatusItems = [
    { label: `ATS ${picks.ats.length}/6`, filled: picks.ats.length === 6 },
    {
      label: `O/U ${picks.totals.length}/3`,
      filled: picks.totals.length === 3,
    },
    { label: "BB", filled: Boolean(picks.bestBet) },
  ];
  const sideStatusItems = [
    { label: "UD", filled: Boolean(picks.underdog) },
    {
      label:
        sdCount === 2 && !suddenDeathEliminated
          ? sdLabel + " " + sdSelections(picks).length + "/2"
          : sdLabel,
      filled: suddenDeathEliminated || sdSelections(picks).length === sdCount,
    },
  ];

  return (
    <aside className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-2xl border-t-4 border-slate-700 bg-slate-950/98 shadow-2xl backdrop-blur sm:bottom-0">
      {minimized && (
        <button
          type="button"
          onClick={() => setMinimized(false)}
          aria-label="Expand picks preview"
          className="absolute -top-7 left-3 z-10 grid h-6 w-9 place-items-center rounded-t-md border-x border-t border-slate-600 bg-slate-950 text-base leading-none text-slate-200 shadow-[0_-2px_5px_rgb(0_0_0/0.35)]"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            className="size-4 translate-y-px"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4 12 6-6 6 6" />
          </svg>
        </button>
      )}
      {!minimized && (
        <div className="relative space-y-1 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setMinimized(true)}
            aria-label="Minimize picks preview"
            className="absolute top-0 left-3 z-10 grid h-6 w-9 place-items-center rounded-b-md border-x border-b border-slate-600 bg-slate-950 text-base leading-none text-slate-200 shadow-md"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="size-4 -translate-y-px"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m4 8 6 6 6-6" />
            </svg>
          </button>
          <div
            className="grid grid-cols-[48px_repeat(6,minmax(0,1fr))] items-center gap-0.5 pt-0.5"
            aria-label="Main picks"
          >
            <span aria-hidden="true" />
            {Array.from({ length: 6 }, (_, index) => {
              const pick = picks.ats[index];
              const removedGameId = savedPicks?.ats[index]?.gameId;
              const removedPick = Boolean(
                modified &&
                !pick &&
                removedGameId &&
                (gameMap.get(removedGameId)?.status ?? "upcoming") ===
                  "upcoming",
              );
              if (!pick)
                return (
                  <span
                    key={index}
                    className={`size-10 justify-self-center rounded-lg border border-dashed border-slate-700 ${removedPick ? "pick-modified" : ""}`}
                  />
                );
              const bestBet = Boolean(
                picks.bestBet && pickKey(picks.bestBet) === pickKey(pick),
              );
              const savedAsAts = savedPicks?.ats.some(
                (savedPick) => pickKey(savedPick) === pickKey(pick),
              );
              const savedAsBestBet = Boolean(
                savedPicks?.bestBet &&
                pickKey(savedPicks.bestBet) === pickKey(pick),
              );
              const pickModified = Boolean(
                modified &&
                (gameMap.get(pick.gameId)?.status ?? "upcoming") ===
                  "upcoming" &&
                (!savedAsAts || bestBet !== savedAsBestBet),
              );
              return (
                <button
                  key={pickKey(pick)}
                  type="button"
                  aria-label={`${pick.team}${bestBet ? ", Best Bet" : ", mark Best Bet"}`}
                  aria-pressed={Boolean(bestBet)}
                  style={
                    bestBet
                      ? { borderColor: "#fcd34d", borderWidth: "2px" }
                      : undefined
                  }
                  onClick={() =>
                    setPicks((current) => ({
                      ...current,
                      bestBet: bestBet ? null : pick,
                    }))
                  }
                  className={`relative grid size-10 -translate-y-0.5 justify-self-center place-items-center rounded-lg border text-[10px] font-black ${previewResultClass(gameMap.get(pick.gameId), standingForTeam(gameMap.get(pick.gameId), pick.team, "ats"))} ${pickModified ? "pick-modified" : ""}`}
                >
                  {bestBet && (
                    <span className="absolute -top-2 z-10 text-amber-300 drop-shadow-[0_1px_1px_#000]">
                      <CrownIcon className="h-3.5 w-5" />
                    </span>
                  )}
                  <Logo
                    abbreviation={pick.team}
                    bare
                    preview
                    contrast={
                      gameMap.get(pick.gameId)?.status === "upcoming"
                        ? "auto"
                        : "dark"
                    }
                    logoUrl={
                      (pick.team === gameMap.get(pick.gameId)?.away.abbreviation
                        ? gameMap.get(pick.gameId)?.away
                        : gameMap.get(pick.gameId)?.home
                      )?.logoUrl
                    }
                  />
                  <small className="absolute -bottom-0.5 rounded-sm bg-slate-950/80 px-0.5 text-[7px] leading-none text-white">
                    {formatSpread(
                      spreadFor(gameMap.get(pick.gameId)!, pick.team),
                    )}
                  </small>
                </button>
              );
            })}
          </div>
          <div
            className={`grid ${sdCount === 2 ? "grid-cols-6" : "grid-cols-[repeat(3,minmax(0,1fr))_48px_48px]"} gap-1 text-[9px] font-black`}
          >
            {Array.from({ length: 3 }, (_, index) => {
              const pick = picks.totals[index];
              if (!pick)
                return (
                  <span
                    key={index}
                    className="truncate rounded-full border border-dashed border-slate-700 px-0.5 py-1 text-center text-slate-600"
                  >
                    OU{index + 1}
                  </span>
                );
              const game = gameMap.get(pick.gameId);
              return (
                <span
                  key={pick.gameId}
                  aria-label={`${game?.away.abbreviation} at ${game?.home.abbreviation}, ${pick.direction}`}
                  className={`truncate rounded-full border px-0.5 py-1 text-center ${previewResultClass(game, standingForTotal(game, pick.direction))}`}
                >
                  {game?.away.abbreviation}/{game?.home.abbreviation}{" "}
                  {pick.direction === "over" ? "O" : "U"}
                  {game?.total}
                </span>
              );
            })}
            <span
              aria-label={
                picks.underdog
                  ? `${picks.underdog.team} Underdog`
                  : "Underdog not selected"
              }
              className={`truncate rounded-full border px-1 py-1 text-center ${picks.underdog ? previewResultClass(gameMap.get(picks.underdog.gameId), standingForTeam(gameMap.get(picks.underdog.gameId), picks.underdog.team, "side")) : "border-dashed border-slate-700 text-slate-600"} ${modified && (gameMap.get(picks.underdog?.gameId ?? savedPicks?.underdog?.gameId ?? "")?.status ?? "upcoming") === "upcoming" && pickKey(picks.underdog ?? { gameId: "", team: "" }) !== pickKey(savedPicks?.underdog ?? { gameId: "", team: "" }) ? "pick-modified" : ""}`}
            >
              {picks.underdog?.team ?? "—"}·UD
            </span>
            {Array.from({ length: sdCount }, (_, index) => {
              const selection = sdSelections(picks)[index];
              return (
                <span
                  key={index}
                  aria-label={
                    selection
                      ? `${selection.team} ${sdLabel}`
                      : `${sdLabel} not selected`
                  }
                  className={`truncate rounded-full border px-1 py-1 text-center ${selection ? previewResultClass(gameMap.get(selection.gameId), standingForTeam(gameMap.get(selection.gameId), selection.team, "side")) : "border-dashed border-slate-700 text-slate-600"}`}
                >
                  {selection?.team ?? "—"}·{sdLabel}
                </span>
              );
            })}
          </div>
        </div>
      )}
      {alert && (
        <div
          role="alert"
          className="border-t border-amber-500 bg-amber-950 px-3 py-2 text-xs font-bold text-amber-100"
        >
          {alert}
        </div>
      )}
      <div className="grid grid-cols-[52px_1fr_minmax(112px,1.25fr)] border-t border-slate-800">
        <div className="flex flex-col justify-center gap-1 border-r border-slate-800 px-1">
          {savedPicks && (
            <button
              type="button"
              disabled={!modified}
              onClick={() => {
                setWarning("");
                setPicks(savedPicks);
                setMessage("Submission restored");
              }}
              className="pb-1 text-[9px] font-bold text-cyan-300 underline disabled:text-slate-700 disabled:no-underline"
            >
              Revert
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPicks((current) =>
                allowLockedEdits
                  ? EMPTY_PICKS
                  : preserveLockedPicks(EMPTY_PICKS, current, games),
              );
              setMessage("Draft cleared");
            }}
            className="text-[10px] font-bold text-slate-300 underline"
          >
            Clear
          </button>
        </div>
        <div
          aria-label={submitted ? "Submission saved" : "Submission status"}
          className={`flex flex-wrap content-center gap-1 px-1.5 py-1 text-[9px] font-black transition-colors ${submitted && complete ? "bg-emerald-800" : submitted ? "bg-amber-950" : modified ? "bg-fuchsia-950" : "bg-slate-900"}`}
        >
          <div className="grid gap-0.5">
            <div className="flex gap-1">
              {mainStatusItems.map((item) => (
                <StatusBadge
                  key={item.label}
                  item={item}
                  submitted={submitted}
                />
              ))}
            </div>
            <div className="flex gap-1">
              {sideStatusItems.map((item) => (
                <StatusBadge
                  key={item.label}
                  item={item}
                  submitted={submitted}
                />
              ))}
              <span
                className={`self-center whitespace-nowrap px-1 text-[9px] leading-none ${submitted ? "text-emerald-200" : modified ? "text-fuchsia-200" : complete ? "text-cyan-200" : "text-amber-200"}`}
              >
                <strong>{statusLabel}</strong>
                {submitted && picks.bestBet
                  ? ` (BB = ${picks.bestBet.team})`
                  : ""}
              </span>
            </div>
          </div>
          <span role="status" className="sr-only">
            {message}
          </span>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={async () => {
            if (!draftTarget) {
              setSubmittedDraft(serializedDraft);
              setMessage("Demo submission recorded");
              return;
            }
            if (!submitAction) return;
            setSubmitting(true);
            setWarning("");
            try {
              const result = await submitAction(draftTarget, picks);
              if (!result.ok) {
                setWarning(result.message);
                return;
              }
              // Commissioner edits use a separate action that can replace locked picks.
              const confirmed =
                result.savedPicks ?? (allowLockedEdits ? picks : null);
              if (!confirmed) {
                setWarning(
                  "Could not verify your submission. Reload and check your saved picks.",
                );
                return;
              }
              const recorded = serializePicks(confirmed);
              setSubmittedDraft(recorded);
              if (recorded !== serializedDraft) {
                const changes = pickDifferences(
                  picks,
                  confirmed,
                  games,
                  sdLabel,
                  false,
                );
                setWarning(
                  `Some changes were not saved${changes ? " (" + changes + ")" : ""}. Revert to see saved picks.`,
                );
                return;
              }
              setMessage(result.message);
            } catch {
              setWarning(
                "Could not confirm submission. Check your connection and retry.",
              );
            } finally {
              setSubmitting(false);
            }
          }}
          className={`min-h-12 px-3 text-lg font-black shadow-[inset_0_-3px_0_rgb(5_90_65/0.55)] active:shadow-[inset_0_3px_5px_rgb(5_46_22/0.55)] disabled:opacity-60 ${submitted ? "submit-saved" : actionable ? "submit-ready" : "submit-neutral"}`}
        >
          {submitting ? "SAVING" : submitted ? "SAVED" : "SUBMIT"}
        </button>
      </div>
    </aside>
  );
}

type PicksExperienceProps = {
  sdLabel?: string;
  sdCount?: number;
  games?: Game[];
  initialPicks?: Picks;
  draftTarget?: {
    entryId: number;
    weekId: number;
    sdContestId?: number | null;
  };
  entryCode?: string;
  weekNumber?: number;
  submitAction?: (
    target: { entryId: number; weekId: number; sdContestId?: number | null },
    picks: Picks,
  ) => Promise<{ ok: boolean; message: string; savedPicks?: Picks }>;
  initialComment?: string;
  commentLocked?: boolean;
  commentAction?: (
    target: { entryId: number; weekId: number; sdContestId?: number | null },
    body: string,
  ) => Promise<{ ok: boolean; message: string }>;
  usedSuddenDeathTeams?: string[];
  suddenDeathEliminated?: boolean;
  weeks?: { week_number: number; label: string }[];
  linesFrozen?: boolean;
  initialSubmittedPicks?: Picks;
  scoreFreshness?: { label: string; stale: boolean };
  allowLockedEdits?: boolean;
  persistDraft?: boolean;
};

export function PicksExperience({
  sdLabel = "SD1",
  sdCount = 1,
  games = MOCK_GAMES,
  initialPicks = EMPTY_PICKS,
  draftTarget,
  weekNumber = 1,
  submitAction,
  initialComment = "",
  commentLocked = false,
  commentAction,
  usedSuddenDeathTeams = [],
  suddenDeathEliminated = false,
  weeks = [{ week_number: weekNumber, label: `Week ${weekNumber}` }],
  linesFrozen = false,
  initialSubmittedPicks,
  scoreFreshness,
  allowLockedEdits = false,
  persistDraft = true,
}: PicksExperienceProps) {
  const eligiblePicks = (value: Picks): Picks =>
    suddenDeathEliminated ? { ...value, ...sdFields([]) } : value;
  const [draftPicks, setPicks] = useState<Picks>(initialPicks);
  const picks = useMemo(
    () =>
      suddenDeathEliminated ? { ...draftPicks, ...sdFields([]) } : draftPicks,
    [draftPicks, suddenDeathEliminated],
  );
  const [submittedDraft, setSubmittedDraft] = useState<string | null>(
    initialSubmittedPicks
      ? serializePicks(eligiblePicks(initialSubmittedPicks))
      : null,
  );
  const flushDraft = useRef<(() => void) | null>(null);
  const lastDraft = useRef(draftPicks);
  const [draftReady, setDraftReady] = useState(Boolean(draftTarget));
  const [statusKey, setStatusKey] = useState<"lines" | "picks" | null>(null);
  const statusKeyRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    function closeOnOutside(event: PointerEvent) {
      if (!statusKeyRef.current?.contains(event.target as Node))
        setStatusKey(null);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setStatusKey(null);
    }
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  useEffect(() => {
    if (draftTarget) return;
    /* eslint-disable react-hooks/set-state-in-effect -- restore external browser state after hydration */
    const savedDraft = window.localStorage.getItem(draftStorageKey);
    if (savedDraft) {
      try {
        setPicks(JSON.parse(savedDraft) as Picks);
      } catch {
        window.localStorage.removeItem(draftStorageKey);
      }
    }
    setDraftReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [draftTarget]);

  useEffect(() => {
    if (!draftReady || !persistDraft) return;
    if (!draftTarget) {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(picks));
      return;
    }

    // Switching weeks must not write an untouched draft or discard a pending edit.
    if (lastDraft.current === draftPicks) return;
    const save = async () => {
      flushDraft.current = null;
      lastDraft.current = draftPicks;
      const { error } = await createClient()
        .from("weekly_drafts")
        .upsert(
          {
            entry_id: draftTarget.entryId,
            week_id: draftTarget.weekId,
            payload: { ...picks, sdContestId: draftTarget.sdContestId },
            schema_version: 1,
          },
          { onConflict: "entry_id,week_id" },
        );
      if (error) console.error("Draft save failed", error.message);
    };
    const timer = window.setTimeout(save, 500);
    flushDraft.current = () => {
      window.clearTimeout(timer);
      void save();
    };
    return () => {
      window.clearTimeout(timer);
      flushDraft.current = null;
    };
  }, [draftReady, draftTarget, persistDraft, picks, draftPicks]);

  const submittedPicks = useMemo(
    () => (submittedDraft ? (JSON.parse(submittedDraft) as Picks) : null),
    [submittedDraft],
  );
  const allPicksSubmitted = picksAreComplete(
    submittedPicks,
    suddenDeathEliminated,
    sdCount,
  );
  const hasSubmittedPicks = submittedPicks !== null;
  return (
    <SdCountContext.Provider value={sdCount}>
      <SdLabelContext.Provider value={sdLabel}>
        <div className="mx-auto max-w-2xl px-2 pb-[calc(12rem+env(safe-area-inset-bottom))] sm:pb-36">
          <CompactPageHeader
            sticky
            className="-mx-2"
            title={
              <span
                ref={statusKeyRef}
                className="flex min-w-0 items-center gap-1 text-[9px] font-black uppercase"
              >
                <span className="relative">
                  <button
                    type="button"
                    aria-label={linesFrozen ? "Lines locked" : "Lines unlocked"}
                    aria-expanded={statusKey === "lines"}
                    aria-controls="lines-status-key"
                    onClick={() =>
                      setStatusKey((current) =>
                        current === "lines" ? null : "lines",
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-1 ${linesFrozen ? "border-blue-600 text-blue-300" : "border-amber-600 text-amber-300"}`}
                  >
                    Lines
                    <HeaderStatusIcon kind="lines" active={linesFrozen} />
                  </button>
                  {statusKey === "lines" && (
                    <span
                      id="lines-status-key"
                      role="note"
                      className="game-card absolute top-full left-0 z-50 mt-1 grid w-36 gap-1.5 rounded-md border p-2 text-[9px] normal-case shadow-xl"
                    >
                      <span
                        aria-current={!linesFrozen ? "true" : undefined}
                        className={`flex items-center gap-1.5 rounded border px-1 py-1 text-amber-300 ${!linesFrozen ? "border-amber-500 bg-amber-950/50" : "border-transparent opacity-70"}`}
                      >
                        <span className="uppercase">Lines</span>
                        <HeaderStatusIcon kind="lines" active={false} />
                        <span className="text-slate-200">= Lines open</span>
                      </span>
                      <span
                        aria-current={linesFrozen ? "true" : undefined}
                        className={`flex items-center gap-1.5 rounded border px-1 py-1 text-blue-300 ${linesFrozen ? "border-blue-500 bg-blue-950/50" : "border-transparent opacity-70"}`}
                      >
                        <span className="uppercase">Lines</span>
                        <HeaderStatusIcon kind="lines" active />
                        <span className="text-slate-200">= Lines frozen</span>
                      </span>
                    </span>
                  )}
                </span>
                <span className="relative">
                  <button
                    type="button"
                    aria-label={
                      allPicksSubmitted
                        ? "Picks submitted"
                        : hasSubmittedPicks
                          ? "Picks submitted incomplete"
                          : "Picks not submitted"
                    }
                    aria-expanded={statusKey === "picks"}
                    aria-controls="picks-status-key"
                    onClick={() =>
                      setStatusKey((current) =>
                        current === "picks" ? null : "picks",
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-1 ${allPicksSubmitted ? "border-emerald-700 text-emerald-300" : hasSubmittedPicks ? "border-violet-600 text-violet-300" : "border-red-700 text-red-300"}`}
                  >
                    Picks
                    <HeaderStatusIcon
                      kind="picks"
                      active={allPicksSubmitted}
                      partial={hasSubmittedPicks && !allPicksSubmitted}
                    />
                  </button>
                  {statusKey === "picks" && (
                    <span
                      id="picks-status-key"
                      role="note"
                      className="game-card absolute top-full left-0 z-50 mt-1 grid w-40 gap-1.5 rounded-md border p-2 text-[9px] normal-case shadow-xl"
                    >
                      <span
                        aria-current={!hasSubmittedPicks ? "true" : undefined}
                        className={`flex items-center gap-1.5 rounded border px-1 py-1 text-red-300 ${!hasSubmittedPicks ? "border-red-500 bg-red-950/50" : "border-transparent opacity-70"}`}
                      >
                        <span className="uppercase">Picks</span>
                        <HeaderStatusIcon kind="picks" active={false} />
                        <span className="text-slate-200">= Not submitted</span>
                      </span>
                      <span
                        aria-current={
                          hasSubmittedPicks && !allPicksSubmitted
                            ? "true"
                            : undefined
                        }
                        className={`flex items-center gap-1.5 rounded border px-1 py-1 text-violet-300 ${hasSubmittedPicks && !allPicksSubmitted ? "border-violet-500 bg-violet-950/50" : "border-transparent opacity-70"}`}
                      >
                        <span className="uppercase">Picks</span>
                        <HeaderStatusIcon kind="picks" active={false} partial />
                        <span className="text-slate-200">= Incomplete</span>
                      </span>
                      <span
                        aria-current={allPicksSubmitted ? "true" : undefined}
                        className={`flex items-center gap-1.5 rounded border px-1 py-1 text-emerald-300 ${allPicksSubmitted ? "border-emerald-500 bg-emerald-950/50" : "border-transparent opacity-70"}`}
                      >
                        <span className="uppercase">Picks</span>
                        <HeaderStatusIcon kind="picks" active />
                        <span className="text-slate-200">= Submitted</span>
                      </span>
                    </span>
                  )}
                </span>
                <UpdateStatus freshness={scoreFreshness} />
              </span>
            }
            action={
              <WeekSelector
                clientNavigation
                beforeChange={() => flushDraft.current?.()}
                weeks={weeks}
                selected={weekNumber}
              />
            }
          />
          <section
            className="mt-1.5 space-y-2"
            aria-label={`Week ${weekNumber} games`}
          >
            {sdCount === 2 &&
              !suddenDeathEliminated &&
              (submittedPicks ? sdSelections(submittedPicks).length : 0) <
                2 && (
                <p className="rounded border border-amber-800 px-2 py-1 text-xs text-amber-200">
                  {submittedPicks && sdSelections(submittedPicks).length === 1
                    ? "SD2 · 1 pick remaining."
                    : "SD2 · Pick 2 unused teams."}
                </p>
              )}
            {games.map((game) => (
              <GameRow
                key={game.id}
                game={game}
                picks={picks}
                setPicks={setPicks}
                usedSuddenDeathTeams={usedSuddenDeathTeams}
                suddenDeathEliminated={suddenDeathEliminated}
                allowLockedEdits={allowLockedEdits}
              />
            ))}
            <WeeklyCommentEditor
              draftTarget={draftTarget}
              initialComment={initialComment}
              locked={commentLocked}
              action={commentAction}
            />
          </section>
          <Preview
            picks={picks}
            setPicks={setPicks}
            games={games}
            draftTarget={draftTarget}
            submitAction={submitAction}
            submittedDraft={submittedDraft}
            setSubmittedDraft={setSubmittedDraft}
            suddenDeathEliminated={suddenDeathEliminated}
            allowLockedEdits={allowLockedEdits}
          />
        </div>
      </SdLabelContext.Provider>
    </SdCountContext.Provider>
  );
}
