import { expect, it } from "vitest";
import { movement } from "./line-history";
import { MOCK_GAMES } from "./mock-games";

it.each([
  ["away", true, true],
  ["home", false, false],
  ["over", true, false],
  ["under", true, true],
] as const)(
  "separates numeric direction from advantage for %s",
  (side, up, better) => {
    for (const sign of [1, -1]) {
      const game = {
        ...MOCK_GAMES[0],
        awaySpread: -9.5,
        total: 44.5,
        asOf: 100,
        history: [
          { at: 0, spread: -9.5 - sign, total: 44.5 - sign },
          { at: 100, spread: -9.5, total: 44.5 },
        ],
      };
      expect(movement(game, side)).toEqual(
        sign === 1 ? { up, better } : { up: !up, better: !better },
      );
    }
  },
);
it("expires the LAC move independently of later total changes", () => {
  const at = Date.parse("2026-12-18T00:13:04Z");
  const history = [-13.5, -12.5, -11.5, -10.5, -9.5].map((spread, i) => ({
    spread,
    total: 45,
    at: at - (4 - i) * 86400000,
  }));
  history.push({ at: at + 1000, spread: -9.5, total: 44 });
  const game = {
    ...MOCK_GAMES[0],
    awaySpread: -9.5,
    total: 44,
    history,
    asOf: at + 36 * 3600000,
  };
  expect(movement({ ...game, asOf: game.asOf - 1 }, "home")).toEqual({
    up: false,
    better: false,
  });
  expect(movement(game, "home")).toBeUndefined();
  expect(movement(game, "over")).toEqual({ up: false, better: true });
});

it.each([6, 35, 36, 37])("freezes a %i-hour-old change at kickoff", (hours) => {
  const kickoffAt = 100 * 3600000;
  const game = {
    ...MOCK_GAMES[0],
    kickoffAt,
    asOf: kickoffAt + 7 * 86400000,
    history: [
      { at: 0, spread: 7, total: 47 },
      { at: kickoffAt - hours * 3600000, spread: 8.5, total: 45.5 },
    ],
  };
  expect(Boolean(movement(game, "away"))).toBe(hours < 36);
  expect(Boolean(movement(game, "under"))).toBe(hours < 36);
});
