import { Alert, Anchor, Button, Center, Container, Group, Loader, Stack, Text, TextInput, Title } from "@mantine/core";
import type { ClientMessage } from "@schmegettes/shared";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { MicGate } from "../game/MicGate";
import { PlayerGame } from "../game/PlayerGame";
import { currentAccount, type SignedIn, setAccountName, signInMessage } from "../lib/account";
import { markGamePlayed } from "../lib/accountFlags";
import { getPrefillName, isValidName, MAX_NAME, setLastName } from "../lib/displayName";
import { money } from "../lib/money";
import { type RoomState, useRoom } from "../lib/room";
import { joinRoom, lookUpCurrentRoom, type RoomJoin, type RoomProblem, roomByCode } from "../lib/rooms";
import { onMicPermissionChange } from "../lib/speech";
import { getUserId } from "../lib/supabase";
import { AccountStep } from "../ui/AccountStep";
import { GoldButton } from "../ui/GoldButton";
import { answering, HomeButton, inGame } from "../ui/HomeButton";
import { Toast } from "../ui/Toast";
import { DISPLAY, PHONE_BG, SOFT } from "../ui/tokens";

export const JOIN_ERRORS: Record<RoomProblem, string> = {
  "room-not-found": "No room with that code.",
  "room-full": "This room is full.",
  "game-started": "This game has already started.",
  "invalid-name": "Names are 1 to 20 characters.",
  "not-a-host": "Hosting is invite-only.",
  "rate-limited": "Too many tries. Wait a minute and try again.",
  "not-in-game": "This game is being resumed. Only its players can join.",
  "not-the-host": "Couldn't join. Try again.",
  "not-resumable": "Couldn't join. Try again.",
  error: "Couldn't join. Try again.",
};

type Stage =
  | { kind: "checking" }
  | { kind: "mic" }
  | { kind: "account" }
  | { kind: "name" }
  | { kind: "rejoin"; room: RoomJoin; userId: string }
  | { kind: "joined"; room: RoomJoin; userId: string };

/**
 * Whether to offer this player an account on the way in (accounts feature brief, "Signing in
 * while joining"). Signing in deletes the guest, its place in any room, and any lobby it hosts,
 * so a guest who is in a room, or might be, isn't asked. A resume invite counts: it's reported
 * ahead of a lobby the guest may also be in.
 */
async function offersAccount(): Promise<boolean> {
  const account = await currentAccount();
  if (account?.kind !== "guest") return false;
  const current = await lookUpCurrentRoom();
  return current.ok && current.room === null;
}

/**
 * /join/:code: a phone joins a room. The microphone comes first: nobody is added to the room
 * until it's allowed. Then a guest is offered an account, then the name. A member who reloads
 * goes back in, through the microphone screen again if the browser asks again (iPhone Safari
 * does on each visit).
 */
export function JoinRoom() {
  const { code = "" } = useParams();
  // From Home's "resuming your game" card: the seat and name come from the game, so no prompt.
  const [params] = useSearchParams();
  const resuming = params.get("resume") === "1";
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>({ kind: "checking" });
  const [name, setName] = useState(getPrefillName);
  const [joining, setJoining] = useState(false);
  const [problem, setProblem] = useState<RoomProblem | null>(null);
  // A guest who gets the account step; false again once signed in, or in a room after all.
  const [offered, setOffered] = useState(false);
  const [goingBack, setGoingBack] = useState(false);
  // Signed in to an account with no name yet: the name they join with becomes its name.
  const [needsName, setNeedsName] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let live = true;
    void (async () => {
      // First: it makes a guest of a new device, and notices a lost account.
      const userId = await getUserId().catch(() => "");
      const result = await roomByCode(code);
      const offer = !result.ok && !resuming && userId !== "" && (await offersAccount());
      if (!live) return;
      setOffered(offer);
      if (!result.ok) setStage({ kind: "mic" });
      else if (result.data.room.hostUserId === userId) setStage({ kind: "joined", room: result.data, userId });
      else setStage({ kind: "rejoin", room: result.data, userId });
    })();
    return () => {
      live = false;
    };
  }, [code, resuming]);

  // A resume invite: straight into the seat (the name comes from the game).
  const takeSeat = useCallback(async () => {
    const [joined, userId] = await Promise.all([
      joinRoom(code, getPrefillName() || "Player"),
      getUserId().catch(() => ""),
    ]);
    if (joined.ok) {
      setStage({ kind: "joined", room: joined.data, userId });
      return;
    }
    setName(getPrefillName());
    setProblem(joined.problem);
    setStage({ kind: "name" });
  }, [code]);

  // After the microphone. Stable while it's on screen: MicGate runs it again if it changes.
  const afterMic = useCallback(() => {
    if (resuming) void takeSeat();
    else setStage({ kind: offered ? "account" : "name" });
  }, [resuming, offered, takeSeat]);

  // Signed in on the way in: this may be a different player, who may already have a seat here.
  async function signedIn(result: SignedIn, created: boolean) {
    setToast(created && !result.mergeFailed ? "Account created." : signInMessage(result, false));
    setOffered(false);
    setNeedsName(result.needsName);
    setProblem(null);
    setStage({ kind: "checking" });
    const [found, userId] = await Promise.all([roomByCode(code), getUserId().catch(() => "")]);
    if (found.ok) {
      setStage({ kind: "joined", room: found.data, userId });
      return;
    }
    const current = await lookUpCurrentRoom();
    if (current.ok && current.room?.kind === "resume_invite" && current.room.code === code.toUpperCase()) {
      await takeSeat();
      return;
    }
    setName(getPrefillName());
    setStage({ kind: "name" });
  }

  // Back to the account step, unless the guest is in a room by now: a Join whose answer was lost
  // may have worked, and signing in would give that seat up. Join again returns it.
  async function back() {
    setGoingBack(true);
    const still = await offersAccount();
    setGoingBack(false);
    setOffered(still);
    if (!still) return;
    setProblem(null);
    setStage({ kind: "account" });
  }

  async function join(event: { preventDefault(): void }) {
    event.preventDefault();
    if (joining || goingBack || !isValidName(name)) return;
    setJoining(true);
    setProblem(null);
    // Never waited for: the account's name doesn't hold up joining. Not saved? Join tries again.
    if (needsName) void setAccountName(name).then((saved) => saved && setNeedsName(false));
    const [result, userId] = await Promise.all([joinRoom(code, name.trim()), getUserId().catch(() => "")]);
    setJoining(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setLastName(name);
    setStage({ kind: "joined", room: result.data, userId });
  }

  const toasted = (screen: ReactNode) => (
    <>
      {screen}
      <Toast message={toast} onClose={closeToast} />
    </>
  );

  if (stage.kind === "checking")
    return toasted(
      <Centered>
        <Loader />
      </Centered>,
    );
  if (stage.kind === "joined") return toasted(<ConnectedPlayer room={stage.room} userId={stage.userId} />);
  if (stage.kind === "account") {
    return toasted(<AccountStep code={code} onSignedIn={signedIn} onGuest={() => setStage({ kind: "name" })} />);
  }
  if (stage.kind === "mic" || stage.kind === "rejoin") {
    return toasted(
      <Centered>
        <MicGate
          onGranted={stage.kind === "mic" ? afterMic : () => setStage({ ...stage, kind: "joined" })}
          onLeave={() => navigate("/")}
        />
      </Centered>,
    );
  }

  return toasted(
    <div style={{ minHeight: "100dvh", background: PHONE_BG, color: "#fff" }}>
      <HomeButton floating />
      <Container size="xs" py={48}>
        <form onSubmit={join}>
          <Stack>
            <Text size="xs" fw={700} c="#d6a3c8" style={{ letterSpacing: ".14em" }}>
              ROOM {code}
            </Text>
            <Title order={2} ff={DISPLAY} fw={600} fz={34}>
              Join {code}
            </Title>
            <Text size="sm" c={SOFT}>
              Your name is how you'll show up on the TV.
            </Text>
            {problem && <Alert color="red">{JOIN_ERRORS[problem]}</Alert>}
            {problem === "room-not-found" && (
              <Anchor component={Link} to="/join">
                Try another code
              </Anchor>
            )}
            <TextInput
              label="What's your name?"
              size="lg"
              data-autofocus
              maxLength={MAX_NAME}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            {needsName && (
              <Text size="sm" c={SOFT}>
                This will be your account name too.
              </Text>
            )}
            <GoldButton type="submit" size="lg" loading={joining} disabled={goingBack || !isValidName(name)}>
              Join
            </GoldButton>
            {offered && (
              <Button variant="subtle" color="mauve.1" disabled={joining} loading={goingBack} onClick={back}>
                ‹ Back
              </Button>
            )}
          </Stack>
        </form>
      </Container>
    </div>,
  );
}

function ConnectedPlayer({ room, userId }: { room: RoomJoin; userId: string }) {
  const navigate = useNavigate();
  const isHost = room.room.hostUserId === userId;
  // Microphone turned off mid-game: the phone drops its socket (the TV shows the player
  // "(reconnecting)") until it's allowed again.
  const [micLost, setMicLost] = useState(false);
  useEffect(() => (isHost ? undefined : onMicPermissionChange((s) => setMicLost(s === "denied"))), [isHost]);
  const micBack = useCallback(() => setMicLost(false), []);
  // The host's device is the TV; it never connects here as a player.
  const { state, send, leave } = useRoom(isHost || micLost ? null : room.gameSocketUrl, room.room.hostUserId);
  if (micLost && !isHost) {
    return (
      <Centered>
        <MicGate
          onGranted={micBack}
          onLeave={() => {
            leave();
            navigate("/");
          }}
        />
      </Centered>
    );
  }
  if (isHost) {
    return (
      <Centered>
        <Text>You're hosting this room.</Text>
        <Anchor component={Link} to={`/host/${room.room.code}`}>
          Open the host screen
        </Anchor>
      </Centered>
    );
  }
  return (
    <PlayerView
      state={state}
      userId={userId}
      send={send}
      onLeave={() => {
        leave();
        navigate("/");
      }}
    />
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <Center mih="100dvh" p="md" style={{ background: PHONE_BG, color: "#fff" }}>
      <HomeButton floating />
      <Stack align="center" ta="center">
        {children}
      </Stack>
    </Center>
  );
}

export function PlayerView({
  state,
  userId,
  send,
  onLeave,
}: {
  state: RoomState;
  userId: string;
  send: (message: ClientMessage) => void;
  onLeave: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const me = state.players.find((p) => p.userId === userId);
  const finishedAsContestant = state.phase === "finished" && me?.role === "contestant";
  // Home steps away without leaving: the seat stays and Home offers Rejoin.
  const home = <HomeButton confirm={inGame(state) ? "contestant" : undefined} disabled={answering(state, userId)} />;

  // A contestant who finished a game is offered "Save your games" back on Home (guests only).
  useEffect(() => {
    if (finishedAsContestant) markGamePlayed();
  }, [finishedAsContestant]);

  if (state.connection === "closed") {
    return (
      <Centered>
        <Title order={2} ff={DISPLAY} fw={600}>
          {state.replaced ? "You're playing on another device." : "This room has closed."}
        </Title>
        <Anchor component={Link} to="/">
          Back to home
        </Anchor>
      </Centered>
    );
  }
  if (state.connection === "connecting")
    return (
      <Centered>
        <Loader />
      </Centered>
    );
  if (state.phase === "building_board") {
    const shuffling = (
      <Stack align="center" ta="center">
        <Shuffle />
        <Title order={2} ff={DISPLAY} fw={600}>
          Shuffling a fresh board…
        </Title>
      </Stack>
    );
    return <PlayerGame state={state} userId={userId} send={send} lobby={shuffling} home={home} />;
  }
  if (state.phase !== "lobby") {
    return <PlayerGame state={state} userId={userId} send={send} onLeave={onLeave} home={home} />;
  }

  function saveName() {
    if (!isValidName(name)) return;
    setLastName(name);
    send({ type: "set_display_name", displayName: name.trim() });
    setEditing(false);
  }

  // The buzzer is on screen from here on; in the lobby a tap only animates it.
  const lobby = (
    <Stack gap="md">
      {state.connection === "reconnecting" && <Alert color="yellow">Reconnecting…</Alert>}
      {state.error?.code === "invalid_name" && <Alert color="red">Names are 1 to 20 characters.</Alert>}
      <div>
        {state.rematch && (
          <Text c="green.4" fw={800} size="xs" style={{ letterSpacing: ".14em" }}>
            REMATCH
          </Text>
        )}
        <Title order={2} ff={DISPLAY} fw={500} fz={32} lh={1.1}>
          {state.resume
            ? `You're back, ${me?.displayName ?? "…"}. ${money(state.resume.players.find((p) => p.userId === userId)?.score ?? 0)}`
            : `You're in, ${me?.displayName ?? "…"}.`}
        </Title>
        <Text size="sm" c={SOFT} mt={6}>
          {state.rematch
            ? `Same room, fresh board. Waiting for ${state.hostDisplayName} to start.`
            : "Look for your name on the TV."}
        </Text>
      </div>
      {editing ? (
        <Group>
          <TextInput
            aria-label="Your name"
            maxLength={MAX_NAME}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && saveName()}
          />
          <Button onClick={saveName} disabled={!isValidName(name)}>
            Save
          </Button>
        </Group>
      ) : (
        <Group grow>
          <Button
            variant="light"
            onClick={() => {
              setName(me?.displayName ?? "");
              setEditing(true);
            }}
          >
            Edit name
          </Button>
          <Button variant="subtle" color="red" onClick={onLeave}>
            Leave
          </Button>
        </Group>
      )}
    </Stack>
  );
  return <PlayerGame state={state} userId={userId} send={send} lobby={lobby} home={home} />;
}

/** Six board cells flipping while the board is built. */
export function Shuffle() {
  return (
    <div aria-hidden style={{ display: "flex", gap: 5, perspective: 300 }}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div
          key={i}
          className="sg-flip"
          style={{
            width: 36,
            height: 48,
            borderRadius: 4,
            background: "var(--mantine-color-mauve-9)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,.22), inset 0 -3px 0 rgba(0,0,0,.35)",
            animationDelay: `${i * 110}ms`,
          }}
        />
      ))}
    </div>
  );
}
