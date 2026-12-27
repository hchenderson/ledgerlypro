import type http from "node:http";

import { checkRateLimit } from "@/lib/rate-limit";

import { identify } from "../auth/ledgerly-session";
import { pageHeaders, readSubmission, SignInRefused, signInPage, type WebConfig } from "../auth/signin-server";
import type { SignInVault } from "../auth/signin-vault";
import { userCode, type AuditLog } from "../ops/audit";

export interface SignInRoutes {
  web: WebConfig;
  /** The page's own address, such as https://mcp.ledgerly.business. */
  origin: string;
  issuer: string;
  workosKey: string;
  script: string;
  /** Null with made-up books: then nobody's sign-in is kept. */
  vault: SignInVault | null;
  allowedUids: readonly string[];
  audit: AuditLog;
  tokenHost?: string;
  completeUrl?: string;
}

const REQUEST_ID = /^[A-Za-z0-9_-]{8,200}$/;
const PER_MINUTE = 30;
const PATHS = new Set(["/signin", "/signin/page.js", "/signin/session", "/disconnect", "/disconnect/session"]);
export const isSignInPath = (path: string) => PATHS.has(path);

/**
 * WorkOS sends a person here to prove who they are. They sign in to Ledgerly, and this
 * tells WorkOS which user it was. WorkOS then asks for consent and gives the AI app its access.
 */
export async function handleSignIn(req: http.IncomingMessage, res: http.ServerResponse, routes: SignInRoutes) {
  const url = new URL(req.url ?? "/", routes.origin);
  const send = (status: number, type: string, body: string) => res.writeHead(status, { "Content-Type": type, ...pageHeaders(routes.web) }).end(body);
  const answer = (status: number, body: object) => send(status, "application/json", JSON.stringify(body));
  const id = url.searchParams.get("external_auth_id") ?? "";

  if (req.method === "GET" && url.pathname === "/signin/page.js") return send(200, "text/javascript; charset=utf-8", routes.script);
  if (req.method === "GET" && url.pathname === "/signin") {
    if (!REQUEST_ID.test(id)) return send(400, "text/plain; charset=utf-8", "Start from your AI app: add the Ledgerly connection there, and it will open this page.");
    return send(200, "text/html; charset=utf-8", signInPage(routes.web, {
      title: "Connect Ledgerly", script: "/signin/page.js", action: `/signin/session?external_auth_id=${id}`,
      intro: "An AI app is asking to read your Ledgerly books. Sign in with the account whose books you want to share. It can read them but not change them. If you did not start this, close this page.",
    }));
  }
  if (req.method === "GET" && url.pathname === "/disconnect") {
    return send(200, "text/html; charset=utf-8", signInPage(routes.web, {
      title: "Disconnect Ledgerly", script: "/signin/page.js", action: "/disconnect/session",
      intro: "Sign in to stop every AI app from reading your Ledgerly books through this service.",
    }));
  }
  if (req.method !== "POST" || !url.pathname.endsWith("/session")) return send(405, "text/plain", "Method not allowed");
  // Only this page may post here. Browsers always say where a post came from.
  if (req.headers.origin !== routes.origin || req.headers["content-type"] !== "application/json") return send(403, "text/plain", "Forbidden");
  const allowance = checkRateLimit({ key: "signin", limit: PER_MINUTE, windowMs: 60_000 });
  if (!allowance.allowed) return answer(429, { error: "Too many sign-ins just now. Wait a minute, then try again." });

  try {
    const disconnecting = url.pathname === "/disconnect/session";
    if (!disconnecting && !REQUEST_ID.test(id)) throw new SignInRefused("This sign-in link is not complete. Start again from your AI app.");
    const person = await identify(routes.web, await readSubmission(req), routes.tokenHost);
    if (disconnecting) {
      await routes.vault?.remove(person.uid);
      routes.audit.write({ event: "disconnected", transport: "http", user: userCode(person.uid) });
      return answer(200, { message: "Disconnected. AI apps can no longer read your books here. You can also remove Ledgerly in the AI app." });
    }
    if (routes.allowedUids.length > 0 && !routes.allowedUids.includes(person.uid)) throw new SignInRefused("This Ledgerly account has not been given access to AI connections yet.");
    const redirect = await complete(routes, id, person);
    await routes.vault?.save(person.uid, person.refreshToken);
    routes.audit.write({ event: "signed_in", transport: "http", user: userCode(person.uid) });
    return answer(200, { redirect });
  } catch (error) {
    routes.audit.write({ event: "auth_failed", transport: "http", outcome: "sign_in" });
    return answer(400, { error: error instanceof SignInRefused ? error.message : "The sign-in could not be finished. Start again from your AI app." });
  }
}

async function complete({ workosKey, issuer, completeUrl = "https://api.workos.com/authkit/oauth2/complete" }: SignInRoutes, id: string, person: { uid: string; email: string }) {
  const response = await fetch(completeUrl, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${workosKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ external_auth_id: id, user: { id: person.uid, email: person.email } }),
  });
  if (!response.ok) throw new SignInRefused("This connection request has expired. Start again from your AI app.");
  const { redirect_uri: redirect } = (await response.json()) as { redirect_uri?: unknown };
  if (typeof redirect !== "string" || !URL.canParse(redirect)) throw new Error("No redirect.");
  // Never send a person who just signed in anywhere but back to the sign-in service.
  const target = new URL(redirect);
  if (target.origin !== new URL(issuer).origin && !(target.protocol === "https:" && target.hostname.endsWith(".workos.com"))) throw new Error("Unexpected redirect.");
  return target.href;
}
