import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LineHistory, movement } from "./line-history";
import { MOCK_GAMES } from "./mock-games";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("mirrors team charts and keeps the latest dots yellow while inspecting earlier updates", () => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.open = true;
    },
  });
  const start = Date.parse("2026-12-13T17:00Z");
  const game = {
    ...MOCK_GAMES[0],
    awaySpread: -11.5,
    asOf: start + 3 * 86400000,
    history: [-7, -12, -11.5].map((spread, i) => ({
      at: start + i * 86400000,
      spread,
      total: 45.5,
    })),
  };
  render(<LineHistory game={game} />);
  fireEvent.click(screen.getByRole("button", { name: /Line history/ }));
  const dialog = screen.getByRole("dialog");
  const view = within(dialog);
  expect(view.queryByRole("combobox")).toBeNull();
  expect(view.getByText("SF spread").parentElement).toHaveTextContent(
    "-7 → -11.5 ▼",
  );
  expect(view.getByText("LAR spread").parentElement).toHaveTextContent(
    "+7 → +11.5 ▲",
  );
  expect(movement(game, "away")?.up).toBe(true);
  expect(view.getByText("Wed")).toBeInTheDocument();
  expect(view.getByText("12/13")).toBeInTheDocument();
  const dots = () =>
    Array.from(dialog.querySelectorAll('circle[fill="#facc15"]'));
  const latest = dots();
  expect(latest).toHaveLength(3);
  fireEvent.click(view.getByRole("button", { name: /SF spread -7/ }));
  expect(view.getByText(/SF spread -7 · Dec 13/)).toBeVisible();
  expect(dots()).toEqual(latest);
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});
