import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type NarrateResult, narrate, prepareNarration, stopNarration } from "../lib/narrator";
import { saveVoice } from "../lib/narratorVoice";
import { prepareVoice } from "../lib/piper/engine";
import { initialRoom, type RoomState } from "../lib/room";
import * as sfx from "../lib/sfx";
import { type Recognizer, setRecognizerFactory } from "../lib/speech";
import { HostGame } from "./HostGame";
import { PICK_BLINK_MS, PICK_REVEAL_MS } from "./timing";

// The Schmegettes voices download from the network; here the narrator is a fake whose lines
// the tests end by hand: onend (the room heard it), onerror (sound blocked), skip (not ready).
vi.mock("../lib/piper/engine", () => ({ prepareVoice: vi.fn(async () => false), readyEngine: vi.fn(() => null) }));
vi.mock("../lib/narrator", () => ({ narrate: vi.fn(), prepareNarration: vi.fn(), stopNarration: vi.fn() }));

interface Line {
  text: string;
  onend: () => void;
  onerror: () => void;
  skip: () => void;
}

let spoken: Line[];
beforeEach(() => {
  spoken = [];
  vi.mocked(prepareNarration).mockClear();
  vi.mocked(stopNarration).mockClear();
  vi.mocked(narrate).mockImplementation(
    (text: string) =>
      new Promise<NarrateResult>((resolve) => {
        spoken.push({
          text,
          onend: () => resolve("ended"),
          onerror: () => resolve("failed"),
          skip: () => resolve("skipped"),
        });
      }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const clue = { clueId: "c1", category: "SCIENCE", value: 400, state: "active" as const, clueText: "THIS GAS" };
const state: RoomState = {
  ...initialRoom,
  connection: "open",
  hostUserId: "host",
  players: [{ userId: "a", displayName: "Alice", role: "contestant", score: 0, connected: true }],
  board: [clue],
  phase: "clue_reading",
  activeClue: clue,
  deadlineAt: 123,
};

test("reads the clue aloud once, then reports reading done", async () => {
  const send = vi.fn();
  const { rerender } = render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={state} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByLabelText("Clue")).toHaveTextContent("THIS GAS");
  expect(spoken.map((u) => u.text)).toEqual(["THIS GAS"]);
  rerender(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={{ ...state }} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(spoken).toHaveLength(1);
  spoken[0]?.onend?.();
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "reading_done", clueId: "c1" }));
});

test("shows the correct response and the verdict", () => {
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame
          state={{
            ...state,
            phase: "answering",
            lastVerdict: { userId: "a", answer: "nitrogen", verdict: "correct", delta: 400 },
            clueEnd: { state: "answered", correctResponse: "Nitrogen" },
          }}
          send={vi.fn()}
          hostUserId="host"
        />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByText("Nitrogen")).toBeInTheDocument();
  expect(screen.getByText(/Alice:/)).toBeInTheDocument();
});

test("the host's player bar appears when the host plays", () => {
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame
          state={{
            ...state,
            hostPlays: true,
            phase: "buzzing_open",
            players: [
              ...state.players,
              { userId: "host", displayName: "Wyatt", role: "host", score: 0, connected: true },
            ],
          }}
          send={vi.fn()}
          hostUserId="host"
        />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByLabelText("Your controls")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Buzz" })).toBeInTheDocument();
});

test("final scores", () => {
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame
          state={{
            ...state,
            phase: "finished",
            results: [
              { userId: "a", displayName: "Alice", score: 1200, placement: 1 },
              { userId: "b", displayName: "Bob", score: -400, placement: 2 },
            ],
          }}
          send={vi.fn()}
          hostUserId="host"
        />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByText("Final scores")).toBeInTheDocument();
  expect(screen.getByLabelText("2nd Bob −$400")).toBeInTheDocument();
});

test("when the browser blocks speech, the game pauses for sound and the TV asks for a tap", async () => {
  const send = vi.fn();
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={state} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  spoken[0]?.onerror?.();
  const tap = await screen.findByRole("button", { name: /Tap to turn on sound/ });
  expect(send).toHaveBeenLastCalledWith({ type: "host_sound", on: false });
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "reading_done" }));

  // The tap turns sound back on; the server resumes and the clue is read again from there.
  tap.click();
  await waitFor(() => expect(send).toHaveBeenLastCalledWith({ type: "host_sound", on: true }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /Tap to turn on sound/ })).toBeNull());
});

test("paused for sound, the stage says so", () => {
  showHost({ ...state, paused: true, pauseReason: "host_sound" });
  expect(screen.getByText("Turn on sound on this device.")).toBeInTheDocument();
});

test("a skipped line (voice not ready in time) reports nothing and asks for no tap", async () => {
  const send = vi.fn();
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={state} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  spoken[0]?.skip();
  await new Promise((r) => setTimeout(r, 20));
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "reading_done" }));
  expect(send).not.toHaveBeenCalledWith({ type: "host_sound", on: false });
  expect(screen.queryByRole("button", { name: /Tap to turn on sound/ })).toBeNull();
});

test("pausing stops narration and resume reads the clue again", () => {
  const { update } = showHost(state);
  expect(spoken.map((line) => line.text)).toEqual(["THIS GAS"]);
  update({ ...state, paused: true });
  expect(stopNarration).toHaveBeenCalled();
  update({ ...state, paused: false });
  expect(spoken.map((line) => line.text)).toEqual(["THIS GAS", "THIS GAS"]);
});

const board = [{ clueId: "c2", category: "OPERA", value: 200, state: "unplayed" as const }];
const players = [
  { userId: "a", displayName: "Alice", role: "contestant" as const, score: 0, connected: true },
  { userId: "host", displayName: "Wyatt", role: "host" as const, score: 0, connected: true },
];
const onBoard: RoomState = {
  ...state,
  phase: "board",
  activeClue: undefined,
  board,
  players,
  scores: { a: 1200, host: -200 },
  controllingUserId: "a",
};

function host(s: RoomState, send = vi.fn()) {
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={s} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  return send;
}

test('a missed spoken pick: the TV says "Come again?" once per miss, and only on the board', async () => {
  const view = (s: RoomState) => (
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={s} send={vi.fn()} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>
  );
  const said = () => spoken.filter((l) => l.text === "Come again?").length;
  const { rerender } = render(view(onBoard));
  expect(said()).toBe(0);

  rerender(view({ ...onBoard, pickMissed: { seq: 5, userId: "a" } }));
  await waitFor(() => expect(said()).toBe(1));
  rerender(view({ ...onBoard, pickMissed: { seq: 5, userId: "a" }, scores: { a: 0, host: 0 } }));
  rerender(view({ ...onBoard, pickMissed: { seq: 8, userId: "a" } }));
  await waitFor(() => expect(said()).toBe(2));
  cleanup();

  // Paused, or not on the board: nothing.
  render(view({ ...onBoard, paused: true, pickMissed: { seq: 9, userId: "a" } }));
  cleanup();
  render(view({ ...onBoard, phase: "clue_reading", activeClue: clue, pickMissed: { seq: 10, userId: "a" } }));
  await act(async () => {});
  expect(said()).toBe(2);
});

test("the TV board can't be tapped when it isn't the host's pick", () => {
  host({ ...onBoard, hostPlays: false });
  expect(screen.getByRole("button", { name: "OPERA for 200" })).toBeDisabled();
  cleanup();
  host({ ...onBoard, hostPlays: true });
  expect(screen.getByRole("button", { name: "OPERA for 200" })).toBeDisabled();
});

test("a playing host with control taps and confirms", async () => {
  const send = host({ ...onBoard, hostPlays: true, controllingUserId: "host" });
  fireEvent.click(screen.getByRole("button", { name: "OPERA for 200" }));
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "select_clue" }));
  fireEvent.click(await screen.findByRole("button", { name: "Pick" }));
  expect(send).toHaveBeenCalledWith({ type: "select_clue", clueId: "c2", via: "tap" });
});

test("no waiting caption; the picker's tile is highlighted", () => {
  host(onBoard);
  expect(screen.queryByText(/Waiting for/)).not.toBeInTheDocument();
  expect(screen.queryByText(/host can tap/)).not.toBeInTheDocument();
  const tile = screen.getByLabelText("Alice $1,200, picking");
  expect(tile).toHaveAttribute("aria-current", "true");
  expect(screen.getByLabelText("Wyatt −$200")).not.toHaveAttribute("aria-current");
});

test("every score stays on screen during a clue and its correct response", () => {
  host({ ...onBoard, phase: "answering", activeClue: clue });
  expect(screen.getByLabelText("Alice $1,200, picking")).toBeInTheDocument();
  cleanup();
  host({
    ...onBoard,
    phase: "answering",
    activeClue: clue,
    clueEnd: { state: "unanswered", correctResponse: "Nitrogen" },
  });
  expect(screen.getByLabelText("Wyatt −$200")).toBeInTheDocument();
});

test("the correct-response screen leaves the clue out", () => {
  host({ ...state, phase: "answering", clueEnd: { state: "answered", correctResponse: "Nitrogen" } });
  expect(screen.queryByLabelText("Clue")).not.toBeInTheDocument();
  expect(screen.queryByText("THIS GAS")).not.toBeInTheDocument();
  expect(screen.getByText("Nitrogen")).toBeInTheDocument();
});

const ddClue = { clueId: "c1", category: "SCIENCE", value: 400, state: "active" as const, dailyDouble: true };

function showHost(s: RoomState, send = vi.fn()) {
  const r = render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={s} send={send} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  return {
    send,
    update: (n: RoomState) =>
      r.rerender(
        <MantineProvider>
          <MemoryRouter>
            <HostGame state={n} send={send} hostUserId="host" />
          </MemoryRouter>
        </MantineProvider>,
      ),
  };
}

test("a Daily Double: the reveal, the wager, then the clue read with the wager", async () => {
  const dd: RoomState = { ...state, phase: "daily_double_wager", activeClue: ddClue, controllingUserId: "a" };
  const { update } = showHost(dd);
  expect(screen.getByText("DAILY DOUBLE")).toBeInTheDocument();
  await waitFor(() => expect(spoken.map((u) => u.text)).toEqual(["It's a Daily Double."]));
  update({ ...dd, wager: 1000 });
  expect(screen.getByText("Alice wagers $1,000")).toBeInTheDocument();
  const wagered = { ...dd, wager: 1000, activeClue: { ...ddClue, clueText: "THIS GAS" } };
  update(wagered);
  expect(prepareNarration).toHaveBeenLastCalledWith("For 1000, here's the clue. THIS GAS");
  expect(spoken.at(-1)?.text).toBe("It's a Daily Double.");
  update({ ...wagered, phase: "clue_reading" });
  expect(spoken.at(-1)?.text).toBe("For 1000, here's the clue. THIS GAS");
  expect(screen.getByText(/DD \$1,000/)).toBeInTheDocument();
});

const finalState: RoomState = {
  ...state,
  phase: "final_category",
  round: "final",
  activeClue: { clueId: "f", category: "ISLANDS", value: 0, state: "unplayed" },
  finalistUserIds: ["a"],
  deadlineAt: 456,
};

test("Final: the category is announced and reported; the clue is read once", async () => {
  const { send, update } = showHost(finalState);
  expect(screen.getByText("FINAL SCHMEGETTES")).toBeInTheDocument();
  expect(spoken.map((u) => u.text)).toEqual(["The Final Schmegettes category is: ISLANDS."]);
  spoken[0]?.onend?.();
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "reading_done", clueId: "f" }));

  const answering: RoomState = {
    ...finalState,
    phase: "final_answer",
    activeClue: { clueId: "f", category: "ISLANDS", value: 0, state: "active", clueText: "THIS VOLCANO" },
  };
  update(answering);
  expect(screen.getByLabelText("Clue")).toHaveTextContent("THIS VOLCANO");
  expect(prepareNarration).toHaveBeenLastCalledWith("THIS VOLCANO");
  update({ ...answering, deadlineAt: 999 }); // the answer window opens: no second reading
  expect(spoken.map((u) => u.text)).toEqual(["The Final Schmegettes category is: ISLANDS.", "THIS VOLCANO"]);
});

test("Final reveal shows the finalist's response and verdict", () => {
  showHost({
    ...finalState,
    phase: "final_reveal",
    scores: { a: 1200 },
    reveals: [{ userId: "a", answer: "krakatoa", verdict: "correct", delta: 400, wager: 400 }],
  });
  const reveal = screen.getByLabelText("Reveal");
  expect(reveal).toHaveTextContent("Alice · $800");
  expect(reveal).toHaveTextContent("krakatoa");
});

test("a skipped Final says so before the scores", () => {
  showHost({
    ...state,
    phase: "finished",
    results: [{ userId: "a", displayName: "Alice", score: -200, placement: 1 }],
    finalSkipped: true,
  });
  expect(screen.getByText("Nobody's in the black: no Final Schmegettes.")).toBeInTheDocument();
});

test("the host's Daily Double wager pad is on the stage, not in the column", () => {
  const send = vi.fn();
  const players = [
    { userId: "a", displayName: "Alice", role: "contestant" as const, score: 0, connected: true },
    { userId: "host", displayName: "Wyatt", role: "host" as const, score: 0, connected: true },
  ];
  const dd: RoomState = {
    ...state,
    hostPlays: true,
    players,
    phase: "daily_double_wager",
    activeClue: ddClue,
    controllingUserId: "host",
    wagerMin: 5,
    wagerMax: 800,
  };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    showHost(dd, send);
    // Past the DAILY DOUBLE reveal; the reveal's timer re-arms after each render.
    for (let i = 0; i < 12; i++) act(() => vi.advanceTimersByTime(250));
  } finally {
    vi.useRealTimers();
  }
  const pad = screen.getByLabelText("Wager");
  expect(screen.getByLabelText("Your controls")).not.toContainElement(pad);
  for (const k of ["5", "0", "0"]) fireEvent.click(screen.getByRole("button", { name: k }));
  fireEvent.click(screen.getByRole("button", { name: "Wager" }));
  expect(send).toHaveBeenCalledWith({ type: "submit_wager", amount: 500 });
});

describe("the host plays Final", () => {
  const players = [
    { userId: "a", displayName: "Alice", role: "contestant" as const, score: 0, connected: true },
    { userId: "host", displayName: "Wyatt", role: "host" as const, score: 0, connected: true },
  ];
  const final: RoomState = {
    ...finalState,
    hostPlays: true,
    players,
    phase: "final_wager",
    finalistUserIds: ["a", "host"],
    scores: { a: 1200, host: 900 },
  };

  test("the wager pad is masked, on the stage", () => {
    const send = vi.fn();
    showHost(final, send);
    for (const k of ["7", "0", "0"]) fireEvent.click(screen.getByRole("button", { name: k }));
    expect(screen.getByLabelText("Wager amount")).toHaveTextContent("$ •••••");
    // The host's score is public (their tile); the pad shows neither the amount nor the limit.
    expect(screen.getByLabelText("Wager").textContent).not.toMatch(/700|900/);
    expect(screen.getByLabelText("Your controls")).not.toContainElement(screen.getByLabelText("Wager"));
    fireEvent.click(screen.getByRole("button", { name: "Lock in" }));
    expect(send).toHaveBeenCalledWith({ type: "submit_wager", amount: 700 });
  });

  test("the answer is typed on the blind keypad: no text field, nothing readable", () => {
    const send = vi.fn();
    showHost(
      {
        ...final,
        phase: "final_answer",
        activeClue: { clueId: "f", category: "ISLANDS", value: 0, state: "active", clueText: "THIS VOLCANO" },
      },
      send,
    );
    expect(screen.getByLabelText("Clue")).toHaveTextContent("THIS VOLCANO");
    expect(document.querySelector("input, textarea")).toBeNull();
    for (const k of ["J", "A", "V", "A"]) fireEvent.click(screen.getByRole("button", { name: k }));
    expect(document.body.textContent).not.toMatch(/java/i);
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(send).toHaveBeenCalledWith({ type: "submit_answer", clueId: "f", answer: "java", source: "typed" });
  });
});

describe("the host picks by voice", () => {
  let rec: Recognizer & { started: number; aborted: number };
  beforeEach(() => {
    rec = {
      started: 0,
      aborted: 0,
      start() {
        this.started++;
      },
      stop() {},
      abort() {
        this.aborted++;
      },
    };
    setRecognizerFactory(() => rec);
  });
  afterEach(() => setRecognizerFactory(null));

  test("with the buzzer", () => {
    const send = host({ ...onBoard, hostPlays: true, controllingUserId: "host" });
    const buzzer = screen.getByRole("button", { name: "Buzz" });
    expect(buzzer).toHaveAttribute("data-state", "pick");
    fireEvent.click(buzzer);
    expect(rec.started).toBe(1);
    act(() => rec.onFinal?.("opera for 200"));
    expect(send).toHaveBeenCalledWith({ type: "select_clue", clueId: "c2", via: "voice" });
  });

  test("tapping the stage board while listening stops the spoken pick", async () => {
    const send = host({ ...onBoard, hostPlays: true, controllingUserId: "host" });
    const buzzer = screen.getByRole("button", { name: "Buzz" });
    fireEvent.click(buzzer);
    expect(buzzer).toHaveAttribute("data-state", "listening");
    fireEvent.click(screen.getByRole("button", { name: "OPERA for 200" }));
    await screen.findByRole("button", { name: "Pick" });
    expect(rec.aborted).toBe(1);
    expect(buzzer).toHaveAttribute("data-state", "pick");
    act(() => rec.onFinal?.(""));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "voice_pick_missed" }));
  });

  test("the column shows what it hears, and why a pick failed", () => {
    const send = host({ ...onBoard, hostPlays: true, controllingUserId: "host" });
    fireEvent.click(screen.getByRole("button", { name: "Buzz" }));
    expect(screen.getByText("Listening…")).toBeInTheDocument();
    act(() => rec.onInterim?.("opra for"));
    expect(screen.getByLabelText("What we heard")).toHaveTextContent("“opra for”");
    act(() => rec.onFinal?.("science for 400"));
    expect(screen.queryByText("Listening…")).toBeNull();
    expect(screen.getByLabelText("What we heard")).toHaveTextContent("“science for 400”");
    expect(screen.getByText("Didn't catch the category.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "select_clue" }));
  });

  test("with the space bar", () => {
    host({ ...onBoard, hostPlays: true, controllingUserId: "host" });
    fireEvent.keyDown(window, { code: "Space" });
    expect(rec.started).toBe(1);
    expect(screen.getByRole("button", { name: "Buzz" })).toHaveAttribute("data-state", "listening");
  });
});

test("on the correct-response screen, each verdict can be overridden", () => {
  const send = vi.fn();
  const wrong = { answerId: "ans-a", userId: "a", answer: "oxygen", verdict: "incorrect", delta: -400 };
  host(
    {
      ...onBoard,
      phase: "answering",
      activeClue: clue,
      clueEnd: { state: "unanswered", correctResponse: "Nitrogen" },
      answers: [wrong],
      lastVerdict: wrong,
    },
    send,
  );
  fireEvent.click(screen.getByRole("button", { name: "Override Alice's answer" }));
  expect(send).toHaveBeenCalledWith({ type: "override_review", open: true });
  fireEvent.click(screen.getByRole("button", { name: /Mark correct/ }));
  expect(send).toHaveBeenCalledWith({ type: "override_verdict", answerId: "ans-a", correct: true });
});

test("the final scoreboard has Rematch", () => {
  const send = vi.fn();
  host(
    {
      ...onBoard,
      phase: "finished",
      results: [{ userId: "a", displayName: "Alice", score: 1200, placement: 1 }],
      startedAt: new Date(2026, 10, 9, 20, 14).getTime(),
      finishedAt: new Date(2026, 10, 9, 20, 55).getTime(),
    },
    send,
  );
  expect(screen.getByText("Nov 9 · 8:14 PM · 41 min")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rematch" }));
  expect(send).toHaveBeenCalledWith({ type: "rematch" });
});

test("the correct response is read aloud once: right, missed, and Final", async () => {
  const { update } = showHost({ ...state, phase: "answering" });
  update({ ...state, phase: "answering", clueEnd: { state: "answered", correctResponse: "Nitrogen" } });
  await waitFor(() => expect(spoken.at(-1)?.text).toBe("Correct, Nitrogen is the right answer."));
  const count = spoken.length;
  update({
    ...state,
    phase: "answering",
    clueEnd: { state: "answered", correctResponse: "Nitrogen" },
    scores: { a: 1 },
  });
  expect(spoken).toHaveLength(count); // a re-render doesn't read it again

  update({ ...state, phase: "board", activeClue: undefined, clueEnd: undefined });
  const c2 = { ...clue, clueId: "c2" };
  update({
    ...state,
    phase: "buzzing_open",
    activeClue: c2,
    clueEnd: { state: "unanswered", correctResponse: "Paris" },
  });
  await waitFor(() => expect(spoken.at(-1)?.text).toBe("Sorry, we were looking for Paris."));

  update({
    ...finalState,
    phase: "final_reveal",
    activeClue: { clueId: "f", category: "ISLANDS", value: 0, state: "answered" },
    clueEnd: { state: "answered", correctResponse: "Krakatoa" },
  });
  expect(spoken.at(-1)?.text).toBe("The correct response is Krakatoa.");
});

test("phones never get the correct response, so a host without it reads nothing", () => {
  showHost({ ...state, phase: "answering", clueEnd: { state: "unanswered" } });
  expect(spoken.map((u) => u.text)).not.toContainEqual(expect.stringContaining("looking for"));
});

test("the host device gets the Schmegettes voice ready in the background (after a reload)", () => {
  vi.mocked(prepareVoice).mockClear();
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={state} send={vi.fn()} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(prepareVoice).toHaveBeenCalledWith("norman");
  // The line didn't wait for it: the narrator was asked at once (and skips it if not ready).
  expect(spoken.map((u) => u.text)).toEqual(["THIS GAS"]);
});

test("a host who picked a built-in voice before gets Norman", () => {
  vi.mocked(prepareVoice).mockClear();
  saveVoice("com.apple.voice.premium.en-US.Ava");
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={state} send={vi.fn()} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(prepareVoice).toHaveBeenCalledWith("norman");
  window.localStorage.clear();
});

test("the sting plays before the correct response is read", async () => {
  let end: () => void = () => {};
  const sting = vi.spyOn(sfx, "playCorrect").mockReturnValue(new Promise<void>((r) => (end = r)));
  showHost({ ...state, phase: "answering", clueEnd: { state: "answered", correctResponse: "Nitrogen" } });
  expect(sting).toHaveBeenCalled();
  expect(prepareNarration).toHaveBeenLastCalledWith("Correct, Nitrogen is the right answer.");
  expect(spoken.map((u) => u.text)).not.toContain("Correct, Nitrogen is the right answer.");
  end();
  await waitFor(() => expect(spoken.at(-1)?.text).toBe("Correct, Nitrogen is the right answer."));
  sting.mockRestore();
});

test("nobody got it: the time's-up tone; Final gets no sound", async () => {
  const timesUp = vi.spyOn(sfx, "playTimesUp");
  const correct = vi.spyOn(sfx, "playCorrect");
  const { update } = showHost({
    ...state,
    phase: "buzzing_open",
    clueEnd: { state: "unanswered", correctResponse: "Paris" },
  });
  expect(timesUp).toHaveBeenCalledTimes(1);
  update({
    ...state,
    phase: "final_reveal",
    activeClue: { clueId: "f", category: "ISLANDS", value: 0, state: "answered" },
    clueEnd: { state: "answered", correctResponse: "Krakatoa" },
  });
  await waitFor(() => expect(spoken.at(-1)?.text).toBe("The correct response is Krakatoa."));
  expect(correct).not.toHaveBeenCalled();
  expect(timesUp).toHaveBeenCalledTimes(1);
  timesUp.mockRestore();
  correct.mockRestore();
});

describe("the buzz-in sound", () => {
  const open: RoomState = { ...state, phase: "buzzing_open" };
  const won: RoomState = { ...state, phase: "answering", answeringUserId: "a" };

  test("plays once when a player wins the buzz, and again for the next winner", () => {
    const buzzIn = vi.spyOn(sfx, "playBuzzIn");
    const { update } = showHost(open);
    expect(buzzIn).not.toHaveBeenCalled();
    update(won);
    expect(buzzIn).toHaveBeenCalledTimes(1);
    update({ ...won, liveText: "nitro" });
    expect(buzzIn).toHaveBeenCalledTimes(1);
    // Wrong: buzzing reopens silently; the next winner gets it again.
    update({ ...open, attemptedUserIds: ["a"] });
    expect(buzzIn).toHaveBeenCalledTimes(1);
    update({ ...won, answeringUserId: "b", attemptedUserIds: ["a"] });
    expect(buzzIn).toHaveBeenCalledTimes(2);
    buzzIn.mockRestore();
  });

  test("plays when a Daily Double's picker buzzes in", () => {
    const buzzIn = vi.spyOn(sfx, "playBuzzIn");
    const ddClue = { ...clue, dailyDouble: true };
    const { update } = showHost({ ...open, activeClue: ddClue, controllingUserId: "a", wager: 500 });
    update({ ...won, activeClue: ddClue, controllingUserId: "a", wager: 500 });
    expect(buzzIn).toHaveBeenCalledTimes(1);
    buzzIn.mockRestore();
  });

  test("not on a reload straight into answering, or while paused", () => {
    const buzzIn = vi.spyOn(sfx, "playBuzzIn");
    const reload = showHost(won);
    reload.update({ ...won, liveText: "nitro" });
    cleanup();
    const paused = showHost(open);
    paused.update({ ...won, paused: true });
    expect(buzzIn).not.toHaveBeenCalled();
    buzzIn.mockRestore();
  });
});

test("Double Schmegettes! gets its fanfare once", () => {
  const fanfare = vi.spyOn(sfx, "playDoubleRound");
  const intro: RoomState = { ...state, phase: "board", activeClue: undefined, roundIntro: "double" };
  const { update } = showHost(intro);
  update({ ...intro, scores: { a: 200 } });
  expect(fanfare).toHaveBeenCalledTimes(1);
  fanfare.mockRestore();
});

test("the pick reveal: blink, then the card, then the clue is read (no announcement)", async () => {
  vi.useFakeTimers();
  try {
    const picked: RoomState = {
      ...state,
      board: [{ ...clue, state: "active" }],
      reveal: { clueId: "c1", kind: "card" },
    };
    showHost(picked);
    expect(screen.getByRole("button", { name: "SCIENCE 400, done" })).toHaveTextContent("400");
    expect(screen.queryByLabelText("Clue")).toBeNull();
    expect(spoken).toHaveLength(0);
    expect(prepareNarration).toHaveBeenCalledWith("THIS GAS");

    act(() => vi.advanceTimersByTime(PICK_BLINK_MS));
    expect(screen.getByRole("img", { name: "SCIENCE for $400" })).toBeInTheDocument();
    expect(spoken).toHaveLength(0);

    act(() => vi.advanceTimersByTime(PICK_REVEAL_MS - PICK_BLINK_MS));
    expect(screen.getByLabelText("Clue")).toHaveTextContent("THIS GAS");
    expect(spoken.map((u) => u.text)).toEqual(["THIS GAS"]);
  } finally {
    vi.useRealTimers();
  }
});

test("leaving a reveal forgets its silent preparation", () => {
  vi.useFakeTimers();
  try {
    const picked: RoomState = {
      ...state,
      board: [{ ...clue, state: "active" }],
      reveal: { clueId: "c1", kind: "card" },
    };
    const { update } = showHost(picked);
    expect(prepareNarration).toHaveBeenCalledWith("THIS GAS");
    vi.mocked(stopNarration).mockClear();
    update({ ...onBoard });
    expect(stopNarration).toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(PICK_REVEAL_MS));
    expect(spoken).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

test("a Daily Double blinks, then shows its reveal", () => {
  vi.useFakeTimers();
  try {
    const dd: RoomState = {
      ...state,
      phase: "daily_double_wager",
      activeClue: ddClue,
      board: [{ ...ddClue, state: "active" }],
      controllingUserId: "a",
      reveal: { clueId: ddClue.clueId, kind: "blink" },
    };
    showHost(dd);
    expect(screen.queryByText("DAILY DOUBLE")).toBeNull();
    act(() => vi.advanceTimersByTime(PICK_BLINK_MS));
    expect(screen.getByText("DAILY DOUBLE")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("the correct response reports when it has been read", async () => {
  const { send } = showHost({
    ...state,
    phase: "buzzing_open",
    clueEnd: { state: "unanswered", correctResponse: "Nitrogen" },
  });
  await waitFor(() => expect(spoken.at(-1)?.text).toBe("Sorry, we were looking for Nitrogen."));
  spoken.at(-1)?.onend?.();
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "reading_done", clueId: "c1" }));
});

test("Home: the host is asked first mid-game; dimmed while the playing host answers", () => {
  const playing: RoomState = { ...initialRoom, connection: "open", phase: "board", hostUserId: "host" };
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={playing} send={vi.fn()} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Home" }));
  expect(screen.getByRole("dialog", { name: "Leave the game?" })).toBeInTheDocument();
  cleanup();

  const hostAnswering: RoomState = { ...playing, hostPlays: true, phase: "answering", answeringUserId: "host" };
  render(
    <MantineProvider>
      <MemoryRouter>
        <HostGame state={hostAnswering} send={vi.fn()} hostUserId="host" />
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-disabled", "true");
});
