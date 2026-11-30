import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { currentRoom, lookUpCurrentRoom, OPTIONS_SAVE_MS, updateRoomOptions } from "./rooms";

vi.mock("./api", () => ({ api: { GET: vi.fn(), PATCH: vi.fn() } }));

const room = {
  kind: "lobby",
  roomId: "r",
  code: "K7RXM",
  role: "contestant",
  hostDisplayName: "Wyatt",
  playerNames: ["Alice"],
};
const reply = (status: number, data?: unknown) =>
  ({ data, error: undefined, response: new Response(null, { status }) }) as never;

beforeEach(() => {
  vi.mocked(api.GET).mockReset();
  vi.mocked(api.PATCH).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

test("in a room", async () => {
  vi.mocked(api.GET).mockResolvedValue(reply(200, room));
  expect(await lookUpCurrentRoom()).toEqual({ ok: true, room });
  expect(await currentRoom()).toEqual(room);
});

test("in no room", async () => {
  vi.mocked(api.GET).mockResolvedValue(reply(204));
  expect(await lookUpCurrentRoom()).toEqual({ ok: true, room: null });
  expect(await currentRoom()).toBeNull();
});

test("a failure isn't the same as no room", async () => {
  vi.mocked(api.GET).mockResolvedValue(reply(500));
  expect(await lookUpCurrentRoom()).toEqual({ ok: false });
  expect(await currentRoom()).toBeNull();
  vi.mocked(api.GET).mockRejectedValue(new Error("offline"));
  expect(await lookUpCurrentRoom()).toEqual({ ok: false });
  expect(await currentRoom()).toBeNull();
});

test("saving options: the room, or null when it's refused or fails", async () => {
  vi.mocked(api.PATCH).mockResolvedValue(reply(200, room));
  expect(await updateRoomOptions("r", { doubleRound: false })).toEqual(room);
  vi.mocked(api.PATCH).mockResolvedValue(reply(409));
  expect(await updateRoomOptions("r", { doubleRound: false })).toBeNull();
  vi.mocked(api.PATCH).mockRejectedValue(new Error("offline"));
  expect(await updateRoomOptions("r", { doubleRound: false })).toBeNull();
});

test("saving options gives up, and cancels the request, when there's no answer", async () => {
  vi.useFakeTimers();
  vi.mocked(api.PATCH).mockReturnValue(new Promise(() => {}) as never);
  const done = vi.fn();
  void updateRoomOptions("r", { doubleRound: false }).then(done);
  await vi.advanceTimersByTimeAsync(OPTIONS_SAVE_MS - 1);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toHaveBeenCalledWith(null);
  const [, init] = vi.mocked(api.PATCH).mock.calls[0] as unknown as [string, { signal: AbortSignal }];
  expect(init.signal.aborted).toBe(true);
});
