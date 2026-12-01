import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { type AdminLevel, currentAccount } from "../lib/account";
import {
  type AppAdmin,
  type AppAdminCandidate,
  appAdmins,
  grantAppAdmin,
  lookupAccount,
  removeAppAdmin,
  rotateCurrentHostCode,
} from "../lib/admin";
import { AppAdmins } from "./AppAdmins";

vi.mock("../lib/account", async (original) => ({
  ...(await original<typeof import("../lib/account")>()),
  currentAccount: vi.fn(),
}));
vi.mock("../lib/admin", async (original) => ({
  ...(await original<typeof import("../lib/admin")>()),
  appAdmins: vi.fn(),
  lookupAccount: vi.fn(),
  grantAppAdmin: vi.fn(),
  removeAppAdmin: vi.fn(),
  rotateCurrentHostCode: vi.fn(),
}));

const sam: AppAdmin = {
  userId: "22222222-2222-4222-8222-222222222222",
  name: "Sam",
  email: "sam@example.com",
  addedAt: "2026-11-30T12:00:00Z",
  addedBy: { name: "Alex" },
};
const nameless: AppAdmin = {
  ...sam,
  userId: "33333333-3333-4333-8333-333333333333",
  name: null,
  email: "pat@example.com",
  addedBy: null,
};
const priya: AppAdminCandidate = {
  userId: "44444444-4444-4444-8444-444444444444",
  name: "Priya",
  email: "priya@example.com",
  createdAt: "2026-11-12T12:00:00Z",
};

function show() {
  render(
    <MantineProvider>
      <MemoryRouter initialEntries={["/admin/people"]}>
        <Routes>
          <Route path="/admin/people" element={<AppAdmins />} />
          <Route path="/admin" element={<p>admin screen</p>} />
          <Route path="/" element={<p>home screen</p>} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
}

const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

async function typeEmail(email: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Add an admin" }));
  fireEvent.change(screen.getByLabelText("What's the email on their account?"), { target: { value: email } });
}

async function toCheck() {
  await typeEmail("Priya@example.com");
  await click("Continue");
}

async function toRemove() {
  fireEvent.click(await screen.findByRole("button", { name: "Sam" }));
}

beforeEach(() => {
  vi.mocked(currentAccount)
    .mockReset()
    .mockResolvedValue({ kind: "signed-in", name: "w", isAdmin: true, adminLevel: "grantor" });
  vi.mocked(appAdmins)
    .mockReset()
    .mockResolvedValue({ ok: true, data: [sam, nameless] });
  vi.mocked(lookupAccount).mockReset().mockResolvedValue({ ok: true, data: priya });
  vi.mocked(grantAppAdmin)
    .mockReset()
    .mockResolvedValue({ ok: true, data: { ...sam, userId: priya.userId, name: "Priya", email: priya.email } });
  vi.mocked(removeAppAdmin).mockReset().mockResolvedValue({ ok: true, data: null });
  vi.mocked(rotateCurrentHostCode).mockReset();
});

test.each<[string, { isAdmin?: boolean; adminLevel?: AdminLevel } | null, string]>([
  ["a guest", null, "home screen"],
  ["a player", {}, "home screen"],
  ["an app admin", { isAdmin: true, adminLevel: "app" }, "admin screen"],
  ["a full admin", { isAdmin: true, adminLevel: "full" }, "admin screen"],
  ["an admin with no level sent", { isAdmin: true }, "admin screen"],
])("%s leaves without an admin call", async (_, account, where) => {
  vi.mocked(currentAccount).mockResolvedValue(
    account ? { kind: "signed-in", name: "d", ...account } : { kind: "guest" },
  );
  show();
  expect(await screen.findByText(where)).toBeInTheDocument();
  expect(appAdmins).not.toHaveBeenCalled();
});

test("the list shows names and who added them, never an email", async () => {
  show();
  const row = await screen.findByRole("button", { name: "Sam" });
  expect(row).toHaveTextContent("Added Nov 30 by Alex");
  expect(screen.getByRole("button", { name: "No name" })).toHaveTextContent("Added Nov 30 by a deleted account");
  expect(document.body.innerHTML).not.toContain("example.com");
});

test("nobody yet", async () => {
  vi.mocked(appAdmins).mockResolvedValue({ ok: true, data: [] });
  show();
  expect(await screen.findByText("No app admins yet.")).toBeInTheDocument();
});

test("couldn't load: Try again", async () => {
  vi.mocked(appAdmins)
    .mockResolvedValueOnce({ ok: false, reason: "unreachable" })
    .mockResolvedValueOnce({ ok: true, data: [sam] });
  show();
  expect(await screen.findByText("Couldn't load the app admins")).toBeInTheDocument();
  await click("Try again");
  expect(await screen.findByRole("button", { name: "Sam" })).toBeInTheDocument();
});

test("add: the email, the check, then they're at the top of the list", async () => {
  show();
  await typeEmail("priya");
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  await click("Cancel");
  await toCheck();
  expect(lookupAccount).toHaveBeenCalledWith("Priya@example.com");
  const sheet = screen.getByRole("dialog", { name: "Is this the right person?" });
  expect(sheet).toHaveTextContent("Priya");
  expect(sheet).toHaveTextContent("Account created Nov 12, 2026");
  expect(sheet).toHaveTextContent("priya@example.com");
  expect(grantAppAdmin).not.toHaveBeenCalled();
  await click("Give admin access");
  expect(grantAppAdmin).toHaveBeenCalledWith(priya);
  expect(screen.getByText("Priya is an admin now")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /^(Priya|Sam|No name)$/ })[0]).toHaveTextContent("Priya");
  expect(document.body.innerHTML).not.toContain("example.com");
});

test("Not them goes back with the email kept; closing the sheet forgets it", async () => {
  show();
  await toCheck();
  await click("Not them");
  expect(screen.getByLabelText("What's the email on their account?")).toHaveValue("Priya@example.com");
  await click("Cancel");
  fireEvent.click(screen.getByRole("button", { name: "Add an admin" }));
  expect(screen.getByLabelText("What's the email on their account?")).toHaveValue("");
  expect(grantAppAdmin).not.toHaveBeenCalled();
});

test.each([
  ["no-account", "No account with that email. They need to create one first."],
  ["already-admin", "That account is already an admin."],
  ["rate-limited", "Too many tries. Wait a minute and try again."],
  ["unreachable", "Check your connection, then try again."],
] as const)("lookup: %s keeps the email", async (reason, text) => {
  vi.mocked(lookupAccount).mockResolvedValue({ ok: false, reason });
  show();
  await toCheck();
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.getByLabelText("What's the email on their account?")).toHaveValue("Priya@example.com");
});

test.each([
  ["account-changed", "That account has changed. Check it again."],
  ["already-admin", "That account is already an admin."],
] as const)("grant: %s goes back to the email", async (reason, text) => {
  vi.mocked(grantAppAdmin).mockResolvedValue({ ok: false, reason });
  show();
  await toCheck();
  await click("Give admin access");
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.getByLabelText("What's the email on their account?")).toHaveValue("Priya@example.com");
});

test("grant: a lost answer stays on the check, and trying again works", async () => {
  vi.mocked(grantAppAdmin).mockResolvedValueOnce({ ok: false, reason: "unreachable" });
  show();
  await toCheck();
  await click("Give admin access");
  expect(screen.getByText("Check your connection, then try again.")).toBeInTheDocument();
  await click("Give admin access");
  expect(screen.getByText("Priya is an admin now")).toBeInTheDocument();
});

test("remove, then rotate without a second question", async () => {
  vi.mocked(rotateCurrentHostCode)
    .mockResolvedValueOnce({ ok: false, reason: "unreachable" })
    .mockResolvedValueOnce({
      ok: true,
      data: {
        code: "K7RXM2PQ",
        currentStartedAt: sam.addedAt,
        rotatesAt: sam.addedAt,
        previousValidUntil: null,
        serverTime: sam.addedAt,
      },
    });
  show();
  await toRemove();
  const sheet = screen.getByRole("dialog", { name: "Remove admin access for Sam?" });
  expect(sheet).toHaveTextContent("sam@example.com");
  expect(sheet).toHaveTextContent("Added Nov 30 by Alex");
  expect(removeAppAdmin).not.toHaveBeenCalled();
  await click("Remove");
  expect(removeAppAdmin).toHaveBeenCalledWith(sam.userId);
  expect(screen.queryByRole("button", { name: "Sam" })).not.toBeInTheDocument();
  expect(rotateCurrentHostCode).not.toHaveBeenCalled();
  await click("Rotate the host code");
  expect(screen.getByText("Check your connection, then try again.")).toBeInTheDocument();
  await click("Rotate the host code");
  expect(screen.getByText("Host code rotated")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("K7RX");
});

test("remove: Done leaves the code alone", async () => {
  show();
  await toRemove();
  await click("Remove");
  await click("Done");
  expect(rotateCurrentHostCode).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("remove: a lost answer keeps them, and trying again works", async () => {
  vi.mocked(removeAppAdmin).mockResolvedValueOnce({ ok: false, reason: "unreachable" });
  show();
  await toRemove();
  await click("Remove");
  const sheet = within(screen.getByRole("dialog"));
  expect(sheet.getByText("Check your connection, then try again.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sam" })).toBeInTheDocument();
  await click("Remove");
  expect(screen.getByRole("button", { name: "Rotate the host code" })).toBeInTheDocument();
});

test("no longer a grantor: every action goes to the Admin screen", async () => {
  vi.mocked(lookupAccount).mockResolvedValue({ ok: false, reason: "gone" });
  show();
  await toCheck();
  expect(screen.getByText("admin screen")).toBeInTheDocument();
});

test("no longer a grantor: granting and removing too", async () => {
  vi.mocked(grantAppAdmin).mockResolvedValue({ ok: false, reason: "gone" });
  show();
  await toCheck();
  await click("Give admin access");
  expect(screen.getByText("admin screen")).toBeInTheDocument();
});

test("no longer a grantor: removing", async () => {
  vi.mocked(removeAppAdmin).mockResolvedValue({ ok: false, reason: "gone" });
  show();
  await toRemove();
  await click("Remove");
  expect(screen.getByText("admin screen")).toBeInTheDocument();
});

test("no longer an admin when it loads", async () => {
  vi.mocked(appAdmins).mockResolvedValue({ ok: false, reason: "gone" });
  show();
  expect(await screen.findByText("admin screen")).toBeInTheDocument();
});
