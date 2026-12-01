import { Stack } from "@mantine/core";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { currentAccount, looksLikeEmail } from "../lib/account";
import {
  ADMIN_ERROR_TEXT,
  type AppAdmin,
  type AppAdminCandidate,
  type AppAdminProblem,
  appAdmins,
  environmentName,
  grantAppAdmin,
  lookupAccount,
  removeAppAdmin,
  rotateCurrentHostCode,
} from "../lib/admin";
import { EmptyState, Field, GroupList, Hint, MenuButton, MenuScreen, MenuSheet, Row, Spinner } from "../ui/menu";
import { Toast } from "../ui/Toast";
import { AMBER, QUIET, RED, SOFT, SURFACE } from "../ui/tokens";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; people: AppAdmin[] }
  | { kind: "error"; reason: "rate-limited" | "unreachable" };

const PROBLEM_TEXT: Record<AppAdminProblem | "rate-limited" | "unreachable", string> = {
  ...ADMIN_ERROR_TEXT,
  "no-account": "No account with that email. They need to create one first.",
  "already-admin": "That account is already an admin.",
  "account-changed": "That account has changed. Check it again.",
};

const nameOf = (person: { name: string | null }) => person.name ?? "No name";

/** Nov 30, in this device's time zone. */
function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function addedLine(person: AppAdmin): string {
  return `Added ${day(person.addedAt)} by ${person.addedBy ? nameOf(person.addedBy) : "a deleted account"}`;
}

/**
 * /admin/people: who has the app's Admin screen, for grantors only (private access feature
 * brief, "Granting admin access in the app"). The phone may be mirrored to the TV, so emails
 * appear only in the add and remove sheets.
 */
export function AppAdmins() {
  const navigate = useNavigate();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AppAdmin | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // No longer a grantor: the Admin screen, which sends anyone but an admin Home.
  const gone = useCallback(() => navigate("/admin", { replace: true }), [navigate]);

  const fetchPeople = useCallback(async () => {
    const result = await appAdmins();
    if (result.ok) setLoad({ kind: "ready", people: result.data });
    else if (result.reason === "gone") gone();
    else setLoad({ kind: "error", reason: result.reason });
  }, [gone]);

  // Grantors only: anyone else leaves without touching the admin api.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void currentAccount().then((a) => {
      if (a?.kind !== "signed-in" || !a.isAdmin) navigate("/", { replace: true });
      else if (a.adminLevel !== "grantor") gone();
      else void fetchPeople();
    });
  }, [navigate, gone, fetchPeople]);

  const closeToast = useCallback(() => setToast(null), []);

  function added(person: AppAdmin) {
    setAdding(false);
    setLoad((l) =>
      l.kind === "ready"
        ? { kind: "ready", people: [person, ...l.people.filter((p) => p.userId !== person.userId)] }
        : l,
    );
    setToast(`${nameOf(person)} is an admin now`);
  }

  function removed(userId: string) {
    setLoad((l) => (l.kind === "ready" ? { kind: "ready", people: l.people.filter((p) => p.userId !== userId) } : l));
  }

  return (
    <MenuScreen title="App admins" back={{ label: "Admin", to: "/admin" }}>
      <EnvironmentLine margin="-10px 20px 16px" />
      {load.kind === "loading" && (
        <div style={{ display: "grid", placeItems: "center", padding: 48, color: QUIET }}>
          <Spinner size={24} />
        </div>
      )}
      {load.kind === "error" && (
        <EmptyState
          icon="warn"
          tint={AMBER}
          title="Couldn't load the app admins"
          action={
            <MenuButton kind="secondary" onClick={() => void fetchPeople()}>
              Try again
            </MenuButton>
          }
        >
          {ADMIN_ERROR_TEXT[load.reason]}
        </EmptyState>
      )}
      {load.kind === "ready" && (
        <Stack gap={14} style={{ padding: "0 16px" }}>
          <p style={{ color: QUIET, fontSize: 15, margin: "0 4px" }}>
            They can see and rotate the host code. Nothing else.
          </p>
          <MenuButton full onClick={() => setAdding(true)}>
            Add an admin
          </MenuButton>
          {load.people.length === 0 ? (
            <p style={{ color: QUIET, fontSize: 15, textAlign: "center", margin: "12px 0" }}>No app admins yet.</p>
          ) : (
            <GroupList inset={false}>
              {load.people.map((person) => (
                <Row
                  key={person.userId}
                  title={nameOf(person)}
                  sub={addedLine(person)}
                  onClick={() => setRemoving(person)}
                />
              ))}
            </GroupList>
          )}
        </Stack>
      )}
      {adding && <AddSheet onClose={() => setAdding(false)} onAdded={added} onGone={gone} />}
      {removing && (
        <RemoveSheet
          person={removing}
          onClose={() => setRemoving(null)}
          onRemoved={removed}
          onRotated={() => {
            setRemoving(null);
            setToast("Host code rotated");
          }}
          onGone={gone}
        />
      )}
      <Toast message={toast} onClose={closeToast} />
    </MenuScreen>
  );
}

function EnvironmentLine({ margin }: { margin: string }) {
  const environment = environmentName(window.location.hostname);
  return (
    <p style={{ margin, fontWeight: 700, fontSize: 14, color: environment === "Production" ? RED : SOFT }}>
      {environment}
    </p>
  );
}

/** The email, then the account it belongs to. Closing it forgets both. */
function AddSheet({
  onClose,
  onAdded,
  onGone,
}: {
  onClose: () => void;
  onAdded: (person: AppAdmin) => void;
  onGone: () => void;
}) {
  const [email, setEmail] = useState("");
  const [candidate, setCandidate] = useState<AppAdminCandidate | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check(event: FormEvent) {
    event.preventDefault();
    if (busy || !looksLikeEmail(email)) return;
    setBusy(true);
    setProblem(null);
    const result = await lookupAccount(email.trim());
    setBusy(false);
    if (result.ok) setCandidate(result.data);
    else if (result.reason === "gone") onGone();
    else setProblem(PROBLEM_TEXT[result.reason]);
  }

  async function grant(checked: AppAdminCandidate) {
    setBusy(true);
    setProblem(null);
    const result = await grantAppAdmin(checked);
    setBusy(false);
    if (result.ok) {
      onAdded(result.data);
      return;
    }
    if (result.reason === "gone") {
      onGone();
      return;
    }
    setProblem(PROBLEM_TEXT[result.reason]);
    if (result.reason === "account-changed" || result.reason === "already-admin") setCandidate(null);
  }

  // A request under way finishes before the sheet can close, so its answer is never missed.
  const close = () => {
    if (!busy) onClose();
  };

  if (!candidate) {
    return (
      <MenuSheet opened onClose={close} title="Add an admin">
        <form onSubmit={(event) => void check(event)}>
          <Stack gap={14}>
            <Field
              label="What's the email on their account?"
              type="email"
              value={email}
              onChange={(value) => {
                setEmail(value);
                setProblem(null);
              }}
              error={problem}
              maxLength={254}
              autoComplete="off"
              icon="mail"
              autoFocus
            />
            <MenuButton full type="submit" loading={busy} disabled={!looksLikeEmail(email)}>
              Continue
            </MenuButton>
            <MenuButton full kind="ghost" onClick={close}>
              Cancel
            </MenuButton>
          </Stack>
        </form>
      </MenuSheet>
    );
  }

  const created = new Date(candidate.createdAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return (
    <MenuSheet opened onClose={close} title="Is this the right person?">
      <Stack gap={14}>
        <EnvironmentLine margin="-12px 0 0" />
        <div style={{ borderRadius: 22, padding: "16px 18px", overflowWrap: "anywhere", ...SURFACE }}>
          <div style={{ fontSize: 20, fontWeight: 650 }}>{nameOf(candidate)}</div>
          <div style={{ color: SOFT, fontSize: 15, marginTop: 4 }}>Account created {created}</div>
          <div style={{ color: QUIET, fontSize: 15, marginTop: 4 }}>{candidate.email}</div>
        </div>
        <p style={{ color: QUIET, fontSize: 15, margin: 0, lineHeight: 1.45 }}>
          Anyone can sign up with any email. Ask them if you're not sure.
        </p>
        <p style={{ color: QUIET, fontSize: 15, margin: 0, lineHeight: 1.45 }}>
          They'll be able to see and rotate the host code.
        </p>
        {problem && (
          <Hint icon="warn" color={RED}>
            {problem}
          </Hint>
        )}
        <MenuButton full loading={busy} onClick={() => void grant(candidate)}>
          Give admin access
        </MenuButton>
        <MenuButton
          full
          kind="ghost"
          disabled={busy}
          onClick={() => {
            setCandidate(null);
            setProblem(null);
          }}
        >
          Not them
        </MenuButton>
      </Stack>
    </MenuSheet>
  );
}

/** Confirms, then offers to rotate the code they may have seen. */
function RemoveSheet({
  person,
  onClose,
  onRemoved,
  onRotated,
  onGone,
}: {
  person: AppAdmin;
  onClose: () => void;
  onRemoved: (userId: string) => void;
  onRotated: () => void;
  onGone: () => void;
}) {
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = nameOf(person);

  async function remove() {
    setBusy(true);
    setProblem(null);
    const result = await removeAppAdmin(person.userId);
    setBusy(false);
    if (result.ok) {
      onRemoved(person.userId);
      setDone(true);
    } else if (result.reason === "gone") onGone();
    else setProblem(PROBLEM_TEXT[result.reason]);
  }

  async function rotate() {
    setBusy(true);
    setProblem(null);
    const result = await rotateCurrentHostCode();
    setBusy(false);
    if (result.ok) onRotated();
    else if (result.reason === "gone") onGone();
    else setProblem(PROBLEM_TEXT[result.reason]);
  }

  const close = () => {
    if (!busy) onClose();
  };
  const error = problem && (
    <Hint icon="warn" color={RED}>
      {problem}
    </Hint>
  );

  if (done) {
    return (
      <MenuSheet
        opened
        onClose={close}
        title={`${name} isn't an admin now`}
        description="They may have seen the current host code."
        centered={{ icon: "key" }}
      >
        <Stack gap={10}>
          {error}
          <MenuButton full kind="danger-solid" loading={busy} onClick={() => void rotate()}>
            Rotate the host code
          </MenuButton>
          <MenuButton full kind="ghost" onClick={close}>
            Done
          </MenuButton>
        </Stack>
      </MenuSheet>
    );
  }

  return (
    <MenuSheet
      opened
      onClose={close}
      title={`Remove admin access for ${name}?`}
      description={
        <>
          <span style={{ display: "block", overflowWrap: "anywhere" }}>{person.email}</span>
          <span style={{ display: "block", marginBottom: 10 }}>{addedLine(person)}</span>
          They may have seen the current host code, and they keep any host access.
        </>
      }
      centered={{ icon: "key", danger: true }}
    >
      <Stack gap={10}>
        {error}
        <MenuButton full kind="danger-solid" loading={busy} onClick={() => void remove()}>
          Remove
        </MenuButton>
        <MenuButton full kind="ghost" onClick={close}>
          Cancel
        </MenuButton>
      </Stack>
    </MenuSheet>
  );
}
