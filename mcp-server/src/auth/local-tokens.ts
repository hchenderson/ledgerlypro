import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as z from "zod/v4";

import { assertUid, unauthenticated, type AccessVerifier, type Principal } from "./principal";
import { isScope, type Scope } from "./scopes";

const record = z.object({
  id: z.string(),
  hash: z.string(),
  uid: z.string(),
  label: z.string(),
  scopes: z.array(z.string()),
  createdAt: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
});
const file = z.object({ version: z.literal(1), tokens: z.array(record) });
export type LocalTokenRecord = z.infer<typeof record>;

const TOKEN = /^lmcp_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/;
export const MAX_TOKEN_DAYS = 365;
const digest = (value: string) => createHash("sha256").update(value).digest();

/** Tokens for clients on this computer. Only a SHA-256 hash of each token is kept. */
export class LocalTokenStore implements AccessVerifier {
  private readonly path: string;

  constructor(stateDir: string, private readonly now: () => Date = () => new Date()) {
    this.path = path.join(stateDir, "tokens.json");
  }

  list(): LocalTokenRecord[] {
    let raw: string;
    try {
      raw = fs.readFileSync(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return file.parse(JSON.parse(raw)).tokens;
  }

  private save(tokens: LocalTokenRecord[]) {
    fs.mkdirSync(path.dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, tokens }, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.path);
  }

  create({ uid, label, scopes, days }: { uid: string; label: string; scopes: readonly Scope[]; days: number }) {
    assertUid(uid);
    if (!Number.isFinite(days) || days <= 0 || days > MAX_TOKEN_DAYS) throw new Error(`A token can last up to ${MAX_TOKEN_DAYS} days.`);
    if (scopes.length === 0) throw new Error("A token needs at least one scope.");
    const id = randomBytes(6).toString("hex");
    const token = `lmcp_${id}_${randomBytes(32).toString("base64url")}`;
    const createdAt = this.now();
    this.save([...this.list(), {
      id,
      hash: digest(token).toString("hex"),
      uid,
      label,
      scopes: [...new Set(scopes)],
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(createdAt.getTime() + days * 86_400_000).toISOString(),
      revokedAt: null,
    }]);
    return { id, token };
  }

  revoke(id: string): boolean {
    const tokens = this.list();
    const match = tokens.find((token) => token.id === id && !token.revokedAt);
    if (!match) return false;
    match.revokedAt = this.now().toISOString();
    this.save(tokens);
    return true;
  }

  /** Reads the file every time, so a revoked token stops working at once. */
  async verify(token: string): Promise<Principal> {
    const id = TOKEN.exec(token)?.[1];
    const match = id ? this.list().find((candidate) => candidate.id === id) : undefined;
    if (!match || !timingSafeEqual(digest(token), Buffer.from(match.hash, "hex"))) throw unauthenticated();
    const expires = Date.parse(match.expiresAt);
    if (match.revokedAt || !Number.isFinite(expires) || expires <= this.now().getTime()) throw unauthenticated();
    return {
      uid: assertUid(match.uid),
      credentialId: `local:${match.id}`,
      scopes: match.scopes.filter(isScope),
      expiresAt: Math.floor(expires / 1000),
    };
  }
}
