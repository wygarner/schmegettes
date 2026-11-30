import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { DEFAULT_OPTIONS, type GameOptions, savedOptions, saveOptions } from "./gameOptions";
import { type Room, type RoomJoin, type RoomResult, roomByCode, updateRoomOptions } from "./rooms";
import { useGameOptions } from "./useGameOptions";

vi.mock("./rooms", () => ({ updateRoomOptions: vi.fn(), roomByCode: vi.fn() }));

const base: Room = {
  roomId: "r",
  code: "K7RXM",
  status: "open",
  hostUserId: "host",
  hostDisplayName: "Wyatt",
  hostPlays: false,
  maxPlayers: 6,
  seasons: null,
  timers: "standard",
  doubleRound: true,
  quickPicks: false,
  difficulty: null,
};
const join = (over: Partial<Room> = {}): RoomJoin => ({ gameSocketUrl: "ws://g", room: { ...base, ...over } });
const oneBoard: GameOptions = { ...DEFAULT_OPTIONS, doubleRound: false };
const hard: GameOptions = { ...oneBoard, difficulty: "hard" };
const easy: GameOptions = { ...oneBoard, difficulty: "easy" };

// Requests answered by hand, in the order they were made.
let saves: ((room: Room | null) => void)[];
let reads: ((result: RoomResult) => void)[];

beforeEach(() => {
  saves = [];
  reads = [];
  vi.mocked(updateRoomOptions)
    .mockReset()
    .mockImplementation(() => new Promise((resolve) => saves.push(resolve)));
  vi.mocked(roomByCode)
    .mockReset()
    .mockImplementation(() => new Promise((resolve) => reads.push(resolve)));
  window.localStorage.clear();
});

const answerSave = (i: number, over: Partial<Room> | null) => act(async () => saves[i]?.(over && { ...base, ...over }));
const answerRead = (i: number, over: Partial<Room> | null) =>
  act(async () => reads[i]?.(over ? { ok: true, data: join(over) } : { ok: false, problem: "error" }));

function show(room = join(), inLobby = true) {
  return renderHook((props: { inLobby: boolean }) => useGameOptions(room, props.inLobby), {
    initialProps: { inLobby },
  });
}

test("a choice shows at once, saving in the same render, until it's saved", async () => {
  const { result } = show();
  expect(result.current).toMatchObject({ options: DEFAULT_OPTIONS, saving: false, problem: null });
  act(() => result.current.change(oneBoard));
  expect(result.current).toMatchObject({ options: oneBoard, saving: true, problem: null });
  expect(savedOptions()).toEqual(oneBoard);
  await answerSave(0, { doubleRound: false });
  expect(result.current).toMatchObject({ options: oneBoard, saving: false, problem: null });
});

test("quick changes: one save at a time, and the last choice wins", async () => {
  const { result } = show();
  act(() => result.current.change(oneBoard));
  act(() => result.current.change(easy));
  act(() => result.current.change(hard));
  expect(updateRoomOptions).toHaveBeenCalledTimes(1);
  await answerSave(0, { doubleRound: false });
  expect(result.current).toMatchObject({ options: hard, saving: true });
  expect(updateRoomOptions).toHaveBeenCalledTimes(2);
  expect(updateRoomOptions).toHaveBeenLastCalledWith("r", {
    seasons: null,
    doubleRound: false,
    quickPicks: false,
    difficulty: "hard",
  });
  await answerSave(1, { doubleRound: false, difficulty: "hard" });
  expect(result.current).toMatchObject({ options: hard, saving: false });
});

test("a failed save: the room's own options, read again, not the ones from page load", async () => {
  const { result } = show();
  act(() => result.current.change(oneBoard));
  await answerSave(0, { doubleRound: false });
  act(() => result.current.change(hard));
  await answerSave(1, null);
  expect(result.current).toMatchObject({ options: hard, saving: true });
  await answerRead(0, { doubleRound: false });
  expect(result.current).toMatchObject({ options: oneBoard, saving: false, problem: "reverted" });
});

test("only the answer was lost: it was saved, so there's no problem", async () => {
  const { result } = show();
  act(() => result.current.change({ ...oneBoard, seasons: [20, 22] }));
  await answerSave(0, null);
  await answerRead(0, { doubleRound: false, seasons: [20, 21, 22] });
  expect(result.current).toMatchObject({ saving: false, problem: null });
  expect(result.current.options.seasons).toEqual([20, 22]);
});

test("the room can't be read: the last options it's known to have had", async () => {
  const { result } = show();
  act(() => result.current.change(oneBoard));
  await answerSave(0, { doubleRound: false });
  act(() => result.current.change(hard));
  await answerSave(1, null);
  await answerRead(0, null);
  expect(result.current).toMatchObject({ options: oneBoard, saving: false, problem: "unknown" });
});

test("a failed save with a newer choice waiting: the newer one is sent, nothing is read", async () => {
  const { result } = show();
  act(() => result.current.change(easy));
  act(() => result.current.change(hard));
  await answerSave(0, null);
  expect(roomByCode).not.toHaveBeenCalled();
  expect(updateRoomOptions).toHaveBeenCalledTimes(2);
  await answerSave(1, { doubleRound: false, difficulty: "hard" });
  expect(result.current).toMatchObject({ options: hard, saving: false, problem: null });
});

test("a choice during the read doesn't wait for it, and wins", async () => {
  const { result } = show();
  act(() => result.current.change(easy));
  await answerSave(0, null);
  await act(async () => result.current.change(hard));
  expect(updateRoomOptions).toHaveBeenCalledTimes(2);
  await answerRead(0, {});
  expect(result.current).toMatchObject({ options: hard, saving: true, problem: null });
  await answerSave(1, { doubleRound: false, difficulty: "hard" });
  expect(result.current).toMatchObject({ options: hard, saving: false, problem: null });
});

test("a new choice clears the problem", async () => {
  const { result } = show();
  act(() => result.current.change(hard));
  await answerSave(0, null);
  await answerRead(0, {});
  expect(result.current.problem).toBe("reverted");
  act(() => result.current.change(hard));
  expect(result.current).toMatchObject({ options: hard, saving: true, problem: null });
});

test("remembered options are sent, and stay remembered if they fail", async () => {
  saveOptions(hard);
  const { result } = show();
  expect(result.current).toMatchObject({ options: hard, saving: true });
  await answerSave(0, null);
  await answerRead(0, {});
  expect(result.current).toMatchObject({ options: DEFAULT_OPTIONS, saving: false, problem: "reverted" });
  expect(savedOptions()).toEqual(hard);
});

test.each<[string, Partial<Room>]>([
  ["isn't open", { status: "in_game" }],
  ["has its own options", { quickPicks: true }],
])("remembered options aren't sent to a room that %s", (_, over) => {
  saveOptions(hard);
  const { result } = show(join(over));
  expect(result.current.saving).toBe(false);
  expect(updateRoomOptions).not.toHaveBeenCalled();
});

test("the game started: no problem is left over, or comes up, for a rematch", async () => {
  const { result, rerender } = show();
  act(() => result.current.change(hard));
  rerender({ inLobby: false });
  await answerSave(0, null);
  await answerRead(0, { status: "in_game" });
  expect(result.current).toMatchObject({ options: DEFAULT_OPTIONS, saving: false, problem: null });
  rerender({ inLobby: true });
  expect(result.current.problem).toBeNull();
});

test("unmounted mid-save: nothing more is sent", async () => {
  const { result, unmount } = show();
  act(() => result.current.change(easy));
  act(() => result.current.change(hard));
  unmount();
  await answerSave(0, { doubleRound: false });
  expect(updateRoomOptions).toHaveBeenCalledTimes(1);
  expect(roomByCode).not.toHaveBeenCalled();
});
