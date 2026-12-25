// In-memory Cloudflare Access, GitHub and crash-report server for the admin tests.
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";

const access = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
// GitHub hands out PKCS#1 key files.
const app = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const appKeyPem = app.privateKey.export({ type: "pkcs1", format: "pem" });
export const appPublicKey = app.publicKey;

export const team = "latexdo-test.cloudflareaccess.com";
export const audience = "test-audience";
export const fingerprint = "81d20223306b53c7";

export function accessToken(claims = {}, { key = access.privateKey, header = {} } = {}) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "RS256", kid: "k1", ...header })}.${part({
    iss: `https://${team}`,
    aud: [audience],
    email: "Admin@Example.org",
    iat: now,
    exp: now + 600,
    ...claims,
  })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(key).toString("base64url")}`;
}
export const strangerKey = stranger.privateKey;

const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });

export function world() {
  const problem = {
    fingerprint,
    title: "TypeError: Cannot read properties of undefined (reading 'toUrl')",
    category: "error",
    kind: "renderer-unhandled-rejection",
    status: "open",
    firstSeen: Date.now() - 5 * 86_400_000,
    lastSeen: Date.now() - 3_600_000,
    occurrences: 12,
    reports: 3,
    reporters: 2,
    firstVersion: "1.0.0",
    lastVersion: "1.0.0",
    fixedIn: null,
    githubIssue: null,
    fixedAt: null,
    regressedAt: null,
  };
  const samples = [
    {
      id: randomUUID(),
      kind: problem.kind,
      severity: "error",
      processType: "main",
      lastSeenAt: new Date().toISOString(),
      error: {
        name: "TypeError",
        message: "Cannot read properties of undefined (reading 'toUrl')",
        stack:
          "TypeError: Cannot read properties of undefined (reading 'toUrl')\n    at open (latexdo://app/assets/index-abc.js:1:1)\n```\n@everyone",
      },
      context: { source: "window.unhandledrejection" },
      environment: { appVersion: "1.0.0", platform: "darwin", arch: "arm64", osVersion: "27.2.0", electron: "43.8.3", chrome: "150", node: "24" },
      note: "I opened my secret grant proposal",
    },
  ];
  const state = {
    problems: [problem],
    samples,
    issues: [],
    comments: [],
    labels: [],
    calls: [],
    tokensIssued: 0,
    validToken: null,
    failGitHubWrites: false,
    failLink: false,
  };

  function github(method, path, url, headers, body) {
    if (path === "/repos/latexdo/latexdo-desktop/installation") return reply(200, { id: 7 });
    if (path === "/app/installations/7/access_tokens") {
      state.tokenRequest = body;
      state.appJwt = headers.authorization.slice(7);
      state.tokensIssued += 1;
      state.validToken = `token-${state.tokensIssued}`;
      return reply(201, { token: state.validToken, expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    }
    const isPublic = path === "/repos/latexdo/latexdo-desktop/releases" && !headers.authorization;
    if (!isPublic && headers.authorization !== `Bearer ${state.validToken}`) return reply(401, { message: "Bad credentials" });
    if (state.failGitHubWrites && method !== "GET") return reply(403, { message: "Resource not accessible by integration" });
    const repo = path.replace("/repos/latexdo/latexdo-desktop", "");
    if (repo === "/labels" && method === "POST") return state.labels.includes(body.name) ? reply(422, { message: "exists" }) : (state.labels.push(body.name), reply(201, {}));
    if (repo === "/issues" && method === "GET") {
      const label = url.searchParams.get("labels");
      const wanted = url.searchParams.get("state");
      return reply(200, state.issues.filter((issue) => (!label || issue.labels.some((entry) => entry.name === label)) && (wanted === "all" || issue.state === "open")));
    }
    if (repo === "/issues" && method === "POST") {
      const number = 200 + state.issues.length;
      const issue = { number, title: body.title, body: body.body, html_url: `https://github.com/latexdo/latexdo-desktop/issues/${number}`, state: "open", state_reason: null, closed_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), user: { login: "latexdo-bot[bot]" }, labels: body.labels.map((name) => ({ name })), comments: 0 };
      state.issues.unshift(issue);
      return reply(201, issue);
    }
    const one = /^\/issues\/(\d+)(\/comments)?$/.exec(repo);
    if (one) {
      const issue = state.issues.find((entry) => entry.number === Number(one[1]));
      if (!issue) return reply(404, { message: "Not Found" });
      if (one[2]) {
        state.comments.push({ number: issue.number, body: body.body });
        return reply(201, {});
      }
      if (method === "PATCH") {
        issue.state = body.state;
        issue.state_reason = body.state_reason;
        issue.closed_at = body.state === "closed" ? new Date().toISOString() : null;
      }
      return reply(200, issue);
    }
    if (path === "/search/issues") {
      const query = url.searchParams.get("q");
      const quoted = /"([^"]+)"/.exec(query)?.[1];
      const items = quoted ? state.issues.filter((issue) => issue.body?.includes(quoted)) : query.includes("is:pr") ? [{ number: 134, title: "Fix | pipes", html_url: "https://github.com/latexdo/latexdo-desktop/pull/134", labels: [] }] : state.issues;
      return reply(200, { total_count: items.length, items });
    }
    if (repo === "/pulls") return reply(200, [{ number: 145, title: "V2.0.0", html_url: "https://github.com/latexdo/latexdo-desktop/pull/145", updated_at: new Date().toISOString(), user: { login: "omar" }, head: { ref: "v2.0.0" } }]);
    if (repo === "/actions/runs") return reply(200, { workflow_runs: [{ id: 1, name: "latexdo-ci", display_title: "V2.0.0", head_branch: "v2.0.0", status: "completed", conclusion: "failure", html_url: "https://github.com/latexdo/latexdo-desktop/actions/runs/1", created_at: new Date().toISOString() }] });
    if (repo === "/releases") return reply(200, [{ tag_name: "v1", name: "LatexDo v1.0.0", html_url: "https://github.com/latexdo/latexdo-desktop/releases/tag/v1", published_at: new Date().toISOString(), draft: false, assets: [{ name: "LatexDo.dmg", download_count: 40 }, { name: "SHA256SUMS.txt", download_count: 9 }] }]);
    throw new Error(`Unexpected GitHub call ${method} ${path}`);
  }

  function stats(days) {
    const daily = Array.from({ length: days }, (_, index) => ({
      day: new Date(Date.now() - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10),
      reports: (index * 7) % 5,
      newIssues: index % 9 === 0 ? 1 : 0,
    }));
    const byStatus = { open: 0, fixed: 0, ignored: 0, regressed: 0 };
    for (const entry of state.problems) byStatus[entry.status] += 1;
    return {
      days,
      issuesByStatus: byStatus,
      daily,
      byVersion: [{ key: "1.0.0", reports: 40 }],
      byPlatform: [{ key: "darwin", reports: 30 }, { key: "win32", reports: 10 }],
      byCategory: [],
      top: state.problems.slice(0, 8).map((entry) => ({ fingerprint: entry.fingerprint, title: entry.title, status: entry.status, reports: entry.reports })),
      totals: { reports: 60, reporters: 21, samples: 30 },
    };
  }

  function reports(method, url, headers, body) {
    if (url.pathname === "/api/health") return reply(200, { ok: true });
    if (headers.authorization !== "Bearer reports-token") return reply(401, { error: "Admin token required." });
    if (url.pathname === "/api/stats") return reply(200, stats(Number(url.searchParams.get("days"))));
    if (url.pathname === "/api/issues") {
      const offset = Number(url.searchParams.get("offset"));
      return reply(200, { issues: state.problems.slice(offset, offset + Number(url.searchParams.get("limit"))), total: state.problems.length });
    }
    const found = state.problems.find((entry) => url.pathname === `/api/issues/${entry.fingerprint}`);
    if (!found) return reply(404, { error: "Issue not found." });
    if (method === "PATCH") {
      if (state.failLink && body.githubIssue) return reply(500, { error: "Down." });
      Object.assign(found, body);
      return reply(200, { issue: found });
    }
    return reply(200, { issue: found, samples: found === problem ? state.samples : [] });
  }

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = init.headers ?? {};
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.calls.push(`${method} ${url.host}${url.pathname}`);
    if (url.host === team) return reply(200, { keys: [{ ...access.publicKey.export({ format: "jwk" }), kid: "k1" }] });
    if (url.host === "api.github.com") return github(method, url.pathname, url, headers, body);
    if (url.host === "reports.latexdo.org") return reports(method, url, headers, body);
    if (url.host === "collab.latexdo.org") return reply(200, { ok: true });
    throw new Error(`Unexpected request to ${url.host}`);
  };

  const env = {
    ACCESS_TEAM_DOMAIN: team,
    ACCESS_AUD: audience,
    ADMIN_EMAILS: "someone@example.org, admin@example.org",
    REPORTS_ADMIN_TOKEN: "reports-token",
    GITHUB_APP_ID: "123",
    GITHUB_APP_PRIVATE_KEY: appKeyPem,
    ASSETS: {
      fetch: async (request) =>
        new URL(request.url).pathname === "/updates/latest.json"
          ? reply(200, { version: "1.0.0", release: "v1", publishedAt: "2026-11-22T18:04:41Z", expiresAt: "2026-12-22T18:04:41Z" })
          : new Response("<!doctype html>", { headers: { "content-type": "text/html" } }),
    },
  };
  return { state, problem, env, fetchImpl };
}
