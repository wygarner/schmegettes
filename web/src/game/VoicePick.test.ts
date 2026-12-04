import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { BoardClue } from "../lib/room";
import { type Recognizer, setRecognizerFactory } from "../lib/speech";
import { PICK_QUIET_MS } from "./timing";
import { useVoicePick, type VoicePickMiss } from "./VoicePick";

afterEach(() => {
  setRecognizerFactory(null);
  vi.useRealTimers();
});

const board: BoardClue[] = [200, 400].map((value) => ({
  clueId: `science-${value}`,
  category: "SCIENCE",
  value,
  state: "unplayed",
}));

/** Presses the buzzer once: returns the recognizer, its stop/abort spies, and what came of it. */
function press() {
  vi.useFakeTimers();
  const stop = vi.fn();
  const abort = vi.fn();
  const made: Recognizer[] = [];
  setRecognizerFactory(() => {
    const rec: Recognizer = { start: () => {}, stop, abort };
    made.push(rec);
    return rec;
  });
  const picked: string[] = [];
  const misses: VoicePickMiss[] = [];
  const { result, unmount } = renderHook(() =>
    useVoicePick(
      board,
      (id) => picked.push(id),
      false,
      (m) => misses.push(m),
    ),
  );
  act(() => result.current.toggle());
  const rec = made[0];
  if (!rec) throw new Error("no recognizer");
  const say = (text: string) => act(() => rec.onInterim?.(text));
  const final = (text: string) => act(() => rec.onFinal?.(text, []));
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  return { result, unmount, stop, abort, say, final, wait, picked, misses };
}

test("nothing said: listening ends after the quiet, as a miss", () => {
  const { result, stop, wait, final, misses } = press();
  expect(PICK_QUIET_MS).toBe(1000);
  expect(result.current.listening).toBe(true);
  wait(PICK_QUIET_MS - 1);
  expect(stop).not.toHaveBeenCalled();
  wait(1);
  expect(stop).toHaveBeenCalledTimes(1);

  final("");
  expect(result.current.listening).toBe(false);
  expect(result.current.problem).toBe("Didn't hear anything.");
  expect(misses).toEqual([expect.objectContaining({ problem: "nothing-heard" })]);
});

test("a category and an amount pick at once: listening stops without waiting out the quiet", () => {
  const { result, stop, abort, say, wait, final, picked, misses } = press();
  wait(PICK_QUIET_MS / 2);
  say("science");
  expect(picked).toEqual([]);
  wait(PICK_QUIET_MS / 2);
  say("science for 400");
  expect(picked).toEqual(["science-400"]);
  expect(abort).toHaveBeenCalledTimes(1);
  expect(result.current.listening).toBe(false);

  // Late results from the recognizer change nothing.
  say("science for 400 please");
  final("science for 400 please");
  wait(PICK_QUIET_MS * 2);
  expect(stop).not.toHaveBeenCalled();
  expect(picked).toEqual(["science-400"]);
  expect(misses).toEqual([]);
});

test("a category alone keeps listening; the quiet still ends it", () => {
  const { stop, say, wait, final, picked, misses } = press();
  say("science");
  wait(PICK_QUIET_MS - 1);
  expect(stop).not.toHaveBeenCalled();
  wait(1);
  expect(stop).toHaveBeenCalledTimes(1);

  final("science");
  expect(picked).toEqual([]);
  expect(misses).toEqual([expect.objectContaining({ problem: "no-value" })]);
});

test("an amount with no open clue to match keeps listening", () => {
  const { stop, say, wait, picked } = press();
  say("science for 800");
  wait(PICK_QUIET_MS - 1);
  expect(stop).not.toHaveBeenCalled();
  expect(picked).toEqual([]);
  wait(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

test("the same words sent again aren't new", () => {
  const { stop, say, wait } = press();
  say("science for");
  wait(PICK_QUIET_MS - 1);
  say("science for");
  wait(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

test("a cancel stops at once: no stop, no pick, no miss", () => {
  const { result, stop, abort, say, wait, picked, misses } = press();
  say("science");
  act(() => result.current.cancel());
  expect(abort).toHaveBeenCalledTimes(1);
  wait(PICK_QUIET_MS * 2);
  expect(stop).not.toHaveBeenCalled();
  expect(picked).toEqual([]);
  expect(misses).toEqual([]);
  expect(result.current.listening).toBe(false);
});

test("unmounting clears the quiet timer", () => {
  const { unmount, stop, abort, wait } = press();
  unmount();
  expect(abort).toHaveBeenCalledTimes(1);
  wait(PICK_QUIET_MS * 2);
  expect(stop).not.toHaveBeenCalled();
});
