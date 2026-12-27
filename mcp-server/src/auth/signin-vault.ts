import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { assertUid } from "./principal";

export interface StoredSignIn { refreshToken: string; savedAt: number }

/** Where the hosted server keeps sign-ins. It only ever sees sealed text. */
export interface SealedStore {
  read(key: string): Promise<string | null>;
  write(key: string, sealed: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const MAX_AGE_MS = 90 * 86_400_000;

/**
 * Keeps each person's Ledgerly sign-in encrypted (AES-256-GCM). The key is held apart from
 * the records, and a record moved to another person's place cannot be opened.
 */
export class SignInVault {
  private readonly key: Buffer;

  constructor(private readonly store: SealedStore, key: string, private readonly now: () => number = Date.now) {
    this.key = Buffer.from(key, "base64");
    if (this.key.length !== 32) throw new Error("The sign-in key must be 32 bytes.");
  }

  async save(uid: string, refreshToken: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv).setAAD(Buffer.from(assertUid(uid)));
    const text = JSON.stringify({ refreshToken, savedAt: this.now() } satisfies StoredSignIn);
    const sealed = Buffer.concat([iv, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]);
    await this.store.write(placeOf(uid), sealed.toString("base64"));
  }

  /** Null when nobody signed in, the sign-in is too old, or the record cannot be opened. */
  async load(uid: string): Promise<StoredSignIn | null> {
    const sealed = await this.store.read(placeOf(uid));
    if (!sealed) return null;
    try {
      const bytes = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(assertUid(uid))).setAuthTag(bytes.subarray(-16));
      const value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8")) as StoredSignIn;
      return this.now() - value.savedAt < MAX_AGE_MS ? value : null;
    } catch {
      return null;
    }
  }

  remove(uid: string) {
    return this.store.remove(placeOf(uid));
  }
}

/** Record names do not reveal user IDs. */
const placeOf = (uid: string) => createHash("sha256").update(`ledgerly-signin:${assertUid(uid)}`).digest("hex");

/**
 * The only code here that changes a database. It must be given a separate database that
 * holds nothing but sealed sign-ins, never the one with Ledgerly's books.
 */
export function separateDatabase(database: Firestore): SealedStore {
  const records = database.collection("sealedSignIns");
  return {
    read: async (key) => {
      const value: unknown = (await records.doc(key).get()).get("sealed");
      return typeof value === "string" ? value : null;
    },
    write: async (key, sealed) => { await records.doc(key).set({ sealed }); },
    remove: async (key) => { await records.doc(key).delete(); },
  };
}

/** For tests and made-up books. Forgotten when the program stops. */
export function memoryStore(): SealedStore {
  const records = new Map<string, string>();
  return {
    read: async (key) => records.get(key) ?? null,
    write: async (key, sealed) => { records.set(key, sealed); },
    remove: async (key) => { records.delete(key); },
  };
}
