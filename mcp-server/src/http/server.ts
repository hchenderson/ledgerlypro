import http from "node:http";
import { hostHeaderValidation, originValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo } from "@modelcontextprotocol/server";

import { checkRateLimit } from "@/lib/rate-limit";

import type { AccessVerifier, Principal } from "../auth/principal";
import { SCOPES } from "../auth/scopes";
import type { Config } from "../config";
import type { LedgerProvider } from "../data/reader";
import { createLedgerlyServer, SERVER_VERSION } from "../mcp-server";
import { handleSignIn, isSignInPath, type SignInRoutes } from "./signin-routes";
import { errorKind, logLine, type AuditLog } from "../ops/audit";

const MAX_BODY_BYTES = 256 * 1024;
const FAILED_SIGN_INS_PER_MINUTE = 30;

export function createHttpServer({ config, verifier, ledgers, audit, signIn }: {
  config: Config; verifier: AccessVerifier; ledgers: LedgerProvider; audit: AuditLog; signIn?: SignInRoutes;
}) {
  const resource = config.oauth ? new URL(config.oauth.resource) : undefined;
  const metadataPath = resource && `/.well-known/oauth-protected-resource${resource.pathname === "/" ? "" : resource.pathname}`;
  const metadataUrl = resource && new URL(metadataPath!, resource).href;

  const gate = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token): Promise<AuthInfo> {
        const principal = await verifier.verify(token).catch(() => {
          throw new OAuthError(OAuthErrorCode.InvalidToken, "The access token is not valid.");
        });
        return { token, clientId: principal.credentialId, scopes: [...principal.scopes], expiresAt: principal.expiresAt, resource, extra: { principal } };
      },
    },
    resourceMetadataUrl: metadataUrl,
  });

  const mcp = createMcpHandler((context) => createLedgerlyServer({
    ledgers, audit, transport: "http", rateLimitPerMinute: config.rateLimitPerMinute, today: config.syntheticToday,
    scopeChallenges: Boolean(config.oauth),
    // Every HTTP request passed the gate below with its own token.
    authenticate: async () => context.authInfo!.extra!.principal as Principal,
  }), {
    responseMode: "json",
    onerror: (error) => logLine("error", "Request rejected", { kind: errorKind(error) }),
    logger: { warn() {} },
  });

  const handle = toNodeHandler({
    async fetch(request) {
      const address = request.headers.get("x-ledgerly-peer") ?? "unknown";
      const result = await gate(request);
      if (result instanceof Response) {
        audit.write({ event: "auth_failed", transport: "http", outcome: String(result.status) });
        // Hosted access tokens are signed, so they cannot be guessed. Behind a proxy everyone shares one
        // address, and a limit here would stop new people from finding the sign-in page.
        if (config.oauth) return result;
        const allowance = checkRateLimit({ key: `auth:${address}`, limit: FAILED_SIGN_INS_PER_MINUTE, windowMs: 60_000 });
        return allowance.allowed ? result : new Response(null, { status: 429, headers: { "Retry-After": String(allowance.retryAfterSeconds) } });
      }
      return mcp.fetch(request, { authInfo: result });
    },
  }, { maxRequestBodySize: MAX_BODY_BYTES });

  const validHost = hostHeaderValidation(config.allowedHosts);
  const validOrigin = originValidation(config.allowedOrigins);

  const server = http.createServer((req, res) => {
    const started = performance.now();
    const path = (req.url ?? "/").split("?")[0];
    const route = path === "/mcp" || path === "/healthz" || path === metadataPath || (signIn && isSignInPath(path)) ? path : "other";
    res.on("finish", () => logLine("info", "request", {
      method: req.method ?? "", route, status: res.statusCode, duration_ms: Math.round(performance.now() - started),
    }));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (!validHost(req, res)) return;
    // The sign-in page checks its own origin, more strictly.
    if (signIn && isSignInPath(route)) {
      handleSignIn(req, res, signIn).catch((error) => {
        logLine("error", "Sign-in failed", { kind: errorKind(error) });
        if (!res.headersSent) json(res, 500, { error: "Something went wrong. Start again from your AI app." });
        else res.destroy();
      });
      return;
    }
    if (!validOrigin(req, res)) return;
    if (route === "/healthz" && req.method === "GET") return json(res, 200, { status: "ok", service: "ledgerly-mcp", version: SERVER_VERSION });
    if (metadataPath && route === metadataPath && req.method === "GET") {
      return json(res, 200, {
        resource: config.oauth!.resource, authorization_servers: [config.oauth!.issuer], scopes_supported: SCOPES,
        bearer_methods_supported: ["header"], resource_name: "Ledgerly",
      });
    }
    if (route !== "/mcp") return json(res, 404, { error: "not_found" });
    // Set here from the connection, replacing anything the caller sent.
    req.headers["x-ledgerly-peer"] = req.socket.remoteAddress ?? "unknown";
    handle(req, res).catch((error) => {
      logLine("error", "Request failed", { kind: errorKind(error) });
      if (!res.headersSent) json(res, 500, { error: "internal" });
      else res.destroy();
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 100;

  return {
    server,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeIdleConnections();
      await mcp.close();
      const force = setTimeout(() => server.closeAllConnections(), 5_000);
      await closed;
      clearTimeout(force);
    },
  };
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
}
