/*
 * latexdo.org/admin: the page (admin/index.html) and its JSON API. Nothing here
 * answers before requireAdmin has verified who is asking.
 *
 *   GET   /admin/api/overview                services, update feed, crash counts
 *   GET   /admin/api/usage                   downloads and people using the app
 *   GET   /admin/api/problems                every crash problem
 *   GET   /admin/api/problems/:id            one problem, its samples and GitHub issue
 *   PATCH /admin/api/problems/:id            {status, fixedIn}: also closes or reopens the issue
 *   POST  /admin/api/problems/:id/issue      find or file its GitHub issue
 *   PUT   /admin/api/problems/:id/issue      {link}: link or unlink an issue by hand
 *   POST  /admin/api/sync                    reopen issues of problems that came back
 *   GET   /admin/api/github                  issues, pull requests, CI, releases
 *   GET   /admin/api/report?days=30          the data of a written report
 */
import { requireAdmin } from "./access.ts";
import { GitHub, issueNumber } from "./github.ts";
import { AdminError, errorText, type AdminEnv, type Fetch } from "./http.ts";
import { readUsage, type UsageEnv } from "../usage.ts";
import { fileIssue, linkIssue, reopenRegressions, Reports, triage } from "./problems.ts";

interface Assets {
  fetch(request: Request): Promise<Response>;
}
export type ConsoleEnv = AdminEnv & UsageEnv & { ASSETS: Assets };

const securityHeaders: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...securityHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

async function readBody(request: Request, url: URL): Promise<Record<string, unknown>> {
  // The login is a cookie, so another site must not be able to spend it.
  if (request.headers.get("Origin") !== url.origin) throw new AdminError(403, "Cross-site request refused.");
  if (!/^application\/json\b/i.test(request.headers.get("Content-Type") ?? "")) {
    throw new AdminError(415, "Send JSON.");
  }
  const text = await request.text();
  if (text.length > 10_000) throw new AdminError(413, "Too large.");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Refused below.
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AdminError(400, "Invalid request.");
  return body as Record<string, unknown>;
}

/** A part of a page that may fail without taking the rest with it. */
async function part<T>(work: Promise<T>): Promise<{ data: T | null; error: string | null }> {
  try {
    return { data: await work, error: null };
  } catch (error) {
    return { data: null, error: errorText(error) };
  }
}

async function probe(name: string, url: string, fetchImpl: Fetch) {
  const started = Date.now();
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8_000) });
    await response.body?.cancel();
    return { name, url, ok: response.ok, detail: response.ok ? "Online" : `HTTP ${response.status}`, ms: Date.now() - started };
  } catch (error) {
    return { name, url, ok: false, detail: errorText(error), ms: null };
  }
}

async function updateFeed(request: Request, assets: Assets) {
  const response = await assets.fetch(new Request(new URL("/updates/latest.json", request.url)));
  if (!response.ok) throw new AdminError(502, `The update feed answered ${response.status}.`);
  const feed = (await response.json()) as Record<string, unknown>;
  const text = (key: string) => (typeof feed[key] === "string" ? (feed[key] as string) : "");
  return { version: text("version"), release: text("release"), publishedAt: text("publishedAt"), expiresAt: text("expiresAt") };
}

async function api(request: Request, env: ConsoleEnv, url: URL, email: string, fetchImpl: Fetch): Promise<Response> {
  const reports = new Reports(env, fetchImpl);
  const github = new GitHub(env, fetchImpl);
  const route = url.pathname.slice("/admin/api/".length);
  const { method } = request;

  if (route === "overview" && method === "GET") {
    const [services, feed, stats] = await Promise.all([
      Promise.all([
        probe("Crash-report server", "https://reports.latexdo.org/api/health", fetchImpl),
        probe("Collaboration server", "https://collab.latexdo.org/api/health", fetchImpl),
      ]),
      part(updateFeed(request, env.ASSETS)),
      part(reports.stats(30)),
    ]);
    return json({ email, githubConnected: github.configured, services, feed, stats });
  }
  if (route === "usage" && method === "GET") {
    const [downloads, usage] = await Promise.all([part(github.downloads()), part(readUsage(env))]);
    return json({ downloads, usage });
  }
  if (route === "problems" && method === "GET") return json(await reports.list());
  if (route === "github" && method === "GET") return json(await github.summary());
  if (route === "sync" && method === "POST") {
    await readBody(request, url);
    return json(await reopenRegressions(reports, github));
  }
  if (route === "report" && method === "GET") {
    const days = Number(url.searchParams.get("days"));
    if (![7, 30, 90].includes(days)) throw new AdminError(400, "Choose 7, 30 or 90 days.");
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const [stats, twice, list, activity] = await Promise.all([
      reports.stats(days),
      reports.stats(days * 2),
      reports.list(),
      part(github.activity(since)),
    ]);
    return json({
      days,
      since,
      generatedAt: Date.now(),
      stats,
      previousReports: twice.daily.slice(0, days).reduce((sum, day) => sum + day.reports, 0),
      problems: list.problems,
      github: activity,
    });
  }

  const match = /^problems\/([0-9a-f]{16,64})(\/issue)?$/.exec(route);
  if (match) {
    const [, fingerprint, issueRoute] = match;
    if (issueRoute) {
      if (method === "POST") {
        await readBody(request, url);
        return json(await fileIssue(reports, github, fingerprint));
      }
      if (method === "PUT") {
        const { link } = await readBody(request, url);
        if (link !== null && typeof link !== "string") throw new AdminError(400, "Invalid link.");
        return json(await linkIssue(reports, github, fingerprint, link));
      }
    } else if (method === "GET") {
      const detail = await reports.detail(fingerprint);
      const number = issueNumber(detail.issue.githubIssue);
      const linked = number ? await part(github.issue(number)) : { data: null, error: null };
      return json({ problem: detail.issue, samples: detail.samples, github: { issue: linked.data, error: linked.error } });
    } else if (method === "PATCH") {
      const { status, fixedIn = null } = await readBody(request, url);
      if (status !== "open" && status !== "fixed" && status !== "ignored") throw new AdminError(400, "Unknown status.");
      if (fixedIn !== null && (typeof fixedIn !== "string" || !/^\d+\.\d+\.\d+$/.test(fixedIn))) {
        throw new AdminError(400, "Enter a version like 2.0.1.");
      }
      return json(await triage(reports, github, fingerprint, { status, fixedIn: status === "fixed" ? fixedIn : null }));
    }
    throw new AdminError(405, "Method not allowed.");
  }
  throw new AdminError(404, "Not found.");
}

export async function handleAdmin(
  request: Request,
  env: ConsoleEnv,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): Promise<Response> {
  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/admin/api/");
  try {
    const email = await requireAdmin(request, env, fetchImpl);
    if (isApi) return await api(request, env, url, email, fetchImpl);
    if (request.method !== "GET" && request.method !== "HEAD") throw new AdminError(405, "Method not allowed.");
    const page = await env.ASSETS.fetch(request);
    const headers = new Headers(page.headers);
    for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
    return new Response(page.body, { status: page.status, headers });
  } catch (error) {
    const known = error instanceof AdminError;
    if (!known) console.error("[admin]", error);
    const status = known ? error.status : 500;
    const message = known ? error.message : "Something went wrong in the admin console.";
    if (isApi) return json({ error: message, code: known ? error.code : null }, status);
    return new Response(`${message}\n`, {
      status,
      headers: { ...securityHeaders, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

/** Every half hour: a problem that came back reopens its GitHub issue. */
export async function runScheduledSync(
  env: AdminEnv,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): Promise<void> {
  const reports = new Reports(env, fetchImpl);
  const github = new GitHub(env, fetchImpl);
  if (!reports.configured || !github.configured) return;
  const { errors } = await reopenRegressions(reports, github);
  if (errors.length) console.error("[admin] sync", errors.join("; "));
}
