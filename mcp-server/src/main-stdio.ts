import fs from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { unauthenticated } from "./auth/principal";
import { ConfigError, loadConfig } from "./config";
import { loadEnvFile } from "./env-file";
import { createLedgerlyServer } from "./mcp-server";
import { errorKind, FileAuditLog, logLine } from "./ops/audit";
import { buildRuntime } from "./runtime";

async function main() {
  loadEnvFile();
  const config = loadConfig();
  const audit = new FileAuditLog(config.stateDir);
  const { ledgers, verifier } = await buildRuntime(config);

  const readToken = () => {
    if (config.token) return config.token;
    if (!config.tokenFile) throw unauthenticated();
    try {
      return fs.readFileSync(config.tokenFile, "utf8").trim();
    } catch {
      throw unauthenticated();
    }
  };
  if (!config.token && !config.tokenFile) throw new ConfigError("Set LEDGERLY_MCP_TOKEN_FILE. Create a token with: npm run token -- create");
  // A bad token stops the program now, not at the first question.
  await (async () => verifier.verify(readToken()))().catch(() => {
    audit.write({ event: "auth_failed", transport: "stdio" });
    throw new ConfigError(`The Ledgerly token is missing, expired or revoked. ${config.dataSource === "live" ? "Sign in with: npm run signin" : "Create one with: npm run token -- create"}`);
  });

  const handle = serveStdio(() => createLedgerlyServer({
    ledgers, audit, transport: "stdio", rateLimitPerMinute: config.rateLimitPerMinute, today: config.syntheticToday,
    authenticate: async () => verifier.verify(readToken()),
  }), { onerror: (error) => logLine("error", "Connection error", { kind: errorKind(error) }) });
  audit.write({ event: "server_started", transport: "stdio" });
  logLine("info", "Ledgerly MCP server is ready", { transport: "stdio", data_source: config.dataSource });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await handle.close();
    audit.write({ event: "server_stopped", transport: "stdio" });
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
  // The client closing its end is the normal way for a stdio server to finish.
  process.stdin.on("end", () => void stop());
}

main().catch((error) => {
  logLine("error", error instanceof ConfigError ? error.message : `Could not start (${errorKind(error)})`);
  process.exit(1);
});
