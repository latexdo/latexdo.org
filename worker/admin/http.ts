/** An error the admin page shows as it is, so its message must help. */
export class AdminError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "AdminError";
    this.status = status;
    this.code = code;
  }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Settings of the admin console. All are Worker secrets: this repository is public. */
export interface AdminEnv {
  /** "yourteam.cloudflareaccess.com" */
  ACCESS_TEAM_DOMAIN?: string;
  /** The Access application's Audience (AUD) tag. */
  ACCESS_AUD?: string;
  /** Who may enter, comma separated; checked on top of the Access policy. */
  ADMIN_EMAILS?: string;
  /** The ADMIN_TOKEN of reports.latexdo.org. */
  REPORTS_ADMIN_TOKEN?: string;
  /** The latexdo-bot GitHub App: its id and its private key (the .pem file). */
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
