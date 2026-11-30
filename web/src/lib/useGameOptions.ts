import { useCallback, useEffect, useRef, useState } from "react";
import { fromRoom, type GameOptions, isDefault, savedOptions, saveOptions, seasonList } from "./gameOptions";
import { type RoomJoin, type RoomOptionsPatch, roomByCode, updateRoomOptions } from "./rooms";

/**
 * A choice that couldn't be saved. "reverted": the room's own options are shown instead.
 * "unknown": the room couldn't be read either, so the last options known to be its are shown.
 */
export type OptionsProblem = "reverted" | "unknown";

type Shown = { options: GameOptions; saving: boolean; problem: OptionsProblem | null };

function toPatch(o: GameOptions) {
  return {
    seasons: seasonList(o.seasons),
    doubleRound: o.doubleRound,
    quickPicks: o.quickPicks,
    difficulty: o.difficulty,
  } satisfies RoomOptionsPatch;
}

/** Whether the room would play the same with either. */
function same(a: GameOptions, b: GameOptions): boolean {
  return JSON.stringify(fromRoom(toPatch(a))) === JSON.stringify(fromRoom(toPatch(b)));
}

/**
 * The room's game options. A new room (still on the defaults) gets the options this device
 * used last. A change shows at once, is kept on the device, and is sent to the server. Saves go
 * one at a time and each carries every option, so the last choice wins. `saving` is true from
 * the choice until the room is known to have it, or not; Start waits for it (lobby feature
 * brief, "Game options").
 */
export function useGameOptions(
  room: RoomJoin,
  inLobby: boolean,
): Shown & {
  change: (next: GameOptions) => void;
} {
  const { roomId, code } = room.room;
  const [shown, setShown] = useState<Shown>(() => ({ options: fromRoom(room.room), saving: false, problem: null }));
  // The newest choice not sent yet, whether a save is running, and what the room last had.
  const queued = useRef<GameOptions | null>(null);
  const running = useRef(false);
  const known = useRef(shown.options);
  const live = useRef(true);
  // Ends the wait for a read of the room: a newer choice doesn't need it.
  const stopReading = useRef<() => void>(() => {});

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const saveQueued = useCallback(async () => {
    running.current = true;
    while (queued.current) {
      const choice = queued.current;
      queued.current = null;
      const updated = await updateRoomOptions(roomId, toPatch(choice));
      if (!live.current) return;
      if (updated) known.current = fromRoom(updated);
      // A newer choice carries everything, whatever became of this one.
      if (queued.current) continue;
      let problem: OptionsProblem | null = null;
      if (!updated) {
        // Refused, or only the answer was lost: see what the room has.
        const overtaken = new Promise<null>((resolve) => {
          stopReading.current = () => resolve(null);
        });
        const read = await Promise.race([roomByCode(code), overtaken]);
        if (!live.current) return;
        if (queued.current) continue;
        if (read?.ok) known.current = fromRoom(read.data.room);
        if (!read?.ok) problem = "unknown";
        else if (!same(known.current, choice)) problem = "reverted";
      }
      setShown({ options: known.current, saving: false, problem });
    }
    running.current = false;
  }, [roomId, code]);

  const change = useCallback(
    (next: GameOptions) => {
      saveOptions(next);
      queued.current = next;
      setShown({ options: next, saving: true, problem: null });
      if (running.current) stopReading.current();
      else void saveQueued();
    },
    [saveQueued],
  );

  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    const saved = savedOptions();
    if (room.room.status === "open" && isDefault(fromRoom(room.room)) && !isDefault(saved)) change(saved);
  }, [room.room, change]);

  // The game started: there's nothing left to say about its options, then or on a rematch.
  useEffect(() => {
    if (!inLobby && shown.problem) setShown((s) => ({ ...s, problem: null }));
  }, [inLobby, shown.problem]);

  return { ...shown, change };
}
