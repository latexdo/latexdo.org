import assert from "node:assert/strict";
import { verify } from "node:crypto";
import { beforeEach, test } from "node:test";
import { problemsCsv, reportMarkdown, writeReport } from "../../src/admin/report.ts";
import { forgetAccessKeys } from "../admin/access.ts";
import { forgetGitHubToken, issueNumber } from "../admin/github.ts";
import { handleAdmin, isAdminPath, runScheduledSync } from "../admin/index.ts";
import { accessToken, appPublicKey, fingerprint, strangerKey, team, world } from "./fakes.mjs";

const origin = "https://latexdo.org";
let w;
beforeEach(() => {
  forgetAccessKeys();
  forgetGitHubToken();
  w = world();
});

async function call(path, { method = "GET", body, token = accessToken(), headers = {}, env = w.env } = {}) {
  const request = new Request(`${origin}${path}`, {
    method,
    headers: {
      ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: origin }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await handleAdmin(request, env, w.fetchImpl);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text.startsWith("{") ? JSON.parse(text) : text };
}
const problem = `/admin/api/problems/${fingerprint}`;

// --- Who gets in ---

test("only a signed Access token of a listed admin opens the console", async () => {
  assert.equal((await call("/admin/api/problems")).status, 200);
  const expired = Math.floor(Date.now() / 1000) - 5;
  const refused = {
    "no token": null,
    garbage: "a.b.c",
    "another key": accessToken({}, { key: strangerKey }),
    "unsigned alg": accessToken({}, { header: { alg: "none" } }),
    "HMAC alg": accessToken({}, { header: { alg: "HS256" } }),
    "unknown key id": accessToken({}, { header: { kid: "other" } }),
    expired: accessToken({ exp: expired }),
    "no expiry": accessToken({ exp: undefined }),
    "not valid yet": accessToken({ nbf: expired + 3_600 }),
    "another application": accessToken({ aud: ["other"] }),
    "another team": accessToken({ iss: "https://evil.cloudflareaccess.com" }),
    "another person": accessToken({ email: "visitor@example.org" }),
    "a service token": accessToken({ email: undefined }),
  };
  for (const [name, token] of Object.entries(refused)) {
    for (const path of ["/admin/", "/admin/api/problems"]) {
      assert.equal((await call(path, { token })).status, 403, `${name} on ${path}`);
    }
  }
  assert.ok(!w.state.calls.slice(2).some((entry) => entry.includes("api.github.com")));
});

test("stays closed until every login setting is there", async () => {
  for (const name of ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "ADMIN_EMAILS"]) {
    assert.equal((await call("/admin/", { env: { ...w.env, [name]: "" } })).status, 503, name);
  }
  assert.equal((await call("/admin/", { env: { ...w.env, ACCESS_TEAM_DOMAIN: "evil.example.org" } })).status, 503);
});

test("junk key ids do not make the Worker hammer Access", async () => {
  for (let index = 0; index < 5; index += 1) await call("/admin/", { token: accessToken({}, { header: { kid: `x${index}` } }) });
  assert.equal(w.state.calls.filter((entry) => entry.includes(team)).length, 1);
});

test("the page is private to caches, frames and search engines", async () => {
  const { status, headers } = await call("/admin/");
  assert.equal(status, 200);
  assert.equal(headers.get("cache-control"), "no-store");
  assert.match(headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(headers.get("x-robots-tag"), /noindex/);
  assert.ok(isAdminPath("/admin") && isAdminPath("/admin/api/x") && !isAdminPath("/administration"));
});

test("another site cannot use the login", async () => {
  const options = { method: "PATCH", body: { status: "ignored" } };
  assert.equal((await call(problem, { ...options, headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await call(problem, { ...options, headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal(w.problem.status, "open");
});

// --- GitHub ---

test("asks GitHub for the least it needs, with a valid App signature", async () => {
  await call("/admin/api/github");
  await call("/admin/api/github");
  assert.equal(w.state.tokensIssued, 1, "the token is reused");
  assert.deepEqual(w.state.tokenRequest, {
    repositories: ["latexdo-desktop"],
    permissions: { issues: "write", pull_requests: "read", actions: "read", contents: "read" },
  });
  const [head, claims, signature] = w.state.appJwt.split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), appPublicKey, Buffer.from(signature, "base64url")));
});

test("replaces a revoked GitHub token once", async () => {
  await call("/admin/api/github");
  w.state.validToken = "revoked";
  assert.equal((await call(`/admin/api/github`)).status, 200);
});

test("files one public issue per problem, without private notes", async () => {
  const first = await call(`${problem}/issue`, { method: "POST", body: {} });
  assert.equal(first.body.created, true);
  assert.equal(w.problem.githubIssue, "https://github.com/latexdo/latexdo-desktop/issues/200");
  const { title, body, labels } = w.state.issues[0];
  assert.match(title, /^\[Bug\] TypeError/);
  assert.deepEqual(labels.map((label) => label.name), ["bug", "crash-report"]);
  assert.ok(body.includes(`\`${fingerprint}\``));
  assert.ok(!body.includes("grant proposal"), "notes stay private");
  assert.match(body, /1 report came with a private note/);
  assert.match(body, /````text\nTypeError[\s\S]*```\n@everyone\n````/, "the stack cannot leave its block");
  assert.equal(body.match(/Cannot read properties/g).length, 1, "the error is not repeated");

  const again = await call(`${problem}/issue`, { method: "POST", body: {} });
  assert.equal(again.body.created, false);
  assert.equal(w.state.issues.length, 1);
});

test("finds an issue that was filed but not linked, or filed by the person who hit it", async () => {
  w.state.failLink = true;
  const failed = await call(`${problem}/issue`, { method: "POST", body: {} });
  assert.equal(failed.status, 502);
  assert.match(failed.body.error, /#200 is on GitHub/);
  w.state.failLink = false;
  w.state.issues[0].labels = [];
  const retry = await call(`${problem}/issue`, { method: "POST", body: {} });
  assert.deepEqual([retry.body.created, retry.body.issue.number, w.state.issues.length], [false, 200, 1]);
});

test("links by number or address, only to a real issue", async () => {
  await call(`${problem}/issue`, { method: "POST", body: {} });
  const put = (link) => call(`${problem}/issue`, { method: "PUT", body: { link } });
  assert.equal((await put(null)).body.problem.githubIssue, null);
  assert.equal((await put("#200")).body.problem.githubIssue, "https://github.com/latexdo/latexdo-desktop/issues/200");
  assert.equal((await put("999")).status, 404);
  assert.equal((await put("https://github.com/someone/else/issues/1")).status, 400);
  w.state.issues[0].pull_request = {};
  assert.equal((await put("200")).status, 400);
  assert.equal(issueNumber("https://github.com/latexdo/latexdo-desktop/issues/12#issuecomment-1"), 12);
  assert.equal(issueNumber("https://github.com/latexdo/latexdo-desktop/issues/12x"), null);
});

test("deciding here closes and reopens the issue", async () => {
  await call(`${problem}/issue`, { method: "POST", body: {} });
  const issue = w.state.issues[0];
  const patch = (body) => call(problem, { method: "PATCH", body });

  await patch({ status: "fixed", fixedIn: "2.0.0" });
  assert.deepEqual([w.problem.status, w.problem.fixedIn, issue.state, issue.state_reason], ["fixed", "2.0.0", "closed", "completed"]);
  assert.match(w.state.comments[0].body, /Fixed in LatexDo 2\.0\.0/);
  await patch({ status: "fixed", fixedIn: "2.0.0" });
  assert.equal(w.state.comments.length, 1, "no second comment when nothing changes");

  await patch({ status: "open" });
  assert.deepEqual([w.problem.status, w.problem.fixedIn, issue.state], ["open", null, "open"]);
  await patch({ status: "ignored" });
  assert.deepEqual([issue.state, issue.state_reason], ["closed", "not_planned"]);
  assert.equal((await patch({ status: "fixed", fixedIn: "soon" })).status, 400);
  assert.equal((await patch({ status: "regressed" })).status, 400);
});

test("says so when the decision was saved but GitHub refused", async () => {
  await call(`${problem}/issue`, { method: "POST", body: {} });
  w.state.failGitHubWrites = true;
  const { status, body } = await call(problem, { method: "PATCH", body: { status: "ignored" } });
  assert.equal(status, 200);
  assert.equal(body.problem.status, "ignored");
  assert.match(body.github.error, /not accessible/);
});

test("the schedule reopens an issue only if the problem came back after it was closed", async () => {
  await call(`${problem}/issue`, { method: "POST", body: {} });
  const issue = w.state.issues[0];
  Object.assign(issue, { state: "closed", closed_at: new Date(Date.now() - 60_000).toISOString() });
  Object.assign(w.problem, { status: "regressed", fixedIn: "1.0.0", regressedAt: Date.now() - 120_000 });
  await runScheduledSync(w.env, w.fetchImpl);
  assert.equal(issue.state, "closed", "closed again by a maintainer since: left alone");
  w.problem.regressedAt = Date.now();
  await runScheduledSync(w.env, w.fetchImpl);
  assert.equal(issue.state, "open");
  assert.match(w.state.comments.at(-1).body, /reported again in LatexDo 1\.0\.0, after its fix in 1\.0\.0/);
  const calls = w.state.comments.length;
  await runScheduledSync(w.env, w.fetchImpl);
  assert.equal(w.state.comments.length, calls);
});

test("the schedule does nothing before setup", async () => {
  await runScheduledSync({}, w.fetchImpl);
  assert.equal(w.state.calls.length, 0);
});

// --- Pages and reports ---

test("lists every problem, beyond one page", async () => {
  for (let index = 0; index < 450; index += 1) {
    w.state.problems.push({ ...w.problem, fingerprint: index.toString(16).padStart(16, "0") });
  }
  const { body } = await call("/admin/api/problems");
  assert.equal(body.problems.length, 451);
});

test("the overview survives a wrong reports token and says what is wrong", async () => {
  const { status, body } = await call("/admin/api/overview", { env: { ...w.env, REPORTS_ADMIN_TOKEN: "wrong" } });
  assert.equal(status, 200);
  assert.match(body.stats.error, /REPORTS_ADMIN_TOKEN/);
  assert.equal(body.feed.data.expiresAt, "2026-12-22T18:04:41Z");
});

test("writes a report whose numbers agree, as Markdown and CSV", async () => {
  w.problem.title = '=HYPERLINK("x") | <b>';
  const { body } = await call("/admin/api/report?days=7");
  const report = writeReport(body);
  const total = body.stats.daily.reduce((sum, day) => sum + day.reports, 0);
  assert.equal(report.facts[0].value, String(total));
  assert.equal(report.facts[1].value, "1");
  const markdown = reportMarkdown(report);
  assert.match(markdown, /^# LatexDo quality report/);
  assert.ok(markdown.includes('=HYPERLINK("x") \\| &lt;b&gt;'));
  assert.ok(markdown.includes("Fix \\| pipes"));
  assert.match(markdown, /LatexDo v1\.0\.0 \| \d{4}-\d\d-\d\d \| 40 \|/, "checksums are not downloads");
  assert.ok(problemsCsv(body.problems).includes(`"'=HYPERLINK(""x"") | <b>"`), "no formula in the spreadsheet");
  assert.equal((await call("/admin/api/report?days=8")).status, 400);
});

test("a report without GitHub says so instead of failing", async () => {
  const { body } = await call("/admin/api/report?days=30", { env: { ...w.env, GITHUB_APP_ID: "" } });
  assert.match(reportMarkdown(writeReport(body)), /Not included: GitHub is not connected/);
});
