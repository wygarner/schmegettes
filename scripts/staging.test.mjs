// Run with: node --test scripts/staging.test.mjs
// Fly, fetch and the clock are faked; nothing here reaches Fly.io.
import assert from "node:assert/strict";
import { test } from "node:test";
import { healthUrls, main, START_TIMEOUT_MS } from "./staging.mjs";

const TOKEN = "FAKE-fly-api-token-1234567890";
const APP = "schmegettes-api-staging";

async function go(
  operation,
  {
    env = { FLY_APP_API: APP, FLY_API_TOKEN_API: TOKEN },
    list = [{ id: "m1", state: "stopped" }],
    listCode = 0,
    runCode = 0,
    healthy = () => true,
  } = {},
) {
  const output = [];
  const runs = [];
  const fetched = [];
  let clock = 0;
  const code = await main([operation], {
    env,
    root: "/repo",
    runner: {
      capture: async (_command, _args, options) => {
        assert.equal(options.env.FLY_API_TOKEN, TOKEN);
        return { code: listCode, stdout: JSON.stringify(list) };
      },
      run: async (command, args, options) => {
        assert.equal(options.env.FLY_API_TOKEN, TOKEN);
        assert.equal(options.env.FLY_API_TOKEN_API, undefined);
        assert.ok(!args.includes(TOKEN));
        runs.push([command, ...args].join(" "));
        return runCode;
      },
    },
    fetchImpl: async (url) => {
      fetched.push(url);
      const ok = healthy(url, clock);
      if (ok instanceof Error) throw ok;
      return { ok };
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    out: (line) => output.push(line),
    err: (line) => output.push(line),
  });
  const text = output.join("\n");
  assert.ok(!text.includes(TOKEN));
  return { code, text, runs, fetched, clock };
}

test("start starts a stopped machine and waits for api and game", async () => {
  const r = await go("start", { healthy: (_url, clock) => (clock < 6000 ? new Error("refused") : true) });
  assert.equal(r.code, 0);
  assert.deepEqual(r.runs, [`flyctl machine start m1 --app ${APP}`]);
  for (const url of healthUrls(APP)) assert.ok(r.fetched.includes(url));
  assert.match(r.text, /api and game are healthy/);
});

test("start leaves a running machine alone", async () => {
  const r = await go("start", { list: [{ id: "m1", state: "started" }] });
  assert.equal(r.code, 0);
  assert.deepEqual(r.runs, []);
});

test("start fails when game never answers, within the time limit", async () => {
  const r = await go("start", { healthy: (url) => !url.includes(":8443") });
  assert.equal(r.code, 1);
  assert.ok(r.clock <= START_TIMEOUT_MS);
  assert.match(r.text, /did not answer \/healthz/);
});

test("stop stops a running machine and is a no-op on a stopped one", async () => {
  const r = await go("stop", { list: [{ id: "m1", state: "started" }] });
  assert.deepEqual(r.runs, [`flyctl machine stop m1 --app ${APP}`]);
  const again = await go("stop");
  assert.equal(again.code, 0);
  assert.deepEqual(again.runs, []);
});

test("only the staging app is accepted", async () => {
  for (const app of ["schmegettes-api-prod", "schmegettes-game-prod", "", undefined]) {
    for (const operation of ["start", "stop"]) {
      const r = await go(operation, { env: { FLY_APP_API: app, FLY_API_TOKEN_API: TOKEN } });
      assert.equal(r.code, 2);
      assert.deepEqual(r.runs, []);
    }
  }
});

test("a missing token, an unknown operation, two machines, none, or a Fly failure change nothing", async () => {
  assert.equal((await go("start", { env: { FLY_APP_API: APP } })).code, 2);
  assert.equal((await go("restart")).code, 2);
  const two = await go("start", { list: [{ id: "m1" }, { id: "m2" }] });
  assert.equal(two.code, 1);
  assert.deepEqual(two.runs, []);
  assert.equal((await go("start", { list: [] })).code, 1);
  const down = await go("stop", { listCode: 1 });
  assert.equal(down.code, 1);
  assert.deepEqual(down.runs, []);
  assert.equal((await go("start", { runCode: 3 })).code, 3);
});
