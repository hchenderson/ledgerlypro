import { READABLE, type DocumentSource, type RawDocument, type ReadableCollection } from "./reader";
import type { SyntheticUser } from "./synthetic";

/** Made-up records held in memory. Copies are handed out, so nothing can alter them. */
export class SyntheticSource implements DocumentSource {
  readonly kind = "synthetic" as const;
  private day = "";
  private users: Record<string, SyntheticUser> = {};

  constructor(private readonly today: () => string, private readonly build: (today: string) => Record<string, SyntheticUser>) {}

  private user(uid: string): SyntheticUser | undefined {
    const day = this.today();
    if (day !== this.day) {
      this.users = this.build(day);
      this.day = day;
    }
    return Object.hasOwn(this.users, uid) ? this.users[uid] : undefined;
  }

  async collection(uid: string, name: ReadableCollection, limit: number): Promise<RawDocument[]> {
    // Firestore returns documents in ID order, so this does too.
    const records = [...(this.user(uid)?.collections[name] ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1));
    return records.slice(0, limit).map((record) => {
      const picked = Object.fromEntries(READABLE[name].filter((field) => field in record).map((field) => [field, record[field]]));
      return { ...structuredClone(picked), id: record.id };
    });
  }

  async reportingTimeZone(uid: string) {
    return this.user(uid)?.reportingTimeZone;
  }
}
