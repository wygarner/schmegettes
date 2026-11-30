import { beforeEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { currentRoom, lookUpCurrentRoom } from "./rooms";

vi.mock("./api", () => ({ api: { GET: vi.fn() } }));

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
