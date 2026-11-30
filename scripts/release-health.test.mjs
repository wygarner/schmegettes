// Run with: node --test scripts/release-health.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { expand, loadHealth, MIN_WINDOW_MS, main, parseArgs, pickDatasource, UnknownError } from "./release-health.mjs";

const TOKEN = "FAKE-grafana-read-token-1234567890";
const NOW = Date.parse("2026-11-30T18:00:00Z");
const DEPLOY = NOW - 20 * 60_000;
const SECRET_LINE = "SECRET-LOG-LINE";

const vec = (...rows) => ({
  status: "success",
  data: { resultType: "vector", result: rows.map(([metric, value]) => ({ metric, value: [0, String(value)] })) },
});
const upJobs = { api: 1, game: 1, web: 1 };

/** A stubbed Grafana. `over` replaces values; `calls` records each request. */
function stub(over = {}) {
  const v = {
    status: 200,
    annotations: [
      { time: DEPLOY - 86_400_000, tags: ["deploy", "production", "all"] },
      { time: DEPLOY, tags: ["deploy", "production", "all"] },
    ],
    state: "inactive",
    group: "schmegettes-production",
    uptime: upJobs,
    http5xx: 0,
    errorLogs: 0,
    live: 0,
    client: 0,
    ...over,
  };
  const calls = [];
  const fetchImpl = async (raw, options) => {
    const url = new URL(raw);
    calls.push({ url, options });
    if (v.unreachable) throw new Error(`getaddrinfo ${TOKEN}`);
    const reply = (body) => ({ ok: v.status === 200, status: v.status, json: async () => body });
    const query = url.searchParams.get("query") ?? "";
    if (url.pathname === "/api/annotations") return reply(v.annotations);
    if (url.pathname === "/api/datasources") {
      return reply([
        { uid: "p1", type: "prometheus", name: "grafanacloud-stack-prom", isDefault: true },
        { uid: "p2", type: "prometheus", name: "grafanacloud-usage" },
        { uid: "l1", type: "loki", name: "grafanacloud-stack-logs" },
        { uid: "l2", type: "loki", name: "grafanacloud-stack-alert-state-history" },
      ]);
    }
    if (url.pathname === "/api/prometheus/grafana/api/v1/rules") {
      return reply({
        data: {
          groups: [
            {
              name: v.group,
              rules: [
                { state: "inactive", labels: { kind: "uptime" } },
                { state: v.state, labels: { kind: "live_game" }, query: SECRET_LINE },
                { state: "firing", labels: { kind: "test" } },
              ],
            },
            { name: "schmegettes-staging", rules: [{ state: "firing", labels: { kind: "uptime" } }] },
            { name: "schmegettes-test", rules: [{ state: "firing", labels: { kind: "test" } }] },
          ],
        },
      });
    }
    if (url.pathname.startsWith("/api/datasources/proxy/uid/p1/")) {
      if (query.includes("probe_success"))
        return reply(vec(...Object.entries(v.uptime).map(([c, x]) => [{ job: `schmegettes-production-${c}` }, x])));
      if (query.includes("rooms_crashed")) return reply(vec([{}, v.live]));
      return reply(v.empty5xx ? vec() : vec([{}, v.http5xx]));
    }
    if (url.pathname.startsWith("/api/datasources/proxy/uid/l1/")) {
      return reply(vec([{ line: SECRET_LINE }, query.includes("schmegettes-web") ? v.client : v.errorLogs]));
    }
    throw new Error(`unexpected ${url.pathname}`);
  };
  return { fetchImpl, calls };
}

async function run(over = {}, { argv = ["production"], env, start = NOW } = {}) {
  const { fetchImpl, calls } = stub(over);
  const out = [];
  const sleeps = [];
  let clock = start;
  const code = await main(argv, {
    env: env ?? { GRAFANA_URL: "https://stack.fake.test/", GRAFANA_READ_TOKEN: TOKEN },
    fetchImpl,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    say: (line) => out.push(line),
  });
  const text = out.join("\n");
  assert.ok(!text.includes(TOKEN), "the token is never printed");
  assert.ok(!text.includes(SECRET_LINE), "log lines and query bodies are never printed");
  return { code, text, calls, sleeps };
}

test("all green exits 0, since the latest deploy annotation, with a read-only token", async () => {
  const { code, text, calls, sleeps } = await run();
  assert.equal(code, 0, text);
  assert.match(text, /production: healthy/);
  assert.match(text, /2026-11-30T17:40:00\.000Z to 2026-11-30T18:00:00\.000Z/);
  assert.doesNotMatch(text, /FAIL/);
  assert.deepEqual(sleeps, []);
  for (const c of calls) {
    assert.equal(c.options.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(c.options.method, undefined, "GET only");
  }
  const queries = calls.map((c) => c.url.searchParams.get("query")).filter(Boolean);
  assert.equal(queries.length, 5);
  for (const q of queries) assert.doesNotMatch(q, /\$(env|window)/);
  assert.equal(queries.filter((q) => q.includes("[1200s]")).length, 4, "the window is since to now");
});

test("a firing or pending rule fails; test alerts and other environments don't count", async () => {
  for (const state of ["firing", "pending"]) {
    const { code, text } = await run({ state });
    assert.equal(code, 1);
    assert.match(text, /Alerts firing or pending \| 1 \| 0 \| FAIL/);
  }
});

test("no rules for the environment is unknown, not a pass", async () => {
  assert.equal((await run({ group: "renamed" })).code, 2);
});

test("an uptime dip fails, and so does a check with no data", async () => {
  const dip = await run({ uptime: { ...upJobs, game: 0 } });
  assert.equal(dip.code, 1);
  assert.match(dip.text, /Uptime schmegettes-production-game \| 0 \| 1 \| FAIL/);
  const missing = await run({ uptime: { api: 1, web: 1 } });
  assert.equal(missing.code, 1);
  assert.match(missing.text, /Uptime schmegettes-production-game \| no data \| 1 \| FAIL/);
});

test("server errors add 5xx and ERROR logs, and fail at the threshold", async () => {
  assert.equal((await run({ http5xx: 2, errorLogs: 2 })).code, 0);
  const at = await run({ http5xx: 2, errorLogs: 3 });
  assert.equal(at.code, 1);
  assert.match(at.text, /Server errors \| 5 \| < 5 \| FAIL/);
});

test("any room crash or stuck phase fails", async () => {
  const { code, text } = await run({ live: 1.02 });
  assert.equal(code, 1);
  assert.match(text, /Room crashes and stuck phases \| 1\.02 \| 0 \| FAIL/);
});

test("client errors fail at the threshold", async () => {
  assert.equal((await run({ client: 19 })).code, 0);
  assert.equal((await run({ client: 20 })).code, 1);
});

test("a rejected token, an outage, a failing Grafana and missing settings are unknown", async () => {
  for (const status of [401, 403, 500]) {
    const { code, text } = await run({ status });
    assert.equal(code, 2);
    assert.match(text, /^Health unknown: /);
  }
  assert.equal((await run({ unreachable: true })).code, 2);
  assert.equal((await run({ annotations: [] })).code, 2);
  assert.equal((await run({ empty5xx: true })).code, 2, "an empty answer isn't a zero");
  for (const env of [
    {},
    { GRAFANA_URL: "https://stack.fake.test" },
    { GRAFANA_URL: "http://stack.fake.test", GRAFANA_READ_TOKEN: TOKEN },
  ])
    assert.equal((await run({}, { env })).code, 2);
});

test("a window under 15 minutes waits, at most 60 s at a time", async () => {
  const start = DEPLOY + 5.5 * 60_000;
  const { code, sleeps } = await run({}, { start });
  assert.equal(code, 0);
  assert.equal(
    sleeps.reduce((a, b) => a + b, 0),
    MIN_WINDOW_MS - 5.5 * 60_000,
  );
  assert.ok(Math.max(...sleeps) <= 60_000);
});

test("a bad token is reported before waiting", async () => {
  const { code, sleeps } = await run({ status: 401 }, { argv: ["production", "--since", "2026-11-30T17:59:00Z"] });
  assert.equal(code, 2);
  assert.deepEqual(sleeps, []);
});

test("--since", async () => {
  assert.deepEqual(parseArgs(["staging", "--since", ""]), { environment: "staging", since: undefined });
  const { code, text } = await run({}, { argv: ["production", "--since", "2026-11-30T17:00:00Z"] });
  assert.equal(code, 0);
  assert.match(text, /2026-11-30T17:00:00\.000Z to/);
  for (const bad of ["yesterday", "2026-11-30", "2026-11-30T17:00:00", "2026-11-30T19:00:00Z"])
    assert.equal((await run({}, { argv: ["production", "--since", bad] })).code, 2, bad);
  for (const argv of [[], ["prod"], ["production", "--until", "x"]]) assert.equal((await run({}, { argv })).code, 2);
});

test("the data source is found by type, and never guessed", () => {
  const ds = (uid, name, isDefault = false) => ({ uid, name, type: "loki", isDefault });
  assert.equal(pickDatasource([ds("a", "any")], "loki"), "a");
  assert.equal(pickDatasource([ds("a", "x-logs"), ds("b", "x-history", true)], "loki"), "a");
  assert.equal(pickDatasource([ds("a", "one"), ds("b", "two", true)], "loki"), "b");
  assert.throws(() => pickDatasource([ds("a", "one"), ds("b", "two")], "loki"), UnknownError);
  assert.throws(() => pickDatasource([], "loki"), UnknownError);
});

test("the shared file has the thresholds and queries the alert rules use", () => {
  const { thresholds, queries } = loadHealth();
  for (const t of ["server_error_threshold", "client_error_threshold"]) assert.ok(thresholds[t] > 0, t);
  for (const q of ["server_http_5xx", "server_error_logs", "client_exceptions", "live_game"]) {
    const expanded = expand(queries[q], "staging", "10m");
    assert.match(expanded, /"staging"/);
    assert.match(expanded, /\[10m\]/);
  }
});
