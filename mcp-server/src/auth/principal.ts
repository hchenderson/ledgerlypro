import { ToolError } from "../errors";
import type { Scope } from "./scopes";

/** Who is calling. Built only from a verified credential, never from tool arguments. */
export interface Principal {
  uid: string;
  /** Identifies the credential in the audit log. Not the credential itself. */
  credentialId: string;
  scopes: readonly Scope[];
  /** Seconds since 1970. */
  expiresAt: number;
}

export interface AccessVerifier {
  /** Resolves only for a credential that is valid right now. Throws a ToolError otherwise. */
  verify(token: string): Promise<Principal>;
}

/** A uid becomes part of a database path, so nothing that could change the path is allowed. */
export function assertUid(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw unauthenticated();
  return value;
}

export function unauthenticated() {
  return new ToolError("UNAUTHENTICATED", "The Ledgerly connection is not signed in, or its access has expired or been revoked.");
}
