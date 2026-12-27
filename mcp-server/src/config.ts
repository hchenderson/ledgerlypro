import path from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";

/** The package folder, whether this runs from src/ or from the bundle in dist/. */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LIVE_APPROVAL_PHRASE = "owner-approved-read-only";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const list = z.string().optional().transform((value) =>
  (value ?? "").split(",").map((item) => item.trim()).filter(Boolean));
const flag = z.enum(["true", "false"]).default("false").transform((value) => value === "true");
const optional = z.string().trim().optional().transform((value) => value || undefined);

const environment = z.object({
  LEDGERLY_DATA_SOURCE: z.enum(["synthetic", "emulator", "live"]).default("synthetic"),
  LEDGERLY_AUTH_MODE: z.enum(["local", "firebase", "oauth"]).default("local"),
  LEDGERLY_FIREBASE_PROJECT_ID: optional,
  LEDGERLY_LIVE_READ_APPROVAL: optional,
  LEDGERLY_ALLOWED_UIDS: list,
  FIRESTORE_EMULATOR_HOST: optional,
  FIREBASE_AUTH_EMULATOR_HOST: optional,
  LEDGERLY_MCP_HOST: z.string().default("127.0.0.1"),
  LEDGERLY_MCP_PORT: z.coerce.number().int().min(0).max(65535).default(8790),
  LEDGERLY_MCP_CONTAINER: flag,
  LEDGERLY_MCP_ALLOWED_HOSTS: list,
  LEDGERLY_MCP_ALLOWED_ORIGINS: list,
  LEDGERLY_STATE_DIR: optional,
  LEDGERLY_MCP_TOKEN: optional,
  LEDGERLY_MCP_TOKEN_FILE: optional,
  LEDGERLY_OAUTH_ISSUER: optional,
  LEDGERLY_OAUTH_JWKS_URL: optional,
  LEDGERLY_MCP_RESOURCE_URL: optional,
  LEDGERLY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(120),
  LEDGERLY_CACHE_SECONDS: z.coerce.number().int().min(0).max(3600).default(30),
  LEDGERLY_MAX_TRANSACTIONS: z.coerce.number().int().min(1).max(500_000).default(50_000),
  LEDGERLY_SYNTHETIC_TODAY: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

function isLoopbackAddress(value: string | undefined) {
  if (!value) return false;
  return LOOPBACK_HOSTS.has(value.replace(/:\d+$/, "").replace(/^\[|\]$/g, ""));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  // An empty line in .env.local means "use the default".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  const parsed = environment.safeParse(present);
  if (!parsed.success) {
    // Names only: a rejected value could be a secret pasted into the wrong line.
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(`Invalid setting: ${names.join(", ")}. See .env.example.`);
  }
  const e = parsed.data;
  const fail = (message: string): never => { throw new ConfigError(message); };

  if (e.LEDGERLY_DATA_SOURCE === "emulator") {
    if (!isLoopbackAddress(e.FIRESTORE_EMULATOR_HOST)) fail("Emulator data needs FIRESTORE_EMULATOR_HOST on this computer.");
    if (!e.LEDGERLY_FIREBASE_PROJECT_ID?.startsWith("demo-")) fail("Emulator data needs a project ID that starts with demo-, which can never reach a real project.");
  }
  if (e.LEDGERLY_DATA_SOURCE === "live") {
    if (e.LEDGERLY_LIVE_READ_APPROVAL !== LIVE_APPROVAL_PHRASE) fail("Live data is off. It needs the owner's approval first. See SECURITY.md.");
    if (!e.LEDGERLY_FIREBASE_PROJECT_ID) fail("Live data needs LEDGERLY_FIREBASE_PROJECT_ID.");
    // On this computer the person signs in to Ledgerly, and its security rules limit what is read.
    if (e.LEDGERLY_AUTH_MODE !== "local" && e.LEDGERLY_ALLOWED_UIDS.length === 0) fail("Live data needs LEDGERLY_ALLOWED_UIDS.");
    if (e.FIRESTORE_EMULATOR_HOST || e.FIREBASE_AUTH_EMULATOR_HOST) fail("Live data cannot be combined with emulator addresses.");
  }
  if (e.LEDGERLY_SYNTHETIC_TODAY && e.LEDGERLY_DATA_SOURCE === "live") fail("LEDGERLY_SYNTHETIC_TODAY is for made-up data only.");
  if (e.LEDGERLY_AUTH_MODE === "firebase"
    && (!isLoopbackAddress(e.FIREBASE_AUTH_EMULATOR_HOST) || !e.LEDGERLY_FIREBASE_PROJECT_ID?.startsWith("demo-"))) {
    // A Firebase ID token is issued for the app, not for this server, so the
    // MCP specification does not allow it as an access token in real use.
    fail("Firebase ID tokens are accepted only with the Auth emulator and a demo- project.");
  }
  if (e.LEDGERLY_AUTH_MODE === "oauth") {
    for (const [name, value] of Object.entries({
      LEDGERLY_OAUTH_ISSUER: e.LEDGERLY_OAUTH_ISSUER,
      LEDGERLY_OAUTH_JWKS_URL: e.LEDGERLY_OAUTH_JWKS_URL,
      LEDGERLY_MCP_RESOURCE_URL: e.LEDGERLY_MCP_RESOURCE_URL,
    })) {
      if (!value) fail(`OAuth needs ${name}.`);
      if (!URL.canParse(value!) || new URL(value!).protocol !== "https:") fail(`${name} must be an https address.`);
    }
  }
  if (!isLoopbackAddress(e.LEDGERLY_MCP_HOST)) {
    if (!e.LEDGERLY_MCP_CONTAINER) fail("This server only listens on this computer. Set LEDGERLY_MCP_HOST to 127.0.0.1.");
    if (e.LEDGERLY_AUTH_MODE !== "oauth") fail("A container that listens on all addresses must use OAuth.");
    if (e.LEDGERLY_MCP_ALLOWED_HOSTS.length === 0) fail("A container needs LEDGERLY_MCP_ALLOWED_HOSTS.");
  }

  const stateDir = e.LEDGERLY_STATE_DIR ? path.resolve(PACKAGE_ROOT, e.LEDGERLY_STATE_DIR) : path.join(PACKAGE_ROOT, ".local");
  return {
    dataSource: e.LEDGERLY_DATA_SOURCE,
    authMode: e.LEDGERLY_AUTH_MODE,
    projectId: e.LEDGERLY_FIREBASE_PROJECT_ID,
    allowedUids: e.LEDGERLY_ALLOWED_UIDS,
    host: e.LEDGERLY_MCP_HOST,
    port: e.LEDGERLY_MCP_PORT,
    allowedHosts: [...(isLoopbackAddress(e.LEDGERLY_MCP_HOST) ? ["127.0.0.1", "localhost", "[::1]"] : []), ...e.LEDGERLY_MCP_ALLOWED_HOSTS],
    allowedOrigins: [...(isLoopbackAddress(e.LEDGERLY_MCP_HOST) ? ["127.0.0.1", "localhost", "[::1]"] : []), ...e.LEDGERLY_MCP_ALLOWED_ORIGINS],
    stateDir,
    token: e.LEDGERLY_MCP_TOKEN,
    tokenFile: e.LEDGERLY_MCP_TOKEN_FILE ? path.resolve(PACKAGE_ROOT, e.LEDGERLY_MCP_TOKEN_FILE) : undefined,
    oauth: e.LEDGERLY_AUTH_MODE === "oauth"
      ? { issuer: e.LEDGERLY_OAUTH_ISSUER!, jwksUrl: e.LEDGERLY_OAUTH_JWKS_URL!, resource: e.LEDGERLY_MCP_RESOURCE_URL! }
      : undefined,
    rateLimitPerMinute: e.LEDGERLY_RATE_LIMIT_PER_MINUTE,
    cacheSeconds: e.LEDGERLY_CACHE_SECONDS,
    maxTransactions: e.LEDGERLY_MAX_TRANSACTIONS,
    syntheticToday: e.LEDGERLY_SYNTHETIC_TODAY,
  };
}
