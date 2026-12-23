// latexdo.org/admin. Everything shown comes from /admin/api (worker/admin) and
// is written with textContent: crash titles and stacks are other people's text.
import {
  platformNames,
  problemsCsv,
  reportMarkdown,
  statusNames,
  writeReport,
  type Problem,
  type ReportData,
  type Stats,
} from "./report.js";

interface Part<T> {
  data: T | null;
  error: string | null;
}
interface Issue {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  reason: string | null;
  createdAt: string;
  author: string;
  labels: string[];
}
interface Sample {
  id: string;
  processType: string;
  severity: string;
  lastSeenAt: string;
  error: { name: string; message: string; stack?: string; code?: string };
  context: Record<string, string | number | boolean>;
  environment: { appVersion: string; platform: string; arch: string; osVersion: string; electron: string; commit?: string };
  note?: string;
}
interface Overview {
  email: string;
  services: Array<{ name: string; url: string; ok: boolean; detail: string; ms: number | null }>;
  feed: Part<{ version: string; release: string; publishedAt: string; expiresAt: string }>;
  stats: Part<Stats>;
}
interface Detail {
  problem: Problem;
  samples: Sample[];
  github: { issue: Issue | null; error: string | null };
}
interface GitHubPage {
  repository: string;
  issues: Issue[];
  pulls: Array<{ number: number; title: string; url: string; author: string; draft: boolean; branch: string; updatedAt: string }>;
  runs: Array<{ id: number; name: string; title: string; branch: string; status: string; conclusion: string | null; url: string; createdAt: string }>;
  releases: Array<{ tag: string; name: string; url: string; publishedAt: string; downloads: number }>;
}

// --- Small helpers ------------------------------------------------------------

type Child = Node | string | null | false;
type Props = Record<string, string | boolean | ((event: Event) => void)>;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") element.addEventListener(name, value);
    else if (typeof value === "boolean") element.toggleAttribute(name, value);
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((child): child is Node | string => child !== null && child !== false));
  return element;
}

const number = (value: number) => value.toLocaleString("en");
const date = (value: string | number) =>
  new Date(value).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });

function ago(value: string | number): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

const time = (value: string | number) => h("span", { title: new Date(value).toLocaleString("en") }, ago(value));

function externalLink(url: string, text: string): HTMLElement {
  // Only links to GitHub are ever shown; anything else stays plain text.
  return url.startsWith("https://github.com/")
    ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text)
    : h("span", {}, text);
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/admin/api/${path}`, {
      method,
      redirect: "manual",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("No connection. Check your network and try again.");
  }
  // Access answers an expired login with a redirect to its login page.
  if (response.type === "opaqueredirect") throw new Error("Your login has expired. Reload the page to sign in again.");
  const answer = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !answer) throw new Error(answer?.error ?? `The server answered ${response.status}.`);
  return answer;
}

const errorNotice = (message: string, retry?: () => void) =>
  h("div", { class: "notice is-error", role: "alert" }, h("p", {}, message), retry ? h("button", { click: retry }, "Try again") : null);

const card = (title: string, ...children: Child[]) => h("section", { class: "card" }, h("h2", {}, title), ...children);

const pill = (text: string, tone: string) => h("span", { class: `pill is-${tone}` }, text);
const statusTones: Record<Problem["status"], string> = { regressed: "bad", open: "warn", fixed: "good", ignored: "quiet" };
const statusPill = (status: Problem["status"]) => pill(statusNames[status], statusTones[status]);

function table(columns: string[], rows: Array<Array<Node | string | number>>): HTMLElement {
  return h(
    "div",
    { class: "table-scroll" },
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, ...columns.map((column) => h("th", { scope: "col" }, column)))),
      h(
        "tbody",
        {},
        ...rows.map((row) =>
          h(
            "tr",
            {},
            ...row.map((cell) =>
              typeof cell === "number" ? h("td", { class: "number" }, number(cell)) : h("td", {}, cell),
            ),
          ),
        ),
      ),
    ),
  );
}

const fact = (label: string, value: string, detail: string) =>
  h("div", { class: "fact" }, h("span", { class: "fact-label" }, label), h("strong", {}, value), h("span", { class: "muted" }, detail));

function save(name: string, type: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// --- Chart: crash reports per day -----------------------------------------------

function svg(tag: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function dailyChart(daily: Stats["daily"]): HTMLElement {
  const width = 720;
  const height = 180;
  const left = 34;
  const bottom = 24;
  const top = 10;
  const plot = height - bottom - top;
  const highest = Math.max(...daily.map((entry) => entry.reports), 1);
  const magnitude = 10 ** Math.floor(Math.log10(highest));
  const step = Math.max(1, [0.5, 1, 2, 5].map((unit) => unit * magnitude).find((unit) => highest / unit <= 4) ?? magnitude);
  const roundStep = Math.ceil(step);
  const limit = Math.ceil(highest / roundStep) * roundStep;
  const y = (value: number) => top + plot - (value / limit) * plot;
  const slot = (width - left) / daily.length;
  const bar = Math.max(1, Math.min(24, slot - 2));

  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "group", "aria-label": "Crash reports per day", class: "chart" });
  for (let value = 0; value <= limit; value += roundStep) {
    root.append(svg("line", { x1: left, x2: width, y1: y(value), y2: y(value), class: value ? "grid" : "baseline" }));
    const label = svg("text", { x: left - 6, y: y(value) + 4, "text-anchor": "end" });
    label.textContent = number(value);
    root.append(label);
  }
  const tooltip = h("div", { class: "tooltip", hidden: true });
  const frame = h("div", { class: "chart-frame" }, root, tooltip);
  const every = Math.ceil(daily.length / 6);
  daily.forEach((entry, index) => {
    const x = left + slot * index + (slot - bar) / 2;
    const tall = (entry.reports / limit) * plot;
    const group = svg("g", { class: "bar", tabindex: 0, role: "img", "aria-label": `${entry.day}: ${entry.reports} reports, ${entry.newIssues} new problems` });
    group.append(svg("rect", { x: left + slot * index, y: top, width: slot, height: plot, fill: "transparent" }));
    if (tall > 0) {
      const radius = Math.min(4, bar / 2, tall);
      const base = top + plot;
      group.append(
        svg("path", {
          class: "mark",
          d: `M${x} ${base}V${base - tall + radius}q0 ${-radius} ${radius} ${-radius}h${bar - 2 * radius}q${radius} 0 ${radius} ${radius}V${base}Z`,
        }),
      );
    }
    const show = () => {
      tooltip.replaceChildren(
        h("span", {}, date(`${entry.day}T12:00:00Z`)),
        h("strong", {}, `${number(entry.reports)} reports`),
        h("span", {}, `${number(entry.newIssues)} new problems`),
      );
      tooltip.hidden = false;
      const center = ((left + slot * (index + 0.5)) / width) * 100;
      tooltip.style.left = `${Math.min(85, Math.max(15, center))}%`;
    };
    const hide = () => {
      tooltip.hidden = true;
    };
    group.addEventListener("pointerenter", show);
    group.addEventListener("pointerleave", hide);
    group.addEventListener("focus", show);
    group.addEventListener("blur", hide);
    root.append(group);
    if (index % every === 0) {
      const label = svg("text", { x: left + slot * (index + 0.5), y: height - 6, "text-anchor": "middle" });
      label.textContent = new Date(`${entry.day}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short" });
      root.append(label);
    }
  });
  return h(
    "div",
    {},
    frame,
    h(
      "details",
      {},
      h("summary", {}, "Show as a table"),
      table(["Day (UTC)", "Reports", "New problems"], daily.map((entry) => [entry.day, entry.reports, entry.newIssues])),
    ),
  );
}

// --- Pages ----------------------------------------------------------------------

const main = document.querySelector<HTMLElement>("#main")!;
let visit = 0;

/** Loads a page; a slower answer for a page already left is dropped. */
async function page<T>(title: string, load: () => Promise<T>, render: (data: T) => Child[]): Promise<void> {
  const current = ++visit;
  document.title = `${title} · LatexDo admin`;
  main.replaceChildren(h("h1", {}, title), h("p", { class: "muted", role: "status" }, "Loading…"));
  try {
    const data = await load();
    if (current !== visit) return;
    main.replaceChildren(h("h1", {}, title), ...render(data).filter((child): child is Node | string => Boolean(child)));
  } catch (error) {
    if (current !== visit) return;
    main.replaceChildren(h("h1", {}, title), errorNotice((error as Error).message, () => void route()));
  }
}

function feedNotice(feed: Overview["feed"]): HTMLElement {
  if (!feed.data) return errorNotice(`Update feed: ${feed.error}`);
  const expires = Date.parse(feed.data.expiresAt);
  const days = Math.floor((expires - Date.now()) / 86_400_000);
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    return h(
      "div",
      { class: "notice is-error", role: "alert" },
      h("p", {}, h("strong", {}, "The update feed has expired. "), `Installed apps refuse updates since ${new Date(expires).toLocaleString("en")}. Renew it or publish a release.`),
    );
  }
  return h(
    "div",
    { class: `notice ${days < 7 ? "is-warning" : "is-good"}` },
    h("p", {}, h("strong", {}, days < 7 ? "The update feed expires soon. " : "The update feed is valid. "), `LatexDo ${feed.data.version}, until ${date(expires)} (${days} days).`),
  );
}

const overviewPage = () =>
  page("Overview", () => api<Overview>("overview"), ({ email, services, feed, stats }) => {
    document.querySelector("#who")!.textContent = email;
    const data = stats.data;
    return [
      feedNotice(feed),
      data
        ? h(
            "div",
            { class: "facts" },
            fact("Reports, 30 days", number(data.daily.reduce((sum, entry) => sum + entry.reports, 0)), `${number(data.totals.reports)} in all`),
            fact("Open problems", number(data.issuesByStatus.open), "waiting for a fix"),
            fact("Came back", number(data.issuesByStatus.regressed), "reported again after a fix"),
            fact("People", number(data.totals.reporters), "sent at least one report"),
          )
        : errorNotice(`Crash reports: ${stats.error}`),
      data ? card("Crash reports per day, last 30 days", dailyChart(data.daily)) : null,
      card(
        "Services",
        table(
          ["Service", "State", "Answer time"],
          services.map((service) => [service.name, pill(service.detail, service.ok ? "good" : "bad"), service.ms === null ? "–" : `${service.ms} ms`]),
        ),
      ),
    ];
  });

const filters = { status: "attention", text: "" };

const crashesPage = () =>
  page("Crash reports", () => api<{ problems: Problem[]; total: number }>("problems"), ({ problems, total }) => {
    const list = h("div", { class: "problems" });
    const draw = () => {
      const query = filters.text.trim().toLowerCase();
      const visible = problems.filter(
        (problem) =>
          (filters.status === "all" ||
            (filters.status === "attention" ? problem.status === "open" || problem.status === "regressed" : problem.status === filters.status)) &&
          `${problem.title} ${problem.kind} ${problem.lastVersion} ${problem.fingerprint}`.toLowerCase().includes(query),
      );
      list.replaceChildren(
        ...visible.map((problem) =>
          h(
            "a",
            { href: `#/crashes/${problem.fingerprint}`, class: "problem" },
            h("span", { class: "problem-title" }, problem.title),
            h(
              "span",
              { class: "meta" },
              statusPill(problem.status),
              h("span", {}, `${number(problem.reports)} reports`),
              h("span", {}, problem.reporters === 1 ? "1 person" : `${number(problem.reporters)} people`),
              h("span", {}, problem.lastVersion),
              time(problem.lastSeen),
              problem.githubIssue ? h("span", {}, "On GitHub") : null,
            ),
          ),
        ),
      );
      if (!visible.length) {
        list.append(h("p", { class: "muted" }, problems.length ? "No problem matches." : "No crash reports yet."));
      }
    };
    const status = h(
      "select",
      { "aria-label": "Status", change: () => { filters.status = status.value; draw(); } },
      ...Object.entries({ attention: "Need attention", all: "All", ...statusNames }).map(([value, label]) =>
        h("option", { value, selected: value === filters.status }, label),
      ),
    );
    const search = h("input", {
      type: "search",
      placeholder: "Search",
      "aria-label": "Search problems",
      value: filters.text,
      input: () => { filters.text = search.value; draw(); },
    });
    const message = h("span", { class: "muted", role: "status" });
    const sync = h(
      "button",
      {
        click: async () => {
          sync.disabled = true;
          message.textContent = "Checking GitHub…";
          try {
            const { reopened, errors } = await api<{ reopened: number[]; errors: string[] }>("sync", "POST", {});
            message.textContent = [
              reopened.length ? `Reopened ${reopened.map((issue) => `#${issue}`).join(", ")}.` : "GitHub is up to date.",
              ...errors,
            ].join(" ");
          } catch (error) {
            message.textContent = (error as Error).message;
          }
          sync.disabled = false;
        },
      },
      "Sync with GitHub",
    );
    draw();
    return [
      h("div", { class: "toolbar" }, status, search, sync, message),
      total > problems.length ? h("p", { class: "muted" }, `Showing the newest ${number(problems.length)} of ${number(total)} problems.`) : null,
      list,
    ];
  });

function sampleView(sample: Sample, open: boolean): HTMLElement {
  const env = sample.environment;
  const heading = `${sample.error.name}: ${sample.error.message}`;
  const stack = sample.error.stack ?? "(no stack)";
  const facts: Array<[string, string]> = [
    ["Process", sample.processType],
    ["Electron", env.electron],
    ...(env.commit ? [["Build", env.commit.slice(0, 12)] as [string, string]] : []),
    ...(sample.error.code ? [["Code", sample.error.code] as [string, string]] : []),
    ...Object.entries(sample.context).map(([key, value]) => [key, String(value)] as [string, string]),
  ];
  return h(
    "details",
    { class: "sample", open },
    h("summary", {}, `${env.appVersion} · ${platformNames[env.platform] ?? env.platform} ${env.osVersion} (${env.arch}) · `, time(sample.lastSeenAt), sample.note ? " · has a note" : null),
    sample.note ? h("blockquote", {}, sample.note) : null,
    h("pre", {}, stack.startsWith(heading) ? stack : `${heading}\n${stack}`),
    h("dl", {}, ...facts.flatMap(([key, value]) => [h("dt", {}, key), h("dd", {}, value)])),
  );
}

/** When the problem and its GitHub issue say different things, what to do about it. */
function mismatch(problem: Problem, issue: Issue): string | null {
  const active = problem.status === "open" || problem.status === "regressed";
  if (active && issue.state === "closed") {
    return issue.reason === "not_planned"
      ? "The issue was closed as not planned. Ignore the problem here, or reopen both."
      : "The issue is closed. If a fix was made, mark the problem fixed here so people are told to update.";
  }
  if (!active && issue.state === "open") {
    return `The problem is ${statusNames[problem.status].toLowerCase()} here but its issue is open. Choose again below to bring them in step.`;
  }
  return null;
}

function problemPage(fingerprint: string): Promise<void> {
  const render = (data: Detail, notice: Child = null): Child[] => {
    const { problem, samples, github } = data;
    const message = h("div", { role: "status" });
    if (notice) message.append(notice);
    const buttons: HTMLButtonElement[] = [];
    const act = async (work: () => Promise<Child>) => {
      for (const button of buttons) button.disabled = true;
      message.replaceChildren(h("p", { class: "muted" }, "Saving…"));
      const current = visit;
      try {
        const done = await work();
        const fresh = await api<Detail>(`problems/${fingerprint}`);
        if (current === visit) main.replaceChildren(h("h1", {}, "Crash report"), ...render(fresh, done).filter((child): child is Node | string => Boolean(child)));
      } catch (error) {
        message.replaceChildren(errorNotice((error as Error).message));
        for (const button of buttons) button.disabled = false;
      }
    };
    const button = (label: string, work: () => Promise<Child>, primary = false) => {
      const element = h("button", { ...(primary ? { class: "primary" } : {}), click: () => void act(work) }, label);
      buttons.push(element);
      return element;
    };
    const good = (text: string) => h("div", { class: "notice is-good" }, h("p", {}, text));
    const triage = async (status: "open" | "fixed" | "ignored", fixedIn: string | null, text: string): Promise<Child> => {
      const result = await api<{ github: { issue: Issue | null; error: string | null } }>(`problems/${fingerprint}`, "PATCH", { status, fixedIn });
      if (result.github.error) return errorNotice(`${text} But GitHub did not follow: ${result.github.error}`);
      const issue = result.github.issue;
      return good(issue ? `${text} Issue #${issue.number} is ${issue.state}.` : text);
    };
    const version = h("input", { placeholder: "2.0.1", "aria-label": "Fixed in version", inputmode: "decimal", value: problem.fixedIn ?? "" });
    const link = h("input", { placeholder: "#12 or link", "aria-label": "GitHub issue", value: github.issue ? `#${github.issue.number}` : (problem.githubIssue ?? "") });
    const apart = github.issue ? mismatch(problem, github.issue) : null;
    const saveLink = (value: string | null) => async () => {
      await api(`problems/${fingerprint}/issue`, "PUT", { link: value });
      return good(value ? "Linked." : "Unlinked. The issue itself is unchanged.");
    };

    return [
      h("p", {}, h("a", { href: "#/crashes" }, "← All crash reports")),
      h(
        "section",
        { class: "card" },
        h("h2", {}, problem.title),
        h("p", { class: "meta" }, statusPill(problem.status), h("span", {}, problem.kind), problem.fixedIn ? h("span", {}, `Fixed in ${problem.fixedIn}`) : null, h("code", {}, problem.fingerprint)),
        h(
          "div",
          { class: "facts" },
          fact("Reports", number(problem.reports), `${number(problem.occurrences)} occurrences`),
          fact("People", number(problem.reporters), "distinct installs"),
          fact("Versions", problem.lastVersion, problem.firstVersion === problem.lastVersion ? "only this one" : `since ${problem.firstVersion}`),
          fact("Last seen", ago(problem.lastSeen), `first on ${date(problem.firstSeen)}`),
        ),
        message,
        apart ? h("div", { class: "notice is-warning" }, h("p", {}, apart)) : null,
        h("h3", {}, "Decide"),
        h(
          "div",
          { class: "toolbar" },
          version,
          button("Mark fixed", async () => {
            const value = version.value.trim();
            if (value && !/^\d+\.\d+\.\d+$/.test(value)) throw new Error("Enter a version like 2.0.1, or leave it empty for the next build.");
            return triage("fixed", value || null, value ? `Marked fixed in ${value}.` : "Marked fixed for the next build.");
          }, true),
          problem.status === "ignored" && !apart ? null : button("Ignore", () => triage("ignored", null, "Ignored.")),
          problem.status === "open" && !apart ? null : button("Reopen", () => triage("open", null, "Reopened.")),
        ),
        h("p", { class: "muted" }, "People who report it again are told to update to the version you enter. The linked GitHub issue is closed or reopened with it."),
        h("h3", {}, "GitHub"),
        github.issue
          ? h("p", { class: "meta" }, externalLink(github.issue.url, `#${github.issue.number} ${github.issue.title}`), pill(github.issue.state === "open" ? "Open" : github.issue.reason === "not_planned" ? "Not planned" : "Closed", github.issue.state === "open" ? "warn" : "good"))
          : github.error
            ? errorNotice(`GitHub: ${github.error}`)
            : null,
        h(
          "div",
          { class: "toolbar" },
          problem.githubIssue
            ? null
            : button("Create GitHub issue", async () => {
                if (!confirm("This opens a public issue with the error, stack trace and versions. Private notes are left out. Continue?")) return null;
                const result = await api<{ created: boolean; issue: Issue }>(`problems/${fingerprint}/issue`, "POST", {});
                return good(result.created ? `Created issue #${result.issue.number}.` : `Issue #${result.issue.number} already existed: linked it.`);
              }, true),
          link,
          button("Save link", () => {
            const value = link.value.trim();
            return saveLink(value || null)();
          }),
          problem.githubIssue ? button("Unlink", saveLink(null)) : null,
        ),
      ),
      card(
        `Newest samples (${samples.length})`,
        ...(samples.length ? samples.map((sample, index) => sampleView(sample, index === 0)) : [h("p", { class: "muted" }, "Samples are deleted after 180 days; the counts stay.")]),
      ),
    ];
  };
  return page("Crash report", () => api<Detail>(`problems/${fingerprint}`), (data) => render(data));
}

const githubPage = () =>
  page("GitHub", () => api<GitHubPage>("github"), ({ repository, issues, pulls, runs, releases }) => {
    const none = (text: string) => h("p", { class: "muted" }, text);
    const result = (run: GitHubPage["runs"][number]) =>
      run.status !== "completed"
        ? pill(run.status.replace(/_/g, " "), "warn")
        : pill(run.conclusion ?? "done", run.conclusion === "success" ? "good" : run.conclusion === "failure" || run.conclusion === "timed_out" ? "bad" : "quiet");
    return [
      h("p", { class: "muted" }, externalLink(`https://github.com/${repository}`, repository)),
      card(
        `Open issues (${issues.length}${issues.length === 100 ? "+" : ""})`,
        issues.length
          ? table(["Issue", "Labels", "By", "Opened"], issues.map((issue) => [externalLink(issue.url, `#${issue.number} ${issue.title}`), issue.labels.join(", "), issue.author, time(issue.createdAt)]))
          : none("No open issue."),
      ),
      card(
        `Open pull requests (${pulls.length})`,
        pulls.length
          ? table(["Pull request", "Branch", "By", "Updated"], pulls.map((pull) => [externalLink(pull.url, `#${pull.number} ${pull.title}${pull.draft ? " (draft)" : ""}`), pull.branch, pull.author, time(pull.updatedAt)]))
          : none("No open pull request."),
      ),
      card(
        "Latest workflow runs",
        runs.length
          ? table(["Run", "Branch", "Result", "Started"], runs.map((run) => [externalLink(run.url, `${run.name}: ${run.title}`), run.branch, result(run), time(run.createdAt)]))
          : none("No run yet."),
      ),
      card(
        "Releases",
        releases.length
          ? table(["Release", "Published", "Downloads"], releases.map((release) => [externalLink(release.url, release.name), date(release.publishedAt), release.downloads]))
          : none("No release yet."),
      ),
    ];
  });

let reportDays = 30;

const reportPage = () =>
  page("Reports", () => api<ReportData>(`report?days=${reportDays}`), (data) => {
    const report = writeReport(data);
    const name = `latexdo-report-${data.since}-${reportDays}d`;
    const range = h(
      "select",
      { "aria-label": "Period", change: () => { reportDays = Number(range.value); void reportPage(); } },
      ...[7, 30, 90].map((days) => h("option", { value: String(days), selected: days === reportDays }, `Last ${days} days`)),
    );
    return [
      h(
        "div",
        { class: "toolbar" },
        range,
        h("button", { class: "primary", click: () => window.print() }, "Print or save as PDF"),
        h("button", { click: () => save(`${name}.md`, "text/markdown", reportMarkdown(report)) }, "Download Markdown"),
        h("button", { click: () => save(`latexdo-problems-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv", problemsCsv(data.problems)) }, "Download all problems (CSV)"),
      ),
      h(
        "article",
        { class: "card report" },
        h("h2", {}, report.title),
        h("p", { class: "muted" }, report.period),
        h("div", { class: "facts" }, ...report.facts.map((entry) => fact(entry.label, entry.value, entry.detail))),
        dailyChart(data.stats.daily),
        ...report.sections.flatMap((section) => [
          h("h3", {}, section.title),
          section.rows.length
            ? table(section.columns, section.rows.map((row) => row.map((cell) => {
                const issue = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:issues|pull)\/(\d+)$/.exec(String(cell));
                return issue ? externalLink(String(cell), `#${issue[1]}`) : cell;
              })))
            : h("p", { class: "muted" }, section.empty),
        ]),
      ),
    ];
  });

function route(): Promise<void> {
  const hash = location.hash.replace(/^#\/?/, "");
  const [section] = hash.split("/");
  document.querySelectorAll<HTMLAnchorElement>("nav a").forEach((link) => {
    if (link.dataset.section === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const problem = /^crashes\/([0-9a-f]{16,64})$/.exec(hash);
  if (problem) return problemPage(problem[1]);
  if (section === "crashes") return crashesPage();
  if (section === "github") return githubPage();
  if (section === "reports") return reportPage();
  return overviewPage();
}

window.addEventListener("hashchange", () => {
  window.scrollTo(0, 0);
  void route();
});
void route();
