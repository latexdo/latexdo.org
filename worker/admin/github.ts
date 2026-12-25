/*
 * GitHub, as the latexdo-bot App. A JWT signed with its private key buys a
 * one-hour token limited to one repository and to what the console does.
 */
import { AdminError, errorText, type AdminEnv, type Fetch } from "./http.ts";

export const repository = "latexdo/latexdo-desktop";
export const crashLabel = "crash-report";
const [owner, repositoryName] = repository.split("/");
const api = "https://api.github.com";

export interface GitHubIssue {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  /** completed, not_planned, duplicate, reopened or null */
  reason: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  author: string;
  labels: string[];
  comments: number;
}

interface RawIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  state: string;
  state_reason?: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  user: { login: string } | null;
  labels: Array<{ name: string } | string>;
  comments: number;
  pull_request?: unknown;
}

interface RawRelease {
  tag_name: string;
  name: string | null;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  assets: Array<{ name: string; download_count: number }>;
}

const toIssue = (raw: RawIssue): GitHubIssue => ({
  number: raw.number,
  title: raw.title,
  url: raw.html_url,
  state: raw.state === "closed" ? "closed" : "open",
  reason: raw.state_reason ?? null,
  closedAt: raw.closed_at,
  createdAt: raw.created_at,
  updatedAt: raw.updated_at,
  author: raw.user?.login ?? "unknown",
  labels: raw.labels.map((label) => (typeof label === "string" ? label : label.name)),
  comments: raw.comments,
});

export interface GitHubSummary {
  repository: string;
  issues: GitHubIssue[];
  pulls: Array<{ number: number; title: string; url: string; author: string; draft: boolean; branch: string; updatedAt: string }>;
  runs: Array<{ id: number; name: string; title: string; branch: string; status: string; conclusion: string | null; url: string; createdAt: string }>;
  releases: Array<{ tag: string; name: string; url: string; publishedAt: string; downloads: number }>;
}

export interface GitHubActivity {
  issuesOpened: number;
  issuesClosed: number;
  merged: Array<{ number: number; title: string; url: string }>;
  mergedTotal: number;
  releases: Array<{ tag: string; name: string; url: string; publishedAt: string; downloads: number }>;
}

// --- App authentication -------------------------------------------------------

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return [0x80 | bytes.length, ...bytes];
}

/** The key as PKCS#8, which Web Crypto needs; GitHub hands out PKCS#1 files. */
export function pkcs8FromPem(pem: string): Uint8Array<ArrayBuffer> {
  // A key pasted on one line may hold "\n" as two characters.
  const text = pem.replace(/\\n/g, "\n").trim();
  const match = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (?:RSA )?PRIVATE KEY-----/.exec(text);
  if (!match) {
    throw new AdminError(503, "GITHUB_APP_PRIVATE_KEY is not a private key file (.pem).", "setup");
  }
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = Uint8Array.from(atob(match[2].replace(/\s+/g, "")), (character) => character.charCodeAt(0));
  } catch {
    throw new AdminError(503, "GITHUB_APP_PRIVATE_KEY is damaged: paste the whole .pem file.", "setup");
  }
  if (!match[1]) return der;
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const head = [0x02, 0x01, 0x00, ...rsaAlgorithm, 0x04, ...derLength(der.length)];
  const prefix = [0x30, ...derLength(head.length + der.length), ...head];
  const result = new Uint8Array(prefix.length + der.length);
  result.set(prefix);
  result.set(der, prefix.length);
  return result;
}

function base64url(input: string | ArrayBuffer): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function appJwt(appId: string, pem: string, now = Date.now()): Promise<string> {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle
    .importKey("pkcs8", pkcs8FromPem(pem), algorithm, false, ["sign"])
    .catch((error: unknown) => {
      throw error instanceof AdminError
        ? error
        : new AdminError(503, "GITHUB_APP_PRIVATE_KEY could not be read: paste the whole .pem file.", "setup");
    });
  const seconds = Math.floor(now / 1000);
  // Backdated a minute for clock drift; GitHub allows ten in all.
  const body = [
    base64url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 480, iss: appId })),
  ].join(".");
  return `${body}.${base64url(await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(body)))}`;
}

// Kept between requests while the Worker stays warm.
let cachedToken: { appId: string; value: string; expiresAt: number } | null = null;

export function forgetGitHubToken(): void {
  cachedToken = null;
}

// --- Client -------------------------------------------------------------------

export class GitHub {
  private readonly env: AdminEnv;
  private readonly fetchImpl: Fetch;

  constructor(env: AdminEnv, fetchImpl: Fetch) {
    this.env = env;
    this.fetchImpl = fetchImpl;
  }

  get configured(): boolean {
    return Boolean(this.env.GITHUB_APP_ID && this.env.GITHUB_APP_PRIVATE_KEY);
  }

  private async send(method: string, path: string, token: string | null, body?: unknown): Promise<Response> {
    try {
      return await this.fetchImpl(`${api}${path}`, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "latexdo-admin",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new AdminError(502, `GitHub could not be reached: ${errorText(error)}`);
    }
  }

  private async read<T>(response: Response): Promise<T> {
    const text = await response.text();
    if (response.ok) return (text ? JSON.parse(text) : null) as T;
    let message = `HTTP ${response.status}`;
    try {
      const body = JSON.parse(text) as { message?: string; errors?: Array<{ message?: string }> };
      message = [body.message ?? message, ...(body.errors ?? []).map((entry) => entry.message)]
        .filter(Boolean)
        .join(" ");
    } catch {
      // Not JSON: the status says enough.
    }
    const limited =
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")));
    if (limited) throw new AdminError(429, "GitHub's request limit is used up for now. Try again in a few minutes.");
    // The caller's own 401/403 would read as a console login problem.
    const status = response.status === 404 || response.status === 410 ? 404 : 502;
    throw new AdminError(status, `GitHub: ${message}`);
  }

  private async token(): Promise<string> {
    const { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: pem } = this.env;
    if (!appId || !pem) {
      throw new AdminError(503, "GitHub is not connected: set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.", "setup");
    }
    if (cachedToken?.appId === appId && cachedToken.expiresAt - Date.now() > 5 * 60_000) return cachedToken.value;
    const jwt = await appJwt(appId.trim(), pem);
    const lookup = await this.send("GET", `/repos/${repository}/installation`, jwt);
    if (lookup.status === 404) {
      throw new AdminError(503, `The GitHub App is not installed on ${repository}.`, "setup");
    }
    if (lookup.status === 401) {
      throw new AdminError(503, "GitHub refused the App: check that GITHUB_APP_ID and the private key belong together.", "setup");
    }
    const installation = await this.read<{ id: number }>(lookup);
    const response = await this.send("POST", `/app/installations/${installation.id}/access_tokens`, jwt, {
      repositories: [repositoryName],
      permissions: { issues: "write", pull_requests: "read", actions: "read", contents: "read" },
    });
    if (response.status === 422) {
      throw new AdminError(
        503,
        "The GitHub App needs these permissions: Issues (write), Pull requests, Actions and Contents (read).",
        "setup",
      );
    }
    const granted = await this.read<{ token: string; expires_at: string }>(response);
    cachedToken = { appId, value: granted.token, expiresAt: Date.parse(granted.expires_at) };
    return granted.token;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response = await this.send(method, path, await this.token(), body);
    if (response.status === 401) {
      // Revoked early (key or installation changed): one new token, once.
      forgetGitHubToken();
      response = await this.send(method, path, await this.token(), body);
    }
    return this.read<T>(response);
  }

  // --- Issues ---

  async issue(number: number): Promise<GitHubIssue> {
    const raw = await this.call<RawIssue>("GET", `/repos/${repository}/issues/${number}`).catch((error: unknown) => {
      throw error instanceof AdminError && error.status === 404
        ? new AdminError(404, `Issue #${number} does not exist in ${repository}.`)
        : error;
    });
    if (raw.pull_request) throw new AdminError(400, `#${number} is a pull request, not an issue.`);
    return toIssue(raw);
  }

  /**
   * The issue already filed for a problem: by this console, the desktop
   * console, or the person who hit it ("GitHub issue" in the app's prompt).
   * Search covers all of them but lags a little, so new ones are listed too.
   */
  async findByFingerprint(fingerprint: string): Promise<GitHubIssue | null> {
    const recent = await this.call<RawIssue[]>(
      "GET",
      `/repos/${repository}/issues?state=all&labels=${crashLabel}&sort=created&direction=desc&per_page=100`,
    );
    const query = encodeURIComponent(`repo:${repository} is:issue in:body "${fingerprint}"`);
    const matches = (raw: RawIssue) => !raw.pull_request && Boolean(raw.body?.includes(`\`${fingerprint}\``));
    const listed = recent.filter(matches);
    const found = listed.length
      ? listed
      : (await this.call<{ items: RawIssue[] }>("GET", `/search/issues?per_page=20&q=${query}`)).items.filter(matches);
    const best = found.find((raw) => raw.state === "open") ?? found[0];
    return best ? toIssue(best) : null;
  }

  async createIssue(title: string, body: string): Promise<GitHubIssue> {
    await this.call("POST", `/repos/${repository}/labels`, {
      name: crashLabel,
      color: "b60205",
      description: "Reported by LatexDo's crash reporter",
    }).catch(() => undefined); // It exists already, or the issue says why not.
    return toIssue(
      await this.call<RawIssue>("POST", `/repos/${repository}/issues`, { title, body, labels: ["bug", crashLabel] }),
    );
  }

  /** Closes or reopens an issue, with a comment. Does nothing if it is there already. */
  async setState(
    number: number,
    target: { state: "open" } | { state: "closed"; reason: "completed" | "not_planned" },
    comment: string,
  ): Promise<GitHubIssue> {
    const current = await this.issue(number);
    if (current.state === target.state) return current;
    const changed = toIssue(
      await this.call<RawIssue>("PATCH", `/repos/${repository}/issues/${number}`, {
        state: target.state,
        state_reason: target.state === "open" ? "reopened" : target.reason,
      }),
    );
    // The state is what counts: a comment that fails must not undo it.
    await this.call("POST", `/repos/${repository}/issues/${number}/comments`, { body: comment }).catch(
      (error: unknown) => console.error("[admin] comment failed", errorText(error)),
    );
    return changed;
  }

  // --- Overview and reports ---

  private async releases(): Promise<GitHubSummary["releases"]> {
    const raw: RawRelease[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const path = `/repos/${repository}/releases?per_page=100&page=${page}`;
      // Releases are public, so download counts do not wait for the App's key.
      const batch = this.configured
        ? await this.call<RawRelease[]>("GET", path)
        : await this.read<RawRelease[]>(await this.send("GET", path, null));
      raw.push(...batch);
      if (batch.length < 100) break;
    }
    return raw
      .filter((release) => !release.draft && release.published_at)
      .map((release) => ({
        tag: release.tag_name,
        name: release.name || release.tag_name,
        url: release.html_url,
        publishedAt: release.published_at!,
        downloads: release.assets
          .filter((asset) => /\.(?:dmg|pkg|exe|msi|appimage|deb|rpm)$/i.test(asset.name))
          .reduce((sum, asset) => sum + asset.download_count, 0),
      }));
  }

  /** Installer downloads of every release, as GitHub counts them: updates and robots too. */
  async downloads(): Promise<{ total: number; releases: number }> {
    const releases = await this.releases();
    return { total: releases.reduce((sum, release) => sum + release.downloads, 0), releases: releases.length };
  }

  async summary(): Promise<GitHubSummary> {
    // One token for the four calls below instead of four.
    await this.token();
    const [issues, pulls, runs, releases] = await Promise.all([
      this.call<RawIssue[]>("GET", `/repos/${repository}/issues?state=open&sort=created&direction=desc&per_page=100`),
      this.call<
        Array<{
          number: number;
          title: string;
          html_url: string;
          draft?: boolean;
          updated_at: string;
          user: { login: string } | null;
          head: { ref: string };
        }>
      >("GET", `/repos/${repository}/pulls?state=open&sort=updated&direction=desc&per_page=50`),
      this.call<{
        workflow_runs: Array<{
          id: number;
          name: string | null;
          display_title: string;
          head_branch: string | null;
          status: string;
          conclusion: string | null;
          html_url: string;
          created_at: string;
        }>;
      }>("GET", `/repos/${repository}/actions/runs?per_page=15`),
      this.releases(),
    ]);
    return {
      repository,
      issues: issues.filter((issue) => !issue.pull_request).map(toIssue),
      pulls: pulls.map((pull) => ({
        number: pull.number,
        title: pull.title,
        url: pull.html_url,
        author: pull.user?.login ?? "unknown",
        draft: Boolean(pull.draft),
        branch: pull.head.ref,
        updatedAt: pull.updated_at,
      })),
      runs: runs.workflow_runs.map((run) => ({
        id: run.id,
        name: run.name ?? "workflow",
        title: run.display_title,
        branch: run.head_branch ?? "",
        status: run.status,
        conclusion: run.conclusion,
        url: run.html_url,
        createdAt: run.created_at,
      })),
      releases: releases.slice(0, 10),
    };
  }

  /** What happened since a UTC day (YYYY-MM-DD). */
  async activity(since: string): Promise<GitHubActivity> {
    await this.token();
    const search = (query: string, perPage: number) =>
      this.call<{ total_count: number; items: RawIssue[] }>(
        "GET",
        `/search/issues?per_page=${perPage}&q=${encodeURIComponent(`repo:${repository} ${query}`)}`,
      );
    const [opened, closed, merged, releases] = await Promise.all([
      search(`is:issue created:>=${since}`, 1),
      search(`is:issue closed:>=${since}`, 1),
      search(`is:pr is:merged merged:>=${since}`, 50),
      this.releases(),
    ]);
    return {
      issuesOpened: opened.total_count,
      issuesClosed: closed.total_count,
      merged: merged.items.map((pull) => ({ number: pull.number, title: pull.title, url: pull.html_url })),
      mergedTotal: merged.total_count,
      releases: releases.filter((release) => release.publishedAt.slice(0, 10) >= since),
    };
  }
}

/** The issue number in "#12", "12" or a link to this repository; null for anything else. */
export function issueNumber(link: string | null | undefined): number | null {
  const text = link?.trim() ?? "";
  const match =
    /^#?(\d{1,9})$/.exec(text) ??
    new RegExp(`^https://github\\.com/${owner}/${repositoryName}/issues/(\\d{1,9})(?:[/?#].*)?$`, "i").exec(text);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}
