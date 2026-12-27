import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openSignIn, parseWebConfig, SignInRefused } from "../src/auth/signin-server";
import { decode } from "../src/data/signed-in-source";

const config = { apiKey: "public-key", authDomain: "demo.firebaseapp.com", projectId: "demo" };
const body = JSON.stringify({ refreshToken: "a-refresh-token" });
let close = () => {};
afterEach(() => close());

async function open(accept = vi.fn(async (_token: string) => "me@example.test")) {
  const page = await openSignIn({ config, script: "// page", accept });
  close = page.close;
  const { port, pathname } = new URL(page.url);
  const send = (method: string, path: string, headers: Record<string, string> = {}, text?: string) => new Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method, path, headers: { Host: `localhost:${port}`, ...headers } }, (response) => {
      let received = "";
      response.on("data", (part) => { received += part; }).on("end", () => resolve({ status: response.statusCode!, text: received, headers: response.headers }));
    });
    request.on("error", reject).end(text);
  });
  const good = { Origin: `http://localhost:${port}`, "Content-Type": "application/json" };
  return { ...page, accept, send, good, pathname, post: `${pathname}session` };
}

describe("sign-in page", () => {
  it("takes one sign-in from its own page, then finishes", async () => {
    const { send, good, pathname, post, done, accept } = await open();
    const page = await send("GET", pathname);
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(await send("POST", post, good, body)).toMatchObject({ status: 200, text: '{"message":"Connected as me@example.test. You can close this page."}' });
    expect(accept).toHaveBeenCalledWith("a-refresh-token");
    expect(await done).toBe("me@example.test");
  });

  it("refuses other sites, other host names, guesses and extra fields", async () => {
    const { send, good, pathname, post, accept } = await open();
    expect((await send("GET", "/")).status).toBe(404);
    expect((await send("GET", pathname, { Host: "evil.example" })).status).toBe(403);
    expect((await send("POST", "/guess/session", good, body)).status).toBe(404);
    expect((await send("POST", post, { ...good, Origin: "https://evil.example" }, body)).status).toBe(403);
    expect((await send("POST", post, { "Content-Type": "application/json" }, body)).status).toBe(403);
    expect((await send("POST", post, { ...good, "Content-Type": "text/plain" }, body)).status).toBe(403);
    expect((await send("POST", post, good, '{"refreshToken":"a-refresh-token","uid":"someone-else"}')).status).toBe(400);
    expect((await send("POST", post, good, "junk")).status).toBe(400);
    expect(accept).not.toHaveBeenCalled();
  });

  it("lets the person try again after a refusal", async () => {
    const { send, good, post, done } = await open(vi.fn(async () => "me").mockRejectedValueOnce(new SignInRefused("Budget Portal viewers cannot connect AI apps.")));
    expect(await send("POST", post, good, body)).toMatchObject({ status: 400, text: '{"error":"Budget Portal viewers cannot connect AI apps."}' });
    expect((await send("POST", post, good, body)).status).toBe(200);
    expect(await done).toBe("me");
  });
});

it("reads the web settings however the Firebase command prints them", () => {
  expect(parseWebConfig(`firebase.initializeApp({ "apiKey": "public-key", "authDomain": "demo.firebaseapp.com", "projectId": "demo" });`, "demo")).toEqual(config);
  expect(parseWebConfig(`const c = {\n  projectId: 'demo',\n  apiKey: 'public-key',\n  authDomain: 'demo.firebaseapp.com' }`, "demo")).toEqual(config);
  expect(() => parseWebConfig(JSON.stringify(config), "another")).toThrow("different Firebase project");
  expect(() => parseWebConfig("nothing here", "demo")).toThrow();
});

it("reads every kind of stored value", () => {
  expect(decode({ mapValue: { fields: {
    whole: { integerValue: "12" }, part: { doubleValue: 1.5 }, text: { stringValue: "a" }, none: { nullValue: null }, yes: { booleanValue: true },
    empty: { arrayValue: {} }, list: { arrayValue: { values: [{ mapValue: {} }] } },
  } } })).toEqual({ whole: 12, part: 1.5, text: "a", none: null, yes: true, empty: [], list: [{}] });
});
