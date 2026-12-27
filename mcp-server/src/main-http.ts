import fs from "node:fs";
import path from "node:path";

import { ConfigError, loadConfig, PACKAGE_ROOT } from "./config";
import { loadEnvFile } from "./env-file";
import { createHttpServer } from "./http/server";
import { errorKind, FileAuditLog, logLine, StderrAuditLog } from "./ops/audit";
import { buildRuntime } from "./runtime";

async function main() {
  loadEnvFile();
  const config = loadConfig();
  const audit = process.env.LEDGERLY_MCP_CONTAINER === "true" ? new StderrAuditLog() : new FileAuditLog(config.stateDir);
  const { vault, ...runtime } = await buildRuntime(config);
  const signIn = config.hostedSignIn && {
    ...config.hostedSignIn, vault, audit, allowedUids: config.allowedUids, issuer: config.oauth!.issuer,
    origin: new URL(config.oauth!.resource).origin, script: fs.readFileSync(path.join(PACKAGE_ROOT, "dist", "signin-page.js"), "utf8"),
  };
  const { server, close } = createHttpServer({ config, audit, signIn, ...runtime });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") throw new ConfigError(`Port ${config.port} is already in use. Stop the other program or set LEDGERLY_MCP_PORT to another port.`);
    throw error;
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  audit.write({ event: "server_started", transport: "http" });
  logLine("info", "Ledgerly MCP server is ready", { host: config.host, port, data_source: config.dataSource, sign_in: config.authMode, pid: process.pid });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await close();
    audit.write({ event: "server_stopped", transport: "http" });
    logLine("info", "Ledgerly MCP server stopped");
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
}

main().catch((error) => {
  logLine("error", error instanceof ConfigError ? error.message : `Could not start (${errorKind(error)})`);
  process.exit(1);
});
