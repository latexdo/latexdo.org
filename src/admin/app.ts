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
  githubConnected: boolean;
  services: Array<{ name: string; url: string; ok: boolean; detail: string; ms: number | null }>;
  feed: Part<{ version: string; release: string; publishedAt: string; expiresAt: string }>;
  stats: Part<Stats>;
}
interface UsagePage {
  downloads: Part<{ total: number; releases: number }>;
  usage: Part<{
    since: string | null;
    computersToday: number;
    computersPerDay: number | null;
    downloads: { person: number; update: number; robot: number };
    people: { total: number; active: number; stopped: number } | null;
  }>;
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

/** What the server said, with its code: "setup" means a setting is missing. */
class ApiError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.code = code;
  }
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
  const answer = (await response.json().catch(() => null)) as (T & { error?: string; code?: string | null }) | null;
  if (!response.ok || !answer) throw new ApiError(answer?.error ?? `The server answered ${response.status}.`, answer?.code ?? null);
  return answer;
}

const errorNotice = (message: string, retry?: () => void) =>
  h("div", { class: "notice is-error", role: "alert" }, h("p", {}, message), retry ? h("button", { click: retry }, "Try again") : null);

const card = (title: string, ...children: Child[]) => h("section", { class: "card" }, h("h2", {}, title), ...children);
const muted = (text: string) => h("p", { class: "muted" }, text);
const plural = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;
const people = (count: number) => plural(count, "person", "people");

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

/** Reports by version or system, longest bar first. */
function bars(rows: Array<{ label: string; value: number }>): HTMLElement {
  const highest = Math.max(...rows.map((row) => row.value), 1);
  return h(
    "ul",
    { class: "bars" },
    ...rows.map((row) => {
      const mark = h("span", { class: "bar-mark" });
      mark.style.width = `${(row.value / highest) * 100}%`;
      return h("li", {}, h("span", {}, row.label), h("span", { class: "bar-value" }, number(row.value)), h("span", { class: "bar-track" }, mark));
    }),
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

interface PageHead {
  title: string;
  about?: string;
  back?: [string, string];
}

function show(head: PageHead, children: Child[]): void {
  main.replaceChildren(
    h(
      "div",
      { class: "page-head" },
      h(
        "div",
        {},
        head.back ? h("a", { class: "back", href: head.back[0] }, `← ${head.back[1]}`) : null,
        h("h1", {}, head.title),
        head.about ? muted(head.about) : null,
      ),
      h("button", { click: () => void route(), title: "Load the newest data" }, "Refresh"),
    ),
    ...children.filter((child): child is Node | string => child !== null && child !== false),
  );
}

/** Loads a page; a slower answer for a page already left is dropped. */
async function page<T>(head: PageHead, load: () => Promise<T>, render: (data: T) => Child[]): Promise<void> {
  const current = ++visit;
  document.title = `${head.title} · LatexDo admin`;
  show(head, [h("div", { class: "loading", role: "status" }, h("span", {}, "Loading…"))]);
  try {
    const data = await load();
    if (current === visit) show(head, render(data));
  } catch (error) {
    if (current === visit) show(head, [failure(error)]);
  }
}

/** A missing key is a step to do, not something broken. */
function failure(error: unknown): HTMLElement {
  const { message } = error as Error;
  if (error instanceof ApiError && error.code === "setup" && /GitHub|GITHUB/.test(message)) return githubSetup(message);
  return errorNotice(message, () => void route());
}

const githubSetup = (reason: string) =>
  h(
    "section",
    { class: "card setup" },
    h("h2", {}, "Connect GitHub"),
    muted("Once connected, you can turn a crash into a GitHub issue with one click, and follow issues, checks and downloads here."),
    h(
      "ol",
      {},
      h("li", {}, "Open the ", externalLink("https://github.com/organizations/latexdo/settings/apps/latexdo-bot", "latexdo-bot settings"), " on GitHub."),
      h("li", {}, "Under “Private keys”, choose “Generate a private key”. A .pem file is downloaded."),
      h("li", {}, "In a terminal, in the latexdo.org folder, save it with the command below. Use the name of your file."),
    ),
    h("pre", {}, "npx wrangler secret put GITHUB_APP_PRIVATE_KEY < ~/Downloads/your-key-file.pem"),
    h("p", { class: "muted small" }, `Now: ${reason}`),
  );

function showAttention(count: number): void {
  const badge = document.querySelector<HTMLElement>("#attention")!;
  badge.textContent = number(count);
  badge.hidden = count === 0;
  badge.setAttribute("aria-label", `${count} need attention`);
}

const needsAttention = (problem: { status: Problem["status"] }) => problem.status === "open" || problem.status === "regressed";

interface Task {
  tone: "bad" | "warn";
  title: string;
  text: string;
  link?: HTMLElement;
}

function tasks({ feed, stats, services, githubConnected }: Overview): Task[] {
  const list: Task[] = [];
  const crashes = (text: string) => h("a", { class: "button", href: "#/crashes", click: () => { filters.status = "attention"; } }, text);
  for (const service of services.filter((entry) => !entry.ok)) {
    list.push({ tone: "bad", title: `${service.name} is not answering`, text: service.detail });
  }
  if (feed.data) {
    const expires = Date.parse(feed.data.expiresAt);
    const days = Math.floor((expires - Date.now()) / 86_400_000);
    if (!(expires > Date.now())) {
      list.push({
        tone: "bad",
        title: "App updates are paused",
        text: `${Number.isFinite(expires) ? `The update list expired on ${date(expires)}` : "The update list has no valid end date"}, so installed apps refuse it. Publishing the next release renews it.`,
      });
    } else if (days < 7) {
      list.push({ tone: "warn", title: "App updates stop soon", text: `The update list expires on ${date(expires)}. Publish a release or renew it before then.` });
    }
  } else {
    list.push({ tone: "bad", title: "The update list could not be read", text: feed.error ?? "No answer." });
  }
  if (stats.data) {
    const { regressed, open } = stats.data.issuesByStatus;
    if (regressed) {
      list.push({ tone: "bad", title: `${plural(regressed, "crash", "crashes")} came back after a fix`, text: "The fix did not work for everyone.", link: crashes("See crashes") });
    }
    if (open) {
      list.push({ tone: "warn", title: `${plural(open, "crash", "crashes")} to decide on`, text: "Mark each one fixed, ignore it, or send it to GitHub.", link: crashes("Review") });
    }
  } else {
    list.push({ tone: "bad", title: "Crash reports could not be read", text: stats.error ?? "No answer." });
  }
  if (!githubConnected) {
    list.push({ tone: "warn", title: "GitHub is not connected", text: "One key is missing.", link: h("a", { class: "button", href: "#/github" }, "Connect") });
  }
  return list;
}

const taskView = (task: Task) =>
  h(
    "li",
    { class: `task is-${task.tone}` },
    h("span", { class: "task-mark", "aria-hidden": "true" }, task.tone === "bad" ? "!" : "•"),
    h("div", {}, h("strong", {}, task.title), h("p", { class: "muted" }, task.text)),
    task.link ?? null,
  );

function runPill(run: GitHubPage["runs"][number]): HTMLElement {
  if (run.status !== "completed") return pill(run.status.replace(/_/g, " "), "warn");
  const failed = run.conclusion === "failure" || run.conclusion === "timed_out";
  return pill(run.conclusion === "success" ? "Passed" : failed ? "Failed" : (run.conclusion ?? "done").replace(/_/g, " "), run.conclusion === "success" ? "good" : failed ? "bad" : "quiet");
}

/** GitHub answers slower than the rest, so it fills in on its own. */
function githubCard(): HTMLElement {
  const body = h("div", {}, muted("Loading…"));
  void api<GitHubPage>("github").then(
    ({ issues, pulls, runs, releases }) => {
      const release = releases[0];
      const run = runs[0];
      const row = (label: string, ...value: Child[]) => [h("dt", {}, label), h("dd", {}, ...value)];
      body.replaceChildren(
        h(
          "dl",
          {},
          ...row("Open issues", `${number(issues.length)}${issues.length === 100 ? "+" : ""}`),
          ...row("Pull requests", number(pulls.length)),
          ...(run ? row("Latest check", runPill(run), " ", externalLink(run.url, run.branch || run.name)) : []),
          ...(release ? row("Latest release", externalLink(release.url, release.name)) : []),
          ...(release ? row("Its downloads", number(release.downloads)) : []),
        ),
        h("p", {}, h("a", { href: "#/github" }, "Open GitHub page")),
      );
    },
    (error: unknown) => body.replaceChildren(muted((error as Error).message)),
  );
  return card("GitHub", body);
}

/** How many people have LatexDo, use it, and left. Fills in on its own, like GitHub. */
function usageCard(): HTMLElement {
  const body = h("div", {}, muted("Loading…"));
  void api<UsagePage>("usage").then(
    ({ downloads, usage }) => {
      const counted = usage.data;
      const people = counted?.people ?? null;
      const later = usage.error ?? "Needs an app version that reports its last day of use";
      const share = (part: number) => `${Math.round((part / people!.total) * 100)}% of ${plural(people!.total, "person", "people")}`;
      body.replaceChildren(
        h(
          "div",
          { class: "facts" },
          fact("Downloads", downloads.data ? number(downloads.data.total) : "–", downloads.data ? "all versions, updates and robots included" : (downloads.error ?? "No answer.")),
          fact("Downloaded by people", counted ? number(counted.downloads.person) : "–", counted ? `in a browser, last 30 days; ${plural(counted.downloads.update, "app update")} not included` : later),
          fact("Used today", counted ? number(counted.computersToday) : "–", !counted ? later : counted.computersPerDay === null ? "computers, so far" : `computers so far; ${number(Math.round(counted.computersPerDay))} on an average day`),
          fact("Still using it", people ? number(people.active) : "–", people ? `${share(people.active)}, in the last 30 days` : later),
          fact("Stopped using it", people ? number(people.stopped) : "–", people ? `${share(people.stopped)}, not for 30 days` : later),
        ),
        h(
          "p",
          { class: "muted small" },
          `${counted?.since ? `Counted since ${date(`${counted.since}T12:00:00Z`)}, except Downloads, which GitHub counts from the first release.` : "Counting starts with the first download or update check."} Computers behind one shared connection count as one.`,
        ),
      );
    },
    (error: unknown) => body.replaceChildren(muted((error as Error).message)),
  );
  return card("People using LatexDo", body);
}

const overviewPage = () =>
  page({ title: "Home", about: "How LatexDo is doing, and what needs you." }, () => api<Overview>("overview"), (overview) => {
    const { services, feed, stats, githubConnected } = overview;
    identify(overview);
    const data = stats.data;
    const list = tasks(overview);
    const sum = (days: Stats["daily"]) => days.reduce((total, entry) => total + entry.reports, 0);
    const week = data ? sum(data.daily.slice(-7)) : 0;
    const before = data ? sum(data.daily.slice(-14, -7)) : 0;
    const month = data ? sum(data.daily) : 0;
    return [
      h(
        "section",
        { class: "card" },
        h("h2", {}, "What needs you"),
        list.length
          ? h("ul", { class: "tasks" }, ...list.map(taskView))
          : h("div", { class: "notice is-good" }, h("p", {}, h("strong", {}, "All good. "), "Nothing needs you right now.")),
      ),
      usageCard(),
      data &&
        h(
          "div",
          { class: "facts" },
          fact("Crash reports, 7 days", number(week), week === before ? "same as the week before" : `${number(Math.abs(week - before))} ${week > before ? "more" : "fewer"} than the week before`),
          fact("Need attention", number(data.issuesByStatus.open + data.issuesByStatus.regressed), `${number(data.issuesByStatus.regressed)} came back after a fix`),
          fact("People affected", number(data.totals.reporters), "sent at least one report, ever"),
          fact("Fixed", number(data.issuesByStatus.fixed), `${number(data.issuesByStatus.ignored)} ignored`),
        ),
      data &&
        h(
          "div",
          { class: "columns" },
          h(
            "div",
            { class: "stack" },
            card("Crash reports per day", month ? dailyChart(data.daily) : h("p", { class: "empty" }, "No crash report in the last 30 days.")),
            month
              ? card(
                  "Most reported, last 30 days",
                  h("ul", { class: "links" }, ...data.top.slice(0, 5).map((row) => h("li", {}, h("a", { href: `#/crashes/${row.fingerprint}` }, row.title), h("span", { class: "meta" }, statusPill(row.status), h("span", {}, plural(row.reports, "report")))))),
                )
              : null,
          ),
          h(
            "div",
            { class: "stack" },
            card(
              "Services",
              h(
                "dl",
                {},
                ...services.flatMap((service) => [
                  h("dt", {}, service.name),
                  h("dd", {}, pill(service.ok ? "Online" : "Down", service.ok ? "good" : "bad"), service.ms === null ? null : h("span", { class: "muted" }, ` ${service.ms} ms`)),
                ]),
                ...(feed.data ? [h("dt", {}, "Offered to users"), h("dd", {}, `LatexDo ${feed.data.version}`)] : []),
              ),
            ),
            githubConnected ? githubCard() : null,
            month
              ? card(
                  "Where it happens",
                  h("h3", {}, "System"),
                  bars(data.byPlatform.map((row) => ({ label: platformNames[row.key] ?? row.key, value: row.reports }))),
                  h("h3", {}, "LatexDo version"),
                  bars(data.byVersion.slice(0, 5).map((row) => ({ label: row.key, value: row.reports }))),
                )
              : null,
          ),
        ),
    ];
  });

/** The name in the side bar and the number next to Crashes, on every page. */
function identify({ email, stats }: Overview): void {
  document.querySelector("#who")!.textContent = email;
  if (stats.data) showAttention(stats.data.issuesByStatus.open + stats.data.issuesByStatus.regressed);
}

const filters = { status: "attention", text: "", sort: "newest" };
const orders: Record<string, [string, (a: Problem, b: Problem) => number]> = {
  newest: ["Newest first", (a, b) => b.lastSeen - a.lastSeen],
  people: ["Most people", (a, b) => b.reporters - a.reporters || b.reports - a.reports],
  reports: ["Most reports", (a, b) => b.reports - a.reports],
};

const crashesPage = () =>
  page({ title: "Crashes", about: "Each line is one problem, however many times it was reported." }, () => api<{ problems: Problem[]; total: number }>("problems"), ({ problems, total }) => {
    const matches = (problem: Problem, status: string) => status === "all" || (status === "attention" ? needsAttention(problem) : problem.status === status);
    showAttention(problems.filter(needsAttention).length);
    const list = h("div", { class: "problems" });
    const tabs = Object.entries({ attention: "Needs attention", fixed: "Fixed", ignored: "Ignored", all: "All" }).map(([value, label]) =>
      h(
        "button",
        { "data-status": value, click: () => { filters.status = value; draw(); } },
        `${label} `,
        h("span", { class: "muted" }, number(problems.filter((problem) => matches(problem, value)).length)),
      ),
    );
    const draw = () => {
      for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.status === filters.status));
      const query = filters.text.trim().toLowerCase();
      const visible = problems
        .filter((problem) => matches(problem, filters.status) && `${problem.title} ${problem.kind} ${problem.lastVersion} ${problem.fingerprint}`.toLowerCase().includes(query))
        .sort(orders[filters.sort][1]);
      list.replaceChildren(
        ...visible.map((problem) =>
          h(
            "a",
            { href: `#/crashes/${problem.fingerprint}`, class: `problem is-${statusTones[problem.status]}` },
            h("span", { class: "problem-title" }, problem.title),
            h("span", { class: "problem-count" }, h("strong", {}, number(problem.reporters)), problem.reporters === 1 ? " person" : " people"),
            h(
              "span",
              { class: "meta" },
              statusPill(problem.status),
              h("span", {}, kindText(problem.kind)),
              h("span", {}, plural(problem.reports, "report")),
              h("span", {}, `LatexDo ${problem.lastVersion}`),
              time(problem.lastSeen),
              problem.githubIssue ? h("span", {}, "On GitHub") : null,
            ),
          ),
        ),
      );
      if (!visible.length) {
        list.append(
          h("p", { class: "empty" }, !problems.length ? "No crash reports yet." : query ? "No crash matches your search." : filters.status === "attention" ? "Nothing needs attention. Well done." : "Nothing here."),
        );
      }
    };
    const sort = h(
      "select",
      { "aria-label": "Order", change: () => { filters.sort = sort.value; draw(); } },
      ...Object.entries(orders).map(([value, [label]]) => h("option", { value, selected: value === filters.sort }, label)),
    );
    const search = h("input", {
      type: "search",
      placeholder: "Search crashes",
      "aria-label": "Search crashes",
      value: filters.text,
      input: () => { filters.text = search.value; draw(); },
    });
    const message = h("span", { class: "muted", role: "status" });
    const sync = h(
      "button",
      {
        title: "Reopens the GitHub issues of crashes that came back. This also happens by itself every 30 minutes.",
        click: async () => {
          sync.disabled = true;
          message.textContent = "Checking GitHub…";
          try {
            const { reopened, errors } = await api<{ reopened: number[]; errors: string[] }>("sync", "POST", {});
            message.textContent = [
              reopened.length ? `Reopened ${reopened.map((issue) => `#${issue}`).join(", ")}.` : errors.length ? "" : "GitHub is up to date.",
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
      h("div", { class: "toolbar" }, h("div", { class: "tabs", role: "group", "aria-label": "Status" }, ...tabs), search, sort, sync, message),
      total > problems.length ? muted(`Showing the newest ${number(problems.length)} of ${number(total)} problems.`) : null,
      list,
    ];
  });

const kindTexts: Record<string, string> = {
  "fatal-startup": "LatexDo could not start",
  "previous-session-crash": "LatexDo closed by itself",
  "request-error": "An action failed",
  "uncaught-exception": "Error in the background",
  "unhandled-rejection": "Error in the background",
  "renderer-load-failure": "The window did not load",
  "renderer-process-gone": "The window crashed",
  "child-process-gone": "A helper program crashed",
  "renderer-error": "Error in the window",
  "renderer-unhandled-rejection": "Error in the window",
  "renderer-react-error": "Part of the window disappeared",
};
const kindText = (kind: string) => kindTexts[kind] ?? kind;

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
  const head: PageHead = { title: "Crash", back: ["#/crashes", "All crashes"] };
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
        if (current !== visit) return;
        show(head, render(fresh, done));
        void api<Overview>("overview").then(identify, () => undefined);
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

    const details = h(
      "button",
      {
        click: async () => {
          const sample = samples[0];
          const text = [
            problem.title,
            `${kindText(problem.kind)} (${problem.kind}), ${plural(problem.reports, "report")} from ${people(problem.reporters)}, LatexDo ${problem.firstVersion} to ${problem.lastVersion}`,
            ...(sample ? [`${platformNames[sample.environment.platform] ?? sample.environment.platform} ${sample.environment.osVersion}, Electron ${sample.environment.electron}`, "", sample.error.stack ?? `${sample.error.name}: ${sample.error.message}`] : []),
          ].join("\n");
          details.textContent = await navigator.clipboard.writeText(text).then(() => "Copied", () => "Could not copy");
          setTimeout(() => { details.textContent = "Copy error"; }, 2_000);
        },
      },
      "Copy error",
    );

    return [
      h(
        "section",
        { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, problem.title), details),
        h("p", { class: "meta" }, statusPill(problem.status), h("span", {}, kindText(problem.kind)), problem.fixedIn ? h("span", {}, `Fixed in ${problem.fixedIn}`) : null),
        h(
          "div",
          { class: "facts" },
          fact("People", number(problem.reporters), "had this problem"),
          fact("Reports", number(problem.reports), `it happened ${plural(problem.occurrences, "time")}`),
          fact("Version", problem.lastVersion, problem.firstVersion === problem.lastVersion ? "only this one" : `since ${problem.firstVersion}`),
          fact("Last seen", ago(problem.lastSeen), `first on ${date(problem.firstSeen)}`),
        ),
        message,
      ),
      apart ? h("div", { class: "notice is-warning" }, h("p", {}, apart)) : null,
      h(
        "div",
        { class: "columns" },
        h(
          "section",
          { class: "card samples" },
          h("h2", {}, samples.length ? `Latest reports (${samples.length})` : "Latest reports"),
          ...(samples.length ? samples.map((sample, index) => sampleView(sample, index === 0)) : [muted("Single reports are deleted after 180 days; the counts stay.")]),
          h("p", { class: "muted small" }, "Crash ID ", h("code", {}, problem.fingerprint)),
        ),
        h(
          "div",
          { class: "stack" },
          card(
            "Your decision",
            h("label", { class: "field" }, "Fixed in version", version),
            h("p", { class: "muted small" }, "Leave it empty for the next build. People who report it again are told to update."),
            h(
              "div",
              { class: "toolbar" },
              button("Mark fixed", async () => {
                const value = version.value.trim();
                if (value && !/^\d+\.\d+\.\d+$/.test(value)) throw new Error("Enter a version like 2.0.1, or leave it empty for the next build.");
                return triage("fixed", value || null, value ? `Marked fixed in ${value}.` : "Marked fixed for the next build.");
              }, true),
              problem.status === "ignored" && !apart ? null : button("Ignore", () => triage("ignored", null, "Ignored.")),
              problem.status === "open" && !apart ? null : button("Reopen", () => triage("open", null, "Reopened.")),
            ),
          ),
          card(
            "GitHub issue",
            github.issue
              ? h("p", {}, externalLink(github.issue.url, `#${github.issue.number} ${github.issue.title}`), " ", pill(github.issue.state === "open" ? "Open" : github.issue.reason === "not_planned" ? "Not planned" : "Closed", github.issue.state === "open" ? "warn" : "good"))
              : github.error
                ? errorNotice(github.error)
                : muted("Not on GitHub yet."),
            problem.githubIssue
              ? null
              : button("Create GitHub issue", async () => {
                  if (!confirm("This opens a public issue with the error, stack trace and versions. Private notes are left out. Continue?")) return null;
                  const result = await api<{ created: boolean; issue: Issue }>(`problems/${fingerprint}/issue`, "POST", {});
                  return good(result.created ? `Created issue #${result.issue.number}.` : `Issue #${result.issue.number} already existed: linked it.`);
                }, true),
            h(
              "details",
              { class: "more" },
              h("summary", {}, problem.githubIssue ? "Change the link" : "Use an issue that exists"),
              h(
                "div",
                { class: "toolbar" },
                link,
                button("Save link", () => saveLink(link.value.trim() || null)()),
                problem.githubIssue ? button("Unlink", saveLink(null)) : null,
              ),
            ),
          ),
        ),
      ),
    ];
  };
  return page(head, () => api<Detail>(`problems/${fingerprint}`), (data) => render(data));
}

const githubPage = () =>
  page({ title: "GitHub", about: "Issues, checks and downloads of the LatexDo app." }, () => api<GitHubPage>("github"), ({ repository, issues, pulls, runs, releases }) => {
    const finished = runs.find((run) => run.status === "completed");
    return [
      h(
        "div",
        { class: "facts" },
        fact("Open issues", `${number(issues.length)}${issues.length === 100 ? "+" : ""}`, `${number(issues.filter((issue) => issue.labels.includes("crash-report")).length)} from crash reports`),
        fact("Pull requests", number(pulls.length), "waiting to be merged"),
        fact("Latest check", finished ? (finished.conclusion === "success" ? "Passed" : finished.conclusion === "failure" ? "Failed" : (finished.conclusion ?? "–").replace(/_/g, " ")) : "–", finished ? `on ${finished.branch}` : "no finished check"),
        fact("Downloads", number(releases.reduce((sum, release) => sum + release.downloads, 0)), `last ${plural(releases.length, "release")}`),
      ),
      card(
        `Open issues (${issues.length}${issues.length === 100 ? "+" : ""})`,
        issues.length
          ? table(["Issue", "Labels", "By", "Opened"], issues.map((issue) => [externalLink(issue.url, `#${issue.number} ${issue.title}`), issue.labels.join(", "), issue.author, time(issue.createdAt)]))
          : muted("No open issue."),
      ),
      card(
        `Open pull requests (${pulls.length})`,
        pulls.length
          ? table(["Pull request", "Branch", "By", "Updated"], pulls.map((pull) => [externalLink(pull.url, `#${pull.number} ${pull.title}${pull.draft ? " (draft)" : ""}`), pull.branch, pull.author, time(pull.updatedAt)]))
          : muted("No open pull request."),
      ),
      card(
        "Latest checks",
        runs.length
          ? table(["Check", "Branch", "Result", "Started"], runs.map((run) => [externalLink(run.url, `${run.name}: ${run.title}`), run.branch, runPill(run), time(run.createdAt)]))
          : muted("No check yet."),
      ),
      card(
        "Releases",
        releases.length
          ? table(["Release", "Published", "Downloads"], releases.map((release) => [externalLink(release.url, release.name), date(release.publishedAt), release.downloads]))
          : muted("No release yet."),
      ),
      h("p", {}, externalLink(`https://github.com/${repository}`, `Open ${repository} on GitHub`)),
    ];
  });

let reportDays = 30;

const reportPage = () =>
  page({ title: "Reports", about: "A summary to print, send or keep." }, () => api<ReportData>(`report?days=${reportDays}`), (data) => {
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
        h("button", { class: "primary", click: () => window.print() }, "Save as PDF or print"),
        h("button", { click: () => save(`${name}.md`, "text/markdown", reportMarkdown(report)) }, "Download as text (Markdown)"),
        h("button", { click: () => save(`latexdo-problems-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv", problemsCsv(data.problems)) }, "Download for Excel (CSV)"),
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
// Home fills the side bar itself; the other pages need it too.
if (/^#\/./.test(location.hash)) void api<Overview>("overview").then(identify, () => undefined);
