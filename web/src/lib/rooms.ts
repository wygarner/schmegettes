import type { ApiComponents } from "@schmegettes/shared";
import { api } from "./api";

export type RoomJoin = ApiComponents["schemas"]["RoomJoin"];

/** Why a room request failed, from the problem type (shared/openapi.yaml). */
export type RoomProblem =
  | "room-not-found"
  | "room-full"
  | "game-started"
  | "invalid-name"
  | "not-a-host"
  | "rate-limited"
  | "not-resumable"
  | "not-the-host"
  | "not-in-game"
  | "error";

export type RoomResult = { ok: true; data: RoomJoin } | { ok: false; problem: RoomProblem };

const KNOWN: RoomProblem[] = [
  "room-not-found",
  "room-full",
  "game-started",
  "invalid-name",
  "not-a-host",
  "rate-limited",
  "not-resumable",
  "not-the-host",
  "not-in-game",
];

function problemOf(error: unknown): RoomProblem {
  const type = (error as { type?: string } | undefined)?.type ?? "";
  return KNOWN.find((p) => type.endsWith(`/problems/${p}`)) ?? "error";
}

async function settle(call: Promise<{ data?: RoomJoin; error?: unknown }>): Promise<RoomResult> {
  try {
    const { data, error } = await call;
    if (data) return { ok: true, data };
    return { ok: false, problem: problemOf(error) };
  } catch {
    return { ok: false, problem: "error" };
  }
}

export function createRoom(displayName: string): Promise<RoomResult> {
  return settle(api.POST("/v1/rooms", { body: { displayName } }));
}

export function joinRoom(code: string, displayName: string): Promise<RoomResult> {
  return settle(api.POST("/v1/rooms/join", { body: { code, displayName } }));
}

/** A room the caller already belongs to; room-not-found for everyone else. */
export function roomByCode(code: string): Promise<RoomResult> {
  return settle(api.GET("/v1/rooms/by-code/{code}", { params: { path: { code } } }));
}

export type Room = ApiComponents["schemas"]["Room"];
export type RoomOptionsPatch = {
  seasons?: number[] | null;
  doubleRound?: boolean;
  quickPicks?: boolean;
  difficulty?: Room["difficulty"];
};

/** A save with no answer by now has failed: a hung one would hold up newer choices. */
export const OPTIONS_SAVE_MS = 10_000;

/** Changes the room's game options (host only, before Start). The updated room, or null. */
export async function updateRoomOptions(roomId: string, options: RoomOptionsPatch): Promise<Room | null> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced, not only aborted: the token is fetched before there's a request to abort.
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(null);
    }, OPTIONS_SAVE_MS);
  });
  const save = api
    .PATCH("/v1/rooms/{roomId}", { params: { path: { roomId } }, body: options, signal: abort.signal })
    .then(
      ({ data }) => data ?? null,
      () => null,
    );
  const updated = await Promise.race([save, gaveUp]);
  clearTimeout(timer);
  return updated;
}

export type CurrentRoom = ApiComponents["schemas"]["CurrentRoom"];

export type CurrentRoomLookup = { ok: true; room: CurrentRoom | null } | { ok: false };

/** The room this account is in (a game first), telling "none" from "couldn't find out". */
export async function lookUpCurrentRoom(): Promise<CurrentRoomLookup> {
  try {
    const { data, response } = await api.GET("/v1/me/current-room");
    if (response.status === 200 && data) return { ok: true, room: data };
    return response.status === 204 ? { ok: true, room: null } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** The room this account is in, for Home's Rejoin card; null when none (or unknown). */
export async function currentRoom(): Promise<CurrentRoom | null> {
  const found = await lookUpCurrentRoom();
  return found.ok ? found.room : null;
}

/** Opens (or returns) the resume lobby for an abandoned game this account hosted. */
export function resumeGame(gameId: string): Promise<RoomResult> {
  return settle(api.POST("/v1/games/{gameId}/resume", { params: { path: { gameId } } }));
}
