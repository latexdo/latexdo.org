/*
 * Who may use /admin. Cloudflare Access shows the login page and signs a token
 * for each request; it is verified again here, so that an address Access does
 * not cover (workers.dev, a preview, a removed policy) stays closed.
 */
import { AdminError, type AdminEnv, type Fetch } from "./http.ts";

interface AccessKey extends JsonWebKey {
  kid: string;
}

const certsLifetimeMs = 60 * 60_000;
const refetchAfterMs = 60_000;
let certs: { domain: string; keys: AccessKey[]; at: number } | null = null;

export function forgetAccessKeys(): void {
  certs = null;
}

async function accessKey(domain: string, kid: string, fetchImpl: Fetch): Promise<AccessKey | null> {
  const known = certs?.domain === domain ? certs : null;
  const found = known?.keys.find((key) => key.kid === kid);
  const age = known ? Date.now() - known.at : Infinity;
  if (found && age < certsLifetimeMs) return found;
  // An unknown key id may be a rotation, or junk: ask at most once a minute.
  if (known && !found && age < refetchAfterMs) return null;
  const response = await fetchImpl(`https://${domain}/cdn-cgi/access/certs`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new AdminError(503, "Cloudflare Access did not return its keys. Try again.");
  const { keys } = (await response.json()) as { keys?: AccessKey[] };
  certs = { domain, keys: Array.isArray(keys) ? keys : [], at: Date.now() };
  return certs.keys.find((key) => key.kid === kid) ?? null;
}

function decode(part: string): Uint8Array<ArrayBuffer> {
  const binary = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJson(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(decode(part)));
  if (!value || typeof value !== "object") throw new Error("not an object");
  return value as Record<string, unknown>;
}

const denied = () => new AdminError(403, "Sign in through Cloudflare Access to open the console.", "signin");

/** The signed-in admin's email address. Throws an AdminError for anyone else. */
export async function requireAdmin(
  request: Request,
  env: AdminEnv,
  fetchImpl: Fetch,
  now = Date.now(),
): Promise<string> {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https:\/\//, "").replace(/\/$/, "").toLowerCase();
  const audience = env.ACCESS_AUD?.trim();
  const admins = (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  // Without its settings the console is closed, never open.
  if (!domain || !audience || !admins.length || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)) {
    throw new AdminError(503, "The admin console is not set up yet. See “Admin console” in the README.", "setup");
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  const parts = token?.split(".") ?? [];
  if (parts.length !== 3) throw denied();
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    header = decodeJson(parts[0]);
    claims = decodeJson(parts[1]);
    signature = decode(parts[2]);
  } catch {
    throw denied();
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw denied();
  const jwk = await accessKey(domain, header.kid, fetchImpl);
  if (!jwk) throw denied();
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    algorithm,
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify(algorithm, key, signature, signed))) throw denied();

  const seconds = now / 1000;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== `https://${domain}` ||
    !audiences.includes(audience) ||
    typeof claims.exp !== "number" ||
    claims.exp <= seconds ||
    (typeof claims.nbf === "number" && claims.nbf > seconds + 60)
  ) {
    throw denied();
  }
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!admins.includes(email)) throw new AdminError(403, "This account is not an administrator.", "forbidden");
  return email;
}
