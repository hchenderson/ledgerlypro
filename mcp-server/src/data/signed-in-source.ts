import { assertUid, unauthenticated } from "../auth/principal";
import type { LedgerlySession } from "../auth/ledgerly-session";
import { ToolError } from "../errors";
import { READABLE, type DocumentSource, type RawDocument, type ReadableCollection } from "./reader";

type Value = Record<string, unknown>;
interface StoredDocument { name: string; fields?: Record<string, Value> }

/** Firestore's REST format, turned into plain values. */
export function decode(value: Value): unknown {
  const [[kind, content]] = Object.entries(value) as [[string, any]];
  if (kind === "nullValue") return null;
  if (kind === "integerValue" || kind === "doubleValue") return Number(content);
  if (kind === "arrayValue") return (content.values ?? []).map(decode);
  if (kind === "mapValue") return fields(content.fields);
  return content;
}
const fields = (input: Record<string, Value> = {}) => Object.fromEntries(Object.entries(input).map(([key, value]) => [key, decode(value)]));

/**
 * Reads Firestore as the person who signed in. Unlike the Admin SDK, this is limited
 * by Ledgerly's own security rules: another person's records are refused by Google.
 * It makes two kinds of request, a query and a single get. Neither can change data.
 */
export class SignedInSource implements DocumentSource {
  private readonly root: string;

  constructor(
    private readonly session: LedgerlySession,
    projectId: string,
    readonly kind: "emulator" | "live" = "live",
    host = "https://firestore.googleapis.com",
  ) {
    this.root = `${host}/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  }

  async collection(uid: string, name: ReadableCollection, limit: number): Promise<RawDocument[]> {
    const rows = await this.request(uid, `/users/${assertUid(uid)}:runQuery`, {
      structuredQuery: {
        from: [{ collectionId: name }],
        select: { fields: READABLE[name].map((field) => ({ fieldPath: field })) },
        limit,
      },
    }) as { document?: StoredDocument; error?: unknown }[];
    if (rows.some((row) => row.error)) throw unavailable();
    return rows.flatMap(({ document }) => document ? [{ ...fields(document.fields), id: document.name.split("/").at(-1)! }] : []);
  }

  async reportingTimeZone(uid: string) {
    const document = await this.request(uid, `/users/${assertUid(uid)}/settings/main?mask.fieldPaths=reportingTimeZone`) as StoredDocument | null;
    const zone = fields(document?.fields).reportingTimeZone;
    return typeof zone === "string" ? zone : undefined;
  }

  private async request(uid: string, path: string, query?: object): Promise<unknown> {
    const token = await this.session.idToken(uid);
    const response = await fetch(`${this.root}${path}`, {
      method: query ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: query && JSON.stringify(query),
      signal: AbortSignal.timeout(60_000), redirect: "error",
    }).catch(() => { throw unavailable(); });
    if (response.status === 404 && !query) return null;
    if (response.status === 401) throw unauthenticated();
    if (response.status === 403) throw new ToolError("FORBIDDEN", "Ledgerly's security rules refused this read.");
    if (!response.ok) throw unavailable();
    return response.json().catch(() => { throw unavailable(); });
  }
}

const unavailable = () => new ToolError("DATA_UNAVAILABLE", "Ledgerly's records could not be read just now. Try again shortly.");
