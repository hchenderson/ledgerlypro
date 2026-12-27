import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface AuditEntry {
  event: "tool_call" | "auth_failed" | "signed_in" | "disconnected" | "server_started" | "server_stopped";
  transport: "stdio" | "http";
  tool?: string;
  /** A one-way code for the person, so the log does not hold account identifiers. */
  user?: string;
  credential?: string;
  outcome?: string;
  duration_ms?: number;
  /** Names of the arguments given. Never their values. */
  arguments?: string[];
  request_id?: string;
}

export interface AuditLog {
  write(entry: AuditEntry): void;
}

export const userCode = (uid: string) => createHash("sha256").update(`ledgerly-mcp:${uid}`).digest("hex").slice(0, 12);

const MAX_BYTES = 5 * 1024 * 1024;

/** One JSON line per event. If a line cannot be saved, the call that caused it fails. */
export class FileAuditLog implements AuditLog {
  readonly path: string;

  constructor(stateDir: string) {
    this.path = path.join(stateDir, "audit.log");
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  }

  write(entry: AuditEntry) {
    if ((fs.statSync(this.path, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) fs.renameSync(this.path, `${this.path}.1`);
    fs.appendFileSync(this.path, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
  }
}

/** For containers, where the platform collects standard error. */
export class StderrAuditLog implements AuditLog {
  write(entry: AuditEntry) {
    process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), audit: true, ...entry })}\n`);
  }
}

/** Operating messages. Standard output is reserved for the protocol, so these go to standard error. */
export function logLine(level: "info" | "error", message: string, details: Record<string, string | number> = {}) {
  process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), level, message, ...details })}\n`);
}

/** The kind of error only. Messages from libraries can quote records or credentials. */
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const cause = error.cause instanceof Error ? error.cause : undefined;
  const code = (cause as { code?: unknown } | undefined)?.code ?? (error as { code?: unknown }).code;
  return [error.name, cause?.name, typeof code === "string" || typeof code === "number" ? code : undefined].filter(Boolean).join("/");
}
