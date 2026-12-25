/*
 * How many people download and use LatexDo, for latexdo.org/admin. Counted from
 * what already passes through this site: installer links and the app's update
 * check. Only totals are kept.
 *
 * - A computer counts once a day. To tell it was seen, a hash of its address is
 *   kept until the day ends; its random salt is deleted with it, so nobody can
 *   be recognised the next day.
 * - Who stopped using LatexDo cannot be known that way. Instead the app may send
 *   X-LatexDo-Last-Used with its first check of a UTC day: "never", or the day
 *   it was last used (YYYY-MM-DD). One person then moves from that day to today.
 *   The app names no id, and none is needed.
 */

type Row = Record<string, string | number>;
interface Sql {
  exec(query: string, ...values: Array<string | number>): { toArray(): Row[] };
}
interface Stub {
  fetch(url: string, init?: RequestInit): Promise<Response>;
}
export interface UsageEnv {
  /** The UsageCounter Durable Object, see wrangler.jsonc. */
  USAGE?: { idFromName(name: string): unknown; get(id: unknown): Stub };
}

type Kind = "check" | "computer" | "person" | "update" | "robot";
type Event = { kind: "person" | "update" | "robot" } | { kind: "check"; address: string; lastUsed: string | null };

export interface Usage {
  /** The first counted day (UTC), null before anything was counted. */
  since: string | null;
  computersToday: number;
  /** Computers on an average day of the last 7, today left out. Null on the first day. */
  computersPerDay: number | null;
  /** Installer downloads of the last 30 days. */
  downloads: { person: number; update: number; robot: number };
  /** By last day of use, null until an app that sends it has been seen. */
  people: { total: number; active: number; stopped: number } | null;
}

const dayMs = 86_400_000;
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const appAgent = /^latexdo\/\d/i;
const robotAgent = /bot|crawl|spider|headless|preview|scan|monitor/i;

export class UsageCounter {
  private readonly sql: Sql;

  constructor(state: { storage: { sql: Sql } }) {
    this.sql = state.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS daily (day TEXT, kind TEXT, count INTEGER NOT NULL, PRIMARY KEY (day, kind))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS seen (day TEXT, hash TEXT, PRIMARY KEY (day, hash))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS last_used (day TEXT PRIMARY KEY, people INTEGER NOT NULL)");
  }

  async fetch(request: Request): Promise<Response> {
    this.forget(utcDay(Date.now()));
    if (request.method !== "POST") return Response.json(this.read());
    await this.record((await request.json()) as Event);
    return new Response(null, { status: 204 });
  }

  /** Runs on every request and every half hour (cron), so also when nobody visits. */
  private forget(today: string): void {
    this.sql.exec("DELETE FROM seen WHERE day <> ?", today);
    this.sql.exec("DELETE FROM salt WHERE day <> ?", today);
  }

  private add(day: string, kind: Kind): void {
    this.sql.exec("INSERT INTO daily VALUES (?, ?, 1) ON CONFLICT (day, kind) DO UPDATE SET count = count + 1", day, kind);
  }

  private async record(event: Event): Promise<void> {
    const today = utcDay(Date.now());
    this.add(today, event.kind);
    if (event.kind !== "check") return;

    if (event.lastUsed) this.moveToToday(event.lastUsed, today);
    if (!event.address) return;
    this.sql.exec("INSERT OR IGNORE INTO salt VALUES (?, ?)", today, crypto.randomUUID());
    const salt = this.sql.exec("SELECT value FROM salt WHERE day = ?", today).toArray()[0].value;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt} ${event.address}`));
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (this.sql.exec("INSERT OR IGNORE INTO seen VALUES (?, ?) RETURNING hash", today, hash).toArray().length) {
      this.add(today, "computer");
    }
  }

  private moveToToday(lastUsed: string, today: string): void {
    if (lastUsed !== "never" && !(/^\d{4}-\d\d-\d\d$/.test(lastUsed) && lastUsed < today)) return;
    // Nobody counted on that day: someone who is new to the count.
    this.sql.exec("UPDATE last_used SET people = people - 1 WHERE day = ? AND people > 0", lastUsed);
    this.sql.exec("INSERT INTO last_used VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET people = people + 1", today);
  }

  private read(): Usage {
    const now = Date.now();
    const today = utcDay(now);
    const total = (kind: Kind, from: string, before = "9999") =>
      Number(
        this.sql.exec("SELECT COALESCE(SUM(count), 0) AS n FROM daily WHERE kind = ? AND day >= ? AND day < ?", kind, from, before).toArray()[0].n,
      );
    const since = this.sql.exec("SELECT MIN(day) AS day FROM daily").toArray()[0].day as string | null;
    const monthAgo = utcDay(now - 29 * dayMs);
    const fullDays = since ? Math.min(7, Math.round((Date.parse(today) - Date.parse(since)) / dayMs)) : 0;
    const people = this.sql
      .exec("SELECT COALESCE(SUM(people), 0) AS total, COALESCE(SUM(CASE WHEN day >= ? THEN people END), 0) AS active FROM last_used", monthAgo)
      .toArray()[0] as { total: number; active: number };
    return {
      since,
      computersToday: total("computer", today),
      computersPerDay: fullDays ? total("computer", utcDay(now - fullDays * dayMs), today) / fullDays : null,
      downloads: { person: total("person", monthAgo), update: total("update", monthAgo), robot: total("robot", monthAgo) },
      people: people.total ? { ...people, stopped: people.total - people.active } : null,
    };
  }
}

function counter(env: UsageEnv): Stub | null {
  return env.USAGE ? env.USAGE.get(env.USAGE.idFromName("all")) : null;
}

async function send(env: UsageEnv, event: Event): Promise<void> {
  try {
    await counter(env)?.fetch("https://usage/", { method: "POST", body: JSON.stringify(event) });
  } catch (error) {
    // Counting must never get in the way of a download or an update.
    console.error("[usage]", error);
  }
}

/** An installer was asked for. A download that resumes is not a new one. */
export async function countDownload(request: Request, env: UsageEnv): Promise<void> {
  const range = request.headers.get("Range");
  if (request.method !== "GET" || (range && !/^bytes=0-/.test(range))) return;
  const agent = request.headers.get("User-Agent") ?? "";
  const person = agent.startsWith("Mozilla/") && !robotAgent.test(agent);
  await send(env, { kind: appAgent.test(agent) ? "update" : person ? "person" : "robot" });
}

/** The app looks for updates when it opens and while it runs. */
export async function countUpdateCheck(request: Request, env: UsageEnv): Promise<void> {
  if (request.method !== "GET" || !appAgent.test(request.headers.get("User-Agent") ?? "")) return;
  await send(env, {
    kind: "check",
    address: request.headers.get("CF-Connecting-IP") ?? "",
    lastUsed: request.headers.get("X-LatexDo-Last-Used"),
  });
}

export async function readUsage(env: UsageEnv): Promise<Usage> {
  const response = await counter(env)?.fetch("https://usage/");
  if (!response?.ok) throw new Error("The usage counter did not answer.");
  return (await response.json()) as Usage;
}
