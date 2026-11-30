import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createAccount, currentAccount, setAccountName, signIn } from "../lib/account";
import { setCachedAccountName, setSignedOutNotice, signedOutNotice } from "../lib/accountFlags";
import { initialRoom, type RoomState, useRoom } from "../lib/room";
import {
  type CurrentRoom,
  type CurrentRoomLookup,
  joinRoom,
  lookUpCurrentRoom,
  type RoomJoin,
  type RoomProblem,
  roomByCode,
} from "../lib/rooms";
import { micPermission, onMicPermissionChange, recognitionSupported, requestAnswerPermissions } from "../lib/speech";
import { getUserId } from "../lib/supabase";
import { JOIN_ERRORS, JoinRoom } from "./JoinRoom";

vi.mock("../lib/rooms", () => ({ joinRoom: vi.fn(), roomByCode: vi.fn(), lookUpCurrentRoom: vi.fn() }));
vi.mock("../lib/account", async (original) => ({
  ...(await original<typeof import("../lib/account")>()),
  currentAccount: vi.fn(),
  setAccountName: vi.fn(),
  signIn: vi.fn(),
  createAccount: vi.fn(),
}));
vi.mock("../lib/supabase", () => ({ getUserId: vi.fn().mockResolvedValue("me") }));
// The microphone is allowed already unless a test says otherwise.
vi.mock("../lib/speech", async (original) => ({
  ...(await original<typeof import("../lib/speech")>()),
  micPermission: vi.fn(),
  recognitionSupported: vi.fn(),
  requestAnswerPermissions: vi.fn(),
  onMicPermissionChange: vi.fn(),
}));
vi.mock("../lib/room", async (original) => ({
  ...(await original<typeof import("../lib/room")>()),
  useRoom: vi.fn(),
}));

const room: RoomJoin = {
  gameSocketUrl: "ws://game/rooms/r/ws",
  room: {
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
  },
};

const inLobby: RoomState = {
  ...initialRoom,
  connection: "open",
  hostDisplayName: "Wyatt",
  maxPlayers: 6,
  players: [{ userId: "me", displayName: "Alice", role: "contestant", score: 0, connected: true }],
};

beforeEach(() => {
  vi.mocked(joinRoom).mockReset();
  vi.mocked(roomByCode).mockReset();
  vi.mocked(useRoom).mockReset().mockReturnValue({ state: inLobby, send: vi.fn(), leave: vi.fn() });
  vi.mocked(micPermission).mockReset().mockResolvedValue("granted");
  vi.mocked(recognitionSupported).mockReset().mockReturnValue(true);
  vi.mocked(requestAnswerPermissions).mockReset().mockResolvedValue("granted");
  vi.mocked(onMicPermissionChange)
    .mockReset()
    .mockReturnValue(() => {});
  // Signed in, so the account step is skipped, unless a test says otherwise.
  vi.mocked(currentAccount).mockReset().mockResolvedValue({ kind: "signed-in", name: "Alice" });
  vi.mocked(lookUpCurrentRoom).mockReset().mockResolvedValue({ ok: true, room: null });
  vi.mocked(setAccountName).mockReset().mockResolvedValue(true);
  vi.mocked(signIn).mockReset();
  vi.mocked(createAccount).mockReset();
  vi.mocked(getUserId).mockReset().mockResolvedValue("me");
  window.localStorage.clear();
});

function renderJoin(path = "/join/K7RXM") {
  render(
    <MantineProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/join/:code" element={<JoinRoom />} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
}

test("a new player enters a name and is in", async () => {
  window.localStorage.setItem("schmegettes.displayName", "Alice");
  vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
  vi.mocked(joinRoom).mockResolvedValue({ ok: true, data: room });
  renderJoin();

  const input = await screen.findByLabelText("What's your name?");
  expect(input).toHaveValue("Alice");
  fireEvent.click(screen.getByRole("button", { name: "Join" }));

  expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  expect(screen.queryByText(/Look at the TV/)).not.toBeInTheDocument();
  expect(screen.getByText("Look for your name on the TV.")).toBeInTheDocument();
  expect(screen.queryByText(/Hosted by/)).toBeNull();
  // The buzzer is on screen from the lobby on; a tap there only animates it.
  expect(screen.getByRole("button", { name: "Buzz" })).toHaveAttribute("data-state", "idle");
  expect(joinRoom).toHaveBeenCalledWith("K7RXM", "Alice");
});

test("a member who reloads goes straight back in", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
  renderJoin();
  expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  expect(screen.queryByLabelText("What's your name?")).not.toBeInTheDocument();
  expect(joinRoom).not.toHaveBeenCalled();
});

test.each(["room-not-found", "room-full", "game-started"] as RoomProblem[])("shows %s", async (problem) => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
  vi.mocked(joinRoom).mockResolvedValue({ ok: false, problem });
  renderJoin();
  fireEvent.change(await screen.findByLabelText("What's your name?"), { target: { value: "Alice" } });
  fireEvent.click(screen.getByRole("button", { name: "Join" }));
  expect(await screen.findByText(JOIN_ERRORS[problem])).toBeInTheDocument();
});

test("Join is disabled without a name", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
  renderJoin();
  fireEvent.change(await screen.findByLabelText("What's your name?"), { target: { value: "  " } });
  expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
});

test("Leave goes home and tells the room", async () => {
  const leave = vi.fn();
  vi.mocked(useRoom).mockReturnValue({ state: inLobby, send: vi.fn(), leave });
  vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
  renderJoin();
  fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
  expect(leave).toHaveBeenCalled();
  expect(await screen.findByText("home")).toBeInTheDocument();
});

test("Edit name sends the new name", async () => {
  const send = vi.fn();
  vi.mocked(useRoom).mockReturnValue({ state: inLobby, send, leave: vi.fn() });
  vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
  renderJoin();
  fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Ally" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(send).toHaveBeenCalledWith({ type: "set_display_name", displayName: "Ally" });
});

test("a closed room and a started game", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
  vi.mocked(useRoom).mockReturnValue({ state: { ...inLobby, phase: "building_board" }, send: vi.fn(), leave: vi.fn() });
  renderJoin();
  expect(await screen.findByText("Shuffling a fresh board…")).toBeInTheDocument();
});

describe("the microphone comes first", () => {
  test("a new player allows it before the name, and isn't joined before", async () => {
    vi.mocked(micPermission).mockResolvedValue("ask");
    vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "Allow microphone" }));
    expect(await screen.findByLabelText("What's your name?")).toBeInTheDocument();
    expect(requestAnswerPermissions).toHaveBeenCalled();
    expect(joinRoom).not.toHaveBeenCalled();
  });

  test("blocked: the steps and Try again; there's no way past it but Leave", async () => {
    vi.mocked(micPermission).mockResolvedValue("ask");
    vi.mocked(requestAnswerPermissions).mockResolvedValueOnce("denied").mockResolvedValueOnce("granted");
    vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "Allow microphone" }));
    expect(await screen.findByText("Your microphone is blocked.")).toBeInTheDocument();
    expect(screen.queryByLabelText("What's your name?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("What's your name?")).toBeInTheDocument();
  });

  test("already blocked: straight to the steps; Leave goes home", async () => {
    vi.mocked(micPermission).mockResolvedValue("denied");
    vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
    renderJoin();
    expect(await screen.findByText("Your microphone is blocked.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(await screen.findByText("home")).toBeInTheDocument();
  });

  test("a browser that can't hear answers stops here", async () => {
    vi.mocked(recognitionSupported).mockReturnValue(false);
    vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
    renderJoin();
    expect(await screen.findByText("This browser can't hear answers.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow microphone" })).toBeNull();
  });

  test("a member who reloads goes through it again when the browser asks again", async () => {
    vi.mocked(micPermission).mockResolvedValue("ask");
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "Allow microphone" }));
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
    expect(useRoom).toHaveBeenLastCalledWith(room.gameSocketUrl, "host");
  });

  test("turned off mid-game: the gate covers the game and the socket closes", async () => {
    let change: (s: "granted" | "denied" | "ask") => void = () => {};
    vi.mocked(onMicPermissionChange).mockImplementation((cb) => {
      change = cb;
      return () => {};
    });
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    vi.mocked(micPermission).mockResolvedValueOnce("granted").mockResolvedValue("denied");
    renderJoin();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
    act(() => change("denied"));
    expect(await screen.findByText("Your microphone is blocked.")).toBeInTheDocument();
    expect(useRoom).toHaveBeenLastCalledWith(null, "host");
  });
});

test("from a resume invite, the player joins at once with their game name", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
  vi.mocked(joinRoom).mockResolvedValue({ ok: true, data: room });
  render(
    <MantineProvider>
      <MemoryRouter initialEntries={["/join/K7RXM?resume=1"]}>
        <Routes>
          <Route path="/join/:code" element={<JoinRoom />} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
  expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  expect(screen.queryByLabelText("What's your name?")).toBeNull();
});

test("someone who didn't play can't join a resume lobby", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
  vi.mocked(joinRoom).mockResolvedValue({ ok: false, problem: "not-in-game" });
  window.localStorage.setItem("schmegettes.displayName", "Dave");
  renderJoin();
  fireEvent.click(await screen.findByRole("button", { name: "Join" }));
  expect(await screen.findByText("This game is being resumed. Only its players can join.")).toBeInTheDocument();
});

test("another device took the seat: this page says so", async () => {
  vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
  vi.mocked(useRoom).mockReturnValue({
    state: { ...inLobby, connection: "closed", replaced: true },
    send: vi.fn(),
    leave: vi.fn(),
  });
  renderJoin();
  expect(await screen.findByText("You're playing on another device.")).toBeInTheDocument();
});

describe("Home", () => {
  test("in the lobby it goes Home at once and doesn't leave the room", async () => {
    const leave = vi.fn();
    const send = vi.fn();
    vi.mocked(useRoom).mockReturnValue({ state: inLobby, send, leave });
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    renderJoin();
    await screen.findByText("You're in, Alice.");
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(await screen.findByText("home")).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith({ type: "leave_room" });
  });

  test("mid-game it asks first, and leaving keeps the seat", async () => {
    const leave = vi.fn();
    const playing: RoomState = { ...inLobby, phase: "board" };
    vi.mocked(useRoom).mockReturnValue({ state: playing, send: vi.fn(), leave });
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    renderJoin();
    await screen.findByLabelText("Your score");
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(screen.getByRole("dialog", { name: "Leave the game?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave game" }));
    expect(await screen.findByText("home")).toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  test("while answering it does nothing", async () => {
    const answeringNow: RoomState = { ...inLobby, phase: "answering", answeringUserId: "me" };
    vi.mocked(useRoom).mockReturnValue({ state: answeringNow, send: vi.fn(), leave: vi.fn() });
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    renderJoin();
    await screen.findByLabelText("Your score");
    const home = screen.getByRole("button", { name: "Home" });
    expect(home).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(home);
    expect(screen.queryByRole("dialog", { name: "Leave the game?" })).toBeNull();
  });

  test("the name step has it too", async () => {
    vi.mocked(roomByCode).mockResolvedValue({ ok: false, problem: "room-not-found" });
    renderJoin();
    await screen.findByLabelText("What's your name?");
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(await screen.findByText("home")).toBeInTheDocument();
  });
});

describe("the account step", () => {
  const notHere = { ok: false, problem: "room-not-found" } as const;
  const result = { gamesAdded: 0, needsName: false, mergeFailed: false };
  const other: CurrentRoom = {
    kind: "lobby",
    roomId: "r2",
    code: "ABCDE",
    role: "contestant",
    hostDisplayName: "Dan",
    playerNames: [],
  };
  const invite: CurrentRoom = { ...other, kind: "resume_invite", roomId: "r", code: "K7RXM" };

  beforeEach(() => {
    vi.mocked(currentAccount).mockResolvedValue({ kind: "guest" });
    vi.mocked(roomByCode).mockResolvedValue(notHere);
    vi.mocked(joinRoom).mockResolvedValue({ ok: true, data: room });
  });

  const step = () => screen.findByRole("button", { name: "Play as guest" });

  /** Fills in and sends the sheet, from the step. */
  async function submit(button: "Sign in" | "Create account") {
    await step();
    fireEvent.click(screen.getByRole("button", { name: button }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sam@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    const sheet = screen.getByRole("dialog");
    const send = [...sheet.querySelectorAll<HTMLElement>("button[type=submit]")][0];
    if (!send) throw new Error("no submit button");
    fireEvent.click(send);
  }
  const join = () => fireEvent.click(screen.getByRole("button", { name: "Join" }));

  test("a guest gets it after the microphone; Play as guest joins as before", async () => {
    vi.mocked(micPermission).mockResolvedValue("ask");
    renderJoin();
    const allow = await screen.findByRole("button", { name: "Allow microphone" });
    expect(screen.queryByText("Play as guest")).toBeNull();
    fireEvent.click(allow);
    fireEvent.click(await step());
    fireEvent.change(screen.getByLabelText("What's your name?"), { target: { value: "Alice" } });
    join();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
    expect(joinRoom).toHaveBeenCalledWith("K7RXM", "Alice");
    expect(setAccountName).not.toHaveBeenCalled();
  });

  test.each([
    ["signed in", () => vi.mocked(currentAccount).mockResolvedValue({ kind: "signed-in", name: "Alice" })],
    ["an account that can't be told", () => vi.mocked(currentAccount).mockResolvedValue(null)],
    ["no user id", () => vi.mocked(getUserId).mockRejectedValue(new Error("offline"))],
    ["in another lobby", () => vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: true, room: other })],
    [
      "in another game",
      () => vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: true, room: { ...other, kind: "game" } }),
    ],
    ["a lookup that failed", () => vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: false })],
  ])("skipped: %s", async (_, arrange) => {
    arrange();
    renderJoin();
    expect(await screen.findByLabelText("What's your name?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "‹ Back" })).toBeNull();
  });

  test("skipped: already in this room", async () => {
    vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
    renderJoin();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  });

  test("skipped: a resume invite's link", async () => {
    renderJoin("/join/K7RXM?resume=1");
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  });

  // The api reports a resume invite ahead of a lobby, so an invite can hide a lobby seat.
  test("skipped: a guest with a resume invite, to this room or another", async () => {
    for (const room of [invite, { ...invite, code: "ABCDE" }]) {
      vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: true, room });
      renderJoin();
      expect(await screen.findByLabelText("What's your name?")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Play as guest" })).toBeNull();
      cleanup();
    }
  });

  test.each<[string, CurrentRoomLookup]>([
    ["is in the room after all", { ok: true, room: { ...other, code: "K7RXM" } }],
    ["can't be told", { ok: false }],
  ])("Back after a Join that got no answer: gone if the guest %s; Join returns the seat", async (_, lookup) => {
    vi.mocked(joinRoom).mockResolvedValueOnce({ ok: false, problem: "error" });
    renderJoin();
    fireEvent.click(await step());
    fireEvent.change(screen.getByLabelText("What's your name?"), { target: { value: "Alice" } });
    join();
    await screen.findByText(JOIN_ERRORS.error);
    vi.mocked(lookUpCurrentRoom).mockResolvedValue(lookup);
    fireEvent.click(screen.getByRole("button", { name: "‹ Back" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "‹ Back" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Play as guest" })).toBeNull();
    join();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  });

  test("Join does nothing while Back is checking", async () => {
    let answer: (l: CurrentRoomLookup) => void = () => {};
    renderJoin();
    fireEvent.click(await step());
    fireEvent.change(screen.getByLabelText("What's your name?"), { target: { value: "Alice" } });
    vi.mocked(lookUpCurrentRoom).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "‹ Back" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Join" })).toBeDisabled());
    join();
    expect(joinRoom).not.toHaveBeenCalled();
    answer({ ok: true, room: null });
    expect(await step()).toBeInTheDocument();
  });

  test("Back is there for a guest, and clears the problem", async () => {
    vi.mocked(joinRoom).mockResolvedValue({ ok: false, problem: "room-full" });
    renderJoin();
    fireEvent.click(await step());
    fireEvent.change(screen.getByLabelText("What's your name?"), { target: { value: "Alice" } });
    join();
    await screen.findByText(JOIN_ERRORS["room-full"]);
    fireEvent.click(screen.getByRole("button", { name: "‹ Back" }));
    fireEvent.click(await step());
    expect(screen.queryByText(JOIN_ERRORS["room-full"])).toBeNull();
  });

  test("signed in: the name step, with the account's name", async () => {
    vi.mocked(signIn).mockImplementation(async () => {
      setCachedAccountName("Sam");
      return { kind: "ok", result: { ...result, gamesAdded: 2 } };
    });
    renderJoin();
    await submit("Sign in");
    expect(await screen.findByLabelText("What's your name?")).toHaveValue("Sam");
    expect(screen.getByText("Signed in. Added 2 games from this phone.")).toBeInTheDocument();
    expect(screen.queryByText("This will be your account name too.")).toBeNull();
    expect(screen.queryByRole("button", { name: "‹ Back" })).toBeNull();
    join();
    await screen.findByText("You're in, Alice.");
    expect(setAccountName).not.toHaveBeenCalled();
  });

  test("signed in to a player already here: their seat, as that player, with no name", async () => {
    vi.mocked(signIn).mockImplementation(async () => {
      vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
      vi.mocked(getUserId).mockResolvedValue("sam");
      return { kind: "ok", result };
    });
    vi.mocked(useRoom).mockReturnValue({
      state: {
        ...inLobby,
        players: [
          { userId: "me", displayName: "Alice", role: "contestant", score: 0, connected: true },
          { userId: "sam", displayName: "Sam", role: "contestant", score: 0, connected: true },
        ],
      },
      send: vi.fn(),
      leave: vi.fn(),
    });
    renderJoin();
    await submit("Sign in");
    expect(await screen.findByText("You're in, Sam.")).toBeInTheDocument();
    expect(screen.getByText("Signed in.")).toBeInTheDocument();
    expect(joinRoom).not.toHaveBeenCalled();
  });

  test("signed in to the host's account: the host link", async () => {
    vi.mocked(signIn).mockImplementation(async () => {
      vi.mocked(roomByCode).mockResolvedValue({ ok: true, data: room });
      vi.mocked(getUserId).mockResolvedValue("host");
      return { kind: "ok", result };
    });
    renderJoin();
    await submit("Sign in");
    expect(await screen.findByText("You're hosting this room.")).toBeInTheDocument();
  });

  test("signed in to a player this room is being resumed for: straight into the seat", async () => {
    vi.mocked(signIn).mockImplementation(async () => {
      vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: true, room: invite });
      return { kind: "ok", result };
    });
    renderJoin("/join/k7rxm");
    await submit("Sign in");
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
    expect(joinRoom).toHaveBeenCalledOnce();
  });

  test("a resume seat that's refused shows why on the name step", async () => {
    vi.mocked(joinRoom).mockResolvedValue({ ok: false, problem: "not-in-game" });
    vi.mocked(signIn).mockImplementation(async () => {
      vi.mocked(lookUpCurrentRoom).mockResolvedValue({ ok: true, room: invite });
      return { kind: "ok", result };
    });
    renderJoin();
    await submit("Sign in");
    expect(await screen.findByText(JOIN_ERRORS["not-in-game"])).toBeInTheDocument();
    expect(screen.getByLabelText("What's your name?")).toBeInTheDocument();
  });

  test("a new account takes the name it joins with, asked once", async () => {
    vi.mocked(createAccount).mockResolvedValue({ kind: "ok", result: { ...result, needsName: true } });
    renderJoin();
    await submit("Create account");
    const input = await screen.findByLabelText("What's your name?");
    expect(screen.getByText("Account created.")).toBeInTheDocument();
    expect(screen.getByText("This will be your account name too.")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Sam" } });
    join();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
    expect(setAccountName).toHaveBeenCalledExactlyOnceWith("Sam");
  });

  test("a name that can't be saved, or never answers, doesn't hold up joining", async () => {
    vi.mocked(setAccountName).mockReturnValue(new Promise(() => {}));
    vi.mocked(createAccount).mockResolvedValue({ kind: "ok", result: { ...result, needsName: true } });
    renderJoin();
    await submit("Create account");
    fireEvent.change(await screen.findByLabelText("What's your name?"), { target: { value: "Sam" } });
    join();
    expect(await screen.findByText("You're in, Alice.")).toBeInTheDocument();
  });

  test("a refused join still saves the name, once; a failed save is tried again", async () => {
    vi.mocked(joinRoom).mockResolvedValue({ ok: false, problem: "room-full" });
    vi.mocked(setAccountName).mockResolvedValueOnce(false);
    vi.mocked(createAccount).mockResolvedValue({ kind: "ok", result: { ...result, needsName: true } });
    renderJoin();
    await submit("Create account");
    fireEvent.change(await screen.findByLabelText("What's your name?"), { target: { value: "Sam" } });
    join();
    await screen.findByText(JOIN_ERRORS["room-full"]);
    expect(screen.getByText("This will be your account name too.")).toBeInTheDocument();
    join();
    await waitFor(() => expect(screen.queryByText("This will be your account name too.")).toBeNull());
    await screen.findByText(JOIN_ERRORS["room-full"]);
    join();
    await waitFor(() => expect(joinRoom).toHaveBeenCalledTimes(3));
    expect(setAccountName).toHaveBeenCalledTimes(2);
  });

  test("a merge that failed says so, even for a new account", async () => {
    vi.mocked(createAccount).mockResolvedValue({ kind: "ok", result: { ...result, mergeFailed: true } });
    renderJoin();
    await submit("Create account");
    expect(await screen.findByText(/couldn't be added yet/)).toBeInTheDocument();
  });

  test("a failed sign-in says so, and the guest can still play", async () => {
    vi.mocked(signIn).mockResolvedValue({ kind: "rate-limited" });
    renderJoin();
    await submit("Sign in");
    expect(await screen.findByText("Too many tries. Wait a few minutes and try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    fireEvent.click(await step());
    expect(screen.getByLabelText("What's your name?")).toBeInTheDocument();
  });

  test("signed out unexpectedly, found while loading: leads with Sign in; a guest keeps the notice", async () => {
    vi.mocked(getUserId).mockImplementation(async () => {
      setSignedOutNotice(true);
      return "me";
    });
    renderJoin();
    expect(await screen.findByText("You've been signed out")).toBeInTheDocument();
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names.indexOf("Sign in")).toBeLessThan(names.indexOf("Create account"));
    fireEvent.click(await step());
    expect(signedOutNotice()).toBe(true);
  });
});
