import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { loadConfig, PACKAGE_ROOT } from "./config";
import { loadEnvFile } from "./env-file";

loadEnvFile();
const config = loadConfig();
const pidFile = path.join(config.stateDir, "server.pid");
const logFile = path.join(config.stateDir, "server.log");
const entry = path.join(PACKAGE_ROOT, "dist", "main-http.js");
const health = `http://127.0.0.1:${config.port}/healthz`;

/** The recorded process, only if it really is this server. Numbers get reused by other programs. */
function runningPid(): number | null {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(pidFile, "utf8"));
  } catch {
    return null;
  }
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    return execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes(entry) ? pid : null;
  } catch {
    return null;
  }
}

async function healthy() {
  try {
    const response = await fetch(health, { signal: AbortSignal.timeout(2_000) });
    return response.ok && ((await response.json()) as { service?: string }).service === "ledgerly-mcp";
  } catch {
    return false;
  }
}

async function start() {
  const current = runningPid();
  if (current) return console.log(`Already running (process ${current}).`);
  if (!fs.existsSync(entry)) throw new Error("Build it first: npm run build");
  fs.mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
  if ((fs.statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`);
  const log = fs.openSync(logFile, "a", 0o600);
  const child = spawn(process.execPath, [entry], { cwd: PACKAGE_ROOT, detached: true, stdio: ["ignore", log, log], env: process.env });
  child.unref();
  fs.writeFileSync(pidFile, String(child.pid), { mode: 0o600 });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await sleep(100);
    if (!runningPid()) break;
    if (await healthy()) return console.log(`Started (process ${child.pid}) at http://127.0.0.1:${config.port}/mcp`);
  }
  fs.rmSync(pidFile, { force: true });
  throw new Error(`It did not start. Last log line:\n${fs.readFileSync(logFile, "utf8").trim().split("\n").at(-1)}`);
}

async function stop() {
  const pid = runningPid();
  if (!pid) {
    fs.rmSync(pidFile, { force: true });
    return console.log("Not running.");
  }
  process.kill(pid, "SIGTERM");
  for (let attempt = 0; attempt < 100 && runningPid(); attempt += 1) await sleep(100);
  if (runningPid()) throw new Error(`Process ${pid} has not stopped yet.`);
  fs.rmSync(pidFile, { force: true });
  console.log("Stopped.");
}

async function main() {
  const command = process.argv[2];
  if (command === "start") return start();
  if (command === "stop") return stop();
  if (command === "restart") {
    await stop();
    return start();
  }
  if (command === "health") {
    const ok = await healthy();
    console.log(ok ? `Healthy: ${health}` : `No answer from ${health}`);
    process.exitCode = ok ? 0 : 1;
    return;
  }
  if (command === "status") {
    const pid = runningPid();
    if (!pid) return console.log("Not running.");
    const usage = execFileSync("ps", ["-o", "%cpu=,rss=,etime=", "-p", String(pid)], { encoding: "utf8" }).trim().split(/\s+/);
    return console.log(`Running (process ${pid}), CPU ${usage[0]}%, memory ${Math.round(Number(usage[1]) / 1024)} MB, up ${usage[2]}`);
  }
  if (command === "logs" || command === "audit") {
    const file = command === "logs" ? logFile : path.join(config.stateDir, "audit.log");
    return console.log(fs.existsSync(file) ? fs.readFileSync(file, "utf8").trimEnd().split("\n").slice(-Number(process.argv[3] ?? 50)).join("\n") : "Nothing logged yet.");
  }
  console.log("Usage: npm run server -- start | stop | restart | status | health | logs [lines] | audit [lines]");
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exit(1);
});
