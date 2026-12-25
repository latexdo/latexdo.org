import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, mock, test } from "node:test";
import worker, { UsageCounter } from "../index.ts";
import { forgetAccessKeys } from "../admin/access.ts";
import { forgetGitHubToken } from "../admin/github.ts";
import { handleAdmin } from "../admin/index.ts";
import { readUsage } from "../usage.ts";
import { accessToken, world } from "./fakes.mjs";

const installer = "/downloads/v1.0.0-build.200.1.15105ca33c31/LatexDo-windows-x64.exe";
const feed = "/updates/latest.json";
const browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150";
let w;
let database;

afterEach(() => mock.reset());
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T10:00:00Z") });
  forgetAccessKeys();
  forgetGitHubToken();
  database = new DatabaseSync(":memory:");
  const sql = { exec: (query, ...values) => {
    const rows = database.prepare(query).all(...values);
    return { toArray: () => rows };
  } };
  const counter = new UsageCounter({ storage: { sql } });
  w = world();
  w.env.USAGE = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) }) };
});

async function visit(path, agent, { ip = "192.0.2.1", method = "GET", headers = {}, env = w.env } = {}) {
  const work = [];
  const request = new Request(`https://latexdo.org${path}`, { method, headers: { "User-Agent": agent, "CF-Connecting-IP": ip, ...headers } });
  const response = await worker.fetch(request, env, { waitUntil: (promise) => work.push(promise) });
  await Promise.all(work);
  return response;
}
const check = (lastUsed, ip) => visit(feed, "latexdo/2.0.0", { ip, headers: lastUsed ? { "X-LatexDo-Last-Used": lastUsed } : {} });
const goTo = (day) => mock.timers.setTime(Date.parse(`${day}T10:00:00Z`));

test("tells people, app updates and robots apart, and counts a download once", async () => {
  assert.equal((await visit(installer, browser)).status, 302);
  await visit(installer, browser, { headers: { Range: "bytes=500-" } });
  await visit(installer, browser, { method: "HEAD" });
  await visit(installer, "latexdo/1.0.0");
  await visit(installer, "Mozilla/5.0 (compatible; Googlebot/2.1)");
  await visit(installer, "curl/8");
  assert.deepEqual((await readUsage(w.env)).downloads, { person: 1, update: 1, robot: 2 });
});

test("a computer counts once a day, and its address is forgotten", async () => {
  await check(null, "192.0.2.1");
  await check(null, "192.0.2.1");
  await check(null, "192.0.2.2");
  await visit(feed, browser, { ip: "192.0.2.3" });
  let usage = await readUsage(w.env);
  assert.equal(usage.computersToday, 2);
  assert.equal(usage.computersPerDay, null);
  assert.ok(!JSON.stringify(database.prepare("SELECT * FROM seen").all()).includes("192.0.2"));
  goTo("2026-12-26");
  usage = await readUsage(w.env);
  assert.equal(usage.computersToday, 0);
  assert.equal(usage.computersPerDay, 2);
  assert.equal(database.prepare("SELECT * FROM seen").all().length, 0);
  assert.equal(database.prepare("SELECT * FROM salt").all().length, 0);
});

test("knows who still uses LatexDo and who stopped, without an id", async () => {
  assert.equal((await readUsage(w.env)).people, null);
  await check("never");
  await check("never");
  await check("2026-12-25"); // already counted today
  await check("2027-05-01"); // a wrong clock
  await check("nonsense");
  assert.deepEqual((await readUsage(w.env)).people, { total: 2, active: 2, stopped: 0 });
  goTo("2027-01-10");
  await check("2026-12-25");
  assert.deepEqual((await readUsage(w.env)).people, { total: 2, active: 2, stopped: 0 });
  goTo("2027-01-24");
  assert.deepEqual((await readUsage(w.env)).people, { total: 2, active: 1, stopped: 1 });
  await check("2026-12-25");
  assert.deepEqual((await readUsage(w.env)).people, { total: 2, active: 2, stopped: 0 }, "came back");
});

test("a counter that is down blocks neither updates nor downloads", async () => {
  mock.method(console, "error", () => undefined);
  const env = { ...w.env, USAGE: { idFromName: () => "", get: () => ({ fetch: async () => { throw new Error("down"); } }) } };
  assert.equal((await visit(feed, "latexdo/1.0.0", { env })).status, 200);
  assert.equal((await visit(installer, browser, { env })).status, 302);
  assert.equal((await visit(feed, "latexdo/1.0.0", { env: { ...env, USAGE: undefined } })).status, 200);
});

test("the console shows the numbers, even before GitHub is connected, to admins only", async () => {
  await check(null);
  const ask = async (env, token = accessToken()) => {
    const response = await handleAdmin(new Request("https://latexdo.org/admin/api/usage", { headers: { "Cf-Access-Jwt-Assertion": token } }), env, w.fetchImpl);
    return { status: response.status, body: await response.json() };
  };
  const { body } = await ask(w.env);
  assert.deepEqual(body.downloads.data, { total: 40, releases: 1 });
  assert.equal(body.usage.data.computersToday, 1);
  assert.equal((await ask({ ...w.env, GITHUB_APP_ID: "" })).body.downloads.data.total, 40);
  const down = await ask({ ...w.env, USAGE: undefined });
  assert.equal(down.body.downloads.data.total, 40);
  assert.match(down.body.usage.error, /did not answer/);
  assert.notEqual((await ask(w.env, "a.b.c")).status, 200);
});
