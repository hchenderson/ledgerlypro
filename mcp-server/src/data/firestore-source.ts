import type { Firestore } from "firebase-admin/firestore";

import { READABLE, type DocumentSource, type RawDocument, type ReadableCollection } from "./reader";
import { ToolError } from "../errors";

/**
 * Reads `users/{uid}/…` only. The Admin SDK is not limited by Firestore rules, so
 * the path is built here from the verified uid and a fixed list of collections.
 */
export class FirestoreSource implements DocumentSource {
  constructor(private readonly db: Firestore, readonly kind: "emulator" | "live") {}

  async collection(uid: string, name: ReadableCollection, limit: number): Promise<RawDocument[]> {
    const snapshot = await this.db.collection("users").doc(uid).collection(name)
      .select(...READABLE[name]).limit(limit).get()
      .catch(unavailable);
    return snapshot.docs.map((document) => ({ ...document.data(), id: document.id }));
  }

  async reportingTimeZone(uid: string) {
    const [settings] = await this.db.getAll(
      this.db.collection("users").doc(uid).collection("settings").doc("main"),
      { fieldMask: ["reportingTimeZone"] },
    ).catch(unavailable);
    const zone: unknown = settings?.get("reportingTimeZone");
    return typeof zone === "string" ? zone : undefined;
  }
}

function unavailable(error: unknown): never {
  throw Object.assign(new ToolError("DATA_UNAVAILABLE", "Ledgerly's records could not be read just now. Try again shortly."), { cause: error });
}
