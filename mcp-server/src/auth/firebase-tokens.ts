import type { Auth } from "firebase-admin/auth";

import { assertUid, unauthenticated, type AccessVerifier, type Principal } from "./principal";
import { isScope } from "./scopes";

/**
 * Checks a Firebase ID token, including whether it was revoked or the user was
 * disabled. The configuration allows this only with the Auth emulator.
 */
export class FirebaseTokenVerifier implements AccessVerifier {
  constructor(private readonly auth: Pick<Auth, "verifyIdToken">) {}

  async verify(token: string): Promise<Principal> {
    const decoded = await this.auth.verifyIdToken(token, true).catch(() => { throw unauthenticated(); });
    // Same rule as Ledgerly's own server routes: Budget Portal viewers are not owners.
    if (decoded.ledgerlyRole === "budget_viewer") throw unauthenticated();
    const granted: unknown = decoded.ledgerlyMcpScopes;
    return {
      uid: assertUid(decoded.uid),
      credentialId: `firebase:${decoded.auth_time}`,
      scopes: Array.isArray(granted) ? granted.filter(isScope) : [],
      expiresAt: decoded.exp,
    };
  }
}
