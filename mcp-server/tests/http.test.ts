import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { LocalTokenStore } from "../src/auth/local-tokens";
import { SCOPES } from "../src/auth/scopes";
import { loadConfig } from "../src/config";
import { LedgerProvider } from "../src/data/reader";
import { DEMO_OTHER, DEMO_OWNER, OTHER_MARKER } from "../src/data/synthetic";
import { createHttpServer } from "../src/http/server";
import type { AuditEntry } from "../src/ops/audit";
import { syntheticSource, TODAY } from "./helpers";

const root = path.resolve(import.meta.dirname, "..");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ledgerly-mcp-http-"));
const store = new LocalTokenStore(folder);
const tokenFor = (uid: string, scopes = SCOPES) => store.create({ uid, label: "test", scopes, days: 1 });
const connectHttp = async (url: string, token: string, mode: "auto" | "legacy" = "auto") => {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
};
const listening = (server: http.Server | net.Server) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)));

describe("HTTP on this computer", () => {
  const audit: AuditEntry[] = [];
  let close: () => Promise<void>;
  let base = "";
  let port = 0;
  beforeAll(async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const app = createHttpServer({
      config: { ...loadConfig({}), syntheticToday: TODAY }, verifier: store, audit: { write: (entry) => void audit.push(entry) },
      ledgers: new LedgerProvider(syntheticSource(), { cacheSeconds: 30, maxTransactions: 50_000 }),
    });
    port = await listening(app.server);
    base = `http://127.0.0.1:${port}`;
    close = app.close;
  });
  afterAll(async () => { await close(); vi.restoreAllMocks(); });

  /** fetch will not send a false Host header, so this uses a plain request. */
  const send = (options: http.RequestOptions, body?: string) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, ...options }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; }).on("end", () => resolve({ status: response.statusCode!, headers: response.headers, body: text }));
    }).on("error", reject);
    request.end(body);
  });
  const list = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const headers = (token?: string) => ({ "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) });

  it.each(["auto", "legacy"] as const)("serves %s protocol clients", async (mode) => {
    const client = await connectHttp(`${base}/mcp`, tokenFor(DEMO_OWNER).token, mode);
    expect((await client.listTools()).tools).toHaveLength(14);
    expect((await client.callTool({ name: "get_accounts", arguments: {} })).isError).toBeFalsy();
    await client.close();
  });

  it("keeps two people apart when both use it at once", async () => {
    const [mine, theirs] = await Promise.all([connectHttp(`${base}/mcp`, tokenFor(DEMO_OWNER).token), connectHttp(`${base}/mcp`, tokenFor(DEMO_OTHER).token)]);
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? theirs : mine).callTool({ name: "get_accounts", arguments: {} })));
    answers.forEach((answer, i) => expect(JSON.stringify(answer).includes(OTHER_MARKER)).toBe(i % 2 === 1));
    await Promise.all([mine.close(), theirs.close()]);
  });

  it("refuses missing, wrong and revoked tokens", async () => {
    const { id, token } = tokenFor(DEMO_OWNER);
    const post = (value?: string) => send({ method: "POST", path: "/mcp", headers: headers(value) }, list);
    expect((await post(token)).status).toBe(200);
    store.revoke(id);
    for (const value of [undefined, "wrong", token]) {
      const response = await post(value);
      expect(response.status).toBe(401);
      expect(response.headers["www-authenticate"]).toMatch(/^Bearer/);
    }
    expect(audit.filter((entry) => entry.event === "auth_failed").length).toBeGreaterThanOrEqual(3);
  });

  it("refuses other host names and web pages from elsewhere", async () => {
    const { token } = tokenFor(DEMO_OWNER);
    expect((await send({ method: "POST", path: "/mcp", headers: { ...headers(token), Host: "evil.example" } }, list)).status).toBe(403);
    expect((await send({ method: "POST", path: "/mcp", headers: { ...headers(token), Origin: "https://evil.example" } }, list)).status).toBe(403);
    expect((await send({ path: "/healthz", headers: { Host: "evil.example" } })).status).toBe(403);
  });

  it("answers the health check without details and nothing else", async () => {
    const health = await send({ path: "/healthz" });
    expect(JSON.parse(health.body)).toEqual({ status: "ok", service: "ledgerly-mcp", version: "0.1.0" });
    expect((await send({ path: "/" })).status).toBe(404);
    expect((await send({ path: "/.env" })).status).toBe(404);
  });

  it("refuses oversized and broken requests", async () => {
    const { token } = tokenFor(DEMO_OWNER);
    expect((await send({ method: "POST", path: "/mcp", headers: headers(token) }, "x".repeat(300_000))).status).toBe(413);
    expect((await send({ method: "POST", path: "/mcp", headers: headers(token) }, "{not json")).status).toBe(400);
  });

  it("slows down repeated wrong sign-ins, whatever address the caller claims", async () => {
    const statuses = [];
    for (let i = 0; i < 40; i += 1) statuses.push((await send({ method: "POST", path: "/mcp", headers: { ...headers("wrong"), "x-ledgerly-peer": `10.0.0.${i}` } }, list)).status);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("the built program", () => {
  const { token } = tokenFor(DEMO_OWNER);
  const env = { PATH: process.env.PATH!, LEDGERLY_STATE_DIR: folder, LEDGERLY_SYNTHETIC_TODAY: TODAY };
  const children: ChildProcess[] = [];
  afterAll(() => children.forEach((child) => child.kill("SIGKILL")));
  const start = (extra: Record<string, string>) => {
    const child = spawn(process.execPath, [path.join(root, "dist/main-http.js")], { env: { ...env, ...extra } });
    children.push(child);
    let log = "";
    child.stderr.on("data", (chunk) => { log += chunk; });
    return { child, log: () => log, exit: new Promise<number | null>((resolve) => child.on("exit", resolve)) };
  };
  const freePort = async () => {
    const probe = net.createServer();
    const port = await listening(probe);
    await new Promise((resolve) => probe.close(resolve));
    return port;
  };

  it("works over stdio and leaves standard output to the protocol", async () => {
    const file = path.join(folder, "client-token");
    fs.writeFileSync(file, token);
    const client = new Client({ name: "test", version: "1" });
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main-stdio.js")], env: { ...env, LEDGERLY_MCP_TOKEN_FILE: file }, stderr: "ignore" });
    await client.connect(transport);
    expect((await client.listTools()).tools).toHaveLength(14);
    expect((await client.callTool({ name: "get_expense_summary", arguments: {} })).isError).toBeFalsy();
    fs.writeFileSync(file, "revoked");
    expect((await client.callTool({ name: "get_accounts", arguments: {} })).isError).toBe(true);
    await client.close();
  });

  it("refuses to start over stdio without a token", async () => {
    const child = spawn(process.execPath, [path.join(root, "dist/main-stdio.js")], { env });
    children.push(child);
    let log = "";
    child.stderr.on("data", (chunk) => { log += chunk; });
    expect(await new Promise((resolve) => child.on("exit", resolve))).toBe(1);
    expect(log).toMatch(/LEDGERLY_MCP_TOKEN_FILE/);
  });

  it("listens only on this computer, stops cleanly and starts again with the same access", async () => {
    const port = await freePort();
    for (let round = 0; round < 2; round += 1) {
      const { child, log, exit } = start({ LEDGERLY_MCP_PORT: String(port) });
      await vi.waitFor(() => expect(log()).toMatch(/is ready/), 5_000);
      const client = await connectHttp(`http://127.0.0.1:${port}/mcp`, token);
      expect((await client.callTool({ name: "get_accounts", arguments: {} })).isError).toBeFalsy();
      await client.close();
      const outside = Object.values(os.networkInterfaces()).flat().find((item) => item?.family === "IPv4" && !item.internal)?.address;
      if (outside) await expect(fetch(`http://${outside}:${port}/healthz`, { signal: AbortSignal.timeout(2_000) })).rejects.toThrow();
      child.kill("SIGTERM");
      expect(await exit).toBe(0);
      expect(log()).toMatch(/stopped/);
      expect(log()).not.toContain(token);
    }
  }, 20_000);

  it("explains a port that is already in use", async () => {
    const other = net.createServer();
    const port = await listening(other);
    const { exit, log } = start({ LEDGERLY_MCP_PORT: String(port) });
    expect(await exit).toBe(1);
    expect(log()).toMatch(new RegExp(`Port ${port} is already in use`));
    other.close();
  });
});
