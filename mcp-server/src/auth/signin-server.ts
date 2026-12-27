import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as z from "zod/v4";

export interface WebConfig { apiKey: string; authDomain: string; projectId: string }

/** Reads the public web settings from what `firebase apps:sdkconfig WEB` prints. */
export function parseWebConfig(text: string, projectId: string): WebConfig {
  const read = (name: string) => new RegExp(`["']?\\b${name}["']?\\s*:\\s*["']([^"']+)["']`).exec(text)?.[1];
  const [apiKey, authDomain, found] = [read("apiKey"), read("authDomain"), read("projectId")];
  if (!apiKey || !authDomain || !/^[a-z0-9.-]+$/i.test(authDomain)) throw new Error("The web settings file has no apiKey and authDomain.");
  if (found !== projectId) throw new Error("The web settings file belongs to a different Firebase project.");
  return { apiKey, authDomain, projectId };
}

const submitted = z.strictObject({ refreshToken: z.string().min(10).max(4_096) });
const MAX_BODY = 8_192;

/**
 * A page on this computer where the person signs in to Ledgerly. The password goes from
 * the page straight to Google. This server only receives the finished sign-in.
 */
export async function openSignIn({ config, script, accept, minutes = 15 }: {
  config: WebConfig;
  script: string;
  /** Checks and saves the sign-in. Returns the name to show. */
  accept: (refreshToken: string) => Promise<string>;
  minutes?: number;
}) {
  const secret = randomBytes(24).toString("base64url");
  let finish!: (name: string) => void;
  let giveUp!: (error: Error) => void;
  const done = new Promise<string>((resolve, reject) => { finish = resolve; giveUp = reject; });
  done.catch(() => undefined);
  let busy = false;

  const server = http.createServer((request, response) => {
    const { port } = server.address() as AddressInfo;
    const origin = `http://localhost:${port}`;
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, {
        "Content-Type": type, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
        // The Google sign-in window needs to report back to this page.
        "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
        "Content-Security-Policy": [
          "default-src 'none'", "script-src 'self' https://apis.google.com", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
          "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com",
          `frame-src https://${config.authDomain}`,
        ].join("; "),
      });
      response.end(body);
    };
    // Another site cannot use this page: the name, the address and the origin must all match.
    if (request.headers.host !== `localhost:${port}`) return send(403, "text/plain", "Forbidden");
    if (request.method === "GET" && request.url === `/${secret}/`) return send(200, "text/html; charset=utf-8", page(config));
    if (request.method === "GET" && request.url === `/${secret}/page.js`) return send(200, "text/javascript; charset=utf-8", script);
    if (request.method !== "POST" || request.url !== `/${secret}/session`) return send(404, "text/plain", "Not found");
    if (request.headers.origin !== origin || request.headers["content-type"] !== "application/json") return send(403, "text/plain", "Forbidden");
    if (busy) return send(409, "text/plain", "Busy");
    busy = true;
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => {
      body += part;
      if (body.length > MAX_BODY) request.destroy();
    });
    request.on("close", () => { if (!request.complete) busy = false; });
    request.on("end", () => void (async () => {
      try {
        const name = await accept(submitted.parse(JSON.parse(body)).refreshToken);
        response.on("finish", () => finish(name));
        send(200, "application/json", JSON.stringify({ name }));
      } catch (error) {
        busy = false;
        const message = error instanceof Error && !(error instanceof z.ZodError || error instanceof SyntaxError) ? error.message : "The sign-in could not be read.";
        send(400, "application/json", JSON.stringify({ error: message }));
      }
    })());
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const timer = setTimeout(() => giveUp(new Error(`Nobody signed in within ${minutes} minutes. Run the command again.`)), minutes * 60_000);
  const close = () => { clearTimeout(timer); server.close(); server.closeAllConnections(); };
  return { url: `http://localhost:${(server.address() as AddressInfo).port}/${secret}/`, done: done.finally(close), close };
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (config: WebConfig) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Connect Ledgerly on this Mac</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:24rem;margin:12vh auto;padding:0 1.25rem}
h1{font-size:1.4rem;margin:0 0 .5rem}button,input{font:inherit;width:100%;box-sizing:border-box;padding:.6rem .75rem;border-radius:.5rem;border:1px solid #8886}
button{cursor:pointer;margin-top:.75rem}label{display:block;margin-top:.75rem}.or{text-align:center;margin:1.25rem 0 0;opacity:.7}#status{min-height:3rem;margin-top:1rem}
</style></head><body><div id="settings" hidden data-config="${escape(JSON.stringify(config))}"></div>
<h1>Connect Ledgerly on this Mac</h1>
<div id="signin"><p>Sign in with the Ledgerly account whose books you want to ask about. AI apps you connect on this Mac will be able to read them.</p>
<button id="google" type="button">Continue with Google</button><p class="or">or</p>
<form id="password"><label>Email<input name="email" type="email" autocomplete="username" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label><button>Sign in</button></form></div>
<p id="status" role="status"></p><script type="module" src="page.js"></script></body></html>`;
