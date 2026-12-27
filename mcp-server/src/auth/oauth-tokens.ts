import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

import { assertUid, unauthenticated, type AccessVerifier, type Principal } from "./principal";
import { isScope } from "./scopes";

export interface FirebaseUserStatus {
  disabled: boolean;
  /** Sign-ins before this moment were revoked. */
  validAfter: number;
}

/**
 * Checks an access token issued by the authorization server for this server.
 * The authorization server signs people in with Firebase and puts the Firebase
 * user ID in `sub`. This class never issues tokens.
 */
export class OAuthTokenVerifier implements AccessVerifier {
  private readonly keys: JWTVerifyGetKey;

  constructor(private readonly options: {
    issuer: string;
    resource: string;
    jwksUrl: string;
    keys?: JWTVerifyGetKey;
    userStatus: (uid: string) => Promise<FirebaseUserStatus | null>;
    now?: () => Date;
  }) {
    this.keys = options.keys ?? createRemoteJWKSet(new URL(options.jwksUrl));
  }

  async verify(token: string): Promise<Principal> {
    const { payload } = await jwtVerify(token, this.keys, {
      issuer: this.options.issuer,
      audience: this.options.resource,
      algorithms: ["RS256", "ES256", "PS256", "EdDSA"],
      requiredClaims: ["sub", "exp", "iat"],
      currentDate: this.options.now?.(),
    }).catch(() => { throw unauthenticated(); });
    // The same issuer signs tokens for software agents acting on their own. Only people have books here.
    if (payload.sub_profile === "ai_agent") throw unauthenticated();
    const uid = assertUid(payload.sub);
    // Signing out everywhere or disabling the user in Firebase cuts access at once.
    const status = await this.options.userStatus(uid);
    if (!status || status.disabled || payload.iat! * 1000 < status.validAfter) throw unauthenticated();
    return {
      uid,
      credentialId: `oauth:${createHash("sha256").update(payload.jti ?? token).digest("hex").slice(0, 16)}`,
      scopes: typeof payload.scope === "string" ? payload.scope.split(" ").filter(isScope) : [],
      expiresAt: payload.exp!,
    };
  }
}
