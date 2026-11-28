import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { type GameDetail, gameDetail } from "../lib/games";
import { resumeGame } from "../lib/rooms";
import { GameScoreboard } from "./GameScoreboard";

vi.mock("../lib/games", () => ({ gameDetail: vi.fn() }));
vi.mock("../lib/rooms", () => ({ resumeGame: vi.fn() }));

const detail: GameDetail = {
  gameId: "6f0d2a5e-8a0b-4c39-9a4e-2d1f0b7a9c11",
  status: "finished",
  startedAt: new Date(2026, 9, 26, 20, 14).toISOString(),
  finishedAt: new Date(2026, 9, 26, 20, 55).toISOString(),
  hostDisplayName: "Carol",
  watched: false,
  results: [
    { displayName: "Dana", score: 12400, placement: 1, isCaller: true },
    { displayName: "Bob", score: 8000, placement: 2 },
    { displayName: "Carol", score: 8000, placement: 2 },
    { displayName: "Former player", score: -400, placement: 4 },
  ],
};

function show() {
  render(
    <MantineProvider>
      <MemoryRouter initialEntries={[`/games/${detail.gameId}`]}>
        <Routes>
          <Route path="/games/:gameId" element={<GameScoreboard />} />
          <Route path="/host/:code" element={<p>host screen</p>} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
}

beforeEach(() => vi.mocked(gameDetail).mockReset());

test("the scoreboard: the menu header, date and length, ties, (you), Former player", async () => {
  vi.mocked(gameDetail).mockResolvedValue({ ok: true, data: detail });
  show();
  const board = await screen.findByLabelText("Scoreboard");
  expect(screen.getByText("Oct 26, 2026 · 8:14 PM · 41 min")).toBeInTheDocument();
  expect(screen.queryByText(/Hosted by/)).toBeNull();
  expect(screen.getByRole("heading", { name: "Mon, Oct 26" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /My games/ })).toHaveAttribute("href", "/games");
  expect(board.querySelector("[aria-current]")).toHaveTextContent("Dana (you)");
  expect(board).toHaveTextContent("2ndBob");
  expect(board).toHaveTextContent("2ndCarol");
  expect(board).toHaveTextContent("4thFormer player");
  expect(board).toHaveTextContent("🏆");
});

test("an unfinished game gets no trophy, and a watched one says so", async () => {
  vi.mocked(gameDetail).mockResolvedValue({
    ok: true,
    data: { ...detail, status: "abandoned", watched: true, hostDisplayName: null },
  });
  show();
  expect(await screen.findByText("Unfinished: these are the scores when the room closed.")).toBeInTheDocument();
  expect(screen.getByText("You watched this game.")).toBeInTheDocument();
  expect(screen.queryByText(/Hosted by/)).toBeNull();
  expect(screen.getByLabelText("Scoreboard")).not.toHaveTextContent("🏆");
});

test("a game the player didn't play or watch", async () => {
  vi.mocked(gameDetail).mockResolvedValue({ ok: false, notFound: true });
  show();
  expect(await screen.findByText("This game isn't in your history.")).toBeInTheDocument();
});

test("the host of an Unfinished game can resume it", async () => {
  vi.mocked(gameDetail).mockResolvedValue({
    ok: true,
    data: { ...detail, status: "abandoned", resumableUntil: "2026-12-18T20:00:00Z" },
  });
  vi.mocked(resumeGame).mockResolvedValue({
    ok: true,
    data: { gameSocketUrl: "ws://g", room: { code: "M4QTP" } } as never,
  });
  show();
  expect(await screen.findByText("You can resume until Dec 18.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resume game" }));
  expect(await screen.findByText("host screen")).toBeInTheDocument();
  expect(resumeGame).toHaveBeenCalledWith(detail.gameId);
});

test("no Resume without resumableUntil", async () => {
  vi.mocked(gameDetail).mockResolvedValue({ ok: true, data: { ...detail, status: "abandoned" } });
  show();
  await screen.findByLabelText("Scoreboard");
  expect(screen.queryByRole("button", { name: "Resume game" })).toBeNull();
});
