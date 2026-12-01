import { beforeEach, expect, test, vi } from "vitest";
import { appAdmins, grantAppAdmin, lookupAccount, removeAppAdmin, rotateCurrentHostCode } from "./admin";
import { api } from "./api";

vi.mock("./api", () => ({ api: { GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() } }));

const answer = (status: number, data?: unknown, kind?: string) =>
  ({
    data,
    error: kind ? { type: `https://schmegettes.dev/problems/${kind}`, title: kind, status } : undefined,
    response: { status },
  }) as never;

const candidate = { userId: "u1", name: "Sam", email: "sam@example.com", createdAt: "2026-11-12T12:00:00Z" };

beforeEach(() => {
  vi.mocked(api.GET).mockReset();
  vi.mocked(api.POST).mockReset();
  vi.mocked(api.DELETE).mockReset();
});

test.each([
  [422, "no-account", "no-account"],
  [409, "already-admin", "already-admin"],
  [409, "account-changed", "account-changed"],
  [404, "not-found", "gone"],
  [429, "rate-limited", "rate-limited"],
  [500, "internal", "unreachable"],
])("%i %s → %s", async (status, kind, reason) => {
  vi.mocked(api.POST).mockResolvedValue(answer(status, undefined, kind));
  expect(await lookupAccount("sam@example.com")).toEqual({ ok: false, reason });
  expect(await grantAppAdmin(candidate)).toEqual({ ok: false, reason });
});

test("an email is only ever in a body", async () => {
  vi.mocked(api.POST).mockResolvedValue(answer(200, candidate));
  await lookupAccount("sam@example.com");
  await grantAppAdmin(candidate);
  expect(api.POST).toHaveBeenNthCalledWith(1, "/v1/admin/app-admins/lookup", { body: { email: "sam@example.com" } });
  expect(api.POST).toHaveBeenNthCalledWith(2, "/v1/admin/app-admins", {
    body: { userId: "u1", email: "sam@example.com" },
  });
});

test("list and remove", async () => {
  vi.mocked(api.GET).mockResolvedValue(answer(200, { appAdmins: [] }));
  expect(await appAdmins()).toEqual({ ok: true, data: [] });
  vi.mocked(api.DELETE).mockResolvedValueOnce(answer(204)).mockResolvedValueOnce(answer(404));
  expect(await removeAppAdmin("u1")).toEqual({ ok: true, data: null });
  expect(await removeAppAdmin("u1")).toEqual({ ok: false, reason: "gone" });
});

test("no connection", async () => {
  const offline = new TypeError("Failed to fetch");
  vi.mocked(api.GET).mockRejectedValue(offline);
  vi.mocked(api.POST).mockRejectedValue(offline);
  vi.mocked(api.DELETE).mockRejectedValue(offline);
  for (const result of [
    await appAdmins(),
    await lookupAccount("x"),
    await grantAppAdmin(candidate),
    await removeAppAdmin("u1"),
    await rotateCurrentHostCode(),
  ]) {
    expect(result).toEqual({ ok: false, reason: "unreachable" });
  }
});

test("rotating retires the code that is current now", async () => {
  vi.mocked(api.GET).mockResolvedValue(answer(200, { code: "K7RXM2PQ" }));
  vi.mocked(api.POST).mockResolvedValue(answer(200, { code: "ABCDEFGH" }));
  expect(await rotateCurrentHostCode()).toEqual({ ok: true, data: { code: "ABCDEFGH" } });
  expect(api.POST).toHaveBeenCalledWith("/v1/admin/host-code/rotate", { body: { expectedCode: "K7RXM2PQ" } });
});
