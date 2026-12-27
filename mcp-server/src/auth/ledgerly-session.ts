import fs from "node:fs";
import path from "node:path";
import { decodeJwt } from "jose";
import * as z from "zod/v4";

import { ToolError } from "../errors";
import { assertUid, unauthenticated } from "./principal";
import { SignInRefused, type WebConfig } from "./signin-server";

const session = z.object({
  version: z.literal(1), projectId: z.string(), apiKey: z.string(), uid: z.string(), refreshToken: z.string(), signedInAt: z.string(),
});
export type SavedSession = z.infer<typeof session>;

const refreshed = z.object({ id_token: z.string(), refresh_token: z.string(), user_id: z.string(), expires_in: z.coerce.number() });
/** Firebase's answers that mean "sign in again", not "try later". */
const ENDED = /TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|PROJECT_NUMBER_MISMATCH/;

/** Anything that can give a person's own ID token, and nobody else's. */
export interface IdTokenSource {
  idToken(uid: string): Promise<string>;
}

export const sessionPath = (stateDir: string) => path.join(stateDir, "ledgerly-session.json");

/**
 * The person who signed in to Ledgerly on this computer. Firestore receives their own
 * short-lived ID token, so Ledgerly's security rules decide what can be read.
 */
export class LedgerlySession implements IdTokenSource {
  private readonly file: string;
  private current?: { idToken: string; refreshToken: string; until: number };
  private pending?: { refreshToken: string; result: Promise<string> };

  constructor(
    stateDir: string,
    private readonly projectId: string,
    private readonly tokenHost = "https://securetoken.googleapis.com",
  ) {
    this.file = sessionPath(stateDir);
  }

  saved(): SavedSession | null {
    let text: string;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const value = session.parse(JSON.parse(text));
    return value.projectId === this.projectId ? value : null;
  }

  save(value: Omit<SavedSession, "version" | "projectId">) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, projectId: this.projectId, ...value }), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  /** Removes the saved sign-in. A running server notices on its next read. */
  clear() {
    const existed = fs.existsSync(this.file);
    fs.rmSync(this.file, { force: true });
    return existed;
  }

  /** A valid ID token for this person, and only if they are the one signed in. */
  async idToken(uid: string): Promise<string> {
    const saved = this.saved();
    if (!saved) throw unauthenticated();
    if (saved.uid !== assertUid(uid)) throw new ToolError("FORBIDDEN", "This Ledgerly sign-in belongs to a different person.");
    if (this.current?.refreshToken === saved.refreshToken && this.current.until > Date.now()) return this.current.idToken;
    if (this.pending?.refreshToken !== saved.refreshToken) {
      const result = this.refresh(saved).finally(() => { this.pending = undefined; });
      this.pending = { refreshToken: saved.refreshToken, result };
    }
    return this.pending.result;
  }

  private async refresh(saved: SavedSession): Promise<string> {
    const answer = await exchange(this.tokenHost, saved.apiKey, saved.refreshToken);
    if (answer.user_id !== saved.uid) throw unauthenticated();
    // Firebase normally returns the same refresh token. Keep the newest, unless the person signed out meanwhile.
    if (answer.refresh_token !== saved.refreshToken && this.saved()?.refreshToken === saved.refreshToken) {
      const { apiKey, uid, signedInAt } = saved;
      this.save({ apiKey, uid, signedInAt, refreshToken: answer.refresh_token });
    }
    this.current = { idToken: answer.id_token, refreshToken: answer.refresh_token, until: Date.now() + (answer.expires_in - 120) * 1000 };
    return answer.id_token;
  }
}

export async function exchange(tokenHost: string, apiKey: string, refreshToken: string) {
  const response = await fetch(`${tokenHost}/v1/token?key=${encodeURIComponent(apiKey)}`, {
    method: "POST", signal: AbortSignal.timeout(15_000), redirect: "error",
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  }).catch(() => { throw new ToolError("DATA_UNAVAILABLE", "Ledgerly's sign-in service could not be reached. Try again shortly."); });
  if (!response.ok) {
    if (ENDED.test(await response.text())) throw unauthenticated();
    throw new ToolError("DATA_UNAVAILABLE", `Ledgerly's sign-in service refused the request (${response.status}).`);
  }
  return refreshed.parse(await response.json());
}

/** Asks Google who a finished sign-in belongs to. Nothing the page claims is trusted. */
export async function identify(web: WebConfig, refreshToken: string, tokenHost = "https://securetoken.googleapis.com") {
  const answer = await exchange(tokenHost, web.apiKey, refreshToken);
  // This came straight from Google over HTTPS, so its signature needs no second check.
  const claims = decodeJwt(answer.id_token);
  if (claims.aud !== web.projectId || claims.sub !== answer.user_id) throw new SignInRefused("That sign-in is for a different app.");
  if (claims.ledgerlyRole === "budget_viewer") throw new SignInRefused("Budget Portal viewers cannot connect AI apps.");
  if (claims.email_verified !== true || typeof claims.email !== "string") throw new SignInRefused("Verify this email in Ledgerly first, then try again.");
  return { uid: assertUid(answer.user_id), email: claims.email, refreshToken: answer.refresh_token };
}
