import type net from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { unauthenticated, type AccessVerifier } from "../src/auth/principal";
import { loadConfig } from "../src/config";
import { LedgerProvider } from "../src/data/reader";
import { createHttpServer } from "../src/http/server";
import { principal, syntheticSource, TODAY } from "./helpers";

// The future remote setup, run on this computer with a stand-in for the token checker.
const verifier: AccessVerifier = {
  async verify(token) {
    if (token === "limited") return principal({ scopes: ["accounts:read"], expiresAt: Date.now() / 1000 + 600 });
    throw unauthenticated();
  },
};
let base = "";
let close: () => Promise<void>;
beforeAll(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const config = loadConfig({
    LEDGERLY_AUTH_MODE: "oauth", LEDGERLY_OAUTH_ISSUER: "https://auth.example.test", LEDGERLY_OAUTH_JWKS_URL: "https://auth.example.test/jwks",
    LEDGERLY_MCP_RESOURCE_URL: "https://mcp.example.test/mcp", LEDGERLY_SYNTHETIC_TODAY: TODAY,
  });
  const app = createHttpServer({ config, verifier, audit: { write() {} }, ledgers: new LedgerProvider(syntheticSource(), { cacheSeconds: 0, maxTransactions: 9999 }) });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(app.server.address() as net.AddressInfo).port}`;
  close = app.close;
});
afterAll(async () => { await close(); vi.restoreAllMocks(); });
const call = (token: string | null, name: string) => fetch(`${base}/mcp`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }),
});

it("tells clients where to sign in", async () => {
  const refused = await call(null, "get_accounts");
  expect(refused.status).toBe(401);
  const address = /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate")!)![1];
  expect(address).toBe("https://mcp.example.test/.well-known/oauth-protected-resource/mcp");
  const metadata = await (await fetch(base + new URL(address).pathname)).json();
  expect(metadata).toMatchObject({ resource: "https://mcp.example.test/mcp", authorization_servers: ["https://auth.example.test"] });
  expect(metadata.scopes_supported).toHaveLength(6);
});

it("allows only the scopes in the token", async () => {
  expect(await (await call("limited", "get_accounts")).text()).toContain("Operating Checking");
  const refused = await call("limited", "get_cash_flow");
  const text = await refused.text();
  expect(text + refused.headers.get("www-authenticate")).toContain("reports:read");
  expect(text).not.toContain("structuredContent");
});

it("keeps pointing new people to the sign-in after many refusals", async () => {
  const statuses = await Promise.all(Array.from({ length: 40 }, async () => (await call(null, "get_accounts")).status));
  expect(new Set(statuses)).toEqual(new Set([401]));
});
