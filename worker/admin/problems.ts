/*
 * Crash problems: the report server's admin API (collaborations/reports in
 * latexdo-desktop) and how each problem stays in step with its GitHub issue.
 */
import { AdminError, errorText, type AdminEnv, type Fetch } from "./http.ts";
import { type GitHub, type GitHubIssue, issueNumber } from "./github.ts";

const reportsUrl = "https://reports.latexdo.org";

export type ProblemStatus = "open" | "fixed" | "ignored" | "regressed";

export interface Problem {
  fingerprint: string;
  title: string;
  category: string;
  kind: string;
  status: ProblemStatus;
  firstSeen: number;
  lastSeen: number;
  occurrences: number;
  reports: number;
  reporters: number;
  firstVersion: string;
  lastVersion: string;
  fixedIn: string | null;
  githubIssue: string | null;
  fixedAt?: number | null;
  regressedAt?: number | null;
}

export interface Sample {
  id: string;
  kind: string;
  severity: string;
  processType: string;
  lastSeenAt: string;
  error: { name: string; message: string; stack?: string; code?: string };
  context: Record<string, string | number | boolean>;
  environment: {
    appVersion: string;
    platform: string;
    arch: string;
    osVersion: string;
    electron: string;
    chrome: string;
    node: string;
    commit?: string;
    builtAt?: string;
  };
  note?: string;
}

export interface ProblemDetail {
  issue: Problem;
  samples: Sample[];
}

export interface ReportStats {
  days: number;
  issuesByStatus: Record<ProblemStatus, number>;
  daily: Array<{ day: string; reports: number; newIssues: number }>;
  byVersion: Array<{ key: string; reports: number }>;
  byPlatform: Array<{ key: string; reports: number }>;
  byCategory: Array<{ key: string; reports: number }>;
  top: Array<{ fingerprint: string; title: string; status: ProblemStatus; reports: number }>;
  totals: { reports: number; reporters: number; samples: number };
}

export interface ProblemChanges {
  status?: ProblemStatus;
  fixedIn?: string | null;
  githubIssue?: string | null;
}

const pageSize = 200;
const maxPages = 5;

export class Reports {
  private readonly env: AdminEnv;
  private readonly fetchImpl: Fetch;

  constructor(env: AdminEnv, fetchImpl: Fetch) {
    this.env = env;
    this.fetchImpl = fetchImpl;
  }

  get configured(): boolean {
    return Boolean(this.env.REPORTS_ADMIN_TOKEN);
  }

  private async call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const token = this.env.REPORTS_ADMIN_TOKEN;
    if (!token) throw new AdminError(503, "Crash reports are not connected: set REPORTS_ADMIN_TOKEN.", "setup");
    let response: Response;
    try {
      response = await this.fetchImpl(`${reportsUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token.trim()}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new AdminError(502, `The crash-report server could not be reached: ${errorText(error)}`);
    }
    const text = await response.text();
    let answer: unknown = null;
    try {
      answer = JSON.parse(text);
    } catch {
      // Handled by the status below.
    }
    if (response.ok && answer) return answer as T;
    if (response.status === 401) {
      throw new AdminError(503, "The crash-report server refused REPORTS_ADMIN_TOKEN: it must equal its ADMIN_TOKEN.", "setup");
    }
    const reason = (answer as { error?: unknown } | null)?.error;
    throw new AdminError(
      response.status === 404 || response.status === 400 ? response.status : 502,
      typeof reason === "string" ? reason : `The crash-report server answered ${response.status}.`,
    );
  }

  /** Every problem, newest first. */
  async list(): Promise<{ problems: Problem[]; total: number }> {
    const problems: Problem[] = [];
    let total = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const answer = await this.call<{ issues: Problem[]; total?: number }>(
        `/api/issues?limit=${pageSize}&offset=${page * pageSize}`,
      );
      problems.push(...answer.issues);
      total = answer.total ?? problems.length;
      if (problems.length >= total || !answer.issues.length) break;
    }
    return { problems, total };
  }

  detail(fingerprint: string): Promise<ProblemDetail> {
    return this.call<ProblemDetail>(`/api/issues/${fingerprint}`);
  }

  async update(fingerprint: string, changes: ProblemChanges): Promise<Problem> {
    return (await this.call<{ issue: Problem }>(`/api/issues/${fingerprint}`, "PATCH", changes)).issue;
  }

  stats(days: number): Promise<ReportStats> {
    return this.call<ReportStats>(`/api/stats?days=${days}`);
  }
}

// --- The GitHub issue of a problem ----------------------------------------------

const platformNames: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };

/** A code block that its own content cannot close. */
function fenced(text: string, language = "text"): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

/** Inline code: no backticks, no line breaks, so no Markdown and no @mentions. */
const inline = (text: string) => `\`${text.replace(/[`\r\n]+/g, " ").trim() || "?"}\``;

/** The error, then its stack; most stacks start by repeating the error. */
export function errorWithStack(sample: Sample): string {
  const heading = `${sample.error.name}: ${sample.error.message}`;
  const stack = sample.error.stack;
  if (!stack) return `${heading}\n(no stack)`;
  return stack.startsWith(heading) ? stack : `${heading}\n${stack}`;
}

export function issueTitle(problem: Problem): string {
  return `${problem.category === "crash" ? "[Crash]" : "[Bug]"} ${problem.title}`.replace(/\s+/g, " ").slice(0, 200);
}

/**
 * The public issue. What people wrote in their notes was sent to the
 * maintainers, not published, so the issue only says that there are notes.
 */
export function issueBody({ issue, samples }: ProblemDetail): string {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
  const people = issue.reporters === 1 ? "1 person" : `${issue.reporters} people`;
  const lines = [
    `- **Fingerprint:** \`${issue.fingerprint}\``,
    `- **Kind:** ${inline(issue.kind)} (${inline(issue.category)})`,
    `- **Reports:** ${plural(issue.reports, "report")} from ${people}, ${plural(issue.occurrences, "occurrence")}`,
    `- **Versions:** ${inline(issue.firstVersion)} to ${inline(issue.lastVersion)}`,
    `- **Seen:** ${day(issue.firstSeen)} to ${day(issue.lastSeen)}`,
  ];
  const sample = samples[0];
  if (sample) {
    const env = sample.environment;
    const context = Object.entries(sample.context);
    lines.push(
      `- **Latest system:** ${inline(`${platformNames[env.platform] ?? env.platform} ${env.osVersion} (${env.arch})`)}, Electron ${inline(env.electron)}${env.commit ? `, build ${inline(env.commit.slice(0, 12))}` : ""}`,
      "",
      "### Error",
      "",
      fenced(errorWithStack(sample)),
    );
    if (context.length) {
      lines.push("", "### Context", "", fenced(JSON.stringify(sample.context, null, 2), "json"));
    }
    const notes = samples.filter((entry) => entry.note).length;
    if (notes) lines.push("", `_${plural(notes, "report")} came with a private note; read it in the admin console._`);
  }
  lines.push("", "<sub>Filed from LatexDo's crash reports. Personal paths, email addresses and tokens were removed.</sub>");
  return lines.join("\n");
}

export interface GitHubOutcome {
  issue: GitHubIssue | null;
  /** The change was saved, but GitHub did not follow: say so. */
  error: string | null;
}

/** Finds or files the problem's issue and links it; never files a second one. */
export async function fileIssue(
  reports: Reports,
  github: GitHub,
  fingerprint: string,
): Promise<{ problem: Problem; issue: GitHubIssue; created: boolean }> {
  const detail = await reports.detail(fingerprint);
  const linked = issueNumber(detail.issue.githubIssue);
  if (linked) return { problem: detail.issue, issue: await github.issue(linked), created: false };
  const existing = await github.findByFingerprint(fingerprint);
  const issue = existing ?? (await github.createIssue(issueTitle(detail.issue), issueBody(detail)));
  try {
    const problem = await reports.update(fingerprint, { githubIssue: issue.url });
    return { problem, issue, created: !existing };
  } catch (error) {
    // Pressing the button again finds this issue and only links it.
    throw new AdminError(502, `Issue #${issue.number} is on GitHub but could not be linked: ${errorText(error)} Try again.`);
  }
}

export async function linkIssue(
  reports: Reports,
  github: GitHub,
  fingerprint: string,
  link: string | null,
): Promise<{ problem: Problem; issue: GitHubIssue | null }> {
  if (!link?.trim()) return { problem: await reports.update(fingerprint, { githubIssue: null }), issue: null };
  const number = issueNumber(link);
  if (!number) throw new AdminError(400, "Enter an issue number (#12) or its link on latexdo/latexdo-desktop.");
  const issue = await github.issue(number);
  return { problem: await reports.update(fingerprint, { githubIssue: issue.url }), issue };
}

/** Changes a problem, then makes its GitHub issue say the same. */
export async function triage(
  reports: Reports,
  github: GitHub,
  fingerprint: string,
  change: { status: "open" | "fixed" | "ignored"; fixedIn: string | null },
): Promise<{ problem: Problem; github: GitHubOutcome }> {
  const problem = await reports.update(fingerprint, change);
  const number = issueNumber(problem.githubIssue);
  if (!number) return { problem, github: { issue: null, error: null } };
  try {
    const issue =
      change.status === "open"
        ? await github.setState(number, { state: "open" }, "Reopened: this problem is not solved yet.")
        : change.status === "ignored"
          ? await github.setState(number, { state: "closed", reason: "not_planned" }, "Closed: this will not be worked on.")
          : await github.setState(
              number,
              { state: "closed", reason: "completed" },
              change.fixedIn
                ? `Fixed in LatexDo ${change.fixedIn}. If it still happens there, a new crash report reopens this issue.`
                : "Fixed; the next LatexDo build has it. If it still happens there, a new crash report reopens this issue.",
            );
    return { problem, github: { issue, error: null } };
  } catch (error) {
    return { problem, github: { issue: null, error: errorText(error) } };
  }
}

const maxReopenedPerRun = 5;

/**
 * Reopens the issues of problems that came back after their fix. Only when the
 * problem came back after the issue was closed: one a maintainer closed since
 * then stays closed.
 */
export async function reopenRegressions(
  reports: Reports,
  github: GitHub,
): Promise<{ reopened: number[]; errors: string[] }> {
  const reopened: number[] = [];
  const errors: string[] = [];
  const { problems } = await reports.list();
  const candidates = problems
    .filter((problem) => problem.status === "regressed" && problem.regressedAt && issueNumber(problem.githubIssue))
    .sort((left, right) => right.regressedAt! - left.regressedAt!)
    .slice(0, 15);
  for (const problem of candidates) {
    if (reopened.length >= maxReopenedPerRun) break;
    const number = issueNumber(problem.githubIssue)!;
    try {
      const issue = await github.issue(number);
      if (issue.state !== "closed" || !issue.closedAt || Date.parse(issue.closedAt) >= problem.regressedAt!) continue;
      const version = /^[\w.+-]{1,40}$/.test(problem.lastVersion) ? ` in LatexDo ${problem.lastVersion}` : "";
      await github.setState(
        number,
        { state: "open" },
        `Reopened: this problem was reported again${version}, after its fix${problem.fixedIn ? ` in ${problem.fixedIn}` : ""}.`,
      );
      reopened.push(number);
    } catch (error) {
      errors.push(`#${number}: ${errorText(error)}`);
    }
  }
  return { reopened, errors };
}
