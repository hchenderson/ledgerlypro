import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { LocalTokenStore } from "./auth/local-tokens";
import { isScope, SCOPES } from "./auth/scopes";
import { loadConfig } from "./config";
import { loadEnvFile } from "./env-file";
import { DEMO_OWNER } from "./data/synthetic";

const USAGE = `Usage:
  npm run token -- create [--user ID] [--label NAME] [--scopes a,b] [--days 30] [--file PATH]
  npm run token -- list
  npm run token -- revoke TOKEN_ID

A new token is saved to a file only you can read. It is never printed.`;

function main() {
  const { positionals: [command, id], values } = parseArgs({
    allowPositionals: true,
    options: { user: { type: "string" }, label: { type: "string" }, scopes: { type: "string" }, days: { type: "string" }, file: { type: "string" } },
  });
  loadEnvFile();
  const config = loadConfig();
  const store = new LocalTokenStore(config.stateDir);
  if (command === "create") {
    if (!values.user && config.dataSource === "live") throw new Error("Live data needs --user.");
    const scopes = values.scopes?.split(",").map((scope) => scope.trim()) ?? [...SCOPES];
    const unknown = scopes.filter((scope) => !isScope(scope));
    if (unknown.length > 0) throw new Error(`Unknown scope: ${unknown.join(", ")}. Choose from ${SCOPES.join(", ")}.`);
    const file = path.resolve(values.file ?? path.join(config.stateDir, "client-token"));
    if (fs.existsSync(file)) throw new Error(`${file} already exists. Revoke that token and remove the file first, or choose another --file.`);
    const created = store.create({ uid: values.user ?? DEMO_OWNER, label: values.label ?? "local client", scopes: scopes.filter(isScope), days: Number(values.days ?? 30) });
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${created.token}\n`, { mode: 0o600, flag: "wx" });
    console.log(`Created token ${created.id}, saved to ${file}`);
  } else if (command === "list") {
    const now = Date.now();
    console.table(store.list().map((token) => ({
      id: token.id, user: token.uid, label: token.label, scopes: token.scopes.join(" "), expires: token.expiresAt.slice(0, 10),
      status: token.revokedAt ? "revoked" : Date.parse(token.expiresAt) <= now ? "expired" : "active",
    })));
  } else if (command === "revoke" && id) {
    if (!store.revoke(id)) throw new Error("No active token with that ID.");
    console.log(`Revoked token ${id}. It stops working immediately.`);
  } else {
    console.log(USAGE);
    process.exitCode = command ? 1 : 0;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
}
