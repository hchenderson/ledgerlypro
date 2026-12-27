import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { SCOPES } from "../../src/auth/scopes";
import { separateDatabase } from "../../src/auth/signin-vault";
import { loadConfig } from "../../src/config";
import { DEMO_OTHER, DEMO_OWNER, OTHER_MARKER } from "../../src/data/synthetic";
import { createHttpServer } from "../../src/http/server";
import { buildRuntime } from "../../src/runtime";
import { users } from "../helpers";

// The hosted setup from end to end: a real MCP client, a stand-in for WorkOS, the Firebase emulators and Ledgerly's real rules.
const PROJECT = "demo-ledgerly-mcp";
const { FIRESTORE_EMULATOR_HOST: firestoreHost, FIREBASE_AUTH_EMULATOR_HOST: authHost } = process.env;
if (!firestoreHost?.startsWith("127.0.0.1:") || !authHost?.startsWith("127.0.0.1:")) throw new Error("Use: npm run test:emulator");
const app = initializeApp({ projectId: PROJECT });
const books = getFirestore(app);
const vaultDatabase = getFirestore(app, "ledgerly-mcp");
const password = randomBytes(16).toString("hex");
const people = { alice: DEMO_OWNER, bob: DEMO_OTHER, uninvited: DEMO_OTHER };
const audit: unknown[] = [];
const closers: (() => unknown)[] = [];
let base = "";
let issuer = "";
let completions: { external_auth_id: string; user: { id: string; email: string } }[] = [];
let redirectOverride: string | undefined;
let agentTokens = false;

async function listen(server: http.Server, port = 0) {
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function bodyOf(request: http.IncomingMessage) {
  let text = "";
  for await (const part of request) text += part;
  return text;
}

/** Follows WorkOS's documented steps: authorize, hand over to the login page, complete, code, token. */
async function standInForWorkos() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const waiting = new Map<string, URLSearchParams>();
  const codes = new Map<string, { request: URLSearchParams; uid: string }>();
  const server = http.createServer((request, response) => void (async () => {
    const url = new URL(request.url!, issuer);
    const json = (status: number, value: unknown) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json(200, {
        issuer, authorization_endpoint: `${issuer}/oauth2/authorize`, token_endpoint: `${issuer}/oauth2/token`, jwks_uri: `${issuer}/oauth2/jwks`, registration_endpoint: `${issuer}/oauth2/register`,
        response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url.pathname === "/oauth2/jwks") return json(200, { keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] });
    if (url.pathname === "/oauth2/register") return json(201, { ...JSON.parse(await bodyOf(request)), client_id: "client_test" });
    if (url.pathname === "/oauth2/authorize") {
      const id = `ext_auth_${randomUUID().replaceAll("-", "")}`;
      waiting.set(id, url.searchParams);
      return response.writeHead(302, { Location: `${base}/signin?external_auth_id=${id}` }).end();
    }
    if (url.pathname === "/complete") {
      const body = JSON.parse(await bodyOf(request));
      if (request.headers.authorization !== "Bearer sk_test" || !waiting.has(body.external_auth_id)) return json(400, {});
      completions.push(body);
      const code = randomUUID();
      codes.set(code, { request: waiting.get(body.external_auth_id)!, uid: body.user.id });
      waiting.delete(body.external_auth_id);
      return json(200, { redirect_uri: redirectOverride ?? `${issuer}/finish?code=${code}` });
    }
    if (url.pathname === "/oauth2/token") {
      const form = new URLSearchParams(await bodyOf(request));
      const grant = codes.get(form.get("code") ?? "");
      if (!grant || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== grant.request.get("code_challenge")) return json(400, { error: "invalid_grant" });
      codes.delete(form.get("code")!);
      const token = await new SignJWT({ scope: SCOPES.join(" "), client_id: "client_test", jti: randomUUID(), ...(agentTokens ? { sub_profile: "ai_agent" } : {}) })
        .setProtectedHeader({ alg: "RS256", kid: "k", typ: "at+jwt" }).setSubject(grant.uid).setIssuer(issuer).setAudience(grant.request.get("resource")!).setIssuedAt().setExpirationTime("5m").sign(privateKey);
      return json(200, { access_token: token, token_type: "Bearer", expires_in: 300, scope: SCOPES.join(" ") });
    }
    json(404, {});
  })().catch(() => response.destroy()));
  issuer = await listen(server);
}

const useRules = (content: string) => fetch(`http://${firestoreHost}/emulator/v1/projects/${PROJECT}:securityRules`, {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
}).then((response) => { if (!response.ok) throw new Error("The rules were not accepted."); });
const rules = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8");

beforeAll(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await useRules(rules("../../../firestore.rules"));
  const writer = books.bulkWriter();
  for (const [uid, from] of Object.entries(people)) {
    await getAuth(app).createUser({ uid, email: `${uid}@ledgerly.test`, password, emailVerified: true });
    void writer.set(books.doc(`users/${uid}/settings/main`), { reportingTimeZone: users[from].reportingTimeZone });
    for (const [name, records] of Object.entries(users[from].collections)) for (const { id, ...data } of records) void writer.set(books.doc(`users/${uid}/${name}/${id}`), data);
  }
  await writer.close();
  await getAuth(app).createUser({ uid: "unverified", email: "unverified@ledgerly.test", password });

  await standInForWorkos();
  // Take a free port first, because the server must know its own address.
  const probe = http.createServer();
  base = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const config = loadConfig({
    LEDGERLY_DATA_SOURCE: "live", LEDGERLY_LIVE_READ_APPROVAL: "owner-approved-read-only", LEDGERLY_ALLOWED_UIDS: "alice,bob,unverified", LEDGERLY_AUTH_MODE: "oauth",
    LEDGERLY_OAUTH_ISSUER: "https://placeholder.test", LEDGERLY_OAUTH_JWKS_URL: "https://placeholder.test/jwks", LEDGERLY_MCP_RESOURCE_URL: "https://placeholder.test/mcp",
    LEDGERLY_FIREBASE_PROJECT_ID: PROJECT, LEDGERLY_FIREBASE_WEB_API_KEY: "emulator", LEDGERLY_FIREBASE_AUTH_DOMAIN: "demo.firebaseapp.com",
    LEDGERLY_WORKOS_API_KEY: "sk_test", LEDGERLY_SIGNIN_KEY: randomBytes(32).toString("base64"), LEDGERLY_SIGNIN_DATABASE: "ledgerly-mcp", LEDGERLY_CACHE_SECONDS: "0",
  });
  // Real settings must be https. Only this test swaps in local addresses.
  config.oauth = { issuer, jwksUrl: `${issuer}/oauth2/jwks`, resource: `${base}/mcp` };
  const tokenHost = `http://${authHost}/securetoken.googleapis.com`;
  const { vault, ...runtime } = await buildRuntime(config, { store: separateDatabase(vaultDatabase), tokenHost, firestoreHost: `http://${firestoreHost}` });
  const log = { write: (entry: unknown) => void audit.push(entry) };
  const { server } = createHttpServer({
    config, audit: log, ...runtime,
    signIn: { ...config.hostedSignIn!, vault, audit: log, allowedUids: config.allowedUids, issuer, origin: base, script: "// page", tokenHost, completeUrl: `${issuer}/complete` },
  });
  await listen(server, Number(new URL(base).port));
});
afterAll(async () => {
  await useRules(rules("../../emulator/deny-all.rules"));
  for (const close of closers) close();
  vi.restoreAllMocks();
});

async function refreshToken(uid: string) {
  const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${uid}@ledgerly.test`, password, returnSecureToken: true }),
  });
  return ((await response.json()) as { refreshToken: string }).refreshToken;
}
const post = async (address: string, uid: string, headers: Record<string, string> = {}) => {
  const response = await fetch(`${base}${address}`, { method: "POST", headers: { Origin: base, "Content-Type": "application/json", ...headers }, body: JSON.stringify({ refreshToken: await refreshToken(uid) }) });
  return { status: response.status, text: await response.text() };
};

/** What an AI app does: gets refused, finds the sign-in service, opens the browser, comes back with a code. */
async function connectAs(uid: string) {
  let opened: URL | undefined;
  let verifier = "";
  const saved: Record<string, any> = {};
  const provider: OAuthClientProvider = {
    redirectUrl: "http://localhost/callback",
    clientMetadata: { client_name: "Test AI app", redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none" },
    clientInformation: () => saved.client, saveClientInformation: (value) => { saved.client = value; },
    tokens: () => saved.tokens, saveTokens: (value) => { saved.tokens = value; },
    redirectToAuthorization: (url) => { opened = url; },
    saveCodeVerifier: (value) => { verifier = value; }, codeVerifier: () => verifier,
    discoveryState: () => saved.discovery, saveDiscoveryState: (value) => { saved.discovery = value; },
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: provider });
  const first = transport();
  await expect(new Client({ name: "test", version: "1" }).connect(first)).rejects.toThrow(UnauthorizedError);

  const page = (await fetch(opened!, { redirect: "manual" })).headers.get("location")!;
  const html = await (await fetch(page)).text();
  const action = /data-action="([^"]+)"/.exec(html)![1];
  const answer = await post(action, uid);
  if (answer.status !== 200) return { refused: answer.text };
  await first.finishAuth(new URL(JSON.parse(answer.text).redirect).searchParams.get("code")!);
  const client = new Client({ name: "test", version: "1" });
  return { client, transport, provider, token: saved.tokens.access_token as string, connect: () => client.connect(transport()) };
}
const accounts = async (client: Client) => JSON.stringify(await client.callTool({ name: "get_accounts", arguments: {} }));

describe("hosted connection", () => {
  it("lets each person sign in to Ledgerly and read only their own books", async () => {
    const [alice, bob] = [await connectAs("alice"), await connectAs("bob")];
    await Promise.all([alice.connect!(), bob.connect!()]);
    const [hers, his] = await Promise.all([accounts(alice.client!), accounts(bob.client!)]);
    expect(hers).toContain("Operating Checking");
    expect(hers).not.toContain(OTHER_MARKER);
    expect(his).toContain(OTHER_MARKER);
    expect(his).not.toContain("Operating Checking");
    expect(completions.map((item) => item.user)).toEqual([{ id: "alice", email: "alice@ledgerly.test" }, { id: "bob", email: "bob@ledgerly.test" }]);
  });

  it("keeps sign-ins sealed, and out of the database with the books", async () => {
    const stored = JSON.stringify((await vaultDatabase.collection("sealedSignIns").get()).docs.map((doc) => [doc.id, doc.data()]));
    expect(stored).toContain("sealed");
    expect(stored).not.toMatch(/alice|bob|ledgerly\.test/);
    expect(stored).not.toContain(await refreshToken("alice"));
    expect((await books.collection("sealedSignIns").get()).size).toBe(0);
    expect(JSON.stringify(audit)).not.toMatch(/alice|bob|ledgerly\.test/);
  });

  it("refuses people who are not invited, unverified emails and agent tokens", async () => {
    expect((await connectAs("uninvited")).refused).toContain("not been given access");
    expect((await connectAs("unverified")).refused).toContain("Verify this email");
    agentTokens = true;
    const agent = await connectAs("alice");
    agentTokens = false;
    await expect(agent.connect!()).rejects.toThrow();
  });

  it("refuses other sites, used or made-up requests, and redirects to elsewhere", async () => {
    const before = completions.length;
    const address = "/signin/session?external_auth_id=ext_auth_made_up";
    expect((await post(address, "alice", { Origin: "https://evil.example" })).status).toBe(403);
    expect((await post(address, "alice", { "Content-Type": "text/plain" })).status).toBe(403);
    expect((await post(address, "alice")).text).toContain("expired");
    expect((await post("/signin/session?external_auth_id=../x", "alice")).status).toBe(400);
    expect((await fetch(`${base}/signin?external_auth_id="><script>`)).status).toBe(400);
    expect((await fetch(`${base}/signin`)).headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(completions).toHaveLength(before);
    redirectOverride = "https://evil.example/finish";
    const refused = await connectAs("alice");
    redirectOverride = undefined;
    expect(refused.refused).not.toContain("evil");
  });

  it("cuts off every AI app when the person disconnects", async () => {
    const alice = await connectAs("alice");
    await alice.connect!();
    expect(await accounts(alice.client!)).toContain("Operating Checking");
    expect((await post("/disconnect/session", "alice")).text).toContain("Disconnected");
    const response = await fetch(`${base}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(response.status).toBe(401);
    const bob = await connectAs("bob");
    await bob.connect!();
    expect(await accounts(bob.client!)).toContain(OTHER_MARKER);
  });
});
