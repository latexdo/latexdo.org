// Written reports: one set of numbers, shown on the page and saved as Markdown
// or CSV. Pure functions, tested in worker/test/admin.test.mjs.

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
}

export interface Stats {
  days: number;
  issuesByStatus: Record<ProblemStatus, number>;
  daily: Array<{ day: string; reports: number; newIssues: number }>;
  byVersion: Array<{ key: string; reports: number }>;
  byPlatform: Array<{ key: string; reports: number }>;
  top: Array<{ fingerprint: string; title: string; status: ProblemStatus; reports: number }>;
  totals: { reports: number; reporters: number; samples: number };
}

export interface ReportData {
  days: number;
  since: string;
  generatedAt: number;
  stats: Stats;
  previousReports: number;
  problems: Problem[];
  github: {
    data: {
      issuesOpened: number;
      issuesClosed: number;
      merged: Array<{ number: number; title: string; url: string }>;
      mergedTotal: number;
      releases: Array<{ tag: string; name: string; url: string; publishedAt: string; downloads: number }>;
    } | null;
    error: string | null;
  };
}

export interface ReportSection {
  title: string;
  /** Shown when there are no rows. */
  empty: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface WrittenReport {
  title: string;
  period: string;
  facts: Array<{ label: string; value: string; detail: string }>;
  sections: ReportSection[];
}

export const platformNames: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };
export const statusNames: Record<ProblemStatus, string> = {
  open: "Open",
  fixed: "Fixed",
  ignored: "Ignored",
  regressed: "Came back",
};

const day = (time: number) => new Date(time).toISOString().slice(0, 10);

function change(current: number, previous: number, days: number): string {
  if (!previous) return current ? `none in the ${days} days before` : `same as the ${days} days before`;
  const percent = Math.round(((current - previous) / previous) * 100);
  if (!percent) return `same as the ${days} days before`;
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}% on the ${days} days before (${previous})`;
}

export function writeReport(data: ReportData): WrittenReport {
  const { stats, days } = data;
  const start = Date.parse(`${data.since}T00:00:00Z`);
  const reports = stats.daily.reduce((sum, entry) => sum + entry.reports, 0);
  const fresh = data.problems.filter((problem) => problem.firstSeen >= start);
  const attention = data.problems
    .filter((problem) => problem.status === "open" || problem.status === "regressed")
    .sort(
      (a, b) =>
        Number(b.status === "regressed") - Number(a.status === "regressed") ||
        b.reporters - a.reporters ||
        b.reports - a.reports,
    );
  const problemRow = (problem: Problem) => [
    problem.title,
    statusNames[problem.status],
    problem.reports,
    problem.reporters,
    problem.lastVersion,
    problem.githubIssue ?? "not filed",
  ];
  const problemColumns = ["Problem", "Status", "Reports", "People", "Last version", "GitHub issue"];
  const share = (count: number) => (reports ? `${Math.round((count / reports) * 100)}%` : "0%");

  const facts = [
    { label: "Crash reports", value: String(reports), detail: change(reports, data.previousReports, days) },
    { label: "New problems", value: String(fresh.length), detail: "seen for the first time" },
    {
      label: "Need attention",
      value: String(attention.length),
      detail: `${stats.issuesByStatus.regressed} came back after a fix`,
    },
  ];
  const sections: ReportSection[] = [
    { title: "Needs attention", empty: "No open problem.", columns: problemColumns, rows: attention.slice(0, 15).map(problemRow) },
    { title: "New problems", empty: "No new problem in this period.", columns: problemColumns, rows: fresh.slice(0, 15).map(problemRow) },
    {
      title: "Most reported in this period",
      empty: "No crash report in this period.",
      columns: ["Problem", "Status", "Reports", "Share"],
      rows: stats.top.map((row) => [row.title, statusNames[row.status], row.reports, share(row.reports)]),
    },
    {
      title: "By LatexDo version",
      empty: "No crash report in this period.",
      columns: ["Version", "Reports", "Share"],
      rows: stats.byVersion.map((row) => [row.key, row.reports, share(row.reports)]),
    },
    {
      title: "By system",
      empty: "No crash report in this period.",
      columns: ["System", "Reports", "Share"],
      rows: stats.byPlatform.map((row) => [platformNames[row.key] ?? row.key, row.reports, share(row.reports)]),
    },
  ];
  const github = data.github.data;
  if (github) {
    facts.push({
      label: "GitHub issues",
      value: `${github.issuesClosed} closed`,
      detail: `${github.issuesOpened} opened`,
    });
    sections.push(
      {
        title: `Merged pull requests (${github.mergedTotal})`,
        empty: "Nothing was merged in this period.",
        columns: ["Pull request", "Link"],
        rows: github.merged.map((pull) => [pull.title, pull.url]),
      },
      {
        title: "Releases",
        empty: "No release in this period.",
        columns: ["Release", "Published", "Downloads so far"],
        rows: github.releases.map((release) => [release.name, release.publishedAt.slice(0, 10), release.downloads]),
      },
    );
  } else {
    sections.push({ title: "GitHub", empty: `Not included: ${data.github.error ?? "no answer"}`, columns: [], rows: [] });
  }
  return {
    title: "LatexDo quality report",
    period: `${data.since} to ${day(data.generatedAt)} (UTC, ${days} days)`,
    facts,
    sections,
  };
}

function markdownCell(value: string | number): string {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/[|<>*_`[\]]/g, (character) => (character === "<" ? "&lt;" : character === ">" ? "&gt;" : `\\${character}`))
    .replace(/\s+/g, " ");
}

export function reportMarkdown(report: WrittenReport): string {
  const lines = [`# ${report.title}`, "", report.period, ""];
  for (const fact of report.facts) lines.push(`- **${fact.label}:** ${fact.value} (${fact.detail})`);
  for (const section of report.sections) {
    lines.push("", `## ${section.title}`, "");
    if (!section.rows.length) {
      lines.push(section.empty);
      continue;
    }
    lines.push(`| ${section.columns.join(" | ")} |`, `| ${section.columns.map(() => "---").join(" | ")} |`);
    for (const row of section.rows) {
      // Links stay clickable; everything else is escaped.
      const cells = row.map((cell) => (/^https:\/\/github\.com\/[\w./-]+$/.test(String(cell)) ? cell : markdownCell(cell)));
      lines.push(`| ${cells.join(" | ")} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Crash titles come from other people: a spreadsheet must not run one as a formula.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Every problem on the server, one per line. */
export function problemsCsv(problems: Problem[]): string {
  const rows: Array<Array<string | number>> = [
    ["fingerprint", "title", "status", "kind", "category", "reports", "people", "occurrences", "first_seen", "last_seen", "first_version", "last_version", "fixed_in", "github_issue"],
    ...problems.map((problem) => [
      problem.fingerprint,
      problem.title,
      problem.status,
      problem.kind,
      problem.category,
      problem.reports,
      problem.reporters,
      problem.occurrences,
      new Date(problem.firstSeen).toISOString(),
      new Date(problem.lastSeen).toISOString(),
      problem.firstVersion,
      problem.lastVersion,
      problem.fixedIn ?? "",
      problem.githubIssue ?? "",
    ]),
  ];
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
