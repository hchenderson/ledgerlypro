import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

import type { Principal } from "../src/auth/principal";
import { SCOPES } from "../src/auth/scopes";
import { LedgerProvider, type DocumentSource } from "../src/data/reader";
import { buildSyntheticUsers, DEMO_OWNER } from "../src/data/synthetic";
import { SyntheticSource } from "../src/data/synthetic-source";
import { createLedgerlyServer, type ServerDependencies } from "../src/mcp-server";
import type { AuditEntry } from "../src/ops/audit";

export const TODAY = "2026-08-12";
export const NOW = new Date("2026-08-12T16:00:00.000Z");
export const users = buildSyntheticUsers(TODAY);
export const owner = users[DEMO_OWNER].collections;

export const principal = (overrides: Partial<Principal> = {}): Principal => ({
  uid: DEMO_OWNER, credentialId: "test", scopes: SCOPES, expiresAt: Math.floor(NOW.getTime() / 1000) + 3600, ...overrides,
});

export const syntheticSource = () => new SyntheticSource(() => TODAY, buildSyntheticUsers);

export async function connect(options: Partial<ServerDependencies> & { source?: DocumentSource; maxTransactions?: number } = {}) {
  const audit: AuditEntry[] = [];
  const { source = syntheticSource(), maxTransactions = 50_000, ...overrides } = options;
  const server = createLedgerlyServer({
    ledgers: new LedgerProvider(source, { cacheSeconds: 0, maxTransactions }),
    audit: { write: (entry) => void audit.push(entry) },
    transport: "stdio", rateLimitPerMinute: 1_000_000, now: () => NOW, authenticate: async () => principal(), ...overrides,
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const raw = (name: string, input: Record<string, unknown> = {}) => client.callTool({ name, arguments: input });
  return {
    client,
    audit,
    raw,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async call(name: string, input: Record<string, unknown> = {}): Promise<any> {
      const result = await raw(name, input);
      if (result.isError) throw new Error(JSON.stringify(result.content));
      return result.structuredContent;
    },
  };
}

export function errorOf(result: { isError?: boolean; content: unknown }) {
  const text = (result.content as { text: string }[])[0].text;
  if (!result.isError) throw new Error("Expected an error");
  try {
    return JSON.parse(text).error as { code: string; message: string };
  } catch {
    return { code: "PROTOCOL", message: text };
  }
}
